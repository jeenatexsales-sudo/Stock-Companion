-- Additive inventory controls. Existing quantities, links and historical rows stay untouched.
alter table public.products add column archived_at timestamptz;
alter table public.restocks add column review_pending boolean, add column verified_by text,
  add column source_ref text, add column external_confirmed boolean;
alter table public.production_plan_items add column produced_qty integer check(produced_qty>=0);
alter table public.daily_order_items add column unit_cost numeric, add column cost_complete boolean;
alter table public.restock_items add column unit_cost numeric, add column cost_complete boolean;
create unique index receipt_suborder on public.restocks(user_id,source_ref)
  where reason in ('cancelled_order','return_repack');
create unique index delivery_ref on public.restocks(user_id,product_id,upper(btrim(lot_no)),source_ref)
  where reason='new_production';
create index held_receipts on public.restocks(user_id,product_id) where review_pending;
create index stock_lots on public.production_plans(user_id,product_id,upper(btrim(lot_no)));
create index stock_journal on public.inventory_events(user_id,action,created_at desc);
-- These tables are written only by the authenticated transactional routines.
revoke insert,update,delete,truncate on public.daily_orders,public.daily_order_items,public.restocks,
  public.restock_items,public.production_plans,public.production_plan_items from anon,authenticated,public;
revoke delete,truncate on public.products from anon,authenticated,public;

create function stock_internal.entry_check() returns trigger language plpgsql security definer set search_path='' as $$
declare cutoff timestamptz; d date; ref text;
begin
  select max(created_at) into cutoff from public.inventory_events
    where user_id=coalesce(new.user_id,old.user_id) and action='confirmed_meesho_opening';
  if tg_op='DELETE' then
    if old.created_at<=cutoff then raise exception 'Locked by the verified opening balance. Use a physical count instead.'; end if;
    if tg_table_name='daily_orders' and exists(
       select from public.inventory_packed_orders o join public.restocks r on r.user_id=o.user_id
        and r.reason in ('return_repack','cancelled_order') and r.source_ref=upper(btrim(o.sub_order))
       where o.daily_order_id=old.id and o.user_id=old.user_id)
      then raise exception 'Reverse the linked return or cancellation first.'; end if;
    return old;
  end if;
  d:=case when tg_table_name='daily_orders' then (to_jsonb(new)->>'order_date')::date else (to_jsonb(new)->>'restock_date')::date end;
  if d < (cutoff at time zone 'Asia/Kolkata')::date or d>(now() at time zone 'Asia/Kolkata')::date then
    raise exception 'Select a date from the verified opening day through today (IST).';
  end if;
  perform 1 from public.products where id=new.product_id and user_id=new.user_id and archived_at is null for share;
  if not found then raise exception 'Restore the product before recording stock.'; end if;
  if tg_table_name='restocks' then
    ref:=nullif(current_setting('stock_companion.ref',true),'');
    if ref is null then raise exception 'Refresh the restock form and provide the receipt reference.'; end if;
    new.review_pending:=true;
    new.source_ref:=ref;
    new.external_confirmed:=current_setting('stock_companion.external',true)='true';
  end if;
  return new;
end $$;
create trigger check_order before insert or delete on public.daily_orders for each row execute function stock_internal.entry_check();
create trigger check_receipt before insert or delete on public.restocks for each row execute function stock_internal.entry_check();

create function stock_internal.item_cost() returns trigger language plpgsql security definer set search_path='' as $$
begin
  select coalesce(cost,0)+coalesce(packing_cost,0),coalesce(cost,0)>0 and coalesce(packing_cost,0)>0
    into strict new.unit_cost,new.cost_complete from public.product_sizes
    where id=new.product_size_id and user_id=new.user_id for share;
  return new;
end $$;
create trigger order_cost before insert on public.daily_order_items for each row execute function stock_internal.item_cost();
create trigger receipt_cost before insert on public.restock_items for each row execute function stock_internal.item_cost();

