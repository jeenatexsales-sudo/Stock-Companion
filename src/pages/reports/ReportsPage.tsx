import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { BarChart3, Calendar, Search, ArrowUpDown, Tags, Package, ShoppingBag, ArrowDownToLine } from "lucide-react";
import { salesReportQuery, restockReportQuery, type ReportEntryRow } from "@/lib/queries";
import { StatCard } from "@/components/StatCard";
import { formatMoney } from "@/lib/utils";

const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };

export default function ReportsPage() {
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(today());

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border bg-gradient-to-br from-primary/10 to-card p-3 shadow-warm">
        <div className="flex items-center gap-2"><BarChart3 className="h-4 w-4 text-primary" /><span className="text-sm font-semibold">Date range</span></div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <div><Label className="text-[10px] uppercase tracking-wider text-muted-foreground">From</Label><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><Label className="text-[10px] uppercase tracking-wider text-muted-foreground">To</Label><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <PresetButton onClick={() => { setFrom(today()); setTo(today()); }}>Today</PresetButton>
          <PresetButton onClick={() => { setFrom(daysAgo(6)); setTo(today()); }}>7d</PresetButton>
          <PresetButton onClick={() => { setFrom(daysAgo(29)); setTo(today()); }}>30d</PresetButton>
          <PresetButton onClick={() => { setFrom(daysAgo(89)); setTo(today()); }}>90d</PresetButton>
          <PresetButton onClick={() => { const d = new Date(); d.setMonth(d.getMonth() - 1, 1); const end = new Date(); end.setDate(0); setFrom(d.toISOString().slice(0, 10)); setTo(end.toISOString().slice(0, 10)); }}>Last month</PresetButton>
        </div>
      </div>

      <Tabs defaultValue="sales" className="w-full">
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="sales"><ShoppingBag className="mr-1.5 h-3.5 w-3.5" />Sales</TabsTrigger>
          <TabsTrigger value="restocks"><ArrowDownToLine className="mr-1.5 h-3.5 w-3.5" />Restocks</TabsTrigger>
        </TabsList>
        <TabsContent value="sales" className="mt-3"><ReportPanel kind="sales" from={from} to={to} /></TabsContent>
        <TabsContent value="restocks" className="mt-3"><ReportPanel kind="restocks" from={from} to={to} /></TabsContent>
      </Tabs>
    </div>
  );
}

function PresetButton({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return <Button variant="outline" size="sm" className="h-7 text-[11px]" onClick={onClick}><Calendar className="mr-1 h-3 w-3" />{children}</Button>;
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
  const grandCost = groups.reduce((s, g) => s + g.cost, 0);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <StatCard label={kind === "sales" ? "Units sold" : "Units added"} value={grandTotal} tone={kind === "sales" ? "from-destructive/15 to-destructive/5" : "from-success/20 to-success/5"} />
        <StatCard label={kind === "sales" ? "Cost of goods sold" : "Cost restocked"} value={formatMoney(grandCost)} tone="from-primary/20 to-primary/5" />
        <StatCard label="SKUs" value={groups.length} tone="from-primary/15 to-primary/5" />
        <StatCard label="Entries" value={rows.length} tone="from-accent to-accent/40" />
      </div>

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
          <div key={g.key} className="rounded-2xl border border-border bg-card p-3 shadow-warm">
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
          </div>
        ))}
      </div>
    </div>
  );
}
