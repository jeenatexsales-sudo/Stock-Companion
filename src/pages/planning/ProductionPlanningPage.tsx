import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { StatCard } from "@/components/StatCard";
import {
  productsQuery, productionPlansQuery,
  type Product, type ProductionPlan, type ProductionPlanStatus,
} from "@/lib/queries";
import { indiaDate } from "@/lib/utils";
import { lotNumber, type Advice } from "@/lib/stockReview";
import { useStockAdvice } from "@/hooks/use-stock-advice";
import { stockCommand,refreshStock } from "@/lib/stockActions";
import { toast } from "sonner";
import { TrendingUp, Factory, Plus, Pencil, Trash2, Clock, PackageX } from "lucide-react";

const DEFAULT_LOOKBACK = 30;
const DEFAULT_SAFETY = 3;


type PlanPrefill = { productId: string; items: { sizeId: string; sizeLabel: string; qty: number }[] };

export default function ProductionPlanningPage() {
  const [tab, setTab] = useState("recommend");
  const [prefill, setPrefill] = useState<PlanPrefill | null>(null);

  return (
    <Tabs value={tab} onValueChange={setTab} className="w-full">
      <TabsList className="grid w-full grid-cols-2">
        <TabsTrigger value="recommend"><TrendingUp className="mr-1.5 h-3.5 w-3.5" />Recommendations</TabsTrigger>
        <TabsTrigger value="plans"><Factory className="mr-1.5 h-3.5 w-3.5" />Production plans</TabsTrigger>
      </TabsList>
      <TabsContent value="recommend" className="mt-4">
        <RecommendationsTab onCreatePlan={(productId, items) => { setPrefill({ productId, items }); setTab("plans"); }} />
      </TabsContent>
      <TabsContent value="plans" className="mt-4">
        <PlansTab prefill={prefill} onPrefillConsumed={() => setPrefill(null)} />
      </TabsContent>
    </Tabs>
  );
}

type SizeRec = Advice;

