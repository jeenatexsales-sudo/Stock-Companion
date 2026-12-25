import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { randomUUID as uuid } from "node:crypto";
import assert from "node:assert/strict";
import { build } from "esbuild";

const db=new PGlite();
const sql=(q,...args)=>db.query(q,args).then(r=>r.rows);
const scalar=async(q,...args)=>Object.values((await sql(q,...args))[0])[0];
const file=path=>readFileSync(path,"utf8");
const [user, other, product, size, size2, cat, cat2]=Array.from({length:7},()=>uuid());
async function run(){
  await db.exec(file("scripts/test-inventory-schema.sql"));
  await sql("select set_config('test.uid',$1,false)",user);
  await sql("insert into auth.users values ($1),($2)",user,other);
  await sql("insert into products(id,user_id,name) values($1,$2,'Test shorts')",product,user);
  await sql("insert into product_sizes(id,product_id,user_id,size_label,stock_qty) values($1,$2,$3,'S',15),($4,$2,$3,'M',0)",size,product,user,size2);
  await sql("insert into catalogs(id,product_id,user_id,sku,name) values($1,$2,$3,'A','First'),($4,$2,$3,'B','Second')",cat,product,user,cat2);
  await sql("insert into catalog_size_map(user_id,catalog_id,product_size_id,catalog_size_label) values($1,$2,$3,'1-2 Years'),($1,$4,$3,'1-2 Years')",user,cat,size,cat2);
  const line=(qty,order_no,product_size_id=size)=>({product_size_id,qty,online_size:"1 – 2 Years",order_no});
  const historical=await scalar("select apply_daily_order($1,current_date,null,$2)",cat,JSON.stringify([line(3)]));
  await db.exec(file("supabase/migrations/202612220001_split_stock.sql"));
  const check=async(total,uploaded,opening=0)=>{
    const [s]=await sql("select stock_qty,uploaded_qty,opening_qty from product_sizes where id=$1",size);
    assert.deepEqual(s,{stock_qty:total,uploaded_qty:uploaded,opening_qty:opening});
  };
  const transfer=(kind,qty,total,uploaded,opening=0,key=uuid())=>sql("select inventory_transfer($1,$2,$3,$4,null)",key,product,kind,
    JSON.stringify([{product_size_id:size,qty,total,uploaded,opening}]));
  const batch=(items,b=false)=>({catalog_id:b?cat2:cat,product_id:product,sku:b?'B':'A',items});
  const post=(kind,batches,key=uuid())=>sql("select inventory_post($1,$2,current_date,null,$3,'new_production','TestLot')",key,kind,JSON.stringify(batches));
  const revert=(kind,id)=>sql("select inventory_revert($1,$2)",kind,id);
  await check(12,0,12);
  await assert.rejects(post('daily',[batch([line(1)])]),/opening split/);
  const first=uuid();
  await post('restock',[batch([line(8)])],first);
  await post('restock',[batch([line(8)])],first);
  await check(20,0,12);
  assert.equal(await scalar("select lot_no from restocks"),"TestLot");
  await assert.rejects(transfer('opening',13,20,0,12),/Review/);
  await transfer('opening',5,20,0,12);
  await check(20,5);
  const req=uuid();
  await transfer('upload',7,20,5,0,req);
  await transfer('upload',7,20,5,0,req);
  await check(20,12);
  await assert.rejects(transfer('upload',7,20,5),/changed/);
  await assert.rejects(transfer('upload',9,20,12),/Insufficient/);
  await assert.rejects(transfer('unlist',13,20,12),/Insufficient/);
  await assert.rejects(post('daily',[batch([line(13)])]),/only 12 uploaded/);
  await assert.rejects(post('label',[batch([line(4,'1')]),batch([line(9,'2')],true)]),/only 8 uploaded/);
  assert.equal(await scalar("select count(*)::int from daily_orders"),1);
  await check(20,12);
  await post('label',[batch([line(3,'11'),line(1,'12')]),batch([line(1,'13')],true)]);
  await check(15,7);
  await assert.rejects(post('manifest',[batch([line(1,'11')])]),/already packed/);
  await assert.rejects(post('label',[batch([line(1,'14',size2)])]),/mapping changed/);
  await check(15,7);
  const packed=await scalar("select daily_order_id from inventory_packed_orders where sub_order='11'");
  await revert('daily',packed);
  await assert.rejects(revert('daily',packed),/already undone/);
  await check(19,11);
  await transfer('upload',2,19,11);
  const restocked=await scalar('select id from restocks');
  await assert.rejects(revert('restock',restocked),/Insufficient/);
  await transfer('unlist',2,19,13);
  await revert('restock',restocked);
  await check(11,11);
  await revert('daily',historical);
  await check(14,14);
  // Old tabs still use the original RPCs. A nested call must restore its
  // caller’s setting within the same transaction, including after failures.
  await db.exec("begin");
  await sql("select set_config('stock_companion.entry','outer',true)");
  const entry=()=>scalar("select current_setting('stock_companion.entry',true)");
  const legacyOrder=await scalar("select apply_daily_order($1,current_date,null,$2)",cat,JSON.stringify([line(2)]));
  assert.equal(await entry(),"outer");
  await check(12,12);
  await sql("select revert_daily_order($1)",legacyOrder);
  assert.equal(await entry(),"outer");
  await check(14,14);
  const legacyRestock=await scalar("select apply_restock($1,current_date,null,$2,'new_production','Test')",cat,JSON.stringify([line(3)]));
  assert.equal(await entry(),"outer");
  await check(17,14);
  await sql("select revert_restock($1)",legacyRestock);
  assert.equal(await entry(),"outer");
  await check(14,14);
  await db.exec("savepoint fail_pack");
  await assert.rejects(sql("select apply_daily_order($1,current_date,null,$2)",cat,JSON.stringify([line(15)])),/Insufficient uploaded/);
  await db.exec("rollback to fail_pack");
  assert.equal(await entry(),"outer");
  await check(14,14);
  await db.exec("rollback");
  await assert.rejects(sql("update product_sizes set stock_qty=1 where id=$1",size),/Refresh/);
  await assert.rejects(sql("update product_sizes set size_label='DM' where id=$1",size),/in use/);
  await assert.rejects(sql("delete from product_sizes where id=$1",size),/in use/);
  await assert.rejects(sql("update catalog_size_map set product_size_id=$1",size2),/Refresh/);
  const payload={sku:"A",product_id:product,name:"First",description:null};
  const getLinks=()=>sql("select id,product_size_id,catalog_size_label from catalog_size_map where catalog_id=$1 order by id",cat);
  const saved=await getLinks();
  const save=(links,expected=saved)=>sql("select inventory_save_catalog($1,$2,$3,$4)",cat,{...payload,links:expected},payload,JSON.stringify(links));
  await save(saved);
  assert.deepEqual(await getLinks(),saved);
  await assert.rejects(save([...saved,{catalog_size_label:"1 – 2 years",product_size_id:size2}]),/only once/);
  await assert.rejects(save([{...saved[0],product_size_id:uuid()}]),/does not belong/);
  await save(Array.from({length:12},(_,i)=>({catalog_size_label:(i+1)+"-"+(i+2)+" Years",product_size_id:i<5?size:size2})));
  assert.equal((await getLinks()).length,12);
  await assert.rejects(save(saved),/another device/);
  assert.equal((await getLinks()).length,12);
  await sql("select set_config('test.uid',$1,false)",other);
  await db.exec("set role authenticated");
  assert.equal(await scalar("select count(*)::int from inventory_events"),0);
  await assert.rejects(transfer("unlist",2,14,14),/no rows/);
  await assert.rejects(post("daily",[batch([line(1)])]),/Catalog changed/);
  await db.exec("reset role");
  await check(14,14);
  console.log("PostgreSQL passed: opening, restock, split, packing, concurrent snapshots, rollback, undo, mapping conflicts, user isolation");
}
try { await run(); } catch (e) {console.error(e.message,e.where,e.detail,e.stack?.slice(0,650));process.exitCode=1;} finally {await db.close();}


