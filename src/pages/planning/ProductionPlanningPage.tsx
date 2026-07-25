import { useEffect, useMemo, useState } from "react";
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
  productsQuery, productionPlansQuery, salesVelocityQuery,
  type Product, type ProductionPlan, type ProductionPlanStatus,
} from "@/lib/queries";
import { supabase } from "@/lib/supabase";
import { toast } from "sonner";
import { TrendingUp, Factory, Plus, Pencil, Trash2, Clock, PackageX } from "lucide-react";

const DEFAULT_LOOKBACK = 30;
const DEFAULT_SAFETY = 3;
const DEFAULT_LEAD = 7;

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

type SizeRec = {
  productId: string; productName: string;
  sizeId: string; sizeLabel: string; stock: number;
  avgDaily: number; daysRemaining: number | null;
  leadDays: number; usesDefaultLead: boolean;
  recommendedQty: number; urgency: "urgent" | "soon" | "ok";
  estDays: number | null;
};

function RecommendationsTab({ onCreatePlan }: { onCreatePlan: (productId: string, items: PlanPrefill["items"]) => void }) {
  const [lookback, setLookback] = useState(DEFAULT_LOOKBACK);
  const [safety, setSafety] = useState(DEFAULT_SAFETY);
  const { data: products = [] } = useQuery(productsQuery());
  const { data: velocity = {} } = useQuery(salesVelocityQuery(lookback));

  const { attention, slowMoving } = useMemo(() => {
    const attention: SizeRec[] = [];
    const slow: SizeRec[] = [];
    for (const p of products) {
      const leadDays = p.production_lead_days ?? DEFAULT_LEAD;
      const usesDefaultLead = p.production_lead_days == null;
      for (const s of p.product_sizes) {
        const sold = velocity[s.id] ?? 0;
        const avgDaily = sold / lookback;
        if (avgDaily > 0) {
          const daysRemaining = s.stock_qty / avgDaily;
          const targetCoverage = leadDays + safety;
          const recommendedQty = Math.max(0, Math.ceil(avgDaily * targetCoverage) - s.stock_qty);
          const urgency: SizeRec["urgency"] = daysRemaining <= leadDays ? "urgent" : daysRemaining <= targetCoverage ? "soon" : "ok";
          const estDays = p.production_batch_qty ? Math.ceil((recommendedQty * leadDays) / p.production_batch_qty) : null;
          if (recommendedQty > 0) {
            attention.push({ productId: p.id, productName: p.name, sizeId: s.id, sizeLabel: s.size_label, stock: s.stock_qty, avgDaily, daysRemaining, leadDays, usesDefaultLead, recommendedQty, urgency, estDays });
          }
        } else if (s.stock_qty > 0) {
          slow.push({ productId: p.id, productName: p.name, sizeId: s.id, sizeLabel: s.size_label, stock: s.stock_qty, avgDaily: 0, daysRemaining: null, leadDays, usesDefaultLead, recommendedQty: 0, urgency: "ok", estDays: null });
        }
      }
    }
    const order = { urgent: 0, soon: 1, ok: 2 };
    attention.sort((a, b) => order[a.urgency] - order[b.urgency] || (a.daysRemaining ?? 0) - (b.daysRemaining ?? 0));
    slow.sort((a, b) => b.stock - a.stock);
    return { attention, slowMoving: slow };
  }, [products, velocity, lookback, safety]);

  const urgentCount = attention.filter((r) => r.urgency === "urgent").length;
  const soonCount = attention.filter((r) => r.urgency === "soon").length;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border bg-card p-3 shadow-warm">
        <div className="flex items-center gap-2 text-sm font-semibold"><TrendingUp className="h-4 w-4 text-primary" /> Demand analysis window</div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <div>
            <Label className="text-[10px] uppercase tracking-wider text-muted-foreground">Sales lookback (days)</Label>
            <Input type="number" min={7} value={lookback} onChange={(e) => setLookback(Math.max(7, parseInt(e.target.value, 10) || DEFAULT_LOOKBACK))} />
          </div>
          <div>
            <Label className="text-[10px] uppercase tracking-wider text-muted-foreground">Safety buffer (days)</Label>
            <Input type="number" min={0} value={safety} onChange={(e) => setSafety(Math.max(0, parseInt(e.target.value, 10) || 0))} />
          </div>
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          Recommended qty covers your production lead time (set per product in Inventory) plus this safety buffer, based on average daily sales over the lookback window.
        </p>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <StatCard label="Urgent" value={urgentCount} tone="from-destructive/15 to-destructive/5" />
        <StatCard label="Restock soon" value={soonCount} tone="from-warning/25 to-warning/5" />
        <StatCard label="Slow-moving" value={slowMoving.length} tone="from-accent to-accent/40" />
      </div>

      {attention.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center">
          <TrendingUp className="mx-auto h-8 w-8 text-muted-foreground/50" />
          <p className="mt-2 text-sm font-medium">Nothing needs restocking right now</p>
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
            <PackageX className="h-3.5 w-3.5" /> Slow-moving (no sales in {lookback}d, still in stock)
          </h4>
          {slowMoving.map((r) => (
            <div key={`${r.productId}-${r.sizeId}`} className="flex items-center justify-between rounded-xl border border-border bg-card p-2.5 text-xs">
              <div className="min-w-0">
                <div className="truncate font-medium">{r.productName}</div>
                <div className="text-muted-foreground">size {r.sizeLabel}</div>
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
    <div className="rounded-2xl border border-border bg-card p-3 shadow-warm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-semibold">{r.productName}</span>
            <span className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${urgencyMeta.cls}`}>{urgencyMeta.label}</span>
          </div>
          <div className="mt-0.5 text-[11px] text-muted-foreground">
            size <b>{r.sizeLabel}</b> · stock <b>{r.stock}</b> · ~{r.avgDaily.toFixed(1)}/day{r.daysRemaining != null ? ` · ${Math.floor(r.daysRemaining)}d left` : ""}
          </div>
          {r.usesDefaultLead && <div className="mt-0.5 text-[10px] text-muted-foreground">Using default {r.leadDays}d lead time — set an actual lead time on this product for accuracy.</div>}
        </div>
        <div className="shrink-0 text-right">
          <div className="text-xl font-bold tabular-nums leading-none text-primary">{r.recommendedQty}</div>
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">to produce</div>
        </div>
      </div>
      {r.estDays != null && <div className="mt-1.5 text-[11px] text-muted-foreground">≈ {r.estDays} day{r.estDays === 1 ? "" : "s"} to produce at your batch rate</div>}
      <Button size="sm" variant="outline" className="mt-2 w-full" onClick={() => onCreatePlan(r.productId, [{ sizeId: r.sizeId, sizeLabel: r.sizeLabel, qty: r.recommendedQty }])}>
        <Plus className="mr-1 h-3.5 w-3.5" /> Create production plan
      </Button>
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
        {activePlans.map((p) => <PlanCard key={p.id} plan={p} onEdit={() => { setEditing(p); setOpen(true); }} />)}
      </div>

      {donePlans.length > 0 && (
        <details className="rounded-2xl border border-border bg-card/50 p-3">
          <summary className="cursor-pointer text-xs font-semibold text-muted-foreground">Completed / cancelled ({donePlans.length})</summary>
          <div className="mt-2 space-y-2">
            {donePlans.map((p) => <PlanCard key={p.id} plan={p} onEdit={() => { setEditing(p); setOpen(true); }} />)}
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

function PlanCard({ plan, onEdit }: { plan: ProductionPlan; onEdit: () => void }) {
  const qc = useQueryClient();
  const totalQty = plan.items.reduce((s, it) => s + it.qty, 0);
  const daysToProduce = plan.product?.production_batch_qty && plan.product?.production_lead_days
    ? Math.ceil((totalQty * plan.product.production_lead_days) / plan.product.production_batch_qty)
    : null;

  const setStatus = useMutation({
    mutationFn: async (status: ProductionPlanStatus) => {
      const { error } = await supabase.from("production_plans").update({ status, updated_at: new Date().toISOString() }).eq("id", plan.id);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["production_plans"] }); toast.success("Status updated"); },
    onError: (e: any) => toast.error(e.message),
  });

  const del = useMutation({
    mutationFn: async () => { const { error } = await supabase.from("production_plans").delete().eq("id", plan.id); if (error) throw error; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["production_plans"] }); toast.success("Plan deleted"); },
    onError: (e: any) => toast.error(e.message),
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
    <div className={`rounded-2xl border border-border bg-card p-3 shadow-warm ${isDone ? "opacity-70" : ""}`}>
      <div className="flex items-start gap-3">
        {plan.product?.image_url ? (
          <img src={plan.product.image_url} alt="" className="h-12 w-12 shrink-0 rounded-xl border border-border object-cover" />
        ) : (
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-accent"><Factory className="h-5 w-5 text-accent-foreground" /></div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-semibold">{plan.product?.name ?? "Unknown product"}</span>
            <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${meta.cls}`}>{meta.label}</span>
          </div>
          <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
            <Clock className="h-3 w-3" /> {plan.target_date ? `Target: ${plan.target_date}` : "No target date set"}
            {daysToProduce != null && ` · ~${daysToProduce}d at batch rate`}
          </div>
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
            <Button size="sm" variant="outline" onClick={onEdit}><Pencil className="mr-1 h-3 w-3" /> Edit</Button>
            {plan.status !== "in_progress" && <Button size="sm" variant="outline" onClick={() => setStatus.mutate("in_progress")}>Start</Button>}
            {plan.status !== "delayed" && <Button size="sm" variant="outline" onClick={() => setStatus.mutate("delayed")}>Mark delayed</Button>}
            <Button size="sm" variant="success" onClick={() => setStatus.mutate("completed")}>Mark completed</Button>
          </>
        )}
        <Button size="icon" variant="ghost" className="ml-auto text-destructive" onClick={() => { if (confirm("Delete this production plan?")) del.mutate(); }}>
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

function PlanForm({
  plan, products, prefill, onDone,
}: { plan: ProductionPlan | null; products: Product[]; prefill: PlanPrefill | null; onDone: () => void }) {
  const qc = useQueryClient();
  const [productId, setProductId] = useState<string | null>(plan?.product_id ?? prefill?.productId ?? null);
  const [status, setStatus] = useState<ProductionPlanStatus>(plan?.status ?? "planned");
  const [targetDate, setTargetDate] = useState(plan?.target_date ?? "");
  const [note, setNote] = useState(plan?.note ?? "");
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
      const { data: userRes } = await supabase.auth.getUser();
      const userId = userRes.user?.id;
      if (!userId) throw new Error("Not signed in");
      if (!productId) throw new Error("Pick a product");
      const items = Object.entries(qtyMap).filter(([, q]) => q > 0);
      if (items.length === 0) throw new Error("Enter a qty for at least one size");

      const payload = { product_id: productId, status, target_date: targetDate || null, note: note.trim() || null };
      let planId = plan?.id;
      if (planId) {
        const { error } = await supabase.from("production_plans").update({ ...payload, updated_at: new Date().toISOString() }).eq("id", planId);
        if (error) throw error;
      } else {
        const { data, error } = await supabase.from("production_plans").insert({ ...payload, user_id: userId }).select("id").single();
        if (error) throw error;
        planId = data.id;
      }

      const existingIds = (plan?.items ?? []).map((it) => it.product_size_id);
      const keepIds = items.map(([sid]) => sid);
      const toDeleteSizeIds = existingIds.filter((id) => !keepIds.includes(id));
      if (toDeleteSizeIds.length) {
        const { error } = await supabase.from("production_plan_items").delete().eq("plan_id", planId).in("product_size_id", toDeleteSizeIds);
        if (error) throw error;
      }

      for (const [sizeId, qty] of items) {
        const existing = plan?.items.find((it) => it.product_size_id === sizeId);
        if (existing) {
          const { error } = await supabase.from("production_plan_items").update({ qty }).eq("id", existing.id);
          if (error) throw error;
        } else {
          const { error } = await supabase.from("production_plan_items").insert({ plan_id: planId!, product_size_id: sizeId, qty, user_id: userId });
          if (error) throw error;
        }
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["production_plans"] });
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
          <Label>Qty to produce per size</Label>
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

      <div className="grid grid-cols-2 gap-2">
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
        <Label>Note (optional)</Label>
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. fabric supplier delay, new date confirmed" />
      </div>

      <Button type="submit" className="w-full" disabled={save.isPending}>{save.isPending ? "Saving…" : plan ? "Save changes" : "Create plan"}</Button>
    </form>
  );
}
