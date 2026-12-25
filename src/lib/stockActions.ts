import type { QueryClient } from "@tanstack/react-query";
import { supabase } from "./supabase";
import type { Json } from "./database.types";
import type { Catalog, RestockReason } from "./queries";
import { splitEnabled } from "./inventory";

export async function refreshStock(qc: QueryClient) {
  await Promise.all(["products","catalogs","daily_orders","restocks","undo_log","report","sales_velocity",
    "production_plans","sku_usage","lot_reconciliation","inventory_events","packed_orders"].map(key => qc.invalidateQueries({queryKey:[key]})));
}

type StockLine = { product_size_id:string; qty:number; order_no?:string; online_size?:string };
type StockBatch = { catalog:Catalog; items:StockLine[] };

export async function restockProduct(request:string, productId:string, date:string, reason:RestockReason,
  items:{product_size_id:string; size_label:string; qty:number}[], lot:string, note:string,
  ref:string,external:boolean,repeat:boolean) {
  return stockCommand("receipt",{product:productId,date,reason,items,lot:reason==="new_production"?lot.trim():null,
    note:note.trim()||null,ref,external,repeat},request);
}

export async function stockCommand(action:"plan"|"receipt"|"verify"|"count"|"damage"|"loss",data:Json,request:string=crypto.randomUUID()){
  const {error}=await supabase.rpc("stock_command",{p_request:request,p_action:action,p_data:data});
  if(error)throw new Error(error.message);
}

export async function postStock(request:string, kind:"daily"|"restock"|"label"|"manifest", date:string, note:string,
  batches:StockBatch[], reason?:RestockReason, lot?:string) {
  if (!batches.length || !date) throw new Error("Select an entry date and quantities");
  const groups = batches.map(({catalog,items})=>({
    catalog_id:catalog.id, product_id:catalog.product_id, sku:catalog.sku, items,
  }));
  if (batches[0].catalog.product!.product_sizes.some(splitEnabled)) {
    const {error} = await supabase.rpc("inventory_post", { p_request:request,p_kind:kind,p_date:date,p_note:note || null,
      p_groups:groups,p_reason:reason || null,p_lot:lot || null });
    if (error) throw error;
    return;
  }
  // Compatibility until the shared database is upgraded. Never retry a failed v2 write on a legacy RPC.
  let done = 0;
  for (const {catalog,items} of batches) {
    const totals = new Map<string,number>();
    items.forEach(i=>totals.set(i.product_size_id,(totals.get(i.product_size_id) ?? 0)+i.qty));
    const args = { p_catalog_id:catalog.id, p_note:note || null,
      p_items:Array.from(totals,([product_size_id,qty])=>({product_size_id,qty})) };
    const {error} = kind === "restock"
      ? await supabase.rpc("apply_restock",{...args,p_restock_date:date,p_reason:reason,p_lot_no:lot || null})
      : await supabase.rpc("apply_daily_order",{...args,p_order_date:date});
    if (error) throw new Error((done ? done+" SKUs were saved. Check Orders before retrying. " : "") + error.message);
    done++;
  }
}

export async function undoStock(kind:"daily"|"restock", id:string) {
  const {error} = await supabase.rpc("inventory_revert", {p_kind:kind,p_id:id});
  if (!error) return true;
  if (error.code !== "PGRST202") throw error;
  const legacy = kind==="daily" ? await supabase.rpc("revert_daily_order",{p_order_id:id})
    : await supabase.rpc("revert_restock",{p_restock_id:id});
  if (legacy.error) throw legacy.error;
  return false;
}