-- Check holds at commit because undo subtracts the units before deleting the corresponding receipt.
create function stock_internal.check_hold() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select from public.product_sizes s where s.id=new.id and s.user_id=new.user_id
    and s.stock_qty-s.uploaded_qty-s.opening_qty < (select coalesce(sum(i.qty),0) from public.restock_items i
      join public.restocks r on r.id=i.restock_id and r.user_id=i.user_id
      where i.user_id=new.user_id and i.product_size_id=new.id and r.review_pending)) then
    raise exception 'Verify pending receipts first. These units are reserved in Not uploaded.';
  end if;
  return null;
end $$;
create constraint trigger check_stock_hold after update on public.product_sizes deferrable initially deferred
  for each row when (new.stock_qty-new.uploaded_qty<old.stock_qty-old.uploaded_qty) execute function stock_internal.check_hold();

create function stock_internal.movement() returns trigger language plpgsql security definer set search_path='' as $$
declare kind text; pname text; meta jsonb; old_total int:=coalesce(old.stock_qty,0); old_up int:=coalesce(old.uploaded_qty,0);
begin
  if tg_op='UPDATE' and (old.cost,old.packing_cost) is distinct from (new.cost,new.packing_cost) then
    insert into public.inventory_events(user_id,request_id,action,details)
      values(new.user_id,gen_random_uuid(),'cost_change',jsonb_build_object('sizeId',new.id,
       'oldCost',old.cost,'oldPacking',old.packing_cost,'cost',new.cost,'packing',new.packing_cost));
  end if;
  if tg_op='INSERT' and new.stock_qty<>0 then raise exception 'Add received units through Restock for verification.'; end if;
  if (new.stock_qty,new.uploaded_qty,new.opening_qty) is not distinct from (old_total,old_up,coalesce(old.opening_qty,0)) then return new; end if;
  select name into pname from public.products where id=new.product_id and user_id=new.user_id and archived_at is null for share;
  if not found then raise exception 'Product is archived or unavailable.'; end if;
  meta:=coalesce(nullif(current_setting('stock_companion.adjust',true),'')::jsonb,'{}');
  kind:=case when tg_op='INSERT' then 'initial'
    when meta ? 'kind' then meta->>'kind'
    when new.stock_qty>old_total then case when new.uploaded_qty>old_up then 'undo pack' else 'received' end
    when new.stock_qty<old_total then case when new.uploaded_qty<old_up then 'packed' else 'undo receipt' end
    when new.opening_qty<old.opening_qty then 'opening'
    when new.uploaded_qty>old_up then 'upload' else 'unlist' end;
  insert into public.inventory_events(user_id,request_id,action,created_at,details)
    values(new.user_id,gen_random_uuid(),'movement',clock_timestamp(),meta||jsonb_build_object(
      'kind',kind,'product',pname,'size',new.size_label,'sizeId',new.id,'before',old_total,'after',new.stock_qty,
      'upBefore',old_up,'upAfter',new.uploaded_qty,'reference',nullif(current_setting('stock_companion.ref',true),'')));
  return new;
end $$;
create trigger record_movement after insert or update on public.product_sizes for each row execute function stock_internal.movement();

create function stock_internal.archive_check() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.archived_at is not null and (exists(select from public.product_sizes where product_id=new.id and stock_qty<>0)
    or exists(select from public.production_plans where product_id=new.id and status not in ('completed','cancelled'))) then
    raise exception 'Only empty products with no active plans can be archived.';
  end if;
  return new;
end $$;
create trigger archive_check before update of archived_at on public.products for each row execute function stock_internal.archive_check();

