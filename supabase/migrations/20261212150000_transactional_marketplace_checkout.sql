-- Transactional Zambia-first checkout, order snapshots, seller fulfilment splits and stock reservations.
-- Payment is not collected here. A verified Just Tap webhook will be a separate final integration.

alter table public.orders
  add column if not exists buyer_id uuid references auth.users(id) on delete restrict,
  add column if not exists idempotency_key uuid,
  add column if not exists delivery_address_snapshot jsonb,
  add column if not exists delivery_fee numeric(12,2) not null default 0,
  add column if not exists delivery_quote_status text not null default 'pending',
  add column if not exists payment_provider text,
  add column if not exists payment_reference text;

alter table public.orders
  add constraint orders_delivery_fee_nonnegative check (delivery_fee >= 0),
  add constraint orders_delivery_quote_status_valid check (delivery_quote_status in ('pending','quoted','accepted','rejected'));

alter table public.orders drop constraint if exists orders_paid_has_proof;
alter table public.orders
  add constraint orders_paid_has_proof check (
    payment_status <> 'paid'
    or (
      coalesce(payment_reference, flw_transaction_id) is not null
      and paid_at is not null
      and paid_amount is not null
      and paid_currency is not null
    )
  );

create unique index if not exists orders_buyer_idempotency_unique
  on public.orders (buyer_id, idempotency_key)
  where buyer_id is not null and idempotency_key is not null;
create unique index if not exists orders_payment_provider_reference_unique
  on public.orders (payment_provider, payment_reference)
  where payment_provider is not null and payment_reference is not null;

alter table public.seller_orders
  add column if not exists buyer_order_id uuid references public.orders(id) on delete restrict,
  add column if not exists delivery_quote_status text not null default 'pending';
alter table public.seller_orders
  add constraint seller_orders_delivery_quote_status_valid
  check (delivery_quote_status in ('pending','quoted','accepted','rejected'));
create index if not exists seller_orders_buyer_order_id_idx on public.seller_orders(buyer_order_id);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  product_id uuid references public.products(id) on delete set null,
  seller_id uuid references public.sellers(id) on delete restrict,
  owner_type text not null check (owner_type in ('seller','platform')),
  product_name text not null check (char_length(product_name) between 2 and 180),
  sku_snapshot text,
  quantity integer not null check (quantity between 1 and 20),
  unit_price numeric(12,2) not null check (unit_price > 0),
  line_total numeric(12,2) not null check (line_total > 0),
  created_at timestamptz not null default now(),
  constraint order_items_owner_consistency check (
    (owner_type = 'seller' and seller_id is not null)
    or (owner_type = 'platform' and seller_id is null)
  ),
  constraint order_items_unique_product_per_order unique (order_id, product_id)
);
create index if not exists order_items_buyer_order_idx on public.order_items(order_id);
create index if not exists order_items_seller_idx on public.order_items(seller_id) where seller_id is not null;

create table if not exists public.inventory_reservations (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete restrict,
  quantity integer not null check (quantity > 0),
  status text not null default 'reserved' check (status in ('reserved','committed','released')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  committed_at timestamptz,
  released_at timestamptz,
  constraint inventory_reservations_order_product_unique unique(order_id, product_id)
);
create index if not exists inventory_reservations_expiry_idx
  on public.inventory_reservations(expires_at) where status = 'reserved';
create index if not exists inventory_reservations_product_idx
  on public.inventory_reservations(product_id, status);

create table if not exists public.order_payment_attempts (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  provider text not null check (provider in ('unconfigured','just_tap','manual')),
  payment_method text not null default 'not_selected',
  amount numeric(12,2) not null check (amount > 0),
  currency text not null check (currency = 'ZMW'),
  status text not null default 'awaiting_provider'
    check (status in ('awaiting_provider','pending','succeeded','failed','expired','cancelled')),
  provider_reference text,
  idempotency_key uuid not null,
  provider_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint order_payment_attempts_order_idempotency_unique unique(order_id, idempotency_key)
);
create unique index if not exists order_payment_attempts_provider_reference_unique
  on public.order_payment_attempts(provider, provider_reference) where provider_reference is not null;

create table if not exists public.payment_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  provider_event_id text not null,
  order_id uuid references public.orders(id) on delete restrict,
  payload_sha256 text,
  processing_status text not null default 'received'
    check (processing_status in ('received','processed','ignored','failed')),
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  constraint payment_webhook_provider_event_unique unique(provider, provider_event_id)
);

