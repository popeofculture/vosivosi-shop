create table if not exists private.vosivosi_feature_flags (
  flag_key text primary key,
  enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into private.vosivosi_feature_flags(flag_key,enabled)
values('customer_checkout',false)
on conflict(flag_key) do update set enabled=false,updated_at=now();

create or replace function private.vosivosi_enforce_checkout_launch_flag()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  if new.buyer_id is not null and not exists (
    select 1 from private.vosivosi_feature_flags where flag_key='customer_checkout' and enabled=true
  ) then
    raise exception 'Customer checkout is not open yet. Payment and delivery setup must be completed first.'
      using errcode='55000';
  end if;
  return new;
end;
$function$;
revoke all on function private.vosivosi_enforce_checkout_launch_flag() from public,anon,authenticated;
drop trigger if exists orders_require_checkout_launch_flag on public.orders;
create trigger orders_require_checkout_launch_flag before insert on public.orders
for each row execute function private.vosivosi_enforce_checkout_launch_flag();
