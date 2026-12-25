import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowUpRight, CalendarDays, ChevronDown, Download, FileSpreadsheet, Info, Loader2, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { indiaDate } from "@/lib/utils";
import { catalogsQuery, productsQuery } from "@/lib/queries";
import { demandSummaryQuery } from "@/lib/analyticsQueries";
import { useAuth } from "@/hooks/use-auth";
import { ForecastBreakdown, ValidationSummary, WeekChange } from "./ForecastBreakdown";
import { checkTotals, methods, forecastDemand, type DemandReport, type Projection, type Horizon } from "@/lib/demand";
import { downloadForecast } from "./demandExport";
import ProductionGuide from "./ProductionGuide";
import OrderUpload from "./OrderUpload";
import "./demand.css";

const qty=(n:number|null)=>n==null?"—":n.toLocaleString("en-IN");
const pct=(n:number|null)=>n==null?"—":(100*n).toFixed(1)+"%";
const day=(s:string,year=false)=>new Intl.DateTimeFormat("en-GB",{
  day:"numeric",month:"short",year:year?"numeric":undefined,timeZone:"UTC",
}).format(new Date(s+"T00:00:00Z"));
const interval=(from:string,to:string)=>day(from,from.slice(0,4)!==to.slice(0,4))+" – "+day(to,true);
const matches=(p:Projection,query:string)=>[p.name,...p.skus].some(s=>s.toLowerCase().includes(query));
const sum=(xs:number[])=>xs.reduce((a,b)=>a+b,0);

