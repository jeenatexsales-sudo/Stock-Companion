import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { StatCard } from "@/components/StatCard";
import { Upload, FileText, RotateCcw, Loader2, ArrowUpDown, Info, SlidersHorizontal, X, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { importStatsQuery, returnSummaryQuery } from "@/lib/analyticsQueries";
import { useAuth } from "@/hooks/use-auth";
import { parseOrdersCsv, parseReturnsCsv, type TransitStatus } from "@/lib/parseMeeshoCsv";
import { upsertOrders, upsertReturns, importMessage, refreshImports } from "@/lib/importMeeshoCsv";
import {
  reasonsFor,
  type ReturnAnalysis, type SizeStat, type SkuSizeStat,
} from "@/lib/returnsAnalysis";
import { autoSortSizes, normalizeSize } from "@/lib/sizeOrder";

// autoSortSizes normalizes (uppercases) its output for ranking purposes — the imported data's
// "size" field is mixed-case ("1-2 Years"), so anything that filters or looks up rows by size
// must sort the ORIGINAL-cased strings by that rank rather than use the normalized ones as data.
function sortSizesPreservingCase(sizes: string[]): string[] {
  const unique = Array.from(new Set(sizes));
  const ranked = autoSortSizes(unique);
  return [...unique].sort((a, b) => ranked.indexOf(normalizeSize(a)) - ranked.indexOf(normalizeSize(b)));
}
import { SizeRateBarChart, ReasonsBarChart, CompositionDonut, ReturnRateHeatmap } from "./ReturnsCharts";

type UploadKind = "orders" | "completed_delivered" | "in_transit";

type Filters = { from: string; to: string; skus: Set<string>; sizes: Set<string>; minDelivered: number };
const EMPTY_FILTERS: Filters = { from: "", to: "", skus: new Set(), sizes: new Set(), minDelivered: 0 };

const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };

export default function ReturnsPage() {
  const qc = useQueryClient();
  const {user}=useAuth();
  const info=useQuery(importStatsQuery(user?.id));
  const stats=info.data;
  const [uploading, setUploading] = useState<UploadKind | null>(null);
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);

  const report=useQuery(returnSummaryQuery(user?.id,filters));
  const analysis=report.data;
  const ordersInputRef = useRef<HTMLInputElement>(null);
  const completedInputRef = useRef<HTMLInputElement>(null);
  const inTransitInputRef = useRef<HTMLInputElement>(null);

  const handleUpload = async (file: File, kind: UploadKind) => {
    setUploading(kind);
    let refresh=false;
    try {
      const { data: userRes } = await supabase.auth.getUser();
      const userId = userRes.user?.id;
      if (!userId) throw new Error("Not signed in");

      if (kind === "orders") {
        const rows = await parseOrdersCsv(file,true);
        if (rows.length === 0) { toast.error("No order rows found in that file"); return; }
        refresh=true;
        const result=await upsertOrders(rows,userId);
        refresh=!!(result.imported||result.updated);
        (result.blocked?toast.warning:toast.success)("Orders imported: "+importMessage(result));
      } else {
        const transitStatus: TransitStatus = kind;
        const rows = await parseReturnsCsv(file, transitStatus);
        if (rows.length === 0) { toast.error("No return rows found in that file"); return; }
        refresh=true;
        const result=await upsertReturns(rows,transitStatus,userId);
        refresh=!!(result.imported||result.updated);
        (result.blocked?toast.warning:toast.success)("Returns imported: "+importMessage(result));
      }
    } catch (err: any) {
      toast.error("Import failed: " + (err.message ?? "Unknown error"));
    } finally {
      if(refresh)await refreshImports(qc,kind==="orders");
      setUploading(null);
    }
  };

  const allSkus=useMemo(()=>[...(stats?.skus??[])].sort(),[stats]);
  const allSizes=useMemo(()=>sortSizesPreservingCase(stats?.sizes??[]),[stats]);
  const loading=info.isPending||report.isPending;
  const failed=info.isError||report.isError;
  const hasData=!!(stats?.orders||stats?.completedDelivered||stats?.inTransit);

  return (
    <div className="space-y-4">
      <UploadSection
        stats={stats}
        uploading={uploading}
        ordersInputRef={ordersInputRef}
        completedInputRef={completedInputRef}
        inTransitInputRef={inTransitInputRef}
        onUpload={handleUpload}
      />

      {loading && <p className="py-8 text-center text-sm text-muted-foreground">Loading imported data…</p>}

      {failed && <p role="alert" className="py-8 text-center text-sm text-destructive">Couldn’t load the full report. <button className="underline" onClick={()=>{void info.refetch();void report.refetch();}}>Retry</button></p>}

      {!failed && !loading && !hasData && (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center">
          <RotateCcw className="mx-auto h-8 w-8 text-muted-foreground/50" />
          <p className="mt-2 text-sm font-medium">No data imported yet</p>
          <p className="text-xs text-muted-foreground">Upload an Orders export and a Returns export above to see the return-rate breakdown.</p>
        </div>
      )}

      {hasData && (
        <>
          <FilterPanel filters={filters} setFilters={setFilters} allSkus={allSkus} allSizes={allSizes} />
          {!failed && analysis && <AnalysisSection analysis={analysis} minDelivered={filters.minDelivered} />}
        </>
      )}
    </div>
  );
}

