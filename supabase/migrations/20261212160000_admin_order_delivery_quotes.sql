create or replace function private.vosivosi_admin_list_orders(p_status text default 'all')
returns table(id uuid,order_number text,customer_name text,customer_email text,customer_phone text,delivery_address_snapshot jsonb,amount numeric,delivery_fee numeric,delivery_quote_status text,status text,payment_status text,created_at timestamptz,items jsonb,seller_fulfilments jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
begin
  if (select auth.uid()) is null or not exists (
    select 1 from private.vosivosi_admins a
    where a.user_id=(select auth.uid()) and a.admin_role='super_admin'
  ) then raise exception 'Administrator access required' using errcode='42501'; end if;
  if p_status is null or p_status not in ('all','pending','confirmed','failed','cancelled') then
    raise exception 'Invalid order status filter' using errcode='22023';
  end if;
  return query
  select o.id,o.order_number,o.customer_name,o.email,o.phone,o.delivery_address_snapshot,o.amount,o.delivery_fee,
    o.delivery_quote_status,o.status,o.payment_status,o.created_at,
    coalesce((select jsonb_agg(jsonb_build_object('product_name',oi.product_name,'quantity',oi.quantity,
      'unit_price',oi.unit_price,'line_total',oi.line_total,'owner_type',oi.owner_type,
      'seller_name',coalesce(s.business_name,'VOSIVOSI Official Store')) order by oi.created_at)
      from public.order_items oi left join public.sellers s on s.id=oi.seller_id where oi.order_id=o.id),'[]'::jsonb),
    coalesce((select jsonb_agg(jsonb_build_object('order_number',so.order_number,'seller_name',s.business_name,
      'status',so.status,'payment_status',so.payment_status,'subtotal',so.subtotal,
      'delivery_fee',so.delivery_fee,'total',so.total) order by so.created_at)
      from public.seller_orders so join public.sellers s on s.id=so.seller_id where so.buyer_order_id=o.id),'[]'::jsonb)
  from public.orders o where p_status='all' or o.status=p_status order by o.created_at desc limit 200;
end;
$function$;

create or replace function private.vosivosi_admin_set_delivery_quote(p_order_id uuid,p_delivery_fee numeric,p_note text)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare v_order public.orders%rowtype; v_seller record; v_fee numeric(12,2);
  v_allocated numeric(12,2):=0; v_index integer:=0; v_count integer:=0;
begin
  if (select auth.uid()) is null or not exists (
    select 1 from private.vosivosi_admins a where a.user_id=(select auth.uid()) and a.admin_role='super_admin'
  ) then raise exception 'Administrator access required' using errcode='42501'; end if;
  if p_delivery_fee is null or p_delivery_fee<0 or p_delivery_fee>100000 then
    raise exception 'Enter a valid delivery fee between K0 and K100,000' using errcode='22023'; end if;
  if char_length(coalesce(trim(p_note),''))<3 or char_length(p_note)>1000 then
    raise exception 'A delivery quote note is required' using errcode='22023'; end if;
  select * into v_order from public.orders where id=p_order_id for update;
  if not found then raise exception 'Order not found' using errcode='P0002'; end if;
  if v_order.status<>'pending' or v_order.payment_status<>'unpaid' or v_order.delivery_quote_status<>'pending' then
    raise exception 'This order is not eligible for a new delivery quote' using errcode='P0001'; end if;
  select count(*) into v_count from public.seller_orders where buyer_order_id=p_order_id;
  update public.orders set delivery_fee=p_delivery_fee,delivery_quote_status='quoted',updated_at=now() where id=p_order_id;
  for v_seller in select id,subtotal from public.seller_orders where buyer_order_id=p_order_id order by id loop
    v_index:=v_index+1;
    if v_index=v_count then v_fee:=p_delivery_fee-v_allocated;
    else v_fee:=round(p_delivery_fee*v_seller.subtotal/v_order.amount,2); v_allocated:=v_allocated+v_fee; end if;
    update public.seller_orders set delivery_fee=v_fee,total=subtotal+v_fee,delivery_quote_status='quoted',updated_at=now()
      where id=v_seller.id;
    insert into public.seller_order_events(seller_order_id,seller_id,event_type,note,actor_user_id)
      select v_seller.id,so.seller_id,'delivery_quote_issued',left(trim(p_note),1000),(select auth.uid())
      from public.seller_orders so where so.id=v_seller.id;
  end loop;
  update public.order_payment_attempts set amount=v_order.amount+p_delivery_fee,updated_at=now()
    where order_id=p_order_id and status='awaiting_provider';
  insert into public.order_events(order_id,order_number,kind,old_value,new_value)
    values(p_order_id,v_order.order_number,'delivery_quote_issued','pending','quoted:'||p_delivery_fee::text||':'||left(trim(p_note),180));
  return jsonb_build_object('order_id',p_order_id,'delivery_fee',p_delivery_fee,'order_total',v_order.amount+p_delivery_fee,'status','quoted');
end;
$function$;

create or replace function private.vosivosi_buyer_accept_delivery_quote(p_order_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare v_order public.orders%rowtype;
begin
  if (select auth.uid()) is null then raise exception 'Authentication required' using errcode='28000'; end if;
  select * into v_order from public.orders where id=p_order_id and buyer_id=(select auth.uid()) for update;
  if not found then raise exception 'Order not found' using errcode='P0002'; end if;
  if v_order.status<>'pending' or v_order.payment_status<>'unpaid' or v_order.delivery_quote_status<>'quoted' then
    raise exception 'This order does not have a delivery quote awaiting acceptance' using errcode='P0001'; end if;
  update public.orders set delivery_quote_status='accepted',updated_at=now() where id=p_order_id;
  update public.seller_orders set delivery_quote_status='accepted',updated_at=now() where buyer_order_id=p_order_id;
  update public.order_payment_attempts set amount=v_order.amount+v_order.delivery_fee,updated_at=now()
    where order_id=p_order_id and status='awaiting_provider';
  insert into public.order_events(order_id,order_number,kind,old_value,new_value)
    values(p_order_id,v_order.order_number,'delivery_quote_accepted','quoted','accepted');
  return jsonb_build_object('order_id',p_order_id,'delivery_fee',v_order.delivery_fee,
    'order_total',v_order.amount+v_order.delivery_fee,'status','accepted','payment_status','unpaid');
end;
$function$;

revoke all on function private.vosivosi_admin_list_orders(text) from public,anon,authenticated;
grant execute on function private.vosivosi_admin_list_orders(text) to authenticated;
revoke all on function private.vosivosi_admin_set_delivery_quote(uuid,numeric,text) from public,anon,authenticated;
grant execute on function private.vosivosi_admin_set_delivery_quote(uuid,numeric,text) to authenticated;
revoke all on function private.vosivosi_buyer_accept_delivery_quote(uuid) from public,anon,authenticated;
grant execute on function private.vosivosi_buyer_accept_delivery_quote(uuid) to authenticated;

create or replace function public.vosivosi_admin_list_orders(p_status text default 'all')
returns table(id uuid,order_number text,customer_name text,customer_email text,customer_phone text,delivery_address_snapshot jsonb,amount numeric,delivery_fee numeric,delivery_quote_status text,status text,payment_status text,created_at timestamptz,items jsonb,seller_fulfilments jsonb)
language sql security invoker set search_path = ''
as $function$ select * from private.vosivosi_admin_list_orders(p_status); $function$;
revoke all on function public.vosivosi_admin_list_orders(text) from public,anon;
grant execute on function public.vosivosi_admin_list_orders(text) to authenticated;

create or replace function public.vosivosi_admin_set_delivery_quote(p_order_id uuid,p_delivery_fee numeric,p_note text)
returns jsonb language sql security invoker set search_path = ''
as $function$ select private.vosivosi_admin_set_delivery_quote(p_order_id,p_delivery_fee,p_note); $function$;
revoke all on function public.vosivosi_admin_set_delivery_quote(uuid,numeric,text) from public,anon;
grant execute on function public.vosivosi_admin_set_delivery_quote(uuid,numeric,text) to authenticated;

create or replace function public.vosivosi_buyer_accept_delivery_quote(p_order_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $function$ select private.vosivosi_buyer_accept_delivery_quote(p_order_id); $function$;
revoke all on function public.vosivosi_buyer_accept_delivery_quote(uuid) from public,anon;
grant execute on function public.vosivosi_buyer_accept_delivery_quote(uuid) to authenticated;
