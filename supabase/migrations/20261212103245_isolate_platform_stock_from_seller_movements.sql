create or replace function private.vosivosi_log_product_stock_change()
returns trigger language plpgsql security definer set search_path=''
as $$
declare v_reason text; v_previous integer;
begin
 if new.owner_type<>'seller' or new.seller_id is null then return new; end if;
 if tg_op='INSERT' then v_previous:=0;v_reason:='initial_stock';
 else
  if old.owner_type<>'seller' or old.seller_id is null then return new; end if;
  v_previous:=old.stock_quantity;
  if new.stock_quantity=old.stock_quantity then return new; end if;
  v_reason:='seller_adjustment';
 end if;
 insert into public.seller_inventory_movements(seller_id,product_id,quantity_change,previous_quantity,new_quantity,reason,actor_user_id)
 values(new.seller_id,new.id,new.stock_quantity-v_previous,v_previous,new.stock_quantity,v_reason,(select auth.uid()));
 return new;
end; $$;