import assert from 'node:assert/strict';
import Papa from "papaparse";
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const bundled=await build({stdin:{contents:'export * from "./src/lib/demand";export { scenarioDemand,project } from "./src/lib/demandModels";export * from "./src/lib/parseMeeshoCsv"; export { upsertOrders } from "./src/lib/importMeeshoCsv"; export { forecastCsv } from "./src/pages/demand/demandExport";',
  resolveDir:process.cwd()},plugins:[{name:"test-imports",setup(ctx){
    ctx.onResolve({filter:/\/supabase$/},()=>({path:"mock",namespace:"local"}));
    ctx.onLoad({filter:/.*/,namespace:"local"},()=>({contents:"export const supabase = globalThis.testOrderDatabase"}));
  }}],platform:"node",write:false,bundle:true,format:"esm"});
const fakeRows = new Map();
globalThis.testOrderDatabase = {rpc(name,{p_kind,p_rows:batch,p_owner}){
  assert.equal(name,"sc_import_batch");
  assert.equal(p_kind,"orders");
  assert.equal(p_owner,"test");
  assert.ok(batch.length<=500);
  assert.equal(new Set(batch.map(r=>r.sub_order_no)).size,batch.length);
  const data={imported:0,updated:0,unchanged:0,blocked:0};
  for(const row of batch){
    const old=fakeRows.get(row.sub_order_no);
    if(!old)data.imported++;
    else if(JSON.stringify(old)===JSON.stringify(row))data.unchanged++;
    else data.updated++;
    fakeRows.set(row.sub_order_no,row);
  }
  return {data};
}};
const { forecastCsv, scenarioDemand, demandTrend, project, productionNeed, forecastDemand, forecastPeriod, weeklyRate, checkTotals, parseOrdersCsv, upsertOrders } =
  await import("data:text/javascript;base64,"+Buffer.from(bundled.outputFiles[0].contents).toString("base64"));
assert.deepEqual(forecastPeriod("2026-12-23","week"),{start:"2026-12-28",end:"2027-01-03",days:7});
assert.equal(forecastPeriod("2026-12-27","week").start,"2026-12-28");
assert.equal(forecastPeriod("2026-12-28","week").start,"2027-01-04");
assert.equal(forecastPeriod("2026-12-23","7").end,"2026-12-30");
assert.equal(productionNeed(69,76),0);
assert.equal(productionNeed(69,76,"10"),3);
assert.equal(productionNeed(162,88,"12","40"),46);
assert.equal(productionNeed(113,57,"0","80"),0);
assert.equal(productionNeed(null,0),null);
assert.equal(productionNeed(10,3,"1.2"),null);
assert.equal(productionNeed(10,3,"","-1"),null);
assert.equal(weeklyRate([999,10,20,30,40]),30);

const product={id:"p",name:"Shorts",product_sizes:["S","M","L"].map((size_label,i)=>({
  size_label,product_id:"p",id:size_label,stock_qty:[4,30,0][i]}))};
const catalogs=["A","B"].map(sku=>({sku,product_id:"p",product,size_map:[
  {catalog_size_label:"1–2 Years",product_size_id:"S"},
  {catalog_size_label:"3-4 Years",product_size_id:"S"}]}));
const row=i=>({order_date:new Date(Date.UTC(2026,10,i+1)).toISOString().slice(0,10),
  sub_order_no:String(i),sku:i%2?"a":" B ",qty:2,status:"SHIPPED",size:i%2?"1-2 YEARS":"3-4 Years"});
const regular=Array.from({length:42},(_,i)=>row(i));
const test=(rows,period="week",include=true)=>forecastDemand(rows,[product,{id:'q',name:'No data',product_sizes:[]}],catalogs,"2026-12-23",period,include);
const result=test([...regular,...regular, ...["CANCELLED","HOLD","NEWSTATUS"].map(status=>({...row(1),status,sub_order_no:status})),
  {...row(1),sub_order_no:"bad",qty:null},{...row(3),sub_order_no:"undated",order_date:null},
  {...row(0),sub_order_no:"unlinked",sku:"C"},{...row(4),sub_order_no:"unmapped",size:"11 Years"}]);
