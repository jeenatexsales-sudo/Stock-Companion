import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowDownLeft, ArrowUpRight, Boxes, ChevronDown, ChevronsDownUp, ChevronsUpDown, History,
  ListTree, Package, RefreshCw, Search, Store, Warehouse, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { formatMoney, indiaDate } from "@/lib/utils";
import { dailyOrdersQuery, productsQuery, restocksQuery, type Product } from "@/lib/queries";
import { unitCost, transferLimit, type TransferAction } from "@/lib/inventory";
import { activityBySize, inventoryView, type StockFilter, type StockGroup } from "./inventoryView";
import { UndoHistorySheet } from "@/components/UndoHistorySheet";
import { useStockAdvice } from "@/hooks/use-stock-advice";
import { TransferForm } from "./StockTransfers";
import { StockDetails } from "./StockDetails";
import "./stock.css";

const qty = (n:number) => n.toLocaleString("en-IN");
type Activity = { restocks: boolean; orders: boolean };
type Edit = { product: Product; action: TransferAction };

export function StockBalances() {
  const [today, setToday] = useState(indiaDate);
  useEffect(() => {
    const refreshDate = () => setToday(indiaDate());
    const timer = window.setInterval(refreshDate, 30000);
    window.addEventListener("focus", refreshDate);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refreshDate); };
  }, []);
  const advice=useStockAdvice(today);
  const stock = useQuery(productsQuery());
  const orders = useQuery({...dailyOrdersQuery(today),refetchInterval:30000});
  const restocks = useQuery({...restocksQuery(today),refetchInterval:30000});
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<StockFilter>("all");
  const [expanded, setExpanded] = useState<string[] | null>(null);
  const [history, setHistory] = useState(false);
  const [editing, setEditing] = useState<Edit | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  if (stock.isPending) return <p className="py-10 text-center text-sm text-muted-foreground">Loading inventory…</p>;
  if (stock.isError && !stock.data) return <div className="p-4 text-sm">Could not load inventory. <Button variant="outline" onClick={()=>stock.refetch()}>Retry</Button></div>;

  const products = stock.data ?? [];
  const restocked = activityBySize((restocks.data ?? []).flatMap(r => r.restock_items ?? []));
  const packed = activityBySize((orders.data ?? []).flatMap(o => o.daily_order_items ?? []));
  const activity = {restocks: restocks.isSuccess, orders: orders.isSuccess};
  const {split, visible, totals, sizeCount, low, out, review} = inventoryView(products, search, filter, restocked, packed,advice.rows);
  const filtered = !!search.trim() || filter !== "all";
  const first = visible[0];
  const toCheck = visible.filter(group => group.totals.review > 0);
  const ids = visible.map(g => g.product.id);
  const open = expanded ?? (filtered ? ids : first ? [first.product.id] : []);
  const allOpen = ids.every(id => open.includes(id));
  const details = products.find(p => p.id === detailsId);
  const refresh = () => { setToday(indiaDate()); void stock.refetch(); void orders.refetch(); void restocks.refetch(); };
  const clear = () => { setSearch(""); setFilter("all"); setExpanded(null); };

  return <div className="stock-view">
    <section aria-label="Inventory summary" className="stock-summary">
      <div className="stock-metrics">
        <Metric title="Total stock" amount={totals.total} value={totals.value} icon={Boxes} tone="total" />
        {split ? <>
          <Metric title="Not uploaded" amount={totals.pending} value={totals.pendingValue} icon={Warehouse} tone="pending"/>
          <Metric title="Uploaded" amount={totals.uploaded} value={totals.uploadedValue} icon={Store} tone="uploaded"/>
        </> : <>
          <Metric title="Restocked today" amount={activity.restocks ? totals.restocked : null} icon={ArrowDownLeft} tone="uploaded"/>
          <Metric title="Packed today" amount={activity.orders ? totals.packed : null} icon={Package} tone="pending"/>
        </>}
      </div>
      {split && <div className="stock-today">
        <span>Today</span>
        <span><ArrowDownLeft size={16} className="text-emerald-700"/><b>{activity.restocks ? qty(totals.restocked) : "—"}</b> restocked</span>
        <span><ArrowUpRight size={16} className="text-blue-700"/><b>{activity.orders ? qty(totals.packed) : "—"}</b> packed</span>
        <div className="ml-auto hidden text-xs sm:block">{filtered ? "Filtered stock" : "Inventory"} · {visible.length} {visible.length === 1 ? "product" : "products"} · {sizeCount} {sizeCount === 1 ? "size" : "sizes"}</div>
      </div>}
      {totals.incomplete>0 && <p className="px-3 py-2 text-xs text-indigo-900">Partial value · {qty(totals.incomplete)} of {qty(totals.total)} units have missing or zero costs. Check product and packing costs.</p>}
      {totals.held>0 && <p className="px-3 py-2 text-xs text-indigo-900">{qty(totals.held)} units awaiting verification in Product details.</p>}
      {advice.error && <p className="px-3 py-2 text-xs">Demand unavailable. Low stock uses the two-unit threshold.</p>}
      {totals.review > 0 && <div className="stock-review">
        <span>Not uploaded includes {qty(totals.review)} {totals.review === 1 ? "unit" : "units"} to verify.</span>
        <button onClick={()=>{
          if (toCheck.length === 1) setEditing({product:toCheck[0].product,action:"opening"});
          else { setFilter("review"); setExpanded(null); }
        }}>Review <ArrowUpRight size={15}/></button>
      </div>}
    </section>
    {(stock.isError || orders.isError || restocks.isError) && <p role="alert" className="text-sm text-red-800">
      {stock.isError ? "Stock may be out of date." : "Some of today’s activity is unavailable."} <button className="underline" onClick={refresh}>Retry</button>
    </p>}
    <div className="stock-tools">
      <div className="relative min-w-0 flex-1">
        <Search size={17} className="absolute left-3 top-3 text-slate-500" />
        <Input type="text" aria-label="Search product or SKU" placeholder="Search product or SKU" className="px-9"
          value={search} onChange={e=>{setSearch(e.target.value);setExpanded(null);}} />
        {search && <button aria-label="Clear search" className="absolute right-0 top-0 grid h-10 w-9 place-items-center" onClick={()=>{setSearch("");setExpanded(null);}}><X size={16}/></button>}
      </div>
      <Select aria-label="Filter stock by size" value={filter} onChange={e=>{setFilter(e.target.value as StockFilter);setExpanded(null);}}>
        <option value="all">All stock</option>
        {split && <option value="pending">Not uploaded</option>}
        {split && <option value="uploaded">Uploaded</option>}
        <option value="low">Low stock ({low})</option>
        <option value="out">Out of stock ({out})</option>
        {(review > 0 || filter === "review") && <option value="review">To review ({review})</option>}
      </Select>
      {split && <Button variant="outline" aria-label="Transfer history" title="Transfer history" onClick={()=>setHistory(true)}>
        <History size={17}/><span className="stock-tools-label">Transfers</span>
      </Button>}
      <Button variant="outline" aria-label="Refresh inventory" title="Refresh inventory" onClick={refresh}>
        <RefreshCw size={16} className={stock.isFetching ? "animate-spin" : ""}/>
      </Button>
    </div>
    <div className="stock-caption">
      <h2>{filtered ? sizeCount + (sizeCount === 1 ? " matching size" : " matching sizes") : "Stock by size"}</h2>
      {filtered && <button className="touch-target text-xs font-medium text-blue-800 underline underline-offset-2" onClick={clear}>Clear filters</button>}
      {visible.length>1 && <button className="touch-target ml-auto flex items-center gap-1 py-1 text-xs font-medium text-slate-600 hover:text-slate-950" onClick={()=>setExpanded(allOpen ? [] : ids)}>
        {allOpen ? <ChevronsDownUp size={16}/> : <ChevronsUpDown size={16}/>}{allOpen ? "Collapse all" : "Expand all"}
      </button>}
    </div>
    {!visible.length && <div className="rounded-xl border border-dashed p-7 text-center text-sm text-slate-600">
      {products.length ? "No sizes match your search or filter." : "Add your first product in Products to start tracking stock."}
    </div>}
    {visible.map(g => <ProductStock key={g.product.id} group={g} split={split} activity={activity}
      expanded={open.includes(g.product.id)}
      toggle={()=>setExpanded(open.includes(g.product.id) ? open.filter(id=>id!==g.product.id) : [...open,g.product.id])}
      onEdit={action=>setEditing({product:g.product,action})} onDetails={()=>setDetailsId(g.product.id)} />)}
    {details && <StockDetails product={details} orders={activity.orders ? orders.data : undefined}
      restocks={activity.restocks ? restocks.data : undefined} close={()=>setDetailsId(null)}/>}
    {editing && <TransferForm {...editing} close={()=>setEditing(null)}/>}
    {history && <UndoHistorySheet transfers open onOpenChange={setHistory}/>}
  </div>;
}

