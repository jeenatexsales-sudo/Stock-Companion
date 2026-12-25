-- Keep stock_qty as the physical total for planning, valuation and existing reports.
-- Apply once, in a single transaction. Do not replay historical orders or restocks.
begin;
alter table public.product_sizes
  add column uploaded_qty integer not null default 0,
  add column opening_qty integer not null default 0;
do $$
begin
  if exists (select 1 from public.product_sizes where stock_qty is null or stock_qty < 0) then
    raise exception 'Review negative or missing physical balances before enabling split inventory.';
  end if;
end $$;
update public.product_sizes set opening_qty = stock_qty where stock_qty > 0;
alter table public.product_sizes add constraint inventory_balances_valid
  check (stock_qty is not null and uploaded_qty >= 0 and opening_qty >= 0
    and uploaded_qty <= stock_qty and opening_qty <= stock_qty - uploaded_qty);

create table public.inventory_events (
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  action text not null,
  created_at timestamptz not null default now(),
  details jsonb not null,
  primary key (user_id, request_id)
);
create index inventory_events_recent on public.inventory_events(user_id, created_at desc);
alter table public.inventory_events enable row level security;
revoke all on public.inventory_events from public, anon, authenticated;
grant select on public.inventory_events to authenticated;
create policy own_inventory_events on public.inventory_events for select to authenticated using (user_id = auth.uid());

-- A single Meesho sub-order must never be packed twice (labels and manifests share this key).
create table public.inventory_packed_orders (
  user_id uuid not null references auth.users(id) on delete cascade,
  sub_order text not null,
  daily_order_id uuid not null references public.daily_orders(id) on delete cascade,
  primary key (user_id, sub_order)
);
create index inventory_packed_entry on public.inventory_packed_orders(daily_order_id);
alter table public.inventory_packed_orders enable row level security;
revoke all on public.inventory_packed_orders from public, anon, authenticated;
grant select on public.inventory_packed_orders to authenticated;
create policy own_packed_orders on public.inventory_packed_orders for select to authenticated using (user_id = auth.uid());

-- Protect totals even from an older tab that still tries to save an entire product.
create function public.guard_inventory_size() returns trigger language plpgsql security definer
set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.uploaded_qty <> 0 or new.opening_qty <> 0 then raise exception 'Use the verified transfer form.'; end if;
    return new;
  end if;
  if tg_op = 'DELETE' or new.size_label is distinct from old.size_label
     or new.product_id is distinct from old.product_id or new.user_id is distinct from old.user_id then
    if old.stock_qty <> 0 or exists (select 1 from public.catalog_size_map where product_size_id=old.id)
      or exists (select 1 from public.daily_order_items where product_size_id=old.id)
      or exists (select 1 from public.restock_items where product_size_id=old.id)
      or exists (select 1 from public.production_plan_items where product_size_id=old.id) then
      raise exception 'Size % is in use. Keep its name and add a new size instead.',old.size_label;
    end if;
    if tg_op = 'DELETE' then return old; end if;
  end if;
  -- Existing order RPCs change the physical total once. Mirror just that delta in Uploaded.
  -- This also covers older clients and the original History / Undo route.
  if current_setting('stock_companion.entry',true) in ('pack','unpack') then
    if (current_setting('stock_companion.entry',true)='pack' and new.stock_qty>=old.stock_qty)
       or (current_setting('stock_companion.entry',true)='unpack' and new.stock_qty<=old.stock_qty)
       then raise exception 'Order quantities must be positive'; end if;
    if new.stock_qty < old.stock_qty and (old.opening_qty>0 or old.uploaded_qty < old.stock_qty-new.stock_qty) then
      raise exception 'Insufficient uploaded stock for %. Review the split in Inventory.',old.size_label;
    end if;
    new.uploaded_qty := old.uploaded_qty + (new.stock_qty-old.stock_qty);
  elsif (new.stock_qty,new.uploaded_qty,new.opening_qty) is distinct from (old.stock_qty,old.uploaded_qty,old.opening_qty)
    and coalesce(current_setting('stock_companion.entry',true),'') <> 'active' then
    raise exception 'Refresh Stock Companion. Use Restock, Orders or a verified transfer to change counts.';
  end if;
  return new;
