// Pure return-rate analysis over imported Meesho Orders + Returns data. No React/Supabase
// imports on purpose — this is the exact matching/aggregation logic from a working prototype
// (a standalone HTML tool the user had already validated numbers with), ported rather than
// redesigned, so it can be exercised directly against real export files before any UI exists.

export type ImportedOrderRow = {
  sub_order_no: string;
  qty: number | null;
  status: string;
  sku: string | null;
  size: string | null;
  product_name: string | null;
  order_date: string | null;
};

export type ImportedReturnRow = {
  suborder_number: string;
  sku: string | null;
  size: string | null;
  type_of_return: string | null;
  return_reason: string | null;
  detailed_return_reason: string | null;
  return_created_date: string | null;
};

export type SizeStat = { size: string; delivered: number; returns: number; rate: number };
export type SkuSizeStat = {
  sku: string; size: string; delivered: number; returns: number; rate: number;
  topReasons: [string, number][];
};

export type ReturnAnalysis = {
  validOrderCount: number;
  customerReturnCount: number;
  matchedCount: number;
  unmatchedCount: number;
  rtoCount: number;
  overallRate: number;
  bySize: SizeStat[];
  bySkuSize: SkuSizeStat[];
  reasons: Record<string, Record<string, number>>; // "sku||size" -> reason -> count
};

const norm = (s: string | null | undefined) => (s ?? "").toUpperCase().replace(/[^A-Z]/g, "");
const pct = (n: number, d: number) => (d ? +((n / d) * 100).toFixed(2) : 0);
const skuSizeKey = (sku: string, size: string) => sku + "||" + size;

export function analyseReturns(orders: ImportedOrderRow[], returns: ImportedReturnRow[]): ReturnAnalysis {
  // Valid orders: DELIVERED or DOOR_STEP_EXCHANGED only, keyed by sub-order no. The imports
  // table already dedupes by (user_id, sub_order_no) via upsert, so no further dedup needed here.
  const orderMap = new Map<string, { sku: string; size: string }>();
  for (const o of orders) {
    const n = norm(o.status);
    if (n !== "DELIVERED" && n !== "DOORSTEPEXCHANGED") continue;
    orderMap.set(o.sub_order_no, {
      sku: (o.sku ?? "").trim() || "(no SKU)",
      size: (o.size ?? "").trim() || "(no size)",
    });
  }

  // Delivered/exchanged counts per SKU+size, seeded from every valid order regardless of
  // whether it has any returns, so 0%-return combos still show up in the tables.
  const counts = new Map<string, { sku: string; size: string; delivered: number; returns: number }>();
  for (const o of orderMap.values()) {
    const key = skuSizeKey(o.sku, o.size);
    const c = counts.get(key) ?? { sku: o.sku, size: o.size, delivered: 0, returns: 0 };
    c.delivered++;
    counts.set(key, c);
  }

  let rtoCount = 0;
  let customerReturnCount = 0;
  const customerReturns: { sub: string; reason: string }[] = [];
  for (const r of returns) {
    const type = (r.type_of_return ?? "").trim().toLowerCase();
    if (type === "customer return") {
      customerReturnCount++;
      const reason = (r.detailed_return_reason ?? "").trim() || (r.return_reason ?? "").trim() || "Not specified";
      customerReturns.push({ sub: r.suborder_number, reason });
    } else if (type.includes("rto") || type.includes("courier")) {
      rtoCount++;
    }
  }

  const reasons: Record<string, Record<string, number>> = {};
  let matchedCount = 0;
  for (const { sub, reason } of customerReturns) {
    const o = orderMap.get(sub);
    if (!o) continue;
    matchedCount++;
    const key = skuSizeKey(o.sku, o.size);
    const c = counts.get(key);
    if (c) c.returns++;
    reasons[key] = reasons[key] ?? {};
    reasons[key][reason] = (reasons[key][reason] ?? 0) + 1;
  }

  return finishAnalysis(counts, reasons, orderMap.size, customerReturnCount, matchedCount, rtoCount);
}

export type ReturnSummary = {
  groups:[string,string,number,Record<string,number>][];
  customer:number;
  rto:number;
};

export function expandReturnSummary(summary: ReturnSummary):ReturnAnalysis {
  const counts = new Map<string, {sku:string; size:string; delivered:number; returns:number}>();
  const reasons:ReturnAnalysis["reasons"]={};
  let deliveredTotal=0, matched=0;
  for(const [sku,size,delivered,group] of summary.groups){
    const key=skuSizeKey(sku,size);
    const returns=Object.values(group).reduce((n,v)=>n+v,0);
    counts.set(key,{sku,size,delivered,returns});
    if (returns) reasons[key]=group;
    deliveredTotal+=delivered;
    matched+=returns;
  }
  return finishAnalysis(counts,reasons,deliveredTotal,summary.customer,matched,summary.rto);
}

function finishAnalysis(counts:Map<string,{sku:string;size:string;delivered:number;returns:number}>,
    reasons:ReturnAnalysis["reasons"],validOrderCount:number,customerReturnCount:number,matchedCount:number,rtoCount:number): ReturnAnalysis {
  const unmatchedCount=customerReturnCount-matchedCount;
  const bySkuSize: SkuSizeStat[] = Array.from(counts.values()).map((c) => ({
    sku: c.sku, size: c.size, delivered: c.delivered, returns: c.returns, rate: pct(c.returns, c.delivered),
    topReasons: Object.entries(reasons[skuSizeKey(c.sku, c.size)] ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 3),
  }));

  const sizeMap = new Map<string, { size: string; delivered: number; returns: number }>();
  for (const c of counts.values()) {
    const s = sizeMap.get(c.size) ?? { size: c.size, delivered: 0, returns: 0 };
    s.delivered += c.delivered; s.returns += c.returns;
    sizeMap.set(c.size, s);
  }
  const bySize: SizeStat[] = Array.from(sizeMap.values()).map((s) => ({ ...s, rate: pct(s.returns, s.delivered) }));

  return {
    validOrderCount,
    customerReturnCount, matchedCount, unmatchedCount, rtoCount,
    overallRate: pct(matchedCount, validOrderCount),
    bySize, bySkuSize, reasons,
  };
}

/** Reason tally filtered by an optional size and/or SKU, sorted most-frequent first. */
export function reasonsFor(
  analysis: ReturnAnalysis,
  filter: { size?: string | null; sku?: string | null },
): [string, number][] {
  const agg: Record<string, number> = {};
  for (const [key, counts] of Object.entries(analysis.reasons)) {
    const i = key.indexOf("||");
    const sku = key.slice(0, i);
    const size = key.slice(i + 2);
    if (filter.size && size !== filter.size) continue;
    if (filter.sku && sku !== filter.sku) continue;
    for (const [reason, n] of Object.entries(counts)) agg[reason] = (agg[reason] ?? 0) + n;
  }
  return Object.entries(agg).sort((a, b) => b[1] - a[1]);
}

/** >10% red / 5-10% yellow / <5% green, matching the prototype's banding. */
export function returnRateBand(rate: number, delivered: number): "high" | "medium" | "low" | "na" {
  if (!delivered) return "na";
  if (rate > 10) return "high";
  if (rate >= 5) return "medium";
  return "low";
}