create function stock_internal.stock_command(p_request uuid,p_action text,p_data jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  uid uuid:=auth.uid(); pid uuid:=(p_data->>'product')::uuid; sid uuid:=(p_data->>'size')::uuid;
  rid uuid:=(p_data->>'id')::uuid; actor text:=nullif(btrim(p_data->>'actor'),'');
  lot text:=nullif(upper(btrim(p_data->>'lot')),''); ref text:=nullif(upper(btrim(p_data->>'ref')),'');
  reason text:=p_data->>'reason'; items jsonb:=p_data->'items'; stat text:=p_data->>'status';
  s public.product_sizes%rowtype; plan public.production_plans%rowtype;
  cnt int:=(p_data->>'count')::int; line record; received bigint; cap int; packed uuid; external boolean:=false;
  old_entry text:=coalesce(current_setting('stock_companion.entry',true),'');
begin
  if uid is null or p_request is null or p_data is null then raise exception 'Sign in and review the form.'; end if;
  insert into public.inventory_events(user_id,request_id,action,details)
    values(uid,p_request,'control_'||p_action,p_data) on conflict do nothing;
  if not found then
    if exists(select from public.inventory_events where user_id=uid and request_id=p_request and action='control_'||p_action and (details=p_data or (p_action='verify' and details-'product'-'qty'-'lot'-'ref'=p_data)))
      then return; end if;
    raise exception 'Already submitted. Refresh the inventory.';
  end if;
  if p_action='verify' then
    if actor is null then raise exception 'Enter the verifier name.'; end if;
    update public.restocks set review_pending=false,verified_by=actor where user_id=uid and id=rid and review_pending;
    if not found then raise exception 'Receipt already verified or reversed.'; end if;
    update public.inventory_events e set details=e.details||jsonb_build_object('product',p.name,'qty',
      (select sum(i.qty) from public.restock_items i where i.restock_id=r.id and i.user_id=uid),'lot',r.lot_no,'ref',r.source_ref)
      from public.restocks r join public.products p on p.id=r.product_id and p.user_id=r.user_id
      where e.user_id=uid and e.request_id=p_request and r.id=rid and r.user_id=uid;
    return;
  end if;
  perform 1 from public.products where user_id=uid and id=pid and archived_at is null for update;
  if not found then raise exception 'Product unavailable. Refresh the inventory.'; end if;
  if p_action in ('count','damage','loss') then
    select * into strict s from public.product_sizes where id=sid and product_id=pid and user_id=uid for update;
    if (s.stock_qty,s.uploaded_qty) is distinct from ((p_data->>'expected')::int,(p_data->>'uploaded')::int)
       or s.opening_qty>0 then raise exception 'Stock changed or opening is unresolved. Recheck the count.'; end if;
    if actor is null or nullif(btrim(p_data->>'note'),'') is null or cnt is null or cnt<s.uploaded_qty
      or cnt=s.stock_qty or (p_action<>'count' and cnt>s.stock_qty) then
      raise exception 'Check the physical count, name and reason. Unlist on Meesho first if needed.'; end if;
    perform set_config('stock_companion.entry','active',true);
    perform set_config('stock_companion.adjust',jsonb_build_object('kind',p_action,'actor',actor,'note',p_data->>'note')::text,true);
    update public.product_sizes set stock_qty=cnt where id=sid and user_id=uid;
    perform set_config('stock_companion.adjust','',true);
    perform set_config('stock_companion.entry',old_entry,true);
    return;
  end if;
  if p_action is null or p_action not in ('plan','receipt') or jsonb_typeof(items) is distinct from 'array'
     or jsonb_array_length(items)=0 or (select count(distinct i->>'product_size_id') from jsonb_array_elements(items) i)<>jsonb_array_length(items)
     then raise exception 'Choose each size once and enter quantities.'; end if;
  if p_action='plan' then
    if stat is null or stat not in ('planned','in_progress','delayed','completed','cancelled') or lot is null then raise exception 'Enter a lot and status.'; end if;
    if rid is not null then
      select * into plan from public.production_plans where user_id=uid and id=rid and product_id=pid for update;
      if not found or plan.updated_at is distinct from (p_data->>'version')::timestamptz then raise exception 'Plan changed. Reopen it first.'; end if;
      if plan.status='completed' and stat<>'completed' then raise exception 'Keep completed lots in history.'; end if;
      if (upper(btrim(plan.lot_no)) is distinct from lot or stat='cancelled') and exists(
        select from public.restocks where user_id=uid and product_id=pid and upper(btrim(lot_no))=upper(btrim(plan.lot_no)))
        then raise exception 'This lot already has receipts. Keep its number and active status.'; end if;
    end if;
    if exists(select from public.production_plans where user_id=uid and product_id=pid and id is distinct from rid and upper(btrim(lot_no))=lot)
      or (upper(btrim(plan.lot_no)) is distinct from lot and exists(select from public.restocks
        where user_id=uid and product_id=pid and upper(btrim(lot_no))=lot))
      then raise exception 'Lot already used for this product.'; end if;
    if exists(select from public.restocks r join public.restock_items i on i.restock_id=r.id and i.user_id=r.user_id
      where r.user_id=uid and r.product_id=pid and upper(btrim(r.lot_no))=lot and not exists(
        select from jsonb_array_elements(items) j where (j->>'product_size_id')::uuid=i.product_size_id))
      then raise exception 'Keep every received size.'; end if;
    if rid is null then
      insert into public.production_plans(user_id,product_id,status,lot_no,target_date,note)
        values(uid,pid,stat,lot,(p_data->>'date')::date,p_data->>'note') returning id into rid;
    else
      update public.production_plans set status=stat,lot_no=lot,target_date=(p_data->>'date')::date,note=p_data->>'note',updated_at=clock_timestamp()
        where id=rid and user_id=uid;
      delete from public.production_plan_items i where plan_id=rid and user_id=uid and not exists(
         select from jsonb_array_elements(items) j where (j->>'product_size_id')::uuid=i.product_size_id);
    end if;
  elsif reason='new_production' then
    if lot is null or ref is null then raise exception 'Enter the lot and delivery reference.'; end if;
    if not coalesce((p_data->>'repeat')::boolean,false) and exists(
      select from public.inventory_events e where e.user_id=uid and e.action='control_receipt'
      and e.request_id<>p_request and e.created_at>now()-interval '10 minutes' and e.details->>'product'=pid::text
      and e.details->'items'=items and e.details->>'reason'=reason
    ) then raise exception 'Similar receipt saved recently. Check history and confirm a separate delivery.'; end if;
    select * into plan from public.production_plans where user_id=uid and product_id=pid and upper(btrim(lot_no))=lot for update;
    if plan.status='cancelled' then raise exception 'This lot was cancelled.'; end if;
    if exists(select from public.restocks where user_id=uid and product_id=pid and upper(btrim(lot_no))=lot
       and (plan.id is null or source_ref=ref)) then raise exception 'Delivery already received. Check the lot and receipt reference.'; end if;
  elsif reason in ('cancelled_order','return_repack') then
    if ref is null or jsonb_array_length(items)<>1 then raise exception 'Enter one sub-order number and its size.'; end if;
    if exists(select from public.restocks r where r.user_id=uid and r.source_ref=ref and r.reason in ('cancelled_order','return_repack'))
      then raise exception 'This sub-order was already restocked.'; end if;
    select daily_order_id into packed from public.inventory_packed_orders where user_id=uid and upper(btrim(sub_order))=ref for share;
    if packed is null then
      external:=coalesce((p_data->>'external')::boolean,false);
      if not external then raise exception 'No matching packed sub-order. Confirm the original deduction manually.'; end if;
    end if;
  else raise exception 'Invalid receipt type.';
  end if;
  for line in select * from jsonb_to_recordset(items) x(product_size_id uuid,qty int,produced int) order by product_size_id loop
    if line.qty is null or line.qty<=0 or not exists(select from public.product_sizes where user_id=uid and product_id=pid and id=line.product_size_id)
      then raise exception 'Check product sizes and quantities.'; end if;
    select coalesce(sum(i.qty),0) into received from public.restock_items i join public.restocks r on r.id=i.restock_id and r.user_id=i.user_id
      where r.user_id=uid and r.product_id=pid and r.reason='new_production' and upper(btrim(r.lot_no))=lot and i.product_size_id=line.product_size_id;
    if p_action='plan' then
      if stat='completed' and (line.produced is null or line.produced<0) then raise exception 'Enter actual production for every size.'; end if;
      if stat<>'completed' then line.produced:=null; end if;
      if coalesce(line.produced,line.qty)<received then raise exception 'Cannot reduce below received quantity.'; end if;
      update public.production_plan_items set qty=line.qty,produced_qty=line.produced where user_id=uid and plan_id=rid and product_size_id=line.product_size_id;
      if not found then insert into public.production_plan_items(user_id,plan_id,product_size_id,qty,produced_qty)
        values(uid,rid,line.product_size_id,line.qty,line.produced); end if;
    elsif plan.id is not null then
      select coalesce(produced_qty,qty) into cap from public.production_plan_items where user_id=uid and plan_id=plan.id and product_size_id=line.product_size_id;
      if cap is null or received+line.qty>cap then raise exception 'Size absent or receipt exceeds remaining lot quantity.'; end if;
    elsif packed is not null then
      if not exists(select from public.daily_order_items i where i.daily_order_id=packed and i.user_id=uid and i.product_size_id=line.product_size_id and i.qty>=line.qty)
        or not exists(select from public.inventory_events e, lateral jsonb_array_elements(e.details->'groups') g,
          lateral jsonb_array_elements(g->'items') it where e.user_id=uid and e.action in ('label','manifest')
          and upper(btrim(it->>'order_no'))=ref and it->>'product_size_id'=line.product_size_id::text and (it->>'qty')::int>=line.qty
          and e.created_at=(select created_at from public.daily_orders where id=packed and user_id=uid))
        then raise exception 'Size or quantity differs from the packed sub-order.'; end if;
    end if;
  end loop;
  if p_action='receipt' then
    perform set_config('stock_companion.ref',ref,true);
    perform set_config('stock_companion.external',external::text,true);
    perform stock_internal.post_product_restock(gen_random_uuid(),pid,(p_data->>'date')::date,items,reason,lot,p_data->>'note');
    perform set_config('stock_companion.ref','',true);
    perform set_config('stock_companion.external','',true);
  end if;
end $$;

create function public.stock_command(p_request uuid,p_action text,p_data jsonb) returns void
 language sql security invoker set search_path='' as $$select stock_internal.stock_command(p_request,p_action,p_data)$$;
revoke all on function stock_internal.stock_command(uuid,text,jsonb),public.stock_command(uuid,text,jsonb),
 stock_internal.entry_check(),stock_internal.item_cost(),stock_internal.check_hold(),stock_internal.movement(),stock_internal.archive_check()
 from public,anon,authenticated;
grant execute on function stock_internal.stock_command(uuid,text,jsonb),public.stock_command(uuid,text,jsonb) to authenticated;

-- Preserve the pre-migration estimate for older receipts when the product cost first changes.
alter table public.product_sizes add column previous_unit_cost numeric;
create function stock_internal.freeze_cost() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='INSERT' then new.previous_unit_cost:=null;
  else
    new.previous_unit_cost:=old.previous_unit_cost;
    if (old.cost,old.packing_cost) is distinct from (new.cost,new.packing_cost) then
      new.previous_unit_cost:=coalesce(old.previous_unit_cost,coalesce(old.cost,0)+coalesce(old.packing_cost,0));
    end if;
  end if;
  return new;
end $$;
create trigger freeze_cost before insert or update on public.product_sizes for each row execute function stock_internal.freeze_cost();
revoke all on function stock_internal.freeze_cost() from public,anon,authenticated;

-- The first day is partial. No fabricated history or balances are inserted.
do $migration$
begin
execute format($ddl$
create function public.inventory_checkpoint() returns jsonb language sql stable security invoker set search_path='' as $fn$
  select jsonb_build_object('start',%L::timestamptz,'cutoff',
    (select max(created_at) from public.inventory_events where user_id=(select auth.uid()) and action='confirmed_meesho_opening'))
$fn$ $ddl$,clock_timestamp());
end $migration$;
revoke all on function public.inventory_checkpoint() from public,anon;
grant execute on function public.inventory_checkpoint() to authenticated;

-- One transaction protects cost edits, new sizes and metadata against partial saves.
-- Run under existing RLS and compare only editable fields, never a stale stock count.
create function public.save_stock_product(p_product uuid,p_version timestamptz,p_fields jsonb,p_sizes jsonb,p_expected jsonb)
returns uuid language plpgsql security invoker set search_path='' as $$
declare
  uid uuid:=auth.uid(); pid uuid:=p_product; snapshot jsonb; line record;
  title text:=nullif(btrim(p_fields->>'name'),''); lead_days int:=(p_fields->>'production_lead_days')::int;
  batch int:=(p_fields->>'production_batch_qty')::int;
begin
  if uid is null or title is null or lead_days<0 or batch<0 or jsonb_typeof(p_sizes) is distinct from 'array'
    or jsonb_array_length(p_sizes)=0 then raise exception 'Check the product name and sizes.'; end if;
  if pid is null then
    insert into public.products(user_id,name,image_url,production_lead_days,production_batch_qty)
      values(uid,title,p_fields->>'image_url',lead_days,batch) returning id into pid;
  else
    perform 1 from public.products where id=pid and user_id=uid and updated_at is not distinct from p_version and archived_at is null for update;
    if not found then raise exception 'Product changed. Reopen the editor.'; end if;
    perform 1 from public.product_sizes where product_id=pid and user_id=uid order by id for update;
    select coalesce(jsonb_agg(jsonb_build_object('id',id,'size_label',size_label,'cost',cost,
      'packing_cost',packing_cost,'sort_order',sort_order) order by id),'[]'::jsonb) into snapshot
      from public.product_sizes where product_id=pid and user_id=uid;
    if snapshot is distinct from p_expected then raise exception 'Sizes or costs changed. Reopen the editor.'; end if;
    update public.products set name=title,image_url=p_fields->>'image_url',production_lead_days=lead_days,
      production_batch_qty=batch,updated_at=clock_timestamp() where id=pid and user_id=uid;
    delete from public.product_sizes s where s.product_id=pid and s.user_id=uid and not exists(
      select from jsonb_array_elements(p_sizes) x where x->>'id'=s.id::text);
  end if;
  if (select count(distinct public.inventory_label_key(i->>'size_label')) from jsonb_array_elements(p_sizes) i)<>jsonb_array_length(p_sizes)
    or (select count(i->>'id')<>count(distinct i->>'id') from jsonb_array_elements(p_sizes) i) then raise exception 'Duplicate sizes.'; end if;
  for line in select * from jsonb_to_recordset(p_sizes) i(id uuid,size_label text,cost numeric,packing_cost numeric,sort_order integer) loop
    if nullif(btrim(line.size_label),'') is null or line.cost is null or line.packing_cost is null or line.cost<0 or line.packing_cost<0 then
      raise exception 'Check size and costs.'; end if;
    if line.id is not null then
      update public.product_sizes set size_label=btrim(line.size_label),cost=line.cost,packing_cost=line.packing_cost,sort_order=line.sort_order
        where id=line.id and user_id=uid and product_id=pid;
      if not found then raise exception 'Size changed. Reopen the editor.'; end if;
    else
      insert into public.product_sizes(product_id,user_id,size_label,cost,packing_cost,sort_order,stock_qty)
        values(pid,uid,btrim(line.size_label),line.cost,line.packing_cost,line.sort_order,0);
    end if;
  end loop;
  return pid;
end $$;
revoke all on function public.save_stock_product(uuid,timestamptz,jsonb,jsonb,jsonb) from public,anon;
grant execute on function public.save_stock_product(uuid,timestamptz,jsonb,jsonb,jsonb) to authenticated;