assert.equal(result.duplicates,42);
assert.equal(result.cancelled,1);
assert.equal(result.held,1);
assert.equal(result.invalid,2);
assert.equal(result.unknownStatuses.length,1);
assert.equal(result.mappedUnits,84);
assert.equal(result.unmappedUnits,4);
assert.equal(result.products[0].demand,14);
assert.equal(result.products[0].gap,10);
assert.equal(result.products[0].sizes[1].forecast,null);
assert.equal(result.products[1].demand,null);
assert.equal(checkTotals(result.products).error,0);
assert.equal(result.products[0].checks.length,4);
assert.equal(test(regular,"14").products[0].demand,28);
assert.equal(test(regular,"28").products[0].demand,56);
assert.equal(test(regular,"week",false).windows.length,5);
assert.equal(test(regular.slice(0,6)).products[0].demand,null);
assert.equal(test([]).windows.length,0);
assert.equal(test(regular.filter((_,i)=>i!==25)).windows.length,2);
const spike=regular.map(r=>({...r}));
spike[41].qty=60;
assert.equal(test(spike).products[0].checks.at(-1).predicted,14);
assert.equal(test(spike).products[0].checks.at(-1).actual,72);
assert.equal(test([...regular,{...row(1),order_date:"2026-12-23",qty:1000,sub_order_no:"today"}]).products[0].demand,14);
assert.equal(test([...regular,{...row(1),status:"CANCELLED"}]).mappedUnits,82);
assert.equal(test(regular.map(r=>({...r,status:"RTO_COMPLETE"}))).mappedUnits,84);
const header="Sub Order No,Reason for Credit Entry,Order Date,Quantity,SKU,Size";
for(const body of ["1,SHIPPED,2026-02-31,2,A,M","1,SHIPPED,2026-03-01,2.3,A,M",",SHIPPED,2026-03-01,2,A,M"]){
  await assert.rejects(parseOrdersCsv(header+"\n"+body,true));
}
const records=await parseOrdersCsv([header,...regular.map((r,i)=>[i,r.status,r.order_date,r.qty,"A","S"].join(","))].join("\n"),true);
assert.deepEqual(await upsertOrders([...records,...records],"test"),{imported:42,updated:0,unchanged:0,blocked:0});
assert.deepEqual(await upsertOrders(records,"test"),{imported:0,updated:0,unchanged:42,blocked:0});
assert.equal(test([...fakeRows.values()]).products[0].demand,14);
await upsertOrders([{...records[41],status:"CANCELLED"}],"test");
assert.equal(test([...fakeRows.values()]).mappedUnits,82);
// Exercise every method without relying on the current catalog or an online account.
const simulate=(weeks,days=7,stale=false)=>{
  const ranges=weeks.map((_,i)=>({start:new Date(Date.UTC(2026,0,1+7*i)).toISOString().slice(0,10),
    end:new Date(Date.UTC(2026,0,7+7*i)).toISOString().slice(0,10)}));
  return project({id:"p",name:"Test",linked:true,skus:[],sizes:[
    {id:"S",label:"S",stock:9,weeks,first:0},
    {id:"M",label:"M",stock:40,weeks:weeks.map(()=>0),first:Infinity}
  ]},ranges,days,stale);
};
const flat=simulate([40,40,40,40,40,40,40]);
assert.equal(flat.method,"weighted");
assert.equal(flat.sizes[0].confidence,"High");
assert.equal(flat.sizes[1].confidence,null);
assert.equal(flat.sizes[1].low,null);
assert.equal(flat.sizes[1].high,null);
assert.equal(flat.gap,31);
assert.equal(simulate([40,40,40,40,40,40,40],7,true).sizes[0].confidence,"Low");
assert.equal(simulate([40,40,40,40,40,40,40],28).sizes[0].confidence,"Medium");
assert.equal(simulate([40,40]).sizes[0].confidence,"Low");
assert.equal(simulate([40,60]).method,"recent");
assert.equal(simulate([10,20,30,40,50,60]).method,"trend");
assert.equal(simulate([3,3,25,3,3,3,30,3]).method,"median");
assert.equal(simulate([0,0,0,1,18]).method,"weighted");
assert.equal(demandTrend([5,4]).direction,"Down");
assert.equal(demandTrend([0,2]).rate,null);
assert.equal(demandTrend([10,12]).rate,0.2);
assert.equal(demandTrend([5,5]).direction,"Flat");
assert.equal(demandTrend([5]),null);
assert.equal(checkTotals([flat]).original,0);
assert.equal(simulate([0,0,0,0]).demand,0);
assert.equal(checkTotals([simulate([0,0,0])]).error,null);
for(const days of [7,14,28]){
  for(const series of [[7],[7,7,7],[1,70,30,10,5],[20,20,20,20,20,0],[0,0,0,1,18,3,3]]){
    const p=simulate(series,days);
    for(const field of ["low","forecast","high"]){
      assert.equal(p[field==="forecast"?"demand":field],p.sizes.reduce((n,s)=>n+(s[field]??0),0));
    }
    assert.ok(p.high>=p.demand && p.demand>=p.low && p.low>=0);
    assert.deepEqual(p.checks,simulate(series).checks);
    for(const [i,c] of p.checks.entries()){
      const rerun=simulate(series.slice(0,i+2));
      assert.equal(rerun.demand,c.predicted);
      assert.equal(rerun.method,c.method);
      assert.equal(c.original,Math.round(weeklyRate(series.slice(0,i+2))));
    }
  }
}
const originalSizes=[3,8,12,19,25,58,37,61,60,null];
const untouched=originalSizes.slice();
assert.deepEqual(scenarioDemand(originalSizes,""),originalSizes);
assert.equal(scenarioDemand(originalSizes,"10").reduce((a,n)=>a+(n??0),0),311);
assert.deepEqual(scenarioDemand([10,20,null],"-100"),[0,0,null]);
assert.equal(scenarioDemand(originalSizes,"-101"),null);
assert.equal(scenarioDemand(originalSizes,"0.5"),null);
assert.deepEqual(originalSizes,untouched);
const csv=Papa.parse(forecastCsv(result,[result.products[0]]),{header:true});
assert.deepEqual(csv.errors,[]);
assert.equal(csv.data.length,3);
assert.equal(csv.data[0]["Original product error (%)"],"0");
assert.equal(csv.data[0]["Product error (%)"],"0");
assert.equal(csv.data[0]["Low demand"],String(result.products[0].sizes[0].low));
assert.equal(csv.data[0]["High demand"],String(result.products[0].sizes[0].high));
assert.equal(csv.data[1]["Size confidence"],"");
assert.equal(csv.data[1]["Low gap"],"");
console.log("Demand checks passed for data quality, methods, backtests, size ranges, confidence, trends, adjustments and CSV.");

