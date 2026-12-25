import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { supabase } from "@/lib/supabase";

import type { Product } from "@/lib/queries";
import { availableToPack, transferItems, transferLimit, type TransferAction } from "@/lib/inventory";
import { refreshStock } from "@/lib/stockActions";
import { toast } from "sonner";

const actions = {opening:"Check existing stock", upload:"Record Meesho upload", unlist:"Move stock back"};
export function TransferForm({product,action,close}:{product:Product;action:TransferAction;close:()=>void}) {
  const qc=useQueryClient();
  const [amounts,setAmounts]=useState<Record<string,string>>({});
  const [request]=useState(()=>crypto.randomUUID());
  const [note,setNote]=useState("");
  const [verified,setVerified]=useState(false);
  const [issue,setIssue]=useState("");
  const opening=action==="opening", back=action==="unlist";
  const sizes=product.product_sizes.filter(s=>transferLimit(s,action)>0);
  const invalidAmount = (input:string, max:number) =>
    !Number.isSafeInteger(Number(input)) || Number(input) < 0 || Number(input) > max;
  const valid = sizes.every(s=>{
    const input = amounts[s.id]??"";
    return (!opening || !!input) && !invalidAmount(input,transferLimit(s,action));
  });
  const sum=sizes.reduce((n,s)=>n+Number(amounts[s.id]||0),0);
  const move=useMutation({
    mutationFn:async()=>{
      const items=transferItems(sizes,action,amounts);
      if(!verified || !items.length) throw new Error("Review the quantities and confirm the transfer.");
      const {error}=await supabase.rpc("inventory_transfer",{p_request:request,p_product:product.id,p_action:action,p_items:items,p_note:note.trim()||null});
      if(error) throw error;
    },
    onError:(err:any)=>{setIssue(err.message);setVerified(false);void refreshStock(qc);},
    onSuccess:async()=>{
      await refreshStock(qc);
      toast.success(opening?"Stock counts saved":sum+" units moved to "+(back?"Not uploaded":"Uploaded"));
      close();
    },
  });
  return <Sheet open onOpenChange={()=>{if (!move.isPending) close();}}><SheetContent side="right">
    <SheetTitle className="pr-6">{actions[action]}</SheetTitle>
    <div className="mt-1 break-words text-sm font-medium">{product.name}</div>
    <p className="mt-3 text-[13px] leading-relaxed text-slate-600">
      {opening?"How many of the original units are already on Meesho? Enter 0 for sizes you haven’t listed. New restocks stay in Not uploaded."
        :back?"Enter how many units you removed on Meesho or recorded here by mistake."
        :"Enter only the additional units you just listed on Meesho. Leave other sizes blank."}
      {" "}Meesho is updated separately.
    </p>
    <form className="mt-5 space-y-4" onSubmit={e=>{e.preventDefault();if (!move.isPending) move.mutate();}}>
      <fieldset disabled={move.isPending} className="space-y-3">
        <div className="grid grid-cols-[1fr_5rem_5rem] items-end gap-1 px-1 text-xs font-medium text-muted-foreground">
          <span>Size · {opening?"original":back?"uploaded":"available"}</span><span className="text-center">{opening?"On Meesho":back?"Move back":"Added"}</span>
          <span className="text-center">{opening?"Not uploaded":"Uploaded after"}</span>
        </div>
        {sizes.map(s=>{
          const max=transferLimit(s,action);
          const input=amounts[s.id]??"";
          const after=availableToPack(s)+(back?-1:1)*Number(input);
          const invalid = invalidAmount(input,max);
          return <label key={s.id} className="grid grid-cols-[1fr_5rem_5rem] items-center gap-1 border-t border-border px-1 pt-2 text-sm">
            <span className="min-w-0 break-words"><b>{s.size_label}</b> · {max}</span>
            <Input type="number" inputMode="numeric" aria-label={s.size_label} className="rounded-lg text-center tabular-nums"
              min={0} max={max} step={1} aria-invalid={invalid} aria-describedby={invalid ? "issue-"+s.id : undefined} required={opening} placeholder={opening?"—":"0"} value={input}
              onChange={e=>{setVerified(false);setIssue("");setAmounts({...amounts,[s.id]:e.target.value});}}/>
            <span className="text-center font-semibold tabular-nums">{(opening && !input) || invalid?"—":opening?s.stock_qty-after:after}</span>
            {invalid && <span className="col-span-3 text-xs font-medium text-red-800" id={"issue-"+s.id} role="alert">
              Size {s.size_label} accepts 0 to {max} whole units.
            </span>}
          </label>;
        })}
        <div className="flex items-center justify-between rounded-xl bg-accent p-3 text-xs"><span>{opening?"Already uploaded":back?"Returning to storage":"Newly uploaded"}</span><b>{valid ? sum+" units" : "—"}</b></div>
        <Input placeholder="Note or reference (optional)" value={note} onChange={e=>setNote(e.target.value)}/>
        <label className="flex items-start gap-2 py-2 text-sm">
          <input className="mt-1 accent-primary" type="checkbox" required disabled={!valid || (!opening && sum<=0)} checked={verified} onChange={e=>setVerified(e.target.checked)}/>
          {back?"I verified these quantities should move back to Not uploaded.":"I verified the quantities against Meesho."}
        </label>
      </fieldset>
      {issue && <p role="alert" className="text-sm text-destructive">{issue}</p>}
      <Button className="w-full rounded-lg bg-primary hover:bg-primary/90" type="submit" disabled={move.isPending||!valid||!verified||(!opening && sum<=0)}>
        {move.isPending?"Saving…":opening?"Save stock counts":back?"Confirm move back":"Confirm upload"}
      </Button>
    </form>
  </SheetContent></Sheet>;
}
