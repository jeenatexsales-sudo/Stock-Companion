// Aggregates parsed shipping-label rows into a SKU-wise (or merged-group-wise) packing list.
import type { ParsedRow } from "./parseOrdersPdf";
import type { MergeGroup } from "@/components/SkuMergeGroups";
import { normalizeSize, resolveSizeOrder } from "./sizeOrder";
import { findCatalogForSku, type Catalog } from "./queries";

const NO_SIZE = "(no size)";

// Translates the size text printed on a shipping label (e.g. "6-7 Years") into the catalog's
// mapped physical stock size (e.g. "S") when a mapping exists, so the packing list tells someone
// which actual garment size to pull instead of an online-only size that isn't on the shelf.
function resolveSize(row: ParsedRow, catalogs: Catalog[]): string {
  if (!row.size) return NO_SIZE;
  const want = normalizeSize(row.size);
  const catalog = findCatalogForSku(catalogs, row.sku);
  if (catalog?.product) {
    const mapped = (catalog.size_map ?? []).find((m) => normalizeSize(m.catalog_size_label) === want);
    if (mapped) {
      const size = catalog.product.product_sizes.find((s) => s.id === mapped.product_size_id);
      if (size) return normalizeSize(size.size_label);
    }
    const direct = catalog.product.product_sizes.find((s) => normalizeSize(s.size_label) === want);
    if (direct) return normalizeSize(direct.size_label);
  }
  return want;
}

export interface PackingListRow {
  name: string;
  skus: string[];
  bySize: Record<string, number>;
  total: number;
  shipments: number;
}

export interface PackingListSummary {
  rows: PackingListRow[];
  sizeOrder: string[];
  sizeTotals: Record<string, number>;
  courierTotals: Record<string, number>;
  totalQty: number;
  totalShipments: number;
  totalOrders: number;
  unresolvedLabels: number;
}

export function buildPackingList(rows: ParsedRow[], groups: MergeGroup[] = [], catalogs: Catalog[] = []): PackingListSummary {
  const skuToGroup = new Map<string, string>();
  for (const g of groups) for (const s of g.skus) skuToGroup.set(s, g.name);

  const map = new Map<string, PackingListRow>();
  const orderSet = new Set<string>();
  const courierTotals: Record<string, number> = {};
  let unresolvedLabels = 0;

  for (const r of rows) {
    const courier = r.courier?.trim() || "Unknown";
    courierTotals[courier] = (courierTotals[courier] ?? 0) + 1;
    if (!r.sku) { unresolvedLabels++; continue; }
    const name = skuToGroup.get(r.sku) ?? r.sku;
    const size = resolveSize(r, catalogs);
    const row = map.get(name) ?? { name, skus: [], bySize: {}, total: 0, shipments: 0 };
    if (!row.skus.includes(r.sku)) row.skus.push(r.sku);
    row.bySize[size] = (row.bySize[size] ?? 0) + r.qty;
    row.total += r.qty;
    row.shipments += 1;
    map.set(name, row);
    if (r.orderNo) orderSet.add(r.orderNo);
  }

  const list = Array.from(map.values()).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const allSizes = Array.from(new Set(list.flatMap((r) => Object.keys(r.bySize)))).filter((s) => s !== NO_SIZE);
  const sizeOrder = resolveSizeOrder(allSizes);
  if (list.some((r) => r.bySize[NO_SIZE])) sizeOrder.push(NO_SIZE);

  const sizeTotals: Record<string, number> = {};
  for (const r of list) for (const [sz, qty] of Object.entries(r.bySize)) sizeTotals[sz] = (sizeTotals[sz] ?? 0) + qty;

  const totalQty = list.reduce((s, r) => s + r.total, 0);
  const totalShipments = list.reduce((s, r) => s + r.shipments, 0);

  return {
    rows: list,
    sizeOrder,
    sizeTotals,
    courierTotals,
    totalQty,
    totalShipments,
    totalOrders: orderSet.size || totalShipments,
    unresolvedLabels,
  };
}

function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function packingListToCsv(summary: PackingListSummary): string {
  const header = ["SKU / Group", "Component SKUs", ...summary.sizeOrder, "Total Qty", "Shipments"];
  const lines = [header.map(csvCell).join(",")];
  for (const r of summary.rows) {
    const cells = [r.name, r.skus.join(" + "), ...summary.sizeOrder.map((sz) => r.bySize[sz] ?? 0), r.total, r.shipments];
    lines.push(cells.map(csvCell).join(","));
  }
  const totalRow = ["TOTAL", "", ...summary.sizeOrder.map((sz) => summary.sizeTotals[sz] ?? 0), summary.totalQty, summary.totalShipments];
  lines.push(totalRow.map(csvCell).join(","));

  lines.push("");
  lines.push("Shipping partner,Shipments");
  for (const [courier, count] of Object.entries(summary.courierTotals).sort(([, a], [, b]) => b - a)) {
    lines.push([courier, count].map(csvCell).join(","));
  }

  return lines.join("\n");
}
