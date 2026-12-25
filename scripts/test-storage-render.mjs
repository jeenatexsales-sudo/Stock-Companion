// Render both versions entirely offline. The stub supplies data only, never credentials.
import { build } from "esbuild";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const require=createRequire(import.meta.url);
const {StaticRouter}=require("react-router-dom/server");

async function pages(root,extra='') {
  const result=await build({
    stdin:{contents:["demand/DemandPage","returns/ReturnsPage","orders/OrdersPage","restock/RestockPage","reports/ReportsPage","inventory/InventoryPage","planning/ProductionPlanningPage"]
      .map(path=>'export { default as '+path.split('/')[1]+' } from "./src/pages/'+path+'";').join("\n")+extra,resolveDir:resolve(root)},
    alias:{"@":resolve(root,"src")},loader:{".css":"empty"},jsx:"automatic",
    bundle:true,packages:"external",write:false,platform:"node",format:"cjs",
    plugins:[{name:"offline",setup(c){
      c.onResolve({filter:/\/(supabase|use-auth)$|^@tanstack\/react-query$|\?url$/},args=>({path:args.path,namespace:"mock"}));
      c.onLoad({filter:/.*/,namespace:"mock"},({path})=>({contents:path.endsWith("?url")?'export default ""':
        path.endsWith("/supabase")?'export const supabase={}':
        path.endsWith("/use-auth")?'export const useAuth=()=>({user:{id:"test"}})':
        'export const useMutation=()=>({}),queryOptions=o=>o,useQueryClient=()=>({}),useQuery=({queryKey})=>({isSuccess:true,data:globalThis.testData[queryKey[0]]});'}));
    }}]
  });
  const mod={exports:{}};
  new Function("module","exports","require",result.outputFiles[0].text)(mod,mod.exports,require);
  return mod.exports;
}
export async function renderCheck(backup,shared,oldData,newData){
  const before=await pages(backup+"/source");
  const after=await pages(".");
  try{
    for(const name of Object.keys(before)){
      const html=(component,version)=>{
        globalThis.testData={...shared,...version};
        return renderToStaticMarkup(React.createElement(StaticRouter,{location:"/"},React.createElement(component)));
      };
      const a=html(before[name],oldData),b=html(after[name],newData);
      const numbers=s=>s.replace(/<[^>]*>/g," ").match(/\d[\d.,]*/g);
      assert.deepEqual(numbers(a),numbers(b),name+" displayed values changed");
      assert.ok(b.length>500 && !b.includes("Couldn’t load"),name+" failed to render");
      console.log(name,a===b?"identical markup":"matched displayed figures");
    }
  }finally{delete globalThis.testData}
}

export async function renderInventoryChecks(shared,expected){
  const components=await pages(".", '\nexport { LotsPanel } from "./src/pages/reports/ReportsPage";');
  const render=name=>renderToStaticMarkup(React.createElement(StaticRouter,{location:"/"},
    React.createElement(components[name]))).replace(/<[^>]*>/g," ").replace(/\s+/g," ");
  try{
    globalThis.testData=shared;
    const stock=render("InventoryPage");
    for(const value of [...expected.stock,"Partial value"])assert.ok(stock.includes(value),value);
    const planning=render("ProductionPlanningPage");
    assert.ok(planning.includes("Upload "+expected.upload+" · Produce "+expected.produce+" units"));
    assert.ok(planning.includes(expected.unmapped+" historical units need mapping"));
    const lots=render("LotsPanel");
    assert.match(lots,/Unlinked/);
    assert.ok(lots.includes(String(expected.receipt)));
    assert.doesNotMatch(lots,/Matched/);
    console.log("Rendered actual Inventory, Planning and unlinked lot report successfully.");
  }finally{delete globalThis.testData;}
}
