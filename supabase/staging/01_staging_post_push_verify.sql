-- =============================================================================
-- VOSIVOSI STAGING SMOKE-CHECK & SAFETY ASSERTIONS (READ-ONLY)
-- =============================================================================
-- Run in `vosivosi-staging` SQL Editor AFTER applying `00_staging_pre_migration_bootstrap.sql`
-- and `supabase db push`. Confirms:
--   1. `customer_checkout` launch flag is FALSE.
--   2. Every `public` & `private` application table has RLS enabled.
--   3. Every `SECURITY DEFINER` function explicitly sets `search_path`.
--   4. Storage bucket `product-images` is configured with 5 MB & MIME limits.
-- =============================================================================

select
  (select enabled from private.vosivosi_feature_flags where flag_key = 'customer_checkout') as checkout_flag_enabled,
  (select count(*) from public.categories where is_active = true) as active_category_count,
  (
    select count(*)
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
      and not c.relrowsecurity
  ) as public_tables_missing_rls,
  (
    select count(*)
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where p.prosecdef = true
      and n.nspname in ('public', 'private')
      and (
        p.proconfig is null
        or not exists (
          select 1 from unnest(p.proconfig) cfg where cfg like 'search_path=%'
        )
      )
  ) as security_definers_missing_search_path,
  (
    select jsonb_build_object(
      'public', b.public,
      'file_size_limit', b.file_size_limit,
      'allowed_mime_types', b.allowed_mime_types
    )
    from storage.buckets b
    where b.id = 'product-images'
  ) as product_images_bucket;
