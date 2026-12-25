import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { parseOrdersCsv, type ParsedOrderRow } from "@/lib/parseMeeshoCsv";
import { existingOrders, mergeOrder, importMessage, refreshImports, upsertOrders } from "@/lib/importMeeshoCsv";
import { supabase } from "@/lib/supabase";

type Preview = {
  files:string[]; rows:ParsedOrderRow[]; repeated:number; existing:number;
  from:string; to:string; missing:number;
};

export default function OrderUpload() {
  const input = useRef<HTMLInputElement>(null);
  const [preview,setPreview]=useState<Preview|null>(null);
  const [busy,setBusy]=useState(false);
  const [issue,setIssue]=useState("");
  const qc=useQueryClient();

  async function read(files:File[]){
    if(!files.length) return;
    setBusy(true); setIssue("");
    try {
      const incoming=new Map<string,ParsedOrderRow>();
      let repeated=0;
      for(const file of files) {
        try {
          const parsed=await parseOrdersCsv(file,true);
          if(!parsed.length) throw new Error("No orders found.");
          const inFile=new Map(parsed.map(r=>[r.subOrderNo,r]));
          repeated+=parsed.length-inFile.size;
          for(const row of inFile.values()) {
            if(incoming.has(row.subOrderNo)) repeated++;
            const prior=incoming.get(row.subOrderNo);
            if(prior?.exportedAt===row.exportedAt && prior?.orderDate>row.orderDate) continue;
            mergeOrder(incoming,row);
          }
        } catch(e) {
          throw new Error(file.name+" — "+e.message);
        }
      }
      const rows=[...incoming.values()];
      const dates=rows.map(r=>r.orderDate).sort();
      setPreview({files:files.map(f=>f.name),rows,repeated,from:dates[0],to:dates[dates.length-1],
        existing:await existingOrders([...incoming.keys()]),
        missing:rows.filter(r=>!r.sku||!r.size).length});
    } catch(e) {
      toast.error(e.message,{duration:8000});
    } finally { setBusy(false); }
  }

  async function save(){
    if(!preview||busy) return;
    setBusy(true); setIssue("");
    let refresh=true;
    try {
      const {data,error}=await supabase.auth.getUser();
      if(error || !data.user) throw new Error("Sign in before importing orders.");
      const result=await upsertOrders(preview.rows,data.user.id);
      refresh=!!(result.imported||result.updated);
      (result.blocked?toast.warning:toast.success)(importMessage(result));
      setPreview(null);
    } catch(e) {
      setIssue(e.message+" If part of the file saved, it is safe to retry. Matching sub-orders are updated once.");
    } finally {
      if(refresh)await refreshImports(qc,true);
      setBusy(false);
    }
  }

  return <>
    <input ref={input} type="file" accept=".csv" multiple hidden aria-label="Meesho order sheets"
      onChange={e=>{const files=Array.from(e.target.files??[]);e.target.value="";void read(files);}} />
    <Button className="demand-upload" onClick={()=>input.current?.click()} disabled={busy}>
      {busy?<Loader2 size={16} className="animate-spin"/>:<Upload size={16}/>} Upload orders
    </Button>
    <Sheet open={!!preview} onOpenChange={()=>{if(!busy)setPreview(null);}}>
      <SheetContent side="right">
        <SheetTitle>Review order sheets</SheetTitle>
        {preview && <div className="mt-4 space-y-4 text-sm">
          <div className="space-y-1 break-all text-xs text-muted-foreground">{preview.files.map((f,i)=><p key={i}>{f}</p>)}</div>
          <p>{preview.from} to {preview.to}</p>
          <div className="rounded-xl border bg-card p-4">
            <b>{preview.rows.length.toLocaleString("en-IN")} unique sub-orders</b>
            <p className="mt-1">{preview.rows.length-preview.existing} new · {preview.existing} already saved</p>
            {preview.repeated>0 && <p className="mt-2 text-indigo-900">{preview.repeated} repeated rows. The newest dated sheet takes priority. Within a sheet, the last row wins.</p>}
            {preview.missing>0 && <p className="mt-2 text-indigo-900">{preview.missing} rows have no SKU or size. Check these before production.</p>}
          </div>
          <p>This updates the order history shared with Returns. Unchanged rows are skipped. Use original export filenames so older updates can be detected. Stock stays unchanged.</p>
          {issue && <p role="alert" className="text-red-800">{issue}</p>}
          <Button onClick={save} disabled={busy} className="w-full">{busy?"Saving…":"Import and refresh forecast"}</Button>
          <Button variant="outline" className="w-full" onClick={()=>setPreview(null)} disabled={busy}>Cancel</Button>
        </div>}
      </SheetContent>
    </Sheet>
  </>;
}
