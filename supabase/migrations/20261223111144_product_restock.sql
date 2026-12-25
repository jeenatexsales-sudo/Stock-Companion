-- A product can exist before its first listing. Restocking it must never assign a sales SKU.
create schema if not exists stock_internal;
revoke all on schema stock_internal from public, anon;
grant usage on schema stock_internal to authenticated;

create function stock_internal.post_product_restock(
  p_request uuid, p_product uuid, p_date date, p_items jsonb,
  p_reason text, p_lot text, p_note text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  product_name text;
  restock_id uuid;
  line record;
  total bigint := 0;
  lot text := case when p_reason = 'new_production' then nullif(btrim(p_lot),'') end;
  note_text text := nullif(btrim(p_note),'');
  event_data jsonb;
  previous_entry text := coalesce(current_setting('stock_companion.entry',true),'');
begin
  if uid is null or p_product is null or p_request is null or p_date is null then
    raise exception 'Sign in and select a product and date.';
  end if;
  if p_reason is null or p_reason not in ('new_production','cancelled_order','return_repack') then
    raise exception 'Select a restock reason.';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)=0 then
    raise exception 'Enter quantities for at least one size.';
  end if;
  if (select count(distinct x.product_size_id) from jsonb_to_recordset(p_items)
        x(product_size_id uuid)) <> jsonb_array_length(p_items) then
    raise exception 'Choose each size once.';
  end if;

  select name into product_name from public.products where id=p_product and user_id=uid for share;
  if not found then raise exception 'Product unavailable. Refresh the product list.'; end if;
  event_data := jsonb_build_object('product_id',p_product,'date',p_date,'items',p_items,
    'reason',p_reason,'lot',lot,'note',note_text);
  insert into public.inventory_events(user_id,request_id,action,details)
    values(uid,p_request,'restock',event_data) on conflict do nothing;
  if not found then
    if exists(select from public.inventory_events where user_id=uid and request_id=p_request
              and action='restock' and details=event_data) then return; end if;
    raise exception 'Already submitted. Check the restock history.';
  end if;

  insert into public.restocks(user_id,product_id,catalog_id,restock_date,reason,lot_no,note)
    values(uid,p_product,null,p_date,p_reason,lot,note_text) returning id into restock_id;
  perform set_config('stock_companion.entry','active',true);
  for line in select * from jsonb_to_recordset(p_items)
    x(product_size_id uuid, size_label text, qty integer) order by product_size_id
  loop
    if line.qty is null or line.qty <= 0 then raise exception 'Use positive whole quantities.'; end if;
    update public.product_sizes set stock_qty=stock_qty+line.qty
      where user_id=uid and product_id=p_product and id=line.product_size_id and size_label=line.size_label;
    if not found then raise exception 'Product sizes changed. Reopen the product and check your quantities.'; end if;
    insert into public.restock_items(user_id,restock_id,product_size_id,qty)
      values(uid,restock_id,line.product_size_id,line.qty);
    total := total + line.qty;
  end loop;
  perform set_config('stock_companion.entry',previous_entry,true);

  insert into public.undo_log(user_id,action_type,description,payload)
    values(uid,'restock_create','Restock · ' || product_name || ' · ' || total || ' pcs',
      jsonb_build_object('restock_id',restock_id,'items',p_items));
end $$;

create function public.post_product_restock(
  p_request uuid, p_product uuid, p_date date, p_items jsonb,
  p_reason text, p_lot text, p_note text
) returns void language sql security invoker set search_path = '' as $$
  select stock_internal.post_product_restock(p_request,p_product,p_date,p_items,p_reason,p_lot,p_note);
$$;

revoke all on function stock_internal.post_product_restock(uuid,uuid,date,jsonb,text,text,text) from public, anon;
revoke all on function public.post_product_restock(uuid,uuid,date,jsonb,text,text,text) from public, anon;
grant execute on function stock_internal.post_product_restock(uuid,uuid,date,jsonb,text,text,text) to authenticated;
grant execute on function public.post_product_restock(uuid,uuid,date,jsonb,text,text,text) to authenticated;
