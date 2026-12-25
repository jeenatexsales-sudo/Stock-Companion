// Create a private, offline review copy outside the project. Never put exports in public/ or dist/.
// node scripts/preview-meesho.mjs path/to/Inventory-Update-File_....xlsx path/to/links.json ../review.html
import {build} from "esbuild";
import postcss from "postcss";
import tailwind from "tailwindcss";
import config from "../tailwind.config.js";
import {readFile, writeFile, stat, realpath} from "node:fs/promises";
import {basename, dirname, isAbsolute, relative, sep} from "node:path";

const [, , source, mappingFile, target] = process.argv;
if (!source || !mappingFile || !target?.endsWith(".html")) throw Error("Expected inventory XLSX, local mapping snapshot and a new private HTML path.");
const rel = relative(await realpath("."),await realpath(dirname(target)));
if (rel !== ".." && !rel.startsWith(".."+sep) && !isAbsolute(rel)) throw Error("Keep the private preview outside the project.");
const links = JSON.parse((await readFile(mappingFile,"utf8")).replace(/^\uFEFF/,""));
const products = Array.isArray(links) ? links : links.products;
const catalogs = Array.isArray(links) ? products.flatMap(p=>p.catalogs) : links.catalogs;
// Keep opaque IDs local to the join. No quantities, costs, images or account details.
const ids = new Map();
function alias(id) {
  if (!id) return null;
  if (!ids.has(id)) ids.set(id,String(ids.size+1));
  return ids.get(id);
}
const mappings = catalogs.map(c=>{
  const p = products.find(p=>p.id===c.product_id);
  return {sku:c.sku,product_id:alias(c.product_id),product:p ? {
    id:alias(p.id), name:p.name, product_sizes:p.product_sizes.map(s=>({
      id:alias(s.id),product_id:alias(s.product_id),size_label:s.size_label
    }))
  }:null, size_map:c.size_map.map(m=>({catalog_size_label:m.catalog_size_label,product_size_id:alias(m.product_size_id)}))};
});
const date = new Intl.DateTimeFormat("en-IN",{timeZone:"Asia/Kolkata",day:"numeric",month:"short",year:"numeric",
  hour:"numeric",minute:"2-digit",hour12:true}).format(new Date(links.capturedAt ?? (await stat(mappingFile)).mtime))+" IST";
const result = await build({entryPoints:["scripts/preview-meesho.tsx"],platform:"browser",bundle:true,write:false,
  minify:true,loader:{".css":"empty"},metafile:true,define:{
    SOURCE_FILE:JSON.stringify(basename(source)),SOURCE_BYTES:JSON.stringify((await readFile(source)).toString("base64")),
    SAVED_LINKS:JSON.stringify(mappings),LINKS_DATE:JSON.stringify(date)
  }});
if (Object.keys(result.metafile.inputs).some(name=>/supabase|queries\.ts/i.test(name))) throw Error("Unexpected database dependency.");
const css = (await postcss([tailwind({...config, content:[...config.content, "./scripts/preview-meesho.tsx"]})]).process(
  await readFile("src/index.css","utf8"), {from:"src/index.css"})).css;
const sheet = await readFile("src/pages/inventory/meesho.css","utf8");
const js = result.outputFiles[0].text.replace(/<\/script/gi,"<\\/script");
const html = '<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; connect-src \'none\'; base-uri \'none\'; form-action \'none\'">'+
  '<title>Meesho inventory | Stock Companion</title><style>'+css+'\n.inventory-page{container:inventory / inline-size}\n'+sheet+
  '</style></head><body><div id="root">Checking workbook…</div><script>'+js+'</script></body></html>';
await writeFile(target,html,{flag:"wx"});
console.log("Private preview created:", target);
