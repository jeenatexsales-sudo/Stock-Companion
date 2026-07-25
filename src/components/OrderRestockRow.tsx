import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Tags, ArrowRight, Plus, Trash2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { toast } from "sonner";

export function OrderRow({ entry, kind }: { entry: any; kind: "daily" | "restock" }) {
  const qc = useQueryClient();
  const items = (kind === "daily" ? entry.daily_order_items : entry.restock_items) as any[];
  const total = items.reduce((s, i) => s + i.qty, 0);

  const del = useMutation({
    mutationFn: async () => {
      const fn = kind === "daily" ? "revert_daily_order" : "revert_restock";
      const arg = kind === "daily" ? { p_order_id: entry.id } : { p_restock_id: entry.id };
      const { error } = await supabase.rpc(fn as any, arg as any);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: kind === "daily" ? ["daily_orders"] : ["restocks"] });
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["catalogs"] });
      qc.invalidateQueries({ queryKey: ["report"] });
      qc.invalidateQueries({ queryKey: ["undo_log"] });
      toast.success("Entry removed and stock restored");
    },
    onError: (e: any) => toast.error(e.message),
  });

  return (
    <div className="rounded-2xl border border-border bg-card p-3 shadow-warm transition hover:shadow-warm-md">
      <div className="flex items-start gap-3">
        <div className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${kind === "daily" ? "bg-destructive/10 text-destructive" : "bg-success/15 text-success"}`}>
          {kind === "daily" ? <ArrowRight className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <Tags className="h-3 w-3 text-muted-foreground" />
            <span className="truncate font-mono text-xs font-semibold">{entry.catalog?.sku ?? "—"}</span>
          </div>
          <div className="truncate text-sm font-medium">{entry.product?.name}</div>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {items.map((it) => (
              <span key={it.id} className="rounded-full bg-accent px-2 py-0.5 text-[10px] font-medium text-accent-foreground">
                {it.product_sizes?.size_label}: {it.qty}
              </span>
            ))}
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <div className="text-base font-bold tabular-nums">{total}</div>
          <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive" onClick={() => del.mutate()}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
