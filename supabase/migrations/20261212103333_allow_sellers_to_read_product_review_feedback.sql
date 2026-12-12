drop policy if exists product_review_events_seller_read on public.product_review_events;
create policy product_review_events_seller_read on public.product_review_events
for select to authenticated
using (exists(select 1 from public.products p where p.id=product_review_events.product_id and p.owner_type='seller' and private.vosivosi_owns_seller(p.seller_id)));