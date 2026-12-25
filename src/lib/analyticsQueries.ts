import { queryOptions } from "@tanstack/react-query";
import { supabase } from "./supabase";
import type { DemandSummary } from "./demand";
import { expandReturnSummary, type ReturnSummary } from "./returnsAnalysis";

// Scope cached summaries to the signed-in account. Imports invalidate the affected
// keys. Refocus and periodic refresh pick up imports made on another device.
function policy(owner?:string){
  return { enabled:!!owner, staleTime:60_000, gcTime:5*60_000, refetchOnWindowFocus:true, refetchInterval:120_000 };
}

type ImportStats = { orders:number; completedDelivered:number; inTransit:number; skus:string[]; sizes:string[] };

export const importStatsQuery=(owner?:string)=>queryOptions({
  ...policy(owner),queryKey:["meesho_import_stats",owner],
  queryFn:async()=>{
    const {data,error}=await supabase.rpc("sc_import_info");
    if(error)throw error;
    return data as ImportStats;
  }
});

export function returnSummaryQuery(owner:string|undefined,
    filter:{from:string;to:string;skus:Set<string>;sizes:Set<string>}){
  // minDelivered is a presentation filter and does not require another request.
  const args={p_from:filter.from||null,p_to:filter.to||null,
    p_skus:[...filter.skus].sort(),p_sizes:[...filter.sizes].sort()};
  return queryOptions({
    ...policy(owner),queryKey:["meesho_return_imports",owner,args],
    queryFn:async({signal})=>{
      const {data,error}=await supabase.rpc("sc_return_summary",args).abortSignal(signal);
      if(error)throw error;
      return expandReturnSummary(data as ReturnSummary);
    }
  });
}

export const demandSummaryQuery=(owner:string|undefined,today:string,includeLast:boolean)=>queryOptions({
  ...policy(owner),queryKey:["meesho_order_imports",owner,today,includeLast],
  queryFn:async({signal})=>{
    const {data,error}=await supabase.rpc("sc_demand_summary",{p_today:today,p_include_last:includeLast}).abortSignal(signal);
    if(error)throw error;
    return data as DemandSummary;
  }
});