alter table public.order_items enable row level security;
alter table public.order_items force row level security;
alter table public.inventory_reservations enable row level security;
alter table public.inventory_reservations force row level security;
alter table public.order_payment_attempts enable row level security;
alter table public.order_payment_attempts force row level security;
alter table public.payment_webhook_events enable row level security;
alter table public.payment_webhook_events force row level security;

drop policy if exists orders_buyer_read_own on public.orders;
create policy orders_buyer_read_own on public.orders for select to authenticated
  using (buyer_id = (select auth.uid()));

drop policy if exists order_items_buyer_or_seller_read on public.order_items;
create policy order_items_buyer_or_seller_read on public.order_items for select to authenticated
  using (
    exists (select 1 from public.orders o where o.id = order_items.order_id and o.buyer_id = (select auth.uid()))
    or (order_items.seller_id is not null
      and private.vosivosi_owns_seller(order_items.seller_id)
      and private.vosivosi_seller_is_approved(order_items.seller_id))
  );

drop policy if exists order_events_buyer_read_own on public.order_events;
create policy order_events_buyer_read_own on public.order_events for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_events.order_id and o.buyer_id = (select auth.uid())));

revoke all on public.orders, public.order_items, public.order_events from anon, authenticated;
grant select on public.orders, public.order_items, public.order_events to authenticated;
revoke all on public.inventory_reservations, public.order_payment_attempts, public.payment_webhook_events from anon, authenticated;

create or replace function public.vosivosi_expire_checkout_reservations()
returns integer language plpgsql security definer set search_path = ''
as $function$
declare
  v_reservation record;
  v_order_number text;
  v_seller_order record;
  v_released integer := 0;
begin
  for v_reservation in
    select r.id, r.order_id, r.product_id, r.quantity
    from public.inventory_reservations r
    where r.status = 'reserved' and r.expires_at <= now()
    order by r.expires_at, r.id
    for update skip locked
  loop
    update public.products set stock_quantity = stock_quantity + v_reservation.quantity, updated_at = now()
      where id = v_reservation.product_id;
    update public.inventory_reservations set status = 'released', released_at = now()
      where id = v_reservation.id and status = 'reserved';

    update public.orders set status = 'failed', updated_at = now()
      where id = v_reservation.order_id and status = 'pending' and payment_status = 'unpaid'
      returning order_number into v_order_number;

    if v_order_number is not null then
      insert into public.order_events(order_id, order_number, kind, old_value, new_value)
        values (v_reservation.order_id, v_order_number, 'reservation_expired', 'pending', 'failed');
      for v_seller_order in
        update public.seller_orders set status = 'cancelled', updated_at = now()
        where buyer_order_id = v_reservation.order_id and payment_status = 'unpaid' and status = 'confirmed'
        returning id, seller_id
      loop
        insert into public.seller_order_events(seller_order_id, seller_id, event_type, previous_status, new_status, note)
        values (v_seller_order.id, v_seller_order.seller_id, 'reservation_expired', 'confirmed', 'cancelled',
          'Payment was not completed before the stock reservation expired.');
      end loop;
      v_order_number := null;
    end if;
    v_released := v_released + 1;
  end loop;
  return v_released;
end;
$function$;
revoke all on function public.vosivosi_expire_checkout_reservations() from public, anon, authenticated;
grant execute on function public.vosivosi_expire_checkout_reservations() to service_role;

