import { completeCost, type Advice } from "@/lib/stockReview";
import type { Product, ProductSize } from "@/lib/queries";
import { notUploaded, splitEnabled, unitCost } from "@/lib/inventory";

export type StockFilter = "all" | "pending" | "uploaded" | "low" | "out" | "review";

export function activityBySize(items: { product_size_id: string; qty: number }[]) {
  const counts = new Map<string, number>();
  for (const item of items)
    counts.set(item.product_size_id, (counts.get(item.product_size_id) ?? 0) + item.qty);
  return counts;
}

export function stockRow(size: ProductSize, restocks: Map<string,number>, orders: Map<string,number>,advice?:Advice) {
  const {stock_qty: total, uploaded_qty: uploaded = 0, opening_qty: review = 0} = size;
  const pending = splitEnabled(size) ? notUploaded(size) : 0;
  const cost = unitCost(size);
  return {
    size, total, pending, uploaded, review, advice,
    low:total>0 && (advice?.forecast!=null ? advice.low : total<=2),
    incomplete:completeCost(size)?0:total, held:size.held_qty??0, value: total * cost,
    pendingValue: pending * cost, uploadedValue: uploaded * cost,
    restocked: restocks.get(size.id) ?? 0, packed: orders.get(size.id) ?? 0,
  };
}

export type StockRow = ReturnType<typeof stockRow>;

export function sumStock(rows: StockRow[]) {
  const sum = {incomplete:0,held:0,total:0, pending:0, uploaded:0, review:0, value:0, pendingValue:0, uploadedValue:0, restocked:0, packed:0};
  for (const row of rows) {
    for (const key of Object.keys(sum) as (keyof typeof sum)[]) sum[key] += row[key];
  }
  return sum;
}

function matches(row: StockRow, filter: StockFilter) {
  switch (filter) {
    case "low": return row.low;
    case "out": return row.total === 0;
    case "all": return true;
    default: return row[filter] > 0;
  }
}

// Count physical sizes once even when several catalog SKUs share them.
export function inventoryView(products: Product[], search: string, filter: StockFilter,
  restocks: Map<string,number>, orders: Map<string,number>,advice:Advice[]=[]) {
  const needle = search.trim().toLowerCase();
  const split = products.some(p => p.product_sizes.length) && products.every(p => p.product_sizes.every(splitEnabled));
  const groups = products.filter(p => [p.name, p.sku, ...(p.catalogs ?? []).map(c => c.sku)]
    .some(s => s?.toLowerCase().includes(needle)))
    .map(product => {
      const rows = product.product_sizes.map(s => stockRow(s, restocks, orders,advice.find(a=>a.sizeId===s.id)));
      const skus = (product.catalogs ?? []).map(c => c.sku || c.name);
      const displaySku = skus.find(s => s?.toLowerCase().includes(needle)) ?? skus[0] ?? product.sku;
      return { product, rows, displaySku, totals: sumStock(rows) };
    });
  const rows = groups.flatMap(g => g.rows);
  const visible = groups.map(g => {
    const matched = g.rows.filter(row => matches(row, filter));
    return { ...g, rows:matched, totals:sumStock(matched) };
  }).filter(g => filter === "all" || g.rows.length)
    .sort((a,b) => Number(b.totals.total > 0) - Number(a.totals.total > 0));
  const shown = visible.flatMap(g => g.rows);
  return {
    split, visible, totals:sumStock(shown), sizeCount:shown.length,
    low:rows.filter(r => matches(r,"low")).length, out:rows.filter(r => matches(r,"out")).length,
    review:rows.filter(r => matches(r,"review")).length,
  };
}
export type StockGroup = ReturnType<typeof inventoryView>["visible"][number];
