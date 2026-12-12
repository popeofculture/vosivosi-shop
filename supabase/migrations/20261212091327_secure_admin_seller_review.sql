-- Secure single-administrator seller review workflow.
-- Admin identity is stored by Supabase Auth user UUID in private.vosivosi_admins.
-- No browser-supplied role, email, or actor ID is trusted.

create or replace function public.vosivosi_admin_list_sellers(
  p_status text default 'pending'
)
returns table (
  id uuid,
  business_name text,
  slug text,
  description text,
  contact_email text,
  phone text,
  city text,
  seller_type text,
  status text,
  applied_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null or not exists (
    select 1
    from private.vosivosi_admins a
    where a.user_id = auth.uid()
      and a.admin_role = 'super_admin'
  ) then
    raise exception 'Administrator access required'
      using errcode = '42501';
  end if;

  if p_status is null or p_status not in
    ('pending', 'approved', 'rejected', 'suspended', 'all') then
    raise exception 'Invalid seller status filter'
      using errcode = '22023';
  end if;

  return query
    select s.id, s.business_name, s.slug, s.description,
           s.contact_email, s.phone, s.city, s.seller_type,
           s.status, s.applied_at, s.reviewed_at, s.reviewed_by
    from public.sellers s
    where p_status = 'all' or s.status = p_status
    order by s.applied_at desc;
end;
$function$;

revoke all on function public.vosivosi_admin_list_sellers(text) from public;
revoke all on function public.vosivosi_admin_list_sellers(text) from anon;
grant execute on function public.vosivosi_admin_list_sellers(text) to authenticated;

create or replace function public.vosivosi_admin_review_seller(
  p_seller_id uuid,
  p_decision text,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid;
  v_updated_id uuid;
  v_notes text;
begin
  v_actor := auth.uid();

  if v_actor is null or not exists (
    select 1
    from private.vosivosi_admins a
    where a.user_id = v_actor
      and a.admin_role = 'super_admin'
  ) then
    raise exception 'Administrator access required'
      using errcode = '42501';
  end if;

  if p_seller_id is null
     or p_decision is null
     or p_decision not in ('approved', 'rejected') then
    raise exception 'A valid seller and decision are required'
      using errcode = '22023';
  end if;

  v_notes := nullif(left(trim(coalesce(p_notes, '')), 1000), '');

  if p_decision = 'rejected' and v_notes is null then
    raise exception 'A reason is required when rejecting an application'
      using errcode = '22023';
  end if;

  update public.sellers s
     set status = p_decision,
         reviewed_at = now(),
         reviewed_by = v_actor
   where s.id = p_seller_id
     and s.status = 'pending'
  returning s.id into v_updated_id;

  if v_updated_id is null then
    raise exception 'Seller application not found or no longer pending'
      using errcode = 'P0002';
  end if;

  insert into public.seller_application_events
    (seller_id, event_type, previous_status, new_status, actor_user_id, notes)
  values
    (v_updated_id, p_decision, 'pending', p_decision, v_actor, v_notes);

  return jsonb_build_object(
    'seller_id', v_updated_id,
    'status', p_decision,
    'reviewed_at', now()
  );
end;
$function$;

revoke all on function public.vosivosi_admin_review_seller(uuid, text, text) from public;
revoke all on function public.vosivosi_admin_review_seller(uuid, text, text) from anon;
grant execute on function public.vosivosi_admin_review_seller(uuid, text, text) to authenticated;
