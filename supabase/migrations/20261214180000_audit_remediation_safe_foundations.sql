-- =============================================================================
-- Audit Remediation Forward Migration (Non-destructive, Staging-first)
-- Addresses: F-04, F-06, F-10 (inventory reason logging), F-11 (safe mixed-order
-- guard + platform delivery_fee column without inventing split rules),
-- F-12 (reservation grace extension on quote + buyer cancellation/quote rejection),
-- F-13 (atomic default buyer address RPC), F-14 (parent order completion rollup
-- + missing indexes), F-17 (server-side seller financial summary RPC).
-- =============================================================================

-- 1. F-04: Allow super_admin to delete orphaned/replaced platform product images
drop policy if exists platform_product_images_admin_delete on storage.objects;
create policy platform_product_images_admin_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'product-images'
    and (storage.foldername(name))[1] = 'platform'
    and (select private.vosivosi_is_admin())
  );

drop policy if exists platform_product_images_admin_update on storage.objects;
create policy platform_product_images_admin_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'product-images'
    and (storage.foldername(name))[1] = 'platform'
    and (select private.vosivosi_is_admin())
  )
  with check (
    bucket_id = 'product-images'
    and (storage.foldername(name))[1] = 'platform'
    and (select private.vosivosi_is_admin())
  );

-- 2. F-06: Enforce non-blank seller contact fields on insert/update (NOT VALID first if legacy rows exist, then validated)
alter table public.sellers drop constraint if exists sellers_contact_fields_nonblank;
alter table public.sellers add constraint sellers_contact_fields_nonblank
  check (
    char_length(trim(coalesce(contact_email, ''))) between 3 and 254
    and char_length(trim(coalesce(phone, ''))) between 5 and 30
    and char_length(trim(coalesce(city, ''))) between 2 and 80
  );

-- 3. F-06: Maintain updated_at on products & sellers automatically and log content edits while pending_review
create or replace function private.vosivosi_touch_updated_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function private.vosivosi_touch_updated_at() from public, anon, authenticated;

drop trigger if exists sellers_touch_updated_at on public.sellers;
create trigger sellers_touch_updated_at
  before update on public.sellers
  for each row execute function private.vosivosi_touch_updated_at();

drop trigger if exists products_touch_updated_at on public.products;
create trigger products_touch_updated_at
  before update on public.products
  for each row execute function private.vosivosi_touch_updated_at();

create or replace function private.record_product_submission_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
begin
  if new.owner_type = 'seller' and new.status = 'pending_review' then
    if tg_op = 'INSERT'
       or old.status is distinct from new.status
       or old.name is distinct from new.name
       or old.description is distinct from new.description
       or old.price is distinct from new.price
       or old.category_id is distinct from new.category_id
       or old.image_urls is distinct from new.image_urls then
      v_actor := (select auth.uid());
      insert into public.product_review_events(product_id, actor_user_id, event_type, previous_status, new_status, notes)
      values (
        new.id,
        v_actor,
        'submitted',
        case when tg_op = 'INSERT' then null else old.status end,
        'pending_review',
        case
          when tg_op = 'UPDATE' and old.status = 'pending_review' then 'Listing updated while awaiting review'
          else null
        end
      );
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.record_product_submission_event() from public, anon, authenticated;

drop trigger if exists products_record_submission_event on public.products;
create trigger products_record_submission_event
  after insert or update on public.products
  for each row execute function private.record_product_submission_event();

