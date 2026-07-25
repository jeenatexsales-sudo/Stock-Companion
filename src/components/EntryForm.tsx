import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { CatalogPicker } from "@/components/SkuPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { catalogsQuery, type Catalog } from "@/lib/queries";
import { supabase } from "@/lib/supabase";
import { toast } from "sonner";

export function EntryForm({ kind, date, onDone }: { kind: "daily" | "restock"; date: string; onDone: () => void }) {
  const qc = useQueryClient();
  const { data: catalogs = [] } = useQuery(catalogsQuery());
  const [catalogId, setCatalogId] = useState<string | null>(null);
  const [qtyMap, setQtyMap] = useState<Record<string, number>>({});
  const [note, setNote] = useState("");
  const [entryDate, setEntryDate] = useState(date);

  const catalog: Catalog | undefined = catalogs.find((c) => c.id === catalogId);
  const sizes = catalog?.product?.product_sizes ?? [];

  const submit = useMutation({
    mutationFn: async () => {
      const items = Object.entries(qtyMap).filter(([, q]) => q > 0).map(([product_size_id, qty]) => ({ product_size_id, qty }));
      if (!catalogId) throw new Error("Pick a catalog SKU");
      if (items.length === 0) throw new Error("Enter at least one quantity");
      const fn = kind === "daily" ? "apply_daily_order" : "apply_restock";
      const args = kind === "daily"
        ? { p_catalog_id: catalogId, p_order_date: entryDate, p_note: note || null, p_items: items }
        : { p_catalog_id: catalogId, p_restock_date: entryDate, p_note: note || null, p_items: items };
      const { error } = await supabase.rpc(fn as any, args as any);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: kind === "daily" ? ["daily_orders"] : ["restocks"] });
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["catalogs"] });
      qc.invalidateQueries({ queryKey: ["report"] });
      qc.invalidateQueries({ queryKey: ["sku_usage"] });
      qc.invalidateQueries({ queryKey: ["undo_log"] });
      toast.success(kind === "daily" ? "Order added · stock deducted" : "Restock added · stock increased", { description: "Tap History to undo if needed." });
      onDone();
    },
    onError: (e: any) => toast.error(e.message),
  });

  return (
    <form className="mt-4 space-y-4" onSubmit={(e) => { e.preventDefault(); submit.mutate(); }}>
      <div className="space-y-1.5">
        <Label>Date</Label>
        <Input type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label>Catalog (SKU)</Label>
        <CatalogPicker value={catalogId} onChange={(id) => { setCatalogId(id); setQtyMap({}); }} />
      </div>
      {catalog && (
        <div className="space-y-2 rounded-xl border border-border bg-accent/30 p-3">
          <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Quantity per size {kind === "daily" ? "(deducts from stock)" : "(adds to stock)"}
          </div>
          {sizes.length === 0 && <p className="text-sm text-muted-foreground">The linked product has no sizes yet.</p>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {sizes.map((s) => {
              const v = qtyMap[s.id] ?? 0;
              const overflow = kind === "daily" && v > s.stock_qty;
              return (
                <label key={s.id} className="rounded-lg border border-border bg-card p-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold">{s.size_label}</span>
                    <span className="text-[10px] text-muted-foreground">stock: {s.stock_qty}</span>
                  </div>
                  <Input type="number" inputMode="numeric" min={0} placeholder="0" value={v || ""}
                    onChange={(e) => setQtyMap((m) => ({ ...m, [s.id]: parseInt(e.target.value || "0", 10) }))}
                    className={`mt-1 h-9 ${overflow ? "border-destructive" : ""}`} />
                  {overflow && <p className="mt-1 text-[10px] text-destructive">Exceeds stock</p>}
                </label>
              );
            })}
          </div>
        </div>
      )}
      <div className="space-y-1.5">
        <Label>Note (optional)</Label>
        <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Order #1234" />
      </div>
      <Button type="submit" className="w-full" size="lg" disabled={submit.isPending}>
        {submit.isPending ? "Saving…" : kind === "daily" ? "Save & deduct stock" : "Save & add stock"}
      </Button>
    </form>
  );
}
