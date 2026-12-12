alter function public.vosivosi_create_checkout_order(jsonb, uuid, uuid) set schema private;
alter function public.vosivosi_expire_checkout_reservations() set schema private;
alter function public.vosivosi_record_verified_payment(uuid, text, text, text, text, numeric, text) set schema private;

grant usage on schema private to authenticated, service_role;
revoke all on function private.vosivosi_create_checkout_order(jsonb, uuid, uuid) from public, anon, authenticated;
grant execute on function private.vosivosi_create_checkout_order(jsonb, uuid, uuid) to authenticated;
revoke all on function private.vosivosi_expire_checkout_reservations() from public, anon, authenticated;
grant execute on function private.vosivosi_expire_checkout_reservations() to service_role;
revoke all on function private.vosivosi_record_verified_payment(uuid, text, text, text, text, numeric, text) from public, anon, authenticated;
grant execute on function private.vosivosi_record_verified_payment(uuid, text, text, text, text, numeric, text) to service_role;

create or replace function public.vosivosi_create_checkout_order(p_items jsonb, p_address_id uuid, p_idempotency_key uuid)
returns jsonb language sql security invoker set search_path = ''
as $function$ select private.vosivosi_create_checkout_order(p_items, p_address_id, p_idempotency_key); $function$;
revoke all on function public.vosivosi_create_checkout_order(jsonb, uuid, uuid) from public, anon;
grant execute on function public.vosivosi_create_checkout_order(jsonb, uuid, uuid) to authenticated;

create or replace function public.vosivosi_expire_checkout_reservations()
returns integer language sql security invoker set search_path = ''
as $function$ select private.vosivosi_expire_checkout_reservations(); $function$;
revoke all on function public.vosivosi_expire_checkout_reservations() from public, anon, authenticated;
grant execute on function public.vosivosi_expire_checkout_reservations() to service_role;

create or replace function public.vosivosi_record_verified_payment(
  p_order_id uuid, p_provider text, p_provider_reference text, p_provider_event_id text,
  p_payload_sha256 text, p_amount numeric, p_currency text
)
returns jsonb language sql security invoker set search_path = ''
as $function$
  select private.vosivosi_record_verified_payment(
    p_order_id, p_provider, p_provider_reference, p_provider_event_id,
    p_payload_sha256, p_amount, p_currency
  );
$function$;
revoke all on function public.vosivosi_record_verified_payment(uuid, text, text, text, text, numeric, text) from public, anon, authenticated;
grant execute on function public.vosivosi_record_verified_payment(uuid, text, text, text, text, numeric, text) to service_role;