if(process.argv[2]){
  const products=JSON.parse(readFileSync(process.argv[2],"utf8"));
  const linked=products.flatMap(p=>p.catalogs.map(c=>({...c,product:p})));
  const history=[];
  fakeRows.clear();
  for(const path of process.argv.slice(3)){
    const rows=await parseOrdersCsv(readFileSync(path,"utf8"),true);
    await upsertOrders(rows,"test");
    for(const r of rows)history.push({sub_order_no:r.subOrderNo,order_date:r.orderDate,qty:r.qty,sku:r.sku,size:r.size,status:r.status});
  }
  // Exclude the newest export day in case the file was generated mid-shift.
  const today=process.env.FORECAST_AS_OF || history.reduce((d,o)=>o.order_date>d?o.order_date:d,"");
  const report=forecastDemand(history,products,linked,today);
  const reloaded=forecastDemand([...fakeRows.values()],products,linked,today);
  assert.equal(reloaded.orderCount,report.orderCount);
  assert.deepEqual(reloaded.products,report.products);
  const pct=n=>n==null?"—":(100*n).toFixed(2)+"%";
  const rawReplay={units:0,old:0,current:0};
  const saved=[...fakeRows.values()];
  function compare(input,label) {
    const dated={units:0,old:0,current:0};
    const {products:ps,windows}=input;
    const summary=checkTotals(ps);
    console.log(label, windows[0]?.start, input.cutoff, "linked units", input.mappedUnits,
      "unmapped",input.unmappedUnits, "test weeks",summary.weeks, "actual",summary.actual,
      "old",summary.originalMissed,pct(summary.original),"new",summary.missed,pct(summary.error));
    // Re-run from each cutoff without any of the test week or its successors.
    for(let i=2;i<windows.length;i++) {
      const {start,end}=windows[i];
      const earlier=saved.filter(o=>o.order_date<start);
      // Duplicate snapshots sometimes move a sub-order to a later date.
      // Run an additional test using only rows available by order date.
      const datedForecast=forecastDemand(history.filter(o=>o.order_date<start),products,linked,start,"7",true);
      const replay=forecastDemand(earlier,products,linked,start,"7",true);
      for(const p of ps) {
        const check=p.checks.find(c=>c.end===end);
        if(!check) continue;
        const fromPast=replay.products.find(old=>old.id===p.id);
        if (replay.windows.length>i) continue; // when the original report capped its lookback
        assert.equal(fromPast.demand,check.predicted,p.name+" "+end);
        assert.equal(fromPast.method,check.method);
        assert.deepEqual(fromPast.sizes.map((s,j)=>Math.abs((s.forecast??0)-check.actualBySize[j])),check.sizeErrors);
        const realTime=datedForecast.products.find(old=>old.id===p.id);
        const rates=realTime.sizes.map(s=>weeklyRate(s.weeks.slice(s.weeks.length-realTime.history)));
        const previous=rates.map(Math.floor);
        const leftover=Math.round(rates.reduce((n,x)=>n+x,0))-previous.reduce((n,x)=>n+x,0);
        const rank=rates.map((r,j)=>[j,r-previous[j]]).sort((a,b)=>b[1]-a[1]);
        for(const [j] of rank.slice(0,leftover)) previous[j]++;
        for(const [j,actual] of check.actualBySize.entries()) {
          dated.units+=actual;
          dated.old+=Math.abs(previous[j]-actual);
          dated.current+=Math.abs((realTime.sizes[j].forecast??0)-actual);
        }
      }
    }
    for(const p of ps) {
      assert.equal(p.demand??0,p.sizes.reduce((a,b)=>a+(b.forecast??0),0));
      const c=checkTotals([p]);
      console.log(p.name,c.weeks,"checks",pct(c.original),"->",pct(c.error),
        p.method,p.low,p.demand,p.high);
    }
    console.log(label,"order-date replay",dated,"old",pct(dated.old/dated.units),"new",pct(dated.current/dated.units));
    for(const k of Object.keys(dated)) rawReplay[k]+=dated[k];
    return ps;
  }
  console.log("Unique sub-orders",report.orderCount,"duplicates",report.duplicates);
  const all=[...compare(report,"Recent")];
  // Test each older continuous run independently. Never train through a missing month.
  for(const gap of report.gaps) {
    const cutoff=gap.start;
    const prior=history.filter(o=>o.order_date<cutoff);
    if(prior.length===0) continue;
    const priorReport=forecastDemand(prior,products,linked,cutoff,"7",false);
    if(priorReport.windows.length<3 || priorReport.cutoff!==new Date(Date.parse(cutoff)-2*86400000).toISOString().slice(0,10)) continue;
    all.push(...compare(priorReport,"Earlier"));
  }
  console.log("All tested weeks",checkTotals(all));
  console.log("Order-date replay",rawReplay,pct(rawReplay.old/rawReplay.units),pct(rawReplay.current/rawReplay.units));
}