export default function DemandPage(){
  const [today,setToday]=useState(indiaDate);
  const [period,setPeriod]=useState<Horizon>("week");
  const [completeThrough,setCompleteThrough]=useState("");
  const [q,setQ]=useState("");
  const [scope,setScope]=useState("all");
  const [expanded,setExpanded]=useState<string[]|null>(null);
  useEffect(()=>{
    const refresh=()=>setToday(indiaDate());
    const timer=window.setInterval(refresh,30000);
    window.addEventListener("focus",refresh);
    return ()=>{window.clearInterval(timer);window.removeEventListener("focus",refresh);};
  },[]);
  const {user}=useAuth();
  const orders=useQuery(demandSummaryQuery(user?.id,today,!!completeThrough));
  const products=useQuery(productsQuery());
  const catalogs=useQuery(catalogsQuery());
  const latest=orders.data?.dates[0]??"";
  const includeLast=!!latest && completeThrough===latest && latest<today;
  useEffect(()=>{
    if(orders.data && completeThrough && !includeLast)setCompleteThrough("");
  },[orders.data,completeThrough,includeLast]);
  const report=useMemo(()=>forecastDemand(orders.data??[],products.data??[],catalogs.data??[],today,period,includeLast),
    [orders.data,products.data,catalogs.data,today,period,includeLast]);
  const pending=(!!completeThrough && !includeLast)||orders.isPending||products.isPending||catalogs.isPending;
  if(orders.isError||products.isError||catalogs.isError) return <div className="px-2 py-10 text-center text-sm">
    <p>Couldn’t load the complete order history and product links. Forecast paused.</p>
    <Button className="mt-3" onClick={()=>{void orders.refetch();void products.refetch();void catalogs.refetch();}}>Retry</Button>
  </div>;

  const query=q.trim().toLowerCase();
  const shown=report.products.filter(p=>matches(p,query) &&
    (scope==="all" || (scope==="gap" ? p.gap>0 :
      scope==="up" ? p.trend?.change>0 : scope==="down" ? p.trend?.change<0 :
      scope==="risk" ? p.sizes.some(s=>s.confidence==="Low") : p.limited || p.demand==null)));
  const issues=report.unresolved.filter(p=>matches(p,query));
  const ids=shown.map(p=>p.id);
  const open=expanded??ids.slice(0,1);
  const allOpen=ids.every(id=>open.includes(id));
  const ready=report.windows.length>0;
  const filtered=query || scope!=="all";
  const clear=()=>{setQ("");setScope("all");setExpanded(null);};
  const last=report.windows[report.windows.length-1];
  const start=report.windows[Math.max(0,report.windows.length-4)];
  return <div className="demand">
    <div className="dm-heading">
      <div>
        <h2>{period==="week"?"Next week’s demand":"Demand forecast"}</h2>
        <p><CalendarDays size={15}/>{interval(report.period.start,report.period.end)} · IST</p>
      </div>
      <div className="dm-actions">
        <Select aria-label="Forecast period" value={period} onChange={e=>setPeriod(e.target.value as Horizon)}>
          <option value="week">Next week</option>
          <option value="7">Next 7 days</option>
          <option value="14">Next 14 days</option>
          <option value="28">Next 28 days</option>
        </Select>
        <OrderUpload/>
      </div>
    </div>
    {pending ? <div className="dm-empty"><Loader2 className="mx-auto mb-3 animate-spin"/>Reading orders and matching stock sizes…</div>
    : !orders.data.total ? <div className="dm-empty">
      <FileSpreadsheet size={30} className="mx-auto mb-3 text-blue-700"/>
      <h3>Upload your Meesho Orders CSV</h3>
      <p>Orders imported here or in Returns are shared. Start with at least one full week, ideally four or more. Upload complete, consecutive days for every SKU.</p>
    </div> : <>
      <div className="dm-source">
        <div>
          <span>{qty(report.orderCount)} sub-orders shared with Returns</span>
          {ready && <span>Forecast uses {interval(start.start,last.end)}</span>}
        </div>
        <Method report={report} today={today} includeLast={includeLast} toggle={()=>setCompleteThrough(includeLast?"":latest)}/>
      </div>
      {!ready ? <div className="dm-empty">
        <h3>More consecutive days needed</h3>
        <p>Upload at least seven consecutive order dates. The newest day is excluded in case the sheet is partial. If it’s complete, select it in Forecast settings.</p>
      </div> : <>
        {(report.lag>2 || report.invalid>0 || report.unknownStatuses.length>0) && <div className="dm-alert">
          <AlertTriangle size={17}/>
          <div>
            {report.lag>2 && <p><b>{report.lag} recent days missing from the forecast.</b> Orders through {day(report.cutoff)} were used. Update the sheets before setting production quantities.</p>}
            {(report.invalid>0 || report.unknownStatuses.length>0) && <p>Some rows were excluded. Check dates, quantities and statuses in Forecast settings.</p>}
          </div>
        </div>}
        <div className="dm-tools">
          <div className="relative min-w-0 flex-1"><Search className="absolute left-3 top-3 text-slate-500" size={16}/>
            <Input aria-label="Search forecast" placeholder="Search product or SKU" value={q} className="px-9" onChange={e=>{setQ(e.target.value);setExpanded(null);}}/>
            {q && <button className="absolute right-2 top-2 p-1" aria-label="Clear search" onClick={()=>setQ("")}><X size={16}/></button>}
          </div>
          <Select aria-label="Product filter" value={scope} onChange={e=>{setScope(e.target.value);setExpanded(null);}}>
            <option value="all">All products</option><option value="gap">Stock gap</option><option value="limited">Limited history</option>
            <option value="up">Growing demand</option><option value="down">Falling demand</option>
            <option value="risk">Low confidence sizes</option>
          </Select>
          <Button variant="outline" disabled={!shown.length && (!issues.length || scope!=="all")}
            onClick={()=>downloadForecast(report,scope==="all"?[...shown,...issues]:shown)}><Download size={16}/>CSV</Button>
        </div>
        {!!shown.length && <Summary report={report} shown={shown} filtered={!!filtered}/>}
        {scope==="all" && !!issues.length && <Unlinked report={report} issues={issues}/>}
        <div className="dm-caption"><h3>Demand by stock size</h3>
          {filtered && <button onClick={clear}>Clear filters</button>}
          {ids.length>1 && <button className="ml-auto" onClick={()=>setExpanded(allOpen?[]:ids)}>{allOpen?"Collapse all":"Expand all"}</button>}
        </div>
        {!shown.length && <div className="dm-empty">{filtered?"No matching inventory products.":"Link your catalog SKUs to inventory products to forecast physical sizes."}</div>}
        {shown.map(p=><ProductForecast key={p.id} product={p} report={report} open={open.includes(p.id)}
          toggle={()=>setExpanded(open.includes(p.id)?open.filter(id=>id!==p.id):[...open,p.id])}/>)}
        <p className="dm-note">Quantities use the units in your orders. A pack of five counts as one pack. Check stock, pending production and lead times before committing a lot. Only Create plan saves a production plan. Estimates leave inventory unchanged.</p>
      </>}
    </>}
  </div>;
}

