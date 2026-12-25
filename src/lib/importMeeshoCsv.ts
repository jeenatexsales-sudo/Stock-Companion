import { supabase } from "./supabase";
import type { ParsedOrderRow, ParsedReturnRow, TransitStatus } from "./parseMeeshoCsv";
import type { Json } from "./database.types";
import type { QueryClient } from "@tanstack/react-query";

export type ImportResult = { imported:number; updated:number; unchanged:number; blocked:number };
const batchSize=500;

// Check only the IDs in the current preview. No order history is needed on the device.
export async function existingOrders(ids:string[]) {
  let total=0;
  for(let i=0;i<ids.length;i+=150){
    const {count,error}=await supabase.from("meesho_order_imports")
      .select("sub_order_no",{count:"exact",head:true}).in("sub_order_no",ids.slice(i,i+150));
    if(error)throw error;
    if(count==null)throw Error("Could not check existing sub-orders.");
    total+=count;
  }
  return total;
}

// The database verifies ownership, dates and progression atomically for each batch.
// Unchanged imports make no updates. Retrying after an interruption is safe.
async function save(kind:"orders"|"returns",owner:string,rows:Json[]):Promise<ImportResult>{
  const result:ImportResult={imported:0,updated:0,unchanged:0,blocked:0};
  for(let i=0;i<rows.length;i+=batchSize){
    const batch=rows.slice(i,i+batchSize);
    const {data,error}=await supabase.rpc("sc_import_batch",{p_kind:kind,p_rows:batch,p_owner:owner});
    if(error)throw error;
    const part=data as ImportResult;
    if(!part || part.imported+part.updated+part.unchanged+part.blocked!==batch.length)
      throw Error("Could not reconcile the import. Refresh and retry.");
    for(const key of Object.keys(result) as (keyof ImportResult)[])result[key]+=part[key];
  }
  return result;
}

export function importMessage(r:ImportResult){
  return [r.imported+" new",r.updated+" updated",r.unchanged?r.unchanged+" unchanged":"",
    r.blocked?r.blocked+" skipped (older or conflicting data). Check your latest original export.":""].filter(Boolean).join(" · ");
}

export async function refreshImports(qc:QueryClient,orders:boolean){
  const keys=["meesho_return_imports","meesho_import_stats"];
  if(orders)keys.push("meesho_order_imports");
  await Promise.all(keys.map(key=>qc.invalidateQueries({queryKey:[key]})));
}

export function upsertOrders(rows:ParsedOrderRow[],userId:string){
  const unique=new Map<string,ParsedOrderRow>();
  for(const row of rows)mergeOrder(unique,row);
  return save("orders",userId,Array.from(unique.values(),r=>({
    sub_order_no:r.subOrderNo,status:r.status,order_date:r.orderDate,sku:r.sku||null,
    size:r.size||null,product_name:r.productName||null,catalog_id:r.catalogId||null,
    qty:r.qty,listed_price:r.listedPrice,discounted_price:r.discountedPrice,packet_id:r.packetId||null,
    source_exported_at:r.exportedAt??null
  })));
}

export function mergeOrder(map:Map<string,ParsedOrderRow>,row:ParsedOrderRow){
  const old=map.get(row.subOrderNo);
  // Standard exports have an IST timestamp. A renamed file has no reliable age.
  if(!old || (row.exportedAt??"") >= (old.exportedAt??""))map.set(row.subOrderNo,row);
}

export function upsertReturns(rows:ParsedReturnRow[],status:TransitStatus,userId:string){
  const unique=new Map(rows.map(r=>[r.suborderNumber,r]));
  return save("returns",userId,Array.from(unique.values(),r=>({
    suborder_number:r.suborderNumber,order_number:r.orderNumber||null,sku:r.sku||null,
    size:r.size||null,product_name:r.productName||null,qty:r.qty,type_of_return:r.typeOfReturn||null,
    sub_type:r.subType||null,return_reason:r.returnReason||null,detailed_return_reason:r.detailedReturnReason||null,
    dispatch_date:r.dispatchDate,return_created_date:r.returnCreatedDate,delivered_date:r.deliveredDate,
    expected_delivery_date:r.expectedDeliveryDate,transit_status:status,courier_partner:r.courierPartner||null,
    awb_number:r.awbNumber||null,source_exported_at:r.exportedAt??null
  })));
}
