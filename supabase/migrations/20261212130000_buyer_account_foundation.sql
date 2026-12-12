-- Buyer account foundation: private delivery address book.
-- One Supabase Auth identity can be both a buyer and a seller.
begin;

create table if not exists public.buyer_addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null default 'Home' check (char_length(label) between 1 and 40),
  recipient_name text not null check (char_length(recipient_name) between 2 and 120),
  phone text not null check (char_length(phone) between 5 and 30),
  address_line1 text not null check (char_length(address_line1) between 3 and 180),
  address_line2 text check (address_line2 is null or char_length(address_line2) <= 180),
  city text not null check (char_length(city) between 2 and 80),
  province text check (province is null or char_length(province) <= 80),
  postal_code text check (postal_code is null or char_length(postal_code) <= 20),
  country_code text not null default 'ZM' check (country_code = 'ZM'),
  delivery_instructions text check (delivery_instructions is null or char_length(delivery_instructions) <= 500),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint buyer_addresses_user_id_id_unique unique (user_id, id)
);

create index if not exists buyer_addresses_user_created_idx
  on public.buyer_addresses (user_id, created_at desc);
create unique index if not exists buyer_addresses_one_default_per_user_idx
  on public.buyer_addresses (user_id) where is_default;

alter table public.buyer_addresses enable row level security;
alter table public.buyer_addresses force row level security;

drop policy if exists buyer_addresses_select_own on public.buyer_addresses;
create policy buyer_addresses_select_own on public.buyer_addresses
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists buyer_addresses_insert_own on public.buyer_addresses;
create policy buyer_addresses_insert_own on public.buyer_addresses
  for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists buyer_addresses_update_own on public.buyer_addresses;
create policy buyer_addresses_update_own on public.buyer_addresses
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists buyer_addresses_delete_own on public.buyer_addresses;
create policy buyer_addresses_delete_own on public.buyer_addresses
  for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.buyer_addresses from anon, public;
grant select, insert, update, delete on public.buyer_addresses to authenticated;\n-- Profile writes are safe because the existing INSERT/UPDATE policies enforce auth.uid() ownership.\ngrant insert, update on public.profiles to authenticated;\n
grant all on public.buyer_addresses to service_role;

create or replace function public.vosivosi_buyer_addresses_set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  new.updated_at := now();
  return new;
end;
$function$;

revoke all on function public.vosivosi_buyer_addresses_set_updated_at() from public, anon, authenticated;

drop trigger if exists buyer_addresses_updated_at_trg on public.buyer_addresses;
create trigger buyer_addresses_updated_at_trg
before update on public.buyer_addresses
for each row execute function public.vosivosi_buyer_addresses_set_updated_at();

commit;