-- 4. F-06: Fix vosivosi_record_seller_ledger_entry ignoring p_reference_type and reading legacy JWT setting
create or replace function public.vosivosi_record_seller_ledger_entry(
  p_seller_id uuid,
  p_entry_type text,
  p_amount numeric,
  p_reference_type text,
  p_reference_id uuid,
  p_idempotency_key text,
  p_description text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_ref_type text := coalesce(nullif(trim(p_reference_type), ''), 'order');
begin
  if coalesce(auth.jwt() ->> 'role', current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Server authorization required' using errcode = '42501';
  end if;
  if p_entry_type not in ('sale_credit', 'commission_fee', 'refund_debit', 'adjustment')
     or p_amount is null or p_amount = 0 then
    raise exception 'Invalid ledger entry' using errcode = '22023';
  end if;
  if v_ref_type not in ('order', 'seller_order', 'payout_request', 'manual_adjustment') then
    raise exception 'Invalid ledger reference type' using errcode = '22023';
  end if;
  insert into public.seller_ledger_entries(
    seller_id, entry_type, amount, reference_type, reference_id, idempotency_key, description
  )
  values (
    p_seller_id, p_entry_type, round(p_amount, 2), v_ref_type, p_reference_id, p_idempotency_key, left(p_description, 500)
  )
  on conflict (idempotency_key) do nothing
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.vosivosi_record_seller_ledger_entry(uuid, text, numeric, text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.vosivosi_record_seller_ledger_entry(uuid, text, numeric, text, uuid, text, text) to service_role;

-- 5. F-10 (Stock movement audit accuracy): Distinguish checkout reservations/releases from manual seller adjustments,
--    and record platform stock reservation/release movements too.
alter table public.platform_inventory_movements
  drop constraint if exists platform_inventory_movements_reason_check;
alter table public.platform_inventory_movements
  add constraint platform_inventory_movements_reason_check
  check (reason in (
    'initial_stock', 'stock_received', 'stock_sold', 'damaged',
    'customer_return', 'manual_adjustment', 'order_reservation', 'order_cancellation'
  ));

create or replace function private.vosivosi_log_product_stock_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text;
  v_note text;
  v_previous integer;
  v_ctx_reason text := nullif(current_setting('vosivosi.stock_movement_reason', true), '');
  v_ctx_note text := nullif(current_setting('vosivosi.stock_movement_note', true), '');
begin
  if tg_op = 'INSERT' then
    v_previous := 0;
    v_reason := coalesce(v_ctx_reason, 'initial_stock');
  else
    v_previous := old.stock_quantity;
    if new.stock_quantity = old.stock_quantity then
      return new;
    end if;
    v_reason := coalesce(v_ctx_reason, 'seller_adjustment');
  end if;

  if new.owner_type = 'seller' and new.seller_id is not null then
    insert into public.seller_inventory_movements(
      seller_id, product_id, quantity_change, previous_quantity, new_quantity, reason, actor_user_id
    )
    values (
      new.seller_id, new.id, new.stock_quantity - v_previous, v_previous, new.stock_quantity, v_reason, (select auth.uid())
    );
  elsif new.owner_type = 'platform' and v_ctx_reason in ('order_reservation', 'order_cancellation') then
    v_note := left(coalesce(v_ctx_note, 'Order stock reservation update'), 500);
    insert into public.platform_inventory_movements(
      product_id, quantity_change, previous_quantity, new_quantity, reason, note, actor_user_id
    )
    values (
      new.id, new.stock_quantity - v_previous, v_previous, new.stock_quantity, v_ctx_reason, v_note, (select auth.uid())
    );
  end if;
  return new;
end;
$$;
revoke all on function private.vosivosi_log_product_stock_change() from public, anon, authenticated;

-- Update checkout stock decrement & expiry to tag movement reason accurately
create or replace function private.vosivosi_create_checkout_order(
  p_items jsonb,
  p_address_id uuid,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_email text;
  v_address public.buyer_addresses%rowtype;
  v_address_text text;
  v_address_snapshot jsonb;
  v_product public.products%rowtype;
  v_item record;
  v_seller_name text;
  v_order_id uuid;
  v_order_number text;
  v_subtotal numeric(12,2) := 0;
  v_items_snapshot jsonb := '[]'::jsonb;
  v_line_total numeric(12,2);
  v_seller record;
  v_seller_order_id uuid;
  v_seller_order_number text;
  v_existing public.orders%rowtype;
  v_distinct_count integer;
  v_total_quantity integer := 0;
  v_prev_reason text := coalesce(current_setting('vosivosi.stock_movement_reason', true), '');
  v_prev_note text := coalesce(current_setting('vosivosi.stock_movement_note', true), '');
begin
  if v_user_id is null then raise exception 'Sign in is required to place an order' using errcode = '28000'; end if;
  if p_idempotency_key is null then raise exception 'A checkout reference is required' using errcode = '22023'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 10 then
    raise exception 'Your cart must contain between 1 and 10 different products' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer)
    where x.product_id is null or x.quantity is null or x.quantity < 1 or x.quantity > 20
  ) then raise exception 'One or more cart quantities are invalid' using errcode = '22023'; end if;

  select count(distinct x.product_id), coalesce(sum(x.quantity), 0) into v_distinct_count, v_total_quantity
  from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer);
  if v_distinct_count < 1 or v_distinct_count > 10 or v_total_quantity > 50 then
    raise exception 'Your cart exceeds the checkout limits' using errcode = '22023';
  end if;

  select * into v_existing from public.orders where buyer_id = v_user_id and idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object(
      'order_id', v_existing.id, 'order_number', v_existing.order_number,
      'amount', v_existing.amount, 'currency', v_existing.currency, 'payment_status', v_existing.payment_status,
      'delivery_quote_status', v_existing.delivery_quote_status, 'replayed', true
    );
  end if;

  perform private.vosivosi_expire_checkout_reservations();

  select * into v_address from public.buyer_addresses
    where id = p_address_id and user_id = v_user_id for share;
  if not found then raise exception 'Choose a saved delivery address before continuing' using errcode = '22023'; end if;

  select lower(trim(u.email)) into v_email from auth.users u where u.id = v_user_id;
  if v_email is null or char_length(v_email) < 5 or char_length(v_email) > 120 then
    raise exception 'A valid account email address is required' using errcode = '22023';
  end if;
  if char_length(v_address.recipient_name) < 2 or char_length(v_address.recipient_name) > 80
     or char_length(v_address.phone) < 9 or char_length(v_address.phone) > 20 then
    raise exception 'Your saved delivery recipient name or phone number needs updating' using errcode = '22023';
  end if;

  v_address_text := concat_ws(', ', v_address.address_line1, nullif(v_address.address_line2, ''),
    v_address.city, nullif(v_address.province, ''), 'Zambia');
  v_address_snapshot := jsonb_build_object(
    'recipient_name', v_address.recipient_name, 'phone', v_address.phone,
    'address_line1', v_address.address_line1, 'address_line2', v_address.address_line2, 'city', v_address.city,
    'province', v_address.province, 'postal_code', v_address.postal_code, 'country_code', 'ZM',
    'delivery_instructions', v_address.delivery_instructions
  );

  for v_item in
    select x.product_id, sum(x.quantity)::integer as quantity
    from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer)
    group by x.product_id order by x.product_id
  loop
    select * into v_product from public.products where id = v_item.product_id for update;
    if not found or v_product.status <> 'active' then raise exception 'A product in your cart is no longer available' using errcode = 'P0001'; end if;
    if v_product.currency <> 'ZMW' then raise exception 'A product is not configured for Zambian Kwacha checkout' using errcode = '22023'; end if;
    if v_product.stock_quantity < v_item.quantity then raise exception 'Not enough stock is available for %', v_product.name using errcode = 'P0001'; end if;

    v_seller_name := 'VOSIVOSI Official Store';
    if v_product.owner_type = 'seller' then
      select s.business_name into v_seller_name from public.sellers s
        where s.id = v_product.seller_id and s.status = 'approved';
      if not found then raise exception 'A seller in your cart is not currently approved' using errcode = 'P0001'; end if;
    end if;

    v_line_total := round(v_product.price * v_item.quantity, 2);
    v_subtotal := v_subtotal + v_line_total;
    v_items_snapshot := v_items_snapshot || jsonb_build_array(jsonb_build_object(
      'product_id', v_product.id, 'seller_id', v_product.seller_id, 'owner_type', v_product.owner_type,
      'seller_name', v_seller_name, 'product_name', v_product.name, 'sku', v_product.sku,
      'quantity', v_item.quantity, 'unit_price', v_product.price, 'line_total', v_line_total
    ));
  end loop;
  if v_subtotal <= 0 then raise exception 'The order total is invalid' using errcode = '22023'; end if;

  v_order_id := gen_random_uuid();
  v_order_number := 'VV-ZM-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  insert into public.orders(
    id, order_number, region, currency, amount, items, customer_name, email, phone,
    address, city, status, payment_status, buyer_id, idempotency_key, delivery_address_snapshot,
    delivery_fee, delivery_quote_status
  )
  values(
    v_order_id, v_order_number, 'ZM', 'ZMW', v_subtotal, v_items_snapshot, v_address.recipient_name,
    v_email, v_address.phone, v_address_text, v_address.city, 'pending', 'unpaid', v_user_id,
    p_idempotency_key, v_address_snapshot, 0, 'pending'
  );

  insert into public.order_items(
    order_id, product_id, seller_id, owner_type, product_name, sku_snapshot,
    quantity, unit_price, line_total
  )
  select v_order_id, x.product_id, x.seller_id, x.owner_type, x.product_name, x.sku,
    x.quantity, x.unit_price, x.line_total
  from jsonb_to_recordset(v_items_snapshot) as x(
    product_id uuid, seller_id uuid, owner_type text,
    product_name text, sku text, quantity integer, unit_price numeric, line_total numeric
  );

  perform set_config('vosivosi.stock_movement_reason', 'order_reservation', true);
  perform set_config('vosivosi.stock_movement_note', 'Order ' || v_order_number || ' checkout reservation', true);

  for v_item in
    select x.product_id, sum(x.quantity)::integer as quantity
    from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer)
    group by x.product_id order by x.product_id
  loop
    update public.products set stock_quantity = stock_quantity - v_item.quantity, updated_at = now()
      where id = v_item.product_id and stock_quantity >= v_item.quantity;
    if not found then raise exception 'Stock changed during checkout. Please review your cart and try again' using errcode = 'P0001'; end if;
    -- F-12: 2-hour initial reservation window so manual admin delivery quotes do not expire after 30 minutes
    insert into public.inventory_reservations(order_id, product_id, quantity, expires_at)
      values(v_order_id, v_item.product_id, v_item.quantity, now() + interval '2 hours');
  end loop;

  perform set_config('vosivosi.stock_movement_reason', v_prev_reason, true);
  perform set_config('vosivosi.stock_movement_note', v_prev_note, true);

  for v_seller in
    select oi.seller_id, sum(oi.line_total)::numeric(12,2) as seller_subtotal
    from public.order_items oi where oi.order_id = v_order_id and oi.seller_id is not null
    group by oi.seller_id order by oi.seller_id
  loop
    v_seller_order_id := gen_random_uuid();
    v_seller_order_number := v_order_number || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    insert into public.seller_orders(
      id, checkout_reference, buyer_order_id, seller_id, order_number, currency,
      subtotal, delivery_fee, total, customer_name, customer_email, customer_phone, delivery_address,
      delivery_city, payment_status, status, delivery_quote_status
    )
    values(
      v_seller_order_id, v_order_id, v_order_id, v_seller.seller_id, v_seller_order_number, 'ZMW',
      v_seller.seller_subtotal, 0, v_seller.seller_subtotal, v_address.recipient_name, v_email,
      v_address.phone, v_address_text, v_address.city, 'unpaid', 'confirmed', 'pending'
    );

    insert into public.seller_order_items(seller_order_id, seller_id, product_id, product_name, quantity, unit_price, line_total)
    select v_seller_order_id, oi.seller_id, oi.product_id, oi.product_name, oi.quantity, oi.unit_price, oi.line_total
    from public.order_items oi where oi.order_id = v_order_id and oi.seller_id = v_seller.seller_id;

    insert into public.seller_order_events(seller_order_id, seller_id, event_type, previous_status, new_status, note, actor_user_id)
    values(
      v_seller_order_id, v_seller.seller_id, 'order_created', null, 'confirmed',
      'Order created; awaiting payment verification and delivery quote.', v_user_id
    );
  end loop;

  insert into public.order_payment_attempts(order_id, provider, payment_method, amount, currency, status, idempotency_key)
  values(v_order_id, 'unconfigured', 'not_selected', v_subtotal, 'ZMW', 'awaiting_provider', p_idempotency_key);

  insert into public.order_events(order_id, order_number, kind, old_value, new_value)
  values(v_order_id, v_order_number, 'order_created', null, 'pending_payment');

  return jsonb_build_object(
    'order_id', v_order_id, 'order_number', v_order_number, 'amount', v_subtotal,
    'currency', 'ZMW', 'payment_status', 'unpaid', 'delivery_quote_status', 'pending',
    'payment_message', 'No payment has been collected. Payment and delivery charges will be confirmed separately.',
    'reservation_expires_at', now() + interval '2 hours', 'replayed', false
  );
