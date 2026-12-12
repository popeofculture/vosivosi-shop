-- VOSIVOSI Seller Centre operations foundation.
-- Applied to Supabase project akbjwzkbxluaiedgfdqe as version 20261212100210.
-- Server-owned order creation and paid-order ledger credits are intentionally not exposed to browser clients.

create table public.seller_inventory_movements (
 id uuid primary key default gen_random_uuid(), seller_id uuid not null references public.sellers(id) on delete restrict,
 product_id uuid not null references public.products(id) on delete restrict, quantity_change integer not null,
 previous_quantity integer not null check(previous_quantity>=0), new_quantity integer not null check(new_quantity>=0),
 reason text not null check(reason in('initial_stock','seller_adjustment','order_reservation','order_cancellation','admin_adjustment')),
 actor_user_id uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(),
 check(quantity_change=new_quantity-previous_quantity)
);
create index seller_inventory_movements_seller_created_idx on public.seller_inventory_movements(seller_id,created_at desc);
alter table public.seller_inventory_movements enable row level security;
create policy seller_inventory_movements_read_own on public.seller_inventory_movements for select to authenticated using(private.vosivosi_owns_seller(seller_id));
grant select on public.seller_inventory_movements to authenticated;
revoke insert,update,delete on public.seller_inventory_movements from anon,authenticated;

create or replace function private.vosivosi_log_product_stock_change() returns trigger language plpgsql security definer set search_path='' as $$
declare v_reason text; v_previous integer;
begin
 if tg_op='INSERT' then v_previous:=0; v_reason:='initial_stock';
 else v_previous:=old.stock_quantity; if new.stock_quantity=old.stock_quantity then return new; end if; v_reason:='seller_adjustment'; end if;
 insert into public.seller_inventory_movements(seller_id,product_id,quantity_change,previous_quantity,new_quantity,reason,actor_user_id)
 values(new.seller_id,new.id,new.stock_quantity-v_previous,v_previous,new.stock_quantity,v_reason,(select auth.uid()));
 return new;
end; $$;
drop trigger if exists products_stock_movement_log on public.products;
create trigger products_stock_movement_log after insert or update of stock_quantity on public.products for each row execute function private.vosivosi_log_product_stock_change();

create table public.seller_orders (
 id uuid primary key default gen_random_uuid(), checkout_reference uuid not null, seller_id uuid not null references public.sellers(id) on delete restrict,
 order_number text not null, currency text not null default 'ZMW' check(currency='ZMW'),
 subtotal numeric(12,2) not null check(subtotal>=0), delivery_fee numeric(12,2) not null default 0 check(delivery_fee>=0),
 total numeric(12,2) not null check(total>0), customer_name text not null check(char_length(customer_name) between 2 and 100),
 customer_email text, customer_phone text not null, delivery_address text, delivery_city text,
 payment_status text not null default 'unpaid' check(payment_status in('unpaid','paid','refunded','review')),
 status text not null default 'confirmed' check(status in('confirmed','processing','shipped','delivered','cancelled')),
 tracking_reference text, fulfilment_note text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 shipped_at timestamptz, delivered_at timestamptz, unique(seller_id,order_number)
);
create index seller_orders_seller_created_idx on public.seller_orders(seller_id,created_at desc);
create index seller_orders_status_idx on public.seller_orders(seller_id,status,created_at desc);
alter table public.seller_orders enable row level security;
create policy seller_orders_read_own on public.seller_orders for select to authenticated using(private.vosivosi_owns_seller(seller_id) and private.vosivosi_seller_is_approved(seller_id));
grant select on public.seller_orders to authenticated;
revoke insert,update,delete on public.seller_orders from anon,authenticated;

create table public.seller_order_items (
 id uuid primary key default gen_random_uuid(), seller_order_id uuid not null references public.seller_orders(id) on delete restrict,
 seller_id uuid not null references public.sellers(id) on delete restrict, product_id uuid references public.products(id) on delete set null,
 product_name text not null, quantity integer not null check(quantity>0), unit_price numeric(12,2) not null check(unit_price>=0),
 line_total numeric(12,2) not null check(line_total>=0), created_at timestamptz not null default now()
);
create index seller_order_items_order_idx on public.seller_order_items(seller_order_id);
alter table public.seller_order_items enable row level security;
create policy seller_order_items_read_own on public.seller_order_items for select to authenticated using(private.vosivosi_owns_seller(seller_id) and private.vosivosi_seller_is_approved(seller_id));
grant select on public.seller_order_items to authenticated;
revoke insert,update,delete on public.seller_order_items from anon,authenticated;

