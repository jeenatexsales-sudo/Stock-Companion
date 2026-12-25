import { sizeKey } from "./inventory";
import type { Catalog } from "./queries";

export const headers = ["SERIAL NO", "CATALOG NAME", "CATALOG ID", "PRODUCT NAME", "PRODUCT ID",
  "STYLE ID", "VARIATION ID", "VARIATION", "STOCK", "SYSTEM STOCK COUNT", "YOUR STOCK COUNT"];
export type SourceRow = { line: number; cells: string[] };
export type Variant = {
  line: number; catalogName: string; catalogId: string; productName: string; productId: string;
  style: string; variationId: string; variation: string; units: number;
};
export type InventoryFile = {
  source: string; exported: string; variants: Variant[]; total: number; scope: string;
};
export type Mapping = Pick<Catalog, "sku"|"product_id"> & {
  product?: { id: string; name: string; product_sizes: {id:string; product_id:string; size_label:string; uploaded_qty?:number}[] } | null;
  size_map: {catalog_size_label:string; product_size_id:string}[];
};
const skuKey = (s: string) => s.trim().toLowerCase();

export function exportTime(source: string) {
  // The file name records the export's local time. Never use download or modification time.
  const m = /^Inventory-Update-File_(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)_\d+(?: \(\d+\))?\.xlsx$/i.exec(source);
  if (!m) throw Error("Select the original Inventory-Update-File XLSX with its export date and time in the filename.");
  const stamp = m[1] + "T" + m.slice(2, 5).join(":");
  const check = new Date(stamp + "Z");
  if (!Number.isFinite(+check) || check.toISOString().slice(0, 19) !== stamp) throw Error("Invalid export date or time.");
  return stamp + "+05:30";
}

export function validateInventory(source: string, rows: SourceRow[]): InventoryFile {
  const exported = exportTime(source);
  const [names, descriptions, ...body] = rows;
  if (names?.line !== 1 || descriptions?.line !== 2 || names.cells.length !== headers.length ||
      headers.some((header, i) => names.cells[i]?.trim().toUpperCase() !== header) ||
      descriptions.cells[9]?.trim().toLowerCase() !== "current system stock count")
    throw Error("Expected the original Meesho Inventory Update headers and SYSTEM STOCK COUNT in column J.");
  if (!body.length) throw Error("This workbook contains no variants.");
  const problems: string[] = [];
  const seen = new Map<string, number>();
  const productStyles = new Map<string,string>();
  const variants: Variant[] = [];
  let total = 0;
  const scope = body[0].cells[8]?.trim();
  for (const [index, {line, cells}] of body.entries()) {
    const [serial, catalogName, catalogId, productName, productId, style, variationId, variation, stock, count] =
      headers.map((_, i) => cells[i]?.trim() ?? "");
    const errors: string[] = [];
    if (index + 3 !== line || !/^\d+$/.test(serial) || Number(serial) !== line - 2) errors.push("missing or out-of-order row");
    if (!catalogName || !productName || !style || !variation) errors.push("missing name, style or size");
    if (![catalogId, productId, variationId].every(id => /^[1-9]\d*$/.test(id))) errors.push("invalid ID");
    if (!["ALL", "IN_STOCK", "OUT_OF_STOCK"].includes(stock) || scope !== stock) errors.push("invalid or mixed export scope");
    const units = Number(count);
    if (!/^\d+$/.test(count) || !Number.isSafeInteger(units)) errors.push("invalid SYSTEM STOCK COUNT");
    else if ((stock === "IN_STOCK" && !units) || (stock === "OUT_OF_STOCK" && units)) errors.push("count conflicts with scope");

    // Variation IDs recur across products. Product + variation identifies the listing.
    const key = productId + "/" + variationId;
    if (seen.has(key)) errors.push("duplicate of row " + seen.get(key));
    seen.set(key, line);
    const identity = JSON.stringify([catalogId, catalogName, productName, style]);
    if (productStyles.has(productId) && productStyles.get(productId) !== identity) errors.push("inconsistent product details");
    productStyles.set(productId, identity);
    if (errors.length) {
      problems.push("Row " + line + ": " + errors.join(", "));
      continue;
    }
    total += units;
    variants.push({line, catalogName, catalogId, productName, productId, style, variationId, variation, units});
  }
  if (problems.length) throw Error(problems.length + " invalid row(s). " + problems.slice(0, 6).join(". ") +
    (problems.length > 6 ? " …" : "") + " No rows loaded from this file.");
  if (!Number.isSafeInteger(total)) throw Error("System count total exceeds the supported range.");
  return {source, exported, variants, scope, total};
}

