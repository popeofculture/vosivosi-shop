drop function if exists public.vosivosi_public_seller_directory();

create or replace view public.vosivosi_public_seller_directory
with (security_invoker = false)
as
select
  s.id as seller_id,
  s.business_name as shop_name,
  s.slug as shop_slug
from public.sellers as s
where s.status = 'approved'
  and nullif(btrim(s.business_name), '') is not null;

revoke all on public.vosivosi_public_seller_directory from public, anon, authenticated;
grant select on public.vosivosi_public_seller_directory to anon;
