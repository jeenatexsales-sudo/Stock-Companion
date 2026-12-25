import type { Product, ProductSize, ProductionPlan, ProductionPlanStatus } from "./queries";
import type { DemandReport } from "./demand";
import { transferLimit } from "./inventory";

export const completeCost=(s:Pick<ProductSize,"cost"|"packing_cost">)=>s.cost>0 && s.packing_cost>0;
export const lotNumber=(date:string)=>"LOT-"+date.replace(/-/g,"")+"-"+crypto.randomUUID().slice(0,8).toUpperCase();
export const lotKey=(product:string,lot:string,size:string)=>JSON.stringify([product,lot.trim().toUpperCase(),size]);
export type LotRow={
  key:string; lotNo:string; missingLot:boolean; productId:string; productName:string; sizeId:string; sizeLabel:string;
  plannedQty:number; producedQty:number|null; restockedQty:number; pendingQty:number;
  planStatus:ProductionPlanStatus|null; planTargetDate:string|null;
};
type Receipt={id:string;product_id:string;lot_no:string|null;review_pending:boolean|null;product:{name:string}|null;
  restock_items:{product_size_id:string;qty:number;product_sizes:{size_label:string}|null}[]};

export function reconcileLots(plans:ProductionPlan[],receipts:Receipt[]){
  const lots=new Map<string,LotRow>();
  function row(id:string,name:string,lot:string|null,size:string,label:string,entry:string){
    const key=lot?lotKey(id,lot,size):JSON.stringify([id,null,size,entry]);
    if(!lots.has(key)) lots.set(key,{key,lotNo:lot??"",missingLot:!lot,productId:id,productName:name,sizeId:size,sizeLabel:label,
      plannedQty:0,producedQty:null,restockedQty:0,pendingQty:0,planStatus:null,planTargetDate:null});
    return lots.get(key)!;
  }
  for(const p of plans){
    if(p.status==="cancelled")continue;
    for(const i of p.items){
      const r=row(p.product_id,p.product?.name??"Unknown",p.lot_no,i.product_size_id,i.size_label,"plan-"+p.id);
      if(r.planStatus) throw Error("Duplicate plan for "+p.lot_no+" / "+i.size_label+". Review lots.");
      r.plannedQty=i.qty;
      r.producedQty=p.status==="completed"?i.produced_qty??null:null;
      r.planStatus=p.status;r.planTargetDate=p.target_date;
    }
  }
  for(const p of receipts){
    for(const i of p.restock_items){
      const r=row(p.product_id,p.product?.name??"Unknown",p.lot_no,i.product_size_id,i.product_sizes?.size_label??"?","receipt-"+p.id);
      r.restockedQty+=i.qty;
      if(p.review_pending)r.pendingQty+=i.qty;
    }
  }
  return [...lots.values()].sort((a,b)=>b.lotNo.localeCompare(a.lotNo));
}
const day=(iso:string)=>Date.parse(iso+"T00:00:00Z")/86400000;
// A late batch cannot cover a shortage earlier in the planning period.
export function supply(lots:LotRow[],sizeId:string,today:string,start:string,end:string,stock:number,target:number){
  const span=day(end)-day(start)+1;
  let incoming=0,earlyGap=0;
  for(const r of lots.filter(r=>!r.missingLot && r.sizeId===sizeId && r.planStatus==="in_progress" && r.planTargetDate
     && r.planTargetDate>=today && r.planTargetDate<=end).sort((a,b)=>a.planTargetDate!.localeCompare(b.planTargetDate!))){
    const units=Math.max(0,r.plannedQty-r.restockedQty);
    if(!units)continue;
    const elapsed=Math.max(0,day(r.planTargetDate!)-day(start));
    earlyGap=Math.max(earlyGap,Math.ceil(target*elapsed/span)-stock-incoming);
    incoming+=units;
  }
  return {incoming,earlyGap,make:Math.max(earlyGap,target-stock-incoming,0)};
}
export function stockAdvice(products:Product[],report:DemandReport,lots:LotRow[],today:string,safety=3){
  const forecasts=new Map(report.products.flatMap(p=>p.sizes.map(s=>[s.id,s] as const)));
  const start=new Date((day(today)+1)*86400000).toISOString().slice(0,10);
  return products.flatMap(p=>p.product_sizes.map(s=>{
    const projection=forecasts.get(s.id);
    const forecast=projection?.forecast??null;
    const leadDays=p.production_lead_days??7;
    const days=Math.max(1,leadDays+safety);
    const target=Math.ceil((forecast??0)*days/7);
    const end=new Date((day(today)+days)*86400000).toISOString().slice(0,10);
    const {incoming,make,earlyGap}=supply(lots,s.id,today,start,end,s.stock_qty,target);
    const upload=Math.min(transferLimit(s,"upload"),Math.max(0,target-(s.uploaded_qty??s.stock_qty)));
    const verify=Math.min(s.held_qty??0,Math.max(0,target-(s.uploaded_qty??0)-upload));
    const avgDaily=(forecast??0)/7;
    const daysRemaining=avgDaily?s.stock_qty/avgDaily:null;
    const urgent=earlyGap>0 || (make>0 && s.stock_qty+incoming<=avgDaily*leadDays)
      || ((upload+verify)>0 && (s.uploaded_qty??0)<avgDaily*leadDays);
    return {productId:p.id,productName:p.name,sizeId:s.id,sizeLabel:s.size_label,stock:s.stock_qty,
      avgDaily,daysRemaining,leadDays,usesDefaultLead:p.production_lead_days==null,forecast,target,
      recommendedQty:make,upload,verify,incoming,earlyGap,low:forecast!=null && make>0,
      excess:forecast!=null && s.stock_qty>Math.max(4*forecast,target),
      weeks:projection?.weeks??[],urgency:urgent?"urgent" as const:"soon" as const,
      estDays:p.production_batch_qty && make?Math.ceil(make*leadDays/p.production_batch_qty):null};
  }));
}
export type Advice=ReturnType<typeof stockAdvice>[number];

