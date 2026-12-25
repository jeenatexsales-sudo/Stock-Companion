import { useMutation,useQuery,useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { pendingQuery,productsQuery,checkpointQuery,RESTOCK_REASONS,type Product } from "@/lib/queries";
import { stockCommand,refreshStock } from "@/lib/stockActions";
import { readPages } from "@/lib/pages";
import { supabase } from "@/lib/supabase";
import { formatDateTimeIST,indiaDate } from "@/lib/utils";
import { dayBalance,ageStock,type Movement } from "@/lib/stockReview";
import { useStockAdvice } from "@/hooks/use-stock-advice";

function useJournal(enabled:boolean){
  return useQuery({
    queryKey:["inventory_events","journal"],enabled,staleTime:15000,
    queryFn:async()=>{
      const events=await readPages((from,to)=>supabase.from("inventory_events")
        .select("request_id,action,created_at,details",{count:"exact"})
        .in("action",["movement","control_verify","upload","unlist","opening","confirmed_meesho_opening"])
        .order("created_at").order("request_id").range(from,to));
      const moves=events.filter(e=>e.action==="movement").map(e=>({
        ...(e.details as unknown as Movement),date:indiaDate(new Date(e.created_at))
      }));
      return {moves,events};
    }
  });
}

export function StockControls({product}:{product:Product}){
  const qc=useQueryClient();
  const pending=useQuery(pendingQuery());
  const [actor,setActor]=useState("");
  const [note,setNote]=useState("");
  const [kind,setKind]=useState<"count"|"damage"|"loss">("count");
  const [size,setSize]=useState("");
  const [count,setCount]=useState("");
  const [age,setAge]=useState(false);
  const [snapshot,setSnapshot]=useState<{total:number;up:number}|null>(null);
  const today=indiaDate();
  const advice=useStockAdvice(today);
  const journal=useJournal(age);
  const sizes=product.product_sizes;
  const chosen=sizes.find(s=>s.id===size);
  const receipts=pending.data?.filter(r=>r.product_id===product.id)??[];
  const save=useMutation({
    mutationFn:async(id?:string)=>{
      if(!actor.trim())throw Error("Enter your name.");
      if(id)return stockCommand("verify",{id,actor});
      if(!snapshot || !chosen || !count || !Number.isSafeInteger(Number(count)) || !note.trim())throw Error("Enter a physical count and reason.");
      if(chosen.stock_qty!==snapshot.total || chosen.uploaded_qty!==snapshot.up)throw Error("Stock changed. Select the size again.");
      return stockCommand(kind,{product:product.id,size,expected:snapshot.total,uploaded:snapshot.up,count:Number(count),note,actor});
    },
    onSuccess:async(_,id)=>{
      await refreshStock(qc);
      if(!id){setCount("");setSize("");setSnapshot(null);setNote("");}
      toast.success(id?"Receipt verified":"Physical stock updated");
    },
    onError:(e:Error)=>toast.error(e.message)
  });
  const name=<Input aria-label="Your name" placeholder="Your name" value={actor} onChange={e=>setActor(e.target.value)}/>;
  return <>
    {pending.isError && <p>Could not load receipts. Refresh inventory.</p>}
    {receipts.length>0 && <details open>
      <summary>Verify new stock · {receipts.length} receipts</summary>
      <div className="space-y-2 px-3 pb-3">{name}
        {receipts.map(r=><div className="space-y-1 border-t pt-2" key={r.id}>
          <b>{RESTOCK_REASONS.find(x=>x.value===r.reason)?.label} · {r.restock_date}</b>
          <p className="break-words">{[...new Set([r.lot_no,r.source_ref].filter(Boolean))].join(" · ")}{r.external_confirmed?" · External deduction confirmed manually":""}</p>
          <p>{r.restock_items.map(i=>(sizes.find(s=>s.id===i.product_size_id)?.size_label??"?")+" × "+i.qty).join(" · ")}</p>
          <Button size="sm" variant="outline" disabled={save.isPending || !actor.trim()} onClick={()=>{if(confirm("Verified the physical receipt and all sizes?"))save.mutate(r.id);}}>Verify receipt</Button>
        </div>)}
      </div>
    </details>}
    <details>
      <summary>Physical count, damage or loss</summary>
      <form className="space-y-2 px-3 pb-3" onSubmit={e=>{e.preventDefault();if(confirm("Change "+chosen?.size_label+" from "+snapshot?.total+" to "+count+" physical units?"))save.mutate(undefined);}}>
        <Select aria-label="Adjustment reason" value={kind} onChange={e=>setKind(e.target.value as typeof kind)}>
          <option value="count">Physical count correction</option><option value="damage">Damage</option><option value="loss">Loss</option>
        </Select>
        <Select required aria-label="Counted size" value={size} onChange={e=>{
          const s=sizes.find(x=>x.id===e.target.value);setSize(e.target.value);setCount("");
          setSnapshot(s?{total:s.stock_qty,up:s.uploaded_qty??0}:null);
        }}><option value="">Choose size</option>{sizes.map(s=><option key={s.id} value={s.id}>{s.size_label} · {s.stock_qty} physical</option>)}</Select>
        {chosen && snapshot && <>
          <p>{snapshot.up} uploaded · {chosen.held_qty??0} pending verification. Enter the total remaining physical units including Uploaded.</p>
          <Input required type="number" min={snapshot.up+(chosen.held_qty??0)} max={kind==="count"?undefined:snapshot.total-1}
            step={1} value={count} onChange={e=>setCount(e.target.value)} placeholder="Remaining physical units" aria-label="Remaining physical units"/>
          {name}<Input required value={note} onChange={e=>setNote(e.target.value)} placeholder="Reason or count reference" aria-label="Reason or count reference"/>
          <Button size="sm" disabled={save.isPending || !actor.trim() || !count || Number(count)===snapshot.total}>Confirm correction</Button>
        </>}
      </form>
    </details>
    <details onToggle={e=>setAge(e.currentTarget.open)}>
      <summary>Demand and stock age by size</summary>
      {age && <div className="space-y-2 px-3 pb-3">
        <p>Lead time plus 3 safety days. Age estimates use receipt dates and oldest stock first. Earlier and uncertain dates stay unknown.</p>
        {advice.error && <p>Demand unavailable.</p>}
        {journal.isError && <p>Stock history unavailable.</p>}
        {sizes.map(s=>{
          const a=advice.rows.find(x=>x.sizeId===s.id);
          const aged=journal.data && ageStock(journal.data.moves,s.id,s.stock_qty,today);
          return <div key={s.id} className="border-t pt-2"><b>{s.size_label}</b> · {a?.forecast==null?"Forecast unavailable":
            "Target "+a.target+" · Upload "+a.upload+" · Due "+a.incoming+" · Produce "+a.recommendedQty}
            {aged && <p className="text-xs">Under 30 days {aged.recent} · 30+ days {aged.older} · Unknown {aged.unknown}</p>}
          </div>;
        })}
      </div>}
    </details>
  </>;
}

export function StockJournal({initialOpen=false}:{initialOpen?:boolean}){
  const [open,setOpen]=useState(initialOpen);
  const [date,setDate]=useState(indiaDate);
  const [limit,setLimit]=useState(40);
  const log=useJournal(open);
  const products=useQuery({...productsQuery(),enabled:open});
  const checkpoint=useQuery(checkpointQuery());
  const start=checkpoint.data?.start;
  const first=start?indiaDate(new Date(start)):"";
  const sizes=products.data?.flatMap(p=>p.product_sizes)??[];
  const balance=dayBalance(log.data?.moves??[],date,sizes.reduce((n,s)=>n+s.stock_qty,0),sizes.reduce((n,s)=>n+(s.uploaded_qty??0),0));
  const events=(log.data?.events??[]).filter(e=>
    e.action!=="movement" || !["upload","unlist","opening"].includes((e.details as {kind:string}).kind)).reverse();
  return <details open={open} onToggle={e=>setOpen(e.currentTarget.open)} className="rounded-xl border bg-card p-3 text-sm">
    <summary className="cursor-pointer font-semibold">Transfers, movements and daily balance</summary>
    {open && (log.isError || products.isError || checkpoint.isError ? <p>Unable to check the ledger.</p> :
      !log.data || !products.data || !start ? <p>Loading…</p> : <>
      <Input aria-label="Balance day" type="date" min={first} max={indiaDate()} className="my-2" value={date} onChange={e=>setDate(e.target.value)}/>
      {date>=first && date<=indiaDate() ? <div className="space-y-1 text-xs">
        <p>Recorded in IST · Net of reversals{date===first?" · Tracking began "+formatDateTimeIST(start):""}</p>
        <p>Opening {balance.opening} · Received {balance.received} · Packed {balance.packed} · Adjustments {balance.adjusted}</p>
        <b>{date===indiaDate()?"Current":"Closing"} {balance.closing} · Uploaded {balance.upEnd} · Not uploaded {balance.closing-balance.upEnd}</b>
        <p>Uploaded began at {balance.upStart} · Net transfers {balance.transfers}</p>
      </div>:<p>Choose a date within the tracking period.</p>}
      <h3 className="mt-4 font-medium">All movements · newest first</h3>
      {events.slice(0,limit).map(e=>{
        const d=e.details as unknown as Movement & {moves?:{size:string;before:number;after:number}[];qty?:number;ref?:string};
        return <div key={e.request_id} className="mt-2 break-words border-t py-2 text-xs">
          <div>{formatDateTimeIST(e.created_at)} IST · {e.action==="control_verify"?"Verified "+d.qty+" units":e.action==="confirmed_meesho_opening"?"Verified opening":d.kind??e.action}</div>
          <b>{d.product} {d.size}</b>
          {e.action==="movement" && <p>Physical {d.before} → {d.after} · Uploaded {d.upBefore} → {d.upAfter}</p>}
          {d.moves?.map(m=><p key={m.size}>{m.size} · Uploaded {m.before} → {m.after}</p>)}
          <p>{[d.actor,d.note,d.reference??d.ref].filter(Boolean).join(" · ")}</p>
        </div>;
      })}
      {limit<events.length && <Button variant="outline" size="sm" onClick={()=>setLimit(limit+40)}>Show older movements</Button>}
    </>)}
  </details>;
}
