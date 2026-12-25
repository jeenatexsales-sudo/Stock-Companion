import { useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, FileSpreadsheet, Search, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { reconcileInventory, type InventoryFile, type Mapping } from "@/lib/meeshoInventory";
import { readMeeshoWorkbook } from "@/lib/meeshoWorkbook";
import "./meesho.css";

const fmt = (n:number) => n.toLocaleString("en-IN");
const variants = (n:number) => fmt(n)+(n===1 ? " variant" : " variants");
const dateTime = new Intl.DateTimeFormat("en-IN",{timeZone:"Asia/Kolkata",day:"numeric",month:"short",
  year:"numeric",hour:"numeric",minute:"2-digit",second:"2-digit",hour12:true});

export function downloadJson(name:string, value:unknown) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:"application/json"}));
  a.download = name;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href), 10000);
}

type Props = {
  file: InventoryFile | null;
  onFile: (file:InventoryFile|null)=>void;
  catalogs?: readonly Mapping[];
  mappingNote: string;
  backup?: React.ReactNode;
};

export function MeeshoPreview({file,onFile,catalogs,mappingNote,backup}:Props) {
  const picker = useRef<HTMLInputElement>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [version,setVersion] = useState(0);
  async function load(input: File) {
    setBusy(true);
    setError("");
    try {
      const next = await readMeeshoWorkbook(input);
      onFile(next);
      setVersion(v=>v+1);
    } catch(e) {
      setError((e instanceof Error ? e.message : "Could not read export.") +
        (file ? " The previous preview is still shown." : ""));
    } finally { setBusy(false); }
  }
  return <section className="ms-preview" aria-label="Meesho import preview">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-semibold tracking-tight">Meesho inventory</h2>
          <span className="ms-pill bg-slate-200/75 text-slate-700"><ShieldCheck size={14}/>Read-only snapshot</span>
        </div>
        <p className="mt-1 text-sm text-slate-600">Marketplace listings only. Warehouse stock and saved links stay unchanged.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {backup}
        <input type="file" ref={picker} className="hidden" aria-label="Meesho inventory workbook" accept=".xlsx"
          onChange={e=>{const next=e.target.files?.[0]; e.target.value=""; if(next) void load(next);}}/>
        <Button disabled={busy} onClick={()=>picker.current?.click()}><FileSpreadsheet size={17}/>
          {busy ? "Validating…" : file ? "Refresh from XLSX" : "Preview export"}</Button>
      </div>
    </header>
    {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {!file ? <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-10 text-center">
      <FileSpreadsheet className="mx-auto mb-3 text-emerald-800" size={30}/>
      <h3 className="font-semibold">Choose a Meesho inventory workbook</h3>
      <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-slate-600">Download the Excel file from Supplier Panel → Inventory.
        Keep its original filename. The preview reads SYSTEM STOCK COUNT and ignores YOUR STOCK COUNT.</p>
      <p className="mt-3 text-xs text-slate-500">The file stays in this tab. Reopen it after leaving Inventory or reloading.</p>
    </div> : <Snapshot key={version} file={file} catalogs={catalogs} mappingNote={mappingNote}
      clear={()=>{onFile(null);setError("");}} disabled={busy}/>}
  </section>;
}

function Snapshot({file,catalogs,mappingNote,clear,disabled}:{
  file:InventoryFile; catalogs?:readonly Mapping[]; mappingNote:string; clear:()=>void; disabled:boolean;
}) {
  const data = useMemo(()=>reconcileInventory(file,catalogs),[file,catalogs]);
  const [query,setQuery] = useState("");
  const [status,setStatus] = useState("");
  const [stock,setStock] = useState("");
  const [page,setPage] = useState(0);
  const counts = new Map<string,number>();
  for (const row of data.rows) counts.set(row.status,(counts.get(row.status) ?? 0)+1);
  const needle = query.trim().toLowerCase();
  const results = data.rows.filter(r=>
    (!status || (status==="review" ? r.status!=="Linked" : r.status===status)) &&
    (!stock || (stock==="positive" ? r.units>0 : !r.units)) &&
    (!needle || [r.style,r.productName,r.catalogName,r.catalogId,r.productId,r.variationId,r.variation,r.product,r.size]
      .some(s=>s?.toLowerCase().includes(needle))));
  const limit = 30;
  const current = Math.max(0,Math.min(page,Math.ceil(results.length/limit)-1));
  const start = current*limit;
  const filtered = !!(status || stock || needle);
  const cards = [
    {label:"System stock", key:"",units:file.total, count:data.rows.length, tone:""},
    {label:"Linked", key:"Linked",...data.linked, tone:"text-emerald-800"},
    {label:"To review", key:"review",...data.review, tone:"text-indigo-800"},
  ];
  return <>
    <div className="ms-box">
      <div className="ms-info">
        <div>
          <strong>Exported <time dateTime={file.exported}>{dateTime.format(new Date(file.exported))} IST</time></strong>
          <p className="mt-1 break-all text-xs text-slate-600">{file.source}</p>
        </div>
        <span className="text-xs font-medium text-slate-600">SYSTEM STOCK COUNT · Column J</span>
      </div>
      {file.scope !== "ALL" && <p className="bg-indigo-50 p-3 text-sm text-indigo-900">Partial export ({file.scope}). Missing listings are unknown.</p>}
      <div className="grid grid-cols-3 gap-2 p-3 sm:gap-3 sm:p-4">
        {cards.map(c=><button key={c.key} className={"ms-card " + c.tone} aria-pressed={status===c.key}
          onClick={()=>{setStatus(c.key); setStock(""); setQuery(""); setPage(0);}}>
          <span className="font-medium">{c.label}</span>
          <strong>{fmt(c.units)}</strong>
          <span className="text-slate-600">{variants(c.count)}</span>
        </button>)}
      </div>
      <div className="ms-foot">
        <span>{fmt(data.catalogs)} catalogs · {fmt(data.products)} products · {fmt(data.styles)} styles</span>
        <span>{fmt(data.positive)} in stock · {fmt(data.rows.length-data.positive)} zero stock</span>
      </div>
    </div>
    <div className="text-xs leading-5 text-slate-600">
      <p>{mappingNote} Each listing counts once, even when several listings share a stock size.</p>
      {!!data.absent.length && <p>Saved SKUs missing from this file (quantity unknown) — {data.absent.join(", ")}</p>}
    </div>
    {data.comparison.length>0 && <details className="rounded-xl border bg-white p-3 text-xs">
      <summary className="cursor-pointer font-semibold">Compare snapshot with Uploaded · {data.comparison.filter(r=>r.review || r.difference!==0).length} sizes to check</summary>
      <p className="my-2">All linked products · Listing sum minus recorded Uploaded. Shared listings can overlap. Missing variants are unknown. This preview never changes physical stock.</p>
      {data.comparison.map(r=><div key={r.id} className="border-t py-2">
        <b>{r.name} · {r.size}</b> · Snapshot {r.seen?r.units:"—"} · Uploaded {r.uploaded??"—"} · Difference {r.difference==null?"—":(r.difference>0?"+":"")+r.difference}
        {r.review && <span className="text-indigo-900"> · Check {r.seen===0?"missing":r.expected!==r.seen?"partial":r.seen>1?"shared":"unavailable"} listing</span>}
      </div>)}
    </details>}
    <div className="ms-filters">
      <div className="relative">
        <Search size={16} className="absolute left-3 top-3 text-slate-500"/>
        <Input className="bg-white pl-9" aria-label="Search listings" placeholder="Search style, size, product or ID" type="search"
          value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/>
      </div>
      <Select className="bg-white" value={status} aria-label="Link status" onChange={e=>{setStatus(e.target.value);setPage(0);}}>
        <option value="">All links</option>
        <option value="review">To review ({data.review.count})</option>
        {[...counts].map(([k,n])=><option key={k} value={k}>{k} ({n})</option>)}
      </Select>
      <Select className="bg-white" value={stock} aria-label="Stock status" onChange={e=>{setStock(e.target.value);setPage(0);}}>
        <option value="">All stock</option><option value="positive">In stock</option><option value="zero">Zero stock</option>
      </Select>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div role="status" className="text-sm font-medium">{variants(results.length)} · {fmt(results.reduce((n,r)=>n+r.units,0))} units
        {filtered && <button className="ml-3 text-xs text-blue-800 underline" onClick={()=>{setQuery("");setStatus("");setStock("");setPage(0);}}>Reset</button>}
      </div>
      <Button variant="outline" size="sm" onClick={()=>downloadJson("Meesho-review-"+file.exported.slice(0,10)+".json",
        {source:file.source,exported:file.exported,field:"SYSTEM STOCK COUNT",scope:file.scope,total:file.total,mappingNote,...data})}>
        <Download size={15}/>All rows (JSON)</Button>
    </div>
    <div className="ms-box">
      <table className="ms-table">
        <thead><tr><th>Style ID / product</th><th>Variation</th><th>Saved link</th><th>Units</th></tr></thead>
        <tbody>{results.slice(start,start+limit).map(r=><tr key={r.line}>
          <td><details>
            <summary><span className="font-semibold">{r.style}</span><div className="mt-0.5 text-xs text-slate-500">{r.productName}</div></summary>
            <p className="mt-2 text-xs leading-5 text-slate-600">Row {r.line} · Catalog {r.catalogId} · {r.catalogName}<br/>
              Product ID {r.productId} · Variation ID {r.variationId}</p>
          </details></td>
          <td>{r.variation}</td>
          <td>{r.status==="Linked" ? <><span className="ms-pill bg-emerald-50 text-emerald-800">{r.size}</span> {r.product}</> :
            <><span className="ms-pill bg-indigo-50 text-indigo-900">{r.status}</span> {r.product}</>}</td>
          <td className={r.units ? "font-semibold text-emerald-800" : "text-slate-500"}>{fmt(r.units)}</td>
        </tr>)}</tbody>
      </table>
      {!results.length && <p className="p-6 text-center text-sm text-slate-600">No variants match these filters.</p>}
      <div className="ms-foot">
        <span>{results.length ? start+1 : 0}–{Math.min(start+limit,results.length)} of {results.length}</span>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={!current} onClick={()=>setPage(current-1)}><ChevronLeft size={14}/>Back</Button>
          <Button variant="outline" size="sm" disabled={start+limit>=results.length} onClick={()=>setPage(current+1)}>Next<ChevronRight size={14}/></Button>
        </div>
      </div>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
      <p>Preview another export to refresh. No database changes or Meesho updates.</p>
      <button disabled={disabled} className="touch-target underline" onClick={clear}>Clear preview</button>
    </div>
  </>;
}
