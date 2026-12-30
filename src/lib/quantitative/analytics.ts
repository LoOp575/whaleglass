export type ProbabilityForecast = { driftPerBar:number; diffusionPerBar:number; horizonBars:number; meanReturn:number; standardDeviation:number; probabilityUp:number; probabilityDown:number; lowerQuantile:number; upperQuantile:number; observations:number };
const finite=(xs:number[])=>xs.filter(Number.isFinite);
const avg=(xs:number[])=>xs.reduce((a,b)=>a+b,0)/xs.length;
const variance=(xs:number[],m=avg(xs))=>xs.length<2?0:xs.reduce((s,x)=>s+(x-m)**2,0)/(xs.length-1);
function erf(x:number):number { const sign=x<0?-1:1,a=Math.abs(x),t=1/(1+0.3275911*a),y=1-(((((1.061405429*t-1.453152027)*t)+1.421413741)*t-0.284496736)*t+0.254829592)*t*Math.exp(-a*a); return sign*y; }
const cdf=(x:number,m:number,s:number)=>s>0?0.5*(1+erf((x-m)/(s*Math.SQRT2))):(x<m?0:1);
/** Exact Gaussian transition solution for constant-coefficient dX=mu dt+sigma dW; baseline only. */
export function fokkerPlanckForecast(raw:number[],horizonBars=4,z=1.959963984540054):ProbabilityForecast|null {
 const xs=finite(raw); if(xs.length<20||!Number.isInteger(horizonBars)||horizonBars<1)return null;
 const drift=avg(xs),diffusion=variance(xs,drift),mu=drift*horizonBars,sigma=Math.sqrt(diffusion*horizonBars);
 return {driftPerBar:drift,diffusionPerBar:diffusion,horizonBars,meanReturn:mu,standardDeviation:sigma,probabilityUp:sigma?1-cdf(0,mu,sigma):(mu>0?1:mu<0?0:0.5),probabilityDown:sigma?cdf(0,mu,sigma):(mu<0?1:mu>0?0:0.5),lowerQuantile:mu-z*sigma,upperQuantile:mu+z*sigma,observations:xs.length};
}
export function kendallTau(x:number[],y:number[]):number|null {
 const n=Math.min(x.length,y.length); if(n<20)return null; let c=0,d=0;
 for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){const dx=x[i]-x[j],dy=y[i]-y[j];if(dx===0||dy===0)continue;if(dx*dy>0)c++;else d++;}
 return c+d?(c-d)/(c+d):null;
}
function pseudoRanks(xs:number[]):number[]{const sorted=xs.map((v,i)=>({v,i})).sort((a,b)=>a.v-b.v),out=new Array<number>(xs.length);let s=0;while(s<sorted.length){let e=s+1;while(e<sorted.length&&sorted[e].v===sorted[s].v)e++;const rank=((s+1+e)/2)/(xs.length+1);for(let i=s;i<e;i++)out[sorted[i].i]=rank;s=e;}return out;}
export function estimateClayton(x:number[],y:number[],q=0.1){
 const n=Math.min(x.length,y.length);if(n<20||q<=0||q>=0.5)return null;const a=x.slice(-n),b=y.slice(-n),tau=kendallTau(a,b);if(tau===null||tau<=0||tau>=0.999)return null;
 const theta=2*tau/(1-tau),u=pseudoRanks(a),v=pseudoRanks(b);let left=0,right=0,joint=0;
 for(let i=0;i<n;i++){if(u[i]<=q)left++;if(v[i]<=q)right++;if(u[i]<=q&&v[i]<=q)joint++;}
 return {tau,theta,lowerTailDependence:Math.pow(2,-1/theta),empiricalLowerTailCoExceedance:Math.min(left,right)?joint/Math.min(left,right):0,observations:n};
}
function pearson(x:number[],y:number[]):number|null{const n=Math.min(x.length,y.length);if(n<20)return null;const a=x.slice(-n),b=y.slice(-n),ma=avg(a),mb=avg(b),den=Math.sqrt(variance(a,ma)*variance(b,mb));if(!den)return null;let cov=0;for(let i=0;i<n;i++)cov+=(a[i]-ma)*(b[i]-mb);return cov/((n-1)*den);}
export function buildCorrelationGraph(series:Record<string,number[]>,threshold=0.6){
 const names=Object.keys(series),degree:Record<string,number>=Object.fromEntries(names.map(n=>[n,0])),edges:Array<{source:string;target:string;correlation:number}>=[];
 for(let i=0;i<names.length;i++)for(let j=i+1;j<names.length;j++){const r=pearson(series[names[i]],series[names[j]]);if(r!==null&&Math.abs(r)>=threshold){edges.push({source:names[i],target:names[j],correlation:r});degree[names[i]]++;degree[names[j]]++;}}
 return {nodes:names.length,edges,degree};
}
export function summarizeOrderFlow(trades:Array<{price:number;qty:number;takerBuyer:boolean}>,bids:Array<{price:number;quantity:number}>=[],asks:Array<{price:number;quantity:number}> = []){
 let buyNotional=0,sellNotional=0;for(const t of trades){const v=t.price*t.qty;if(!Number.isFinite(v)||v<0)continue;if(t.takerBuyer)buyNotional+=v;else sellNotional+=v;}
 const total=buyNotional+sellNotional,bid= bids.slice(0,10).reduce((s,l)=>s+l.price*l.quantity,0),ask=asks.slice(0,10).reduce((s,l)=>s+l.price*l.quantity,0);
 return {buyNotional,sellNotional,deltaNotional:buyNotional-sellNotional,imbalance:total?(buyNotional-sellNotional)/total:0,tradeCount:trades.length,bookBidNotional:bid,bookAskNotional:ask,bookImbalance:bid+ask?(bid-ask)/(bid+ask):null};
}
export function openInterestChange(xs:number[]):number|null{const v=finite(xs);return v.length<2||v[0]===0?null:(v[v.length-1]-v[0])/Math.abs(v[0])*100;}
export function zScoreAnomalies(features:Record<string,number[]>,threshold=3){
 const out:Array<{feature:string;value:number;zScore:number;abnormal:boolean}>=[];
 for(const [feature,raw] of Object.entries(features)){const xs=finite(raw);if(xs.length<8)continue;const base=xs.slice(0,-1),value=xs[xs.length-1],m=avg(base),sd=Math.sqrt(variance(base,m));if(!sd)continue;const z=(value-m)/sd;out.push({feature,value,zScore:z,abnormal:Math.abs(z)>=threshold});}return out;
}