function Method({report,today,includeLast,toggle}:{report:DemandReport;today:string;includeLast:boolean;toggle:()=>void}) {
  return <details className="dm-method">
    <summary><Info size={14}/> Forecast settings <ChevronDown size={14}/></summary>
    <div className="dm-explanation">
      {report.latest && <p>Last order date <b>{day(report.latest,true)}</b>. Today’s orders are always excluded.</p>}
      {report.latest && report.latest<today && <label className="flex items-start gap-2 font-medium">
        <input type="checkbox" className="mt-1 accent-primary" checked={includeLast} onChange={toggle}/>
        Include {day(report.latest)}. I have the full day’s orders.
      </label>}
      <p>Upload complete orders for every SKU. When a product has no orders on a date covered by other products, it counts as zero for that date.</p>
      <p>We use the latest uninterrupted run of seven-day blocks across the whole shop. A date with no rows could mean a missing sheet, so we stop at that gap. A partial day with some rows can still look complete.</p>
      {report.gaps.length>0 && <p>Missing dates · {report.gaps.map(g=>interval(g.start,g.end)).join(" / ")}</p>}
      <p>We forecast gross units ordered, including pending, shipped, exchanged and RTO orders. Only a recorded restock puts returned units back into stock. Repeat sub-order numbers count once using the row saved in Returns.</p>
      <p><b>Automatic selection.</b> Each product uses one of four methods. The original weighted average gives the most recent week the most weight (4, 3, 2, 1 with four weeks). Recent volume uses the latest total. Damped trend follows consistent movement with a 20% cap, otherwise averaging two weeks. Median volume reduces the effect of an unusual week. All four use the weighted size mix.</p>
      <p>With fewer than 20 recent units we keep the original method. Until two tests are available, a change of at least 20% between two weeks of 20+ units can trigger recent volume. After that, a method must beat the original by more than 5% over up to four prior checks. Sparse sales restrict the choice to the original or median.</p>
      <p><b>Weekly checks.</b> We predict each week using only earlier weeks, starting with two. Error adds the absolute misses for each size and divides by actual orders across the tests. Lower is better. Orders use the latest saved status, date and size links. These may have changed since the sale.</p>
      <p><b>Ranges and confidence.</b> Low and high use the 75th percentile of up to six past weekly misses per size, with a minimum allowance based on the square root of expected weekly units. We widen the allowance for thin history. These are scenarios, with no guaranteed coverage. Longer periods scale the weekly figures. Comparisons always test one week ahead.</p>
      <p>Confidence is low with fewer than three tests, fewer than 20 units tested, fewer than three selling weeks, stale data or error above 40%. High requires at least five tests with at most 20% error for a one-week forecast. Other estimates are medium.</p>
      <p>Limited history means fewer than four weeks or fewer than 20 units in the last four weeks. A dash means no recorded demand history for that size. Stockouts, promotions and future returns aren’t modelled.</p>
      <p>Across {report.windows.length} full weeks checked · {qty(report.mappedUnits)} linked units · {qty(report.unmappedUnits)} unlinked · {qty(report.cancelled)} cancelled or rejected rows · {qty(report.held)} on hold · {qty(report.invalid)} invalid rows · {qty(report.ignoredRecent)} rows after the cutoff.</p>
      {!!report.unknownStatuses.length && <p>Other statuses excluded · {report.unknownStatuses.map(([s,n])=>s+" ("+n+")").join(", ")}</p>}
    </div>
  </details>;
}

