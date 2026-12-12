-- Vosivosi marketplace product moderation and platform-owned stock.
alter table public.products
  alter column seller_id drop not null,
  add column if not exists owner_type text not null default 'seller',
  add column if not exists cost_price numeric(12,2),
  add column if not exists sku text;

alter table public.products drop constraint if exists products_status_check;
alter table public.products add constraint products_status_check
  check (status in ('draft','pending_review','changes_requested','rejected','active','suspended','archived'));
alter table public.products add constraint products_owner_type_check
  check (owner_type in ('seller','platform'));
alter table public.products add constraint products_cost_price_check
  check (cost_price is null or cost_price >= 0);
alter table public.products add constraint products_owner_consistency_check
  check ((owner_type='seller' and seller_id is not null) or (owner_type='platform' and seller_id is null));

drop policy if exists products_insert_approved_seller on public.products;
create policy products_insert_approved_seller on public.products for insert to authenticated
with check (owner_type='seller' and status in ('draft','pending_review')
  and private.vosivosi_owns_seller(seller_id) and private.vosivosi_seller_is_approved(seller_id));

drop policy if exists products_update_approved_owner on public.products;
create policy products_update_approved_owner on public.products for update to authenticated
using (owner_type='seller' and private.vosivosi_owns_seller(seller_id))
with check (owner_type='seller' and status in ('draft','pending_review','archived')
  and private.vosivosi_owns_seller(seller_id) and private.vosivosi_seller_is_approved(seller_id));

drop policy if exists products_public_or_owner_read on public.products;
create policy products_public_or_owner_read on public.products for select to anon,authenticated
using ((owner_type='platform' and status='active')
  or (owner_type='seller' and status='active' and private.vosivosi_seller_is_approved(seller_id))
  or (owner_type='seller' and private.vosivosi_owns_seller(seller_id)));

create table if not exists public.product_review_events (
 id uuid primary key default gen_random_uuid(), product_id uuid not null references public.products(id) on delete cascade,
 actor_user_id uuid references auth.users(id),
 event_type text not null check(event_type in ('submitted','approved','rejected','changes_requested','suspended','reinstated','archived')),
 previous_status text, new_status text not null,
 notes text check(notes is null or char_length(notes)<=1000), created_at timestamptz not null default now()
);
create index if not exists product_review_events_product_created_idx on public.product_review_events(product_id,created_at desc);
alter table public.product_review_events enable row level security;
revoke all on public.product_review_events from anon,authenticated;
grant select on public.product_review_events to authenticated;
create policy product_review_events_admin_read on public.product_review_events for select to authenticated
using(exists(select 1 from private.vosivosi_admins a where a.user_id=(select auth.uid()) and a.admin_role='super_admin'));

create table if not exists public.platform_inventory_movements (
 id uuid primary key default gen_random_uuid(), product_id uuid not null references public.products(id) on delete restrict,
 quantity_change integer not null check(quantity_change<>0), previous_quantity integer not null check(previous_quantity>=0),
 new_quantity integer not null check(new_quantity>=0),
 reason text not null check(reason in ('initial_stock','stock_received','stock_sold','damaged','customer_return','manual_adjustment')),
 note text check(note is null or char_length(note)<=500), actor_user_id uuid references auth.users(id),
 created_at timestamptz not null default now()
);
create index if not exists platform_inventory_movements_product_created_idx on public.platform_inventory_movements(product_id,created_at desc);
alter table public.platform_inventory_movements enable row level security;
revoke all on public.platform_inventory_movements from anon,authenticated;
grant select on public.platform_inventory_movements to authenticated;
create policy platform_inventory_movements_admin_read on public.platform_inventory_movements for select to authenticated
using(exists(select 1 from private.vosivosi_admins a where a.user_id=(select auth.uid()) and a.admin_role='super_admin'));

create or replace function public.vosivosi_admin_list_product_reviews(p_status text default 'pending_review')
returns table(id uuid,seller_id uuid,seller_name text,owner_type text,name text,slug text,description text,price numeric,cost_price numeric,currency text,stock_quantity integer,image_urls text[],category_id uuid,category_name text,status text,sku text,created_at timestamptz,updated_at timestamptz)
language plpgsql stable security definer set search_path=''
as $$
begin
 if (select auth.uid()) is null or not exists(select 1 from private.vosivosi_admins a where a.user_id=(select auth.uid()) and a.admin_role='super_admin') then
  raise exception 'Administrator access required' using errcode='42501'; end if;
 if p_status not in ('pending_review','changes_requested','rejected','active','suspended','archived','all') then raise exception 'Invalid product status filter' using errcode='22023'; end if;
 return query select p.id,p.seller_id,s.business_name,p.owner_type,p.name,p.slug,p.description,p.price,p.cost_price,p.currency,p.stock_quantity,p.image_urls,p.category_id,c.name,p.status,p.sku,p.created_at,p.updated_at
 from public.products p left join public.sellers s on s.id=p.seller_id left join public.categories c on c.id=p.category_id
 where p_status='all' or p.status=p_status order by case when p.status='pending_review' then 0 else 1 end,p.created_at desc;
end; $$;

create or replace function public.vosivosi_admin_review_product(p_product_id uuid,p_decision text,p_notes text default null)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_actor uuid; v_old text; v_new text; v_owner text;
begin
 v_actor:=(select auth.uid());
 if v_actor is null or not exists(select 1 from private.vosivosi_admins a where a.user_id=v_actor and a.admin_role='super_admin') then raise exception 'Administrator access required' using errcode='42501'; end if;
 if p_decision not in ('approved','rejected','changes_requested','suspended','reinstated','archived') then raise exception 'Invalid product decision' using errcode='22023'; end if;
 if p_decision in ('rejected','changes_requested') and coalesce(trim(p_notes),'')='' then raise exception 'A reason is required for rejection or requested changes' using errcode='22023'; end if;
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

