-- Aggregation runs with the caller's privileges and existing RLS policies.
create or replace function public.sc_import_info()
returns jsonb language sql stable security invoker set search_path = '' as $$
  with o as (
    select btrim(sku) sku, btrim(size) sz from public.meesho_order_imports
    where user_id=(select auth.uid())
  ), r as (
    select transit_status from public.meesho_return_imports where user_id=(select auth.uid())
  )
  select jsonb_build_object(
    'orders',(select count(*) from o),
    'skus',array(select distinct sku from o where sku <> ''),
    'sizes',array(select distinct sz from o where sz <> ''),
    'completedDelivered',(select count(*) from r where transit_status='completed_delivered'),
    'inTransit',(select count(*) from r where transit_status='in_transit')
  )
$$;

-- Apply dates independently to orders and returns before matching, as in the original report.
create or replace function public.sc_return_summary(p_from date,p_to date,p_skus text[],p_sizes text[])
returns jsonb language sql stable security invoker set search_path = '' as $$
  with orders as (
    select sub_order_no, coalesce(nullif(btrim(sku),''),'(no SKU)') sku,
      coalesce(nullif(btrim(size),''),'(no size)') sz
    from public.meesho_order_imports
    where user_id=(select auth.uid())
      and regexp_replace(upper(status),'[^A-Z]','','g') in ('DELIVERED','DOORSTEPEXCHANGED')
      and (p_from is null or order_date>=p_from) and (p_to is null or order_date<=p_to)
      and (cardinality(p_skus)=0 or btrim(sku)=any(p_skus))
      and (cardinality(p_sizes)=0 or btrim(size)=any(p_sizes))
  ), returns_in_range as (
    select suborder_number, lower(btrim(type_of_return)) kind,
      coalesce(nullif(btrim(detailed_return_reason),''),nullif(btrim(return_reason),''),'Not specified') reason
    from public.meesho_return_imports
    where user_id=(select auth.uid())
      and (p_from is null or return_created_date>=p_from) and (p_to is null or return_created_date<=p_to)
      and (cardinality(p_skus)=0 or btrim(sku)=any(p_skus))
      and (cardinality(p_sizes)=0 or btrim(size)=any(p_sizes))
  ), delivered as (
    select sku,sz,count(*) n,min(sub_order_no) first_id from orders group by sku,sz
  ), reasons as (
    select o.sku,o.sz,r.reason,count(*) n
    from orders o join returns_in_range r on r.suborder_number=o.sub_order_no
    where r.kind='customer return' group by o.sku,o.sz,r.reason
  ), breakdown as (
    select sku,sz,jsonb_object_agg(reason,n) counts from reasons group by sku,sz
  )
  select jsonb_build_object(
    'groups',coalesce((select jsonb_agg(jsonb_build_array(d.sku,d.sz,d.n,coalesce(b.counts,'{}'::jsonb))
        order by d.first_id) from delivered d left join breakdown b using(sku,sz)),'[]'::jsonb),
    'customer',(select count(*) from returns_in_range where kind='customer return'),
    'rto',(select count(*) from returns_in_range where kind like '%rto%' or kind like '%courier%')
  )
$$;

-- Keep all coverage dates (including gaps), and the earliest observation per variant.
-- Collapse the active history into at most 12 seven-day buckets. Earlier and later
-- observations have their own buckets to preserve the first-sale and exclusion rules.
create or replace function public.sc_demand_summary(p_today date,p_include_last boolean)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with original as (
    select order_date d, sku, size, status, qty, sub_order_no
    from public.meesho_order_imports where user_id=(select auth.uid())
  ), valid as (
    select * from original where d<=p_today and nullif(btrim(sub_order_no),'') is not null
  ), days as (
    select distinct d from valid
  ), coverage as (
    select d,lag(d,6) over(order by d) first_day from days
  ), cutoff as (
    select max(d) as last_day from coverage
    where d-first_day=6 and d<p_today and (p_include_last or d<(select max(d) from days))
  ), grouped as (
    select min(d) as observed,sku,size,status,count(*) n,sum(qty) units,min(sub_order_no) first_id
    from valid cross join cutoff
    group by sku,size,status,coalesce(qty>0,false),
      case when last_day is null or d>last_day then -1
           else least(12,(last_day-d)/7) end
  )
  select jsonb_build_object(
    'total',(select count(*) from original),
    'invalid',(select count(*) from original)-(select count(*) from valid),
    'dates',array(select d from days order by d desc),
    'rows',coalesce((select jsonb_agg(jsonb_build_array(observed,sku,size,status,n,units)
      order by first_id) from grouped),'[]'::jsonb)
  )