function Summary({shown,report,filtered}:{shown:Projection[];report:DemandReport;filtered:boolean}){
  const known=shown.filter(p=>p.demand!=null);
  const demand=sum(known.map(p=>p.demand));
  const gap=sum(known.map(p=>p.gap));
  const low=sum(known.map(p=>p.low)), high=sum(known.map(p=>p.high));
  const checks=checkTotals(known);
  const points=report.windows.map((w,i)=>({date:day(w.end),units:sum(known.map(p=>p.totals[i]))})).slice(-6);
  const max=Math.max(1,...points.map(p=>p.units));
  return <section className="dm-summary" aria-label="Forecast summary">
    <div className="dm-totals">
      <div><span>{filtered?"Filtered demand":"Expected demand"}</span>
        <strong>{known.length?qty(demand):"—"}</strong>
        <small>{known.length?qty(low)+" – "+qty(high)+" units":"No estimates yet"}</small>
      </div>
      <div><span>Gap vs stock</span>
        <strong>{known.length?qty(gap):"—"}</strong>
        <small>{sum(known.map(p=>p.sizes.filter(s=>s.gap>0).length))} sizes short</small>
      </div>
    </div>
    <div className="dm-trend">
      <div className="dm-trend-title">Weekly orders <span>Week ending</span></div>
      <div className="dm-bars">{points.map(({date,units})=><div key={date}>
        <b>{qty(units)}</b><i style={{height:Math.max(1,units/max*36)}}/><span>{date}</span>
      </div>)}</div>
    </div>
    <div className="dm-summary-foot">
      <p>{known.length} of {shown.length} products estimated. Gap compares demand with physical stock by size. It excludes orders before this period and any production in progress.</p>
      <ValidationSummary checks={checks}/>
    </div>
  </section>;
}

function Unlinked({issues,report}:{issues:Projection[];report:DemandReport}){
  const missed=sum(issues.map(g=>sum(g.totals)));
  return <details className="dm-unlinked">
    <summary><span><b>{qty(missed)} past units need size or SKU links</b> · {report.windows.length} weeks, excluded from totals</span><ChevronDown size={17}/></summary>
    <div className="dm-issues">
      <p>These orders from the last {report.windows.length} complete weeks could not be matched safely. Estimates here use online sizes. Review them before combining with product totals.</p>
      {issues.map(p=><div key={p.id}>
        <h4>{p.name} · {p.issue}</h4>
        <p>{qty(sum(p.totals))} units ordered · {qty(p.demand)} forecast</p>
        <div className="dm-sizes">{p.sizes.map(s=><span key={s.id}>{s.label} <b>{qty(s.forecast)}</b></span>)}</div>
      </div>)}
      <Link to="/inventory">Review inventory catalogs <ArrowUpRight size={15}/></Link>
    </div>
  </details>;
}