function RecommendationsTab({ onCreatePlan }: { onCreatePlan: (productId: string, items: PlanPrefill["items"]) => void }) {
  const [lookback, setLookback] = useState(DEFAULT_LOOKBACK);
  const [safety, setSafety] = useState(DEFAULT_SAFETY);
  const [today,setToday]=useState(indiaDate);
  useEffect(()=>{const t=setInterval(()=>setToday(indiaDate()),30000);return ()=>clearInterval(t);},[]);
  const {rows,report,pending,error}=useStockAdvice(today,safety);
  const attention=rows.filter(r=>r.recommendedQty+r.upload+r.verify>0)
    .sort((a,b)=>Number(b.urgency==="urgent")-Number(a.urgency==="urgent") || b.recommendedQty-a.recommendedQty);
  const slowMoving=rows.filter(r=>r.stock>0 && r.forecast!=null &&
    (r.excess || (r.weeks.length>=Math.ceil(lookback/7) && !r.weeks.slice(-Math.ceil(lookback/7)).some(Boolean))));
  const missing=rows.filter(r=>r.forecast==null).length;
  const urgentCount = attention.filter((r) => r.urgency === "urgent").length;
  const soonCount = attention.filter((r) => r.urgency === "soon").length;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border bg-card p-3 shadow-surface">
        <div className="flex items-center gap-2 text-sm font-semibold"><TrendingUp className="h-4 w-4 text-primary" /> Demand analysis window</div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <div>
            <Label className="text-[10px] uppercase tracking-wider text-muted-foreground">Slow stock check (days)</Label>
            <Input type="number" min={7} max={84} value={lookback} onChange={(e) => setLookback(Math.min(84,Math.max(7, parseInt(e.target.value, 10) || DEFAULT_LOOKBACK)))} />
          </div>
          <div>
            <Label className="text-[10px] uppercase tracking-wider text-muted-foreground">Safety buffer (days)</Label>
            <Input type="number" min={0} value={safety} onChange={(e) => setSafety(Math.max(0, parseInt(e.target.value, 10) || 0))} />
          </div>
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          Demand through {report.cutoff??"—"} · {report.windows.length} complete weeks. Lead time plus safety days, less physical stock and remaining in-progress lots due in time. Review pending receipts before cutting.
          {report.unmappedUnits>0 && <> {report.unmappedUnits} historical units need mapping.</>}
          {missing>0 && <> {missing} {missing===1?"size needs":"sizes need"} manual review.</>}
          {!pending && !error && report.windows.length>0 && <strong className="mt-1 block">Upload {attention.reduce((n,r)=>n+r.upload,0)} · Produce {attention.reduce((n,r)=>n+r.recommendedQty,0)} units</strong>}
          {(report.lag??0)>2 && <> Orders may be stale. Refresh Demand before cutting.</>}
        </p>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <StatCard label="Urgent" value={urgentCount} tone="from-destructive/15 to-destructive/5" />
        <StatCard label="Restock soon" value={soonCount} tone="from-warning/25 to-warning/5" />
        <StatCard label="Slow-moving" value={slowMoving.length} tone="from-accent to-accent/40" />
      </div>

      {error || pending || !report.windows.length ? <p className="text-sm">{error?"Could not check demand or incoming lots. Refresh before planning.":pending?"Checking stock and demand…":"Upload complete order weeks in Demand to plan production."}</p> : attention.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center">
          <TrendingUp className="mx-auto h-8 w-8 text-muted-foreground/50" />
          <p className="mt-2 text-sm font-medium">No shortages found for sizes with forecasts</p>
          <p className="text-xs text-muted-foreground">Recommendations appear once sizes have recent sales and stock is running down.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {attention.map((r) => <RecRow key={`${r.productId}-${r.sizeId}`} r={r} onCreatePlan={onCreatePlan} />)}
        </div>
      )}

      {slowMoving.length > 0 && (
        <div className="space-y-2">
          <h4 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            <PackageX className="h-3.5 w-3.5" /> Excess stock or no orders in {Math.ceil(lookback/7)} weeks
          </h4>
          {slowMoving.map((r) => (
            <div key={`${r.productId}-${r.sizeId}`} className="flex items-center justify-between rounded-xl border border-border bg-card p-2.5 text-xs">
              <div className="min-w-0">
                <div className="break-words font-medium">{r.productName}</div>
                <div className="text-muted-foreground">size {r.sizeLabel} · {r.excess?"Over four weeks of demand":"No recent orders"}</div>
              </div>
              <div className="text-right">
                <div className="font-bold tabular-nums">{r.stock}</div>
                <div className="text-[10px] text-muted-foreground">in stock</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function RecRow({ r, onCreatePlan }: { r: SizeRec; onCreatePlan: (productId: string, items: PlanPrefill["items"]) => void }) {
  const urgencyMeta = {
    urgent: { label: "Urgent", cls: "bg-destructive/10 text-destructive border-destructive/30" },
    soon: { label: "Restock soon", cls: "bg-warning/15 text-foreground border-warning/40" },
    ok: { label: "On track", cls: "bg-success/10 text-success border-success/30" },
  }[r.urgency];

  return (
    <div className="rounded-2xl border border-border bg-card p-3 shadow-surface">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="min-w-0 break-words text-sm font-semibold">{r.productName}</span>
            <span className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${urgencyMeta.cls}`}>{urgencyMeta.label}</span>
          </div>
          <div className="mt-0.5 text-[11px] text-muted-foreground">
            size <b>{r.sizeLabel}</b> · stock <b>{r.stock}</b> · ~{r.avgDaily.toFixed(1)}/day{r.daysRemaining != null ? ` · ${Math.floor(r.daysRemaining)}d left` : ""}
          </div>
          <div className="mt-1 text-xs">Target {r.target} · Due {r.incoming}
            {r.upload>0 && <> · Upload {r.upload}</>}{r.verify>0 && <> · Verify {r.verify}</>}
            {r.earlyGap>0 && <> · {r.earlyGap} needed before the next delivery</>}
          </div>
          {r.usesDefaultLead && <div className="mt-0.5 text-[10px] text-muted-foreground">Using default {r.leadDays}d lead time — set an actual lead time on this product for accuracy.</div>}
        </div>
        <div className="shrink-0 text-right">
          <div className="text-xl font-bold tabular-nums leading-none text-primary">{r.recommendedQty}</div>
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">to produce</div>
        </div>
      </div>
      {r.estDays != null && <div className="mt-1.5 text-[11px] text-muted-foreground">≈ {r.estDays} day{r.estDays === 1 ? "" : "s"} to produce at your batch rate</div>}
      {r.recommendedQty>0 && <Button size="sm" variant="outline" className="mt-2 w-full" onClick={() => onCreatePlan(r.productId, [{ sizeId: r.sizeId, sizeLabel: r.sizeLabel, qty: r.recommendedQty }])}>
        <Plus className="mr-1 h-3.5 w-3.5" /> Create production plan
      </Button>}
    </div>
  );
}

function PlansTab({ prefill, onPrefillConsumed }: { prefill: PlanPrefill | null; onPrefillConsumed: () => void }) {
  const { data: plans = [] } = useQuery(productionPlansQuery());
  const { data: products = [] } = useQuery(productsQuery());
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ProductionPlan | null>(null);

  useEffect(() => { if (prefill) { setEditing(null); setOpen(true); } }, [prefill]);

  const activePlans = plans.filter((p) => p.status !== "completed" && p.status !== "cancelled");
  const donePlans = plans.filter((p) => p.status === "completed" || p.status === "cancelled");

  return (
    <div className="space-y-3">
      <Button size="sm" onClick={() => { setEditing(null); setOpen(true); }}><Plus className="mr-1 h-4 w-4" /> New production plan</Button>

      {plans.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center">
          <Factory className="mx-auto h-8 w-8 text-muted-foreground/50" />
          <p className="mt-2 text-sm font-medium">No production plans yet</p>
          <p className="text-xs text-muted-foreground">Create one manually, or tap "Create production plan" on a recommendation.</p>
        </div>
      )}

      <div className="space-y-2">
        {activePlans.map((p) => <PlanCard key={p.id} plan={p} onEdit={(complete) => { setEditing(complete?{...p,status:"completed"}:p); setOpen(true); }} />)}
      </div>

      {donePlans.length > 0 && (
        <details className="rounded-2xl border border-border bg-card/50 p-3">
          <summary className="cursor-pointer text-xs font-semibold text-muted-foreground">Completed / cancelled ({donePlans.length})</summary>
          <div className="mt-2 space-y-2">
            {donePlans.map((p) => <PlanCard key={p.id} plan={p} onEdit={(complete) => { setEditing(complete?{...p,status:"completed"}:p); setOpen(true); }} />)}
          </div>
        </details>
      )}

      <Sheet open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setEditing(null); onPrefillConsumed(); } }}>
        <SheetContent side="right">
          <SheetHeader><SheetTitle>{editing ? "Edit production plan" : "New production plan"}</SheetTitle></SheetHeader>
          <PlanForm
            key={editing?.id ?? (prefill ? `prefill-${prefill.productId}` : "new")}
            plan={editing} products={products} prefill={editing ? null : prefill}
            onDone={() => { setOpen(false); setEditing(null); onPrefillConsumed(); }}
          />
        </SheetContent>
      </Sheet>
    </div>
  );
}

function PlanCard({ plan, onEdit }: { plan: ProductionPlan; onEdit: (complete?:boolean) => void }) {
  const qc = useQueryClient();
  const totalQty = plan.items.reduce((s, it) => s + it.qty, 0);
  const daysToProduce = plan.product?.production_batch_qty && plan.product?.production_lead_days
    ? Math.ceil((totalQty * plan.product.production_lead_days) / plan.product.production_batch_qty)
    : null;

  const setStatus = useMutation({
    mutationFn: async (status: ProductionPlanStatus) => {
      await stockCommand("plan",{id:plan.id,version:plan.updated_at,product:plan.product_id,status,
        lot:plan.lot_no||lotNumber(indiaDate()),date:plan.target_date,note:plan.note,
        items:plan.items.map(i=>({product_size_id:i.product_size_id,qty:i.qty}))});
    },
    onSuccess: () => { void refreshStock(qc); toast.success("Status updated"); },
    onError: (e: Error) => toast.error(e.message),
  });

  const statusMeta: Record<ProductionPlanStatus, { label: string; cls: string }> = {
    planned: { label: "Planned", cls: "bg-accent text-accent-foreground" },
    in_progress: { label: "In progress", cls: "bg-primary/15 text-primary" },
    delayed: { label: "Delayed", cls: "bg-warning/20 text-foreground" },
    completed: { label: "Completed", cls: "bg-success/15 text-success" },
    cancelled: { label: "Cancelled", cls: "bg-muted text-muted-foreground" },
  };
  const meta = statusMeta[plan.status];
  const isDone = plan.status === "completed" || plan.status === "cancelled";

  return (
    <div className={`rounded-2xl border border-border bg-card p-3 shadow-surface ${isDone ? "opacity-70" : ""}`}>
      <div className="flex items-start gap-3">
        {plan.product?.image_url ? (
          <img src={plan.product.image_url} alt="" className="h-12 w-12 shrink-0 rounded-xl border border-border object-cover" />
        ) : (
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-accent"><Factory className="h-5 w-5 text-accent-foreground" /></div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="min-w-0 break-words text-sm font-semibold">{plan.product?.name ?? "Unknown product"}</span>
            <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${meta.cls}`}>{meta.label}</span>
          </div>
          <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
            <Clock className="h-3 w-3" /> {plan.target_date ? `Target: ${plan.target_date}` : "No target date set"}
            {daysToProduce != null && ` · ~${daysToProduce}d at batch rate`}
          </div>
          {plan.lot_no && <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">Lot {plan.lot_no}</div>}
          <div className="mt-1.5 flex flex-wrap gap-1">
            {plan.items.map((it) => (
              <span key={it.id} className="rounded-full bg-accent px-2 py-0.5 text-[10px] font-medium text-accent-foreground">{it.size_label}: {it.qty}</span>
            ))}
          </div>
          {plan.note && <div className="mt-1.5 text-[11px] text-muted-foreground">{plan.note}</div>}
        </div>
        <div className="shrink-0 text-right">
          <div className="text-lg font-bold tabular-nums leading-none">{totalQty}</div>
          <div className="text-[9px] uppercase tracking-wider text-muted-foreground">units</div>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {!isDone && (
          <>
            <Button size="sm" variant="outline" onClick={()=>onEdit()}><Pencil className="mr-1 h-3 w-3" /> Edit</Button>
            {plan.status !== "in_progress" && <Button size="sm" variant="outline" onClick={() => setStatus.mutate("in_progress")}>Start</Button>}
            {plan.status !== "delayed" && <Button size="sm" variant="outline" onClick={() => setStatus.mutate("delayed")}>Mark delayed</Button>}
            <Button size="sm" variant="success" onClick={() => onEdit(true)}>Mark completed</Button>
          </>
        )}
        {!isDone && <Button size="icon" variant="ghost" aria-label="Cancel plan" className="ml-auto text-destructive" onClick={() => { if (confirm("Cancel this production plan and keep its history?")) setStatus.mutate("cancelled"); }}>
          <Trash2 className="h-4 w-4" />
        </Button>}
      </div>
    </div>
  );
}

export function PlanForm({
  plan, products, prefill, onDone,
}: { plan: ProductionPlan | null; products: Product[]; prefill: PlanPrefill | null; onDone: () => void }) {
  const qc = useQueryClient();
  const [productId, setProductId] = useState<string | null>(plan?.product_id ?? prefill?.productId ?? null);
  const [status, setStatus] = useState<ProductionPlanStatus>(plan?.status ?? "planned");
  const [targetDate, setTargetDate] = useState(plan?.target_date ?? "");
  const [note, setNote] = useState(plan?.note ?? "");
  const [lotNo, setLotNo] = useState(()=>plan?.lot_no || lotNumber(indiaDate()));
  const [request]=useState(()=>crypto.randomUUID());
  const [actual,setActual]=useState<Record<string,string>>({});
  const [qtyMap, setQtyMap] = useState<Record<string, number>>(() => {
    const m: Record<string, number> = {};
    if (plan) for (const it of plan.items) m[it.product_size_id] = it.qty;
    else if (prefill) for (const it of prefill.items) m[it.sizeId] = it.qty;
    return m;
  });

  const product = products.find((p) => p.id === productId);
  const sizes = product?.product_sizes ?? [];

  const save = useMutation({
    mutationFn: async () => {
      if (!productId || !product) throw new Error("Pick a product");
      const items = Object.entries(qtyMap).filter(([, q]) => q > 0);
      if (items.some(([id]) => !sizes.some(s => s.id === id))) {
        throw new Error("The available sizes changed. Reopen the plan and review quantities.");
      }
      if (items.length === 0) throw new Error("Enter a qty for at least one size");

      await stockCommand("plan",{id:plan?.id,version:plan?.updated_at,product:productId,status,
        lot:lotNo.trim(),date:targetDate||null,note:note.trim()||null,items:items.map(([product_size_id,qty])=>({
          product_size_id,qty,produced:status==="completed"?Number(actual[product_size_id]):null
        }))},request);
    },
    onSuccess: () => {
      void refreshStock(qc);
      toast.success(plan ? "Plan updated" : "Plan created"); onDone();
    },
    onError: (e: any) => toast.error(e.message),
  });

  return (
    <form className="mt-4 space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <div className="space-y-1.5">
        <Label>Product</Label>
        <Select required value={productId ?? ""} disabled={!!plan} onChange={(e) => { setProductId(e.target.value || null); setQtyMap({}); }}>
          <option value="" disabled>Select a product…</option>
          {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </div>

      {product && sizes.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label>Qty to produce per size</Label>
            <span className="text-sm font-medium tabular-nums">{sizes.reduce((sum, s) => sum + (qtyMap[s.id] || 0), 0)} total</span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {sizes.map((s) => (
              <label key={s.id} className="rounded-lg border border-border bg-card p-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold">{s.size_label}</span>
                  <span className="text-[10px] text-muted-foreground">stock: {s.stock_qty}</span>
                </div>
                <Input type="number" min={0} placeholder="0" className="mt-1 h-9" value={qtyMap[s.id] || ""}
                  onChange={(e) => setQtyMap((m) => ({ ...m, [s.id]: parseInt(e.target.value || "0", 10) }))} />
              </label>
            ))}
          </div>
        </div>
      )}

      {status==="completed" && <div className="space-y-2">
        <Label>Actual units produced per size</Label>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{sizes.filter(s=>qtyMap[s.id]>0).map(s=>
          <label key={s.id} className="text-xs">{s.size_label} · planned {qtyMap[s.id]}
            <Input type="number" required min={0} step={1} placeholder="Actual" value={actual[s.id]??""} onChange={e=>setActual({...actual,[s.id]:e.target.value})}/>
          </label>)}</div>
        <p className="text-xs">Stock changes only when you record the lot in Restock.</p>
      </div>}
      <div className="grid grid-cols-1 gap-2 min-[390px]:grid-cols-2">
        <div className="space-y-1.5">
          <Label>Status</Label>
          <Select value={status} onChange={(e) => setStatus(e.target.value as ProductionPlanStatus)}>
            <option value="planned">Planned</option>
            <option value="in_progress">In progress</option>
            <option value="delayed">Delayed</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Target ready date</Label>
          <Input type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label>Lot no.</Label>
        <Input required value={lotNo} onChange={(e) => setLotNo(e.target.value)} placeholder="e.g. LOT-2026-07-25-A" />
        <p className="text-[11px] text-muted-foreground">Use the same lot no. when restocking after this batch is produced — Reports will match produced qty to restocked qty.</p>
      </div>

      <div className="space-y-1.5">
        <Label>Note (optional)</Label>
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. fabric supplier delay, new date confirmed" />
      </div>

      <Button type="submit" className="w-full" disabled={save.isPending}>{save.isPending ? "Saving…" : plan ? "Save changes" : "Create plan"}</Button>
    </form>
  );
}