function UploadSection({
  stats, uploading, ordersInputRef, completedInputRef, inTransitInputRef, onUpload,
}: {
  stats?: { orders: number; completedDelivered: number; inTransit: number };
  uploading: UploadKind | null;
  ordersInputRef: React.RefObject<HTMLInputElement>;
  completedInputRef: React.RefObject<HTMLInputElement>;
  inTransitInputRef: React.RefObject<HTMLInputElement>;
  onUpload: (file: File, kind: UploadKind) => void;
}) {
  const pick = (ref: React.RefObject<HTMLInputElement>) => ref.current?.click();
  const onChange = (e: React.ChangeEvent<HTMLInputElement>, kind: UploadKind) => {
    const f = e.target.files?.[0];
    if (e.target) e.target.value = "";
    if (f) onUpload(f, kind);
  };

  return (
    <div className="space-y-2 rounded-2xl border border-border bg-card p-3 shadow-surface">
      <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        <Upload className="h-3.5 w-3.5" /> Import Meesho data
      </h3>
      <p className="text-[11px] text-muted-foreground">
        Upload each export separately, whenever you have it — re-uploading a file updates existing rows instead of duplicating them.
      </p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <input ref={ordersInputRef} type="file" accept=".csv" className="hidden" onChange={(e) => onChange(e, "orders")} />
        <input ref={completedInputRef} type="file" accept=".csv" className="hidden" onChange={(e) => onChange(e, "completed_delivered")} />
        <input ref={inTransitInputRef} type="file" accept=".csv" className="hidden" onChange={(e) => onChange(e, "in_transit")} />

        <UploadTile
          icon={uploading === "orders" ? <Loader2 className="h-5 w-5 animate-spin" /> : <FileText className="h-5 w-5" />}
          title="Orders" subtitle="Month-wise export" tone="primary"
          disabled={uploading !== null} onClick={() => pick(ordersInputRef)}
        />
        <UploadTile
          icon={uploading === "completed_delivered" ? <Loader2 className="h-5 w-5 animate-spin" /> : <FileText className="h-5 w-5" />}
          title="Returns" subtitle="Completed / Delivered" tone="success"
          disabled={uploading !== null} onClick={() => pick(completedInputRef)}
        />
        <UploadTile
          icon={uploading === "in_transit" ? <Loader2 className="h-5 w-5 animate-spin" /> : <FileText className="h-5 w-5" />}
          title="Returns" subtitle="In transit" tone="warning"
          disabled={uploading !== null} onClick={() => pick(inTransitInputRef)}
        />
      </div>
      {stats && (stats.orders > 0 || stats.completedDelivered > 0 || stats.inTransit > 0) && (
        <p className="text-[10.5px] text-muted-foreground">
          Imported so far: <b className="text-foreground">{stats.orders.toLocaleString("en-IN")}</b> order rows ·{" "}
          <b className="text-foreground">{stats.completedDelivered.toLocaleString("en-IN")}</b> returns completed/delivered ·{" "}
          <b className="text-foreground">{stats.inTransit.toLocaleString("en-IN")}</b> returns in transit
        </p>
      )}
    </div>
  );
}

