create or replace function public.vosivosi_public_seller_directory()
returns table (seller_id uuid, shop_name text, shop_slug text)
language sql
stable
security definer
set search_path = pg_catalog, public
as $function$
  select s.id, s.business_name, s.slug
  from public.sellers as s
  where s.status = 'approved'
    and nullif(btrim(s.business_name), '') is not null;
$function$;

revoke all on function public.vosivosi_public_seller_directory() from public, anon, authenticated;
grant execute on function public.vosivosi_public_seller_directory() to anon;
