import { verifyBackup } from "./verify-storage-backup.mjs";
import Papa from "papaparse";
import { PGlite } from "@electric-sql/pglite";
import { build } from "esbuild";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const backup=process.argv[2];
const file=process.argv[3] || "supabase/migrations/"+readdirSync("supabase/migrations").find(f=>f.endsWith("_analytics_and_smart_imports.sql"));
const db=new PGlite();
const query=async(sql,...args)=>(await db.query(sql,args)).rows;
const value=async(...args)=>Object.values((await query(...args))[0])[0];
async function lib(root) {
  const bundle=await build({stdin:{contents:'export * from "./src/lib/demand"; export * from "./src/lib/returnsAnalysis";',resolveDir:resolve(root)},platform:"node",format:"esm",write:false,bundle:true});
  return import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
}
const now=await lib(".");
const original=backup?await lib(backup+"/source"):now;
const sql=readFileSync(file,"utf8");
const owner=randomUUID(),other=randomUUID();
async function main(){
  if(backup){
    const verify=await import(pathToFileURL(resolve(backup,"verify.cjs")));
    await verify.default(db);
  }else{
    await db.exec(`create table meesho_order_imports(id uuid,user_id uuid,sub_order_no text,status text,order_date date,sku text,size text,product_name text,catalog_id text,qty int,listed_price numeric,discounted_price numeric,packet_id text,created_at timestamptz,updated_at timestamptz);
      create table meesho_return_imports(id uuid,user_id uuid,suborder_number text,order_number text,sku text,size text,product_name text,qty int,type_of_return text,sub_type text,return_reason text,detailed_return_reason text,dispatch_date date,return_created_date date,delivered_date date,expected_delivery_date date,transit_status text,courier_partner text,awb_number text,created_at timestamptz,updated_at timestamptz);`);
  }
  const account=backup?await value("select user_id from meesho_order_imports limit 1"):owner;
  await db.exec(`create role anon;create role authenticated;create schema auth;
    create function auth.uid() returns uuid stable language sql as $$select current_setting('test.user')::uuid$$;
    grant usage on schema auth to authenticated;
    grant select,insert,update on meesho_order_imports,meesho_return_imports to authenticated;`);
  for(const [table,key] of [["meesho_order_imports","sub_order_no"],["meesho_return_imports","suborder_number"]]){
    await db.exec(`alter table ${table} add unique(user_id,${key}),alter column id set default gen_random_uuid(),alter column created_at set default now(),alter column updated_at set default now();
      alter table ${table} enable row level security;
      create policy own on ${table} for all using(user_id=auth.uid()) with check(user_id=auth.uid());`);
  }
  await db.exec(sql);
  if (backup) {
    const chunks=await query(readFileSync("scripts/storage-backup.sql","utf8"));
    const result=verifyBackup(Papa.unparse(chunks));
    const expected=JSON.parse(readFileSync(resolve(backup,"manifest.json"),"utf8")).tables;
    for(const {name,n} of expected) {
      const restored=JSON.parse("["+(result.tables.get(name)??[]).join(",")+"]");
      assert.equal(restored.length,n);
    }
    assert.throws(()=>verifyBackup(Papa.unparse(chunks.slice(1))));
    assert.throws(()=>verifyBackup(Papa.unparse([{...chunks[0],payload:"aA=="},...chunks.slice(1)])));
    console.log("Offline CSV backup recovery passed. Missing and damaged chunks were rejected.");
  }
  const login=id=>value("select set_config('test.user',$1,false)",id);
  const summary=(date,include)=>value("select public.sc_demand_summary($1,$2)",date,include);
  const report=(from=null,to=null,skus=[],sizes=[])=>value("select public.sc_return_summary($1,$2,$3,$4)",from,to,skus,sizes);
  const info=()=>value("select public.sc_import_info()");
  const batch=(kind,rows,id=account)=>value("select public.sc_import_batch($1,$2,$3)",kind,JSON.stringify(rows),id);
  const products=backup?await value("select json_agg(q) from (select p.id,p.name,(select json_agg(s order by sort_order) from product_sizes s where s.product_id=p.id) product_sizes from products p order by p.created_at desc) q"):[];
  const catalogs=backup?await value("select json_agg(q) from (select c.id,c.product_id,c.sku,(select json_agg(m) from catalog_size_map m where m.catalog_id=c.id) size_map from catalogs c order by c.created_at desc) q"):[];
  for(const c of catalogs){c.size_map??=[];c.product=products.find(p=>p.id===c.product_id)}
  await db.exec("set role anon");
  await assert.rejects(info(),/permission denied/);
  await db.exec("set role authenticated");
  await login(account);
  if(!backup){
    await db.exec(`insert into meesho_order_imports(user_id,sub_order_no,sku,size,status,qty,order_date)
       select auth.uid(),i::text,'Test','S','DELIVERED',1,'2026-12-23'::date-(i%110) from generate_series(1,1700)i;
       insert into meesho_return_imports(user_id,suborder_number,sku,size,type_of_return,transit_status,return_created_date)
       select auth.uid(),i::text,'Test','S','Customer Return','completed_delivered','2026-12-23'::date-(i%110) from generate_series(1,202)i`);
  }
  const orders=await value("select json_agg(o order by sub_order_no) from meesho_order_imports o");
  const returns=await value("select json_agg(r) from meesho_return_imports r");
  const stats=await info();
  assert.equal(stats.orders,orders.length);
  assert.equal(stats.inTransit+stats.completedDelivered,returns.length);
  let forecasts=0;
  for(const [date,include] of [["2026-12-23",false],["2026-12-24",true],["2026-12-24",false],["2026-09-17",false],["2026-05-03",false]]){
    const compact=await summary(date,include);
    if(!forecasts)console.log("Demand bytes",Buffer.byteLength(JSON.stringify(compact)));
    for(const h of ["week","7","14","28"]){
      const old=original.forecastDemand(orders,products,catalogs,date,h,include);
      const next=now.forecastDemand(compact,products,catalogs,date,h,include);
      assert.deepStrictEqual(next,old);
      forecasts++;
    }
  }
  console.log("Matched",forecasts,"full forecast outputs");
  const {sku,size}=orders.find(o=>o.sku && o.size && o.status==="DELIVERED");
  let reports=0;
  for(const [from,to,skus=[],sizes=[]] of [[null,null],["2026-11-01","2026-11-30"],["2026-12-01",null],[null,"2026-06-20"],[null,null,[sku]],[null,null,[],[size]],["2026-12-02","2026-12-19",[sku],[size]],["1990-01-01","1990-01-02"]]){
    const keep=(o,d)=>(!from||d&&d>=from)&&(!to||d&&d<=to)&&(!skus.length||skus.includes(o.sku?.trim()))&&(!sizes.length||sizes.includes(o.size?.trim()));
    const old=original.analyseReturns(orders.filter(o=>keep(o,o.order_date)),returns.filter(o=>keep(o,o.return_created_date)));
    const compact=await report(from,to,skus,sizes);
    if(!reports)console.log("Returns bytes",Buffer.byteLength(JSON.stringify([stats,compact])));
    const next=now.expandReturnSummary(compact);
    // Equal counts can tie for third place. Compare the full reason maps as well as the ranked counts.
    for(const a of [next,old])for(const row of a.bySkuSize)row.topReasons=row.topReasons.map(pair=>pair[1]);
    assert.deepStrictEqual(next,old);
    reports++;
  }
  console.log("Matched",reports,"returns reports including counts, rates and full reasons");
  if(backup){
    const {renderCheck}=await import("./test-storage-render.mjs");
    const today=new Date(Date.now()+19800000).toISOString().slice(0,10);
    await db.exec("reset role");
    const daily=async(kind)=>value(`select coalesce(json_agg(q),'[]') from (
      select o.*, json_build_object('id',p.id,'name',p.name,'sku',p.sku) as product,
        case when c.id is not null then json_build_object('id',c.id,'name',c.name,'sku',c.sku) end catalog,
        (select json_agg(json_build_object('id',it.id,'qty',it.qty,'product_size_id',it.product_size_id,'product_sizes',json_build_object('size_label',s.size_label,'cost',s.cost,'packing_cost',s.packing_cost))) from ${kind}_items it join product_sizes s on s.id=it.product_size_id where it.${kind}_id=o.id) as ${kind}_items
      from ${kind}s o join products p on p.id=o.product_id left join catalogs c on c.id=o.catalog_id
      where o.user_id=$1 order by o.created_at desc)q`,account);
    const daily_orders=await daily("daily_order"),restocks=await daily("restock");
    await db.exec("set role authenticated");
    const velocity={};
    const sales=daily_orders.map(o=>({...o,date:o.order_date,items:o.daily_order_items.map(it=>{
      velocity[it.product_size_id]=(velocity[it.product_size_id]??0)+it.qty;
      return {...it,size_label:it.product_sizes.size_label,unitCost:Number(it.product_sizes.cost)+Number(it.product_sizes.packing_cost)};
    })}));
    await renderCheck(backup,{products,catalogs,meesho_import_stats:stats,daily_orders,restocks,
        report:sales,sales_velocity:velocity,production_plans:[],lot_reconciliation:[]},
      {meesho_order_imports:orders,meesho_return_imports:returns},
      {meesho_order_imports:await summary(today,false),meesho_return_imports:now.expandReturnSummary(await report())});
  }
  if(process.argv[4]){
    const bundle=await build({stdin:{contents:'export * from "./src/lib/importMeeshoCsv"; export * from "./src/lib/parseMeeshoCsv";',resolveDir:process.cwd()},
      plugins:[{name:"isolated-db",setup(c){
        c.onResolve({filter:/\/supabase$/},()=>({path:"mock",namespace:"local"}));
        c.onLoad({filter:/.*/,namespace:"local"},()=>({contents:"export const supabase=globalThis.localOnly"}));
      }}],platform:"node",format:"esm",write:false,bundle:true});
    globalThis.localOnly={async rpc(name,p){
      assert.equal(name,"sc_import_batch");return {data:await batch(p.p_kind,p.p_rows,p.p_owner)};
    }};
    const imp=await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
    await db.exec("begin");
    try{
      for(const path of process.argv.slice(4)){
        const body=readFileSync(path,"utf8");
        const time=imp.exportTime(path);
        assert.ok(time);
        const kind=path.includes("intransit")?"in_transit":path.includes("completed_delivered")?"completed_delivered":"orders";
        const parsed=kind==="orders"?await imp.parseOrdersCsv(body,true):await imp.parseReturnsCsv(body,kind);
        const rows=parsed.map(o=>({...o,exportedAt:time}));
        const save=()=>kind==="orders"?imp.upsertOrders(rows,account):imp.upsertReturns(rows,kind,account);
        const r=await save();
        console.log("CSV",kind,time,rows.length,r);
        assert.equal(r.imported,0);
        if(kind==="orders" && path.includes("Orders_2026-11-01") && time.startsWith("2026-12-23")){
          assert.equal(r.updated,769);
          assert.equal(r.blocked,22);
        }else assert.equal(r.updated,0);
        const again=await save();
        assert.equal(again.imported+again.updated,0);
      }
    }finally{await db.exec("rollback")}
  }
  await login(other);
  assert.equal((await info()).orders,0);
  assert.equal((await summary('2026-12-23',false)).total,0);
  assert.deepEqual((await report()).groups,[]);
  await assert.rejects(batch("orders",[{sub_order_no:"new",status:"DELIVERED"}]),/Sign in/);
  await login(account);
  const order={sub_order_no:"new",status:"SHIPPED",qty:2,source_exported_at:"2026-01-03T10:00:00Z"};
  const ret={suborder_number:"new",transit_status:"in_transit",expected_delivery_date:"2026-01-09",source_exported_at:"2026-01-03T10:00:00Z"};
  for(const [kind,row,change] of [["orders",order,{status:"DELIVERED"}],["returns",ret,{transit_status:"completed_delivered",delivered_date:"2026-01-08",expected_delivery_date:null}]]){
    assert.equal((await batch(kind,[row])).imported,1);
    assert.equal((await batch(kind,[row])).unchanged,1);
    assert.equal((await batch(kind,[{...row,...change,source_exported_at:"2026-01-01T10:00:00Z"}])).blocked,1);
    assert.equal((await batch(kind,[{...row,...change,source_exported_at:"2026-01-07T10:00:00Z"}])).updated,1);
    assert.equal((await batch(kind,[{...row,source_exported_at:null}])).blocked,1);
    assert.equal((await batch(kind,[{...row,source_exported_at:"2026-01-09T10:00:00Z"}])).blocked,1);
  }
  assert.equal(await value("select expected_delivery_date from meesho_return_imports where suborder_number='new'"),null);
  assert.equal((await info()).orders,stats.orders+1);
  assert.equal((await info()).completedDelivered,stats.completedDelivered+1);
  console.log("Passed owner isolation, insert, unchanged, stale, forward, regression and return cleanup checks");
}
try{await main()}catch(e){console.error((e.message||"").slice(0,650),e.stack?.split("\n").filter(s=>s.includes("test-storage.mjs")).join("\n").slice(0,300));process.exitCode=1}finally{await db.close()}