$$;

revoke all on function public.sc_import_info(),public.sc_return_summary(date,date,text[],text[]),
  public.sc_demand_summary(date,boolean) from public,anon;
grant execute on function public.sc_import_info(),public.sc_return_summary(date,date,text[],text[]),
  public.sc_demand_summary(date,boolean) to authenticated;

-- No backfill or change to historical timestamps. These store the export time
-- of a changed row only when the standard filename supplies one.
alter table public.meesho_order_imports add column source_exported_at timestamptz;
alter table public.meesho_return_imports add column source_exported_at timestamptz;

create or replace function public.sc_order_stage(p_status text)
returns int language sql immutable security invoker set search_path='' as $$
  select case
    when s in ('PENDING','HOLD','ONHOLD','ACCEPTED','CONFIRMED') then 1
    when s='READYTOSHIP' then 2
    when s in ('SHIPPED','DISPATCHED','INTRANSIT','OUTFORDELIVERY') then 3
    when s in ('RTOINITIATED','RTOLOCKED','RTOOFD','RTODELIVERYFAILED') then 4
    when s in ('RTOCOMPLETE','CANCELLED','CANCELED','REJECTED','LOST','DELIVERED') then 5
    when s in ('RETURNED','EXCHANGED','DOORSTEPEXCHANGED') then 6
    else 0 end from (select regexp_replace(upper(p_status),'[^A-Z]','','g') s) v
$$;
revoke all on function public.sc_order_stage(text) from public,anon;
grant execute on function public.sc_order_stage(text) to authenticated;