const UPLOAD_TONE = {
  primary: "border-primary/30 bg-primary/10 text-primary hover:bg-primary/15",
  success: "border-success/30 bg-success/10 text-success hover:bg-success/15",
  warning: "border-warning/30 bg-warning/10 text-warning hover:bg-warning/15",
} as const;

function UploadTile({
  icon, title, subtitle, tone, disabled, onClick,
}: {
  icon: React.ReactNode; title: string; subtitle: string; tone: keyof typeof UPLOAD_TONE; disabled: boolean; onClick: () => void;
}) {
  return (
    <button
      type="button" disabled={disabled} onClick={onClick}
      className={`flex min-h-[76px] flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2.5 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${UPLOAD_TONE[tone]}`}
    >
      {icon}
      <span className="text-xs font-semibold leading-tight">{title}</span>
      <span className="text-[10px] font-medium leading-tight opacity-80">{subtitle}</span>
    </button>
  );
}

function Chip({ children, active, onClick }: { children: React.ReactNode; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button" onClick={onClick}
      className={`touch-target rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-muted-foreground hover:border-primary/50 hover:text-foreground"}`}
    >
      {children}
    </button>
  );
}

function PresetChip({ children, onClick, active }: { children: React.ReactNode; onClick: () => void; active?: boolean }) {
  return (
    <button
      type="button" onClick={onClick}
      className={`touch-target rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-muted-foreground hover:border-primary hover:text-primary"}`}
    >
      {children}
    </button>
  );
}