create or replace function public.vosivosi_create_checkout_order(p_items jsonb, p_address_id uuid, p_idempotency_key uuid)
returns jsonb language plpgsql security definer set search_path = ''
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

  select count(distinct x.product_id), coalesce(sum(x.quantity),0) into v_distinct_count, v_total_quantity
  from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer);
  if v_distinct_count < 1 or v_distinct_count > 10 or v_total_quantity > 50 then
    raise exception 'Your cart exceeds the checkout limits' using errcode = '22023';
  end if;

  select * into v_existing from public.orders where buyer_id = v_user_id and idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('order_id', v_existing.id, 'order_number', v_existing.order_number,
      'amount', v_existing.amount, 'currency', v_existing.currency, 'payment_status', v_existing.payment_status,
      'delivery_quote_status', v_existing.delivery_quote_status, 'replayed', true);
  end if;

  perform public.vosivosi_expire_checkout_reservations();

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
  v_address_snapshot := jsonb_build_object('recipient_name', v_address.recipient_name, 'phone', v_address.phone,
    'address_line1', v_address.address_line1, 'address_line2', v_address.address_line2, 'city', v_address.city,
    'province', v_address.province, 'postal_code', v_address.postal_code, 'country_code', 'ZM',
    'delivery_instructions', v_address.delivery_instructions);

  -- Deterministic row locking prevents two concurrent checkouts from overselling the same stock.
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
  insert into public.orders(id, order_number, region, currency, amount, items, customer_name, email, phone,
    address, city, status, payment_status, buyer_id, idempotency_key, delivery_address_snapshot,
    delivery_fee, delivery_quote_status)
  values(v_order_id, v_order_number, 'ZM', 'ZMW', v_subtotal, v_items_snapshot, v_address.recipient_name,
    v_email, v_address.phone, v_address_text, v_address.city, 'pending', 'unpaid', v_user_id,
    p_idempotency_key, v_address_snapshot, 0, 'pending');

  insert into public.order_items(order_id, product_id, seller_id, owner_type, product_name, sku_snapshot,
    quantity, unit_price, line_total)
  select v_order_id, x.product_id, x.seller_id, x.owner_type, x.product_name, x.sku,
    x.quantity, x.unit_price, x.line_total
  from jsonb_to_recordset(v_items_snapshot) as x(product_id uuid, seller_id uuid, owner_type text,
    product_name text, sku text, quantity integer, unit_price numeric, line_total numeric);

  for v_item in
    select x.product_id, sum(x.quantity)::integer as quantity
    from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer)
    group by x.product_id order by x.product_id
  loop
    update public.products set stock_quantity = stock_quantity - v_item.quantity, updated_at = now()
      where id = v_item.product_id and stock_quantity >= v_item.quantity;
    if not found then raise exception 'Stock changed during checkout. Please review your cart and try again' using errcode = 'P0001'; end if;
    insert into public.inventory_reservations(order_id, product_id, quantity, expires_at)
      values(v_order_id, v_item.product_id, v_item.quantity, now() + interval '30 minutes');
  end loop;

  for v_seller in
    select oi.seller_id, sum(oi.line_total)::numeric(12,2) as seller_subtotal
    from public.order_items oi where oi.order_id = v_order_id and oi.seller_id is not null
    group by oi.seller_id order by oi.seller_id
  loop
    v_seller_order_id := gen_random_uuid();
    v_seller_order_number := v_order_number || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    insert into public.seller_orders(id, checkout_reference, buyer_order_id, seller_id, order_number, currency,
      subtotal, delivery_fee, total, customer_name, customer_email, customer_phone, delivery_address,
      delivery_city, payment_status, status, delivery_quote_status)
    values(v_seller_order_id, v_order_id, v_order_id, v_seller.seller_id, v_seller_order_number, 'ZMW',
      v_seller.seller_subtotal, 0, v_seller.seller_subtotal, v_address.recipient_name, v_email,
      v_address.phone, v_address_text, v_address.city, 'unpaid', 'confirmed', 'pending');

    insert into public.seller_order_items(seller_order_id, seller_id, product_id, product_name, quantity, unit_price, line_total)
    select v_seller_order_id, oi.seller_id, oi.product_id, oi.product_name, oi.quantity, oi.unit_price, oi.line_total
    from public.order_items oi where oi.order_id = v_order_id and oi.seller_id = v_seller.seller_id;

    insert into public.seller_order_events(seller_order_id, seller_id, event_type, previous_status, new_status, note, actor_user_id)
    values(v_seller_order_id, v_seller.seller_id, 'order_created', null, 'confirmed',
      'Order created; awaiting payment verification and delivery quote.', v_user_id);
  end loop;

  insert into public.order_payment_attempts(order_id, provider, payment_method, amount, currency, status, idempotency_key)
  values(v_order_id, 'unconfigured', 'not_selected', v_subtotal, 'ZMW', 'awaiting_provider', p_idempotency_key);

  insert into public.order_events(order_id, order_number, kind, old_value, new_value)
  values(v_order_id, v_order_number, 'order_created', null, 'pending_payment');

  return jsonb_build_object('order_id', v_order_id, 'order_number', v_order_number, 'amount', v_subtotal,
    'currency', 'ZMW', 'payment_status', 'unpaid', 'delivery_quote_status', 'pending',
    'payment_message', 'No payment has been collected. Payment and delivery charges will be confirmed separately.',
    'reservation_expires_at', now() + interval '30 minutes', 'replayed', false);
