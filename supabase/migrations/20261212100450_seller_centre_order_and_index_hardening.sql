-- Harden seller fulfilment and index the new foreign keys.
create index if not exists seller_inventory_movements_product_idx on public.seller_inventory_movements(product_id);
create index if not exists seller_inventory_movements_actor_idx on public.seller_inventory_movements(actor_user_id);
create index if not exists seller_order_items_seller_idx on public.seller_order_items(seller_id);
create index if not exists seller_order_items_product_idx on public.seller_order_items(product_id);
create index if not exists seller_order_events_seller_idx on public.seller_order_events(seller_id);
create index if not exists seller_order_events_actor_idx on public.seller_order_events(actor_user_id);
create index if not exists seller_payout_events_request_idx on public.seller_payout_events(payout_request_id);
create index if not exists seller_payout_events_seller_idx on public.seller_payout_events(seller_id);
create index if not exists seller_payout_events_actor_idx on public.seller_payout_events(actor_user_id);
create index if not exists seller_payout_requests_reviewer_idx on public.seller_payout_requests(reviewed_by);
create or replace function public.vosivosi_seller_update_order_status(p_order_id uuid,p_new_status text,p_tracking_reference text default null,p_note text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_order public.seller_orders%rowtype;
begin
 if (select auth.uid()) is null then raise exception 'Authentication required'; end if;
 select so.* into v_order from public.seller_orders so join public.sellers s on s.id=so.seller_id
 where so.id=p_order_id and s.user_id=(select auth.uid()) and s.status='approved' for update of so;
 if not found then raise exception 'Order not found or access denied'; end if;
 if v_order.payment_status <> 'paid' then raise exception 'Only payment-confirmed orders can be processed'; end if;
 if p_new_status not in('processing','shipped') then raise exception 'Unsupported seller order transition'; end if;
 if (p_new_status='processing' and v_order.status<>'confirmed') or (p_new_status='shipped' and v_order.status<>'processing') then
  raise exception 'This order cannot move from % to %',v_order.status,p_new_status; end if;
 if p_new_status='shipped' and coalesce(trim(p_tracking_reference),'')='' then raise exception 'A tracking or delivery reference is required before dispatch'; end if;
 update public.seller_orders set status=p_new_status,
 tracking_reference=case when p_new_status='shipped' then left(trim(p_tracking_reference),120) else tracking_reference end,
 fulfilment_note=case when p_note is null then fulfilment_note else left(trim(p_note),1000) end,
 shipped_at=case when p_new_status='shipped' then now() else shipped_at end,updated_at=now() where id=p_order_id;
 insert into public.seller_order_events(seller_order_id,seller_id,event_type,previous_status,new_status,note,actor_user_id)
 values(p_order_id,v_order.seller_id,'status_changed',v_order.status,p_new_status,nullif(left(trim(p_note),1000),''),(select auth.uid()));
 return jsonb_build_object('order_id',p_order_id,'status',p_new_status);
end; $$;
