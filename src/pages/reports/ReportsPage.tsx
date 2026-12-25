import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { BarChart3, Calendar, Search, ArrowUpDown, Tags, Package, ShoppingBag, ArrowDownToLine, Boxes, CheckCircle2, AlertTriangle } from "lucide-react";
import { salesReportQuery, restockReportQuery, lotReconciliationQuery, RESTOCK_REASONS, type ReportEntryRow } from "@/lib/queries";
import { StatCard } from "@/components/StatCard";
import { formatMoney } from "@/lib/utils";

import { indiaDate as today } from "@/lib/utils";
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return today(d); };

export default function ReportsPage() {
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(today());

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border bg-gradient-to-br from-primary/10 to-card p-3 shadow-surface">
        <div className="flex items-center gap-2"><BarChart3 className="h-4 w-4 text-primary" /><span className="text-sm font-semibold">Date range</span></div>
        <div className="mt-2 grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
          <div><Label htmlFor="report-from" className="text-[10px] uppercase tracking-wider text-muted-foreground">From</Label><Input id="report-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><Label htmlFor="report-to" className="text-[10px] uppercase tracking-wider text-muted-foreground">To</Label><Input id="report-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <PresetButton onClick={() => { setFrom(today()); setTo(today()); }}>Today</PresetButton>
          <PresetButton onClick={() => { setFrom(daysAgo(6)); setTo(today()); }}>7d</PresetButton>
          <PresetButton onClick={() => { setFrom(daysAgo(29)); setTo(today()); }}>30d</PresetButton>
          <PresetButton onClick={() => { setFrom(daysAgo(89)); setTo(today()); }}>90d</PresetButton>
          <PresetButton onClick={() => { const d = new Date(); d.setMonth(d.getMonth() - 1, 1); const end = new Date(); end.setDate(0); setFrom(today(d)); setTo(today(end)); }}>Last month</PresetButton>
        </div>
      </div>

      <Tabs defaultValue="sales" className="w-full">
        <TabsList className="grid w-full grid-cols-3">
          <TabsTrigger value="sales"><ShoppingBag className="mr-1.5 h-3.5 w-3.5" />Sales</TabsTrigger>
          <TabsTrigger value="restocks"><ArrowDownToLine className="mr-1.5 h-3.5 w-3.5" />Restocks</TabsTrigger>
          <TabsTrigger value="lots"><Boxes className="mr-1.5 h-3.5 w-3.5" />Lots</TabsTrigger>
        </TabsList>
        <TabsContent value="sales" className="mt-3"><ReportPanel kind="sales" from={from} to={to} /></TabsContent>
        <TabsContent value="restocks" className="mt-3"><ReportPanel kind="restocks" from={from} to={to} /></TabsContent>
        <TabsContent value="lots" className="mt-3"><LotsPanel /></TabsContent>
      </Tabs>
    </div>
  );
}

