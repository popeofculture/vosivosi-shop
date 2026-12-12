create or replace function private.vosivosi_expire_checkout_reservations()
returns integer language plpgsql security definer set search_path = ''
as $function$
declare v_reservation record; v_order_number text; v_seller_order record; v_released integer:=0;
begin
  for v_reservation in
    select r.id,r.order_id,r.product_id,r.quantity from public.inventory_reservations r
    where r.status='reserved' and r.expires_at<=now() order by r.expires_at,r.id for update skip locked
  loop
    update public.products set stock_quantity=stock_quantity+v_reservation.quantity,updated_at=now()
      where id=v_reservation.product_id;
    update public.inventory_reservations set status='released',released_at=now()
      where id=v_reservation.id and status='reserved';
    update public.orders set status='failed',updated_at=now()
      where id=v_reservation.order_id and status='pending' and payment_status='unpaid'
      returning order_number into v_order_number;
    if v_order_number is not null then
      update public.order_payment_attempts set status='expired',updated_at=now()
        where order_id=v_reservation.order_id and status in ('awaiting_provider','pending');
      insert into public.order_events(order_id,order_number,kind,old_value,new_value)
        values(v_reservation.order_id,v_order_number,'reservation_expired','pending','failed');
      for v_seller_order in
        update public.seller_orders set status='cancelled',updated_at=now()
        where buyer_order_id=v_reservation.order_id and payment_status='unpaid' and status='confirmed'
        returning id,seller_id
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
