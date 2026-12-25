import type { Product, Catalog } from "./queries";
import type { ImportedOrderRow } from "./returnsAnalysis";
import { resolveStockSize, sizeKey } from "./inventory";
import { project, type ForecastGroup as Group } from "./demandModels";
export { weeklyRate, checkTotals, methods, demandTrend, type Projection, type Scenario } from "./demandModels";
type Series = Group["sizes"][number];
type Window = { start:string; end:string };

const DAY = 86_400_000;
const asDay = (s: string) => Date.parse(s + "T00:00:00Z") / DAY;
const iso = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
const sum = (xs: number[]) => xs.reduce((total, x) => total + x, 0);
const skuKey = (sku: string) => sku.trim().toLowerCase();
export type Horizon = "week" | "7" | "14" | "28";

export function forecastPeriod(today: string, horizon: Horizon) {
  // Today is the business date in India. UTC is used only for calendar arithmetic.
  const day = asDay(today);
  const start = day + (horizon === "week" ? 7 - (day + 3) % 7 : 1);
  const days = horizon === "week" ? 7 : Number(horizon);
  return { start:iso(start), end:iso(start + days - 1), days };
}

// Units needed for fulfilment. A shipped order consumes units even when it later
// comes back. Inventory only increases once the team records a restock.
const included = new Set(["DELIVERED","SHIPPED","DOORSTEPEXCHANGED","READYTOSHIP","PENDING",
  "RTOCOMPLETE","RTOLOCKED","RTOINITIATED","RTOOFD","RTODELIVERYFAILED","LOST",
  "DISPATCHED","INTRANSIT","OUTFORDELIVERY","RETURNED","EXCHANGED","ACCEPTED","CONFIRMED"]);
const excluded = new Set(["CANCELLED","CANCELED","HOLD","ONHOLD","REJECTED"]);

// Only the transport changes. Both formats feed the same weekly model and size mapping.
export type DemandSummary = {
  total:number; invalid:number; dates:string[];
  rows:[date:string,sku:string|null,size:string|null,status:string,count:number,qty:number|null][];
};

