import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ArrowDownToLine, Plus, Calendar } from "lucide-react";
import { restocksQuery } from "@/lib/queries";
import { StatCard } from "@/components/StatCard";
import { OrderRow } from "@/components/OrderRestockRow";
import { EntryForm } from "@/components/EntryForm";

import { indiaDate as today } from "@/lib/utils";

export default function RestockPage() {
  const [date, setDate] = useState(today());
  const [restockEntryOpen, setRestockEntryOpen] = useState(false);
  const { data: rows = [] } = useQuery(restocksQuery(date));
  const totalUnits = rows.reduce((s, r) => s + (r.restock_items ?? []).reduce((a, i) => a + i.qty, 0), 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        <StatCard label="Restock entries" value={rows.length} tone="from-primary/15 to-primary/5" />
        <StatCard label="Units added" value={totalUnits} tone="from-success/20 to-success/5" />
      </div>

      <div className="rounded-2xl border border-border bg-card p-3 shadow-surface">
        <Label className="flex items-center gap-1.5 text-xs text-muted-foreground"><Calendar className="h-3.5 w-3.5" /> Restock date</Label>
        <div className="mt-1.5 flex items-center gap-2">
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="flex-1" />
          <Button variant="outline" size="sm" onClick={() => setDate(today())}>Today</Button>
        </div>
      </div>

      <Button type="button" className="w-full" size="lg" onClick={() => setRestockEntryOpen(true)}><Plus className="mr-1.5 h-4 w-4" /> Add restock entry</Button>

      {rows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center">
          <ArrowDownToLine className="mx-auto h-8 w-8 text-muted-foreground/50" />
          <p className="mt-2 text-sm font-medium">No restocks for this date</p>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{rows.length} {rows.length === 1 ? "entry" : "entries"}</div>
          {rows.map((r) => <OrderRow key={r.id} entry={r} kind="restock" />)}
        </div>
      )}

      <Sheet open={restockEntryOpen} onOpenChange={setRestockEntryOpen}>
        <SheetContent side="bottom">
          <SheetHeader><SheetTitle>Add restock</SheetTitle></SheetHeader>
          <EntryForm kind="restock" date={date} onDone={() => setRestockEntryOpen(false)} />
        </SheetContent>
      </Sheet>
    </div>
  );
}
