create or replace function public.vosivosi_admin_review_product(p_product_id uuid,p_decision text,p_notes text default null)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_actor uuid; v_old text; v_new text; v_owner text;
begin
 v_actor:=(select auth.uid());
 if v_actor is null or not exists(select 1 from private.vosivosi_admins a where a.user_id=v_actor and a.admin_role='super_admin') then raise exception 'Administrator access required' using errcode='42501'; end if;
 if p_decision not in ('approved','rejected','changes_requested','suspended','reinstated','archived') then raise exception 'Invalid product decision' using errcode='22023'; end if;
 if p_decision in ('rejected','changes_requested','suspended') and coalesce(trim(p_notes),'')='' then raise exception 'A reason is required for rejection, requested changes or suspension' using errcode='22023'; end if;
 select status,owner_type into v_old,v_owner from public.products where id=p_product_id for update;
 if not found then raise exception 'Product not found' using errcode='P0002'; end if;
 if p_decision in ('approved','reinstated') then v_new:='active';
 elsif p_decision='rejected' then v_new:='rejected';
 elsif p_decision='changes_requested' then v_new:='changes_requested';
 elsif p_decision='suspended' then v_new:='suspended'; else v_new:='archived'; end if;
 if v_owner='platform' and p_decision in ('rejected','changes_requested') then raise exception 'Correct platform-owned products directly in Vosivosi Stock'; end if;
 if p_decision='approved' and v_old not in ('pending_review','changes_requested') then raise exception 'Only submitted products or products awaiting changes can be approved'; end if;
 if p_decision='reinstated' and v_old<>'suspended' then raise exception 'Only suspended products can be reinstated'; end if;
 update public.products set status=v_new,updated_at=now() where id=p_product_id;
 insert into public.product_review_events(product_id,actor_user_id,event_type,previous_status,new_status,notes)
 values(p_product_id,v_actor,p_decision,v_old,v_new,nullif(left(trim(coalesce(p_notes,'')),1000),''));
 return jsonb_build_object('product_id',p_product_id,'status',v_new);
end; $$;
revoke all on function public.vosivosi_admin_review_product(uuid,text,text) from public,anon;
grant execute on function public.vosivosi_admin_review_product(uuid,text,text) to authenticated;