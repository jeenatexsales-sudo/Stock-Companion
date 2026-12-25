import { StockControls } from "./StockControls";
import { completeCost } from "@/lib/stockReview";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Tags } from "lucide-react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { formatTimeIST } from "@/lib/utils";
import { catalogsQuery, RESTOCK_REASONS, unitCost, type DailyOrderRow, type Product, type RestockRow } from "@/lib/queries";

const currency = new Intl.NumberFormat("en-IN", {style:"currency",currency:"INR",minimumFractionDigits:0,maximumFractionDigits:2});
const money = (n:number) => currency.format(n);

export function StockDetails({product,orders,restocks,close}:{
  product:Product; orders?:DailyOrderRow[]; restocks?:RestockRow[]; close:()=>void;
}) {
  const catalogs = useQuery(catalogsQuery());
  const linked = catalogs.data?.filter(c => c.product_id === product.id) ?? [];
  const sizes = product.product_sizes;
  const byId = new Map(sizes.map(s => [s.id,s.size_label]));
  const order = new Map(sizes.map((s,i) => [s.id,i]));
  const total = sizes.reduce((sum,s) => sum+s.stock_qty,0);
  const value = sizes.reduce((sum,s) => sum+s.stock_qty*unitCost(s),0);
  const entries = [
    ...(orders ?? []).filter(o => o.product?.id === product.id).map(o => ({
      id:o.id, time:o.created_at, label:"Packed", sku:o.catalog?.sku, sign:"−", lot:null, items:o.daily_order_items,
    })),
    ...(restocks ?? []).filter(r => r.product?.id === product.id).map(r => ({
      id:r.id, time:r.created_at, label:RESTOCK_REASONS.find(t => t.value === r.reason)?.label ?? "Restocked",
      sku:r.catalog?.sku, sign:"+", lot:r.lot_no, items:r.restock_items,
    })),
  ].sort((a,b)=>Date.parse(b.time)-Date.parse(a.time));
  return <Sheet open onOpenChange={close}>
    <SheetContent side="right" className="max-w-[540px] p-4 sm:p-6">
      <SheetTitle className="break-words pr-9">{product.name}</SheetTitle>
      <div className="mt-1 text-sm text-slate-600">All sizes · {total} units · {money(value)}</div>
      <div className="stock-detail">
        <StockControls product={product}/>
        {sizes.some(s=>s.stock_qty && !completeCost(s)) && <p className="mt-2 text-xs text-indigo-900">Partial value · Check costs for {sizes.filter(s=>s.stock_qty && !completeCost(s)).map(s=>s.size_label).join(", ")}.</p>}
        <h3>Stock value by size</h3>
        <table aria-label="Stock value by size">
          <thead><tr><th>Size</th><th>Units</th><th>Unit cost</th><th>Value</th></tr></thead>
          <tbody>{sizes.map(s=><tr key={s.id}>
            <th>{s.size_label}</th><td>{s.stock_qty}</td><td>{money(unitCost(s))}</td><td>{money(unitCost(s)*s.stock_qty)}</td>
          </tr>)}</tbody>
          <tfoot><tr><th>Total</th><td>{total}</td><td/><td>{money(value)}</td></tr></tfoot>
        </table>
        <details>
          <summary>Cost and packing per unit <ChevronDown size={16}/></summary>
          <table aria-label="Unit cost breakdown">
            <thead><tr><th>Size</th><th>Product</th><th>Packing</th><th>Unit cost</th></tr></thead>
            <tbody>{sizes.map(s=><tr key={s.id}>
              <th>{s.size_label}</th><td>{money(s.cost)}</td><td>{money(s.packing_cost)}</td><td>{money(unitCost(s))}</td>
            </tr>)}</tbody>
          </table>
        </details>
        <h3>Today’s orders and restocks <span>IST</span></h3>
        {(!orders || !restocks) ? <p>Waiting for today’s order and restock data.</p>
          : !entries.length ? <p>No restocks or orders for this product today.</p>
          : <ul className="divide-y rounded-xl border bg-card px-3">
            {entries.map(e=> <li key={e.id} className="py-3">
              <div className="flex items-baseline justify-between gap-2 font-medium">
                <span>{e.label}{e.lot && <span className="break-all"> · Lot {e.lot}</span>}</span>
                <span className="shrink-0 text-xs text-slate-600">{formatTimeIST(e.time)}</span>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                {[...e.items].sort((a,b) => (order.get(a.product_size_id) ?? Infinity) - (order.get(b.product_size_id) ?? Infinity)).map(i=><span key={i.id}>{byId.get(i.product_size_id) ?? i.product_sizes?.size_label ?? "Size"} <b>{e.sign}{i.qty}</b></span>)}
                <span className="ml-auto break-all text-xs text-slate-500">{e.sku}</span>
              </div>
            </li>)}
          </ul>}
        <h3>Linked SKUs</h3>
        {catalogs.isError ? <p>Couldn’t load size mappings.</p> : catalogs.isPending ? <p>Loading…</p>
          : !linked.length ? <p>No linked catalogs.</p> : linked.map(c=>
          <details key={c.id}>
            <summary><Tags size={16}/><span className="min-w-0 flex-1 break-words">{c.sku || c.name}</span><span className="shrink-0 text-xs text-slate-600">{c.size_map.length} mapped</span><ChevronDown size={16}/></summary>
            {c.size_map.length ? <table aria-label={"Size mappings for "+c.sku}>
              <thead><tr><th>Meesho size</th><th>Stock size</th></tr></thead>
              <tbody>{c.size_map.map(m=><tr key={m.id}><td>{m.catalog_size_label}</td><th>{byId.get(m.product_size_id) ?? "Check link"}</th></tr>)}</tbody>
            </table> : <p className="px-3 pb-3">No custom size mappings.</p>}
          </details>)}
      </div>
    </SheetContent>
  </Sheet>;
}