export function LotsPanel() {
  const { data: rows = [], isLoading,isError } = useQuery(lotReconciliationQuery());

  return (
    <div className="space-y-2">
      <p className="text-[11px] text-muted-foreground">
        All dates · Each product, lot and size is matched separately. Actual production is recorded on completion.
        {rows.some(r=>r.missingLot) && <> Entries without a lot number are shown separately and excluded from matching.</>}
      </p>
      {isLoading && <p className="py-8 text-center text-sm text-muted-foreground">Loading lots…</p>}
      {isError && <p role="alert">Unable to reconcile lots. Review plans and receipts.</p>}
      {!isError && !isLoading && rows.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center">
          <Boxes className="mx-auto h-8 w-8 text-muted-foreground/50" />
          <p className="mt-2 text-sm font-medium">No lots tracked yet</p>
          <p className="text-xs text-muted-foreground">Add a lot no. on a production plan, then use the same lot no. when restocking after production.</p>
        </div>
      )}
      {rows.map((r) => {
        const diff = r.restockedQty - (r.producedQty??0);
        const matched = !r.missingLot && diff === 0 && r.producedQty != null && !r.pendingQty;
        return (
          <div key={r.key} className="rounded-2xl border border-border bg-card p-3 shadow-surface">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate font-mono text-xs font-semibold">{r.lotNo || "No lot number"}</div>
                <div className="truncate text-sm font-medium">{r.productName} · {r.sizeLabel}</div>
                <div className="text-xs">Planned {r.planStatus?r.plannedQty:"—"} · {r.planStatus?.replace("_"," ")??"No plan"}</div>
                {r.planTargetDate && <div className="text-[10px] text-muted-foreground">Target: {r.planTargetDate}</div>}
              </div>
              <span className={`flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${matched ? "border-success/30 bg-success/10 text-success" : "border-warning/40 bg-warning/15 text-foreground"}`}>
                {matched ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
                {matched ? "Matched" : r.missingLot ? "Unlinked" : r.pendingQty ? r.pendingQty+" to verify" : r.producedQty==null ? "Unconfirmed" : diff > 0 ? `+${diff} over` : `${-diff} short`}
              </span>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2 text-center">
              <div className="rounded-xl bg-accent/40 p-2">
                <div className="text-lg font-bold tabular-nums leading-none">{r.producedQty??"—"}</div>
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">actual production</div>
              </div>
              <div className="rounded-xl bg-accent/40 p-2">
                <div className="text-lg font-bold tabular-nums leading-none">{r.missingLot && r.planStatus?"—":r.restockedQty}</div>
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">actually restocked</div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function PresetButton({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return <Button variant="outline" size="sm" className="touch-target h-7 text-[11px]" onClick={onClick}><Calendar className="mr-1 h-3 w-3" />{children}</Button>;
}

type SortKey = "qty_desc" | "qty_asc" | "recent" | "sku";

function ReportPanel({ kind, from, to }: { kind: "sales" | "restocks"; from: string; to: string }) {
  const q = kind === "sales" ? salesReportQuery({ from, to }) : restockReportQuery({ from, to });
  const { data: rows = [], isLoading } = useQuery(q);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortKey>("qty_desc");

  const groups = useMemo(() => {
    const map = new Map<string, { key: string; sku: string; productName: string; productId: string | null; catalogId: string | null; total: number; cost: number; bySize: Record<string, number>; lastDate: string; entries: ReportEntryRow[] }>();
    for (const r of rows) {
      const key = r.catalog?.id ?? r.product?.id ?? "unknown";
      const sku = r.catalog?.sku ?? r.product?.sku ?? "—";
      const g = map.get(key) ?? { key, sku, productName: r.product?.name ?? "Unknown", productId: r.product?.id ?? null, catalogId: r.catalog?.id ?? null, total: 0, cost: 0, bySize: {}, lastDate: r.date, entries: [] };
      for (const it of r.items) { g.total += it.qty; g.cost += it.qty * it.unitCost; g.bySize[it.size_label] = (g.bySize[it.size_label] ?? 0) + it.qty; }
      if (r.date > g.lastDate) g.lastDate = r.date;
      g.entries.push(r);
      map.set(key, g);
    }
    let arr = Array.from(map.values());
    const needle = search.trim().toLowerCase();
    if (needle) arr = arr.filter((g) => g.sku.toLowerCase().includes(needle) || g.productName.toLowerCase().includes(needle));
    if (sort === "qty_desc") arr.sort((a, b) => b.total - a.total);
    else if (sort === "qty_asc") arr.sort((a, b) => a.total - b.total);
    else if (sort === "recent") arr.sort((a, b) => b.lastDate.localeCompare(a.lastDate));
    else arr.sort((a, b) => a.sku.localeCompare(b.sku));
    return arr;
  }, [rows, search, sort]);

  const grandTotal = groups.reduce((s, g) => s + g.total, 0);
  const shownItems=groups.flatMap(g=>g.entries.flatMap(e=>e.items));
  const incomplete=shownItems.reduce((n,i)=>n+(i.incomplete?i.qty:0),0);
  const estimated=shownItems.reduce((n,i)=>n+(i.estimated?i.qty:0),0);
  const grandCost = groups.reduce((s, g) => s + g.cost, 0);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <StatCard label={kind === "sales" ? "Units sold" : "Units added"} value={grandTotal} tone={kind === "sales" ? "from-destructive/15 to-destructive/5" : "from-success/20 to-success/5"} />
        <StatCard label={kind === "sales" ? "Cost of goods sold" : "Cost restocked"} value={formatMoney(grandCost)} tone="from-primary/20 to-primary/5" />
        <StatCard label="SKUs" value={groups.length} tone="from-primary/15 to-primary/5" />
        <StatCard label="Entries" value={groups.reduce((n,g)=>n+g.entries.length,0)} tone="from-accent to-accent/40" />
      </div>

      {(incomplete>0 || estimated>0) && <p className="text-xs text-indigo-900">
        {incomplete>0 && <>Partial cost for {incomplete} units. </>}{estimated>0 && <>Historical cost estimates for {estimated} units may be incomplete.</>}
      </p>}
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input placeholder="Search SKU or product…" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
        </div>
        <div className="relative sm:w-44">
          <ArrowUpDown className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className="pl-9">
            <option value="qty_desc">Top quantity</option>
            <option value="qty_asc">Low quantity</option>
            <option value="recent">Most recent</option>
            <option value="sku">SKU A→Z</option>
          </Select>
        </div>
      </div>

      {isLoading && <p className="py-8 text-center text-sm text-muted-foreground">Loading report…</p>}
      {!isLoading && groups.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center">
          <BarChart3 className="mx-auto h-8 w-8 text-muted-foreground/50" />
          <p className="mt-2 text-sm font-medium">No data in this range</p>
          <p className="text-xs text-muted-foreground">Pick a wider date range or clear filters.</p>
        </div>
      )}

      <div className="space-y-2">
        {groups.map((g) => (
          <div key={g.key} className="rounded-2xl border border-border bg-card p-3 shadow-surface">
            <div className="flex items-start gap-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                {g.catalogId ? <Tags className="h-4 w-4" /> : <Package className="h-4 w-4" />}
              </div>
              <div className="min-w-0 flex-1">
                <span className="truncate font-mono text-xs font-semibold">{g.sku}</span>
                <div className="truncate text-sm font-medium">{g.productName}</div>
                <div className="text-[10px] text-muted-foreground">Last: {g.lastDate}</div>
              </div>
              <div className="text-right">
                <div className="text-2xl font-bold tabular-nums leading-none">{g.total}</div>
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{kind === "sales" ? "sold" : "added"}</div>
                {g.cost > 0 && <div className="mt-0.5 text-[10px] font-medium text-primary">{formatMoney(g.cost)}</div>}
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {Object.entries(g.bySize).sort(([, a], [, b]) => b - a).map(([size, qty]) => (
                <span key={size} className="inline-flex items-baseline gap-1 rounded-md bg-accent/60 px-2 py-1 text-xs">
                  <span className="text-[10px] uppercase opacity-70">{size}</span><span className="font-bold tabular-nums">{qty}</span>
                </span>
              ))}
            </div>
            {kind === "restocks" && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {Object.entries(
                  g.entries.reduce((acc: Record<string, number>, r) => {
                    const label = RESTOCK_REASONS.find((x) => x.value === r.reason)?.label ?? "No reason set";
                    const qty = r.items.reduce((s, it) => s + it.qty, 0);
                    acc[label] = (acc[label] ?? 0) + qty;
                    return acc;
                  }, {}),
                ).map(([label, qty]) => (
                  <span key={label} className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                    {label}: {qty}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
