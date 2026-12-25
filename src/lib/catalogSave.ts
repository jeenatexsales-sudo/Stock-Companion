import {supabase} from "./supabase";
import {snapshotCatalog,splitEnabled} from "./inventory";
import type {Catalog,ProductSize} from "./queries";

type Fields = Pick<Catalog,"name"|"sku"|"description"|"product_id">;
type Link = {id?:string; catalog_size_label:string;product_size_id:string};

export async function saveCatalog(catalog: Catalog|null, payload: Fields, links: Link[], sizes: ProductSize[]) {
  if (sizes.some(splitEnabled)) {
    const {error}=await supabase.rpc("inventory_save_catalog",{
      p_id:catalog?.id??null,p_catalog:payload,p_expected:catalog?snapshotCatalog(catalog):null,p_links:links,
    });
    if (error) throw error;
    return;
  }
  // Older databases do not have the transactional editor. Only touch changed rows,
  // and match the exact original values so a stale edit cannot replace newer links.
  const {data:{user}}=await supabase.auth.getUser();
  if (!user) throw new Error("Sign in again");
  const {data:skus,error:skuError}=await supabase.from("catalogs").select("id,sku");
  if (skuError) throw skuError;
  if (skus.some(s=>s.id!==catalog?.id && s.sku?.trim().toLowerCase()===payload.sku?.trim().toLowerCase()))
    throw new Error("This catalog SKU already exists");
  let id=catalog?.id;
  if (!catalog) {
    const {data,error}=await supabase.from("catalogs").insert({...payload,user_id:user.id}).select("id").single();
    if (error) throw error;
    id=data.id;
  } else {
    const {data:current,error}=await supabase.from("catalogs")
      .select("name,sku,description,product_id,size_map:catalog_size_map(id,catalog_size_label,product_size_id)")
      .eq("id",catalog.id).single();
    if (error) throw error;
    if (JSON.stringify(snapshotCatalog(current as unknown as Catalog))!==JSON.stringify(snapshotCatalog(catalog)))
      throw new Error("This catalog changed. Reopen it before saving.");
    if (catalog.product_id!==payload.product_id && catalog.size_map.length)
      throw new Error("Keep this product linked until the shared database upgrade is active. Its current links are safe.");
    for (const old of catalog.size_map) {
      const next=links.find(m=>m.id===old.id);
      if (next && next.catalog_size_label===old.catalog_size_label && next.product_size_id===old.product_size_id) continue;
      const table = supabase.from("catalog_size_map");
      const change=next?table.update({catalog_size_label:next.catalog_size_label,product_size_id:next.product_size_id}):table.delete();
      const {error}=await change.eq("id",old.id).eq("catalog_id",catalog.id)
        .eq("catalog_size_label",old.catalog_size_label).eq("product_size_id",old.product_size_id).select("id").single();
      if (error) throw error;
    }
    const {error:updateError}=await supabase.from("catalogs").update(payload).eq("id",catalog.id).select("id").single();
    if (updateError) throw updateError;
  }
  const added=links.filter(m=>!m.id).map(m=>({catalog_id:id!,product_size_id:m.product_size_id,catalog_size_label:m.catalog_size_label,user_id:user.id}));
  if (added.length) {
    const {error}=await supabase.from("catalog_size_map").insert(added);
    if (error) throw error;
  }
}
