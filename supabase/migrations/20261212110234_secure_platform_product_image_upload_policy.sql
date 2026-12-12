-- Restrict platform-owned product image uploads to the verified Vosivosi administrator.
grant usage on schema private to supabase_storage_admin;
grant execute on function private.vosivosi_is_admin() to supabase_storage_admin;

drop policy if exists platform_product_images_admin_insert on storage.objects;
create policy platform_product_images_admin_insert
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'product-images'
  and (storage.foldername(name))[1] = 'platform'
  and (select private.vosivosi_is_admin())
);