type Link = {status: "Linked" | "No SKU link" | "No size link" | "Ambiguous" | "Broken link" | "Unavailable";
  product?: string; size?: string; stockSizeId?:string};
export type PreviewRow = Variant & Link;
export function reconcileInventory(file: InventoryFile, catalogs: readonly Mapping[] | undefined) {
  const byStyle = new Map<string,Mapping[]>();
  for (const c of catalogs ?? []) {
    const key = skuKey(c.sku ?? "");
    if (key) byStyle.set(key, [...(byStyle.get(key) ?? []), c]);
  }
  const styles = new Map<string,string>();
  const listings = new Map<string,number>();
  const listingKey = (v:Variant) => JSON.stringify([skuKey(v.style), sizeKey(v.variation)]);
  for (const v of file.variants) {
    const style = skuKey(v.style);
    // Even disjoint size runs are unsafe if a style ID points to two marketplace products.
    const previous = styles.get(style);
    styles.set(style, previous === undefined || previous === v.productId ? v.productId : "");
    const key = listingKey(v);
    listings.set(key, (listings.get(key) ?? 0) + 1);
  }
  function link(v: Variant): Link {
    if (!catalogs) return {status:"Unavailable"};
    const matches = byStyle.get(skuKey(v.style)) ?? [];
    if (!styles.get(skuKey(v.style)) || matches.length > 1 || listings.get(listingKey(v)) !== 1) return {status:"Ambiguous"};
    const c = matches[0];
    if (!c?.product_id) return {status:"No SKU link"};
    if (!c.product || c.product.id !== c.product_id) return {status:"Broken link"};
    const product = c.product.name;
    // Only explicit, unique catalog assignments count. Never infer from a similar label or title.
    const links = c.size_map.filter(m => sizeKey(m.catalog_size_label) === sizeKey(v.variation));
    if (!links.length) return {status:"No size link", product};
    if (links.length !== 1) return {status:"Ambiguous", product};
    const sizes = c.product.product_sizes.filter(s => s.id === links[0].product_size_id && s.product_id === c.product_id);
    if (sizes.length !== 1) return {status:"Broken link", product};
    return {status:"Linked", product, size:sizes[0].size_label,stockSizeId:sizes[0].id};
  }
  const rows = file.variants.map(v => ({...v, ...link(v)}));
  const linked = rows.filter(r => r.status === "Linked");
  const review = rows.filter(r => r.status !== "Linked");
  const sum = (items:PreviewRow[]) => items.reduce((n, r) => n + r.units, 0);
  if (sum(linked) + sum(review) !== file.total || linked.length + review.length !== file.variants.length)
    throw Error("Reconciliation failed. Preview withheld.");
  const bySize=new Map<string,{id:string;name:string;size:string;expected:number;seen:number;units:number;uploaded:number|null}>();
  for(const c of catalogs??[]){
    if(!c.product || c.product.id!==c.product_id)continue;
    for(const size of c.product.product_sizes){
      const r=bySize.get(size.id)??{id:size.id,name:c.product.name,size:size.size_label,expected:0,seen:0,units:0,uploaded:size.uploaded_qty??null};
      r.expected+=c.size_map.filter(m=>m.product_size_id===size.id).length;
      bySize.set(size.id,r);
    }
  }
  for(const v of linked){
    const r=bySize.get(v.stockSizeId!)!;
    r.seen++;r.units+=v.units;
  }
  const comparison=[...bySize.values()].map(r=>({...r,
    review:r.seen!==r.expected || r.seen!==1 || r.uploaded==null,
    difference:r.seen>0 && r.seen===r.expected && r.uploaded!=null?r.units-r.uploaded:null}));
  if(comparison.reduce((sum,r)=>sum+r.units,0)!==sum(linked)) throw Error("Unable to reconcile shared size totals.");
  return {rows,comparison, styles: styles.size, products:new Set(rows.map(v=>v.productId)).size,
    catalogs:new Set(rows.map(v=>v.catalogId)).size, positive:rows.filter(r=>r.units>0).length,
    linked:{count:linked.length, units:sum(linked)}, review:{count:review.length, units:sum(review)},
    absent:(catalogs ?? []).filter(c=>c.sku && !styles.has(skuKey(c.sku))).map(c=>c.sku!)};
}