export function forecastDemand(orders:ImportedOrderRow[] | DemandSummary, products:Product[], catalogs:Catalog[],
  today:string, horizon:Horizon="week", includeLast=false) {
  const period = forecastPeriod(today,horizon);
  const now = asDay(today);
  let invalid = 0, duplicates = 0, orderCount = 0;
  const dates = new Set<number>();
  type Entry = Pick<ImportedOrderRow, "sku"|"size"|"status"|"qty">;
  const dated:{order:Entry;day:number;count:number}[] = [];
  if (Array.isArray(orders)) {
    const unique = new Map<string,ImportedOrderRow>();
    for(const o of orders){
      const id=o.sub_order_no?.trim();
      if(!id){invalid++;continue;}
      if(unique.has(id)) duplicates++;
      unique.set(id,o);
    }
    orderCount=unique.size;
    for(const order of unique.values()){
      const day=asDay(order.order_date ?? "");
      if(!Number.isInteger(day) || iso(day)!==order.order_date || day>now){invalid++;continue;}
      dates.add(day);
      dated.push({order,day,count:1});
    }
  } else {
    orderCount=orders.total;
    invalid=orders.invalid;
    for (const date of orders.dates) dates.add(asDay(date));
    for (const [date,sku,size,status,count,qty] of orders.rows) {
      dated.push({order:{sku,size,status,qty},day:asDay(date),count});
    }
  }
  const known = [...dates].sort((a,b)=>b-a);
  const latest = known[0];
  // The newest export day can be cut off mid-shift. Never include today.
  const cutoff = Math.min(now-1,latest-(includeLast?0:1));
  const past = known.filter(d=>d<=cutoff);
  let run = 0, end:number|undefined;
  for(let i=0;i<past.length;i++){
    run = i && past[i]===past[i-1]-1 ? run+1 : 1;
    if(run===7){end=past[i-6];break;}
  }
  const windows:Window[] = [];
  if(end!=null) {
    let cursor=end;
    while(windows.length<12 && Array.from({length:7},(_,i)=>dates.has(cursor-i)).every(Boolean)){
      windows.unshift({start:iso(cursor-6),end:iso(cursor)});
      cursor-=7;
    }
  }
  const from = windows.length ? asDay(windows[0].start) : Infinity;
  const gaps = past.flatMap((day,i)=>i && past[i-1]>day+1 ?
    [{start:iso(day+1),end:iso(past[i-1]-1)}] : []);
  const series = (id:string,label:string,stock:number|null):Series =>
    ({id,label,stock,first:Infinity,weeks:Array(windows.length).fill(0)});
  const linked:Group[] = products.map(p=>({id:p.id,name:p.name.trim(),linked:true,
    skus:catalogs.filter(c=>c.product_id===p.id).map(c=>c.sku).filter(Boolean),
    sizes:p.product_sizes.map(s=>series(s.id,s.size_label,s.stock_qty))}));
  const inventory = new Map(linked.map(g=>[g.id,new Map(g.sizes.map(s=>[s.id,s]))]));
  const bySku = new Map<string,Catalog|null>();
  for(const c of catalogs){
    const key=skuKey(c.sku ?? "");
    if(key) bySku.set(key,bySku.has(key)?null:c);
  }
  const unresolved = new Map<string,Group>();
  const unknownStatuses = new Map<string,number>();
  let cancelled=0, held=0, mappedUnits=0, unmappedUnits=0, ignoredRecent=0;
  for (const {order:o,day,count} of dated) {
    if(end==null || day>end){ignoredRecent+=count;continue;}
    const active = day>=from;
    const status = (o.status??"").toUpperCase().replace(/[^A-Z]/g,"");
    if(excluded.has(status)) {
      if(active) { if(status.includes("HOLD")) held+=count; else cancelled+=count; }
      continue;
    }
    if(!included.has(status)) {
      const label = o.status || "Unknown";
      if(active) unknownStatuses.set(label,(unknownStatuses.get(label)??0)+count);
      continue;
    }
    if(!Number.isSafeInteger(o.qty) || o.qty<=0){if(active) invalid+=count;continue;}
    const sku = o.sku?.trim() || "";
    const label = o.size?.trim() || "";
    const catalog = bySku.get(skuKey(sku));
    const size = catalog && label ? resolveStockSize(catalog,label) : undefined;
    let target = size && inventory.get(catalog.product_id)?.get(size.id);
    if (!target) {
      if(!active) continue;
      const key=skuKey(sku);
      let group=unresolved.get(key);
      if(!group) {
        group={id:"sku-"+key,name:sku||"Missing SKU",skus:[sku],sizes:[],linked:false,
          issue:catalog===null?"Duplicate SKU":!catalog?.product_id?"Link product":"Map size"};
        unresolved.set(key,group);
      }
      const id=sizeKey(label);
      target=group.sizes.find(s=>s.id===id);
      if(!target){target=series(id,label||"Missing size",null);group.sizes.push(target);}
      unmappedUnits+=o.qty;
    } else if(active) mappedUnits+=o.qty;
    target.first=Math.min(target.first,day);
    if(active) target.weeks[Math.floor((day-from)/7)]+=o.qty;
  }
  const projectAll=(groups:Group[])=>groups.map(g=>project(g,windows,period.days,end!=null && now-1-end>2))
    .sort((a,b)=>(b.demand??-1)-(a.demand??-1) || a.name.localeCompare(b.name));
  return {
    period, windows, products:projectAll(linked), unresolved:projectAll([...unresolved.values()]),
    latest:latest!=null ? iso(latest) : null, lag:end!=null ? now-1-end : null,
    cutoff:end!=null ? iso(end):null, gaps, invalid, duplicates, ignoredRecent,
    unknownStatuses:[...unknownStatuses], held, cancelled, mappedUnits, unmappedUnits,
    orderCount,
  };
}

export type DemandReport = ReturnType<typeof forecastDemand>;

// Do this before clamping the size's gap: stock may already cover part of the extra units.
export function productionNeed(forecast:number|null,stock:number|null,extra="",incoming="") {
  const add=Number(extra), due=Number(incoming);
  if(forecast==null || stock==null || !Number.isSafeInteger(add) || !Number.isSafeInteger(due)
      || add<0 || due<0 || !Number.isSafeInteger(forecast+add)) return null;
  return Math.max(0,forecast+add-stock-due);
}
