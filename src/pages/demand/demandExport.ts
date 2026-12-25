import Papa from "papaparse";
import { methods, checkTotals, type DemandReport, type Projection } from "@/lib/demand";

export function forecastCsv(report:DemandReport,selection:Projection[]){
  const fields=["Forecast from","Forecast through","Orders through","Group","Product or SKU",
    "Catalog SKUs","Size","Demand (units)","On hand","Gap vs stock","History (weeks)","Review",
    ...report.windows.map(w=>w.start+" to "+w.end),
    "Low demand","High demand","Low gap","High gap","Method","Last week vs prior week (units)",
    "Size confidence","Size test weeks","Size error (%)","Product error (%)","Original product error (%)"];
  const data=selection.flatMap(p=>{
    const {error,original}=checkTotals([p]);
    const percent=(x:number|null)=>x==null?null:Number((x*100).toFixed(2));
    return p.sizes.map(s=>[
    report.period.start, report.period.end, report.cutoff, p.linked?"Stock size":"Online size",
    p.name, p.skus.join(" / "), s.label, s.forecast, s.stock, s.gap, p.history,
    [p.issue,s.forecast==null?"No history":p.limited?"Limited history":"",
     error!=null && error>0.4?"High historical error":"",
     report.lag>2?"Check recent orders":""].filter(Boolean).join(" / "), ...s.weeks,
    s.low,s.high,s.low==null || s.stock==null?null:Math.max(0,s.low-s.stock),
    s.high==null || s.stock==null?null:Math.max(0,s.high-s.stock),
    s.forecast==null?null:methods[p.method],s.trend?.change,s.confidence,s.tests,percent(s.error),percent(error),percent(original),
    ]);
  });
  return Papa.unparse({fields,data},{escapeFormulae:true});
}

export function downloadForecast(report:DemandReport,selection:Projection[]){
  const csv=forecastCsv(report,selection);
  const url=URL.createObjectURL(new Blob(["\uFEFF"+csv],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a");
  a.href=url;
  a.download="Demand_"+report.period.start+"_to_"+report.period.end+".csv";
  document.body.appendChild(a);
  a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
