import { NextRequest, NextResponse } from "next/server";
import { getAggTrades, getDepth, getFundingHistory, getKlines, getOiHist, getPerpSymbols } from "@/lib/market/binance";
import { normalizeBinanceSymbol } from "@/lib/market/symbol";
import { fokkerPlanckForecast, openInterestChange, summarizeOrderFlow, zScoreAnomalies } from "@/lib/quantitative/analytics";
export const dynamic="force-dynamic";
export const maxDuration=30;
const INTERVALS=new Set(["5m","15m","30m","1h","2h","4h","6h","12h","1d"]);
export async function GET(req:NextRequest){
 const q=req.nextUrl.searchParams,symbol=normalizeBinanceSymbol(q.get("symbol"),"BTCUSDT")??"BTCUSDT",raw=q.get("interval")??"15m",interval=INTERVALS.has(raw)?raw:"15m";
 try{
  const universe=await getPerpSymbols();if(!universe.includes(symbol))return NextResponse.json({error:"Symbol is not an active USDT perpetual",symbol},{status:400});
  const results=await Promise.allSettled([getKlines(symbol,interval,100),getOiHist(symbol,interval,100),getFundingHistory(symbol,20),getAggTrades(symbol,500),getDepth(symbol,100)]);
  const kl=results[0].status==="fulfilled"?results[0].value.klines:[],stale=results[0].status==="fulfilled"?results[0].value.stale:true;
  const oi=results[1].status==="fulfilled"?results[1].value:[],fund=results[2].status==="fulfilled"?results[2].value:[],trades=results[3].status==="fulfilled"?results[3].value:[],depth=results[4].status==="fulfilled"?results[4].value:null;
  const returns=kl.slice(1).map((k,i)=>kl[i].close>0&&k.close>0?Math.log(k.close/kl[i].close):NaN),fp=fokkerPlanckForecast(returns,4),flow=summarizeOrderFlow(trades,depth?.bids??[],depth?.asks??[]),oiPct=openInterestChange(oi.map(x=>x.notional));
  const absReturns=kl.map((k,i)=>i&&k.close>0&&kl[i-1].close>0?Math.abs(Math.log(k.close/kl[i-1].close)):0),anomalies=zScoreAnomalies({quote_volume:kl.map(k=>k.quote),absolute_return:absReturns});
  const lastFunding=fund[fund.length-1]??null;
  return NextResponse.json({ok:true,symbol,interval,generatedAt:Math.floor(Date.now()/1000),universe:{type:"USDT_PERPETUAL",symbols:universe.length},dataQuality:{klines:kl.length,klinesStale:stale,openInterestObservations:oi.length,aggregateTrades:trades.length,orderBookSnapshotAt:depth?.time??null,source:"existing WhaleGlass Binance adapter"},engines:{
   fokkerPlanck:fp?{...fp,probabilityUpPct:fp.probabilityUp*100,probabilityDownPct:fp.probabilityDown*100,lowerQuantilePct:fp.lowerQuantile*100,upperQuantilePct:fp.upperQuantile*100,model:"constant-coefficient Gaussian Fokker-Planck baseline"}:null,
   claytonCopula:null,graphTheory:null,orderFlow:flow,openInterest:{observations:oi.length,changePct:oiPct,latestNotional:oi[oi.length-1]?.notional??null,fundingRate:lastFunding?.rate??null,fundingTimestamp:lastFunding?.ts??null},
   anomalyDetection:{threshold:3,features:anomalies,abnormalCount:anomalies.filter(x=>x.abnormal).length}},
   status:{fokkerPlanck:fp?"computed":"insufficient_history",claytonCopula:"awaiting_cross_asset_panel",graphTheory:"awaiting_cross_asset_panel",orderFlow:trades.length?"computed_from_agg_trades_and_depth_snapshot":"unavailable",openInterest:oi.length>=2?"computed":"unavailable",anomalyDetection:anomalies.length?"computed":"insufficient_history"},
   limitations:["Clayton Copula dan Graph Theory memerlukan riwayat return multi-aset yang selaras; keduanya belum diklaim aktif pada satu simbol.","Order flow memakai sampel aggregate trades terbaru dan REST depth snapshot, bukan OFI kontinu.","Fokker-Planck adalah baseline Gaussian koefisien konstan, belum dikalibrasi.","Anomaly score memakai rolling z-score deskriptif; perlu validasi historis.","Tidak ada order yang dikirim dan tidak ada sinyal trading yang dibuat."]});
 }catch(e){return NextResponse.json({ok:false,error:e instanceof Error?e.message:"Quantitative Intelligence unavailable"},{status:502});}
}