-- Recheck inside the same transaction, including for concurrent uploads.
-- Do not trust IDs, account information, timestamps or other extra fields from a CSV.
create or replace function public.sc_import_batch(p_kind text,p_rows jsonb,p_owner uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  owner_id uuid := auth.uid();
  inserted_count int;
  updated_count int;
  blocked_count int;
begin
  if owner_id is null or owner_id is distinct from p_owner then raise exception 'Sign in again before importing'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500
    then raise exception 'Invalid import batch'; end if;
  if p_kind='orders' then
    if exists (select 1 from jsonb_populate_recordset(null::public.meesho_order_imports,p_rows) t
      where nullif(btrim(t.sub_order_no),'') is null or nullif(btrim(t.status),'') is null or t.source_exported_at>now()+interval '1 day')
      then raise exception 'Check order numbers, export dates and statuses'; end if;
    insert into public.meesho_order_imports (user_id,sub_order_no,status,order_date,sku,size,product_name,catalog_id,
      qty,listed_price,discounted_price,packet_id,source_exported_at)
    select owner_id,sub_order_no,status,order_date,sku,size,product_name,catalog_id,qty,listed_price,discounted_price,packet_id,source_exported_at
    from jsonb_populate_recordset(null::public.meesho_order_imports,p_rows)
    order by sub_order_no on conflict(user_id,sub_order_no) do nothing;
    get diagnostics inserted_count=row_count;
    with incoming as (
      select * from jsonb_populate_recordset(null::public.meesho_order_imports,p_rows)
    ), changed as (
      select n.*,(
        (o.order_date is not null and (n.order_date is null or n.order_date<o.order_date))
        or public.sc_order_stage(n.status)<public.sc_order_stage(o.status)
        or (n.source_exported_at is not null and n.source_exported_at <
          coalesce(o.source_exported_at,o.updated_at))
        or (n.source_exported_at is null and public.sc_order_stage(n.status)<=public.sc_order_stage(o.status))
        or (n.source_exported_at=o.source_exported_at and public.sc_order_stage(n.status)<=public.sc_order_stage(o.status))
      ) is true blocked
      from incoming n join public.meesho_order_imports o on o.user_id=owner_id and o.sub_order_no=n.sub_order_no
      where (o.status,o.order_date,o.sku,o.size,o.product_name,o.catalog_id,o.qty,o.listed_price,o.discounted_price,o.packet_id)
        is distinct from (n.status,n.order_date,n.sku,n.size,n.product_name,n.catalog_id,n.qty,n.listed_price,n.discounted_price,n.packet_id)
      order by o.sub_order_no for update of o
    ), applied as (
      update public.meesho_order_imports o set status=c.status,order_date=c.order_date,sku=c.sku,size=c.size,
        product_name=c.product_name,catalog_id=c.catalog_id,qty=c.qty,listed_price=c.listed_price,
        discounted_price=c.discounted_price,packet_id=c.packet_id,updated_at=now(),source_exported_at=c.source_exported_at
      from changed c where o.user_id=owner_id and o.sub_order_no=c.sub_order_no and not c.blocked returning 1
    )
    select (select count(*) from applied),count(*) filter(where blocked) into updated_count,blocked_count from changed;
  elsif p_kind='returns' then
    if exists (select 1 from jsonb_populate_recordset(null::public.meesho_return_imports,p_rows) t
      where nullif(btrim(t.suborder_number),'') is null or coalesce(t.transit_status,'') not in ('completed_delivered','in_transit')
         or t.source_exported_at>now()+interval '1 day')
      then raise exception 'Check return numbers, export dates and statuses'; end if;
    insert into public.meesho_return_imports (user_id,suborder_number,order_number,sku,size,product_name,qty,type_of_return,
      sub_type,return_reason,detailed_return_reason,dispatch_date,return_created_date,delivered_date,expected_delivery_date,
      transit_status,courier_partner,awb_number,source_exported_at)
    select owner_id,suborder_number,order_number,sku,size,product_name,qty,type_of_return,sub_type,return_reason,detailed_return_reason,
      dispatch_date,return_created_date,delivered_date,expected_delivery_date,transit_status,courier_partner,awb_number,source_exported_at
    from jsonb_populate_recordset(null::public.meesho_return_imports,p_rows)
    order by suborder_number on conflict(user_id,suborder_number) do nothing;
    get diagnostics inserted_count=row_count;
    with incoming as (
      select * from jsonb_populate_recordset(null::public.meesho_return_imports,p_rows)
    ), changed as (
      select n.*,(
        (o.return_created_date is not null and n.return_created_date<o.return_created_date)
        or (o.transit_status='completed_delivered' and n.transit_status='in_transit')
        or (n.source_exported_at is not null and n.source_exported_at <
          coalesce(o.source_exported_at,o.updated_at))
        or (n.transit_status=o.transit_status and (n.source_exported_at is null or n.source_exported_at=o.source_exported_at))
      ) is true blocked
      from incoming n join public.meesho_return_imports o on o.user_id=owner_id and o.suborder_number=n.suborder_number
      where (o.order_number,o.sku,o.size,o.product_name,o.qty,o.type_of_return,o.sub_type,o.return_reason,o.detailed_return_reason,
          o.dispatch_date,o.return_created_date,o.delivered_date,o.expected_delivery_date,o.transit_status,o.courier_partner,o.awb_number)
        is distinct from (n.order_number,n.sku,n.size,n.product_name,n.qty,n.type_of_return,n.sub_type,n.return_reason,n.detailed_return_reason,
          n.dispatch_date,n.return_created_date,n.delivered_date,n.expected_delivery_date,n.transit_status,n.courier_partner,n.awb_number)
      order by o.suborder_number for update of o
    ), applied as (
      update public.meesho_return_imports o set order_number=c.order_number,sku=c.sku,size=c.size,product_name=c.product_name,
        qty=c.qty,type_of_return=c.type_of_return,sub_type=c.sub_type,return_reason=c.return_reason,
        detailed_return_reason=c.detailed_return_reason,dispatch_date=c.dispatch_date,return_created_date=c.return_created_date,
        delivered_date=c.delivered_date,expected_delivery_date=c.expected_delivery_date,transit_status=c.transit_status,
        courier_partner=c.courier_partner,awb_number=c.awb_number,updated_at=now(),source_exported_at=c.source_exported_at
      from changed c where o.user_id=owner_id and o.suborder_number=c.suborder_number and not c.blocked returning 1
    )
    select (select count(*) from applied),count(*) filter(where blocked) into updated_count,blocked_count from changed;
  else raise exception 'Unknown import type'; end if;
  return jsonb_build_object('imported',inserted_count,'updated',updated_count,'blocked',blocked_count,
    'unchanged',jsonb_array_length(p_rows)-inserted_count-updated_count-blocked_count);
end
$$;
revoke all on function public.sc_import_batch(text,jsonb,uuid) from public,anon;
grant execute on function public.sc_import_batch(text,jsonb,uuid) to authenticated;
