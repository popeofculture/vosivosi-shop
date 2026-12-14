-- =============================================================================
-- VOSIVOSI STAGING PROJECT BOOTSTRAP (`vosivosi-staging` ONLY)
-- =============================================================================
-- PURPOSE:
--   Creates ONLY the 8 pre-migration baseline tables/functions that pre-date
--   `supabase/migrations/20261212091327_secure_admin_seller_review.sql` inside
--   a brand-new Supabase Staging project (where `auth`, `storage`, and `pg_cron`
--   already exist natively).
--
-- SAFETY GUARD:
--   Aborts immediately if `public.seller_orders` or `private.vosivosi_feature_flags`
--   already exist, ensuring this bootstrap script CANNOT run accidentally against
--   Production (`akbjwzkbxluaiedgfdqe`) or an already-migrated database.
--
-- NEXT STEP AFTER RUNNING THIS ON `vosivosi-staging`:
--   `supabase link --project-ref <STAGING_PROJECT_REF> && supabase db push`
--   (which applies all 23 repository migrations cleanly in order, keeping
--   `customer_checkout = false`).
-- =============================================================================

begin;

do $$
begin
  if to_regclass('public.seller_orders') is not null
     or to_regclass('private.vosivosi_feature_flags') is not null then
    raise exception
      'SAFETY ABORT: Target database already has marketplace migrations applied. Run this bootstrap ONLY on a brand-new Staging project.';
  end if;
end
$$;

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to service_role;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text check (full_name is null or char_length(full_name) <= 120),
  phone text check (phone is null or char_length(phone) <= 30),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
alter table public.profiles force row level security;
create policy profiles_select_own on public.profiles
  for select to authenticated using ((select auth.uid()) = id);
create policy profiles_insert_own on public.profiles
  for insert to authenticated with check ((select auth.uid()) = id);
create policy profiles_update_own on public.profiles
  for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
grant select on public.profiles to authenticated;

create table private.vosivosi_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  admin_role text not null default 'super_admin' check (admin_role in ('super_admin')),
  created_at timestamptz not null default now()
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  description text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.categories enable row level security;
create policy categories_public_read on public.categories
  for select to anon, authenticated using (is_active = true);
grant select on public.categories to anon, authenticated;

create table public.sellers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  business_name text not null check (char_length(trim(business_name)) between 2 and 100),
  slug text not null unique,
  seller_type text not null default 'individual' check (seller_type in ('individual', 'business')),
  description text check (description is null or char_length(description) <= 3000),
  contact_email text not null check (char_length(contact_email) between 3 and 254),
  phone text not null check (char_length(phone) between 5 and 30),
  city text not null check (char_length(city) between 2 and 80),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'suspended')),
  applied_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.sellers enable row level security;
alter table public.sellers force row level security;
create policy sellers_read_own on public.sellers
  for select to authenticated using ((select auth.uid()) = user_id);
create policy sellers_insert_own on public.sellers
  for insert to authenticated
  with check ((select auth.uid()) = user_id and status = 'pending' and reviewed_at is null and reviewed_by is null);
create policy sellers_update_own on public.sellers
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
revoke all on public.sellers from anon, authenticated;
grant select (id, user_id, business_name, slug, seller_type, description, contact_email, phone, city, status, applied_at, reviewed_at)
  on public.sellers to authenticated;
grant insert (user_id, business_name, slug, seller_type, description, contact_email, phone, city)
  on public.sellers to authenticated;
grant update (description, contact_email, phone, city)
  on public.sellers to authenticated;

create or replace function private.vosivosi_owns_seller(p_seller_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.sellers s
    where s.id = p_seller_id
      and s.user_id = (select auth.uid())
  );
$$;

create or replace function private.vosivosi_seller_is_approved(p_seller_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.sellers s
    where s.id = p_seller_id
      and s.status = 'approved'
  );
$$;

grant usage on schema private to anon, authenticated;
grant execute on function private.vosivosi_owns_seller(uuid) to anon, authenticated;
grant execute on function private.vosivosi_seller_is_approved(uuid) to anon, authenticated;

create table public.seller_application_events (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers(id) on delete cascade,
  event_type text not null,
  previous_status text,
  new_status text not null,
  actor_user_id uuid references auth.users(id) on delete set null,
  notes text,
  created_at timestamptz not null default now()
);
alter table public.seller_application_events enable row level security;

create table public.products (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers(id) on delete restrict,
  category_id uuid references public.categories(id) on delete set null,
  name text not null check (char_length(trim(name)) between 2 and 180),
  slug text not null unique,
  description text check (description is null or char_length(description) <= 10000),
  price numeric(12,2) not null check (price > 0),
  currency text not null default 'ZMW' check (currency = 'ZMW'),
  stock_quantity integer not null default 0 check (stock_quantity >= 0),
  image_urls text[] not null default '{}',
  status text not null default 'pending_review',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.products enable row level security;
alter table public.products force row level security;

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number text not null unique,
  region text not null default 'ZM',
  currency text not null default 'ZMW',
  amount numeric(12,2) not null check (amount > 0),
  items jsonb not null default '[]'::jsonb,
  customer_name text not null,
  email text not null,
  phone text not null,
  address text not null,
  city text not null,
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'failed', 'cancelled', 'completed')),
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'paid', 'refunded', 'review')),
  flw_transaction_id text,
  paid_amount numeric(12,2),
  paid_currency text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.orders enable row level security;

create table public.order_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  order_number text not null,
  kind text not null,
  old_value text,
  new_value text,
  created_at timestamptz not null default now()
);
alter table public.order_events enable row level security;

commit;
