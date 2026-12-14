-- =============================================================================
-- VOSIVOSI READ-ONLY SCHEMA CATALOGUE SNAPSHOT QUERY
-- =============================================================================
-- SAFETY GUARANTEES:
--   1. Strictly READ-ONLY: executes ONLY `SELECT` against PostgreSQL system
--      catalogues (`information_schema`, `pg_catalog`).
--   2. Exports ZERO customer data, ZERO rows from application tables, and
--      ZERO secrets, passwords, tokens, or API keys.
--   3. Safe to run in the Supabase Dashboard SQL Editor (as a single query
--      returning 1 JSON object) or via `psql -X -t -A -f` in a read-only session.
--
-- HOW TO USE:
--   1. Open Supabase Dashboard -> SQL Editor (read-only query) -> paste & run.
--   2. Copy the returned `schema_catalog_json` value into a local file outside
--      Git (e.g. `/tmp/prod-catalog.json`) or pass it to:
--        `node scripts/compare-schema-catalog.mjs /tmp/prod-catalog.json`
-- =============================================================================

with target_schemas as (
  select unnest(array['public', 'private']) as schema_name
),
tables_info as (
  select
    n.nspname as schema_name,
    c.relname as table_name,
    c.relrowsecurity as rls_enabled,
    c.relforcerowsecurity as rls_forced
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in (select schema_name from target_schemas)
    and c.relkind = 'r'
  order by n.nspname, c.relname
),
columns_info as (
  select
    c.table_schema as schema_name,
    c.table_name,
    c.column_name,
    c.ordinal_position,
    c.data_type,
    c.udt_name,
    c.is_nullable,
    c.character_maximum_length,
    c.numeric_precision,
    c.numeric_scale
  from information_schema.columns c
  where c.table_schema in (select schema_name from target_schemas)
  order by c.table_schema, c.table_name, c.ordinal_position
),
constraints_info as (
  select
    n.nspname as schema_name,
    t.relname as table_name,
    con.conname as constraint_name,
    con.contype as constraint_type,
    pg_get_constraintdef(con.oid, true) as definition
  from pg_constraint con
  join pg_class t on t.oid = con.conrelid
  join pg_namespace n on n.oid = t.relnamespace
  where n.nspname in (select schema_name from target_schemas)
    and t.relkind = 'r'
  order by n.nspname, t.relname, con.conname
),
policies_info as (
  select
    schemaname as schema_name,
    tablename as table_name,
    policyname as policy_name,
    permissive,
    roles::text[] as roles,
    cmd as command,
    qual as using_expr,
    with_check as with_check_expr
  from pg_policies
  where schemaname in ('public', 'private', 'storage')
  order by schemaname, tablename, policyname
),
functions_info as (
  select
    n.nspname as schema_name,
    p.proname as function_name,
    pg_get_function_identity_arguments(p.oid) as identity_args,
    pg_get_function_result(p.oid) as return_type,
    p.prosecdef as security_definer,
    coalesce(p.proconfig, array[]::text[]) as proconfig
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in (select schema_name from target_schemas)
  order by n.nspname, p.proname, identity_args
),
triggers_info as (
  select
    n.nspname as schema_name,
    c.relname as table_name,
    tg.tgname as trigger_name,
    pg_get_triggerdef(tg.oid, true) as definition
  from pg_trigger tg
  join pg_class c on c.oid = tg.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
  where not tg.tgisinternal
    and n.nspname in (select schema_name from target_schemas)
  order by n.nspname, c.relname, tg.tgname
)
select jsonb_pretty(
  jsonb_build_object(
    'snapshot_kind', 'vosivosi_readonly_catalog_v1',
    'tables', coalesce((select jsonb_agg(to_jsonb(t)) from tables_info t), '[]'::jsonb),
    'columns', coalesce((select jsonb_agg(to_jsonb(col)) from columns_info col), '[]'::jsonb),
    'constraints', coalesce((select jsonb_agg(to_jsonb(con)) from constraints_info con), '[]'::jsonb),
    'policies', coalesce((select jsonb_agg(to_jsonb(pol)) from policies_info pol), '[]'::jsonb),
    'functions', coalesce((select jsonb_agg(to_jsonb(fn)) from functions_info fn), '[]'::jsonb),
    'triggers', coalesce((select jsonb_agg(to_jsonb(trg)) from triggers_info trg), '[]'::jsonb)
  )
) as schema_catalog_json;
