import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { catalogsQuery, findCatalogForSku, type Catalog } from "@/lib/queries";
import { normalizeSize } from "@/lib/sizeOrder";
import { supabase } from "@/lib/supabase";
import { toast } from "sonner";
import { CheckCircle2, AlertTriangle, XCircle, Loader2 } from "lucide-react";
import type { ParsedRow } from "@/lib/parseOrdersPdf";

type MatchedItem = {
  key: string; raw: ParsedRow; status: "ok" | "warn" | "error"; reason?: string;
  catalog?: Catalog; productName?: string; sizeId?: string; sizeLabel?: string; stock?: number; include: boolean;
};
type Grouped = { catalog: Catalog; productName: string; items: MatchedItem[] };

export function OrderImportReview({
  open, onOpenChange, rows, source, onConfirmed, autoConfirm,
}: {
  open: boolean; onOpenChange: (v: boolean) => void; rows: ParsedRow[]; source: "label" | "manifest";
  onConfirmed?: () => void; autoConfirm?: boolean;
}) {
  const qc = useQueryClient();
  const { data: catalogs = [] } = useQuery(catalogsQuery());
  const [submitting, setSubmitting] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});

  const matched = useMemo<MatchedItem[]>(() => {
    return rows.map((raw, idx) => {
      const key = `${idx}:${raw.sku}:${raw.size}`;
      const catalog = findCatalogForSku(catalogs, raw.sku);
      if (!catalog) return { key, raw, status: "error", reason: "SKU not found in catalogs", include: false };
      if (!catalog.product) return { key, raw, status: "error", reason: "Catalog not linked to a product", include: false, catalog };
      const sizes = catalog.product.product_sizes ?? [];
      const want = normalizeSize(raw.size);
      const mapped = (catalog.size_map ?? []).find((m) => normalizeSize(m.catalog_size_label) === want);
      const size = mapped ? sizes.find((s) => s.id === mapped.product_size_id) : sizes.find((s) => normalizeSize(s.size_label) === want);
      if (!size) {
        return { key, raw, status: "error", catalog, productName: catalog.product.name, reason: raw.size ? `Size "${raw.size}" not on product` : "Size missing on label", include: false };
      }
      const overflow = raw.qty > size.stock_qty;
      return {
        key, raw, status: overflow ? "warn" : "ok",
        reason: overflow ? `Qty ${raw.qty} exceeds stock ${size.stock_qty}` : undefined,
        catalog, productName: catalog.product.name, sizeId: size.id, sizeLabel: size.size_label, stock: size.stock_qty, include: true,
      };
    });
  }, [rows, catalogs]);

  const withOverrides = matched.map((m) => ({ ...m, include: overrides[m.key] ?? m.include }));
  const okItems = withOverrides.filter((m) => m.status === "ok");
  const warnItems = withOverrides.filter((m) => m.status === "warn");
  const errItems = withOverrides.filter((m) => m.status === "error");

  const grouped = useMemo<Grouped[]>(() => {
    const map = new Map<string, Grouped>();
    for (const m of withOverrides) {
      if (m.status === "error" || !m.include || !m.catalog) continue;
      const g = map.get(m.catalog.id) ?? { catalog: m.catalog, productName: m.productName ?? "", items: [] };
      g.items.push(m);
      map.set(m.catalog.id, g);
    }
    for (const g of map.values()) {
      const bySize = new Map<string, MatchedItem>();
      for (const it of g.items) {
        const k = it.sizeId!;
        const cur = bySize.get(k);
        if (cur) cur.raw = { ...cur.raw, qty: cur.raw.qty + it.raw.qty };
        else bySize.set(k, { ...it, raw: { ...it.raw } });
      }
      g.items = Array.from(bySize.values());
    }
    return Array.from(map.values());
  }, [withOverrides]);

  const totalUnits = grouped.reduce((s, g) => s + g.items.reduce((a, i) => a + i.raw.qty, 0), 0);

  const confirm = async () => {
    if (grouped.length === 0) { toast.error("Nothing to import"); return; }
    setSubmitting(true);
    let ok = 0, fail = 0;
    for (const g of grouped) {
      const items = g.items.map((it) => ({ product_size_id: it.sizeId!, qty: it.raw.qty }));
      const { error } = await supabase.rpc("apply_daily_order", {
        p_catalog_id: g.catalog.id, p_order_date: new Date().toISOString().slice(0, 10),
        p_note: `Imported from ${source}`, p_items: items,
      });
      if (error) { fail++; toast.error(`${g.catalog.sku ?? g.productName}: ${error.message}`); } else ok++;
    }
    qc.invalidateQueries({ queryKey: ["daily_orders"] });
    qc.invalidateQueries({ queryKey: ["products"] });
    qc.invalidateQueries({ queryKey: ["catalogs"] });
    qc.invalidateQueries({ queryKey: ["report"] });
    qc.invalidateQueries({ queryKey: ["sku_usage"] });
    qc.invalidateQueries({ queryKey: ["undo_log"] });
    setSubmitting(false);
    if (ok > 0) toast.success(`${ok} order${ok > 1 ? "s" : ""} deducted from stock`);
    if (fail === 0) { onOpenChange(false); onConfirmed?.(); }
  };

  const toggle = (key: string, include: boolean) => setOverrides((o) => ({ ...o, [key]: include }));

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="sm:mx-auto sm:max-w-2xl">
        <SheetHeader><SheetTitle>Review orders from {source === "label" ? "labels" : "manifest"}</SheetTitle></SheetHeader>

        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          <Stat tone="success" icon={<CheckCircle2 className="h-4 w-4" />} label="Ready" value={okItems.filter((i) => i.include).length} />
          <Stat tone="warning" icon={<AlertTriangle className="h-4 w-4" />} label="Warnings" value={warnItems.filter((i) => i.include).length} />
          <Stat tone="destructive" icon={<XCircle className="h-4 w-4" />} label="Errors" value={errItems.length} />
        </div>

        <div className="mt-3 rounded-lg border border-border bg-accent/40 p-2 text-xs">
          <b>{grouped.length}</b> catalog{grouped.length === 1 ? "" : "s"} · <b>{totalUnits}</b> units will deduct
        </div>

        <div className="mt-4 space-y-3">
          {grouped.length > 0 && (
            <Section title="Will be deducted" tone="success">
              {grouped.map((g) => (
                <div key={g.catalog.id} className="rounded-lg border border-border bg-card p-2.5">
                  <div className="font-mono text-xs font-semibold">{g.catalog.sku ?? "—"}</div>
                  <div className="text-sm font-medium">{g.productName}</div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {g.items.map((it) => (
                      <span key={it.sizeId} className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${it.status === "warn" ? "bg-warning/20" : "bg-success/15"}`}>
                        {it.sizeLabel}: {it.raw.qty}{it.status === "warn" && ` (stock ${it.stock})`}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </Section>
          )}
          {warnItems.length > 0 && (
            <Section title="Warnings (qty exceeds stock)" tone="warning">
              {warnItems.map((it) => <RowLine key={it.key} item={it} onToggle={toggle} />)}
            </Section>
          )}
          {errItems.length > 0 && (
            <Section title="Errors (skipped)" tone="destructive">
              {errItems.map((it) => <RowLine key={it.key} item={it} onToggle={toggle} readOnly />)}
            </Section>
          )}
        </div>

        <div className="sticky bottom-0 mt-4 flex gap-2 border-t border-border bg-background/95 pb-1 pt-3 backdrop-blur">
          <Button variant="outline" className="flex-1" onClick={() => onOpenChange(false)} disabled={submitting}>Cancel</Button>
          <Button className="flex-1" onClick={confirm} disabled={submitting || grouped.length === 0}>
            {submitting ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Deducting…</> : `Confirm & deduct${autoConfirm ? " → crop" : ""}`}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Stat({ tone, icon, label, value }: { tone: "success" | "warning" | "destructive"; icon: React.ReactNode; label: string; value: number }) {
  const cls = tone === "success" ? "bg-success/10" : tone === "warning" ? "bg-warning/15" : "bg-destructive/10 text-destructive";
  return (
    <div className={`rounded-lg p-2 ${cls}`}>
      <div className="flex items-center justify-center gap-1 text-[10px] uppercase tracking-wider">{icon} {label}</div>
      <div className="mt-0.5 text-lg font-bold tabular-nums">{value}</div>
    </div>
  );
}

function Section({ title, tone, children }: { title: string; tone: "success" | "warning" | "destructive"; children: React.ReactNode }) {
  const cls = tone === "destructive" ? "text-destructive" : "text-foreground";
  return (
    <div className="space-y-1.5">
      <h4 className={`text-[11px] font-semibold uppercase tracking-wider ${cls}`}>{title}</h4>
      <div className="space-y-1.5">{children}</div>
    </div>
  );
}

function RowLine({ item, onToggle, readOnly }: { item: MatchedItem; onToggle: (key: string, v: boolean) => void; readOnly?: boolean }) {
  return (
    <label className="flex items-start gap-2 rounded-lg border border-border bg-card p-2 text-xs">
      {!readOnly && <input type="checkbox" className="mt-0.5" checked={item.include} onChange={(e) => onToggle(item.key, e.target.checked)} />}
      <div className="min-w-0 flex-1">
        <div className="truncate font-mono font-semibold">{item.raw.sku || "(no sku)"}</div>
        <div className="text-muted-foreground">size <b>{item.raw.size || "?"}</b> · qty <b>{item.raw.qty}</b>{item.raw.orderNo && ` · ${item.raw.orderNo}`}</div>
        {item.reason && <div className="mt-0.5 text-destructive">{item.reason}</div>}
      </div>
    </label>
  );
}