// Exercise the same matching and transfer helpers used by the React screens.
const bundled=await build({stdin:{contents:'export * from "./src/lib/inventory"; export * from "./src/pages/inventory/inventoryView"; export { buildPackingList } from "./src/lib/packingList"; export { indiaDate } from "./src/lib/utils";',
 resolveDir:process.cwd()},platform:"node",write:false,bundle:true,format:"esm"});
const helpers=await import("data:text/javascript;base64,"+Buffer.from(bundled.outputFiles[0].contents).toString("base64"));
const s={id:size,product_id:product,size_label:"S",stock_qty:10,uploaded_qty:4,opening_qty:0};
const oldLink={id:uuid(),catalog_size_label:"1-2 Years",product_size_id:size};
const listing={id:cat,product_id:product,sku:"SKU1",product:{id:product,name:"Kids shorts",product_sizes:[s]},size_map:[oldLink]};
assert.equal(helpers.findCatalogForSku([listing]," sku1 "),listing);
assert.equal(helpers.findCatalogForSku([listing],"Kids shorts"),undefined);
assert.equal(helpers.findCatalogForSku([listing,listing],"sku1"),undefined);
assert.equal(helpers.resolveStockSize(listing,"1 – 2 years"),s);
assert.equal(helpers.resolveStockSize({...listing,size_map:[oldLink,oldLink]},"1-2 years"),undefined);
assert.equal(helpers.resolveStockSize({...listing,size_map:[{...oldLink,product_size_id:size2}]},"1-2 years"),undefined);
assert.equal(helpers.resolveStockSize(listing,"11-12 years"),undefined);
const maprow=(label)=>({label,productSizeId:size});
assert.ok(helpers.validateMappings([maprow("1-2 Years"),maprow("1–2 YEARS")],[s]));
assert.equal(helpers.validateMappings([maprow("1-2 Years"),maprow("2-3 Years")],[s]),"");
assert.equal(helpers.notUploaded(s),6);
assert.equal(helpers.availableToPack({...s,uploaded_qty:0}),0);
assert.throws(()=>helpers.transferItems([s],"upload",{[size]:"7"}));
assert.throws(()=>helpers.transferItems([s],"upload",{[size]:"-1"}));
assert.throws(()=>helpers.transferItems([s],"upload",{[size]:"2.5"}));
assert.throws(()=>helpers.transferItems([{...s,opening_qty:6}],"opening",{}));
assert.equal(helpers.transferItems([{...s,opening_qty:6}],"opening",{[size]:"0"})[0].qty,0);
assert.equal(helpers.quantitiesBySize([true,true,false].map(include=>({include,sizeId:size,raw:{qty:3}}))).get(size),6);
assert.deepEqual(helpers.buildPackingList([{sku:"SKU1",size:"1-2 Years",qty:2}],[],[listing]).sizeTotals,{S:2});
assert.equal(helpers.indiaDate(new Date("2026-12-21T18:31:00Z")),"2026-12-22");
console.log("Client checks passed: exact SKU, mapped sizes, stale links, shared sizes, transfer limits, packing list and IST.");

