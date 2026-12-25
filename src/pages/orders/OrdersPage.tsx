import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ShoppingBag, Plus, Calendar, FileText, FileSpreadsheet, Loader2 } from "lucide-react";
import { dailyOrdersQuery } from "@/lib/queries";
import { StatCard } from "@/components/StatCard";
import { OrderRow } from "@/components/OrderRestockRow";
import { EntryForm } from "@/components/EntryForm";
import { toast } from "sonner";
import { parseLabelPdf, parseManifestPdf, type ParsedRow } from "@/lib/parseOrdersPdf";
import { OrderImportReview } from "@/components/OrderImportReview";

import { indiaDate as today } from "@/lib/utils";

export default function OrdersPage() {
  const [date, setDate] = useState(today());
  const [dailyEntryOpen, setDailyEntryOpen] = useState(false);
  const { data: orders = [] } = useQuery(dailyOrdersQuery(date));
  const [parsing, setParsing] = useState<null | "label" | "manifest">(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewRows, setReviewRows] = useState<ParsedRow[]>([]);
  const [reviewSource, setReviewSource] = useState<"label" | "manifest">("label");
  const labelInputRef = useRef<HTMLInputElement>(null);
  const manifestInputRef = useRef<HTMLInputElement>(null);

  const handleImport = async (file: File, kind: "label" | "manifest") => {
    setParsing(kind);
    try {
      const rows = kind === "label" ? await parseLabelPdf(file) : await parseManifestPdf(file);
      if (rows.length === 0) { toast.error("No orders detected in the PDF"); return; }
      setReviewRows(rows); setReviewSource(kind); setReviewOpen(true);
    } catch (e: any) {
      toast.error("Parse failed: " + (e.message ?? "Unknown"));
    } finally { setParsing(null); }
  };

  const totalUnits = orders.reduce((s, o) => s + (o.daily_order_items ?? []).reduce((a, i) => a + i.qty, 0), 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        <StatCard label="Entries" value={orders.length} tone="from-primary/15 to-primary/5" />
        <StatCard label="Units packed" value={totalUnits} tone="from-destructive/15 to-destructive/5" />
      </div>

      <div className="rounded-2xl border border-border bg-card p-3 shadow-surface">
        <Label className="flex items-center gap-1.5 text-xs text-muted-foreground"><Calendar className="h-3.5 w-3.5" /> Order date</Label>
        <div className="mt-1.5 flex items-center gap-2">
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="flex-1" />
          <Button variant="outline" size="sm" onClick={() => setDate(today())}>Today</Button>
        </div>
      </div>

      <Button type="button" className="w-full" size="lg" onClick={() => setDailyEntryOpen(true)}><Plus className="mr-1.5 h-4 w-4" /> Add order entry</Button>

      <div className="grid grid-cols-2 gap-2">
        <input ref={labelInputRef} type="file" accept="application/pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (labelInputRef.current) labelInputRef.current.value = ""; if (f) handleImport(f, "label"); }} />
        <input ref={manifestInputRef} type="file" accept="application/pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (manifestInputRef.current) manifestInputRef.current.value = ""; if (f) handleImport(f, "manifest"); }} />
        <Button variant="outline" size="sm" disabled={parsing !== null} onClick={() => labelInputRef.current?.click()}>
          {parsing === "label" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <FileText className="mr-1.5 h-3.5 w-3.5" />} Upload label PDF
        </Button>
        <Button variant="outline" size="sm" disabled={parsing !== null} onClick={() => manifestInputRef.current?.click()}>
          {parsing === "manifest" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="mr-1.5 h-3.5 w-3.5" />} Upload manifest PDF
        </Button>
      </div>

      {orders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center">
          <ShoppingBag className="mx-auto h-8 w-8 text-muted-foreground/50" />
          <p className="mt-2 text-sm font-medium">No orders for this date</p>
          <p className="text-xs text-muted-foreground">Add an entry to start deducting stock.</p>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{orders.length} {orders.length === 1 ? "entry" : "entries"}</div>
          {orders.map((o) => <OrderRow key={o.id} entry={o} kind="daily" />)}
        </div>
      )}

      <Sheet open={dailyEntryOpen} onOpenChange={setDailyEntryOpen}>
        <SheetContent side="bottom">
          <SheetHeader><SheetTitle>Add daily order</SheetTitle></SheetHeader>
          <EntryForm kind="daily" date={date} onDone={() => setDailyEntryOpen(false)} />
        </SheetContent>
      </Sheet>

      {reviewOpen && <OrderImportReview date={date} open={reviewOpen} onOpenChange={setReviewOpen} rows={reviewRows} source={reviewSource} />}
    </div>
  );
}
