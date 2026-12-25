// Forecast an entire product together so sizes add up, including after rounding.
const sum = (xs:number[]) => xs.reduce((a,b)=>a+b,0);
const last = (xs:number[]) => xs[xs.length-1] ?? 0;
const mean = (xs:number[]) => xs.length ? sum(xs)/xs.length : 0;

export function weeklyRate(values: number[]) {
  const recent = values.slice(-4);
  if (!recent.length) return 0;
  const weights = recent.length * (recent.length + 1) / 2;
  return sum(recent.map((n,i) => n * (i + 1))) / weights;
}

function allocate(values:number[]) {
  const units = values.map(Math.floor);
  const remaining = Math.round(sum(values)) - sum(units);
  const ranked = values.map((v,i) => ({i, remainder:v-units[i]}))
    .sort((a,b) => b.remainder-a.remainder);
  for (const {i} of ranked.slice(0,remaining)) units[i]++;
  return units;
}

export const methods = {
  weighted: "Weighted average",
  recent: "Recent volume",
  trend: "Damped trend",
  median: "Median volume",
};
type Method = keyof typeof methods;
const choices = Object.keys(methods) as Method[];
type Scores = Record<Method,number>;
type Window = {start:string;end:string};
type Series = {id:string;label:string;stock:number|null;weeks:number[];first:number};
export type ForecastGroup = {
  id:string;name:string;skus:string[];sizes:Series[];linked:boolean;issue?:string;
};
export type Scenario = "low" | "forecast" | "high";

// Manual event assumptions affect only a draft. Allocate the adjusted total once
// so rounding a small increase separately across sizes cannot erase it.
export function scenarioDemand(values:(number|null)[], adjustment:string) {
  const percent=Number(adjustment);
  if(!Number.isSafeInteger(percent) || percent < -100) return null;
  const adjusted=values.map(n=>(n??0)*(100+percent)/100);
  if(!Number.isSafeInteger(Math.ceil(sum(adjusted)))) return null;
  const rounded=allocate(adjusted);
  return values.map((n,i)=>n==null?null:rounded[i]);
}

function quantile(xs:number[],q:number) {
  if (!xs.length) return 0;
  const sorted = [...xs].sort((a,b)=>a-b);
  const k = (sorted.length-1)*q, i = Math.floor(k);
  return sorted[i] + (k-i)*(sorted[Math.ceil(k)]-sorted[i]);
}

// Each variant shares the same smoothed size proportions. This avoids amplifying
// a one-week shift between neighbouring sizes when a whole product takes off.
function candidates(series:number[][], totals:number[], weeks:number) {
  const rates = series.map(weeklyRate);
  const level = sum(rates);
  const recent = last(totals);
  const change = recent - (totals[totals.length-2] ?? recent);
  const previousChange = totals.length>=3 ? totals[totals.length-2]-totals[totals.length-3] : 0;
  const sustained = change * previousChange > 0;
  // Continue a consistent direction cautiously. On a reversal smooth out the jump.
  const step = Math.min(Math.abs(change)*0.5, recent*0.2);
  const trend = sustained ? recent + Math.sign(change)*step : mean(totals.slice(-2));
  const distribute = (units:number) => allocate(rates.map(r=>level ? r/level*units*weeks : 0));
  return {
    weighted: allocate(rates.map(r=>r*weeks)),
    recent: distribute(recent),
    trend: distribute(trend),
    median: distribute(quantile(totals.slice(-4),0.5)),
  };
}

// A low-volume week or a single spike is poor evidence for switching models.
// Until two tests exist, react only to a material shift on a substantial base.
function choose(totals:number[], prior:Scores[]):Method {
  if (totals.length<2 || sum(totals.slice(-4))<20) return "weighted";
  if (prior.length<2) {
    const [before,after] = totals.slice(-2);
    return Math.min(before,after)>=20 && Math.abs(after-before)>=0.2*before ? "recent" : "weighted";
  }
  const recent = prior.slice(-4);
  const loss = (key:Method) => sum(recent.map(s=>s[key]));
  const eligible = totals.slice(-4).filter(n=>n>0).length<3
    ? choices.filter(k=>k==="weighted" || k==="median") : choices;
  const best = eligible.reduce((a,b)=>loss(b)<loss(a)?b:a);
  return loss(best) < loss("weighted")*0.95 ? best : "weighted";
}

export function demandTrend(values:number[]) {
  if (values.length < 2) return null;
  const previous=values[values.length-2], current=last(values);
  const change=current-previous;
  const direction=change>0?"Up":change<0?"Down":"Flat";
  return {previous,current,change,direction,rate:previous ? change/previous : null};
}