end;
$function$;
revoke all on function private.vosivosi_create_checkout_order(jsonb, uuid, uuid) from public, anon, authenticated;
grant execute on function private.vosivosi_create_checkout_order(jsonb, uuid, uuid) to authenticated;

create or replace function private.vosivosi_expire_checkout_reservations()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_reservation record;
  v_order_number text;
  v_seller_order record;
  v_released integer := 0;
  v_prev_reason text := coalesce(current_setting('vosivosi.stock_movement_reason', true), '');
  v_prev_note text := coalesce(current_setting('vosivosi.stock_movement_note', true), '');
begin
  perform set_config('vosivosi.stock_movement_reason', 'order_cancellation', true);
  perform set_config('vosivosi.stock_movement_note', 'Unpaid stock reservation expired', true);

  for v_reservation in
    select r.id, r.order_id, r.product_id, r.quantity
    from public.inventory_reservations r
    where r.status = 'reserved' and r.expires_at <= now()
    order by r.expires_at, r.id
    for update skip locked
  loop
    update public.products
      set stock_quantity = stock_quantity + v_reservation.quantity, updated_at = now()
      where id = v_reservation.product_id;
    update public.inventory_reservations
      set status = 'released', released_at = now()
      where id = v_reservation.id and status = 'reserved';
    update public.orders
      set status = 'failed', updated_at = now()
      where id = v_reservation.order_id and status = 'pending' and payment_status = 'unpaid'
      returning order_number into v_order_number;

    if v_order_number is not null then
      update public.order_payment_attempts
        set status = 'expired', updated_at = now()
        where order_id = v_reservation.order_id and status in ('awaiting_provider', 'pending');
      update public.platform_order_fulfilments
        set status = 'cancelled', updated_at = now()
        where order_id = v_reservation.order_id and payment_status = 'unpaid' and status = 'confirmed';
      insert into public.order_events(order_id, order_number, kind, old_value, new_value)
        values (v_reservation.order_id, v_order_number, 'reservation_expired', 'pending', 'failed');
      for v_seller_order in
        update public.seller_orders
          set status = 'cancelled', updated_at = now()
          where buyer_order_id = v_reservation.order_id and payment_status = 'unpaid' and status = 'confirmed'
          returning id, seller_id
      loop
        insert into public.seller_order_events(seller_order_id, seller_id, event_type, previous_status, new_status, note)
        values (
          v_seller_order.id, v_seller_order.seller_id, 'reservation_expired', 'confirmed', 'cancelled',
          'Payment was not completed before the stock reservation expired.'
        );
      end loop;
      v_order_number := null;
    end if;
    v_released := v_released + 1;
  end loop;

  perform set_config('vosivosi.stock_movement_reason', v_prev_reason, true);
  perform set_config('vosivosi.stock_movement_note', v_prev_note, true);
  return v_released;
