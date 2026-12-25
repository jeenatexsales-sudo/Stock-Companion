// Pure preview tests. The TS module graph must contain no database code.
import assert from "node:assert/strict";
import {build} from "esbuild";
const result = await build({stdin:{contents:'export * from "./src/lib/meeshoInventory"; export * from "./src/lib/inventoryBackup"',resolveDir:process.cwd()},
  write:false,format:"esm",bundle:true,platform:"node",metafile:true});
assert.ok(!Object.keys(result.metafile.inputs).some(k=>k.includes("supabase")));
const {headers, validateInventory, reconcileInventory, inventoryBackup} =
  await import("data:text/javascript;base64,"+Buffer.from(result.outputFiles[0].contents).toString("base64"));
const source="Inventory-Update-File_2026-12-23T15-28-54_1.xlsx";
const input = [
  {line:1,cells:[...headers]}, {line:2,cells:Array(9).fill("").concat("Current system stock count")},
  {line:3,cells:["1","Catalog","50","Shorts","20"," abc ","1","1–2 Years","ALL","10","777"]},
  {line:4,cells:["2","Catalog","50","Shorts","20"," abc ","2","2-3 Years","ALL","0","888"]},
  {line:5,cells:["3","Catalog","50","Other","21","XYZ","1","1-2 Years","ALL","7",""]},
];
const read = rows=>validateInventory(source,rows);
const file = read(input);
assert.equal(file.exported,"2026-12-23T15:28:54+05:30");
assert.equal(file.total,17);
assert.throws(()=>validateInventory("undated.xlsx",input));
assert.throws(()=>validateInventory(source.replace("12-23","02-30"),input));
for (const [row,col,value] of [[0,9,"YOUR STOCK COUNT"],[1,9,""],[2,9,"-1"],[2,9,""],[2,9,"1e3"],[2,9,"1.2"],
    [2,9,"9007199254740992"],[2,2,"a"],[2,4,""],[2,6,""],[2,7," "],[2,5,""],[2,8,"IN_STOCK"],[2,0,"3"],[3,6,"1"]]) {
  const v = structuredClone(input); v[row].cells[col]=value;
  assert.throws(()=>read(v));
}
assert.throws(()=>read(input.slice(0,2)));
assert.throws(()=>read(input.filter(r=>r.line!==4)));
const size={id:"s",product_id:"p",size_label:"S",stock_qty:5,uploaded_qty:1,opening_qty:0};
const product={id:"p",name:"Product",image_url:"omit-me",product_sizes:[size],catalogs:[{id:"c",sku:"ABC"}]};
const catalog={id:"c",sku:"ABC",name:"Catalog",product_id:"p",product,
  size_map:[{id:"m",product_size_id:"s",catalog_size_label:"1 - 2 YEARS"}]};
const before=JSON.stringify({product,catalog,file});
const data = reconcileInventory(file,[catalog]);
assert.deepEqual(data.rows.map(r=>r.status),["Linked","No size link","No SKU link"]);
assert.deepEqual(data.linked,{count:1,units:10});
assert.deepEqual(data.review,{count:2,units:7});
assert.equal(reconcileInventory(file,undefined).review.units,17);
assert.equal(reconcileInventory(file,[catalog,catalog]).rows[0].status,"Ambiguous");
assert.equal(reconcileInventory(file,[{...catalog,size_map:[...catalog.size_map,...catalog.size_map]}]).rows[0].status,"Ambiguous");
assert.equal(reconcileInventory(file,[{...catalog,product_id:"other"}]).rows[0].status,"Broken link");
const repeated=structuredClone(input); repeated[4].cells[5]="ABC";
assert.equal(reconcileInventory(read(repeated),[catalog]).rows[0].status,"Ambiguous");
repeated[4].cells[7]="9-10 Years";
assert.equal(reconcileInventory(read(repeated),[catalog]).rows[0].status,"Ambiguous");
assert.throws(()=>reconcileInventory({...file,total:99},[catalog]));
assert.equal(reconcileInventory(file,[{...catalog,sku:"Not listed"}]).absent.length,1);
const snapshot = inventoryBackup([product],[catalog],"2026-12-23T12:00:00Z");
assert.deepEqual(snapshot.counts,{products:1,sizes:1,catalogs:1,mappings:1,physical:5,uploaded:1,opening:0});
const saved=JSON.stringify(snapshot);
assert.ok(!saved.includes("omit-me"));
assert.deepEqual(JSON.parse(saved).products[0].product_sizes,[size]);
assert.equal(JSON.parse(saved).catalogs[0].size_map[0].product_size_id,"s");
assert.throws(()=>inventoryBackup([{...product,product_sizes:[{...size,stock_qty:0}]}],[catalog],""));
assert.throws(()=>inventoryBackup([product],[],""));
assert.throws(()=>inventoryBackup([product],[{...catalog,size_map:[{...catalog.size_map[0],product_size_id:"missing"}]}],""));
assert.equal(JSON.stringify({product,catalog,file}),before);
console.log("Passed: source time, system counts, row validation, missing and ambiguous links, reconciliation, backup round-trip and input immutability.");