function FilterPanel({
  filters, setFilters, allSkus, allSizes,
}: {
  filters: Filters;
  setFilters: React.Dispatch<React.SetStateAction<Filters>>;
  allSkus: string[];
  allSizes: string[];
}) {
  const [expanded, setExpanded] = useState(false);
  const activeCount = (filters.from || filters.to ? 1 : 0) + (filters.skus.size > 0 ? 1 : 0) + (filters.sizes.size > 0 ? 1 : 0) + (filters.minDelivered > 0 ? 1 : 0);

  const toggleSku = (sku: string) => setFilters((f) => {
    const next = new Set(f.skus);
    if (next.has(sku)) next.delete(sku); else next.add(sku);
    return { ...f, skus: next };
  });
  const toggleSize = (size: string) => setFilters((f) => {
    const next = new Set(f.sizes);
    if (next.has(size)) next.delete(size); else next.add(size);
    return { ...f, sizes: next };
  });

  return (
    <div className="rounded-2xl border border-border bg-card shadow-surface">
      <button type="button" onClick={() => setExpanded((v) => !v)} className="flex w-full items-center justify-between p-3">
        <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          <SlidersHorizontal className="h-3.5 w-3.5" /> Filters
          {activeCount > 0 && <span className="rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-bold leading-none text-primary-foreground">{activeCount}</span>}
        </span>
        <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${expanded ? "rotate-180" : ""}`} />
      </button>
      {expanded && (
        <div className="space-y-3 border-t border-border p-3">
          <div>
            <Label className="text-[10px] uppercase tracking-wider text-muted-foreground">Date range</Label>
            <div className="mt-1 grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
              <Input type="date" aria-label="From" value={filters.from} onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))} />
              <Input type="date" aria-label="To" value={filters.to} onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))} />
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <PresetChip active={!filters.from && !filters.to} onClick={() => setFilters((f) => ({ ...f, from: "", to: "" }))}>All time</PresetChip>
              <PresetChip onClick={() => setFilters((f) => ({ ...f, from: daysAgo(6), to: today() }))}>Last 7d</PresetChip>
              <PresetChip onClick={() => setFilters((f) => ({ ...f, from: daysAgo(29), to: today() }))}>Last 30d</PresetChip>
              <PresetChip onClick={() => setFilters((f) => ({ ...f, from: daysAgo(89), to: today() }))}>Last 90d</PresetChip>
            </div>
          </div>

          <div>
            <Label className="text-[10px] uppercase tracking-wider text-muted-foreground">
              SKU{filters.skus.size > 0 ? ` · ${filters.skus.size} selected` : ""}
            </Label>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {allSkus.map((sku) => <Chip key={sku} active={filters.skus.has(sku)} onClick={() => toggleSku(sku)}>{sku}</Chip>)}
            </div>
          </div>

          <div>
            <Label className="text-[10px] uppercase tracking-wider text-muted-foreground">
              Size{filters.sizes.size > 0 ? ` · ${filters.sizes.size} selected` : ""}
            </Label>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {allSizes.map((size) => <Chip key={size} active={filters.sizes.has(size)} onClick={() => toggleSize(size)}>{size}</Chip>)}
            </div>
          </div>

          <div className="flex items-end gap-3">
            <div className="flex-1">
              <Label className="text-[10px] uppercase tracking-wider text-muted-foreground">Min. delivered per row (hides low-sample noise)</Label>
              <Input
                type="number" min={0} value={filters.minDelivered || ""} placeholder="0"
                onChange={(e) => setFilters((f) => ({ ...f, minDelivered: Math.max(0, parseInt(e.target.value || "0", 10)) }))}
              />
            </div>
            <Button variant="outline" size="sm" disabled={activeCount === 0} onClick={() => setFilters(EMPTY_FILTERS)}>
              <X className="mr-1 h-3.5 w-3.5" /> Clear
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

type SortKey = "rate_desc" | "rate_asc" | "delivered_desc" | "label";

function sortSizeRows<T extends { size: string; delivered: number; rate: number }>(rows: T[], sort: SortKey): T[] {
  const arr = [...rows];
  if (sort === "rate_desc") arr.sort((a, b) => b.rate - a.rate);
  else if (sort === "rate_asc") arr.sort((a, b) => a.rate - b.rate);
  else if (sort === "delivered_desc") arr.sort((a, b) => b.delivered - a.delivered);
  else {
    const order = autoSortSizes(arr.map((r) => r.size));
    arr.sort((a, b) => order.indexOf(a.size.toUpperCase()) - order.indexOf(b.size.toUpperCase()));
  }
  return arr;
}

const REASONS_PAGE = 10;

function AnalysisSection({ analysis, minDelivered }: { analysis: ReturnAnalysis; minDelivered: number }) {
  const [sizeSort, setSizeSort] = useState<SortKey>("rate_desc");
  const [showSizeTable, setShowSizeTable] = useState(false);
  const [showSkuSizeTable, setShowSkuSizeTable] = useState(false);
  const [showAllReasons, setShowAllReasons] = useState(false);

  const visibleBySize: SizeStat[] = useMemo(() => analysis.bySize.filter((r) => r.delivered >= minDelivered), [analysis.bySize, minDelivered]);
  const visibleBySkuSize: SkuSizeStat[] = useMemo(() => analysis.bySkuSize.filter((r) => r.delivered >= minDelivered), [analysis.bySkuSize, minDelivered]);
  const sortedSizes = useMemo(() => sortSizeRows(visibleBySize, sizeSort), [visibleBySize, sizeSort]);
  const heatmapSizeOrder = useMemo(() => sortSizesPreservingCase(visibleBySkuSize.map((r) => r.size)), [visibleBySkuSize]);
  const allReasons = useMemo(() => reasonsFor(analysis, {}), [analysis]);
  const reasonsShown = showAllReasons ? allReasons : allReasons.slice(0, REASONS_PAGE);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <StatCard label="Valid orders" value={analysis.validOrderCount.toLocaleString("en-IN")} tone="from-primary/15 to-primary/5" />
        <StatCard label="Returns matched" value={analysis.matchedCount.toLocaleString("en-IN")} tone="from-destructive/15 to-destructive/5" />
        <StatCard label="Return rate" value={`${analysis.overallRate}%`} tone="from-warning/20 to-warning/5" />
      </div>

      <CompositionDonut matched={analysis.matchedCount} unmatched={analysis.unmatchedCount} rto={analysis.rtoCount} />

      {analysis.unmatchedCount > 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 p-3 text-[11px]">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
          <p>
            <b>{analysis.unmatchedCount}</b> customer return{analysis.unmatchedCount === 1 ? "" : "s"} couldn't be matched to a delivered order in the current filter —
            usually because that order's month hasn't been uploaded yet, or it's outside the selected date range.
          </p>
        </div>
      )}

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Return rate by size</h4>
          <div className="relative w-36">
            <ArrowUpDown className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Select value={sizeSort} onChange={(e) => setSizeSort(e.target.value as SortKey)} className="h-8 pl-8 text-xs">
              <option value="rate_desc">Highest rate</option>
              <option value="rate_asc">Lowest rate</option>
              <option value="delivered_desc">Most delivered</option>
              <option value="label">Size order</option>
            </Select>
          </div>
        </div>
        {sortedSizes.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">No sizes match the current filters.</p>
        ) : (
          <div className="rounded-2xl border border-border bg-card p-3 shadow-surface">
            {/* Recharts doesn't reliably redraw bars in place when only values change and the
                category set stays the same (e.g. switching date filters) — force a clean
                remount by keying on the actual data content, not just the sort order. */}
            <SizeRateBarChart key={sortedSizes.map((r) => `${r.size}:${r.rate}:${r.delivered}`).join("|")} rows={sortedSizes} />
          </div>
        )}
        <DetailToggle open={showSizeTable} onToggle={() => setShowSizeTable((v) => !v)} label="detailed size table">
          <div className="space-y-1.5">
            {sortedSizes.map((s) => (
              <div key={s.size} className="flex items-center justify-between rounded-xl border border-border bg-card p-2.5 text-xs">
                <span className="font-medium">{s.size}</span>
                <span className="text-muted-foreground">{s.delivered} delivered · {s.returns} returned · <b className="text-foreground">{s.rate}%</b></span>
              </div>
            ))}
          </div>
        </DetailToggle>
      </section>

      <section className="space-y-2">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">SKU × size return rate</h4>
        <p className="text-[11px] text-muted-foreground">Darker cells return more often. Tap or focus a cell for exact numbers and top reasons.</p>
        <ReturnRateHeatmap rows={visibleBySkuSize} sizes={heatmapSizeOrder} />
        <DetailToggle open={showSkuSizeTable} onToggle={() => setShowSkuSizeTable((v) => !v)} label={`all ${visibleBySkuSize.length} SKU × size rows`}>
          <div className="space-y-1.5">
            {[...visibleBySkuSize].sort((a, b) => b.rate - a.rate).map((r) => (
              <div key={r.sku + "||" + r.size} className="rounded-xl border border-border bg-card p-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-mono text-xs font-semibold">{r.sku}</div>
                    <div className="text-muted-foreground">{r.size}</div>
                  </div>
                  <div className="shrink-0 text-muted-foreground">{r.delivered} / {r.returns} · <b className="text-foreground">{r.rate}%</b></div>
                </div>
                {r.topReasons.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {r.topReasons.map(([reason, n]) => (
                      <span key={reason} className="rounded-full bg-accent px-2 py-0.5 text-[10px] font-medium text-accent-foreground">{reason} <b>{n}</b></span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </DetailToggle>
      </section>

      <section className="space-y-2">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Why they come back</h4>
        {allReasons.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">No returns in this selection.</p>
        ) : (
          <div className="rounded-2xl border border-border bg-card p-3 shadow-surface">
            <ReasonsBarChart rows={reasonsShown} />
            {allReasons.length > REASONS_PAGE && (
              <button type="button" onClick={() => setShowAllReasons((v) => !v)} className="touch-target mt-2 text-xs font-medium text-primary hover:underline">
                {showAllReasons ? "Show top 10 only" : `Show all ${allReasons.length} reasons`}
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function DetailToggle({ open, onToggle, label, children }: { open: boolean; onToggle: () => void; label: string; children: React.ReactNode }) {
  return (
    <div>
      <button type="button" onClick={onToggle} className="touch-target flex items-center gap-1 text-xs font-medium text-primary hover:underline">
        <ChevronDown className={`h-3 w-3 transition-transform ${open ? "rotate-180" : ""}`} />
        {open ? "Hide" : "Show"} {label}
      </button>
      {open && <div className="mt-2">{children}</div>}
    </div>
  );
}