function ProductForecast({product:p,report,open,toggle}:{
  product:Projection; report:DemandReport; open:boolean;toggle:()=>void;
}){
  const recent=report.windows.slice(-4);
  const validation=checkTotals([p]);
  const worst=validation.error!=null && validation.error>0.4;
  const max=Math.max(1,...p.sizes.map(r=>r.forecast??0));
  const gapCount=p.sizes.filter(r=>r.gap>0).length;
  return <section className="dm-product" aria-label={p.name}>
    <button className="dm-toggle" aria-expanded={open} onClick={toggle}>
      <div className="dm-product-title">
        <h3>{p.name}</h3>
        <div>
          {p.demand==null ? <span>No matched orders</span> : <>
            <span>{gapCount?qty(p.gap)+(p.gap===1?" unit short":" units short"):p.sizes.some(s=>s.forecast==null)?"Check missing sizes":"Covered by stock"}</span>
            <WeekChange trend={p.trend}/>
            {p.limited?<em>Limited history</em>:worst?<em>High forecast error</em>:null}
          </>}
        </div>
      </div>
      <strong>{qty(p.demand)} <small>{p.demand===1?"unit":"units"}</small></strong>
      <ChevronDown className={open?"rotate-180":""} size={18}/>
    </button>
    {!open && <div className="dm-sizes">{p.sizes.map(s=><span key={s.id}>{s.label} <b>{qty(s.forecast)}</b></span>)}</div>}
    {open && <>
      <ForecastBreakdown key={p.id} product={p}>
      <div className="dm-table-wrap">
        <table className="dm-table" aria-label={p.name+" demand by size"}>
          <thead><tr><th>Size</th>
            {recent.map((w,i)=><th key={w.end} className={i===recent.length-1?"dm-last":"dm-old"}>Week to<br/>{day(w.end)}</th>)}
            <th className="dm-pred">Forecast</th><th>In stock</th><th>Gap</th>
          </tr></thead>
          <tbody>{p.sizes.map(s=><tr key={s.id}>
            <th scope="row">{s.label}</th>
            {s.weeks.slice(-4).map((n,i)=><td key={i} className={i===recent.length-1?"dm-last":"dm-old"}>{qty(n)}</td>)}
            <td className="dm-pred"><div><i><span style={{width:100*(s.forecast??0)/max+"%"}}/></i>{qty(s.forecast)}</div></td>
            <td>{qty(s.stock)}</td>
            <td className={s.gap>0?"dm-gap":""}>{qty(s.gap)}</td>
          </tr>)}</tbody>
          <tfoot><tr><th>Total</th>
            {p.totals.slice(-4).map((n,i)=><td key={i} className={i===recent.length-1?"dm-last":"dm-old"}>{qty(n)}</td>)}
            <td className="dm-pred">{qty(p.demand)}</td><td>{qty(sum(p.sizes.map(s=>s.stock??0)))}</td><td>{qty(p.gap)}</td>
          </tr></tfoot>
        </table>
      </div>
      </ForecastBreakdown>
      {p.demand!=null && <ProductionGuide key={report.period.start+report.period.end+report.cutoff} product={p} report={report}/>}
      <details className="dm-check">
        <summary>Forecast history {validation.error!=null?"· "+pct(validation.error)+" weekly error":""}<ChevronDown size={15}/></summary>
        <div>
          <p>Linked SKUs · {p.skus.join(", ")||"None"}</p>
          {p.history>0 && <p><b>{methods[p.method]}</b> selected for this estimate. {p.trend && <>Orders changed from {qty(p.trend.previous)} to {qty(p.trend.current)} units in the last two weeks.</>}</p>}
          <p>{Math.min(4,p.history)} {p.history===1?"week":"weeks"} used · {qty(p.volume)} units ordered in the latest {recent.length} {recent.length===1?"week":"weeks"}.</p>
          {p.limited && <p>There is little history for this product. Check recent orders before cutting.</p>}
          {worst && <p>Historical size errors exceeded 40% of units ordered. Review recent changes before using this estimate.</p>}
          {p.checks.length ? <>
            <ValidationSummary checks={validation}/>
            <p>Each estimate uses earlier weeks only. Misses add up across sizes. {validation.baseline!=null && <>Repeating last week by size gave {pct(validation.baseline)} error.</>}</p>
            <div className="dm-table-wrap">
            <table aria-label={p.name+" weekly checks"}>
              <thead><tr><th>Week to</th><th>Original</th><th>Auto</th><th>Actual</th><th>Misses<br/>Old / Auto</th></tr></thead>
              <tbody>{p.checks.map(c=><tr key={c.end}><th>{day(c.end)}</th><td>{qty(c.original)}</td><td title={methods[c.method]}>{qty(c.predicted)}</td><td>{qty(c.actual)}</td><td>{qty(c.originalError)} / {qty(c.error)}</td></tr>)}</tbody>
            </table>
            </div>
          </> : <p>At least three weeks are needed for a historical check.</p>}
        </div>
      </details>
    </>}
  </section>;
}
