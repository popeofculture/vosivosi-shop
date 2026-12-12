-- Platform-owned inventory uses its own fulfilment record. Buyer and seller accounts can
-- read only the fulfilment rows belonging to their own parent order.
create table if not exists public.platform_order_fulfilments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete restrict,
  order_number text not null unique,
  subtotal numeric(12,2) not null check (subtotal > 0),
  status text not null default 'confirmed' check (status in ('confirmed','processing','shipped','delivered','cancelled')),
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid','paid','refunded','review')),
  tracking_reference text,
  fulfilment_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  shipped_at timestamptz,
  delivered_at timestamptz
);
alter table public.platform_order_fulfilments enable row level security;
alter table public.platform_order_fulfilments force row level security;
revoke all on public.platform_order_fulfilments from anon,authenticated;
grant select on public.platform_order_fulfilments to authenticated;
create policy platform_fulfilments_buyer_read_own on public.platform_order_fulfilments
for select to authenticated using (exists (
  select 1 from public.orders o where o.id=platform_order_fulfilments.order_id and o.buyer_id=(select auth.uid())
));

create policy seller_orders_buyer_read_own on public.seller_orders
for select to authenticated using (exists (
  select 1 from public.orders o where o.id=seller_orders.buyer_order_id and o.buyer_id=(select auth.uid())
));
create policy seller_order_items_buyer_read_own on public.seller_order_items
for select to authenticated using (exists (
  select 1 from public.seller_orders so join public.orders o on o.id=so.buyer_order_id
  where so.id=seller_order_items.seller_order_id and o.buyer_id=(select auth.uid())
));
create policy seller_order_events_buyer_read_own on public.seller_order_events
for select to authenticated using (exists (
  select 1 from public.seller_orders so join public.orders o on o.id=so.buyer_order_id
  where so.id=seller_order_events.seller_order_id and o.buyer_id=(select auth.uid())
));

create or replace function private.vosivosi_create_platform_fulfilment()
returns trigger language plpgsql security definer set search_path = ''
as $function$
declare v_order_number text;
begin
  if new.owner_type<>'platform' then return new; end if;
  select o.order_number into v_order_number from public.orders o where o.id=new.order_id;
  insert into public.platform_order_fulfilments(order_id,order_number,subtotal)
  values(new.order_id,v_order_number,new.line_total)
  on conflict(order_id) do update
    set subtotal=public.platform_order_fulfilments.subtotal+excluded.subtotal,updated_at=now();
  return new;
end;
$function$;
revoke all on function private.vosivosi_create_platform_fulfilment() from public,anon,authenticated;
drop trigger if exists order_items_create_platform_fulfilment on public.order_items;
create trigger order_items_create_platform_fulfilment after insert on public.order_items
for each row execute function private.vosivosi_create_platform_fulfilment();

create or replace function private.vosivosi_admin_list_orders(p_status text default 'all')
returns table(
  id uuid,order_number text,customer_name text,customer_email text,customer_phone text,
  delivery_address_snapshot jsonb,amount numeric,delivery_fee numeric,delivery_quote_status text,
  status text,payment_status text,created_at timestamptz,items jsonb,seller_fulfilments jsonb
)
language plpgsql stable security definer set search_path = ''
as $function$
begin
  if (select auth.uid()) is null or not exists (
    select 1 from private.vosivosi_admins a where a.user_id=(select auth.uid()) and a.admin_role='super_admin'
  ) then raise exception 'Administrator access required' using errcode='42501'; end if;
  if p_status is null or p_status not in ('all','pending','confirmed','failed','cancelled') then
    raise exception 'Invalid order status filter' using errcode='22023'; end if;
  return query
  select o.id,o.order_number,o.customer_name,o.email,o.phone,o.delivery_address_snapshot,o.amount,o.delivery_fee,
    o.delivery_quote_status,o.status,o.payment_status,o.created_at,
    coalesce((select jsonb_agg(jsonb_build_object('product_name',oi.product_name,'quantity',oi.quantity,
      'unit_price',oi.unit_price,'line_total',oi.line_total,'owner_type',oi.owner_type,
      'seller_name',coalesce(s.business_name,'VOSIVOSI Official Store')) order by oi.created_at)
      from public.order_items oi left join public.sellers s on s.id=oi.seller_id where oi.order_id=o.id),'[]'::jsonb),
    coalesce((select jsonb_agg(x.payload order by x.created_at) from (
      select so.created_at,jsonb_build_object('id',so.id,'fulfilment_type','seller','order_number',so.order_number,
        'seller_name',s.business_name,'status',so.status,'payment_status',so.payment_status,
        'subtotal',so.subtotal,'delivery_fee',so.delivery_fee,'total',so.total) payload
      from public.seller_orders so join public.sellers s on s.id=so.seller_id where so.buyer_order_id=o.id
      union all
      select pf.created_at,jsonb_build_object('id',pf.id,'fulfilment_type','platform','order_number',pf.order_number,
        'seller_name','VOSIVOSI Official Store','status',pf.status,'payment_status',pf.payment_status,
        'subtotal',pf.subtotal,'delivery_fee',0,'total',pf.subtotal) payload
      from public.platform_order_fulfilments pf where pf.order_id=o.id
    ) x),'[]'::jsonb)
  from public.orders o where p_status='all' or o.status=p_status order by o.created_at desc limit 200;