end $$;
create trigger guard_inventory_size before insert or update or delete on public.product_sizes
for each row execute function public.guard_inventory_size();

-- Hosted Postgres does not allow ALTER FUNCTION SET with our custom setting.
-- Keep the five original routine signatures, grants and ledger logic. Scope the
-- marker to the stock loop and restore its caller's value for nested calls.
-- On an error PostgreSQL rolls back the transaction-local setting with the data.
CREATE OR REPLACE FUNCTION public.apply_daily_order(p_catalog_id uuid, p_order_date date, p_note text, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  previous_entry text := coalesce(current_setting('stock_companion.entry',true),'');
  v_user_id uuid := auth.uid();
  v_product_id uuid;
  v_order_id uuid;
  v_item jsonb;
  v_total_qty integer := 0;
  v_catalog_sku text;
  v_product_name text;
begin
  if v_user_id is null then
    raise exception 'Not authenticated';
  end if;

  select product_id, sku into v_product_id, v_catalog_sku
    from public.catalogs where id = p_catalog_id and user_id = v_user_id;
  if v_product_id is null then
    raise exception 'Catalog not found or not linked to a product';
  end if;

  select name into v_product_name from public.products where id = v_product_id and user_id = v_user_id;

  insert into public.daily_orders (user_id, product_id, catalog_id, order_date, note)
  values (v_user_id, v_product_id, p_catalog_id, coalesce(p_order_date, current_date), p_note)
  returning id into v_order_id;

  perform set_config('stock_companion.entry','pack',true);
  for v_item in select * from jsonb_array_elements(p_items)
  loop
    insert into public.daily_order_items (daily_order_id, product_size_id, qty, user_id)
    values (v_order_id, (v_item->>'product_size_id')::uuid, (v_item->>'qty')::integer, v_user_id);

    update public.product_sizes
      set stock_qty = stock_qty - (v_item->>'qty')::integer
      where id = (v_item->>'product_size_id')::uuid and user_id = v_user_id;

    v_total_qty := v_total_qty + (v_item->>'qty')::integer;
  end loop;
  perform set_config('stock_companion.entry',previous_entry,true);

  insert into public.sku_usage (product_id, user_id, use_count, last_used_at)
  values (v_product_id, v_user_id, 1, now())
  on conflict (product_id) do update
    set use_count = public.sku_usage.use_count + 1, last_used_at = now();

  insert into public.undo_log (user_id, action_type, description, payload)
  values (
    v_user_id,
    'daily_order_create',
    'Order · ' || coalesce(v_catalog_sku, v_product_name, 'Unknown SKU') || ' · ' || v_total_qty || ' pcs',
    jsonb_build_object('daily_order_id', v_order_id, 'items', p_items)
  );

  return v_order_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.apply_restock(p_catalog_id uuid, p_restock_date date, p_note text, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  previous_entry text := coalesce(current_setting('stock_companion.entry',true),'');
  v_user_id uuid := auth.uid();
  v_product_id uuid;
  v_restock_id uuid;
  v_item jsonb;
  v_total_qty integer := 0;
  v_catalog_sku text;
  v_product_name text;
begin
  if v_user_id is null then
    raise exception 'Not authenticated';
  end if;

  select product_id, sku into v_product_id, v_catalog_sku
    from public.catalogs where id = p_catalog_id and user_id = v_user_id;
  if v_product_id is null then
    raise exception 'Catalog not found or not linked to a product';
  end if;

  select name into v_product_name from public.products where id = v_product_id and user_id = v_user_id;

  insert into public.restocks (user_id, product_id, catalog_id, restock_date, note)
  values (v_user_id, v_product_id, p_catalog_id, coalesce(p_restock_date, current_date), p_note)
  returning id into v_restock_id;

  perform set_config('stock_companion.entry','active',true);
  for v_item in select * from jsonb_array_elements(p_items)
  loop
    insert into public.restock_items (restock_id, product_size_id, qty, user_id)
    values (v_restock_id, (v_item->>'product_size_id')::uuid, (v_item->>'qty')::integer, v_user_id);

    update public.product_sizes
      set stock_qty = stock_qty + (v_item->>'qty')::integer
      where id = (v_item->>'product_size_id')::uuid and user_id = v_user_id;

    v_total_qty := v_total_qty + (v_item->>'qty')::integer;
  end loop;
  perform set_config('stock_companion.entry',previous_entry,true);

  insert into public.undo_log (user_id, action_type, description, payload)
  values (
    v_user_id,
    'restock_create',
    'Restock · ' || coalesce(v_catalog_sku, v_product_name, 'Unknown SKU') || ' · ' || v_total_qty || ' pcs',
    jsonb_build_object('restock_id', v_restock_id, 'items', p_items)
  );

  return v_restock_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.apply_restock(p_catalog_id uuid, p_restock_date date, p_note text, p_items jsonb, p_reason text DEFAULT NULL::text, p_lot_no text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  previous_entry text := coalesce(current_setting('stock_companion.entry',true),'');
  v_user_id uuid := auth.uid();
  v_product_id uuid;
  v_restock_id uuid;
  v_item jsonb;
  v_total_qty integer := 0;
  v_catalog_sku text;
  v_product_name text;
begin
  if v_user_id is null then
    raise exception 'Not authenticated';
  end if;

  if p_reason is not null and p_reason not in ('cancelled_order', 'new_production', 'return_repack') then
    raise exception 'Invalid restock reason';
  end if;

  select product_id, sku into v_product_id, v_catalog_sku
    from public.catalogs where id = p_catalog_id and user_id = v_user_id;
  if v_product_id is null then
    raise exception 'Catalog not found or not linked to a product';
  end if;

  select name into v_product_name from public.products where id = v_product_id and user_id = v_user_id;

  insert into public.restocks (user_id, product_id, catalog_id, restock_date, note, reason, lot_no)
  values (v_user_id, v_product_id, p_catalog_id, coalesce(p_restock_date, current_date), p_note, p_reason, nullif(trim(p_lot_no), ''))
  returning id into v_restock_id;

  perform set_config('stock_companion.entry','active',true);
  for v_item in select * from jsonb_array_elements(p_items)
  loop
    insert into public.restock_items (restock_id, product_size_id, qty, user_id)
    values (v_restock_id, (v_item->>'product_size_id')::uuid, (v_item->>'qty')::integer, v_user_id);

    update public.product_sizes
      set stock_qty = stock_qty + (v_item->>'qty')::integer
      where id = (v_item->>'product_size_id')::uuid and user_id = v_user_id;

    v_total_qty := v_total_qty + (v_item->>'qty')::integer;
  end loop;
  perform set_config('stock_companion.entry',previous_entry,true);

  insert into public.undo_log (user_id, action_type, description, payload)
  values (
    v_user_id,
    'restock_create',
    'Restock · ' || coalesce(v_catalog_sku, v_product_name, 'Unknown SKU') || ' · ' || v_total_qty || ' pcs',
    jsonb_build_object('restock_id', v_restock_id, 'items', p_items)
  );

  return v_restock_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.revert_daily_order(p_order_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  previous_entry text := coalesce(current_setting('stock_companion.entry',true),'');
  v_user_id uuid := auth.uid();
  v_item record;
begin
  if v_user_id is null then
    raise exception 'Not authenticated';
  end if;

  if not exists (select 1 from public.daily_orders where id = p_order_id and user_id = v_user_id) then
    raise exception 'Order not found';
  end if;

  perform set_config('stock_companion.entry','unpack',true);
  for v_item in select product_size_id, qty from public.daily_order_items where daily_order_id = p_order_id
  loop
    update public.product_sizes set stock_qty = stock_qty + v_item.qty
      where id = v_item.product_size_id and user_id = v_user_id;
  end loop;
  perform set_config('stock_companion.entry',previous_entry,true);

  delete from public.daily_order_items where daily_order_id = p_order_id;
  delete from public.daily_orders where id = p_order_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.revert_restock(p_restock_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  previous_entry text := coalesce(current_setting('stock_companion.entry',true),'');
  v_user_id uuid := auth.uid();
  v_item record;
begin
  if v_user_id is null then
    raise exception 'Not authenticated';
  end if;

  if not exists (select 1 from public.restocks where id = p_restock_id and user_id = v_user_id) then
    raise exception 'Restock not found';
  end if;

  perform set_config('stock_companion.entry','active',true);
  for v_item in select product_size_id, qty from public.restock_items where restock_id = p_restock_id
  loop
    update public.product_sizes set stock_qty = stock_qty - v_item.qty
      where id = v_item.product_size_id and user_id = v_user_id;
  end loop;
  perform set_config('stock_companion.entry',previous_entry,true);

  delete from public.restock_items where restock_id = p_restock_id;
  delete from public.restocks where id = p_restock_id;
end;
$function$;

-- One reviewed action per request, including a whole multi-size transfer.
create function public.inventory_transfer(p_request uuid,p_product uuid,p_action text,p_items jsonb,p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid(); rec record; s public.product_sizes%rowtype; product_name text;
  moves jsonb := '[]'; dest integer; original jsonb;
begin
  if uid is null or p_action is null or p_action not in ('opening','upload','unlist')
     or coalesce(jsonb_array_length(p_items),0)=0 then raise exception 'Invalid transfer'; end if;
  select name into strict product_name from public.products where id=p_product and user_id=uid for share;
  original := jsonb_build_object('product_id',p_product,'product',product_name,'items',p_items,'note',p_note);
  insert into public.inventory_events(user_id,request_id,action,details) values(uid,p_request,p_action,original)
  on conflict do nothing;
  if not found then
    if exists(select from public.inventory_events where user_id=uid and request_id=p_request and action=p_action and details-'moves'=original) then return; end if;
    raise exception 'Already submitted. Refresh the inventory.';
  end if;
  if (select count(distinct j->>'product_size_id') from jsonb_array_elements(p_items) j) <> jsonb_array_length(p_items)
    then raise exception 'Choose each size once'; end if;
  perform set_config('stock_companion.entry','active',true);
  for rec in select * from jsonb_to_recordset(p_items) x(product_size_id uuid, qty integer, total integer, uploaded integer, opening integer)
    order by product_size_id
  loop
    select * into s from public.product_sizes where id=rec.product_size_id and product_id=p_product and user_id=uid for update;
    if not found or (s.stock_qty,s.uploaded_qty,s.opening_qty) is distinct from (rec.total,rec.uploaded,rec.opening) then
      raise exception 'Stock has changed. Reopen the product and review the latest counts.';
    end if;
    if rec.qty is null or rec.qty < 0 or (p_action <> 'opening' and rec.qty = 0)
       or (p_action='opening' and (s.opening_qty=0 or rec.qty>s.opening_qty))
       or (p_action<>'opening' and s.opening_qty>0) then raise exception 'Review quantities for %',s.size_label; end if;
    dest := s.uploaded_qty + case when p_action='unlist' then -rec.qty else rec.qty end;
    if dest<0 or dest>s.stock_qty then raise exception 'Insufficient stock for %',s.size_label; end if;
    update public.product_sizes set uploaded_qty=dest,opening_qty=0 where id=s.id;
    moves := moves || jsonb_build_object('size',s.size_label,'qty',rec.qty,'before',s.uploaded_qty,'after',dest);
  end loop;
  update public.inventory_events set details=original||jsonb_build_object('moves',moves) where user_id=uid and request_id=p_request;
  perform set_config('stock_companion.entry','',true);
end $$;


-- Use the same canonical key in the UI and at commit time. An age range is not a single number.
create function public.inventory_label_key(label text) returns text language sql immutable strict
set search_path = '' as $$
  select upper(regexp_replace(btrim(regexp_replace(label,'[[:space:]]+',' ','g')),
    '([0-9]) *[-–—] *([0-9])','\1-\2','g'))
$$;

-- Maintain the established order/restock ledger and lot numbers through the original RPCs.
-- Any failure, including a later SKU in one PDF, rolls back the whole submission.
create function public.inventory_post(p_request uuid,p_kind text,p_date date,p_note text,p_groups jsonb,
  p_reason text default null,p_lot text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid(); g jsonb; rec record; s public.product_sizes%rowtype;
  c public.catalogs%rowtype; entry_id uuid; items jsonb; details_in jsonb; line jsonb;
  targets uuid[]; q integer; ref text;
begin
  if uid is null or p_date is null or p_kind is null or p_kind not in ('restock','daily','label','manifest')
     or coalesce(jsonb_array_length(p_groups),0)=0 then raise exception 'Invalid stock entry'; end if;
  if p_kind='restock' and (p_reason is null or p_reason not in ('new_production','cancelled_order','return_repack'))
    then raise exception 'Select a restock reason'; end if;
  details_in := jsonb_build_object('date',p_date,'note',p_note,'groups',p_groups,'reason',p_reason,'lot',p_lot);
  insert into public.inventory_events(user_id,request_id,action,details) values(uid,p_request,p_kind,details_in) on conflict do nothing;
  if not found then
    if exists(select from public.inventory_events where user_id=uid and request_id=p_request and action=p_kind and details=details_in) then return; end if;
    raise exception 'Already submitted. Refresh before making another entry.';
  end if;
  perform set_config('stock_companion.entry','active',true);
  -- Lock shared sizes in the same order even when different catalogs share them.
  perform 1 from public.product_sizes ps where ps.user_id=uid and ps.id in (
    select (i->>'product_size_id')::uuid from jsonb_array_elements(p_groups) a, lateral jsonb_array_elements(a->'items') i
  ) order by ps.id for update;
  for g in select * from jsonb_array_elements(p_groups) loop
    select * into c from public.catalogs where id=(g->>'catalog_id')::uuid and user_id=uid for share;
    if not found or c.product_id is null or c.product_id is distinct from (g->>'product_id')::uuid
      or c.sku is distinct from (g->>'sku') or coalesce(jsonb_array_length(g->'items'),0)=0
      then raise exception 'Catalog changed. Review the SKU again.'; end if;
    if p_kind in ('label','manifest') and (select count(*) from public.catalogs
       where user_id=uid and lower(btrim(sku))=lower(btrim(c.sku)))<>1 then raise exception 'Ambiguous catalog SKU'; end if;
    for line in select * from jsonb_array_elements(g->'items') loop
      q := (line->>'qty')::integer;
      if q is null or q<1 then raise exception 'Enter positive whole units'; end if;
      if p_kind in ('label','manifest') then
        select array_agg(m.product_size_id) into targets from public.catalog_size_map m
          where m.catalog_id=c.id and m.user_id=uid and public.inventory_label_key(m.catalog_size_label)=public.inventory_label_key(line->>'online_size');
        if targets is null then
          select array_agg(z.id) into targets from public.product_sizes z where z.product_id=c.product_id
            and z.user_id=uid and public.inventory_label_key(z.size_label)=public.inventory_label_key(line->>'online_size');
        end if;
        if coalesce(cardinality(targets),0)<>1 or targets[1] is distinct from (line->>'product_size_id')::uuid
          then raise exception 'Size mapping changed for %. Reopen the review.',c.sku; end if;
      end if;
    end loop;
    items := '[]';
    for rec in select product_size_id,sum(qty)::integer as qty from jsonb_to_recordset(g->'items') x(product_size_id uuid,qty integer)
      group by product_size_id order by product_size_id
    loop
      select * into s from public.product_sizes where id=rec.product_size_id and product_id=c.product_id and user_id=uid for update;
      if not found then raise exception 'Size is no longer linked to this product'; end if;
      if p_kind<>'restock' then
        if s.opening_qty>0 then raise exception 'Set the opening split in Inventory for % / % first.',c.sku,s.size_label; end if;
        if rec.qty>s.uploaded_qty then raise exception '% / % needs % units, only % uploaded',c.sku,s.size_label,rec.qty,s.uploaded_qty; end if;
      end if;
      items := items || jsonb_build_object('product_size_id',s.id,'qty',rec.qty);
    end loop;
    if p_kind='restock' then
      perform public.apply_restock(p_catalog_id=>c.id,p_restock_date=>p_date,p_note=>p_note,p_items=>items,
        p_reason=>p_reason,p_lot_no=>case when p_reason='new_production' then p_lot end);
    else
      entry_id := public.apply_daily_order(p_catalog_id=>c.id,p_order_date=>p_date,p_note=>p_note,p_items=>items);
      if p_kind in ('label','manifest') then
        for line in select * from jsonb_array_elements(g->'items') loop
          ref := nullif(btrim(line->>'order_no'),'');
          if ref is null then raise exception 'Missing sub-order number. Enter this order manually.'; end if;
          insert into public.inventory_packed_orders(user_id,sub_order,daily_order_id) values(uid,ref,entry_id)
          on conflict do nothing;
          if not found then raise exception 'Sub-order % already packed. No units deducted from this import.',ref; end if;
        end loop;
      end if;
    end if;
  end loop;
  perform set_config('stock_companion.entry','',true);
end $$;

create function public.inventory_revert(p_kind text,p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); it record;
begin
  if uid is null then raise exception 'Sign in first'; end if;
  perform set_config('stock_companion.entry','active',true);
  if p_kind='daily' then
    perform 1 from public.daily_orders where id=p_id and user_id=uid for update;
    if not found then raise exception 'Order not found or already undone'; end if;
    for it in select product_size_id,qty from public.daily_order_items where daily_order_id=p_id and user_id=uid order by product_size_id loop
      perform 1 from public.product_sizes where id=it.product_size_id and user_id=uid for update;
      if not found then raise exception 'Unknown order size'; end if;
    end loop;
    perform public.revert_daily_order(p_order_id=>p_id);
  elsif p_kind='restock' then
    perform 1 from public.restocks where id=p_id and user_id=uid for update;
    if not found then raise exception 'Restock not found or already undone'; end if;
    for it in select product_size_id,qty from public.restock_items where restock_id=p_id and user_id=uid order by product_size_id loop
      perform 1 from public.product_sizes where id=it.product_size_id and user_id=uid
        and stock_qty-uploaded_qty-opening_qty>=it.qty for update;
      if not found then raise exception 'Insufficient unlisted units. Review opening stock or reverse the Meesho transfer first.'; end if;
    end loop;
    perform public.revert_restock(p_restock_id=>p_id);
  else raise exception 'Unknown entry'; end if;
  update public.undo_log set undone_at=now() where user_id=uid and undone_at is null
    and payload->>(case when p_kind='daily' then 'daily_order_id' else 'restock_id' end)=p_id::text;
  perform set_config('stock_companion.entry','',true);
end $$;


create unique index catalog_online_size_unique on public.catalog_size_map(catalog_id,public.inventory_label_key(catalog_size_label));
create unique index catalog_sku_unique on public.catalogs(user_id, lower(btrim(sku))) where nullif(btrim(sku),'') is not null;
create unique index product_size_name_unique on public.product_sizes(product_id,public.inventory_label_key(size_label));

-- Freeze the starting point for comparison without changing a single saved mapping.
insert into public.inventory_events(user_id,request_id,action,details)
select c.user_id,gen_random_uuid(),'catalog',jsonb_build_object(
  'catalog_id',c.id,'sku',c.sku,'baseline',true,
  'links',(select jsonb_agg(jsonb_build_object('catalog_size_label',m.catalog_size_label,'product_size_id',m.product_size_id) order by m.catalog_size_label)
        from public.catalog_size_map m where m.catalog_id=c.id and m.user_id=c.user_id),
  'sizes',(select jsonb_object_agg(s.id,s.size_label) from public.product_sizes s where s.user_id=c.user_id and s.product_id=c.product_id))
from public.catalogs c where exists(select from public.catalog_size_map m where m.catalog_id=c.id and m.user_id=c.user_id);

-- Only the catalog editor can change a mapping. Preserve old values for investigation.
create function public.inventory_protect_links() returns trigger language plpgsql
set search_path = '' as $$
begin
  if coalesce(current_setting('stock_companion.catalog',true),'') <> 'active' and pg_trigger_depth()=1 then
    raise exception 'Refresh Stock Companion before changing size links.';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
create trigger protect_size_link before insert or update or delete on public.catalog_size_map
for each row execute function public.inventory_protect_links();
create trigger protect_catalog_link before update of product_id,sku on public.catalogs
for each row execute function public.inventory_protect_links();

create function public.inventory_save_catalog(p_id uuid,p_expected jsonb,p_catalog jsonb,p_links jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid(); c public.catalogs%rowtype; current_snapshot jsonb; previous jsonb;
  target uuid := (p_catalog->>'product_id')::uuid; code text := btrim(p_catalog->>'sku'); cid uuid;
begin
  if uid is null or coalesce(code,'')='' or coalesce(jsonb_typeof(p_links),'')<>'array'
    then raise exception 'Provide a catalog SKU and its size links.'; end if;
  perform 1 from public.products where id=target and user_id=uid for share;
  if not found then raise exception 'Select a valid product'; end if;
  if exists(select from public.catalogs where user_id=uid and lower(btrim(sku))=lower(code) and id is distinct from p_id)
    then raise exception 'This SKU already exists'; end if;
  if p_id is not null then
    select * into strict c from public.catalogs where id=p_id and user_id=uid for update;
    select coalesce(jsonb_agg(jsonb_build_object('id',id,'catalog_size_label',catalog_size_label,
      'product_size_id',product_size_id) order by id),'[]') into previous
      from public.catalog_size_map where catalog_id=p_id and user_id=uid;
    current_snapshot := jsonb_build_object('sku',c.sku,'name',c.name,'description',c.description,
      'product_id',c.product_id,'links',previous);
    if current_snapshot is distinct from p_expected then
      raise exception 'This catalog changed on another device. Reopen it to review the latest sizes.';
    end if;
  end if;
  if (select count(distinct public.inventory_label_key(j->>'catalog_size_label')) from jsonb_array_elements(p_links) j)
     <>jsonb_array_length(p_links) then raise exception 'Each online size must appear only once.'; end if;
  perform 1 from public.product_sizes where product_id=target and user_id=uid order by id for share;
  if exists(select from jsonb_array_elements(p_links) j where btrim(j->>'catalog_size_label')=''
    or not exists (select from public.product_sizes s where s.user_id=uid and s.product_id=target and s.id=(j->>'product_size_id')::uuid))
    then raise exception 'A size does not belong to the linked product.'; end if;
  perform set_config('stock_companion.catalog','active',true);
  if p_id is null then
    insert into public.catalogs (sku,name,description,product_id,user_id)
      values(code,p_catalog->>'name',p_catalog->>'description',target,uid) returning id into cid;
  else
    cid := p_id;
    -- Preserve unchanged links and their IDs. Remove only rows explicitly replaced or removed.
    delete from public.catalog_size_map m where m.catalog_id=cid and m.user_id=uid and not exists (
      select from jsonb_array_elements(p_links) j where m.id=(j->>'id')::uuid
        and m.catalog_size_label=j->>'catalog_size_label' and m.product_size_id=(j->>'product_size_id')::uuid);
    update public.catalogs set sku=code,name=p_catalog->>'name',description=p_catalog->>'description',product_id=target
      where id=cid and user_id=uid;
  end if;
  insert into public.catalog_size_map (catalog_id,user_id,catalog_size_label,product_size_id)
    select cid,uid,btrim(j->>'catalog_size_label'),(j->>'product_size_id')::uuid from jsonb_array_elements(p_links) j
      where not exists(select from public.catalog_size_map m where m.catalog_id=cid and m.user_id=uid
        and m.id=(j->>'id')::uuid and m.catalog_size_label=j->>'catalog_size_label' and m.product_size_id=(j->>'product_size_id')::uuid);
  insert into public.inventory_events(user_id,request_id,action,details)
    values(uid,gen_random_uuid(),'catalog',jsonb_build_object('catalog_id',cid,'sku',code,'before',current_snapshot,'after',p_catalog,'links',p_links,
      'sizes',(select jsonb_object_agg(id,size_label) from public.product_sizes where user_id=uid and product_id in (target,c.product_id))));
  perform set_config('stock_companion.catalog','',true);
  return cid;
end $$;

revoke all on function public.inventory_post(uuid,text,date,text,jsonb,text,text),
 public.inventory_transfer(uuid,uuid,text,jsonb,text), public.inventory_revert(text,uuid),
 public.inventory_save_catalog(uuid,jsonb,jsonb,jsonb), public.guard_inventory_size(),
 public.inventory_protect_links() from public,anon,authenticated;
grant execute on function public.inventory_post(uuid,text,date,text,jsonb,text,text),
 public.inventory_transfer(uuid,uuid,text,jsonb,text), public.inventory_revert(text,uuid),
 public.inventory_save_catalog(uuid,jsonb,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
