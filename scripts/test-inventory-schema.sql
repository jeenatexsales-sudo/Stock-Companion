-- Minimal isolated fixture using the existing app's stock routines, with no real users or entries.
create role anon;
create role authenticated;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$select current_setting('test.uid',true)::uuid$$;
create table public.catalog_products (catalog_id uuid, product_id uuid, user_id uuid);
create table public.catalog_size_map (id uuid default gen_random_uuid(), user_id uuid, catalog_id uuid, product_size_id uuid, catalog_size_label text, created_at timestamptz default now(),primary key(id));
create table public.catalogs (id uuid default gen_random_uuid(), user_id uuid, name text, description text, sku text, product_id uuid, created_at timestamptz default now(),primary key(id));
create table public.daily_order_items (id uuid default gen_random_uuid(), daily_order_id uuid, product_size_id uuid, qty int4, user_id uuid,primary key(id));
create table public.daily_orders (id uuid default gen_random_uuid(), user_id uuid, product_id uuid, catalog_id uuid, order_date date default CURRENT_DATE, note text, created_at timestamptz default now(),primary key(id));
create table public.product_sizes (id uuid default gen_random_uuid(), product_id uuid, user_id uuid, size_label text, stock_qty int4 default 0, sort_order int4 default 0, created_at timestamptz default now(), cost numeric default 0, packing_cost numeric default 0,primary key(id));
create table public.production_plan_items (id uuid default gen_random_uuid(), plan_id uuid, product_size_id uuid, qty int4, user_id uuid,primary key(id));
create table public.production_plans (id uuid default gen_random_uuid(), user_id uuid, product_id uuid, status text default 'planned'::text, target_date date, note text, created_at timestamptz default now(), updated_at timestamptz default now(), lot_no text,primary key(id));
create table public.products (id uuid default gen_random_uuid(), user_id uuid, name text, sku text, image_url text, created_at timestamptz default now(), updated_at timestamptz default now(), production_lead_days int4, production_batch_qty int4,primary key(id));
create table public.restock_items (id uuid default gen_random_uuid(), restock_id uuid, product_size_id uuid, qty int4, user_id uuid,primary key(id));
create table public.restocks (id uuid default gen_random_uuid(), user_id uuid, product_id uuid, catalog_id uuid, restock_date date default CURRENT_DATE, note text, created_at timestamptz default now(), reason text, lot_no text,primary key(id));
create table public.sku_usage (product_id uuid, user_id uuid, use_count int4 default 0, last_used_at timestamptz default now(),primary key(product_id));
create table public.undo_log (id uuid default gen_random_uuid(), user_id uuid, action_type text, description text, payload jsonb, created_at timestamptz default now(), undone_at timestamptz,primary key(id));
alter table public.catalog_size_map add unique(catalog_id,catalog_size_label);
CREATE OR REPLACE FUNCTION public.apply_daily_order(p_catalog_id uuid, p_order_date date, p_note text, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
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

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    insert into public.daily_order_items (daily_order_id, product_size_id, qty, user_id)
    values (v_order_id, (v_item->>'product_size_id')::uuid, (v_item->>'qty')::integer, v_user_id);

    update public.product_sizes
      set stock_qty = stock_qty - (v_item->>'qty')::integer
      where id = (v_item->>'product_size_id')::uuid and user_id = v_user_id;

    v_total_qty := v_total_qty + (v_item->>'qty')::integer;
  end loop;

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

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    insert into public.restock_items (restock_id, product_size_id, qty, user_id)
    values (v_restock_id, (v_item->>'product_size_id')::uuid, (v_item->>'qty')::integer, v_user_id);

    update public.product_sizes
      set stock_qty = stock_qty + (v_item->>'qty')::integer
      where id = (v_item->>'product_size_id')::uuid and user_id = v_user_id;

    v_total_qty := v_total_qty + (v_item->>'qty')::integer;
  end loop;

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

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    insert into public.restock_items (restock_id, product_size_id, qty, user_id)
    values (v_restock_id, (v_item->>'product_size_id')::uuid, (v_item->>'qty')::integer, v_user_id);

    update public.product_sizes
      set stock_qty = stock_qty + (v_item->>'qty')::integer
      where id = (v_item->>'product_size_id')::uuid and user_id = v_user_id;

    v_total_qty := v_total_qty + (v_item->>'qty')::integer;
  end loop;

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
  v_user_id uuid := auth.uid();
  v_item record;
begin
  if v_user_id is null then
    raise exception 'Not authenticated';
  end if;

  if not exists (select 1 from public.daily_orders where id = p_order_id and user_id = v_user_id) then
    raise exception 'Order not found';
  end if;

  for v_item in select product_size_id, qty from public.daily_order_items where daily_order_id = p_order_id
  loop
    update public.product_sizes set stock_qty = stock_qty + v_item.qty
      where id = v_item.product_size_id and user_id = v_user_id;
  end loop;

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
  v_user_id uuid := auth.uid();
  v_item record;
begin
  if v_user_id is null then
    raise exception 'Not authenticated';
  end if;

  if not exists (select 1 from public.restocks where id = p_restock_id and user_id = v_user_id) then
    raise exception 'Restock not found';
  end if;

  for v_item in select product_size_id, qty from public.restock_items where restock_id = p_restock_id
  loop
    update public.product_sizes set stock_qty = stock_qty - v_item.qty
      where id = v_item.product_size_id and user_id = v_user_id;
  end loop;

  delete from public.restock_items where restock_id = p_restock_id;
  delete from public.restocks where id = p_restock_id;
end;
$function$;
