// Use an ordered query with a unique tie-breaker. Keep reading when an API
// response is capped so reports and planning never use a partial first page.
export async function readPages<T>(
  read:(start:number,end:number)=>PromiseLike<{data:T[]|null;error:unknown;count?:number|null}>
) {
  const all:T[]=[];
  const pageSize=500;
  let total:number | null=null;
  while (true) {
    const {data,error,count}=await read(all.length,all.length+pageSize-1);
    if (error) throw error;
    if (count!=null) {
      if (total!=null && count!==total) throw Error("Records changed. Refresh the report.");
      total=count;
    }
    if (!data) throw Error("Could not load the complete report.");
    all.push(...data);
    if(total==null ? data.length<pageSize : all.length===total)return all;
    if (!data.length || (total!=null && all.length>total)) throw Error("Incomplete report. Refresh and try again.");
  }
}
