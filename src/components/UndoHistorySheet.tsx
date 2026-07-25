import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { undoLogQuery } from "@/lib/queries";
import { supabase } from "@/lib/supabase";
import { Undo2, ShoppingBag, ArrowDownToLine, Check } from "lucide-react";
import { toast } from "sonner";

export function UndoHistorySheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const { data: entries = [], isLoading } = useQuery({ ...undoLogQuery(), enabled: open });

  const undo = useMutation({
    mutationFn: async (entry: any) => {
      const payload = entry.payload as any;
      if (entry.action_type === "daily_order_create" && payload?.daily_order_id) {
        const { error } = await supabase.rpc("revert_daily_order", { p_order_id: payload.daily_order_id });
        if (error) throw error;
      } else if (entry.action_type === "restock_create" && payload?.restock_id) {
        const { error } = await supabase.rpc("revert_restock", { p_restock_id: payload.restock_id });
        if (error) throw error;
      } else {
        throw new Error("This action can't be undone automatically.");
      }
      const { error: e2 } = await supabase.from("undo_log").update({ undone_at: new Date().toISOString() }).eq("id", entry.id);
      if (e2) throw e2;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["undo_log"] });
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["daily_orders"] });
      qc.invalidateQueries({ queryKey: ["restocks"] });
      toast.success("Action undone");
    },
    onError: (e: any) => toast.error(e.message ?? "Failed to undo"),
  });

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right">
        <SheetHeader><SheetTitle>Recent activity</SheetTitle></SheetHeader>
        <div className="mt-4 space-y-2 overflow-y-auto pr-1">
          {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
          {!isLoading && entries.length === 0 && <p className="text-sm text-muted-foreground">No activity yet.</p>}
          {entries.map((e: any) => {
            const isOrder = e.action_type === "daily_order_create";
            const Icon = isOrder ? ShoppingBag : ArrowDownToLine;
            const items = (e.payload?.items ?? []) as any[];
            const totalQty = items.reduce((s, i) => s + (i.qty ?? 0), 0);
            return (
              <div key={e.id} className="flex items-start gap-3 rounded-xl border border-border bg-card p-3 shadow-warm">
                <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-accent">
                  <Icon className="h-4 w-4 text-accent-foreground" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{e.description ?? e.action_type}</p>
                  <p className="text-xs text-muted-foreground">{totalQty} units · {new Date(e.created_at).toLocaleString()}</p>
                </div>
                {e.undone_at ? (
                  <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground"><Check className="h-3 w-3" /> Undone</span>
                ) : (
                  <Button size="sm" variant="outline" className="shrink-0" disabled={undo.isPending} onClick={() => undo.mutate(e)}>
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