end;
$function$;

revoke all on function public.vosivosi_create_checkout_order(jsonb, uuid, uuid) from public, anon;
grant execute on function public.vosivosi_create_checkout_order(jsonb, uuid, uuid) to authenticated;

create or replace function public.vosivosi_record_verified_payment(
  p_order_id uuid, p_provider text, p_provider_reference text, p_provider_event_id text,
  p_payload_sha256 text, p_amount numeric, p_currency text
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_order public.orders%rowtype;
  v_event_id uuid;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'Verified payment processing is restricted to the payment server' using errcode = '42501';
  end if;
  if p_provider not in ('just_tap','manual') or coalesce(trim(p_provider_reference),'') = ''
     or coalesce(trim(p_provider_event_id),'') = '' or p_amount is null or p_amount <= 0 or p_currency <> 'ZMW' then
    raise exception 'Invalid verified payment details' using errcode = '22023';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  if v_order.payment_status = 'paid' then
    if v_order.payment_provider = p_provider and v_order.payment_reference = p_provider_reference then
      return jsonb_build_object('order_id', p_order_id, 'status', 'already_paid');
    end if;
    raise exception 'Order already has a different verified payment' using errcode = '23505';
  end if;
  if v_order.status <> 'pending' or v_order.payment_status <> 'unpaid' then
    raise exception 'Order is not awaiting payment' using errcode = 'P0001';
  end if;
  if v_order.delivery_quote_status <> 'accepted' then
    raise exception 'Delivery quote must be accepted before payment can be confirmed' using errcode = 'P0001';
  end if;
  if p_currency <> v_order.currency or p_amount <> (v_order.amount + v_order.delivery_fee) then
    raise exception 'Verified payment amount or currency does not match the order' using errcode = '22023';
  end if;

  insert into public.payment_webhook_events(provider, provider_event_id, order_id, payload_sha256, processing_status, processed_at)
  values(p_provider, p_provider_event_id, p_order_id, p_payload_sha256, 'processed', now())
  on conflict(provider, provider_event_id) do nothing returning id into v_event_id;
  if v_event_id is null then return jsonb_build_object('order_id', p_order_id, 'status', 'duplicate_event'); end if;

  update public.orders set payment_status='paid', status='confirmed', payment_provider=p_provider,
    payment_reference=p_provider_reference, paid_amount=p_amount, paid_currency=p_currency, paid_at=now(), updated_at=now()
    where id=p_order_id;
  update public.seller_orders set payment_status='paid', delivery_quote_status='accepted', updated_at=now()
    where buyer_order_id=p_order_id;
  update public.inventory_reservations set status='committed', committed_at=now()
    where order_id=p_order_id and status='reserved';
  update public.order_payment_attempts set status='succeeded', provider=p_provider,
    provider_reference=p_provider_reference, updated_at=now()
    where order_id=p_order_id and status in ('awaiting_provider','pending');
  insert into public.order_events(order_id, order_number, kind, old_value, new_value)
    values(p_order_id, v_order.order_number, 'payment_verified', 'unpaid', 'paid');
  return jsonb_build_object('order_id', p_order_id, 'status', 'paid');
end;
$function$;
revoke all on function public.vosivosi_record_verified_payment(uuid,text,text,text,text,numeric,text) from public, anon, authenticated;
grant execute on function public.vosivosi_record_verified_payment(uuid,text,text,text,text,numeric,text) to service_role;