end;
$function$;
revoke all on function private.vosivosi_admin_list_orders(text) from public,anon,authenticated;
grant execute on function private.vosivosi_admin_list_orders(text) to authenticated;

create or replace function private.vosivosi_admin_update_platform_fulfilment(
  p_fulfilment_id uuid,p_new_status text,p_tracking_reference text,p_note text
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare v_fulfilment public.platform_order_fulfilments%rowtype;
begin
  if (select auth.uid()) is null or not exists (
    select 1 from private.vosivosi_admins a where a.user_id=(select auth.uid()) and a.admin_role='super_admin'
  ) then raise exception 'Administrator access required' using errcode='42501'; end if;
  if p_new_status not in ('processing','shipped','delivered') then raise exception 'Unsupported platform fulfilment transition' using errcode='22023'; end if;
  select * into v_fulfilment from public.platform_order_fulfilments where id=p_fulfilment_id for update;
  if not found then raise exception 'Platform fulfilment not found' using errcode='P0002'; end if;
  if v_fulfilment.payment_status<>'paid' then raise exception 'Only payment-confirmed fulfilments can be processed' using errcode='P0001'; end if;
  if (p_new_status='processing' and v_fulfilment.status<>'confirmed')
    or (p_new_status='shipped' and v_fulfilment.status<>'processing')
    or (p_new_status='delivered' and v_fulfilment.status<>'shipped') then
    raise exception 'This fulfilment cannot move from % to %',v_fulfilment.status,p_new_status; end if;
  if p_new_status='shipped' and coalesce(trim(p_tracking_reference),'')='' then
    raise exception 'A tracking or delivery reference is required before dispatch'; end if;
  update public.platform_order_fulfilments set status=p_new_status,
    tracking_reference=case when p_new_status='shipped' then left(trim(p_tracking_reference),120) else tracking_reference end,
    fulfilment_note=case when p_note is null then fulfilment_note else left(trim(p_note),1000) end,
    shipped_at=case when p_new_status='shipped' then now() else shipped_at end,
    delivered_at=case when p_new_status='delivered' then now() else delivered_at end,updated_at=now()
    where id=p_fulfilment_id;
  insert into public.order_events(order_id,order_number,kind,old_value,new_value)
    select pf.order_id,o.order_number,'platform_fulfilment_status_changed',v_fulfilment.status,p_new_status
    from public.platform_order_fulfilments pf join public.orders o on o.id=pf.order_id where pf.id=p_fulfilment_id;
  return jsonb_build_object('fulfilment_id',p_fulfilment_id,'status',p_new_status);
end;
$function$;
revoke all on function private.vosivosi_admin_update_platform_fulfilment(uuid,text,text,text) from public,anon,authenticated;
grant execute on function private.vosivosi_admin_update_platform_fulfilment(uuid,text,text,text) to authenticated;
create or replace function public.vosivosi_admin_update_platform_fulfilment(
  p_fulfilment_id uuid,p_new_status text,p_tracking_reference text,p_note text
)
returns jsonb language sql security invoker set search_path = ''
as $function$ select private.vosivosi_admin_update_platform_fulfilment($1,$2,$3,$4); $function$;
revoke all on function public.vosivosi_admin_update_platform_fulfilment(uuid,text,text,text) from public,anon;
grant execute on function public.vosivosi_admin_update_platform_fulfilment(uuid,text,text,text) to authenticated;

create or replace function private.vosivosi_expire_checkout_reservations()
returns integer language plpgsql security definer set search_path = ''
as $function$
declare v_reservation record; v_order_number text; v_seller_order record; v_released integer:=0;
begin
  for v_reservation in select r.id,r.order_id,r.product_id,r.quantity from public.inventory_reservations r
    where r.status='reserved' and r.expires_at<=now() order by r.expires_at,r.id for update skip locked
  loop
    update public.products set stock_quantity=stock_quantity+v_reservation.quantity,updated_at=now() where id=v_reservation.product_id;
    update public.inventory_reservations set status='released',released_at=now() where id=v_reservation.id and status='reserved';
    update public.orders set status='failed',updated_at=now()
      where id=v_reservation.order_id and status='pending' and payment_status='unpaid' returning order_number into v_order_number;
    if v_order_number is not null then
      update public.order_payment_attempts set status='expired',updated_at=now()
        where order_id=v_reservation.order_id and status in ('awaiting_provider','pending');
      update public.platform_order_fulfilments set status='cancelled',updated_at=now()
        where order_id=v_reservation.order_id and payment_status='unpaid' and status='confirmed';
      insert into public.order_events(order_id,order_number,kind,old_value,new_value)
        values(v_reservation.order_id,v_order_number,'reservation_expired','pending','failed');
      for v_seller_order in update public.seller_orders set status='cancelled',updated_at=now()
        where buyer_order_id=v_reservation.order_id and payment_status='unpaid' and status='confirmed' returning id,seller_id
      loop
        insert into public.seller_order_events(seller_order_id,seller_id,event_type,previous_status,new_status,note)
          values(v_seller_order.id,v_seller_order.seller_id,'reservation_expired','confirmed','cancelled',
            'Payment was not completed before the stock reservation expired.');
      end loop;
      v_order_number:=null;
    end if;
    v_released:=v_released+1;
  end loop;
  return v_released;
end;
$function$;
revoke all on function private.vosivosi_expire_checkout_reservations() from public,anon,authenticated;
grant execute on function private.vosivosi_expire_checkout_reservations() to service_role;

create or replace function private.vosivosi_record_verified_payment(
  p_order_id uuid,p_provider text,p_provider_reference text,p_provider_event_id text,
  p_payload_sha256 text,p_amount numeric,p_currency text
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare v_order public.orders%rowtype; v_event_id uuid;
begin
  if coalesce(auth.jwt()->>'role','')<>'service_role' then raise exception 'Verified payment processing is restricted to the payment server' using errcode='42501'; end if;
  if p_provider is null or p_provider not in ('just_tap','manual') or coalesce(trim(p_provider_reference),'')=''
    or coalesce(trim(p_provider_event_id),'')='' or p_amount is null or p_amount<=0
    or p_currency is null or p_currency<>'ZMW' then raise exception 'Invalid verified payment details' using errcode='22023'; end if;
  select * into v_order from public.orders where id=p_order_id for update;
  if not found then raise exception 'Order not found' using errcode='P0002'; end if;
  if v_order.payment_status='paid' then
    if v_order.payment_provider=p_provider and v_order.payment_reference=p_provider_reference then
      return jsonb_build_object('order_id',p_order_id,'status','already_paid'); end if;
    raise exception 'Order already has a different verified payment' using errcode='23505'; end if;
  if v_order.status<>'pending' or v_order.payment_status<>'unpaid' then raise exception 'Order is not awaiting payment' using errcode='P0001'; end if;
  if v_order.delivery_quote_status<>'accepted' then raise exception 'Delivery quote must be accepted before payment can be confirmed' using errcode='P0001'; end if;
  if p_currency<>v_order.currency or p_amount<>(v_order.amount+v_order.delivery_fee) then
    raise exception 'Verified payment amount or currency does not match the order' using errcode='22023'; end if;
  insert into public.payment_webhook_events(provider,provider_event_id,order_id,payload_sha256,processing_status,processed_at)
    values(p_provider,p_provider_event_id,p_order_id,p_payload_sha256,'processed',now())
    on conflict(provider,provider_event_id) do nothing returning id into v_event_id;
  if v_event_id is null then return jsonb_build_object('order_id',p_order_id,'status','duplicate_event'); end if;
  update public.orders set payment_status='paid',status='confirmed',payment_provider=p_provider,payment_reference=p_provider_reference,
    paid_amount=p_amount,paid_currency=p_currency,paid_at=now(),updated_at=now() where id=p_order_id;
  update public.seller_orders set payment_status='paid',delivery_quote_status='accepted',updated_at=now() where buyer_order_id=p_order_id;
  update public.platform_order_fulfilments set payment_status='paid',updated_at=now() where order_id=p_order_id;
  update public.inventory_reservations set status='committed',committed_at=now() where order_id=p_order_id and status='reserved';
  update public.order_payment_attempts set status='succeeded',provider=p_provider,provider_reference=p_provider_reference,updated_at=now()
    where order_id=p_order_id and status in ('awaiting_provider','pending');
  insert into public.order_events(order_id,order_number,kind,old_value,new_value)
    values(p_order_id,v_order.order_number,'payment_verified','unpaid','paid');
  return jsonb_build_object('order_id',p_order_id,'status','paid');
end;
$function$;
revoke all on function private.vosivosi_record_verified_payment(uuid,text,text,text,text,numeric,text) from public,anon,authenticated;
grant execute on function private.vosivosi_record_verified_payment(uuid,text,text,text,text,numeric,text) to service_role;

alter function public.vosivosi_seller_update_order_status(uuid,text,text,text) set schema private;
create or replace function private.vosivosi_seller_update_order_status(
  p_order_id uuid,p_new_status text,p_tracking_reference text default null,p_note text default null
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare v_order public.seller_orders%rowtype;
begin
  if (select auth.uid()) is null then raise exception 'Authentication required' using errcode='28000'; end if;
  select so.* into v_order from public.seller_orders so join public.sellers s on s.id=so.seller_id
    where so.id=p_order_id and s.user_id=(select auth.uid()) and s.status='approved' for update of so;
  if not found then raise exception 'Order not found or access denied' using errcode='42501'; end if;
  if v_order.payment_status<>'paid' then raise exception 'Only payment-confirmed orders can be processed' using errcode='P0001'; end if;
  if p_new_status not in ('processing','shipped','delivered') then raise exception 'Unsupported seller order transition' using errcode='22023'; end if;
  if (p_new_status='processing' and v_order.status<>'confirmed')
    or (p_new_status='shipped' and v_order.status<>'processing')
    or (p_new_status='delivered' and v_order.status<>'shipped') then
    raise exception 'This order cannot move from % to %',v_order.status,p_new_status; end if;
  if p_new_status='shipped' and coalesce(trim(p_tracking_reference),'')='' then
    raise exception 'A tracking or delivery reference is required before dispatch'; end if;
  update public.seller_orders set status=p_new_status,
    tracking_reference=case when p_new_status='shipped' then left(trim(p_tracking_reference),120) else tracking_reference end,
    fulfilment_note=case when p_note is null then fulfilment_note else left(trim(p_note),1000) end,
    shipped_at=case when p_new_status='shipped' then now() else shipped_at end,
    delivered_at=case when p_new_status='delivered' then now() else delivered_at end,updated_at=now()
    where id=p_order_id;
  insert into public.seller_order_events(seller_order_id,seller_id,event_type,previous_status,new_status,note,actor_user_id)
    values(p_order_id,v_order.seller_id,'status_changed',v_order.status,p_new_status,
      nullif(left(trim(p_note),1000),''),(select auth.uid()));
  return jsonb_build_object('order_id',p_order_id,'status',p_new_status);
end;
$function$;
revoke all on function private.vosivosi_seller_update_order_status(uuid,text,text,text) from public,anon,authenticated;
grant execute on function private.vosivosi_seller_update_order_status(uuid,text,text,text) to authenticated;
create or replace function public.vosivosi_seller_update_order_status(
  p_order_id uuid,p_new_status text,p_tracking_reference text default null,p_note text default null
)
returns jsonb language sql security invoker set search_path = ''
as $function$ select private.vosivosi_seller_update_order_status($1,$2,$3,$4); $function$;
revoke all on function public.vosivosi_seller_update_order_status(uuid,text,text,text) from public,anon;
grant execute on function public.vosivosi_seller_update_order_status(uuid,text,text,text) to authenticated;