export type Movement={date:string;kind:string;product:string;size:string;sizeId:string;before:number;after:number;
  upBefore:number;upAfter:number;actor?:string;note?:string;reference?:string};
export function dayBalance(moves:Movement[],date:string,physical:number,uploaded:number){
  let closing=physical,upEnd=uploaded,received=0,packed=0,adjusted=0,transfers=0,upChange=0;
  for(const m of moves){
    const change=m.after-m.before,up=m.upAfter-m.upBefore;
    if(m.date>date){closing-=change;upEnd-=up;continue;}
    if(m.date!==date)continue;
    upChange+=up;
    if(["received","undo receipt"].includes(m.kind))received+=change;
    else if(["packed","undo pack"].includes(m.kind))packed-=change;
    else if(!change)transfers+=up;
    else adjusted+=change;
  }
  return {opening:closing-received+packed-adjusted,closing,received,packed,adjusted,transfers,upStart:upEnd-upChange,upEnd};
}
// Estimate physical stock age only. Unknown starting units are consumed first.
// Reversals, counts and found stock have no reliable manufacturing date.
export function ageStock(moves:Movement[],id:string,total:number,today:string){
  let units=total,older=0,recent=0;
  for(let i=moves.length-1;i>=0 && units>0;i--){
    const m=moves[i];
    if(m.sizeId!==id)continue;
    if(m.kind==="undo receipt" || m.kind==="undo pack") break;
    const added=Math.min(units,Math.max(0,m.after-m.before));
    if(m.kind==="received"){
      if(day(today)-day(m.date)>=30)older+=added;else recent+=added;
    }
    units-=added;
  }
  return {older,recent,unknown:total-older-recent};
}
