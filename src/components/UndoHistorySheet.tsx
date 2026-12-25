import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { StockJournal } from "@/pages/inventory/StockControls";
import { checkpointQuery,undoLogQuery } from "@/lib/queries";
import { refreshStock, undoStock } from "@/lib/stockActions";
import { formatDateTimeIST } from "@/lib/utils";
import { supabase } from "@/lib/supabase";
import { Undo2, ShoppingBag, ArrowDownToLine, Check } from "lucide-react";
import { toast } from "sonner";

export function UndoHistorySheet({ open, onOpenChange, transfers=false }: { transfers?:boolean;open: boolean; onOpenChange: (o: boolean) => void }) {
  const checkpoint=useQuery({...checkpointQuery(),enabled:open});
  const qc = useQueryClient();
  const { data: entries = [], isLoading } = useQuery({ ...undoLogQuery(), enabled: open });

  const undo = useMutation({
    mutationFn: async (entry: any) => {
      const payload = entry.payload as any;
      const daily = entry.action_type === "daily_order_create";
      const id = daily ? payload?.daily_order_id : entry.action_type === "restock_create" ? payload?.restock_id : null;
      if (!id) throw new Error("This action can't be undone automatically.");
      if (await undoStock(daily ? "daily" : "restock", id)) return;
      const { error: e2 } = await supabase.from("undo_log").update({ undone_at: new Date().toISOString() }).eq("id", entry.id);
      if (e2) throw e2;
    },
    onSuccess: () => {
      void refreshStock(qc);
      toast.success("Action undone");
    },
    onError: (e: any) => toast.error(e.message ?? "Failed to undo"),
  });

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right">
        <SheetHeader><SheetTitle>Recent activity</SheetTitle></SheetHeader>
        <div className="mt-4 space-y-2 overflow-y-auto pr-1">
          {open && <StockJournal initialOpen={transfers}/>}
          {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
          {!isLoading && entries.length === 0 && <p className="text-sm text-muted-foreground">No activity yet.</p>}
          {entries.map((e: any) => {
            const isOrder = e.action_type === "daily_order_create";
            const Icon = isOrder ? ShoppingBag : ArrowDownToLine;
            const items = (e.payload?.items ?? []) as any[];
            const totalQty = items.reduce((s, i) => s + (i.qty ?? 0), 0);
            return (
              <div key={e.id} className="flex items-start gap-3 rounded-xl border border-border bg-card p-3 shadow-surface">
                <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-accent">
                  <Icon className="h-4 w-4 text-accent-foreground" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{e.description ?? e.action_type}</p>
                  <p className="text-xs text-muted-foreground">{totalQty} units · {formatDateTimeIST(e.created_at)}</p>
                </div>
                {!checkpoint.data || (checkpoint.data.cutoff && Date.parse(e.created_at)<=Date.parse(checkpoint.data.cutoff)) ? <span className="text-xs">{checkpoint.data?"Opening lock":"Checking…"}</span> : e.undone_at ? (
                  <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground"><Check className="h-3 w-3" /> Undone</span>
                ) : (
                  <Button size="sm" variant="outline" className="shrink-0" disabled={undo.isPending} onClick={() => {if(confirm("Reverse this stock entry?"))undo.mutate(e);}}>
                    <Undo2 className="mr-1 h-3 w-3" /> Undo
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </SheetContent>
    </Sheet>
  );
}