create table public.seller_order_events (
 id uuid primary key default gen_random_uuid(), seller_order_id uuid not null references public.seller_orders(id) on delete restrict,
 seller_id uuid not null references public.sellers(id) on delete restrict, event_type text not null,
 previous_status text,new_status text,note text,actor_user_id uuid references auth.users(id) on delete set null,created_at timestamptz not null default now()
);
create index seller_order_events_order_idx on public.seller_order_events(seller_order_id,created_at);
alter table public.seller_order_events enable row level security;
create policy seller_order_events_read_own on public.seller_order_events for select to authenticated using(private.vosivosi_owns_seller(seller_id));
grant select on public.seller_order_events to authenticated;
revoke insert,update,delete on public.seller_order_events from anon,authenticated;

create or replace function public.vosivosi_seller_update_order_status(p_order_id uuid,p_new_status text,p_tracking_reference text default null,p_note text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_order public.seller_orders%rowtype;
begin
 if (select auth.uid()) is null then raise exception 'Authentication required'; end if;
 select so.* into v_order from public.seller_orders so join public.sellers s on s.id=so.seller_id
 where so.id=p_order_id and s.user_id=(select auth.uid()) and s.status='approved' for update of so;
 if not found then raise exception 'Order not found or access denied'; end if;
 if p_new_status not in('processing','shipped') then raise exception 'Unsupported seller order transition'; end if;
 if (p_new_status='processing' and v_order.status<>'confirmed') or (p_new_status='shipped' and v_order.status<>'processing') then
  raise exception 'This order cannot move from % to %',v_order.status,p_new_status; end if;
 if p_new_status='shipped' and coalesce(trim(p_tracking_reference),'')='' then raise exception 'A tracking or delivery reference is required before dispatch'; end if;
 update public.seller_orders set status=p_new_status,
 tracking_reference=case when p_new_status='shipped' then left(trim(p_tracking_reference),120) else tracking_reference end,
 fulfilment_note=case when p_note is null then fulfilment_note else left(trim(p_note),1000) end,
 shipped_at=case when p_new_status='shipped' then now() else shipped_at end,updated_at=now() where id=p_order_id;
 insert into public.seller_order_events(seller_order_id,seller_id,event_type,previous_status,new_status,note,actor_user_id)
 values(p_order_id,v_order.seller_id,'status_changed',v_order.status,p_new_status,nullif(left(trim(p_note),1000),''),(select auth.uid()));
 return jsonb_build_object('order_id',p_order_id,'status',p_new_status);
end; $$;
revoke all on function public.vosivosi_seller_update_order_status(uuid,text,text,text) from public,anon;
grant execute on function public.vosivosi_seller_update_order_status(uuid,text,text,text) to authenticated;

create table public.seller_ledger_entries (
 id uuid primary key default gen_random_uuid(), seller_id uuid not null references public.sellers(id) on delete restrict,
 entry_type text not null check(entry_type in('sale_credit','commission_fee','refund_debit','adjustment')),
 amount numeric(12,2) not null check(amount<>0),currency text not null default 'ZMW' check(currency='ZMW'),
 reference_type text not null,reference_id uuid not null,idempotency_key text not null unique,description text,created_at timestamptz not null default now()
);
create index seller_ledger_entries_seller_created_idx on public.seller_ledger_entries(seller_id,created_at desc);
alter table public.seller_ledger_entries enable row level security;
create policy seller_ledger_read_own on public.seller_ledger_entries for select to authenticated using(private.vosivosi_owns_seller(seller_id));
grant select on public.seller_ledger_entries to authenticated;
revoke insert,update,delete on public.seller_ledger_entries from anon,authenticated;

create or replace function public.vosivosi_record_seller_ledger_entry(p_seller_id uuid,p_entry_type text,p_amount numeric,p_reference_type text,p_reference_id uuid,p_idempotency_key text,p_description text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
 if coalesce(current_setting('request.jwt.claim.role',true),'')<>'service_role' then raise exception 'Server authorization required'; end if;
 if p_entry_type not in('sale_credit','commission_fee','refund_debit','adjustment') or p_amount=0 then raise exception 'Invalid ledger entry'; end if;
 insert into public.seller_ledger_entries(seller_id,entry_type,amount,reference_type,reference_id,idempotency_key,description)
 values(p_seller_id,p_entry_type,p_amount,'order',p_reference_id,p_idempotency_key,left(p_description,500))
 on conflict(idempotency_key) do nothing returning id into v_id;
 return v_id;
end; $$;
revoke all on function public.vosivosi_record_seller_ledger_entry(uuid,text,numeric,text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.vosivosi_record_seller_ledger_entry(uuid,text,numeric,text,uuid,text,text) to service_role;

create table public.seller_payout_requests (
 id uuid primary key default gen_random_uuid(),seller_id uuid not null references public.sellers(id) on delete restrict,
 amount numeric(12,2) not null check(amount>=50),currency text not null default 'ZMW' check(currency='ZMW'),
 payout_method text not null check(payout_method in('mobile_money','bank_transfer')),
 account_name text not null check(char_length(account_name) between 2 and 100),
 account_identifier text not null check(char_length(account_identifier) between 5 and 120),
 status text not null default 'pending' check(status in('pending','approved','paid','rejected')),
 seller_note text,admin_note text,requested_at timestamptz not null default now(),reviewed_at timestamptz,paid_at timestamptz,
 reviewed_by uuid references auth.users(id) on delete set null
);
create index seller_payout_requests_seller_date_idx on public.seller_payout_requests(seller_id,requested_at desc);
alter table public.seller_payout_requests enable row level security;
create policy seller_payout_requests_read_own on public.seller_payout_requests for select to authenticated using(private.vosivosi_owns_seller(seller_id));
grant select on public.seller_payout_requests to authenticated;
revoke insert,update,delete on public.seller_payout_requests from anon,authenticated;

create table public.seller_payout_events (
 id uuid primary key default gen_random_uuid(),payout_request_id uuid not null references public.seller_payout_requests(id) on delete restrict,
 seller_id uuid not null references public.sellers(id) on delete restrict,event_type text not null,previous_status text,new_status text,
 note text,actor_user_id uuid references auth.users(id) on delete set null,created_at timestamptz not null default now()
);
alter table public.seller_payout_events enable row level security;
create policy seller_payout_events_read_own on public.seller_payout_events for select to authenticated using(private.vosivosi_owns_seller(seller_id));
grant select on public.seller_payout_events to authenticated;
revoke insert,update,delete on public.seller_payout_events from anon,authenticated;

create or replace function public.vosivosi_seller_request_payout(p_amount numeric,p_payout_method text,p_account_name text,p_account_identifier text,p_note text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_seller_id uuid;v_available numeric(12,2);v_request_id uuid;
begin
 if (select auth.uid()) is null then raise exception 'Authentication required'; end if;
 select id into v_seller_id from public.sellers where user_id=(select auth.uid()) and status='approved';
 if v_seller_id is null then raise exception 'An approved seller account is required'; end if;
 if p_amount is null or p_amount<50 then raise exception 'Minimum payout request is K50'; end if;
 if p_payout_method not in('mobile_money','bank_transfer') then raise exception 'Unsupported payout method'; end if;
 if char_length(trim(p_account_name)) not between 2 and 100 or char_length(trim(p_account_identifier)) not between 5 and 120 then raise exception 'Valid payout account details are required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(v_seller_id::text,0));
 select coalesce((select sum(amount) from public.seller_ledger_entries where seller_id=v_seller_id),0)-
 coalesce((select sum(amount) from public.seller_payout_requests where seller_id=v_seller_id and status in('pending','approved','paid')),0) into v_available;
 if p_amount>v_available then raise exception 'Requested payout exceeds available earnings'; end if;
 insert into public.seller_payout_requests(seller_id,amount,payout_method,account_name,account_identifier,seller_note)
 values(v_seller_id,round(p_amount,2),p_payout_method,trim(p_account_name),trim(p_account_identifier),nullif(left(trim(p_note),500),'')) returning id into v_request_id;
 insert into public.seller_payout_events(payout_request_id,seller_id,event_type,new_status,actor_user_id) values(v_request_id,v_seller_id,'requested','pending',(select auth.uid()));
 return v_request_id;
end; $$;
revoke all on function public.vosivosi_seller_request_payout(numeric,text,text,text,text) from public,anon;
grant execute on function public.vosivosi_seller_request_payout(numeric,text,text,text,text) to authenticated;

create or replace function public.vosivosi_admin_list_payouts(p_status text default 'pending')
returns setof public.seller_payout_requests language plpgsql security definer set search_path='' as $$
begin
 if (select auth.uid()) is null or not exists(select 1 from private.vosivosi_admins a where a.user_id=(select auth.uid()) and a.admin_role='super_admin') then raise exception 'Administrator access required'; end if;
 if p_status not in('pending','approved','paid','rejected','all') then raise exception 'Invalid payout status filter'; end if;
 return query select p.* from public.seller_payout_requests p where p_status='all' or p.status=p_status order by p.requested_at desc;
end; $$;
revoke all on function public.vosivosi_admin_list_payouts(text) from public,anon;
grant execute on function public.vosivosi_admin_list_payouts(text) to authenticated;

create or replace function public.vosivosi_admin_review_payout(p_request_id uuid,p_decision text,p_notes text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_request public.seller_payout_requests%rowtype;
begin
 if (select auth.uid()) is null or not exists(select 1 from private.vosivosi_admins a where a.user_id=(select auth.uid()) and a.admin_role='super_admin') then raise exception 'Administrator access required'; end if;
 if p_decision not in('approved','rejected','paid') then raise exception 'Invalid payout decision'; end if;
 select * into v_request from public.seller_payout_requests where id=p_request_id for update;
 if not found then raise exception 'Payout request not found'; end if;
 if p_decision='paid' and v_request.status<>'approved' then raise exception 'Only approved payouts can be marked paid'; end if;
 if p_decision in('approved','rejected') and v_request.status<>'pending' then raise exception 'Only pending payouts can be reviewed'; end if;
 if p_decision='rejected' and coalesce(trim(p_notes),'')='' then raise exception 'A rejection reason is required'; end if;
 update public.seller_payout_requests set status=p_decision,admin_note=case when p_notes is null then admin_note else left(trim(p_notes),1000) end,
 reviewed_at=case when p_decision in('approved','rejected') then now() else reviewed_at end,
 paid_at=case when p_decision='paid' then now() else paid_at end,reviewed_by=(select auth.uid()) where id=p_request_id;
 insert into public.seller_payout_events(payout_request_id,seller_id,event_type,previous_status,new_status,note,actor_user_id)
 values(p_request_id,v_request.seller_id,'admin_review',v_request.status,p_decision,nullif(left(trim(p_notes),1000),''),(select auth.uid()));
 return jsonb_build_object('request_id',p_request_id,'status',p_decision);
end; $$;
revoke all on function public.vosivosi_admin_review_payout(uuid,text,text) from public,anon;
grant execute on function public.vosivosi_admin_review_payout(uuid,text,text) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('product-images','product-images',true,5242880,array['image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=true,file_size_limit=5242880,allowed_mime_types=array['image/jpeg','image/png','image/webp'];
drop policy if exists product_images_public_read on storage.objects;
create policy product_images_public_read on storage.objects for select to public using(bucket_id='product-images');
drop policy if exists product_images_seller_insert on storage.objects;
create policy product_images_seller_insert on storage.objects for insert to authenticated with check(bucket_id='product-images' and (storage.foldername(name))[1] in(select s.id::text from public.sellers s where s.user_id=(select auth.uid()) and s.status='approved'));
drop policy if exists product_images_seller_update on storage.objects;
create policy product_images_seller_update on storage.objects for update to authenticated
 using(bucket_id='product-images' and (storage.foldername(name))[1] in(select s.id::text from public.sellers s where s.user_id=(select auth.uid()) and s.status='approved'))
 with check(bucket_id='product-images' and (storage.foldername(name))[1] in(select s.id::text from public.sellers s where s.user_id=(select auth.uid()) and s.status='approved'));
drop policy if exists product_images_seller_delete on storage.objects;
create policy product_images_seller_delete on storage.objects for delete to authenticated using(bucket_id='product-images' and (storage.foldername(name))[1] in(select s.id::text from public.sellers s where s.user_id=(select auth.uid()) and s.status='approved'));
grant insert,update on public.products to authenticated;