end;
$function$;
revoke all on function private.vosivosi_expire_checkout_reservations() from public, anon, authenticated;
grant execute on function private.vosivosi_expire_checkout_reservations() to service_role;

-- 6. F-11 & F-12: Add delivery_fee column to platform_order_fulfilments, prevent silent 100%-to-seller
--    misallocation on mixed orders without inventing a split rule, and extend reservation expiry when quoted.
alter table public.platform_order_fulfilments
  add column if not exists delivery_fee numeric(12,2) not null default 0 check (delivery_fee >= 0);

create or replace function private.vosivosi_admin_set_delivery_quote(
  p_order_id uuid,
  p_delivery_fee numeric,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_order public.orders%rowtype;
  v_seller record;
  v_fee numeric(12,2);
  v_allocated numeric(12,2) := 0;
  v_index integer := 0;
  v_seller_count integer := 0;
  v_has_platform boolean := false;
begin
  if (select auth.uid()) is null or not exists (
    select 1 from private.vosivosi_admins a where a.user_id = (select auth.uid()) and a.admin_role = 'super_admin'
  ) then raise exception 'Administrator access required' using errcode = '42501'; end if;
  if p_delivery_fee is null or p_delivery_fee < 0 or p_delivery_fee > 100000 then
    raise exception 'Enter a valid delivery fee between K0 and K100,000' using errcode = '22023';
  end if;
  if char_length(coalesce(trim(p_note), '')) < 3 or char_length(p_note) > 1000 then
    raise exception 'A delivery quote note is required' using errcode = '22023';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  if v_order.status <> 'pending' or v_order.payment_status <> 'unpaid' or v_order.delivery_quote_status <> 'pending' then
    raise exception 'This order is not eligible for a new delivery quote' using errcode = 'P0001';
  end if;

  select count(*) into v_seller_count from public.seller_orders where buyer_order_id = p_order_id;
  select exists(select 1 from public.platform_order_fulfilments where order_id = p_order_id) into v_has_platform;

  -- F-11 safety guard: Do NOT silently dump platform delivery fee onto a marketplace seller.
  -- Mixed orders with >0 delivery fee require an approved allocation rule before quoting.
  if v_has_platform and v_seller_count > 0 and p_delivery_fee > 0 then
    raise exception 'Mixed platform and seller delivery fee allocation policy is pending business approval' using errcode = 'P0001';
  end if;

  update public.orders
    set delivery_fee = round(p_delivery_fee, 2),
        delivery_quote_status = 'quoted',
        updated_at = now()
    where id = p_order_id;

  if v_has_platform and v_seller_count = 0 then
    update public.platform_order_fulfilments
      set delivery_fee = round(p_delivery_fee, 2),
          updated_at = now()
      where order_id = p_order_id;
  else
    for v_seller in select id, subtotal from public.seller_orders where buyer_order_id = p_order_id order by id loop
      v_index := v_index + 1;
      if v_index = v_seller_count then
        v_fee := round(p_delivery_fee, 2) - v_allocated;
      else
        v_fee := round(p_delivery_fee * v_seller.subtotal / v_order.amount, 2);
        v_allocated := v_allocated + v_fee;
      end if;
      update public.seller_orders
        set delivery_fee = v_fee,
            total = subtotal + v_fee,
            delivery_quote_status = 'quoted',
            updated_at = now()
        where id = v_seller.id;
      insert into public.seller_order_events(seller_order_id, seller_id, event_type, note, actor_user_id)
        select v_seller.id, so.seller_id, 'delivery_quote_issued', left(trim(p_note), 1000), (select auth.uid())
        from public.seller_orders so where so.id = v_seller.id;
    end loop;
  end if;

  -- F-12: Extend active inventory reservations by 2 hours from quote issuance so buyers can review & pay
  update public.inventory_reservations
    set expires_at = greatest(expires_at, now() + interval '2 hours')
    where order_id = p_order_id and status = 'reserved';

  update public.order_payment_attempts
    set amount = v_order.amount + round(p_delivery_fee, 2), updated_at = now()
    where order_id = p_order_id and status = 'awaiting_provider';

  insert into public.order_events(order_id, order_number, kind, old_value, new_value)
    values (p_order_id, v_order.order_number, 'delivery_quote_issued', 'pending', 'quoted:' || round(p_delivery_fee, 2)::text || ':' || left(trim(p_note), 180));

  return jsonb_build_object(
    'order_id', p_order_id,
    'delivery_fee', round(p_delivery_fee, 2),
    'order_total', v_order.amount + round(p_delivery_fee, 2),
    'status', 'quoted'
  );
end;
$function$;
revoke all on function private.vosivosi_admin_set_delivery_quote(uuid, numeric, text) from public, anon, authenticated;
grant execute on function private.vosivosi_admin_set_delivery_quote(uuid, numeric, text) to authenticated;

-- Update vosivosi_admin_list_orders to surface platform_order_fulfilments.delivery_fee accurately
create or replace function private.vosivosi_admin_list_orders(p_status text default 'all')
returns table(
  id uuid, order_number text, customer_name text, customer_email text, customer_phone text,
  delivery_address_snapshot jsonb, amount numeric, delivery_fee numeric, delivery_quote_status text,
  status text, payment_status text, created_at timestamptz, items jsonb, seller_fulfilments jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if (select auth.uid()) is null or not exists (
    select 1 from private.vosivosi_admins a where a.user_id = (select auth.uid()) and a.admin_role = 'super_admin'
  ) then raise exception 'Administrator access required' using errcode = '42501'; end if;
  if p_status is null or p_status not in ('all', 'pending', 'confirmed', 'failed', 'cancelled', 'completed') then
    raise exception 'Invalid order status filter' using errcode = '22023';
  end if;
  return query
  select o.id, o.order_number, o.customer_name, o.email, o.phone, o.delivery_address_snapshot, o.amount, o.delivery_fee,
    o.delivery_quote_status, o.status, o.payment_status, o.created_at,
    coalesce((select jsonb_agg(jsonb_build_object(
      'product_name', oi.product_name, 'quantity', oi.quantity,
      'unit_price', oi.unit_price, 'line_total', oi.line_total, 'owner_type', oi.owner_type,
      'seller_name', coalesce(s.business_name, 'VOSIVOSI Official Store')
    ) order by oi.created_at)
      from public.order_items oi left join public.sellers s on s.id = oi.seller_id where oi.order_id = o.id), '[]'::jsonb),
    coalesce((select jsonb_agg(x.payload order by x.created_at) from (
      select so.created_at, jsonb_build_object(
        'id', so.id, 'fulfilment_type', 'seller', 'order_number', so.order_number,
        'seller_name', s.business_name, 'status', so.status, 'payment_status', so.payment_status,
        'subtotal', so.subtotal, 'delivery_fee', so.delivery_fee, 'total', so.total
      ) payload
      from public.seller_orders so join public.sellers s on s.id = so.seller_id where so.buyer_order_id = o.id
      union all
      select pf.created_at, jsonb_build_object(
        'id', pf.id, 'fulfilment_type', 'platform', 'order_number', pf.order_number,
        'seller_name', 'VOSIVOSI Official Store', 'status', pf.status, 'payment_status', pf.payment_status,
        'subtotal', pf.subtotal, 'delivery_fee', pf.delivery_fee, 'total', pf.subtotal + pf.delivery_fee
      ) payload
      from public.platform_order_fulfilments pf where pf.order_id = o.id
    ) x), '[]'::jsonb)
  from public.orders o where p_status = 'all' or o.status = p_status order by o.created_at desc limit 200;
end;
$function$;
revoke all on function private.vosivosi_admin_list_orders(text) from public, anon, authenticated;
grant execute on function private.vosivosi_admin_list_orders(text) to authenticated;

-- 7. F-12: Buyer unpaid order cancellation / delivery-quote rejection RPC (releases reserved stock immediately)
create or replace function private.vosivosi_buyer_cancel_unpaid_order(
  p_order_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_order public.orders%rowtype;
  v_reservation record;
  v_seller_order record;
  v_new_quote_status text;
  v_prev_reason text := coalesce(current_setting('vosivosi.stock_movement_reason', true), '');
  v_prev_note text := coalesce(current_setting('vosivosi.stock_movement_note', true), '');
begin
  if (select auth.uid()) is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  select * into v_order from public.orders
    where id = p_order_id and buyer_id = (select auth.uid()) for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  if v_order.status <> 'pending' or v_order.payment_status <> 'unpaid' then
    raise exception 'Only unpaid pending orders can be cancelled' using errcode = 'P0001';
  end if;

  v_new_quote_status := case
    when v_order.delivery_quote_status = 'quoted' then 'rejected'
    else v_order.delivery_quote_status
  end;

  perform set_config('vosivosi.stock_movement_reason', 'order_cancellation', true);
  perform set_config('vosivosi.stock_movement_note', 'Buyer cancelled unpaid order ' || v_order.order_number, true);

  for v_reservation in
    select id, product_id, quantity
    from public.inventory_reservations
    where order_id = p_order_id and status = 'reserved'
    order by product_id
    for update
  loop
    update public.products
      set stock_quantity = stock_quantity + v_reservation.quantity, updated_at = now()
      where id = v_reservation.product_id;
    update public.inventory_reservations
      set status = 'released', released_at = now()
      where id = v_reservation.id;
  end loop;

  perform set_config('vosivosi.stock_movement_reason', v_prev_reason, true);
  perform set_config('vosivosi.stock_movement_note', v_prev_note, true);

  update public.orders
    set status = 'cancelled',
        delivery_quote_status = v_new_quote_status,
        updated_at = now()
    where id = p_order_id;

  update public.order_payment_attempts
    set status = 'cancelled', updated_at = now()
    where order_id = p_order_id and status in ('awaiting_provider', 'pending');

  update public.platform_order_fulfilments
    set status = 'cancelled', updated_at = now()
    where order_id = p_order_id and payment_status = 'unpaid';

  for v_seller_order in
    update public.seller_orders
      set status = 'cancelled',
          delivery_quote_status = v_new_quote_status,
          updated_at = now()
      where buyer_order_id = p_order_id and payment_status = 'unpaid'
      returning id, seller_id
  loop
    insert into public.seller_order_events(seller_order_id, seller_id, event_type, previous_status, new_status, note, actor_user_id)
    values (
      v_seller_order.id, v_seller_order.seller_id, 'buyer_cancelled', 'confirmed', 'cancelled',
      coalesce(nullif(left(trim(p_reason), 500), ''), 'Cancelled by buyer before payment.'),
      (select auth.uid())
    );
  end loop;

  insert into public.order_events(order_id, order_number, kind, old_value, new_value)
  values (p_order_id, v_order.order_number, 'buyer_cancelled', 'pending', 'cancelled');

  return jsonb_build_object(
    'order_id', p_order_id,
    'status', 'cancelled',
    'delivery_quote_status', v_new_quote_status
  );
end;
$function$;
revoke all on function private.vosivosi_buyer_cancel_unpaid_order(uuid, text) from public, anon, authenticated;
grant execute on function private.vosivosi_buyer_cancel_unpaid_order(uuid, text) to authenticated;

create or replace function public.vosivosi_buyer_cancel_unpaid_order(
  p_order_id uuid,
  p_reason text default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $function$
  select private.vosivosi_buyer_cancel_unpaid_order(p_order_id, p_reason);
$function$;
revoke all on function public.vosivosi_buyer_cancel_unpaid_order(uuid, text) from public, anon;
grant execute on function public.vosivosi_buyer_cancel_unpaid_order(uuid, text) to authenticated;

-- 8. F-13: Atomic buyer default delivery address RPC (eliminates partial-failure window)
create or replace function public.vosivosi_buyer_set_default_address(p_address_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := (select auth.uid());
  v_target uuid;
begin
  if v_uid is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  select id into v_target from public.buyer_addresses
    where id = p_address_id and user_id = v_uid for update;
  if v_target is null then raise exception 'Address not found' using errcode = 'P0002'; end if;

  update public.buyer_addresses
    set is_default = false, updated_at = now()
    where user_id = v_uid and is_default = true and id <> v_target;

  update public.buyer_addresses
    set is_default = true, updated_at = now()
    where id = v_target and user_id = v_uid;

  return v_target;
end;
$function$;
revoke all on function public.vosivosi_buyer_set_default_address(uuid) from public, anon;
grant execute on function public.vosivosi_buyer_set_default_address(uuid) to authenticated;

-- 9. F-14: Roll up parent orders.status to 'completed' when ALL seller + platform fulfilments reach 'delivered',
--    plus add missing composite/partial indexes for storefront, buyer orders, and admin queues.
create or replace function private.vosivosi_sync_parent_order_completion(p_parent_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_undelivered integer := 0;
  v_total_fulfilments integer := 0;
begin
  if p_parent_order_id is null then return; end if;
  select * into v_order from public.orders where id = p_parent_order_id for update;
  if not found or v_order.payment_status <> 'paid' or v_order.status <> 'confirmed' then
    return;
  end if;

  select
    (select count(*) from public.seller_orders where buyer_order_id = p_parent_order_id) +
    (select count(*) from public.platform_order_fulfilments where order_id = p_parent_order_id),
    (select count(*) from public.seller_orders where buyer_order_id = p_parent_order_id and status <> 'delivered') +
    (select count(*) from public.platform_order_fulfilments where order_id = p_parent_order_id and status <> 'delivered')
  into v_total_fulfilments, v_undelivered;

  if v_total_fulfilments > 0 and v_undelivered = 0 then
    update public.orders
      set status = 'completed', updated_at = now()
      where id = p_parent_order_id and status = 'confirmed';
    insert into public.order_events(order_id, order_number, kind, old_value, new_value)
      values (p_parent_order_id, v_order.order_number, 'order_completed', 'confirmed', 'completed');
  end if;
end;
$$;
revoke all on function private.vosivosi_sync_parent_order_completion(uuid) from public, anon, authenticated;

create or replace function private.vosivosi_trigger_parent_order_completion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'delivered' and old.status is distinct from 'delivered' then
    if tg_table_name = 'seller_orders' then
      perform private.vosivosi_sync_parent_order_completion(new.buyer_order_id);
    elsif tg_table_name = 'platform_order_fulfilments' then
      perform private.vosivosi_sync_parent_order_completion(new.order_id);
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.vosivosi_trigger_parent_order_completion() from public, anon, authenticated;

drop trigger if exists seller_orders_sync_parent_completion on public.seller_orders;
create trigger seller_orders_sync_parent_completion
  after update of status on public.seller_orders
  for each row execute function private.vosivosi_trigger_parent_order_completion();

drop trigger if exists platform_fulfilments_sync_parent_completion on public.platform_order_fulfilments;
create trigger platform_fulfilments_sync_parent_completion
  after update of status on public.platform_order_fulfilments
  for each row execute function private.vosivosi_trigger_parent_order_completion();

create index if not exists orders_buyer_created_idx
  on public.orders (buyer_id, created_at desc) where buyer_id is not null;
create index if not exists orders_status_created_idx
  on public.orders (status, created_at desc);
create index if not exists products_active_created_idx
  on public.products (created_at desc) where status = 'active';
create index if not exists products_seller_created_idx
  on public.products (seller_id, created_at desc) where seller_id is not null;

-- 10. F-17: Server-side seller financial summary RPC so available balance never truncates at PostgREST 1,000 rows
create or replace function public.vosivosi_seller_financial_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_seller_id uuid;
  v_ledger_net numeric(12,2);
  v_reserved_payouts numeric(12,2);
  v_paid_payouts numeric(12,2);
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  select id into v_seller_id
    from public.sellers
    where user_id = (select auth.uid()) and status = 'approved';
  if v_seller_id is null then
    raise exception 'Approved seller account required' using errcode = '42501';
  end if;

  select coalesce(sum(amount), 0)::numeric(12,2) into v_ledger_net
    from public.seller_ledger_entries
    where seller_id = v_seller_id;

  select
    coalesce(sum(amount) filter (where status in ('pending', 'approved')), 0)::numeric(12,2),
    coalesce(sum(amount) filter (where status = 'paid'), 0)::numeric(12,2)
  into v_reserved_payouts, v_paid_payouts
  from public.seller_payout_requests
  where seller_id = v_seller_id;

  return jsonb_build_object(
    'seller_id', v_seller_id,
    'ledger_net', v_ledger_net,
    'reserved_payouts', v_reserved_payouts,
    'paid_payouts', v_paid_payouts,
    'available_balance', (v_ledger_net - v_reserved_payouts - v_paid_payouts)
  );
end;
$$;
revoke all on function public.vosivosi_seller_financial_summary() from public, anon;
grant execute on function public.vosivosi_seller_financial_summary() to authenticated;