create or replace function public.vosivosi_admin_save_platform_product(
 p_product_id uuid,p_name text,p_slug text,p_description text,p_category_id uuid,p_price numeric,p_cost_price numeric,
 p_stock_quantity integer,p_image_urls text[],p_sku text default null,p_status text default 'active',
 p_movement_reason text default 'manual_adjustment',p_note text default null
) returns uuid language plpgsql security definer set search_path=''
as $$
declare v_actor uuid; v_id uuid; v_old_stock integer; v_reason text;
begin
 v_actor:=(select auth.uid());
 if v_actor is null or not exists(select 1 from private.vosivosi_admins a where a.user_id=v_actor and a.admin_role='super_admin') then raise exception 'Administrator access required' using errcode='42501'; end if;
 if char_length(trim(coalesce(p_name,'')))<2 or char_length(trim(coalesce(p_name,'')))>180 then raise exception 'Product name must be between 2 and 180 characters'; end if;
 if p_price is null or p_price<=0 or p_cost_price is null or p_cost_price<0 then raise exception 'Enter a valid selling price and non-negative purchase cost'; end if;
 if p_stock_quantity is null or p_stock_quantity<0 or cardinality(coalesce(p_image_urls,'{}'))>8 then raise exception 'Stock must be non-negative and no more than 8 photos are allowed'; end if;
 if p_status not in ('draft','active','archived') then raise exception 'Invalid platform product status'; end if;
 if p_movement_reason not in ('initial_stock','stock_received','stock_sold','damaged','customer_return','manual_adjustment') then raise exception 'Invalid stock movement reason'; end if;
 if p_product_id is null then
  insert into public.products(seller_id,owner_type,name,slug,description,category_id,price,cost_price,currency,stock_quantity,image_urls,sku,status)
  values(null,'platform',trim(p_name),trim(p_slug),nullif(trim(coalesce(p_description,'')),''),p_category_id,p_price,p_cost_price,'ZMW',p_stock_quantity,coalesce(p_image_urls,'{}'),nullif(trim(coalesce(p_sku,'')),''),p_status) returning id into v_id;
  if p_stock_quantity>0 then insert into public.platform_inventory_movements(product_id,quantity_change,previous_quantity,new_quantity,reason,note,actor_user_id)
   values(v_id,p_stock_quantity,0,p_stock_quantity,'initial_stock',nullif(left(trim(coalesce(p_note,'')),500),''),v_actor); end if;
 else
  select stock_quantity into v_old_stock from public.products where id=p_product_id and owner_type='platform' for update;
  if not found then raise exception 'Vosivosi-owned product not found'; end if;
  update public.products set name=trim(p_name),slug=trim(p_slug),description=nullif(trim(coalesce(p_description,'')),''),category_id=p_category_id,
   price=p_price,cost_price=p_cost_price,stock_quantity=p_stock_quantity,image_urls=coalesce(p_image_urls,'{}'),
   sku=nullif(trim(coalesce(p_sku,'')),''),status=p_status,updated_at=now() where id=p_product_id returning id into v_id;
  if v_old_stock<>p_stock_quantity then
   v_reason:=p_movement_reason;
   insert into public.platform_inventory_movements(product_id,quantity_change,previous_quantity,new_quantity,reason,note,actor_user_id)
   values(v_id,p_stock_quantity-v_old_stock,v_old_stock,p_stock_quantity,v_reason,nullif(left(trim(coalesce(p_note,'')),500),''),v_actor);
  end if;
 end if;
 return v_id;
end; $$;

create or replace function public.vosivosi_admin_list_platform_products()
returns table(id uuid,name text,slug text,description text,category_id uuid,category_name text,price numeric,cost_price numeric,stock_quantity integer,image_urls text[],sku text,status text,created_at timestamptz,updated_at timestamptz)
language plpgsql stable security definer set search_path=''
as $$
begin
 if (select auth.uid()) is null or not exists(select 1 from private.vosivosi_admins a where a.user_id=(select auth.uid()) and a.admin_role='super_admin') then raise exception 'Administrator access required' using errcode='42501'; end if;
 return query select p.id,p.name,p.slug,p.description,p.category_id,c.name,p.price,p.cost_price,p.stock_quantity,p.image_urls,p.sku,p.status,p.created_at,p.updated_at
 from public.products p left join public.categories c on c.id=p.category_id where p.owner_type='platform' order by p.created_at desc;
end; $$;

revoke all on function public.vosivosi_admin_list_product_reviews(text) from public,anon;
revoke all on function public.vosivosi_admin_review_product(uuid,text,text) from public,anon;
revoke all on function public.vosivosi_admin_save_platform_product(uuid,text,text,text,uuid,numeric,numeric,integer,text[],text,text,text,text) from public,anon;
revoke all on function public.vosivosi_admin_list_platform_products() from public,anon;
grant execute on function public.vosivosi_admin_list_product_reviews(text) to authenticated;
grant execute on function public.vosivosi_admin_review_product(uuid,text,text) to authenticated;
grant execute on function public.vosivosi_admin_save_platform_product(uuid,text,text,text,uuid,numeric,numeric,integer,text[],text,text,text,text) to authenticated;
grant execute on function public.vosivosi_admin_list_platform_products() to authenticated;

create policy platform_product_images_admin_insert on storage.objects for insert to authenticated
with check(bucket_id='product-images' and (storage.foldername(name))[1]='platform'
 and exists(select 1 from private.vosivosi_admins a where a.user_id=(select auth.uid()) and a.admin_role='super_admin'));
