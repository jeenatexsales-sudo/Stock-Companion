import { useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { PlanForm } from "@/pages/planning/ProductionPlanningPage";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { supply } from "@/lib/stockReview";
import { lotReconciliationQuery, productsQuery, productionPlansQuery } from "@/lib/queries";
import { indiaDate } from "@/lib/utils";
import { scenarioDemand, type Scenario } from "@/lib/demandModels";
import { type Projection, type DemandReport, productionNeed } from "@/lib/demand";

const labels={low:"Low",forecast:"Expected",high:"High"} as const;
export default function ProductionGuide({product,report}:{product:Projection;report:DemandReport}){
  const [open,setOpen]=useState(false);
  return <details className="dm-check dm-guide" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>How much to produce?<ChevronDown size={15}/></summary>
    {open && <Calculator product={product} report={report}/>}
  </details>;
}

function Calculator({product:p,report}:{product:Projection;report:DemandReport}){
  const [values,setValues]=useState<Record<string,string>>({});
  const [scenario,setScenario]=useState<Scenario>("forecast");
  const [eventPercent,setEventPercent]=useState("");
  const [review,setReview]=useState(false);
  const [created,setCreated]=useState(false);
  const lots=useQuery(lotReconciliationQuery());
  const plans=useQuery(productionPlansQuery());
  const {data}=useQuery(productsQuery());
  const product=data?.find(row=>row.id===p.id);
  const active=plans.data?.filter(plan=>plan.product_id===p.id && plan.status!=="completed" && plan.status!=="cancelled") ?? [];
  const demand=scenarioDemand(p.sizes.map(s=>s[scenario]),eventPercent);
  const defaults:Record<string,string>={};
  const rows=p.sizes.map((s,i)=>{
    const target=demand?.[i],extra=values[s.id+"extra"];
    const due=supply(lots.data??[],s.id,indiaDate(),report.period.start,report.period.end,
      (s.stock??0)-Number(extra||0),target??0);
    const key=s.id+"incoming";
    defaults[key]=due.incoming?String(due.incoming):"";
    const net=productionNeed(target,s.stock,extra,values[key]??defaults[key]);
    return {...s,target,early:due.earlyGap,need:net==null?null:values[key]==null?Math.max(due.earlyGap,net):net};
  });
  const cautious=rows.some(s=>s.confidence==="Low" && s.need>0);
  const total=rows.reduce((sum,s)=>sum+(s.need??0),0);
  const invalid=!demand || rows.some(s=>s.forecast!=null && s.need==null);
  const days=product?.production_batch_qty && product?.production_lead_days
    ? Math.ceil(total * product.production_lead_days / product.production_batch_qty) : null;
  const field=(id:string,label:string)=><input aria-label={label} type="number" min={0} step={1}
    inputMode="numeric" placeholder="0" value={values[id]??defaults[id]??""}
    onChange={e=>setValues({...values,[id]:e.target.value})}/>;
  return <div>
    <p>Choose a demand scenario. The calculator subtracts physical stock, including units still to upload, separately for each size.</p>
    <div className="dm-view dm-scenarios" role="group" aria-label={p.name+" production scenario"}>
      {(["low","forecast","high"] as const).map(key=><button key={key} type="button" aria-pressed={key===scenario}
        onClick={()=>setScenario(key)}>{labels[key]}<strong>{key==="forecast"?p.demand:p[key]}</strong></button>)}
    </div>
    <label className="dm-adjust">Promotion or seasonal change
      <input type="number" min={-100} step={1} placeholder="0" aria-label="Demand change percent"
        value={eventPercent} onChange={e=>setEventPercent(e.target.value)} aria-invalid={!demand}/> %
      <span className="text-xs text-slate-500">Optional · applies to this draft only</span>
    </label>
    {cautious && <p className="font-medium text-indigo-900">Review low-confidence sizes and any days out of stock before cutting.</p>}
    {(report.lag>2 || p.limited) && <p className="font-medium text-indigo-900">Check recent demand before cutting. {report.lag>2?"Refresh your order sheets.":"This product has limited history."}</p>}
    {plans.isPending || lots.isPending ? <p>Checking existing plans…</p> : plans.isError || lots.isError ?
      <p>Couldn’t check existing lots. Review them in Planning first.</p> :
      active.length>0 ? <div className="my-3 rounded-lg bg-slate-100 p-3">
        <b>Open plans · verify before counting</b>
        {active.map(plan=><div key={plan.id} className="mt-2">
          <div>{plan.lot_no || "No lot number"} · {plan.status.replace("_"," ")} · {plan.target_date ?? "No date"}
            {plan.target_date && plan.target_date<indiaDate() && <b className="text-indigo-900"> · Overdue</b>}
          </div>
          <span>{plan.items.map(it=>it.size_label+" × "+it.qty).join(" · ")}</span>
        </div>)}
      </div> : <p>No open plans for this product.</p>}
    <p><b>Extra</b> includes orders you expect to pack before {report.period.start} plus any safety stock you want to keep.</p>
    <p><b>Incoming</b> includes only confirmed units due in time that haven’t been restocked yet. In-progress lots due within the period are prefilled after receipts. Override only if the units will be available in time.</p>
    {rows.some(r=>r.early>0) && <p className="text-indigo-900">Some units are needed before a lot arrives. The automatic estimate protects this early shortage.</p>}
    <table className="dm-make" aria-label={p.name+" production estimate"}>
      <thead><tr><th>Size</th><th>Demand</th><th>Extra</th><th>Incoming</th><th>Make</th></tr></thead>
      <tbody>{rows.map(s=><tr key={s.id}>
        <th>{s.label}</th>
        {s.forecast==null?<td colSpan={4}>Review manually · no forecast</td>:<>
          <td>{s.target??"—"}</td>
          <td>{field(s.id+"extra",s.label+" extra")}</td>
          <td>{field(s.id+"incoming",s.label+" incoming")}</td>
          <td><b>{s.need??"—"}</b></td>
        </>}
      </tr>)}</tbody>
    </table>
    {invalid ? <p className="mt-2 text-red-800">{!demand?"Enter a whole percentage of −100 or higher.":"Use whole quantities of zero or more."}</p> :
      <p className="mt-2"><b>{total} units for sizes with a forecast</b>{days!=null && total>0 && " · about "+days+" days at your saved production rate"}</p>}
    {created ? <p role="status"><b>Plan created.</b> Track it under Planning → Production plans. Record finished stock in Restock → New production with the same lot number.</p>
      : <p>Review the Make quantities in a draft. Only Create plan saves it. Closing this calculator resets your estimates.</p>}
    <div className="mt-3 flex flex-wrap items-center gap-3">
      {!created && <Button type="button" onClick={()=>setReview(true)}
        disabled={!product || invalid || total===0 || plans.isPending || lots.isPending || plans.isError || lots.isError}>Review production plan</Button>}
      <Link to="/planning" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 py-1 font-semibold text-blue-800">Open Planning <ArrowUpRight size={14}/></Link>
    </div>
    {review && product && createPortal(
      <Sheet open onOpenChange={setReview}>
        <SheetContent side="right">
          <SheetHeader><SheetTitle>Review production plan</SheetTitle></SheetHeader>
          <p className="text-sm text-muted-foreground">{labels[scenario]} demand for {report.period.start} to {report.period.end}{Number(eventPercent)!==0?" adjusted by "+eventPercent+"%":""}. Check each size, set a ready date and use a unique lot number.</p>
          {(report.lag>2 || p.limited || cautious || active.length>0 || rows.some(s=>s.forecast==null)) &&
            <div className="mt-3 space-y-1 rounded-xl bg-indigo-50 p-3 text-sm text-indigo-950">
              {report.lag>2 && <p>Orders only through {report.cutoff}. Refresh your sheets before committing production.</p>}
              {p.limited && <p>This product has limited order history.</p>}
              {cautious && <p>Low confidence for {rows.filter(s=>s.confidence==="Low" && s.need>0).map(s=>s.label).join(", ")}. Review the quantities.</p>}
              {active.length>0 && <p>Check the existing plans for this product. Only quantities entered as Incoming were deducted.</p>}
              {rows.some(s=>s.forecast==null) && <p>Sizes without a forecast were left blank. Review them manually.</p>}
            </div>}
          <PlanForm plan={null} products={[product]}
            prefill={{productId:p.id,items:rows.flatMap(s=>s.need ? [{sizeId:s.id,sizeLabel:s.label,qty:s.need}] : [])}}
            onDone={()=>{setReview(false);setCreated(true);}}/>
        </SheetContent>
      </Sheet>,document.body)}

  </div>;
}
