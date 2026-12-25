import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Tags, ArrowRight, Plus, Trash2, Clock } from "lucide-react";
import { refreshStock, undoStock } from "@/lib/stockActions";
import { toast } from "sonner";
import { checkpointQuery, RESTOCK_REASONS } from "@/lib/queries";
import { formatDateTimeIST } from "@/lib/utils";

export function OrderRow({ entry, kind }: { entry: any; kind: "daily" | "restock" }) {
  const checkpoint=useQuery(checkpointQuery());
  const locked=!checkpoint.data || (checkpoint.data.cutoff && Date.parse(entry.created_at)<=Date.parse(checkpoint.data.cutoff));
  const qc = useQueryClient();
  const items = (kind === "daily" ? entry.daily_order_items : entry.restock_items) as any[];
  const total = items.reduce((s, i) => s + i.qty, 0);
  const reasonLabel = kind === "restock" ? RESTOCK_REASONS.find((r) => r.value === entry.reason)?.label : null;

  const del = useMutation({
    mutationFn: async () => {
      await undoStock(kind, entry.id);
    },
    onSuccess: () => {
      void refreshStock(qc);
      toast.success("Entry reversed");
    },
    onError: (e: any) => toast.error(e.message),
  });

  return (
    <div className="rounded-2xl border border-border bg-card p-3 shadow-surface transition hover:shadow-surface-md">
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
            {reasonLabel && (
              <span className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                {reasonLabel}
              </span>
            )}
            {kind === "restock" && entry.lot_no && (
              <span className="rounded-full border border-border bg-card px-2 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
                Lot {entry.lot_no}
              </span>
            )}
          </div>
          {entry.source_ref && <p className="text-xs break-words">{entry.source_ref} · {entry.review_pending?"Awaiting verification":"Verified by "+entry.verified_by}</p>}
          {entry.created_at && (
            <div className="mt-1 flex items-center gap-1 text-[10px] text-muted-foreground">
              <Clock className="h-2.5 w-2.5" /> {formatDateTimeIST(entry.created_at)}
            </div>
          )}
        </div>
        <div className="flex flex-col items-end gap-1">
          <div className="text-base font-bold tabular-nums">{total}</div>
          {locked ? <span className="text-xs text-muted-foreground">{checkpoint.data?"Opening lock":"Checking…"}</span> : <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive" disabled={del.isPending} aria-label="Reverse entry" onClick={() => { if (confirm("Reverse this entry and adjust the stock balance?")) del.mutate(); }}>
            <Trash2 className="h-4 w-4" />
          </Button>}
        </div>
      </div>
    </div>
  );
}
