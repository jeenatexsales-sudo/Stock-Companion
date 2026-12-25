import type { Catalog, Product } from "./queries";

// This is a before-image of the quantity and mapping fields, not a full database dump.
// Explicit allowlist: never include media URLs, account information or unrelated records.
export function inventoryBackup(products: Product[], catalogs: Catalog[], capturedAt: string) {
  const productIds = new Set<string>();
  const sizes = new Map<string,string>();
  const catalogIds = new Set<string>();
  const linkIds = new Set<string>();
  const totals = {physical:0, uploaded:0, opening:0};
  function requireValue(ok: boolean) {
    if (!ok) throw Error("Stock or links changed, are incomplete, or could not be verified. Refresh before backing up.");
  }
  requireValue(products.length > 0);
  const items = products.map(p=>{
    requireValue(!!p.id && !productIds.has(p.id));
    productIds.add(p.id);
    const product_sizes = p.product_sizes.map(({id,product_id,size_label,stock_qty,uploaded_qty,opening_qty})=>{
      requireValue(!!id && !sizes.has(id) && product_id === p.id);
      requireValue([stock_qty,uploaded_qty,opening_qty].every(q=>Number.isSafeInteger(q) && q! >= 0)
        && uploaded_qty! + opening_qty! <= stock_qty);
      sizes.set(id,p.id);
      totals.physical += stock_qty;
      totals.uploaded += uploaded_qty!;
      totals.opening += opening_qty!;
      return {id,product_id,size_label,stock_qty,uploaded_qty,opening_qty};
    });
    return {id:p.id, name:p.name, sku:p.sku, product_sizes};
  });
  const links = catalogs.map(c=>{
    requireValue(!!c.id && !catalogIds.has(c.id) && (!c.product_id || productIds.has(c.product_id)));
    catalogIds.add(c.id);
    if (c.product_id) {
      const parent = items.find(p=>p.id===c.product_id)!;
      requireValue(!!parent && !!parent.product_sizes && c.product?.id === parent.id &&
        c.product.product_sizes.length === parent.product_sizes.length &&
        c.product.product_sizes.every(s=>parent.product_sizes.some(t=>t.id===s.id && s.size_label===t.size_label &&
          s.stock_qty===t.stock_qty && s.opening_qty===t.opening_qty && s.uploaded_qty===t.uploaded_qty)));
    }
    const size_map = c.size_map.map(({id,product_size_id,catalog_size_label})=>{
      requireValue(!!id && !linkIds.has(id) && sizes.get(product_size_id)===c.product_id);
      linkIds.add(id);
      return {id,catalog_id:c.id,product_size_id,catalog_size_label};
    });
    return {id:c.id,name:c.name,sku:c.sku,product_id:c.product_id,size_map};
  });
  for (const p of products) {
    const related = links.filter(c=>c.product_id===p.id);
    requireValue(related.length === p.catalogs?.length && related.every(c=>p.catalogs?.some(x=>x.id===c.id && x.sku===c.sku)));
  }
  return {format:"stock-companion/quantities-and-links/v1",capturedAt,
    counts:{products:items.length,sizes:sizes.size,catalogs:links.length,mappings:linkIds.size,...totals},
    products:items,catalogs:links};
}
