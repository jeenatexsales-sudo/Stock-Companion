import { build } from "esbuild";
import assert from "node:assert/strict";
import { QueryClient } from "@tanstack/react-query";

let requests=0;
globalThis.mockDB={rpc(name){
  requests++;
  assert.equal(name,"sc_return_summary");
  return {abortSignal:async()=>({data:{groups:[],customer:0,rto:0}})};
}};
const bundle=await build({stdin:{contents:['pages','analyticsQueries','parseMeeshoCsv','importMeeshoCsv','productImage']
  .map(name=>'export * from "./src/lib/'+name+'";').join("\n"),resolveDir:process.cwd()},
  plugins:[{name:"mock",setup(c){
    c.onResolve({filter:/\/supabase$/},()=>({path:"db",namespace:"local"}));
    c.onLoad({filter:/.*/,namespace:"local"},()=>({contents:"export const supabase=globalThis.mockDB"}));
  }}],platform:"node",format:"esm",write:false,bundle:true});
const {readPages,returnSummaryQuery,refreshImports,prepareProductImage,mergeOrder,exportTime}=
  await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

for(const n of [0,500,1000,1234,15678]){
  const input=Array.from({length:n},(_,i)=>i);
  const result=await readPages(async(start,end)=>({data:input.slice(start,Math.min(start+400,end+1)),error:null,count:n}));
  assert.deepEqual(result,input);
}
await assert.rejects(readPages(async()=>({data:[],count:700,error:null})),/Incomplete/);
await assert.rejects(readPages(async(start)=>({data:[1],count:start?3:2,error:null})),/changed/);

const qc=new QueryClient({defaultOptions:{queries:{retry:false}}});
const filter={from:"",to:"",skus:new Set(["X","Y"]),sizes:new Set()};
const fetch=(owner,change={})=>qc.fetchQuery(returnSummaryQuery(owner,{...filter,...change}));
await fetch("a");
await fetch("a",{skus:new Set(["Y","X"]),minDelivered:10});
assert.equal(requests,1);
await fetch("b");
await fetch("a",{from:"2026-12-10"});
assert.equal(requests,3);
await refreshImports(qc,true);
await fetch("a");
assert.equal(requests,4);
qc.clear();

const date=exportTime("Orders_2026-11-01_2026-11-30_2026-12-23_14_54-14_59_1234567.csv");
assert.equal(date,"2026-12-23T14:54:00+05:30");
assert.equal(exportTime("intransit_____2026-12-17_16_0-16_59_1628__.csv"),"2026-12-17T16:00:00+05:30");
assert.equal(exportTime("renamed.csv"),null);
assert.equal(exportTime("bad_2026-02-30_14_54-14_59_1234567.csv"),null);
const map=new Map();
for(const exportedAt of [date,null,"2026-09-20T20:00:00+05:30"])mergeOrder(map,{subOrderNo:"1",exportedAt});
assert.equal(map.get("1").exportedAt,date);

const file=new File([new Uint8Array(340000)],"photo.jpg",{type:"image/jpeg"});
assert.equal(await prepareProductImage(file),file);
let closed=0;
globalThis.createImageBitmap=async()=>({width:3200,height:2400,close:()=>closed++});
const canvas={getContext:()=>({drawImage(){}}),toBlob:callback=>callback(new Blob(["output"],{type:"image/webp"}))};
globalThis.document={createElement:()=>canvas};
const image=await prepareProductImage(file);
assert.equal(image.name,"photo.webp");
assert.equal(canvas.width,1600);assert.equal(canvas.height,1200);
canvas.toBlob=cb=>cb(null);
assert.equal(await prepareProductImage(file),file);
assert.equal(closed,2);
console.log("Passed pagination, cache isolation, refresh, file dates, merging and image resize/fallback checks.");