// Overview and size tables share the same filter, even for a product with multiple SKUs.
const viewed = [
  {...s, cost:"90.50",packing_cost:"9.50"},
  {...s,id:size2,stock_qty:2,uploaded_qty:0,opening_qty:2,cost:100,packing_cost:10},
  {...s,id:"empty",stock_qty:0,uploaded_qty:0,cost:120,packing_cost:10},
];
const sampleStock = [{...listing.product,product_sizes:viewed,catalogs:[{sku:"A"},{sku:"B"}]}];
const received = helpers.activityBySize([{product_size_id:size,qty:3},{product_size_id:size,qty:5}]);
const shipped = helpers.activityBySize([{product_size_id:size,qty:1},{product_size_id:size2,qty:2}]);
const screen = (filter="all", search="") => helpers.inventoryView(sampleStock,search,filter,received,shipped);
assert.deepEqual(screen().totals, {incomplete:0,held:0,total:12,uploaded:4,pending:8,review:2,value:1220,pendingValue:820,uploadedValue:400,restocked:8,packed:3});
assert.deepEqual(screen("all"," b ").totals,screen().totals);
assert.equal(screen("all"," b ").visible[0].displaySku,"B");
assert.equal(screen("uploaded").totals.packed,1);
assert.equal(screen("uploaded").totals.pending,6);
assert.equal(screen("low").totals.value,220);
assert.equal(screen("low").totals.restocked,0);
assert.equal(screen("out").sizeCount,1);
assert.equal(screen("pending").sizeCount,2);
assert.equal(screen("review").totals.total,2);
assert.equal(screen("all","unrelated").visible.length,0);
const legacy = helpers.inventoryView([{product_sizes:[{...viewed[0],uploaded_qty:undefined}],name:"Legacy"}],"","all",received,shipped);
assert.equal(legacy.split,false);
assert.equal(legacy.totals.value,1000);
assert.equal(legacy.totals.uploaded,0);
console.log("Inventory view passed: shared SKUs, activity, valuation, status filters, search and legacy balances.");
