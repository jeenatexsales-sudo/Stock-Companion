import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { SkuPicker } from "@/components/SkuPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { lotNumber } from "@/lib/stockReview";
import { indiaDate } from "@/lib/utils";
import { lotReconciliationQuery, catalogsQuery, productsQuery, RESTOCK_REASONS, type RestockReason } from "@/lib/queries";
import { availableToPack, notUploaded, splitEnabled } from "@/lib/inventory";
import { postStock, refreshStock, restockProduct } from "@/lib/stockActions";
import { toast } from "sonner";

export function EntryForm({ kind, date, onDone }: { kind: "daily" | "restock"; date: string; onDone: () => void }) {
  const qc = useQueryClient();
  const { data: catalogs = [] } = useQuery({ ...catalogsQuery(), enabled: kind === "daily" });
  const { data: products = [] } = useQuery({ ...productsQuery(), enabled: kind === "restock" });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [qtyMap, setQtyMap] = useState<Record<string, number>>({});
  const [request] = useState(() => crypto.randomUUID());
  const [note, setNote] = useState("");
  const [entryDate, setEntryDate] = useState(date);
  const [reason, setReason] = useState<RestockReason>("new_production");
  const [lotNo, setLotNo] = useState(()=>lotNumber(date));
  const [ref,setRef]=useState("");
  const [external,setExternal]=useState(false);
  const [repeat,setRepeat]=useState(false);
  const production=reason==="new_production";
  const lots=useQuery({...lotReconciliationQuery(),enabled:kind==="restock" && production});
  const options=(lots.data??[]).filter(r=>!r.missingLot && r.productId===selectedId && r.planStatus && (r.producedQty??r.plannedQty)>r.restockedQty);
  const matching=options.filter(r=>r.lotNo.trim().toUpperCase()===lotNo.trim().toUpperCase());

  const catalog = kind === "daily" ? catalogs.find((c) => c.id === selectedId) : undefined;
  const product = kind === "restock" ? products.find((p) => p.id === selectedId) : catalog?.product;
  const sizes = product?.product_sizes ?? [];

  const split = sizes.some(splitEnabled);
  const submit = useMutation({
    mutationFn: async () => {
      const items = Object.entries(qtyMap).filter(([, q]) => q > 0).map(([product_size_id, qty]) => ({ product_size_id, qty }));
      if (!selectedId) throw new Error(kind === "restock" ? "Pick a product" : "Pick a catalog SKU");
      if (items.length === 0) throw new Error("Enter at least one quantity");
      if (kind === "restock") {
        if (!product) throw new Error("Select a product");
        const lines = items.map((item) => {
          const size = sizes.find((s) => s.id === item.product_size_id);
          if (!size || !Number.isSafeInteger(item.qty)) throw new Error("Check the size and quantity");
          return { ...item, size_label: size.size_label };
        });
        return restockProduct(request, product.id, entryDate, reason, lines, lotNo, note, production && !matching.length ? lotNo : ref, external, repeat);
      }
      if (!catalog?.product) throw new Error("Select a linked catalog");
      for (const item of items) {
        const size = sizes.find(s => s.id === item.product_size_id);
        if (!size || !Number.isSafeInteger(item.qty)) throw new Error("Check the size and quantity");
        if (size.opening_qty) throw new Error("Review the opening stock in Inventory first");
        if (item.qty > availableToPack(size)) throw new Error("Insufficient stock for " + size.size_label);
      }
      await postStock(request,kind,entryDate,note,[{catalog,items}]);
    },
    onSettled: () => refreshStock(qc),
    onSuccess: () => {
      toast.success(kind === "daily" ? "Order packed · stock deducted" : split ? "Added to Not uploaded" : "Restock added", { description: kind==="restock"?"Verify in Inventory → Product details before uploading.":"Tap History to undo if needed." });
      onDone();
    },
    onError: (e: any) => toast.error(e.message),
  });

  return (
    <form className="mt-4 space-y-4" onSubmit={(e) => { e.preventDefault(); submit.mutate(); }}>
      <div className="space-y-1.5">
        <Label>Date</Label>
        <Input required type="date" max={indiaDate()} value={entryDate} onChange={(e) => setEntryDate(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label>{kind === "restock" ? "Product" : "Catalog (SKU)"}</Label>
        <SkuPicker {...(kind === "restock" ? { products } : { catalogs:catalogs.filter(c=>!c.product?.archived_at) })}
          value={selectedId} onChange={(id) => { setSelectedId(id); setQtyMap({}); setRef("");setExternal(false);setRepeat(false);setLotNo(lotNumber(entryDate)); }} />
      </div>
      {kind === "restock" && (
        <div className="space-y-1.5">
          <Label>Reason for restock</Label>
          <Select required value={reason} onChange={(e) => {setReason(e.target.value as RestockReason);setExternal(false);setRef("");setRepeat(false);}}>
            <option value="" disabled>Select a reason…</option>
            {RESTOCK_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </Select>
        </div>
      )}
      {kind === "restock" && reason === "new_production" && (
        <div className="space-y-1.5">
          <Label>Lot no.</Label>
          {options.length>0 && <Select aria-label="Production lot" value={matching[0]?.lotNo??""} onChange={e=>{setLotNo(e.target.value||lotNumber(entryDate));setRef("");setRepeat(false);}}>
            <option value="">Separate production lot</option>
            {[...new Set(options.map(r=>r.lotNo))].map(l=><option key={l}>{l}</option>)}
          </Select>}
          <Input required value={lotNo} onChange={e=>{setLotNo(e.target.value);setRepeat(false);}}/>
          {lots.isError && <p role="alert" className="text-xs">Could not check production lots. Refresh before receiving.</p>}
          {matching.length>0 ? <>
            <p className="text-xs text-muted-foreground">Remaining · {matching.map(r=>r.sizeLabel+" × "+((r.producedQty??r.plannedQty)-r.restockedQty)).join(" · ")}</p>
            <Input required aria-label="Delivery reference" placeholder="Delivery reference for this lot" value={ref} onChange={e=>setRef(e.target.value)}/>
          </> : <p className="text-[11px] text-muted-foreground">Use the plan’s lot for planned production. Each separate lot can be received once.</p>}
          {submit.error?.message.includes("Similar receipt") && <label className="block text-xs"><input type="checkbox" checked={repeat} onChange={e=>setRepeat(e.target.checked)}/> I checked history and this is a separate delivery.</label>}
        </div>
      )}
      {kind==="restock" && !production && <div className="space-y-1.5">
        <Label>Original sub-order number</Label>
        <Input required value={ref} onChange={e=>{setRef(e.target.value);setExternal(false);}} placeholder="One sub-order and size per receipt"/>
        {submit.error?.message.includes("original deduction") && <label className="block text-xs">
          <input type="checkbox" checked={external} onChange={e=>setExternal(e.target.checked)}/> I checked the external order and confirmed these units were deducted.
        </label>}
      </div>}
      {(kind === "restock" ? product : catalog) && (
        <div className="space-y-2 rounded-xl border border-border bg-accent/30 p-3">
          <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {!split ? "Quantity per size" : kind === "daily" ? "Pack from Uploaded" : "Add to Not uploaded"}
          </div>
          {sizes.length === 0 && <p className="text-sm text-muted-foreground">The linked product has no sizes yet.</p>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {sizes.map((s) => {
              const v = qtyMap[s.id] ?? 0;
              const stock = kind === "daily" ? availableToPack(s) : split ? notUploaded(s) : s.stock_qty;
              const overflow = kind === "daily" && v > stock;
              return (
                <label key={s.id} className="rounded-lg border border-border bg-card p-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold">{s.size_label}</span>
                    <span className="text-[10px] text-muted-foreground">{!split ? "Stock" : kind === "daily" ? "Uploaded" : "Not uploaded"} {stock}</span>
                  </div>
                  <Input type="number" inputMode="numeric" min={0} step={1} max={kind === "daily" ? stock : undefined}
                    disabled={kind==="daily" && (!!s.opening_qty || stock===0)} placeholder="0" value={v || ""}
                    onChange={(e) => setQtyMap((m) => ({ ...m, [s.id]: Number(e.target.value) }))}
                    className={`mt-1 h-9 ${overflow ? "border-destructive" : ""}`} />
                  {kind==="daily" && !!s.opening_qty && <p className="mt-1 text-[10px] text-destructive">Review in Inventory first</p>}
                  {overflow && <p className="mt-1 text-[10px] text-destructive">Exceeds available units</p>}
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
      <Button type="submit" className="w-full" size="lg" disabled={submit.isPending || (kind==="restock" && production && !lots.isSuccess)}>
        {submit.isPending ? "Saving…" : kind === "daily" ? split ? "Pack from Uploaded" : "Save & deduct stock" : split ? "Save to Not uploaded" : "Save & add stock"}
      </Button>
    </form>
  );
}
