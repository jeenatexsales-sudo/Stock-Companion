import { compareSizes } from "./sizeOrder";

export interface SkuInfo { sku: string; count: number; sizes: string[]; }
export interface MergeGroup { id: string; name: string; skus: string[]; }
export type LabelSort = "none" | "sku" | "courier";
type LabelRow = { sku: string; size: string; courier?: string };

export const groupStorageKey = (userId?: string) => `labelGroups:v1:${userId || "local"}`;
const key = (s: string) => s.trim().toLowerCase();

export function readGroups(raw: string | null): MergeGroup[] {
  if (!raw) return [];
  const data = JSON.parse(raw);
  if (!Array.isArray(data) || data.some(g => !g || typeof g.id !== "string" || typeof g.name !== "string" ||
    !Array.isArray(g.skus) || !g.skus.every((s: unknown) => typeof s === "string"))) {
    throw new Error("Saved groups could not be read");
  }
  // Keep the v1 storage key and discard obsolete sizeOrder fields from older saves.
  return data.map(({ id, name, skus }: MergeGroup) => ({ id, name, skus }));
}

export function applySavedGroups(saved: MergeGroup[], detected: SkuInfo[]): MergeGroup[] {
  const used = new Set<string>();
  return saved.flatMap(g => {
    const members = new Set(g.skus.map(key));
    const matches = detected.filter(s => members.has(key(s.sku)) && !used.has(key(s.sku)));
    matches.forEach(s => used.add(key(s.sku)));
    if (!matches.length) return [];
    return [{ id: g.id, name: g.name, skus: matches.map(s => s.sku) }];
  });
}

// Edits apply to visible groups only. SKUs absent from today's PDF keep their saved membership.
export function updateSavedGroups(saved: MergeGroup[], previous: MergeGroup[], next: MergeGroup[]): MergeGroup[] {
  const removed = new Set(previous.filter(g => !next.some(n => n.id === g.id)).map(g => g.id));
  const assigned = new Map(next.flatMap(g => g.skus.map(s => [key(s), g.id] as const)));
  const kept = saved.filter(g => !removed.has(g.id)).map(g => ({
    id: g.id, name: g.name, skus: g.skus.filter(s => !assigned.has(key(s)) || assigned.get(key(s)) === g.id),
  }));
  for (const g of next) {
    const index = kept.findIndex(s => s.id === g.id);
    const old = index < 0 ? undefined : kept[index];
    const skus = new Map((old?.skus ?? []).map(s => [key(s), s]));
    g.skus.forEach(s => skus.set(key(s), s));
    const updated = { id: g.id, name: g.name.trim() || old?.name || g.skus[0], skus: [...skus.values()] };
    if (index < 0) kept.push(updated); else kept[index] = updated;
  }
  return kept.filter(g => g.skus.length);
}

// null means grouping is off. With grouping on, unmatched SKUs get their own
// batch after the saved groups, in first-seen order. Each page is assigned once.
export function labelPrintBatches(rows: LabelRow[], groups: MergeGroup[] | null, sortBy: LabelSort) {
  const comparePages = (i: number, j: number) => {
    const a = rows[i], b = rows[j];
    if (sortBy === "sku") return a.sku.localeCompare(b.sku);
    if (sortBy === "courier") return (a.courier ?? "").localeCompare(b.courier ?? "");
    return i - j;
  };
  if (groups === null) {
    const pageOrder = rows.map((_, i) => i).sort((i, j) =>
      comparePages(i, j) || (sortBy === "sku" ? compareSizes(rows[i].size, rows[j].size) : 0));
    return [{ name: "", pageOrder }];
  }

  const batches = groups.map(g => ({ name: g.name, pageOrder: [] as number[] }));
  const bySku = new Map<string, typeof batches[number]>();
  groups.forEach((group, i) => {
    for (const sku of group.skus) bySku.set(key(sku), batches[i]);
  });
  rows.forEach((row, index) => {
    const sku = row.sku || "(unknown)";
    let batch = bySku.get(key(sku));
    if (!batch) {
      batch = { name: sku, pageOrder: [] };
      batches.push(batch);
      bySku.set(key(sku), batch);
    }
    batch.pageOrder.push(index);
  });
  for (const { pageOrder } of batches) {
    // Read the printed sizes on every run, even if a stale rule is still in memory.
    pageOrder.sort((i, j) => compareSizes(rows[i].size, rows[j].size) || comparePages(i, j));
  }
  return batches.filter(batch => batch.pageOrder.length);
}
