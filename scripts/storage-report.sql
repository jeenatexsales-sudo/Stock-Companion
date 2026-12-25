-- Run read-only in the Supabase SQL editor. Edit these byte allowances if the plan changes.
-- Database bytes include indexes. File bytes here cover this project only.
with limits as (
  select 500000000::numeric db_limit,1000000000::numeric files_limit,
    date_trunc('month',now() at time zone 'Asia/Kolkata')::date month_start
), imported as (
  select 'Orders' kind,order_date d from public.meesho_order_imports
  union all select 'Returns',return_created_date from public.meesho_return_imports
), volume as (
  select kind,count(*) n,count(*) filter(where d>=month_start-interval '1 month' and d<month_start) last_month,
    case kind when 'Orders' then pg_total_relation_size('public.meesho_order_imports')
      else pg_total_relation_size('public.meesho_return_imports') end bytes
  from imported cross join limits group by kind
), files as (
  select o.id,o.bucket_id,coalesce((o.metadata->>'size')::bigint,0) bytes,
    o.bucket_id='product-images' and not exists (
      select from public.products p where
        position('/product-images/'||o.name in split_part(p.image_url,'?',1))>0
        or position('/product-images/'||replace(o.name,' ','%20') in split_part(p.image_url,'?',1))>0
    ) as review
  from storage.objects o
), usage as (
  select pg_database_size(current_database()) db_bytes,
    coalesce((select sum(bytes) from files),0) file_bytes,
    coalesce((select sum(bytes::numeric*last_month/nullif(n,0)) from volume),0) monthly_bytes
)
select jsonb_build_object(
  'checked_ist',now() at time zone 'Asia/Kolkata',
  'database_mb',round(db_bytes/1e6,2),'database_pct',round(100*db_bytes/db_limit,2),
  'files_mb',round(file_bytes/1e6,2),'project_files_pct',round(100*file_bytes/files_limit,2),
  'alert',case when greatest(db_bytes/db_limit,file_bytes/files_limit)>=0.90 then 'Critical'
               when greatest(db_bytes/db_limit,file_bytes/files_limit)>=0.70 then 'Review' else 'OK' end,
  'previous_month',month_start-interval '1 month',
  'imports',coalesce((select jsonb_agg(v) from volume v),'[]'::jsonb),
  'estimated_monthly_import_mb',round(monthly_bytes/1e6,2),
  'estimated_database_mb_in_12_months',round((db_bytes+monthly_bytes*12)/1e6,2),
  'photo_files_to_review',coalesce((select jsonb_agg(jsonb_build_object('object_id',id,'bytes',bytes)) from files where review),'[]'::jsonb)
) as storage_report from usage cross join limits;
