-- Tighten product data exposure and record every seller submission.
create or replace function private.vosivosi_is_admin()
returns boolean language sql stable security definer set search_path=''
as $$
 select exists(select 1 from private.vosivosi_admins a where a.user_id=(select auth.uid()) and a.admin_role='super_admin');
$$;
revoke all on function private.vosivosi_is_admin() from public,anon;
grant usage on schema private to authenticated;
grant execute on function private.vosivosi_is_admin() to authenticated;

drop policy if exists product_review_events_admin_read on public.product_review_events;
create policy product_review_events_admin_read on public.product_review_events for select to authenticated using ((select private.vosivosi_is_admin()));
drop policy if exists platform_inventory_movements_admin_read on public.platform_inventory_movements;
create policy platform_inventory_movements_admin_read on public.platform_inventory_movements for select to authenticated using ((select private.vosivosi_is_admin()));

drop policy if exists products_insert_approved_seller on public.products;
create policy products_insert_approved_seller on public.products for insert to authenticated
with check (owner_type='seller' and cost_price is null and sku is null and status in ('draft','pending_review')
 and private.vosivosi_owns_seller(seller_id) and private.vosivosi_seller_is_approved(seller_id));
drop policy if exists products_update_approved_owner on public.products;
create policy products_update_approved_owner on public.products for update to authenticated
using (owner_type='seller' and private.vosivosi_owns_seller(seller_id))
with check (owner_type='seller' and cost_price is null and status in ('draft','pending_review','archived')
 and private.vosivosi_owns_seller(seller_id) and private.vosivosi_seller_is_approved(seller_id));

revoke select on table public.products from anon,authenticated;
grant select(id,seller_id,category_id,name,slug,description,price,currency,stock_quantity,image_urls,status,created_at,updated_at,owner_type)
on public.products to anon,authenticated;
revoke insert on table public.products from authenticated;
grant insert(seller_id,category_id,name,slug,description,price,currency,stock_quantity,image_urls,status) on public.products to authenticated;
revoke update on table public.products from authenticated;
grant update(seller_id,category_id,name,slug,description,price,currency,stock_quantity,image_urls,status) on public.products to authenticated;

create or replace function private.record_product_submission_event()
returns trigger language plpgsql security definer set search_path=''
as $$
declare v_actor uuid;
begin
 if new.owner_type='seller' and new.status='pending_review'
    and (tg_op='INSERT' or old.status is distinct from new.status) then
   v_actor:=(select auth.uid());
   insert into public.product_review_events(product_id,actor_user_id,event_type,previous_status,new_status,notes)
   values(new.id,v_actor,'submitted',case when tg_op='INSERT' then null else old.status end,'pending_review',null);
 end if;
 return new;
end;
$$;
revoke all on function private.record_product_submission_event() from public,anon,authenticated;
drop trigger if exists products_record_submission_event on public.products;
create trigger products_record_submission_event after insert or update of status on public.products
for each row execute function private.record_product_submission_event();
