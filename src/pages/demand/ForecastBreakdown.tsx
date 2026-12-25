import { useState } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { checkTotals, methods, type Projection } from "@/lib/demand";

const number=(value:number|null)=>value==null?"—":value.toLocaleString("en-IN");
const pct=(rate:number|null)=>rate==null?"—":(100*rate).toFixed(1)+"%";
type Size=Projection["sizes"][number];

export function WeekChange({trend,short=false}:{trend:Projection["trend"];short?:boolean}) {
  if (!trend) return <span className="dm-muted">{short?"—":"First week"}</span>;
  const Arrow=trend.change===0?Minus:trend.change>0?ArrowUpRight:ArrowDownRight;
  const text=trend.change===0?"Flat":trend.rate==null?"+"+number(trend.change):pct(Math.abs(trend.rate));
  return <span className="dm-change" data-dir={trend.direction} title={trend.previous+" → "+trend.current+" orders in the last two full weeks"}>
    <Arrow size={14} aria-hidden/><span className="sr-only">{trend.direction} </span>
    {text}{!short && " last week"}
  </span>;
}

export function ValidationSummary({checks}:{checks:ReturnType<typeof checkTotals>}) {
  if(checks.error==null) return <p>Weekly comparison needs at least three full weeks with orders in the test period.</p>;
  const diff=(checks.original-checks.error)*100;
  return <div className="dm-validation">
    <div>
      <b>Weekly forecast error</b>
      <span>{checks.weeks} test {checks.weeks===1?"week":"weeks"} · {number(checks.actual)} units ordered</span>
    </div>
    <div className="dm-scores">
      <span>Original <b>{pct(checks.original)}</b></span>
      <span>Auto <b>{pct(checks.error)}</b></span>
      <strong data-result={Math.abs(diff)<0.05?"same":diff>0?"better":"worse"}>
        {Math.abs(diff)<0.05?"Unchanged":Math.abs(diff).toFixed(1)+" points "+(diff>0?"lower":"higher")}
      </strong>
    </div>
  </div>;
}

const views=["Forecast","Orders","Confidence"] as const;
type View=typeof views[number];

function Trust({size}:{size:Size}) {
  return size.confidence ? <span className="dm-trust" data-grade={size.confidence}>{size.confidence}</span> : <>—</>;
}

export function ForecastBreakdown({product:p,children}:{product:Projection;children:React.ReactNode}) {
  const [view,setView]=useState<View>("Forecast");
  const short=p.sizes.filter(s=>s.gap>0).length;
  return <>
    <div className="dm-breakdown">
      <div className="dm-view" role="group" aria-label={p.name+" views"}>
        {views.map(v=><button key={v} type="button" aria-pressed={v===view}
          onClick={()=>setView(v)}>{v}</button>)}
      </div>
      <span>Auto · <b>{methods[p.method]}</b></span>
    </div>
    {view==="Orders" ? children : view==="Confidence" ? <>
      <div className="dm-table-wrap">
        <table className="dm-table dm-reliability" aria-label={p.name+" forecast confidence by size"}>
          <thead><tr><th>Size</th><th>Last week</th><th>Tests</th><th>Error</th><th>Confidence</th></tr></thead>
          <tbody>{p.sizes.map(s=><tr key={s.id}>
            <th scope="row">{s.label}</th><td><WeekChange trend={s.trend} short/></td>
            <td>{s.tests}</td><td>{pct(s.error)}</td><td><Trust size={s}/></td>
          </tr>)}</tbody>
        </table>
      </div>
      <p className="dm-help">Last week compares orders with the previous week. Error sums weekly misses for each size and divides by actual orders. A dash means there’s too little data to calculate it.</p>
      <p className="dm-help">Low confidence flags sparse orders, stale data or error above 40%. High needs at least five tests, error up to 20% and a one-week forecast. Review low-confidence sizes before cutting.</p>
    </> : <>
      <div className="dm-table-wrap">
        <table className="dm-table dm-range" aria-label={p.name+" forecast range by size"}>
          <thead><tr><th>Size</th><th>Low</th><th className="dm-pred">Expected</th><th>High</th><th>Stock</th><th>Gap</th><th className="dm-grade">Confidence</th></tr></thead>
          <tbody>{p.sizes.map(s=><tr key={s.id}>
            <th scope="row">{s.label}<span className="dm-inline-grade"><Trust size={s}/></span></th>
            <td>{number(s.low)}</td><td className="dm-pred">{number(s.forecast)}</td><td>{number(s.high)}</td>
            <td>{number(s.stock)}</td><td className={s.gap>0?"dm-gap":""}>{number(s.gap)}</td>
            <td className="dm-grade"><Trust size={s}/></td>
          </tr>)}</tbody>
          <tfoot><tr><th>Total</th><td>{number(p.low)}</td><td className="dm-pred">{number(p.demand)}</td>
            <td>{number(p.high)}</td><td>{number(p.sizes.reduce((n,s)=>n+(s.stock??0),0))}</td>
            <td>{number(p.gap)}</td><td className="dm-grade">{short ? short+" short" : ""}</td>
          </tr></tfoot>
        </table>
      </div>
      <p className="dm-help">Low and high are planning scenarios based on past misses. Actual orders can fall outside this range. The gap uses expected demand by size.</p>
    </>}
  </>;
}