type Check = Window & {
  actual:number;predicted:number;error:number;baseline:number;
  original:number;originalError:number;method:Method;sizeErrors:number[];actualBySize:number[];
};
type Confidence = "Low" | "Medium" | "High";
function sizeOutlook(values:number[], checks:Check[], index:number, forecast:number,
                     weeks:number, stale:boolean) {
  const actual = sum(checks.map(c=>c.actualBySize[index]));
  const misses = checks.map(c=>c.sizeErrors[index]);
  const error = actual ? sum(misses)/actual : null;
  const sparse = checks.length<3 || actual<20 || values.filter(n=>n>0).length<3;
  const confidence:Confidence = stale || sparse || error==null || error>0.4 ? "Low"
    : error<=0.2 && checks.length>=5 && weeks===1 ? "High" : "Medium";
  // Planning scenarios, not probability bounds. Use the spread of earlier
  // one-week misses with a count-based floor when history is short or flat.
  const center = forecast/weeks;
  const spread = quantile(misses.slice(-6),0.75);
  const floor = Math.sqrt(center) * (sparse ? 1.5 : 1);
  const margin = Math.ceil(weeks*Math.max(spread,floor,values.slice(-4).some(x=>x>0)?1:0));
  return {low:Math.max(0,forecast-margin),high:forecast+margin,confidence,error,
    tests:checks.length,trend:demandTrend(values)};
}

export function project(group:ForecastGroup,windows:Window[],days:number,stale=false) {
  const {sizes}=group;
  const first=Math.min(...sizes.map(s=>s.first));
  const totals=windows.map((_,i)=>sum(sizes.map(s=>s.weeks[i])));
  const firstWindow=(day:number)=>windows.findIndex(w=>Date.parse(w.end)/86400000>=day);
  const start=firstWindow(first);
  const history=start<0?0:totals.length-start;
  const weeks=days/7;
  const checks:Check[]=[];
  const scores:Scores[]=[];
  const training=totals.slice(totals.length-history);

  // No future actuals participate in the choice, size mix, or rounding.
  // Even the first two training weeks precede the first scored week.
  for(let i=2;i<history;i++) {
    const available=training.slice(0,i);
    const method=choose(available,scores);
    const estimates=candidates(sizes.map(s=>s.weeks.slice(start,start+i)),available,1);
    const actualBySize=sizes.map(s=>s.weeks[start+i]);
    const errors=(k:Method)=>actualBySize.map((v,j)=>Math.abs(v-estimates[k][j]));
    const losses=Object.fromEntries(choices.map(k=>[k,sum(errors(k))])) as Scores;
    checks.push({...windows[start+i],actual:training[i],predicted:sum(estimates[method]),
      error:losses[method],method,sizeErrors:errors(method),actualBySize,
      original:sum(estimates.weighted),originalError:losses.weighted,
      baseline:sum(sizes.map((s,j)=>Math.abs(s.weeks[start+i-1]-actualBySize[j])))});
    scores.push(losses);
  }
  const method=choose(training,scores);
  const expected=history?candidates(sizes.map(s=>s.weeks.slice(start)),training,weeks)[method]:[];
  const rows=sizes.map((s,j)=>{
    const begin=firstWindow(s.first);
    const forecast=begin<0 ? null : expected[j];
    const gap=forecast!=null && s.stock!=null ? Math.max(0,forecast-s.stock) : null;
    const outlook=forecast==null ?
      {low:null,high:null,error:null,tests:0,trend:null,confidence:null as Confidence|null} :
      sizeOutlook(s.weeks.slice(begin),checks.filter(c=>c.end>=windows[begin].end),j,forecast,weeks,stale);
    return {...s,forecast,gap,...outlook};
  });
  const total=(key:Scenario)=>history?sum(rows.map(r=>r[key]??0)):null;
  const gap=history && group.linked?sum(rows.map(r=>r.gap??0)):null;
  const volume=sum(totals.slice(-4));
  return {...group,sizes:rows,demand:total("forecast"),low:total("low"),high:total("high"),gap,
    checks,totals,history,volume,method,trend:demandTrend(training),limited:history<4||volume<20};
}

export type Projection = ReturnType<typeof project>;
export function checkTotals(products:Projection[]) {
  const checks=products.flatMap(p=>p.checks);
  const actual=sum(checks.map(c=>c.actual));
  const missed=sum(checks.map(c=>c.error));
  const originalMissed=sum(checks.map(c=>c.originalError));
  return {
    weeks:new Set(checks.map(c=>c.end)).size,actual,missed,originalMissed,
    error:actual?missed/actual:null,
    original:actual?originalMissed/actual:null,
    baseline:actual?sum(checks.map(c=>c.baseline))/actual:null,
  };
}
