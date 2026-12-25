-- Run in the Supabase SQL editor and export the complete result to a private CSV.
-- Never commit this file or put it in public/. The verifier rejects missing chunks.
with rows_to_save as (
  select 'catalog_products' label, row_to_json(t)::text body from public.catalog_products t
  union all
  select 'catalog_size_map' label, row_to_json(t)::text body from public.catalog_size_map t
  union all
  select 'catalogs' label, row_to_json(t)::text body from public.catalogs t
  union all
  select 'daily_order_items' label, row_to_json(t)::text body from public.daily_order_items t
  union all
  select 'daily_orders' label, row_to_json(t)::text body from public.daily_orders t
  union all
  select 'inventory_events' label, row_to_json(t)::text body from public.inventory_events t
  union all
  select 'inventory_packed_orders' label, row_to_json(t)::text body from public.inventory_packed_orders t
  union all
  select 'meesho_order_imports' label, row_to_json(t)::text body from public.meesho_order_imports t
  union all
  select 'meesho_return_imports' label, row_to_json(t)::text body from public.meesho_return_imports t
  union all
  select 'product_sizes' label, row_to_json(t)::text body from public.product_sizes t
  union all
  select 'production_plan_items' label, row_to_json(t)::text body from public.production_plan_items t
  union all
  select 'production_plans' label, row_to_json(t)::text body from public.production_plans t
  union all
  select 'products' label, row_to_json(t)::text body from public.products t
  union all
  select 'restock_items' label, row_to_json(t)::text body from public.restock_items t
  union all
  select 'restocks' label, row_to_json(t)::text body from public.restocks t
  union all
  select 'sku_usage' label, row_to_json(t)::text body from public.sku_usage t
  union all
  select 'undo_log' label, row_to_json(t)::text body from public.undo_log t
), ranked as (
  select label,body,(row_number() over (partition by label order by body)-1)/200 part from rows_to_save
), chunks as (
  select label,part,count(*) n,convert_to('['||string_agg(body,',')||']','UTF8') as bytes
  from ranked group by label,part
)
select label,part,n,count(*) over() as total_parts,sum(n) over() as total_rows,
  encode(sha256(bytes),'hex') as checksum,replace(encode(bytes,'base64'),chr(10),'') as payload
from chunks order by label,part;
