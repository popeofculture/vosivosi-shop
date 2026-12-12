drop view if exists public.vosivosi_public_seller_directory;
drop function if exists public.vosivosi_public_seller_directory();

grant select (id, business_name, slug) on public.sellers to anon;

drop policy if exists sellers_public_directory_read on public.sellers;
create policy sellers_public_directory_read
on public.sellers
for select
to anon
using (status = 'approved');