function Metric({title,amount,value,icon:Icon,tone}: {
  title:string; amount:number|null; value?:number; icon:typeof Boxes; tone:string;
}) {
  return <div className={"stock-metric stock-" + tone}>
    <div className="stock-metric-label"><Icon size={17}/> {title}</div>
    <div className="stock-metric-numbers">
      <div className="stock-amount">{amount == null ? "—" : qty(amount)}</div>
      {value != null && <div className="stock-value">{formatMoney(value)}</div>}
    </div>
  </div>;
}

function ProductStock({group,split,activity,expanded,toggle,onEdit,onDetails}: {
  group:StockGroup; split:boolean; activity:Activity; expanded:boolean;
  toggle:()=>void; onEdit:(action:TransferAction)=>void; onDetails:()=>void;
}) {
  const {product,rows,totals} = group;
  const partial = rows.length < product.product_sizes.length;
  const extraSkus = (product.catalogs?.length ?? 0) - 1;
  const can = (action:TransferAction) => rows.some(r => transferLimit(r.size,action)>0);
  const primary = can("opening") ? "opening" : can("upload") ? "upload" : null;
  const region = "stock-" + product.id;
  return <section className="stock-product" aria-label={product.name}>
    <div className="stock-product-head">
      <button className="stock-product-toggle" aria-expanded={expanded} aria-controls={region} onClick={toggle}>
        <ChevronDown className={expanded ? "" : "-rotate-90"} size={17}/>
        {product.image_url ? <img alt="" src={product.image_url}/> : <span className="stock-thumb"><Package size={20}/></span>}
        <div className="min-w-0 flex-1 text-left">
          <h3>{product.name}</h3>
          <div className="stock-sku">{group.displaySku ?? "No catalog linked"}{extraSkus > 0 ? " + " + extraSkus + " more" : ""}</div>
        </div>
        <div className="stock-head-total">
          <b>{qty(totals.total)} {totals.total===1?"unit":"units"}</b>
          <span>{formatMoney(totals.value)}</span>
        </div>
      </button>
      {primary && expanded && <Button size="sm" className="stock-primary" onClick={()=>onEdit(primary)}>
        {primary==="opening" ? "Check stock" : <>Record upload <ArrowUpRight size={15}/></>}
      </Button>}
    </div>
    {!expanded && split && <div className="stock-folded">
      <span className="stock-pending">Not uploaded <b>{qty(totals.pending)}</b></span>
      <span className="stock-uploaded">Uploaded <b>{qty(totals.uploaded)}</b></span>
    </div>}
    <div id={region} hidden={!expanded}>
      {rows.length ? <table className="stock-table" aria-label={product.name+" stock by size"}>
        <thead><tr>
          <th scope="col">Size</th>
          {split && <><th scope="col" className="stock-pending">Not uploaded</th><th scope="col" className="stock-uploaded">Uploaded</th></>}
          <th scope="col">Total</th>
          <th scope="col" className="stock-movement">Restocked <span>today</span></th>
          <th scope="col" className="stock-movement">Packed <span>today</span></th>
          <th scope="col" className="stock-cost">Unit cost</th>
          <th scope="col" className={split ? "stock-price" : ""}><span>Stock </span>value</th>
        </tr></thead>
        <tbody>
          {rows.map(row => <tr key={row.size.id}>
            <th scope="row"><span>{row.size.size_label}</span>
              {(row.low || !row.total) && <span title={row.total ? row.advice?.forecast!=null ? "Below forecast coverage" : "Only 1–2 units left" : "Out of stock"} className={row.total ? "stock-low" : "stock-out"}>{row.total ? "Low" : "Out"}</span>}
            </th>
            <StockCells row={row} split={split} activity={activity}/>
          </tr>)}
        </tbody>
        <tfoot><tr>
          <th scope="row">{partial ? "Shown" : "Total"}</th>
          <StockCells row={totals} split={split} activity={activity}/>
        </tr></tfoot>
      </table> : <p className="px-4 pb-4 text-sm text-slate-500">No sizes added yet.</p>}
      <div className="stock-product-foot">
        <button onClick={onDetails}><ListTree size={16}/>Product details{totals.held>0 && <> · Verify {totals.held}</>}</button>
        {can("unlist") && <button className="ml-auto" onClick={()=>onEdit("unlist")}>Move back</button>}
        {primary === "opening" && can("upload") && <button onClick={()=>onEdit("upload")}>Record upload</button>}
      </div>
    </div>
  </section>;
}

function StockCells({row,split,activity}: {
  row: StockGroup["totals"] | StockGroup["rows"][number]; split:boolean; activity:Activity;
}) {
  return <>
    {split && <>
      <td className="stock-pending">{qty(row.pending)}</td>
      <td className="stock-uploaded">{qty(row.uploaded)}</td>
    </>}
    <td className="font-bold">{qty(row.total)}</td>
    <td className="stock-movement">{activity.restocks ? qty(row.restocked) : "—"}</td>
    <td className="stock-movement">{activity.orders ? qty(row.packed) : "—"}</td>
    <td className="stock-cost">{"size" in row ? formatMoney(unitCost(row.size)) : ""}</td>
    <td className={split ? "stock-price" : ""}>{formatMoney(row.value)}</td>
  </>;
}
