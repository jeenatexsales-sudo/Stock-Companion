// Exercise the same database routines as the app in an isolated, in-memory PostgreSQL instance.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { randomUUID as uuid } from "node:crypto";
import assert from "node:assert/strict";

const db = new PGlite();
const sql = async (q,...args) => (await db.query(q,args)).rows;
const first = async (...args) => (await sql(...args))[0];
const script = path => db.exec(readFileSync(path,"utf8"));
const [owner,other,shirt,shorts,small,medium,large,a,b] = Array.from({length:9},()=>uuid());
const item = (product_size_id,size_label,qty) => ({product_size_id,size_label,qty});
const amounts = [item(small,"S",4),item(medium,"M",6)];
const save = (p=shirt,items=amounts,reason="new_production",request=uuid()) =>
  sql("select public.post_product_restock($1,$2,current_date,$3,$4,' LOT-42 ','  Test run  ')",request,p,JSON.stringify(items),reason);
const stock = () => sql("select size_label,stock_qty,uploaded_qty,opening_qty from product_sizes order by size_label");
const login = user => sql("select set_config('test.uid',$1,false)",user);
try {
  await script("scripts/test-inventory-schema.sql");
  await sql("insert into auth.users values ($1),($2)",owner,other);
  await login(owner);
  await sql("insert into products(id,user_id,name) values($1,$2,'Shirt'),($3,$2,'Shorts')",shirt,owner,shorts);
  await sql("insert into product_sizes(id,product_id,user_id,size_label,stock_qty) values($1,$2,$3,'S',5),($4,$2,$3,'M',0),($5,$6,$3,'L',0)",small,shirt,owner,medium,large,shorts);
  await sql("insert into catalogs(id,product_id,user_id,sku,name) values ($1,$2,$3,'A','First'),($4,$2,$3,'B','Second')",a,shirt,owner,b);
  await script("supabase/migrations/202612220001_split_stock.sql");
  await script("supabase/migrations/20261223111144_product_restock.sql");
  await sql("select inventory_transfer($1,$2,'opening',$3,null)",uuid(),shirt,JSON.stringify([{product_size_id:small,total:5,opening:5,uploaded:0,qty:5}]));
  const baseline = await stock();
  await sql("set role anon");
  await assert.rejects(save(),/permission denied/);
  await sql("reset role");
  await sql("set role authenticated");
  const request = uuid();
  await save(shirt,amounts,"new_production",request);
  await save(shirt,amounts,"new_production",request);
  await assert.rejects(save(shirt,[amounts[0]],"new_production",request),/Already submitted/);
  await sql("reset role");
  const entries=await sql("select id,product_id,catalog_id,lot_no,reason,note from restocks");
  assert.equal(entries.length,1);
  const id=entries[0].id;
  assert.deepEqual(entries[0],{id,product_id:shirt,catalog_id:null,lot_no:"LOT-42",reason:"new_production",note:"Test run"});
  assert.deepEqual(await stock(),baseline.map(s=>({...s,stock_qty:s.stock_qty+({S:4,M:6,L:0}[s.size_label])})));
  assert.equal((await first("select sum(qty)::int as qty from restock_items where restock_id=$1",id)).qty,10);
  assert.match((await first("select description from undo_log where payload->>'restock_id'=$1",id)).description,/Shirt/);
  await sql("select inventory_revert('restock',$1)",id);
  assert.deepEqual(await stock(),baseline);
  assert.ok((await first("select undone_at from undo_log where payload->>'restock_id'=$1",id)).undone_at);
  await assert.rejects(save(shirt,[]),/at least one/);
  await assert.rejects(save(shirt,[amounts[0],amounts[0]]),/once/);
  await assert.rejects(save(shirt,[amounts[0],item(large,'L',2)]),/sizes changed/);
  await assert.rejects(save(shirt,[item(small,'XS',1)]),/sizes changed/);
  for (const bad of [0,-1,0.5,null]) await assert.rejects(save(shirt,[item(small,'S',bad)]));
  await assert.rejects(save(shirt,amounts,"wrong"),/reason/);
  await login(other);
  await assert.rejects(save(),/unavailable/);
  await login(owner);
  assert.deepEqual(await stock(),baseline);
  assert.equal((await sql("select id from restocks")).length,0);
  for(const reason of ["new_production","cancelled_order","return_repack"]) {
    await save(shorts,[item(large,'L',3)],reason);
    const r=await first("select * from restocks where reason=$1",reason);
    assert.equal(r.catalog_id,null);
    assert.equal(r.lot_no,reason==="new_production" ? "LOT-42" : null);
    assert.equal(r.product_id,shorts);
  }
  assert.equal((await first("select stock_qty from product_sizes where id=$1",large)).stock_qty,9);
  console.log("Passed product restocking with multiple and zero catalogs, size validation, reason, lot, stock split, permissions, rollback, retries and undo.");
} catch(e) {
  console.error(e.message,e.where??"",e.stack?.split("\n").slice(1,4).join("\n"));
  process.exitCode=1;
} finally {await db.close();}
