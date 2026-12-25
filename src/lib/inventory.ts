import type { Catalog, ProductSize } from "./queries";
import { normalizeSize } from "./sizeOrder";

// Legacy installations expose only physical stock. Never treat a real zero as a missing column.
export const splitEnabled = (s: ProductSize) => typeof s.uploaded_qty === "number";
export const availableToPack = (s: ProductSize) => s.uploaded_qty ?? s.stock_qty;
export const notUploaded = (s: ProductSize) => s.stock_qty - availableToPack(s);
export type TransferAction = "opening" | "upload" | "unlist";
export function transferLimit(s: ProductSize, action: TransferAction) {
  if (!splitEnabled(s)) return 0;
  if (action === "opening") return s.opening_qty ?? 0;
  if (s.opening_qty) return 0;
  return action === "upload" ? Math.max(0,notUploaded(s)-(s.held_qty??0)) : availableToPack(s);
}

export function transferItems(sizes: ProductSize[], action: TransferAction, amounts: Record<string,string>) {
  return sizes.filter(s => transferLimit(s, action) > 0).map(s => {
    const input = amounts[s.id]?.trim() ?? "";
    if (action === "opening" && !input) throw new Error("Enter the existing Meesho quantity for " + s.size_label + ", even if zero.");
    const qty = Number(input);
    if (!Number.isSafeInteger(qty) || qty < 0 || qty > transferLimit(s, action))
      throw new Error("Check the quantity for " + s.size_label);
    return { product_size_id:s.id, total:s.stock_qty, uploaded:s.uploaded_qty!, opening:s.opening_qty ?? 0, qty };
  }).filter(item => action === "opening" || item.qty > 0);
}

export function findCatalogForSku(catalogs: Catalog[], sku: string) {
  const q = sku.trim().toLowerCase();
  if (!q) return;
  const matches = catalogs.filter(c => c.sku?.trim().toLowerCase() === q);
  return matches.length === 1 ? matches[0] : undefined;
}

export function sizeKey(text: string) {
  return normalizeSize(text).replace(/(\d) *[-–—] *(\d)/g, "$1-$2");
}
export function resolveStockSize(catalog: Catalog, label: string): ProductSize | undefined {
  const key = sizeKey(label);
  if (!key || !catalog.product || catalog.product.id !== catalog.product_id) return;
  const sizes = catalog.product.product_sizes;
  const links = catalog.size_map.filter(m => sizeKey(m.catalog_size_label) === key);
  if (links.length > 1) return;
  if (links.length === 1) return sizes.find(s => s.id === links[0].product_size_id && s.product_id === catalog.product_id);
  const direct = sizes.filter(s => sizeKey(s.size_label) === key && s.product_id === catalog.product_id);
  return direct.length === 1 ? direct[0] : undefined;
}

export type MappingRow = {id?: string; label: string; productSizeId: string};
export function validateMappings(rows: MappingRow[], sizes: ProductSize[]) {
  const keys = new Set<string>();
  for (const row of rows) {
    const key = sizeKey(row.label);
    if (!key && !row.productSizeId && !row.id) continue;
    if (!key || !row.productSizeId) return "Complete the size pair or remove its row.";
    if (!sizes.some(s => s.id === row.productSizeId)) return "Select a valid stock size for " + row.label;
    if (keys.has(key)) return "Duplicate online size: " + row.label;
    keys.add(key);
  }
  return "";
}

export function snapshotCatalog(c: Catalog) {
  return { sku:c.sku, name:c.name, description:c.description, product_id:c.product_id,
    links: [...c.size_map].sort((a,b) => a.id.localeCompare(b.id)).map(m => ({
      id:m.id, catalog_size_label:m.catalog_size_label, product_size_id:m.product_size_id,
    })) };
}

export function quantitiesBySize(lines: { sizeId?: string; sizeLabel?: string; stock?: number; include: boolean; raw: {qty:number} }[]) {
  const totals = new Map<string,number>();
  for (const l of lines) if (l.include && l.sizeId)
    totals.set(l.sizeId,(totals.get(l.sizeId) ?? 0)+l.raw.qty);
  return totals;
}


export function unitCost(s: { cost: number; packing_cost: number }): number {
  return Number(s.cost ?? 0) + Number(s.packing_cost ?? 0);
}
