/* PumpGlass Smart Money Tracker: token history chart (TradingView Lightweight Charts v5). */
(function(){
"use strict";
const API = "/smart-money/api";
const LIB = "/smart-money/static/lwc.js";
const mobileQ = () => matchMedia("(max-width:640px)").matches;
const pad = n => String(n).padStart(2,"0");
const MON = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];
const tstr = t => { const d = new Date(t*1000); return `${pad(d.getUTCDate())} ${MON[d.getUTCMonth()]} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`; };
const px = p => p==null ? "-" : (p>=1000 ? p.toFixed(1) : p>=100 ? p.toFixed(2) : p>=1 ? p.toFixed(3) : String(Number(p.toPrecision(4))));
const qty = v => { if (v==null || !isFinite(v)) return "-"; const a = Math.abs(v), s = v<0?"-":""; return s+(a>=1e9?(a/1e9).toFixed(2)+"B":a>=1e6?(a/1e6).toFixed(2)+"M":a>=1e3?(a/1e3).toFixed(1)+"K":a.toFixed(a>=10?0:2)); };
const sq = v => (v>0?"+":"") + qty(v);
// round up into the next unit so 999,600 reads as $1.00M, never $1000K
const amt = v => { const a = Math.abs(v); return "$"+(a>=999.5e6?(a/1e9).toFixed(2)+"B":a>=999.5e3?(a/1e6).toFixed(2)+"M":a>=1e3?Math.round(a/1e3)+"K":Math.round(a)); };
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const GREY = "#6B716A";
const GLYPHS = "0123456789#%$@&█▓▒░";

const TF = {
  "5m":  {step:300,   view:144, label:"candle = 5m"},
  "15m": {step:900,   view:96, label:"candle = 15m"},
  "1h":  {step:3600,  view:96, label:"candle = 1h"},
  "4h":  {step:14400, view:90, label:"candle = 4h"},
  "1d":  {step:86400, view:60, label:"candle = 1D"},
  "1w":  {step:604800, view:52, label:"candle = 1W"},   // weekly: trend and the big levels
};
const CSTYLE = {
  mono:  {upColor:"rgba(0,0,0,0)", downColor:"#565C56", borderVisible:true, borderUpColor:"#C9CEC6", borderDownColor:"#565C56", wickUpColor:"#C9CEC6", wickDownColor:"#565C56"},
  hollow:{upColor:"rgba(0,0,0,0)", downColor:"rgba(0,0,0,0)", borderVisible:true, borderUpColor:"#96E75B", borderDownColor:"#F26D6D", wickUpColor:"#96E75B", wickDownColor:"#F26D6D"},
  solid: {upColor:"#96E75B", downColor:"#F26D6D", borderVisible:false, wickUpColor:"#96E75B", wickDownColor:"#F26D6D"},
};

let libPromise = null;
function loadLib(){
  if (window.LightweightCharts) return Promise.resolve();
  if (!libPromise) libPromise = new Promise((ok, fail) => {
    const s = document.createElement("script"); s.src = LIB; s.onload = ok; s.onerror = () => { libPromise = null; fail(new Error("chart library failed to load")); };
    document.head.appendChild(s);
  });
  return libPromise;
}

/* ---------------- whale changes: trades vs whale list updates ----------------
   Binance re-checks its whale list once a day. A change counts as a list update only when the scan
   interval overlaps a refresh the collector detected (table list_refresh). For days before the detector
   existed we use the observed refresh window, 06:00 to 07:30 UTC. No guessing from prices: during pumps
   whales really do open big positions far from the old price, and those must stay visible as trades.
   w = [ts, long_whales, short_whales, long_qty, short_qty, long_avg, short_avg] */
const FALLBACK_FROM = 6*3600, FALLBACK_TO = 7*3600 + 30*60;
function refreshOverlap(t1, t2, refresh, refreshDays){
  if (refresh.some(r => t2 >= r - 120 && t1 <= r + 40*60)) return "detected";
  const day = t2 - t2 % 86400;
  if (refreshDays.has(day)) return false;
  const a = Math.max(t1, day + FALLBACK_FROM), b = Math.min(t2, day + FALLBACK_TO);
  return a <= b ? "window" : false;
}
function classify(prev, w, inRefresh){
  const [, lw, sw, lq, sq] = w, [, plw, psw, plq, psq] = prev;
  const side = (q, pq, n, pn) => {
    const dq = q - pq;
    // inside a detected refresh every size change comes from the list itself; in the fallback window only
    // changes that move together with the whale count count as a list update
    const list = !!inRefresh && dq !== 0 && n !== pn && Math.abs(dq) >= Math.max(pq, 1) * 0.02 &&
                 (inRefresh === "detected" || Math.sign(dq) === Math.sign(n - pn));
    return {dq, list, dn: n - pn};
  };
  return {L: side(lq||0, plq||0, lw||0, plw||0), S: side(sq||0, psq||0, sw||0, psw||0)};
}

function build(res, step){
  const cs = res.candles.map(([t,o,h,l,c,qv,tbq])=>({time:t, open:o, high:h, low:l, close:c, qv:qv||0, tbq:tbq||0}));
  const out = {cs, le:[], se:[], net:[], flow:[], openL:[], openS:[], wl:[], cr:[], flowMarks:[], candleMarks:[], listings:[], cvd:[], rows:new Map()};
  let cvdRun = 0;
  cs.forEach(x => { cvdRun += 2 * x.tbq - x.qv; out.cvd.push({time:x.time, value:cvdRun}); });
  if (!cs.length) return out;
  const t0 = cs[0].time, tN = cs[cs.length-1].time, lastPx = cs[cs.length-1].close;
  // every pair of consecutive scans is classified on its own, then summed into its candle:
  // a daily list update inside the candle no longer wipes the real opens around it
  const byCandle = new Map();      // candle -> last scan in it (positions, avg entries)
  const agg = new Map();           // candle -> summed trades and opens
  let prev = null;
  res.whales.forEach(w=>{ if (w[0] < t0) prev = w; const b = w[0] - w[0] % step; if (b>=t0 && b<=tN) byCandle.set(b, w); });
  const lastPxFor = () => cs[cs.length-1].close;
  const crowd = new Map();
  res.crowd.forEach(([t,v])=>{ const b = t - t % step; if (b>=t0 && b<=tN) crowd.set(b, v); });
  const refresh = res.refresh || [];
  // listing soon v2: "Soon" stands where the announcement came (the label carries the planned time), "Listing" where
  // trading opened; a soon whose time passed without a live mark also gets a Listing mark at the planned time
  const LST = res.listings || [], nowS = Math.floor(Date.now() / 1000);
  const liveNear = (ex, kind, t) => LST.some(r => !r[3] && r[1] === ex && r[2] === kind && r[0] - t > -7200 && r[0] - t < 43200);
  const putL = (t, o) => { const b = t - t % step; if (b < t0 || b > tN + step * 3) return; o.time = b; out.listings.push(o); };
  LST.forEach(([ts, ex, kind, upcoming, added]) => {
    if (!upcoming){ putL(ts, {ex, kind, upcoming:false}); return; }
    if (added && added < ts) putL(added, {ex, kind, upcoming:true, at:ts});   // soon only when announced before the listing
    if (ts <= nowS && !liveNear(ex, kind, ts)) putL(ts, {ex, kind, upcoming:false});
  });
  const refreshDays = new Set(refresh.map(r => r - r % 86400));
  const idxOf = new Map(cs.map((c,i)=>[c.time,i]));
  {
    const refreshList = res.refresh || [], refreshDaySet = new Set(refreshList.map(r => r - r % 86400));
    const px = lastPxFor();
    let p = null;
    res.whales.forEach(w => {
      const b = w[0] - w[0] % step;
      if (p && b >= t0 && b <= tN){
        const [, , , lq, sq, la, sa] = w;
        const inRefresh = refreshOverlap(p[0], w[0], refreshList, refreshDaySet);
        const k = classify(p, w, inRefresh);
        const minEvent = Math.max(50000, ((lq||0) + (sq||0)) * px * 0.01);
        if (k.L.list && Math.abs(k.L.dq * px) < minEvent) k.L.list = false;
        if (k.S.list && Math.abs(k.S.dq * px) < minEvent) k.S.list = false;
        // accounts that crossed the whale threshold bring their old positions: a jump in the whale count
        // together with the size, or size up by half at once with any count change (same rule as the alerts)
        const joined = (s, pn, pq) => s.dq > 0 && s.dn !== 0 &&
          (s.dn > Math.max(1, Math.floor((pn||0) * 0.10)) || s.dq >= Math.max(pq||0, 1) * 0.5);
        if (joined(k.L, p[1], p[3])) k.L.list = true;
        if (joined(k.S, p[2], p[4])) k.S.list = true;
        const tL = k.L.list ? 0 : k.L.dq, tS = k.S.list ? 0 : k.S.dq;
        const i = idxOf.has(b) ? idxOf.get(b) : -1;
        const lo = i >= 0 ? cs[i].low : 0, hi = i >= 0 ? cs[i].high : 0;
        const cpx = i >= 0 ? cs[i].close : px;   // each scan is valued at its own candle, not at today's price
        const nearRefresh = !!inRefresh || refreshList.some(r => Math.abs(w[0] - r) <= 3600);
        // an open is valued at its entry price worked out from the average entries, as the alerts do;
        // if that price looks broken, at the close of its candle
        const fresh = (q, pq, avg, pavg) => { if (!(q > pq)) return 0;
          const e = avg && pavg != null ? (q*avg - pq*pavg) / (q - pq) : 0;
          const ok = e > 0 && (!lo || (e >= lo*0.8 && e <= hi*1.2));
          if (!nearRefresh) return (q - pq) * (ok ? e : cpx);
          return ok && e >= lo*0.9 && e <= hi*1.1 ? (q - pq) * e : 0; };
        const a = agg.get(b) || {tL:0, tS:0, oL:0, oS:0, listed:false, listNet:0, kL:{list:false,dq:0}, kS:{list:false,dq:0}};
        a.tL += tL * cpx; a.tS += tS * cpx;
        a.oL += k.L.list ? 0 : fresh(lq||0, p[3]||0, la, p[5]);
        a.oS += k.S.list ? 0 : fresh(sq||0, p[4]||0, sa, p[6]);
        if (k.L.list || k.S.list){ a.listed = true; a.listNet += ((k.L.list?k.L.dq:0) - (k.S.list?k.S.dq:0)) * cpx; }
        if (k.L.list){ a.kL = {list:true, dq:(a.kL.dq||0) + k.L.dq, la, pla:p[5]}; }
        if (k.S.list){ a.kS = {list:true, dq:(a.kS.dq||0) + k.S.dq, sa, psa:p[6]}; }
        agg.set(b, a);
      }
      p = w;
    });
  }
  let prevNet = null, prevIdx = -1;
  // avg entry skew: a list update that moves a side's average entry by more than 30% (old positions joined or left)
  let skewL = null, skewS = null;
  cs.forEach((c, i)=>{
    const row = {c}, w = byCandle.get(c.time);
    if (w){
      const [, lw, sw, lq, sq, la, sa] = w;
      if (la) out.le.push({time:c.time, value:la});
      if (sa) out.se.push({time:c.time, value:sa});
      const share = (lq||0)+(sq||0) > 0 ? (lq||0)/((lq||0)+(sq||0))*100 : null;
      if (share!=null) out.wl.push({time:c.time, value:share});
      const net = ((lq||0) - (sq||0)) * lastPx;
      Object.assign(row, {share, la, sa, net});
      if (prev){
        const a = agg.get(c.time) || {tL:0, tS:0, oL:0, oS:0, listed:false, listNet:0, kL:{list:false,dq:0}, kS:{list:false,dq:0}};
        const k = {L: a.kL.list ? a.kL : {list:false, dq:0}, S: a.kS.list ? a.kS : {list:false, dq:0}};
        const tL = a.tL, tS = a.tS, tradeNet = a.tL - a.tS, listNet = a.listNet, listed = a.listed;
        const oL = a.oL, oS = a.oS;
        out.openL.push({time:c.time, value:oL, color:"#96E75B"});
        out.openS.push({time:c.time, value:-oS, color:"#F26D6D"});
        out.flow.push({time:c.time, value:tradeNet, color: tradeNet >= 0 ? "#96E75B" : "#F26D6D"});
        out.net.push({time:c.time, value:net, color: listed && Math.abs(listNet) > Math.abs(tradeNet) ? GREY : (prevNet==null || net >= prevNet ? "#96E75B" : "#F26D6D")});
        const jump = (x, y) => x && y && Math.abs(x / y - 1) > 0.3;
        if (k.L.list) skewL = jump(la, k.L.pla) ? {before: k.L.pla} : (skewL && la && Math.abs(la / skewL.before - 1) <= 0.15 ? null : skewL);
        if (k.S.list) skewS = jump(sa, k.S.psa) ? {before: k.S.psa} : (skewS && sa && Math.abs(sa / skewS.before - 1) <= 0.15 ? null : skewS);
        if (skewL && la && Math.abs(la / skewL.before - 1) <= 0.15) skewL = null;
        if (skewS && sa && Math.abs(sa / skewS.before - 1) <= 0.15) skewS = null;
        Object.assign(row, {k, tL, tS, tradeNet, listed, oL, oS});
      } else {
        out.net.push({time:c.time, value:net, color:"#E2E5E0"});
      }
      row.skewL = !!skewL; row.skewS = !!skewS;
      prevNet = net; prev = w; prevIdx = i;
    }
    const v = crowd.get(c.time);
    if (v!=null){ out.cr.push({time:c.time, value:v*100}); row.crowd = v*100; }
    out.rows.set(c.time, row);
  });
  return out;
}


/* ---------------- market flow indicators (charts page) ----------------
   CVD from candle taker volume. Net longs / net shorts estimated from 5 minute open interest changes
   split by the taker side: OI up + buyers = longs opened, OI up + sellers = shorts opened,
   OI down + buyers = shorts closed, OI down + sellers = longs closed. Values in contracts. */
function buildFlows(st){
  const out = {cvd:[], nl:[], ns:[], oi:[], oiD:[], liq:[], rows:new Map()};
  const cs = st.res.candles, step = TF[st.tf].step;
  let cvd = 0;
  cs.forEach(k=>{
    if (k.length < 7) return;
    const d = 2*k[6] - k[5]; cvd += d;
    out.cvd.push({time:k[0], value:cvd});
    out.rows.set(k[0], {cvd, delta:d});
  });
  // liquidations: one bar per candle, shorts above zero, longs below
  const lq = st.liqs || [];
  if (lq.length){
    const lb = new Map();
    for (const [ts, lu, su] of lq){
      const b = ts - ts % step;
      const x = lb.get(b) || {l:0, s:0};
      x.l += lu || 0; x.s += su || 0;
      lb.set(b, x);
    }
    [...lb.entries()].sort((a,b)=>a[0]-b[0]).forEach(([b, x])=>{
      const net = x.s - x.l;
      out.liq.push({time:b, value:net, color: net >= 0 ? "#F26D6D" : "#96E75B"});   // shorts liquidated red, longs green
      const r = out.rows.get(b) || {}; r.liqL = x.l; r.liqS = x.s; out.rows.set(b, r);
    });
  }
  const fr = st.flows || [];
  if (!fr.length) return out;
  let nl = 0, ns = 0, prevOi = null;
  const bucket = new Map();
  for (const [ts, oi, vol, tb] of fr){
    if (oi != null && prevOi != null && vol != null && tb != null){
      const dOi = oi - prevOi, d = 2*tb - vol;
      if (dOi > 0){ if (d >= 0) nl += dOi; else ns += dOi; }
      else if (dOi < 0){ if (d >= 0) ns += dOi; else nl += dOi; }
    }
    const b = ts - ts % step;
    let x = bucket.get(b);
    if (!x){ x = {nlO:nl, nsO:ns, oiO:oi, nlH:nl, nlL:nl, nsH:ns, nsL:ns}; bucket.set(b, x); }
    x.nlH = Math.max(x.nlH, nl); x.nlL = Math.min(x.nlL, nl); x.nlC = nl;
    x.nsH = Math.max(x.nsH, ns); x.nsL = Math.min(x.nsL, ns); x.nsC = ns;
    if (oi != null){ x.oiC = oi; if (x.oiO == null) x.oiO = oi;
      x.oiH = x.oiH == null ? oi : Math.max(x.oiH, oi); x.oiL = x.oiL == null ? oi : Math.min(x.oiL, oi); }
    if (oi != null) prevOi = oi;
  }
  const first = cs.length ? cs[0][0] : 0;
  let prevNlC = null, prevNsC = null, prevOiC = null;
  const keys = [...bucket.keys()].sort((a,b)=>a-b);
  if (keys.length > 1){          // a short quiet stretch keeps the last value; a long hole stays empty, not faked
    const MAX_FILL = Math.max(step * 3, 7200);   // older history comes in coarser steps, carry it that far
    let prev = bucket.get(keys[0]);
    for (let b = keys[0]; b <= keys[keys.length-1]; b += step){
      if (!bucket.has(b)){
        let nxt = b;
        while (nxt <= keys[keys.length-1] && !bucket.has(nxt)) nxt += step;
        if (nxt - b > MAX_FILL){ b = nxt - step; prev = bucket.get(nxt) || prev; continue; }
      }
      let cur = bucket.get(b);
      if (!cur){
        cur = {nlO:prev.nlC, nlH:prev.nlC, nlL:prev.nlC, nlC:prev.nlC,
               nsO:prev.nsC, nsH:prev.nsC, nsL:prev.nsC, nsC:prev.nsC, filled:true};
        bucket.set(b, cur);
      }
      if (cur.oiC == null && prev.oiC != null){          // open interest is scanned less often than positions
        cur.oiO = cur.oiH = cur.oiL = cur.oiC = prev.oiC;
      }
      if (cur.oiO == null && cur.oiC != null) cur.oiO = cur.oiH = cur.oiL = cur.oiC;
      prev = cur;
    }
  }
  [...bucket.keys()].sort((a,b)=>a-b).forEach(b=>{
    if (b < first) return;
    const x = bucket.get(b);
    const flat = x.filled ? {color:"#2F332E", wickColor:"#2F332E", borderColor:"#2F332E"} : null;
    // each candle opens where the previous one closed, so the series has no holes between candles
    const nlO = prevNlC == null ? x.nlO : prevNlC, nsO = prevNsC == null ? x.nsO : prevNsC;
    out.nl.push(Object.assign({time:b, open:nlO, high:Math.max(x.nlH, nlO), low:Math.min(x.nlL, nlO), close:x.nlC}, flat));
    out.ns.push(Object.assign({time:b, open:nsO, high:Math.max(x.nsH, nsO), low:Math.min(x.nsL, nsO), close:x.nsC}, flat));
    prevNlC = x.nlC; prevNsC = x.nsC;
    if (x.oiC != null){
      const oiO = prevOiC == null ? x.oiO : prevOiC;
      out.oi.push(Object.assign({time:b, open:oiO, high:Math.max(x.oiH, oiO), low:Math.min(x.oiL, oiO), close:x.oiC},
                                x.filled ? {color:"#12494F", wickColor:"#12494F", borderColor:"#12494F"} : null));
      prevOiC = x.oiC;
      out.oiD.push({time:b, value:x.oiC - x.oiO, color: x.oiC >= x.oiO ? "#00BCD4" : "#0E7C8C"});
    }
    const r = out.rows.get(b) || {}; Object.assign(r, {nl:x.nlC, nlD:x.nlC - x.nlO, ns:x.nsC, nsD:x.nsC - x.nsO, oi:x.oiC, oiO:x.oiO}); out.rows.set(b, r);
  });
  return out;
}

/* ---------------- panels ---------------- */
const PANELS = [
  {id:0, base:52, title:(sym)=>`<span class="nm">${esc(sym)}</span>` + (S && S.entries
     ? `<span class="lg"><i class="ln" style="border-color:#96E75B;border-top-style:dashed"></i>L avg</span><span class="lg"><i class="ln" style="border-color:#F26D6D;border-top-style:dashed"></i>S avg</span><span class="ptip" tabindex="0" data-tip="Dashed lines: average entry price of long whales and of short whales.">i</span><button class="ent-x" type="button" title="Hide avg entry lines">&#x2715;</button>`
     : (S && S.locked && !ENT_FREE ? `<a class="ent-lock" href="${proUrl()}">avg entry <span class="pl">PRO</span></a>`
       : `<button class="ent-add" type="button" title="Show avg entry lines of long and short whales">+ avg entry</button>`)),
   vals:(row,last)=>{ const k = row.c, up = k.close>=k.open;
     const lu = "";
     const off = v => { try { const y = S.series.candle.priceToCoordinate(v), h = S.chart.panes()[0].getHeight(); return y==null ? "" : y < 0 ? " above chart" : y > h ? " below chart" : ""; } catch(e){ return ""; } };
     const rel = v => v && k.close ? ` <span class="grey">(${v>=k.close?"+":""}${((v/k.close-1)*100).toFixed(0)}%${off(v)})</span>` : "";
     return `O <b>${px(k.open)}</b> H <b>${px(k.high)}</b> L <b>${px(k.low)}</b> C <b class="${up?"long":"short"}">${px(k.close)}</b>` +
       lu + (S && S.entries ? `&nbsp; avg entry <b class="long">L ${last.w&&last.w.la?px(last.w.la):"-"}</b>${rel(last.w&&last.w.la)} <b class="short">S ${last.w&&last.w.sa?px(last.w.sa):"-"}</b>${rel(last.w&&last.w.sa)}` +
         "" : ""); }},
  {id:1, base:15, name:"Whale moves", group:"whales", title:()=>`<span class="nm">Whale moves</span><span class="ptip" tabindex="0" data-tip="Real trades by whales in each candle: size added or closed.">i</span>`,
   vals:(row)=>{
     if (row.tradeNet==null) return `<span class="grey">–</span>`;
     const side = (v,n,c) => Math.abs(v) < 1 ? "" : (v>0 ? `${n} added <b class="${c}">${amt(v)}</b>` : `${n} closed <b>${amt(v)}</b>`);
     const parts = [side(row.tL,"longs","long"), side(row.tS,"shorts","short")].filter(Boolean).join(", ");
     let html = Math.abs(row.tradeNet) < 1 ? `trades <b>none</b>` :
       `toward ${row.tradeNet>=0?"long":"short"} <b class="${row.tradeNet>=0?"long":"short"}">${amt(row.tradeNet)}</b>${parts?": "+parts:""}`;
     if (row.listed){
       const p = [];
       if (row.k.L.list && row.k.L.dn) p.push(`${row.k.L.dn>0?"+":""}${row.k.L.dn} long whales`);
       if (row.k.S.list && row.k.S.dn) p.push(`${row.k.S.dn>0?"+":""}${row.k.S.dn} short whales`);
     }
     return html; }},
  {id:4, base:13, name:"Whale opens", group:"whales", title:()=>`<span class="nm">Whale opens</span><span class="ptip" tabindex="0" data-tip="New whale positions opened in each candle, closures excluded.">i</span>`,
   vals:(row)=>{
     if (row.tradeNet==null) return `<span class="grey">–</span>`;
     if (!row.oL && !row.oS) return `<span class="grey">–</span>`;
     return [row.oL ? `longs opened <b class="long">${amt(row.oL)}</b>` : "", row.oS ? `shorts opened <b class="short">${amt(row.oS)}</b>` : ""].filter(Boolean).join(", "); }},
  {id:2, base:15, name:"Whale net position", group:"whales", title:()=>`<span class="nm">Whale net position</span><span class="lg"><i class="sw" style="background:${GREY}"></i>list update</span><span class="ptip" tabindex="0" data-tip="Whale longs minus shorts in USD. Grey steps come from the daily list update.">i</span>`,
   vals:(row,last)=> last.w ? `${last.w.net>=0?"net long":"net short"} <b class="${last.w.net>=0?"long":"short"}">${amt(last.w.net)}</b>` : `-`},
  {id:3, base:18, name:"Whales vs crowd", group:"whales", title:()=>`<span class="lg"><i class="ln" style="border-color:#E2E5E0"></i>whales long %</span><span class="lg"><i class="ln" style="border-color:#A2A79F;border-top-style:dashed"></i>crowd long %</span><span class="ptip" tabindex="0" data-tip="Whales: the largest and most profitable traders. Crowd: everyone else trading the pair.">i</span>`,
   vals:(row,last)=> `whales <b>${last.w&&last.w.share!=null?Math.round(last.w.share)+"%":"-"}</b> long, crowd <b>${last.c?Math.round(last.c.crowd)+"%":"-"}</b> long`},
  {id:5, base:15, name:"CVD futures", group:"market", title:()=>`<span class="nm">CVD futures</span><span class="ptip" tabindex="0" data-tip="Taker buys minus taker sells in USD, added up candle by candle.">i</span>`,
   vals:(row,last,fx,bar)=> { if (!bar) return "-"; const d = 2 * (bar.tbq || 0) - (bar.qv || 0);
     const run = S && S.data && S.data.cvd ? (S.data.cvd.find(x=>x.time===bar.time) || {}).value : null;
     return `CVD <b>${run==null?"-":amt(run)}</b>, candle delta <b class="${d>=0?"long":"short"}">${d>=0?"+":""}${amt(d)}</b>`; }},
  {id:6, base:15, name:"Net Longs", group:"market", flows:true, title:()=>`<span class="nm">Net Longs</span><span class="ptip" tabindex="0" data-tip="Estimated long contracts opened or closed.">i</span>`,
   vals:(row,last,fx)=> fx && fx.nl!=null ? `net longs <b>${qty(fx.nl)}</b>, candle <b class="${fx.nlD>=0?"long":"short"}">${sq(fx.nlD)}</b>` : (S && S.flowsPending ? `loading history, a few seconds` : `-`)},
  {id:7, base:15, name:"Net Shorts", group:"market", flows:true, title:()=>`<span class="nm">Net Shorts</span><span class="ptip" tabindex="0" data-tip="Estimated short contracts opened or closed.">i</span>`,
   vals:(row,last,fx)=> fx && fx.ns!=null ? `net shorts <b>${qty(fx.ns)}</b>, candle <b class="${fx.nsD>=0?"short":"long"}">${sq(fx.nsD)}</b>` : (S && S.flowsPending ? `loading history, a few seconds` : `-`)},
  {id:10, base:15, name:"Volume", group:"market",
   title:()=>`<span class="nm">Volume</span><span class="ptip" tabindex="0" data-tip="Traded value per candle in USD.">i</span>`,
   vals:(row,last,fx,bar)=> bar ? `<b>${amt(bar.qv || 0)}</b> traded` : ""},
  {id:11, base:15, name:"Funding", group:"market", funding:true,
   title:()=>`<span class="nm">Funding</span><span class="ptip" tabindex="0" data-tip="Each dot is a payment. Positive means longs pay shorts, negative means shorts pay longs.">i</span>`,
   vals:(row,last,fx,bar,fnd)=> fnd == null ? (S && S.fundingPending ? "loading" : "no funding data") :
     `${fnd >= 0 ? "longs pay shorts" : "shorts pay longs"} <b class="${fnd >= 0 ? "long" : "short"}">${fnd >= 0 ? "+" : ""}${fnd.toFixed(4)}%</b>`},
  {id:9, base:15, name:"Liquidations", group:"market", flows:true, title:()=>`<span class="nm">Liquidations</span><span class="ptip" tabindex="0" data-tip="Forced closes of longs and shorts per candle.">i</span>`,
   vals:(row,last,fx)=> fx && (fx.liqL || fx.liqS) ? `longs <b class="long">${amt(fx.liqL||0)}</b>, shorts <b class="short">${amt(fx.liqS||0)}</b>` : (S && S.flowsPending ? `loading` : `<span class="grey">–</span>`)},
  {id:12, base:15, name:"OI change", group:"market", flows:true,
   title:()=>`<span class="nm">OI change</span><span class="ptip" tabindex="0" data-tip="Contracts added or closed per candle.">i</span>`,
   vals:(row)=> row && row.oi != null ? `<b style="color:#00BCD4">${row.oi - row.oiO >= 0 ? "+" : ""}${qty(row.oi - row.oiO)}</b>` : "",},
  {id:8, base:15, name:"Open interest", group:"market", flows:true, title:()=>`<span class="nm">Open interest</span><span class="ptip" tabindex="0" data-tip="Open contracts on the pair. Up means new positions, down means closes.">i</span>`,
   vals:(row,last,fx,bar)=> fx && fx.oi!=null
     ? `OI <b>${qty(fx.oi)}</b>${bar && bar.close ? ` (${amt(fx.oi * bar.close)})` : ""}` +
       `${fx.oiO ? `, candle <b class="${fx.oi>=fx.oiO?"long":"short"}">${fx.oi>=fx.oiO?"+":""}${((fx.oi/fx.oiO-1)*100).toFixed(2)}%</b>` : ""}`
     : (S && S.flowsPending ? `loading history, a few seconds` : `-`)},
];
const DEFAULT_IND = [4, 3];              // first visit: new whale positions and whales against the crowd
const DEFAULT_ORDER = [4, 3, 2, 1, 9, 10, 11, 8, 12, 5, 6, 7];

/* ---------------- PumpGlass Pro: locked whale panels for guests ----------------
   The server sends no whale sizes or average entries to a guest (res.locked). Locked panels show made up bars
   under a blur with an unlock button; the price chart, whales vs crowd and market panels stay open. */
const LOCK_IDS = [1, 2, 4];
const ENT_FREE = false;     // whale avg entry lines are free for guests, the panels above stay Pro
const PG_L = (location.pathname.match(/^\/(ru|tr|vi|es|id|de|fr|ko|ja|pt|ar)(\/|$)/) || [])[1] || "en";
const LOCK_T = {   // [whale opens, whale net position, whale moves, button]
  en:["See where whales open new positions, live","See if whales are net long or net short right now","See every whale trade: what they add and what they close","UNLOCK PRO"],
  ru:["Где киты открывают новые позиции, в реальном времени","Киты сейчас в нетто-лонге или в нетто-шорте","Каждая сделка китов: что добавляют и что закрывают","ОТКРЫТЬ PRO"],
  tr:["Balinaların yeni pozisyon açtığı yerler, canlı","Balinalar şu anda net long mu, net short mu","Balinaların her işlemi: ne ekliyor, ne kapatıyorlar","PRO'YU AÇ"],
  vi:["Nơi cá voi mở vị thế mới, theo thời gian thực","Cá voi đang net long hay net short","Mọi giao dịch của cá voi: thêm gì và đóng gì","MỞ KHÓA PRO"],
  es:["Dónde las ballenas abren nuevas posiciones, en vivo","Si las ballenas están netas en long o en short ahora","Cada operación de ballenas: qué añaden y qué cierran","DESBLOQUEAR PRO"],
  id:["Di mana whale membuka posisi baru, real time","Apakah whale sedang net long atau net short","Setiap transaksi whale: apa yang ditambah dan ditutup","BUKA PRO"],
  de:["Wo Wale neue Positionen eröffnen, live","Ob Wale gerade netto Long oder netto Short sind","Jeder Wal-Trade: was sie aufstocken und was sie schließen","PRO FREISCHALTEN"],
  fr:["Où les baleines ouvrent de nouvelles positions, en direct","Si les baleines sont nettes long ou nettes short","Chaque trade des baleines : ce qu'elles ajoutent et ferment","DÉBLOQUER PRO"],
  ko:["고래가 새 포지션을 여는 곳을 실시간으로","지금 고래가 순매수(롱)인지 순매도(숏)인지","고래의 모든 거래: 무엇을 늘리고 무엇을 닫는지","PRO 잠금 해제"],
  ja:["クジラが新規ポジションを建てる場所をリアルタイムで","クジラが今ネットロングかネットショートか","クジラの全取引：何を積み増し、何を決済したか","PROを解除"],
  pt:["Onde as baleias abrem novas posições, ao vivo","Se as baleias estão net long ou net short agora","Cada trade das baleias: o que adicionam e o que fecham","DESBLOQUEAR PRO"],
  ar:["أين تفتح الحيتان مراكز جديدة، لحظيًا","هل الحيتان الآن في صافي شراء أم صافي بيع","كل صفقات الحيتان: ما تضيفه وما تغلقه","افتح Pro"]}[PG_L];
const LOCK_TX = {4:0, 2:1, 1:2};
const LOCK_VAL = `<span class="pl">PRO</span>`;
const proUrl = () => (PG_L === "en" ? "" : "/" + PG_L) + "/pricing";
const LOCK_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="1.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`;
(function(){ if (document.getElementById("smc-lock-css")) return;
  const c = document.createElement("style"); c.id = "smc-lock-css";
  c.textContent = ".smc-locks{position:absolute;inset:0;pointer-events:none;z-index:3}" +
    ".smc-labs,.smc-pctls{z-index:4}" +
    ".smc-lock{position:absolute;pointer-events:auto;backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);background:rgba(7,8,7,.6);display:flex;align-items:center;justify-content:center;overflow:hidden}" +
    ".smc-lock .in{display:flex;align-items:center;justify-content:center;gap:14px;flex-wrap:wrap;padding:4px 10px;text-align:center}" +
    ".smc-lock svg{width:16px;height:16px;fill:none;stroke:#96E75B;stroke-width:1.8}" +
    ".smc-lock .tx{font:500 13px system-ui,-apple-system,sans-serif;color:#C9CEC6}" +
    ".smc-lock .ub{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 14px;border-radius:8px;background:#E2E5E0;color:#070807!important;font:600 12px 'JetBrains Mono',ui-monospace,monospace;letter-spacing:.6px;text-decoration:none!important;white-space:nowrap}" +
    ".smc-lock .ub:hover{background:#fff}" +
    ".smc-lock .ub svg{width:12px;height:12px;stroke:#070807;stroke-width:2.2}" +
    ".pl{display:inline-block;color:#96E75B;border:1px solid #3A5528;border-radius:4px;padding:0 5px;font-size:10px;line-height:15px;letter-spacing:.8px;font-weight:600;vertical-align:1px}" +
    ".ent-lock{color:#8A928A;text-decoration:none!important;font:inherit}.ent-lock:hover{color:#E2E5E0}" +
    ".smc-indmenu label .pl{margin-left:6px}" +
    ".smc-lab.lk,.smc-lab.lk .row,.smc-lab.lk .vals{background:transparent!important;box-shadow:none!important}" +
    
    "@media (max-width:760px){.smc-lock .tx{display:none}}";
  document.head.appendChild(c); })();

function fakeLocked(d){                       // grey placeholder bars: no colours, no spikes, nothing to read
  const G = "#2A2F29", n = d.cs.length || 1;
  d.flow = []; d.openL = []; d.openS = []; d.net = []; d.flowMarks = [];   // keep avg entry lines for guests
  if (!ENT_FREE){ d.le = []; d.se = []; }
  d.cs.forEach((c, i) => {
    const w = 0.55 + 0.25 * Math.sin(i / 9) + 0.12 * Math.sin(i / 3.7);
    d.flow.push({time:c.time, value:w, color:G});
    d.openL.push({time:c.time, value:w, color:G});
    d.openS.push({time:c.time, value:-w * 0.6, color:G});
    d.net.push({time:c.time, value:Math.sin(i / n * 6) * 0.5, color:G});
  });
}

function positionLocks(st, tops, ps, scaleW){
  const box = st.root.querySelector(".smc-locks"); if (!box) return;
  if (!st.locked || !st.panes){ box.innerHTML = ""; return; }
  let first = true;
  st.panes.forEach((pd, i) => {
    if (!LOCK_IDS.includes(pd.id) || tops[i] == null || !ps[i]) return;
    const lab = st.labs.querySelector(`.smc-lab[data-p="${pd.id}"]`); if (lab) lab.classList.add("lk");
    let el = box.querySelector(`.smc-lock[data-p="${pd.id}"]`);
    const full = true; first = false;
    if (!el || el.dataset.full !== String(full)){
      if (el) el.remove();
      el = document.createElement("div"); el.className = "smc-lock" + (full ? "" : " cp"); el.dataset.p = pd.id; el.dataset.full = String(full);
      el.innerHTML = `<div class="in">${LOCK_SVG}<span class="tx">${LOCK_T[LOCK_TX[pd.id]]}</span><a class="ub" href="${proUrl()}">${LOCK_SVG}${LOCK_T[3]}</a></div>`;
      box.appendChild(el);
    }
    const h = ps[i].getHeight();
    el.style.left = st.el.offsetLeft + "px"; el.style.top = tops[i] + "px";
    el.style.width = Math.max(0, st.el.clientWidth - scaleW) + "px"; el.style.height = h + "px";
  });
}

function applyLockMenu(st){
  const m = st.root.querySelector(".smc-indmenu"); if (!m) return;
  m.querySelectorAll(".pl").forEach(x => x.remove());
  if (!st.locked) return;
  const tag = inp => { const l = inp && inp.closest("label"); if (l && !l.querySelector(".pl")) l.insertAdjacentHTML("beforeend", " " + LOCK_VAL); };
  LOCK_IDS.forEach(id => tag(m.querySelector(`input[data-i="${id}"]`)));
  const e = ENT_FREE ? null : m.querySelector('input[data-e="entries"]'); tag(e);
  if (e){ e.checked = false;
    if (!e._pl){ e._pl = 1; e.addEventListener("click", ev => { if (S && S.locked){ ev.preventDefault(); ev.stopImmediatePropagation(); location.href = proUrl(); } }, true); } }
}

const ICON = {
  cursor:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 3v18M3 12h18"/></svg>`,
  ruler:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 17L17 3l4 4L7 21z"/><path d="M7 13l2 2M10 10l2 2M13 7l2 2"/></svg>`,
  trend:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 19L20 5"/><circle cx="4" cy="19" r="1.8" fill="currentColor"/><circle cx="20" cy="5" r="1.8" fill="currentColor"/></svg>`,
  ray:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M6 12h15"/><circle cx="5" cy="12" r="2" fill="currentColor"/></svg>`,
  hline:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 12h18"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/></svg>`,
  rect:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="6" width="16" height="12"/></svg>`,
  fib:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 5h18M3 10h18M3 14h18M3 19h18"/><path d="M5 19L19 5" stroke-dasharray="2 2"/></svg>`,
  text:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M5 6h14M12 6v13M9 19h6"/></svg>`,
  long:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="4" width="16" height="8" fill="rgba(150,231,91,.25)"/><rect x="4" y="12" width="16" height="6" fill="rgba(242,109,109,.25)"/><path d="M4 12h16"/></svg>`,
  short:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="6" width="16" height="6" fill="rgba(242,109,109,.25)"/><rect x="4" y="12" width="16" height="8" fill="rgba(150,231,91,.25)"/><path d="M4 12h16"/></svg>`,
  clear:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>`,
  channel:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 15L15 4M9 20L21 9"/><path d="M6 17.5L18 6.5" stroke-dasharray="2 2"/></svg>`,
  arrow:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M5 19L19 5M11 5h8v8"/></svg>`,
  brush:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 17c3-1 4-6 7-6s3 5 6 5 4-4 5-6"/></svg>`,
  range:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="5" width="16" height="14" rx="1"/><path d="M12 8v8M9 11l3-3 3 3M8 12h8" stroke-width="1.3"/></svg>`,
  lock:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="5" y="11" width="14" height="9" rx="1.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`,
  eye:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/></svg>`,
  undo:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>`,
  magnet:`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M6 4v8a6 6 0 0 0 12 0V4"/><path d="M6 8h4M14 8h4"/><path d="M10 4v8a2 2 0 0 0 4 0V4"/></svg>`,
};
const GROUPS = [["cursor", ["cursor"]], ["lines", ["trend","ray","hline","arrow","channel"]], ["shapes", ["rect","brush","text"]],
  ["measure", ["ruler","range","fib"]], ["pos", ["long","short"]]];
const grpLast = (g, list) => { try { const v = localStorage.getItem("pg_grp_" + g); if (list.includes(v)) return v; } catch(e){} return list[0]; };
const TOOLS = [["cursor","Cursor"],["ruler","Ruler (or Shift + click)"],["trend","Trend line"],["ray","Horizontal ray"],["hline","Horizontal line"],
  ["rect","Rectangle"],["channel","Parallel channel"],["arrow","Arrow"],["brush","Brush"],["range","Price and date range"],
  ["fib","Fib retracement"],["text","Text"],["long","Long position"],["short","Short position"]];
const TIP = Object.fromEntries(TOOLS);

/* ---------------- one chart instance at a time ---------------- */
let S = null;
const PREF_KEY = "pg_charts_prefs_v1";
const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch(e){ return {}; } };
function savePrefs(st){ if (!st.opts.charts) return; try { localStorage.setItem(PREF_KEY, JSON.stringify({tf:st.tf, style:st.style, ind:[...st.ind], entries:st.entries, listings:st.showListings, sym:st.sym, order:st.order})); } catch(e){} }

function markup(sym, st){
  const o = st.opts;
  const ind = o.charts ? `
        <span class="smc-ind">
          <button class="smc-btn" data-a="ind"><span class="ind-full">PUMPGLASS </span>INDICATORS</button>
          <div class="smc-indmenu">
            <div class="grp">Whales</div>
            <label><input type="checkbox" data-e="entries" ${st.entries?"checked":""}> Whale avg entry lines</label>
            <label><input type="checkbox" data-e="listings" ${st.showListings?"checked":""}> Listings on exchanges</label>
            ${PANELS.filter(p=>p.group==="whales").map(p=>`<label><input type="checkbox" data-i="${p.id}" ${st.ind.has(p.id)?"checked":""}> ${p.name}</label>`).join("")}
            <div class="grp">Market</div>
            ${PANELS.filter(p=>p.group==="market").map(p=>`<label><input type="checkbox" data-i="${p.id}" ${st.ind.has(p.id)?"checked":""}> ${p.name}${p.flows?' <span class="grey">est.</span>':""}</label>`).join("")}
          </div>
        </span>` : `
`;
  const notesMarket = o.charts ? `
      <div><b>CVD futures</b>: running total of taker buys minus taker sells. Rising CVD with flat price means buyers are absorbed.</div>
      <div><b>Net Longs / Net Shorts</b> (estimated): 5 minute open interest changes split by the taker side. OI up with buyers counts as longs opened, OI up with sellers as shorts opened, OI down with buyers as shorts closed, OI down with sellers as longs closed.</div>
      <div><b>Open interest</b>: open futures contracts. Rising OI means new positions, falling OI means positions closing.</div>` : "";
  return `
  <div class="smc">
    ${o.charts ? `
    <div class="smc-ctl smc-bar">
      <span class="smc-slot" data-slot></span>
      <span class="smc-left">
        <span class="smc-seg" data-g="tf">${Object.keys(TF).map(k=>`<span data-v="${k}" class="${k===st.tf?"on":""}">${k.toUpperCase()}</span>`).join("")}</span>
        ${ind}
      </span>
      <span class="smc-right">
        <span class="smc-when"></span><span class="smc-live" title="Live price"></span>
        <button class="smc-btn" data-a="style" title="Candle style">${st.style.toUpperCase()}</button>
        <button class="smc-btn smc-mob" data-a="draw">DRAW</button>
        <a class="smc-btn ico-btn smc-tg" href="https://t.me/pumpglasswhalesbot?start=src_chartbar" target="_blank" rel="noopener" title="Get whale alerts in Telegram" aria-label="Get whale alerts in Telegram"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 10l-4 4l6 6l4-16l-18 7l4 2l2 6l3-4"/></svg></a>
        <button class="smc-btn ico-btn" data-a="png" title="Save the chart as PNG" aria-label="Save the chart as PNG"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 7h1a2 2 0 0 0 2-2a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1a2 2 0 0 0 2 2h1a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2"/><path d="M9 13a3 3 0 1 0 6 0a3 3 0 0 0-6 0"/></svg></button>
        <span class="smc-share">
          <button class="smc-btn ico-btn" data-a="share" title="Share this chart" aria-label="Share this chart"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15a3 3 0 1 0 0-6a3 3 0 0 0 0 6M18 9a3 3 0 1 0 0-6a3 3 0 0 0 0 6M18 21a3 3 0 1 0 0-6a3 3 0 0 0 0 6M8.7 10.7l6.6-3.4M8.7 13.3l6.6 3.4"/></svg></button>
          <span class="smc-sharemenu">
            <button type="button" data-sh="copy">Copy link</button>
            <button type="button" data-sh="x">Share on X</button>
            <button type="button" data-sh="tg">Share in Telegram</button>
          </span>
        </span>
        <button class="smc-btn smc-ico" data-a="fs" title="Fullscreen"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>
      </span>
    </div>` : `    <div class="smc-ctl">
      <span class="smc-left">
        <span class="smc-seg" data-g="tf">${Object.keys(TF).filter(k=>o.charts || k!=="5m").map(k=>`<span data-v="${k}" class="${k===st.tf?"on":""}">${k.toUpperCase()}</span>`).join("")}</span>
        ${o.charts ? ind : ""}
      </span>
      <span class="smc-right">${o.charts ? "" : ind}
        <span class="smc-seg smc-desk" data-g="style">${["mono","hollow","solid"].map(v=>`<span data-v="${v}" class="${v===st.style?"on":""}">${v.toUpperCase()}</span>`).join("")}</span>
        <button class="smc-btn smc-mob" data-a="style">${st.style.toUpperCase()}</button>
        <button class="smc-btn smc-mob" data-a="draw">DRAW</button>
        ${o.charts ? `<button class="smc-btn ico-btn" data-a="png" title="Save the chart as PNG" aria-label="Save the chart as PNG"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 7h1a2 2 0 0 0 2-2a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1a2 2 0 0 0 2 2h1a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2"/><path d="M9 13a3 3 0 1 0 6 0a3 3 0 0 0-6 0"/></svg></button>` : ""}
        <button class="smc-btn" data-a="fs" title="Fullscreen"><span class="smc-desk">FULLSCREEN</span><svg class="smc-mob" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>
      </span>
    </div>
    <div class="smc-whenrow"><span class="smc-when"></span><span class="smc-live" title="Live price"></span></div>
`}
    <div class="smc-box">
      <div class="smc-fstop"><span>${esc(sym)}</span><button class="smc-btn" data-a="fsclose">CLOSE</button></div>
      <div class="smc-tools">
        ${GROUPS.map(([g, list])=>{
            if (list.length === 1) return `<button data-t="${list[0]}" class="${list[0]==="cursor"?"on":""}" data-tip="${TIP[list[0]]}">${ICON[list[0]]}</button>`;
            const k = grpLast(g, list);
            return `<button data-t="${k}" data-g="${g}" class="gbtn" style="position:relative" data-tip="${TIP[k]}">${ICON[k]}<i class="gtri"></i></button>`;
          }).join("")}
        <i class="sep"></i>
        <button data-m="magnet" data-tip="Magnet: snap to candle high, low, open, close">${ICON.magnet}</button>
        <button data-m="lock" data-tip="Lock all drawings">${ICON.lock}</button>
        <button data-m="eye" data-tip="Hide all drawings">${ICON.eye}</button>
        <button data-m="undo" data-tip="Undo (Ctrl + Z)">${ICON.undo}</button>
        <button data-t="clear" data-tip="Remove all drawings">${ICON.clear}</button>
      </div>
      <div class="smc-chart"><div class="pg-load"><img src="/static/brand/logo-180.png" alt="" aria-hidden="true"><span>loading chart</span></div></div>
      <div class="smc-busy" hidden><div class="pg-load"><img src="/static/brand/logo-180.png" alt="" aria-hidden="true"><span>loading</span></div></div>
      <canvas class="smc-draw"></canvas>
      <div class="smc-labs"></div>
      <div class="smc-locks"></div>
      <div class="smc-pctls"></div>
      <button class="smc-del" type="button" title="Remove this drawing (Delete)">&#x2715;</button>
      <div class="smc-sty"></div>
      <div class="smc-fly"></div>
      <div class="smc-hint"></div>
    </div>
    <details class="smc-howto"><summary>How to read this chart</summary>
    <div class="smc-notes">
      <div><b>Candles + dashed lines</b>: price and the average entry of long whales (green) and short whales (red). Drag the price axis to see a line that is far away.</div>
      <div><b>Whale moves</b>: only real trades. Green up, whales moved toward long (added longs or closed shorts). Red down, toward short. Grey dot: whale list update.</div>
      <div><b>Whale opens</b>: added size only, without closures.</div>
      <div><b>Whale net position</b>: all whale longs minus all whale shorts. Above zero whales are net long. Each step is colored by its direction.</div>
      <div><b>Whales vs crowd</b>: share of positions that are long. When the lines split, whales and the crowd bet on different sides.</div>${notesMarket}
    </div>
    </details>
    <div class="smc-tv">Charts by <a href="https://www.tradingview.com/" target="_blank" rel="noopener">TradingView</a></div>
  </div>`;
}

/* candles straight from Binance in the visitor's browser: visitors never spend the server's Binance limit.
   Our server gives only whales, crowd and listings. Any failure falls back to the old server path. */
const BN_KLINES = "https://fapi.binance.com/fapi/v1/klines";
async function bnKlines(sym, tf, endTime){
  const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 8000);
  try {
    const u = `${BN_KLINES}?symbol=${encodeURIComponent(sym)}&interval=${tf}&limit=${tf === "1w" ? 1000 : 1500}` + (endTime ? `&endTime=${endTime}` : "");
    const r = await fetch(u, {signal: ctl.signal});
    if (!r.ok) return null;
    const kl = await r.json();
    if (!Array.isArray(kl) || !kl.length) return null;
    return kl.map(k => [Math.floor(k[0] / 1000), +k[1], +k[2], +k[3], +k[4], +k[7], +k[10]]);
  } catch(e){ return null; }
  finally { clearTimeout(tm); }
}
async function fetchData(sym, tf){
  const bc = await bnKlines(sym, tf);
  if (bc){
    try {
      const rs = await fetch(`${API}/chart?symbol=${encodeURIComponent(sym)}&since=${bc[0][0] - 86400}`, {headers:{Accept:"application/json"}});
      if (rs.ok){ const js = await rs.json(); js.candles = bc; js.tf = tf; return js; }
    } catch(e){}
  }
  const r = await fetch(`${API}/chart?symbol=${encodeURIComponent(sym)}&tf=${tf}`, {headers:{Accept:"application/json"}});
  let j = null; try { j = await r.json(); } catch(e){}
  if (!r.ok) throw new Error((j && j.error) || `Request failed (${r.status})`);
  return j;
}

/* matrix style decode, same as the rest of the site */
const MX = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789";
function scrambleEl(el, dur){
  if (document.body.classList.contains("card-mode") || /[?&]shot=1/.test(location.search)) return;   // pictures must show final digits
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if (el._scr){ cancelAnimationFrame(el._scr); el.textContent = el._final || el.textContent; el.classList.remove("mx"); }
  const final = el.textContent; if (!/\d/.test(final)) return;
  el._final = final;
  const n = final.length, t0 = performance.now(), total = Math.max(dur || 0, 550);
  const settle = Array.from({length:n}, (_, i) => total * (0.2 + 0.8 * i / Math.max(1, n - 1)) * (0.85 + Math.random() * 0.3));
  const end = Math.max(...settle);
  const w = el.getBoundingClientRect().width;
  const inl = getComputedStyle(el).display === "inline", cell = /^T[DH]$/.test(el.tagName);
  if (w){ if (cell) el.style.width = w + "px"; else { if (inl) el.style.display = "inline-block"; el.style.minWidth = w + "px"; } }
  el.classList.add("mx");
  let last = 0;
  (function f(t){
    const e = t - t0;
    if (t - last >= 40){
      last = t;
      let out = "";
      for (let i = 0; i < n; i++){
        const ch = final[i];
        out += (e >= settle[i] || /[\s.,:%$+\-\/]/.test(ch)) ? ch : MX[Math.floor(Math.random() * MX.length)];
      }
      el.textContent = out;
    }
    if (e < end) el._scr = requestAnimationFrame(f);
    else { el.textContent = final; el._scr = 0; el.classList.remove("mx"); el.style.minWidth = ""; el.style.width = ""; if (inl) el.style.display = ""; }
  })(t0);
}

function open(sym, container, opts = {}){
  close();
  const p = opts.charts ? loadPrefs() : {};
  if (opts.card){ p.tf = opts.tf || "1h"; p.ind = [4]; p.style = "mono"; p.entries = true; p.order = [4]; }
  const showListings = p.listings !== undefined ? !!p.listings : true;
  const st = {sym, opts, tf: (p.tf && TF[p.tf]) ? p.tf : "15m", style: p.style || "solid", ind: new Set(Array.isArray(p.ind) ? p.ind : DEFAULT_IND),
       entries: p.entries !== undefined ? !!p.entries : true, only:null,
       order: Array.isArray(p.order) ? p.order.filter(id=>PANELS.some(x=>x.id===id && id!==0)).concat(DEFAULT_ORDER.filter(id=>!(p.order||[]).includes(id))) : DEFAULT_ORDER.slice(),
       showListings, sel:null, chart:null, series:{}, data:null, fx:null, res:null, flows:null, liqs:null, funding:null,
       flowsPending:false, fundingPending:false, loadingOlder:false, noMoreOlder:false, olderPages:0,
       panes:[], req:0, tool:"cursor", pending:null, cursor:null, ruler:null, items:[], hlines:[], shiftRuler:false, hover:false, down:null, drag:null, lastKey:"", raf:0,
       ws:null, wsOk:false, pollTimer:null, metricsTimer:null, flowsTimer:null, agoTimer:null, hoverTime:null, marks:{}, lastScan:null};
  S = st;
  container.innerHTML = markup(sym, st);
  const root = st.root = container.querySelector(".smc");
  Object.assign(st, {box: root.querySelector(".smc-box"), el: root.querySelector(".smc-chart"), labs: root.querySelector(".smc-labs"), ctls: root.querySelector(".smc-pctls"),
       cv: root.querySelector(".smc-draw"), hint: root.querySelector(".smc-hint"), when: root.querySelector(".smc-when"), live: root.querySelector(".smc-live")});
  st.ctx = st.cv.getContext("2d");
  loadDrawings(st);
  try { st.hidden = localStorage.getItem("pg_hide") === "1"; st.locked = localStorage.getItem("pg_lock") === "1"; } catch(e){}
  st.hist = []; st.lastSaved = serDraw(st);
  bindUi();
  savePrefs(st);
  loadLib().then(()=>load(false)).catch(e=>{ if (S) S.el.innerHTML = `<div class="smc-loading">${esc(e.message)}</div>`; });
}

function close(){
  if (!S) return;
  stopLive(S);
  if (S.chart){ try { S.chart.remove(); } catch(e){} }
  if (S.box.classList.contains("fs")) fsClose();
  cancelAnimationFrame(S.raf);
  S = null;
}

const needFlows = st => st.opts.charts && [...st.ind].some(i => (PANELS.find(p=>p.id===i) || {}).flows);
const needFunding = st => [...st.ind].some(i => (PANELS.find(p=>p.id===i) || {}).funding);

function fundingSeries(st){
  const rows = st.funding || [], cs = (st.data && st.data.cs) || [];
  if (!rows.length || !cs.length) return [];
  const step = TF[st.tf].step;
  const paid = new Map();                       // candle -> rate paid at that moment
  let last = null;
  for (const [ft, v] of rows){
    if (ft < cs[0].time){ last = v; continue; }
    if (ft > cs[cs.length-1].time) break;
    paid.set(ft - ft % step, v);
  }
  const out = [];
  for (const bar of cs){
    if (paid.has(bar.time)) last = paid.get(bar.time);
    if (last == null) continue;
    out.push({time:bar.time, value:last, paid: paid.has(bar.time)});
  }
  return out;
}

async function loadOlder(st){
  // scrolling back: ask the server for the candles before the ones we have
  if (!st.res || st.loadingOlder || st.noMoreOlder || (st.olderPages || 0) >= 8) return;
  st.loadingOlder = true;
  try {
    const first = st.res.candles[0][0];
    let got = await bnKlines(st.sym, st.tf, first * 1000 - 1);
    if (!got){
      const r = await fetch(`${API}/chart?symbol=${encodeURIComponent(st.sym)}&tf=${st.tf}&before=${first}`, {headers:{Accept:"application/json"}});
      if (!r.ok || st !== S) return;
      const j = await r.json(); got = j.candles || [];
    }
    if (st !== S) return;
    const older = got.filter(x => x[0] < first);
    if (!older.length){ st.noMoreOlder = true; return; }
    st.olderPages = (st.olderPages || 0) + 1;
    st.res.candles = older.concat(st.res.candles);
    st.data = build(st.res, TF[st.tf].step);
    st.fx = buildFlows(st);
    if (st.series.candle) st.series.candle.setData(st.data.cs);
    mount(true, false);
  } catch(e){ /* keep what we have */ }
  finally { st.loadingOlder = false; }
}

async function loadFunding(st){
  if (st.funding || st.fundingPending) return;
  st.fundingPending = true;
  try {
    const r = await fetch(`${API}/funding?symbol=${encodeURIComponent(st.sym)}`, {headers:{Accept:"application/json"}});
    if (!r.ok || st !== S) return;
    const j = await r.json();
    st.funding = j.rows || [];
    if (st.series.fund) st.series.fund.setData(fundingSeries(st));
    showValues(st.hoverTime);
  } catch(e){ st.funding = []; }
  finally { st.fundingPending = false; }
}
async function loadFlows(st, since){
  try {
    const r = await fetch(`${API}/flows?symbol=${encodeURIComponent(st.sym)}${since?`&since=${since}`:""}`, {headers:{Accept:"application/json"}});
    if (!r.ok || st !== S) return false;
    const j = await r.json();
    if (since && st.flows){
      const seen = new Map(st.flows.map((x,i)=>[x[0], i]));
      j.rows.forEach(x=>{ const i = seen.get(x[0]); if (i==null) st.flows.push(x); else st.flows[i] = x; });
      st.flows.sort((a,b)=>a[0]-b[0]);
    } else st.flows = j.rows;
    if (since && st.liqs){
      const seen = new Map(st.liqs.map((x,i)=>[x[0], i]));
      (j.liqs || []).forEach(x=>{ const i = seen.get(x[0]); if (i==null) st.liqs.push(x); else st.liqs[i] = x; });
      st.liqs.sort((a,b)=>a[0]-b[0]);
    } else st.liqs = j.liqs || [];
    st.flowsPending = !!j.pending || !j.filled;
    return true;
  } catch(e){ return false; }
}

async function load(keepRange){
  const st = S, my = ++st.req;
  const busy = st.root.querySelector(".smc-busy");
  if (busy && st.chart) busy.hidden = false;
  try {
    const [res] = await Promise.all([fetchData(st.sym, st.tf), needFlows(st) && !st.flows ? loadFlows(st) : null,
                                     needFunding(st) ? loadFunding(st) : null]);
    if (st !== S || my !== st.req) return;
    st.res = res;
    st.locked = !!res.locked;
    if (st.locked && !ENT_FREE) st.entries = false;
    mount(keepRange, true);
    try {                                            // price next to the ticker at once, the live stream refines it
      const hd = document.querySelector(st.opts.headSel || "#f-body .fhead .px"), pv = hd && hd.querySelector(".pxv");
      const lc = res.candles && res.candles.length ? res.candles[res.candles.length - 1][4] : null;
      if (pv && lc && !/[0-9]/.test(pv.textContent)) pv.textContent = px(lc);
    } catch(e){}
    if (busy) busy.hidden = true;
    if (st.opts.card){ document.body.dataset.shot = "ready"; return; }   // signal card: no live stream, just the picture
    startLive(st);
  } catch(e){
    if (busy) busy.hidden = true;
    if (st === S) st.el.innerHTML = `<div class="smc-loading">${esc(e.message)}</div>`;
    if (st.opts.card) document.body.dataset.shot = "error";
  }
}

function cardEntry(data){                        // signal card: the whale entry passed in the page address
  const q = new URLSearchParams(location.search), ets = +q.get("ets"), side = q.get("eside"), usd = +q.get("eusd"), rat = +q.get("erat");
  if (!(ets > 0) || (side !== "long" && side !== "short") || !data.cs.length) return null;
  let bar = data.cs[0].time;
  for (const c of data.cs){ if (c.time <= ets) bar = c.time; else break; }
  return {bar, long: side === "long", usd, rat, color: side === "long" ? "#96E75B" : "#F26D6D"};
}

function mount(keepRange, animate){
  const st = S, L = window.LightweightCharts;
  const {createChart, CandlestickSeries, LineSeries, HistogramSeries, BaselineSeries, LineStyle, LineType, CrosshairMode, createTextWatermark, createSeriesMarkers} = L;
  const mobile = mobileQ();
  const saved = st.chart ? st.chart.timeScale().getVisibleLogicalRange() : null;
  if (st.chart){ st.chart.remove(); st.chart = null; }
  st.el.innerHTML = "";
  const tf = TF[st.tf], data = st.data = build(st.res, tf.step);
  if (st.locked) fakeLocked(data);
  { const lk = st.root.querySelector(".smc-locks"); if (lk) lk.innerHTML = ""; }
  const cut = st.opts.card && new URLSearchParams(location.search).get("cut") === "1" ? cardEntry(data) : null;
  if (cut) for (const k in data)                                   // demo card: nothing after the entry candle exists yet
    if (Array.isArray(data[k])) data[k] = data[k].filter(x => !x || typeof x !== "object" || x.time === undefined || x.time <= cut.bar);
  st.fx = st.opts.charts ? buildFlows(st) : null;
  if (!data.cs.length){ st.el.innerHTML = `<div class="smc-loading">no candles for this token</div>`; return; }
  const chart = st.chart = createChart(st.el, {
    autoSize:true, localization:{locale:"en-US"},
    layout:{background:{color:"#070807"}, textColor:"#656B63", fontFamily:"JetBrains Mono, monospace", fontSize: mobile ? 9 : 11, attributionLogo:false,
            panes:{separatorColor:"#171A16", separatorHoverColor:"rgba(58,64,58,0.18)", enableResize:true}},
    grid:{vertLines:{color:"#101310"}, horzLines:{color:"#101310"}},
    rightPriceScale:{borderColor:"#191C18", minimumWidth: st.locked ? 76 : 0, scaleMargins:{top:0.12, bottom:0.08}},   // let the scale follow its longest label, no fixed floor
    timeScale:{borderColor:"#191C18", timeVisible:true, secondsVisible:false, rightOffset:1, barSpacing:mobile?5:9},   // was 4: the gap after the last candle read as empty space
    crosshair:{mode:CrosshairMode.Normal, vertLine:{color:"#656B63", labelBackgroundColor:"#2A2E29"}, horzLine:{color:"#656B63", labelBackgroundColor:"#2A2E29"}},
  });
  const PF = {type:"custom", minMove:0.00000001, formatter: p => px(p)};
  const USD = {type:"custom", formatter: v => (v<0?"-":"") + amt(v)};
  const PCT = {type:"custom", formatter: v => Math.round(v)+"%"};
  const QTY = {type:"custom", formatter: v => qty(v)};
  const NLC = {upColor:"#96E75B", downColor:"#F26D6D", borderVisible:false, wickUpColor:"#96E75B", wickDownColor:"#F26D6D", priceFormat:QTY, priceLineVisible:false};
  const sr = st.series = {}; st.marks = {};
  const fx = st.fx;
  const make = {
    0:(p)=>{ sr.candle = chart.addSeries(CandlestickSeries, Object.assign({priceFormat:PF, priceLineColor:"#656B63"}, CSTYLE[st.style]), p);
             const eo = {lineWidth:1, lineStyle:LineStyle.Dashed, lineType:LineType.WithSteps, priceFormat:PF, priceLineVisible:false, crosshairMarkerVisible:false, visible:st.entries, autoscaleInfoProvider:()=>null};
             sr.le = chart.addSeries(LineSeries, Object.assign({color:"#96E75B", title:"L"}, eo), p);
             sr.se = chart.addSeries(LineSeries, Object.assign({color:"#F26D6D", title:"S"}, eo), p);
             sr.candle.setData(data.cs); sr.le.setData(data.le); sr.se.setData(data.se);
             let cm = data.candleMarks;
             const ce = st.opts.card ? cardEntry(data) : null;      // signal card: arrow at the whale entry candle
             if (ce) cm = cm.concat([{time:ce.bar, position: ce.long ? "belowBar" : "aboveBar", shape: ce.long ? "arrowUp" : "arrowDown",
                                      size:1.6, color:ce.color, text:"WHALES " + (ce.long ? "LONG" : "SHORT") + (ce.usd > 0 ? " " + amt(ce.usd) : "") + (ce.rat > 0 ? " · " + ce.rat + "x" : "")}]).sort((a,b)=>a.time-b.time);
             st.marks.candle = createSeriesMarkers(sr.candle, cm); },
    1:(p)=>{ sr.flow = chart.addSeries(HistogramSeries, {priceFormat:USD, priceLineVisible:false, lastValueVisible:false}, p);
             sr.flow.setData(data.flow); sr.flow.createPriceLine({price:0, color:"#2A2E29", lineWidth:1, axisLabelVisible:false});
             st.marks.flow = createSeriesMarkers(sr.flow, data.flowMarks); },
    4:(p)=>{ sr.openL = chart.addSeries(HistogramSeries, {priceFormat:USD, priceLineVisible:false, lastValueVisible:false}, p);
             sr.openS = chart.addSeries(HistogramSeries, {priceFormat:USD, priceLineVisible:false, lastValueVisible:false}, p);
             sr.openL.setData(data.openL); sr.openS.setData(data.openS);
             sr.openL.createPriceLine({price:0, color:"#2A2E29", lineWidth:1, axisLabelVisible:false});
             const ce = st.opts.card ? cardEntry(data) : null;      // signal card: point at the entry bar
             if (ce) createSeriesMarkers(ce.long ? sr.openL : sr.openS, [{time:ce.bar, position: ce.long ? "aboveBar" : "belowBar",
                                          shape: ce.long ? "arrowDown" : "arrowUp", size:1.2, color:ce.color}]); },
    2:(p)=>{ sr.net = chart.addSeries(LineSeries, {lineWidth:2, lineType:LineType.WithSteps, priceFormat:USD, priceLineVisible:false, color:"#E2E5E0"}, p);
             sr.net.setData(data.net); sr.net.createPriceLine({price:0, color:"#2A2E29", lineWidth:1, lineStyle:LineStyle.Dashed, axisLabelVisible:false}); },
    3:(p)=>{ sr.wl = chart.addSeries(LineSeries, {color:"#E2E5E0", lineWidth:2, priceFormat:PCT, priceLineVisible:false}, p);
             sr.cr = chart.addSeries(LineSeries, {color:"#A2A79F", lineWidth:2, lineStyle:LineStyle.Dashed, priceFormat:PCT, priceLineVisible:false}, p);
             sr.wl.setData(data.wl); sr.cr.setData(data.cr);
             sr.wl.createPriceLine({price:50, color:"#2A2E29", lineWidth:1, lineStyle:LineStyle.Dotted, axisLabelVisible:false}); },
    5:(p)=>{ sr.cvd = chart.addSeries(LineSeries, {color:"#7AA2F7", lineWidth:2, priceFormat:USD, priceLineVisible:false}, p); sr.cvd.setData(data.cvd); },
    6:(p)=>{ sr.nl = chart.addSeries(CandlestickSeries, NLC, p); sr.nl.setData(fx.nl); },
    7:(p)=>{ sr.ns = chart.addSeries(CandlestickSeries, NLC, p); sr.ns.setData(fx.ns); },   // up green, down red, same as everywhere
    8:(p)=>{ sr.oi = chart.addSeries(CandlestickSeries, {upColor:"#00BCD4", downColor:"#0A5A66", borderVisible:false,
                wickUpColor:"#00BCD4", wickDownColor:"#108A9BD", priceFormat:QTY, priceLineVisible:false}, p);
             sr.oi.setData(fx.oi); },
    12:(p)=>{ sr.oiD = chart.addSeries(HistogramSeries, {priceFormat:QTY, priceLineVisible:false, lastValueVisible:false}, p);
              sr.oiD.setData(fx.oiD); },
    9:(p)=>{ sr.liq = chart.addSeries(HistogramSeries, {priceFormat:USD, priceLineVisible:false, lastValueVisible:false}, p); sr.liq.setData(fx.liq); },
    10:(p)=>{ sr.vol = chart.addSeries(HistogramSeries, {priceFormat:USD, priceLineVisible:false, lastValueVisible:false}, p);
              sr.vol.setData(data.cs.map(x=>({time:x.time, value:x.qv, color: x.close >= x.open ? "rgba(150,231,91,.45)" : "rgba(242,109,109,.45)"}))); },
    11:(p)=>{ sr.fund = chart.addSeries(BaselineSeries, {baseValue:{type:"price", price:0},
                topLineColor:"#96E75B", topFillColor1:"rgba(150,231,91,.28)", topFillColor2:"rgba(150,231,91,.05)",
                bottomLineColor:"#F26D6D", bottomFillColor1:"rgba(242,109,109,.05)", bottomFillColor2:"rgba(242,109,109,.28)",
                lineWidth:2, lineType:LineType.WithSteps, priceLineVisible:false,
                priceFormat:{type:"custom", formatter: v => v.toFixed(3) + "%"}}, p);
              const fs = fundingSeries(st);
              sr.fund.setData(fs);
              if (fs.length) createSeriesMarkers(sr.fund, fs.filter(x=>x.paid).map(x=>({time:x.time, position:"inBar",
                shape:"circle", color: x.value >= 0 ? "rgba(150,231,91,.9)" : "rgba(242,109,109,.9)", size:0.6})));
              sr.fund.createPriceLine({price:0, color:"#2A2E29", lineWidth:1, axisLabelVisible:false}); },
  };
  const visible = [PANELS[0]].concat(st.order.map(id=>PANELS.find(x=>x.id===id)).filter(x => x && st.ind.has(x.id) && (st.opts.charts || x.group === "whales")));
  st.panes = st.only==null ? visible : PANELS.filter(x=>x.id===st.only);
  st.panes.forEach((pd,i)=>make[pd.id](i));
  if (st.locked) ["flow","openL","openS","net"].forEach(k=>{ if (sr[k]) sr[k].applyOptions({priceFormat:{type:"custom", formatter:()=>""}, lastValueVisible:false}); });
  if (st.only != null && st.only !== 0){
    sr.ghost = chart.addSeries(LineSeries, {color:"rgba(0,0,0,0)", priceScaleId:"ghost", lastValueVisible:false, priceLineVisible:false, crosshairMarkerVisible:false, autoscaleInfoProvider:()=>null}, 0);
    sr.ghost.setData(data.cs.map(c=>({time:c.time, value:c.close})));
  }
  createTextWatermark(chart.panes()[0], {horzAlign:"center", vertAlign:"center",
    lines:[{text:"PUMPGLASS", color:"rgba(226,229,224,0.06)", fontSize: mobile ? 34 : 72, fontStyle:"bold", fontFamily:"JetBrains Mono, monospace"},
           {text: st.opts.charts ? "pumpglass.com/charts" : "pumpglass.com/smart-money", color:"rgba(226,229,224,0.05)", fontSize: mobile ? 11 : 15, fontFamily:"JetBrains Mono, monospace"}]});
  if (st.only==null){
    const total = st.panes.length, extra = Math.max(0, total - 5);
    chart.panes().forEach((pn,i)=>pn.setStretchFactor(i===0 ? Math.max(30, 52 - extra*5) : st.panes[i].base));
  }

  const movable = st.only==null ? st.panes.filter(pd=>pd.id!==0) : [];
  st.labs.innerHTML = st.panes.map(pd=>{
    const mi = movable.indexOf(pd);
    const arrows = mi < 0 ? "" : `<button class="pmv" data-p="${pd.id}" data-d="-1" title="Move up" ${mi===0?"disabled":""}>&#x25B2;</button><button class="pmv" data-p="${pd.id}" data-d="1" title="Move down" ${mi===movable.length-1?"disabled":""}>&#x25BC;</button>`;
    const close = pd.id === 0 ? "" : `<button class="pclose" data-p="${pd.id}" type="button" title="Remove this indicator">&#x2715;</button>`;
    return `<div class="smc-lab" data-p="${pd.id}"><div class="row">${pd.title(st.sym)}</div><div class="vals"></div></div>`;
  }).join("");
  // pane controls live on the right edge of each pane, away from the data
  st.ctls.innerHTML = st.panes.map(pd=>{
    const mi = movable.indexOf(pd);
    const up = mi < 0 ? "" : `<button class="pmv" data-p="${pd.id}" data-d="-1" title="Move up" ${mi===0?"disabled":""}><svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg></button>`;
    const dn = mi < 0 ? "" : `<button class="pmv" data-p="${pd.id}" data-d="1" title="Move down" ${mi===movable.length-1?"disabled":""}><svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></button>`;
    const ex = `<button class="pex${st.only!=null?" on":""}" data-p="${pd.id}" title="${st.only!=null?"Show all panels":"Maximize this panel"}"><svg viewBox="0 0 24 24">${st.only!=null?'<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>':'<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'}</svg></button>`;
    const x = pd.id === 0 ? "" : `<button class="pclose" data-p="${pd.id}" type="button" title="Remove"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
    return `<div class="smc-pctl" data-p="${pd.id}">${up}${dn}${ex}${x}</div>`;
  }).join("");
  st.ctls.querySelectorAll(".pex").forEach(b=>b.addEventListener("click",()=>{ const i = +b.dataset.p; st.only = st.only===i ? null : i; mount(true, false); }));
  st.ctls.querySelectorAll(".pclose").forEach(b=>b.addEventListener("click", e=>{
    e.stopPropagation(); const i = +b.dataset.p;
    if (st.only === i) st.only = null;
    setIndicator(st, i, false);
    const box = st.root.querySelector(`.smc-indmenu input[data-i="${i}"]`); if (box) box.checked = false;
  }));
  st.ctls.querySelectorAll(".pmv").forEach(b=>b.addEventListener("click",()=>movePanel(st, +b.dataset.p, +b.dataset.d)));
  bindEntryToggle(st);
  st.lastKey = "";

  const ts = chart.timeScale(), n = data.cs.length;
  if (keepRange && saved) ts.setVisibleLogicalRange(saved);
  else {
    // card with cut=1: the chart ends at the entry candle, as it looked when the alert went out (for demos)
    const ce = st.opts.card && new URLSearchParams(location.search).get("cut") === "1" ? cardEntry(data) : null;
    const at = ce ? data.cs.findIndex(c => c.time === ce.bar) : -1;
    const end = at >= 0 ? at + 1 : n;
    ts.setVisibleLogicalRange({from: Math.max(end - tf.view, -2), to: end + (st.opts.card ? 10 : 3)});   // card: room for the entry label
  }
  chart.subscribeCrosshairMove(pr => { st.hoverTime = pr && pr.time!=null ? pr.time : null; showValues(st.hoverTime); });
  ts.subscribeVisibleLogicalRangeChange(r=>{ redraw(); if (r && r.from < 20) loadOlder(st); });
  st.root.querySelectorAll(".smc-tools button[data-t]").forEach(x=>{ x.disabled = !drawOn() && x.dataset.t!=="clear" && x.dataset.t!=="cursor"; });
  st.hlines.forEach(h=>{ h.line = drawOn() ? sr.candle.createPriceLine(hlOpts(st, h)) : null; });
  const sub = document.getElementById("h-sub"); if (sub) sub.textContent = `${tf.label}, scroll left for more`;
  showValues(null);
  applyLockMenu(st);
  if (animate) st.labs.querySelectorAll(".vals b").forEach((b,i)=>setTimeout(()=>scrambleEl(b, 380), i*20));
  syncLabels();
  redraw();
}

function showValues(time){
  const st = S; if (!st || !st.data) return;
  const rows = st.data.rows, keys = [...rows.keys()];
  const withScan = keys.filter(k=>rows.get(k).tradeNet!=null);
  const t = time!=null && rows.has(time) ? time : (st.opts.charts ? keys[keys.length-1] : (withScan.length ? withScan[withScan.length-1] : keys[keys.length-1]));
  const row = rows.get(t); if (!row) return;
  let lw = null, lc = null;
  for (const k of keys){ if (k > t) break; const x = rows.get(k); if (x.share!=null) lw = x; if (x.crowd!=null) lc = x; }
  let fx = null;
  if (st.fx){
    fx = Object.assign({}, st.fx.rows.get(t) || {});
    if (fx.nl == null){ for (const k of keys){ if (k > t) break; const r = st.fx.rows.get(k); if (r && r.nl != null) fx = Object.assign({}, r, st.fx.rows.get(t) || {}); } }
  }
  st.labs.classList.toggle("idle", time == null);
  st.when.innerHTML = `<b>${tstr(t)}</b>${time==null?" (latest)":""}`;
  const bar = st.data.cs.find(x=>x.time===t) || null;
  let fnd = null;
  if (st.funding && st.funding.length){ for (const [ft, v] of st.funding){ if (ft > t + 300) break; fnd = v; } }
  st.labs.querySelectorAll(".smc-lab").forEach(lab=>{ const pd = PANELS.find(x=>x.id===+lab.dataset.p); if (pd) lab.querySelector(".vals").innerHTML = (st.locked && LOCK_IDS.includes(pd.id)) ? LOCK_VAL : pd.vals(row, {w:lw, c:lc}, fx, bar, fnd); });
}

function syncLabels(){
  const st = S; if (!st) return;
  if (st.chart){
    const ps = st.chart.panes(); let y = st.el.offsetTop; const tops = [];
    ps.forEach(pn=>{ tops.push(y); y += pn.getHeight()+1; });
    let scaleW = 0; try { scaleW = st.chart.priceScale("right").width(); } catch(e){}
    const right = st.el.offsetLeft + st.el.clientWidth - scaleW - 6;
    const key = tops.join(",") + ":" + st.el.offsetLeft + ":" + right + ":" + st.labs.children.length;
    if (key !== st.lastKey){ st.lastKey = key;
      [...st.labs.children].forEach((lab,i)=>{ if (tops[i]!=null) lab.style.transform = `translate(${st.el.offsetLeft+6}px, ${tops[i]+5}px)`; });
      if (st.ctls) [...st.ctls.children].forEach((el,i)=>{ if (tops[i]!=null) el.style.transform = `translate(${right - el.offsetWidth}px, ${tops[i]+4}px)`; });
      positionLocks(st, tops, ps, scaleW); }
  }
  st.raf = requestAnimationFrame(syncLabels);
}

/* ---------------- live: price from Binance WebSocket, metrics from our API ---------------- */
function liveBadge(st){
  if (!st.live) return;
  const ago = st.lastScan ? Math.max(0, Math.round(Date.now()/1000 - st.lastScan)) : null;
  const age = s => s < 90 ? s + "s" : s < 5400 ? Math.round(s/60) + "m" : s < 172800 ? Math.round(s/3600) + "h" : Math.round(s/86400) + "d";
  const w = ago==null ? "" : ` // whales ${age(ago)} ago`;
  if (st.wsOk){
    const n = 6, pos = (st.ticks || 0) % n;
    const bar = Array.from({length:n}, (_,i)=> i===pos ? "▮" : (i===(pos+n-1)%n ? "▪" : "▯")).join("");
    st.live.innerHTML = `<span class="lbl">STREAM</span> <span class="bar">${bar}</span>${w}`;
  } else {
    st.live.innerHTML = `<span class="lbl">DELAYED</span>${w}`;
  }
}
function stopLive(st){
  if (st.ws){ try { st.ws.onclose = null; st.ws.close(); } catch(e){} st.ws = null; }
  clearInterval(st.pollTimer); clearInterval(st.metricsTimer); clearInterval(st.agoTimer); clearInterval(st.flowsTimer); clearTimeout(st.wsTimer);
  st.pollTimer = st.metricsTimer = st.agoTimer = st.flowsTimer = null; st.wsOk = false;
}
function startLive(st){
  stopLive(st);
  const w = st.res && st.res.whales; st.lastScan = w && w.length ? w[w.length-1][0] : null;
  connectWs(st);
  st.metricsTimer = setInterval(()=>refreshMetrics(st), 30000);
  st.agoTimer = setInterval(()=>liveBadge(st), 1000);
  if (st.opts.charts){
    st.flowsTimer = setInterval(()=>refreshFlows(st), st.flowsPending ? 10000 : 60000);
    // the newest buckets arrive a few seconds after the page opens, so ask again right away
    [3000, 9000, 20000].forEach(ms => setTimeout(()=>{ if (st === S) refreshFlows(st); }, ms));
  }
  liveBadge(st);
}
function connectWs(st, attempt = 0){
  if (st !== S || !("WebSocket" in window)) return fallbackPoll(st);
  let ws;
  const s0 = st.sym.toLowerCase();
  try { ws = new WebSocket(`wss://fstream.binance.com/market/stream?streams=${s0}@kline_${st.tf}/${s0}@ticker`); } catch(e){ return fallbackPoll(st); }
  st.ws = ws;
  st.wsTimer = setTimeout(()=>{ if (!st.wsOk && st === S){ try { ws.close(); } catch(e){} fallbackPoll(st); } }, 8000);
  ws.onmessage = ev => {
    if (st !== S) return;
    let m; try { m = JSON.parse(ev.data); } catch(e){ return; }
    const d = m && (m.data || m); if (!d) return;
    if (!st.wsOk){ st.wsOk = true; clearTimeout(st.wsTimer); clearInterval(st.pollTimer); st.pollTimer = null; }
    st.ticks = (st.ticks || 0) + 1;
    const t = performance.now(); if (!st.badgeAt || t - st.badgeAt > 300){ st.badgeAt = t; liveBadge(st); }
    if (d.e === "kline" && d.k){ const k = d.k; applyCandle(st, [Math.floor(k.t/1000), +k.o, +k.h, +k.l, +k.c, +k.v, +k.V]); }
    else if (d.e === "24hrTicker") headerTicker(st, +d.c, +d.P);
  };
  ws.onclose = () => {
    if (st !== S) return;
    st.wsOk = false; liveBadge(st);
    if (attempt < 5) setTimeout(()=>{ if (st === S) connectWs(st, attempt + 1); }, 2000 * (attempt + 1));
    else fallbackPoll(st);
  };
}
function headerTicker(st, price, pct){
  const now = Date.now();
  if (isFinite(price) && (!st.titleAt || now - st.titleAt >= 1000)){
    st.titleAt = now;
    document.title = `${px(price)} ${st.sym}${isFinite(pct) ? ` ${pct>0?"+":""}${pct.toFixed(1)}%` : ""} | PumpGlass`;
  }
  if (st.headAt && now - st.headAt < 10000) return;
  st.headAt = now;
  const head = document.querySelector(st.opts.headSel || "#f-body .fhead .px"); if (!head || !isFinite(price)) return;
  const pv = head.querySelector(".pxv"), ch = head.querySelector(".pxv ~ span");
  const newP = px(price);
  if (pv && pv.textContent !== newP){ pv.textContent = newP; scrambleEl(pv, 420); }
  if (ch && isFinite(pct)){
    const txt = `${pct>0?"+":""}${pct.toFixed(1)}% 24h`;
    ch.className = pct < 0 ? "short" : "long";
    if (ch.textContent !== txt){ ch.textContent = txt; scrambleEl(ch, 420); }
  }
}
function fallbackPoll(st){
  if (st !== S || st.pollTimer) return;
  st.pollTimer = setInterval(async ()=>{
    try {
      const res = await fetchData(st.sym, st.tf);
      if (st !== S) return;
      st.res.candles = res.candles; st.res.whales = res.whales; st.res.crowd = res.crowd; st.res.refresh = res.refresh;
      applyUpdate(st, true);
    } catch(e){}
  }, 20000);
  liveBadge(st);
}
function applyCandle(st, bar){
  const cs = st.res.candles, last = cs[cs.length-1];
  if (!last || bar[0] < last[0]) return;
  if (bar[0] === last[0]) cs[cs.length-1] = bar; else cs.push(bar);
  const c = {time:bar[0], open:bar[1], high:bar[2], low:bar[3], close:bar[4]};
  if (st.series.candle){ try { st.series.candle.update(c); } catch(e){} }
  if (st.series.ghost){ try { st.series.ghost.update({time:c.time, value:c.close}); } catch(e){} }
  if (st.series.cvd && st.fx && bar.length >= 7){
    const pts = st.fx.cvd, lastP = pts[pts.length-1];
    const prevCvd = lastP && lastP.time === bar[0] ? (pts.length > 1 ? pts[pts.length-2].value : 0) : (lastP ? lastP.value : 0);
    const d = 2*bar[6] - bar[5], v = prevCvd + d;
    if (lastP && lastP.time === bar[0]) lastP.value = v; else pts.push({time:bar[0], value:v});
    st.fx.rows.set(bar[0], Object.assign(st.fx.rows.get(bar[0]) || {}, {cvd:v, delta:d}));
    try { st.series.cvd.update({time:bar[0], value:v}); } catch(e){}
  }
  if (st.data){
    const row = st.data.rows.get(c.time);
    if (row) row.c = c; else { st.data.rows.set(c.time, {c}); st.data.cs.push(c); }
    if (st.hoverTime == null) showValues(null);
  }
}
async function refreshMetrics(st){
  if (st !== S || !st.res) return;
  const lastW = st.res.whales.length ? st.res.whales[st.res.whales.length-1][0] : 0;
  const lastC = st.res.crowd.length ? st.res.crowd[st.res.crowd.length-1][0] : 0;
  const since = Math.max(Math.min(lastW || Infinity, lastC || Infinity) - 600, st.res.candles[0][0]);
  try {
    const r = await fetch(`${API}/chart?symbol=${encodeURIComponent(st.sym)}&since=${since}`, {headers:{Accept:"application/json"}});
    if (!r.ok || st !== S) return;
    const u = await r.json();
    const merge = (arr, add) => { const seen = new Set(arr.map(x=>x[0])); add.forEach(x=>{ if (!seen.has(x[0])) arr.push(x); }); arr.sort((a,b)=>a[0]-b[0]); };
    const before = st.res.whales.length + st.res.crowd.length + st.res.refresh.length;
    merge(st.res.whales, u.whales); merge(st.res.crowd, u.crowd);
    u.refresh.forEach(t=>{ if (!st.res.refresh.includes(t)) st.res.refresh.push(t); });
    if (st.res.whales.length) st.lastScan = st.res.whales[st.res.whales.length-1][0];
    if (st.res.whales.length + st.res.crowd.length + st.res.refresh.length !== before) applyUpdate(st, false);
    liveBadge(st);
  } catch(e){}
}
async function refreshFlows(st){
  if (st !== S || !needFlows(st)) return;
  const wasPending = st.flowsPending;
  const last = st.flows && st.flows.length ? st.flows[st.flows.length-1][0] : 0;
  const ok = await loadFlows(st, wasPending || !last ? 0 : last - 900);
  if (!ok || st !== S) return;
  applyUpdate(st, false);
  if (wasPending && !st.flowsPending){ clearInterval(st.flowsTimer); st.flowsTimer = setInterval(()=>refreshFlows(st), 60000); }
}
function applyUpdate(st, candlesToo){
  if (st !== S || !st.chart) return;
  const data = st.data = build(st.res, TF[st.tf].step), sr = st.series;
  if (st.opts.charts) st.fx = buildFlows(st);
  const fx = st.fx;
  try {
    if (candlesToo && sr.candle) sr.candle.setData(data.cs);
    if (sr.le){ sr.le.setData(data.le); sr.se.setData(data.se); }
    if (st.marks.candle) st.marks.candle.setMarkers(data.candleMarks);
    if (sr.flow){ sr.flow.setData(data.flow); if (st.marks.flow) st.marks.flow.setMarkers(data.flowMarks); }
    if (sr.openL){ sr.openL.setData(data.openL); sr.openS.setData(data.openS); }
    if (sr.net) sr.net.setData(data.net);
    if (sr.wl){ sr.wl.setData(data.wl); sr.cr.setData(data.cr); }
    if (data.cvd && sr.cvd) sr.cvd.setData(data.cvd);
    if (fx){ if (sr.nl) sr.nl.setData(fx.nl); if (sr.ns) sr.ns.setData(fx.ns); if (sr.oi) sr.oi.setData(fx.oi); if (sr.oiD) sr.oiD.setData(fx.oiD); if (sr.liq) sr.liq.setData(fx.liq); }
  } catch(e){}
  if (st.hoverTime == null) showValues(null);
  redraw();
}

/* ---------------- drawing: anchors are {t: unix seconds, p: price}, so drawings survive timeframe changes ---------------- */
const HINT = {ruler:"Ruler: click start, click end. Tip: Shift + click anywhere", hline:"Click a price to place a line", trend:"Trend: click start, click end",
  ray:"Click a point to start a horizontal ray", rect:"Rectangle: click one corner, then the opposite", fib:"Fib: click the swing start, then the swing end",
  text:"Click where the text goes", channel:"Channel: click start, click end, then drag the dot to set the width",
  arrow:"Arrow: click start, click end", brush:"Hold the mouse button and draw", range:"Range: click start, click end", long:"Click the entry. Drag the edges to set target, stop and length", short:"Click the entry. Drag the edges to set target, stop and length"};
const drawOn = () => S && S.chart && S.series.candle && (S.only==null || S.only===0);
const DRAW_KEY = sym => "pg_draw_v1_" + sym;
function loadDrawings(st){
  if (!st.opts.charts) return;
  try { const d = JSON.parse(localStorage.getItem(DRAW_KEY(st.sym))) || {}; st.items = Array.isArray(d.items) ? d.items : []; st.hlines = (d.hlines || []).map(p=>typeof p === "number" ? {price:p} : {price:p.p, c:p.c, lw:p.lw}); } catch(e){}
  try { st.magnet = localStorage.getItem("pg_magnet") === "1"; } catch(e){}
}
function serDraw(st){ return JSON.stringify({items: st.items, hlines: st.hlines.map(h=>(h.c || h.lw) ? {p:h.price, c:h.c, lw:h.lw} : h.price)}); }
function hlOpts(st, h){ return {price:h.price, color:h.c || "#A2A79F", lineWidth:h.lw || 1, lineStyle:window.LightweightCharts.LineStyle.Solid,
  axisLabelVisible:!st.hidden, lineVisible:!st.hidden, title:""}; }
function undoDraw(st){
  if (!st.hist || !st.hist.length) return;
  const prev = JSON.parse(st.hist.pop());
  st.hlines.forEach(h=>{ try { if (h.line) st.series.candle.removePriceLine(h.line); } catch(e){} });
  st.items = prev.items || [];
  st.hlines = (prev.hlines || []).map(p=>typeof p === "number" ? {price:p} : {price:p.p, c:p.c, lw:p.lw});
  if (drawOn()) st.hlines.forEach(h=>{ h.line = st.series.candle.createPriceLine(hlOpts(st, h)); });
  st.sel = null; st.hoverHit = null; st.undoing = true; saveDrawings(st); st.undoing = false; redraw();
}
function setHidden(st, v){
  st.hidden = v; try { localStorage.setItem("pg_hide", v ? "1" : "0"); } catch(e){}
  st.hlines.forEach(h=>{ try { if (h.line) h.line.applyOptions({lineVisible:!v, axisLabelVisible:!v}); } catch(e){} });
  if (v) st.sel = null;
  const b = st.root.querySelector('.smc-tools button[data-m="eye"]'); if (b) b.classList.toggle("on", v);
  redraw();
}
function setLocked(st, v){
  st.locked = v; try { localStorage.setItem("pg_lock", v ? "1" : "0"); } catch(e){}
  if (v){ st.sel = null; st.hoverHit = null; }
  const b = st.root.querySelector('.smc-tools button[data-m="lock"]'); if (b) b.classList.toggle("on", v);
  redraw();
}
function saveDrawings(st){
  const cur = serDraw(st);
  if (!st.undoing && st.lastSaved != null && cur !== st.lastSaved){ st.hist = st.hist || []; st.hist.push(st.lastSaved); if (st.hist.length > 50) st.hist.shift(); }
  st.lastSaved = cur;
  if (!st.opts.charts) return;
  try { localStorage.setItem(DRAW_KEY(st.sym), JSON.stringify({items: st.items, hlines: st.hlines.map(h=>(h.c || h.lw) ? {p:h.price, c:h.c, lw:h.lw} : h.price)})); } catch(e){}
}
function setTool(t){
  const st = S; if (!st) return;
  if (t === "clear"){ clearDrawings(); t = "cursor"; }
  st.tool = t; st.pending = null; st.shiftRuler = false;
  if (t !== "cursor" && st.hidden) setHidden(st, false);
  st.root.querySelectorAll(".smc-tools button[data-t]").forEach(x=>x.classList.toggle("on", x.dataset.t===st.tool));
  st.hint.textContent = HINT[st.tool] || ""; st.hint.classList.toggle("on", !!HINT[st.tool]);
  redraw();
}
function clearDrawings(){
  const st = S; if (!st) return;
  st.items = []; st.ruler = null; st.pending = null; st.sel = null;
  st.hlines.forEach(h=>{ try { if (h.line) st.series.candle.removePriceLine(h.line); } catch(e){} }); st.hlines = [];
  saveDrawings(st); redraw();
}
const t0of = () => S.data.cs[0].time;
const stepOf = () => TF[S.tf].step;
function ptXY(x, y, loose){
  const st = S; if (!drawOn()) return null;
  const ph = st.chart.panes()[0].getHeight(), pw = st.el.clientWidth - st.chart.priceScale("right").width();
  if (!loose && (y < 0 || y > ph || x < 0 || x > pw)) return null;
  const l = st.chart.timeScale().coordinateToLogical(Math.max(0, Math.min(x, pw))), p = st.series.candle.coordinateToPrice(Math.max(0, Math.min(y, ph)));
  if (l==null || p==null) return null;
  if (st.magnet && st.data && st.data.cs && st.data.cs.length){         // snap to the nearest open, high, low or close
    const i = Math.max(0, Math.min(st.data.cs.length - 1, Math.round(l))), c = st.data.cs[i];
    let best = null, bd = Math.abs(i - l) <= 0.6 ? 30 : 0;                // only over a real candle
    [c.open, c.high, c.low, c.close].forEach(v=>{ const yy = st.series.candle.priceToCoordinate(v); if (yy != null && Math.abs(yy - y) < bd){ bd = Math.abs(yy - y); best = v; } });
    if (best != null) return {t: c.time, p: best};
  }
  return {t: t0of() + l * stepOf(), p};
}
function xy(q){
  if (!q) return {x:null, y:null};
  return {x: S.chart.timeScale().logicalToCoordinate((q.t - t0of()) / stepOf()), y: S.series.candle.priceToCoordinate(q.p)};
}
function newPosition(kind, q){
  const w = 20 * stepOf(), p = q.p;
  return kind === "long" ? {type:"long", a:q, w, tp:p*1.05, sl:p*0.95} : {type:"short", a:q, w, tp:p*0.95, sl:p*1.05};
}
function click(q){
  const st = S; if (!st) return;
  if (st.ruler && !st.pending){ st.ruler = null; redraw(); if (st.tool==="cursor") return; }
  if (!q) return;
  const mode = st.shiftRuler ? "ruler" : st.tool;
  if (mode === "hline"){
    const LS = window.LightweightCharts.LineStyle;
    const hl = {price:q.p}; hl.line = st.series.candle.createPriceLine(hlOpts(st, hl)); st.hlines.push(hl);
    saveDrawings(st); setTool("cursor"); return;
  }
  if (mode === "ray"){ st.items.push({type:"ray", a:q}); saveDrawings(st); setTool("cursor"); return; }
  if (mode === "text"){ textInput(st, q, null); setTool("cursor"); return; }
  if (mode === "long" || mode === "short"){ st.items.push(newPosition(mode, q)); saveDrawings(st); setTool("cursor"); return; }
  if (!["ruler","trend","rect","fib","channel","arrow","range"].includes(mode)) return;
  if (!st.pending){ st.pending = {mode, a:q}; redraw(); return; }
  if (st.pending.mode === "ruler") st.ruler = {a:st.pending.a, b:q};
  else {
    const it = {type:st.pending.mode, a:st.pending.a, b:q};
    if (it.type === "channel") it.off = chanOff(it);
    st.items.push(it); saveDrawings(st);
  }
  st.pending = null; st.shiftRuler = false;
  if (st.tool !== "cursor") setTool("cursor"); else redraw();
}
/* text is typed right on the chart: Enter saves, Escape cancels, an empty text removes the label */
function textInput(st, q, idx){
  const p = xy(q); if (p.x == null || p.y == null) return;
  const inp = document.createElement("input");
  inp.className = "smc-tin"; inp.maxLength = 80; inp.spellcheck = false;
  inp.value = idx != null ? st.items[idx].text : "";
  const fs = idx != null ? (st.items[idx].fs || 12.5) : 12.5, h = Math.round(fs * 1.76);
  inp.style.fontSize = fs + "px"; inp.style.left = (st.el.offsetLeft + p.x - 2) + "px"; inp.style.top = (st.el.offsetTop + p.y - h + 4) + "px";
  st.box.appendChild(inp); st.editing = idx;
  setTimeout(()=>{ inp.focus(); inp.select(); }, 0);
  let done = false;
  const fin = ok => {
    if (done) return; done = true; st.editing = null;
    const v = inp.value.trim().slice(0, 80); inp.remove();
    if (ok && idx != null){ if (v) st.items[idx].text = v; else { st.items.splice(idx, 1); st.sel = null; } saveDrawings(st); }
    else if (ok && v){ st.items.push({type:"text", a:q, text:v}); saveDrawings(st); }
    redraw();
  };
  inp.addEventListener("keydown", e=>{ e.stopPropagation(); if (e.key === "Enter") fin(true); else if (e.key === "Escape") fin(false); });
  inp.addEventListener("blur", ()=>fin(true));
  ["pointerdown","pointerup","click","dblclick"].forEach(t=>inp.addEventListener(t, e=>e.stopPropagation()));
}
function dur(sec){ const s = Math.abs(sec), d = Math.floor(s/86400), h = Math.floor(s%86400/3600), m = Math.round(s%3600/60);
  return [d?d+"d":"", h?h+"h":"", m?m+"m":""].filter(Boolean).join(" ") || "0m"; }
function roundRect(ctx, x, y, w, h, r){ ctx.beginPath(); ctx.moveTo(x+r, y); ctx.arcTo(x+w, y, x+w, y+h, r); ctx.arcTo(x+w, y+h, x, y+h, r); ctx.arcTo(x, y+h, x, y, r); ctx.arcTo(x, y, x+w, y, r); ctx.closePath(); }
function label(ctx, txt, x, y, col, pw, above, head){
  ctx.font = "11px JetBrains Mono, monospace";
  const hw = head ? ctx.measureText(head + "  ").width : 0;
  const tw = ctx.measureText(txt).width + hw + 16, bx = Math.min(Math.max(x - tw/2, 4), pw - tw - 4), by = Math.max(above ? y - 26 : y + 8, 2);
  ctx.fillStyle = "rgba(10,12,10,.8)"; roundRect(ctx, bx, by, tw, 20, 5); ctx.fill();
  ctx.strokeStyle = "rgba(58,64,58,.5)"; ctx.lineWidth = 1; roundRect(ctx, bx + .5, by + .5, tw - 1, 19, 5); ctx.stroke();
  let cx = bx + 8;
  if (head){ ctx.fillStyle = col; ctx.fillText(head, cx, by + 14); cx += hw; }
  ctx.fillStyle = "rgba(226,229,224,.85)"; ctx.fillText(txt, cx, by + 14);
}
function tag(ctx, lines, cx, y, fill, pw, above){
  // a solid pill with white text, several lines centered, like the measuring labels in pro terminals
  ctx.font = "500 11.5px Inter, system-ui, sans-serif";
  const lh = 16, w = Math.max(...lines.map(l => ctx.measureText(l).width)) + 20, h = lines.length * lh + 8;
  const ph = ctx.canvas.height / (window.devicePixelRatio > 1 ? Math.min(window.devicePixelRatio, 2) : 1);
  const bx = Math.min(Math.max(cx - w/2, 4), pw - w - 4);
  // keep the pill clear of the panel title at the top and on screen at the bottom
  let by = above ? y - h - 8 : y + 8;
  if (by < 52) by = Math.max(52, y + 8);
  if (by + h > ph - 4) by = Math.min(ph - h - 4, y - h - 8);
  ctx.fillStyle = "rgba(38,42,37,.96)"; roundRect(ctx, bx, by, w, h, 5); ctx.fill();
  ctx.fillStyle = "#FFFFFF"; ctx.textAlign = "center";
  lines.forEach((l, k) => ctx.fillText(l, bx + w/2, by + 16 + k * lh));
  ctx.textAlign = "left";
}
function arrow(ctx, x1, y1, x2, y2){
  const a = Math.atan2(y2 - y1, x2 - x1), s = 7;
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x2 - s*Math.cos(a - .45), y2 - s*Math.sin(a - .45));
  ctx.moveTo(x2, y2); ctx.lineTo(x2 - s*Math.cos(a + .45), y2 - s*Math.sin(a + .45)); ctx.stroke();
}
function drawRuler(ctx, A, Bq, pw){
  const a = xy(A), b = xy(Bq); if ([a.x,a.y,b.x,b.y].some(v=>v==null)) return;
  const d = Bq.p - A.p, pc = d / A.p * 100, up = d >= 0;
  const line = up ? "#96E75B" : "#F26D6D", fill = up ? "rgba(150,231,91,.13)" : "rgba(242,109,109,.13)", pill = up ? "#96E75B" : "#F26D6D";
  const x1 = Math.min(a.x,b.x), x2 = Math.max(a.x,b.x), y1 = Math.min(a.y,b.y), y2 = Math.max(a.y,b.y), mx = (a.x+b.x)/2, my = (a.y+b.y)/2;
  ctx.fillStyle = fill; ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
  ctx.strokeStyle = line; ctx.lineWidth = 1.2;
  arrow(ctx, mx, a.y, mx, b.y);                      // price change
  arrow(ctx, a.x, my, b.x, my);                      // time
  const bars = Math.round((Bq.t - A.t) / stepOf());
  let vol = 0;
  try { const lo = Math.min(A.t, Bq.t), hi = Math.max(A.t, Bq.t);
        (S.data.cs || []).forEach(k => { if (k.time >= lo && k.time <= hi) vol += k.qv || 0; }); } catch(e){}
  const lines = [`${up?"+":"-"}${px(Math.abs(d))} (${up?"+":"-"}${Math.abs(pc).toFixed(2)}%)`,
                 `${Math.abs(bars)} bars, ${dur(Bq.t - A.t)}`];
  if (vol > 0) lines.push(`Vol ${amt(vol)}`);
  tag(ctx, lines, mx, up ? y1 : y2, pill, pw, up);
}
function handle(ctx, x, y){ ctx.fillStyle = "#0B0D0B"; ctx.strokeStyle = "#5B8DEF"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI*2); ctx.fill(); ctx.stroke(); }
function rgba(hex, a){ const n = parseInt(hex.slice(1), 16); return `rgba(${n>>16&255},${n>>8&255},${n&255},${a})`; }
function chanOff(it){                                           // default channel width: about 50 px on screen
  const y = S.series.candle.priceToCoordinate(it.a.p), p2 = y == null ? null : S.series.candle.coordinateToPrice(y + 50);
  return p2 == null ? -it.a.p * 0.03 : p2 - it.a.p;
}
function chanPts(it){
  const off = it.off != null ? it.off : chanOff(it);
  return {off, a2: xy({t:it.a.t, p:it.a.p + off}), b2: xy({t:it.b.t, p:it.b.p + off})};
}
function drawItem(ctx, it, pw, ph, showHandles){
  const a = xy(it.a), b = it.b ? xy(it.b) : null;
  if (a.x==null || a.y==null) return;
  const C = it.c || "#5B8DEF";
  if (it.type === "channel" && b && b.x != null){
    const {a2, b2} = chanPts(it); if (a2.x == null || b2.x == null) return;
    ctx.fillStyle = rgba(C, .08); ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.lineTo(b2.x,b2.y); ctx.lineTo(a2.x,a2.y); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = C; ctx.lineWidth = it.lw || 1.5;
    ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.moveTo(a2.x,a2.y); ctx.lineTo(b2.x,b2.y); ctx.stroke();
    ctx.setLineDash([4,4]); ctx.strokeStyle = rgba(C, .5); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo((a.x+a2.x)/2,(a.y+a2.y)/2); ctx.lineTo((b.x+b2.x)/2,(b.y+b2.y)/2); ctx.stroke(); ctx.setLineDash([]);
    if (showHandles){ handle(ctx, a.x, a.y); handle(ctx, b.x, b.y); handle(ctx, (a2.x+b2.x)/2, (a2.y+b2.y)/2); }
    return;
  }
  if (it.type === "arrow" && b && b.x != null){
    ctx.strokeStyle = C; ctx.lineWidth = it.lw || 2;
    const ang = Math.atan2(b.y - a.y, b.x - a.x), s = 10 + (it.lw || 2) * 3, ex = b.x - s*0.8*Math.cos(ang), ey = b.y - s*0.8*Math.sin(ang);
    ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(ex,ey); ctx.stroke();   // the shaft stops inside the head, the tip stays sharp
    ctx.fillStyle = C; ctx.beginPath(); ctx.moveTo(b.x,b.y);
    ctx.lineTo(b.x - s*Math.cos(ang - .4), b.y - s*Math.sin(ang - .4)); ctx.lineTo(b.x - s*Math.cos(ang + .4), b.y - s*Math.sin(ang + .4)); ctx.closePath(); ctx.fill();
    if (showHandles){ handle(ctx, a.x, a.y); handle(ctx, b.x, b.y); }
    return;
  }
  if (it.type === "brush" && it.pts){
    ctx.strokeStyle = C; ctx.lineWidth = it.lw || 2; ctx.lineJoin = "round"; ctx.lineCap = "round";
    ctx.beginPath(); let first = true;
    it.pts.forEach(q=>{ const p = xy(q); if (p.x == null || p.y == null) return; if (first){ ctx.moveTo(p.x,p.y); first = false; } else ctx.lineTo(p.x,p.y); });
    ctx.stroke(); ctx.lineJoin = "miter"; ctx.lineCap = "butt";
    return;
  }
  if (it.type === "range" && b && b.x != null){
    drawRuler(ctx, it.a, it.b, pw);
    if (showHandles){ handle(ctx, a.x, a.y); handle(ctx, b.x, b.y); }
    return;
  }
  ctx.lineWidth = 1.5;
  if (it.type === "trend" && b && b.x!=null){
    ctx.strokeStyle = C; ctx.lineWidth = it.lw || 1.5; ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.stroke();
  } else if (it.type === "ray"){
    ctx.strokeStyle = C; ctx.lineWidth = it.lw || 1.2; ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(pw,a.y); ctx.stroke();
    ctx.font = "500 11px Inter, system-ui, sans-serif"; const pt = px(it.a.p), pwid = ctx.measureText(pt).width + 12, lx = Math.min(a.x + 6, pw - pwid - 4);
    ctx.fillStyle = C; roundRect(ctx, lx, a.y - 19, pwid, 16, 4); ctx.fill(); ctx.fillStyle = C === "#E2E5E0" || C === "#F2C94C" ? "#0B0D0B" : "#FFFFFF"; ctx.fillText(pt, lx + 6, a.y - 7);
  } else if (it.type === "rect" && b && b.x!=null){
    ctx.fillStyle = rgba(C, .10); ctx.strokeStyle = rgba(C, .75); ctx.lineWidth = it.lw || 1;
    ctx.fillRect(Math.min(a.x,b.x), Math.min(a.y,b.y), Math.abs(b.x-a.x), Math.abs(b.y-a.y));
    ctx.strokeRect(Math.min(a.x,b.x)+.5, Math.min(a.y,b.y)+.5, Math.abs(b.x-a.x), Math.abs(b.y-a.y));
  } else if (it.type === "fib" && b && b.x!=null){
    const levels = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1], x1 = Math.min(a.x,b.x), x2 = Math.max(a.x,b.x);
    ctx.font = "11px JetBrains Mono, monospace";
    levels.forEach(lv=>{
      const price = it.b.p + (it.a.p - it.b.p) * lv, y = S.series.candle.priceToCoordinate(price); if (y == null) return;
      ctx.strokeStyle = lv === 0.5 || lv === 0.618 ? rgba(C, .9) : "rgba(201,206,198,.45)"; ctx.lineWidth = it.lw || 1;
      ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle; ctx.fillText(`${lv} (${px(price)})`, x1 + 4, y - 3);
    });
    ctx.setLineDash([3,3]); ctx.strokeStyle = "rgba(201,206,198,.4)"; ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.stroke(); ctx.setLineDash([]);
  } else if (it.type === "text"){
    const fs = it.fs || 12.5, h = Math.round(fs * 1.76);
    ctx.font = `500 ${fs}px Inter, system-ui, sans-serif`;
    const tw = ctx.measureText(it.text).width + 14;
    ctx.fillStyle = "rgba(11,13,11,.9)"; roundRect(ctx, a.x - 2, a.y - h + 5, tw, h, 5); ctx.fill();
    ctx.strokeStyle = rgba(C, .6); ctx.lineWidth = 1; roundRect(ctx, a.x - 1.5, a.y - h + 5.5, tw - 1, h - 1, 5); ctx.stroke();
    ctx.fillStyle = it.c || "#F2F5F2"; ctx.fillText(it.text, a.x + 5, a.y - 2 - (fs - 12.5) * 0.25);
  } else if (it.type === "long" || it.type === "short"){
    const x2 = S.chart.timeScale().logicalToCoordinate((it.a.t + it.w - t0of()) / stepOf());
    const yTp = S.series.candle.priceToCoordinate(it.tp), ySl = S.series.candle.priceToCoordinate(it.sl);
    if (x2 == null || yTp == null || ySl == null) return;
    const x1 = a.x, w = x2 - x1;
    ctx.fillStyle = "rgba(150,231,91,.12)"; ctx.fillRect(x1, Math.min(a.y, yTp), w, Math.abs(yTp - a.y));
    ctx.fillStyle = "rgba(242,109,109,.12)"; ctx.fillRect(x1, Math.min(a.y, ySl), w, Math.abs(ySl - a.y));
    ctx.strokeStyle = "rgba(226,229,224,.7)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x1, a.y); ctx.lineTo(x2, a.y); ctx.stroke();
    const tpPct = Math.abs(it.tp / it.a.p - 1) * 100, slPct = Math.abs(it.sl / it.a.p - 1) * 100, rr = slPct ? tpPct / slPct : 0;
    const upTp = yTp < a.y, cx = x1 + w/2;
    tag(ctx, [`Target ${px(it.tp)} (${tpPct.toFixed(2)}%)`], cx, upTp ? Math.min(yTp, a.y) : Math.max(yTp, a.y), "#96E75B", pw, upTp);
    tag(ctx, [`Stop ${px(it.sl)} (${slPct.toFixed(2)}%)`], cx, upTp ? Math.max(ySl, a.y) : Math.min(ySl, a.y), "#F26D6D", pw, !upTp);
    ctx.font = "500 11px Inter, system-ui, sans-serif"; ctx.fillStyle = "rgba(242,245,242,.85)";
    ctx.fillText(`${it.type === "long" ? "Long" : "Short"} ${px(it.a.p)}  ·  R:R ${rr.toFixed(2)}`, x1 + 8, a.y + (upTp ? 14 : -6));
    if (showHandles){ handle(ctx, x1, a.y); handle(ctx, x1 + w/2, yTp); handle(ctx, x1 + w/2, ySl); handle(ctx, x2, a.y); }
    return;
  }
  if (showHandles){ handle(ctx, a.x, a.y); if (b && b.x != null) handle(ctx, b.x, b.y); }
}
function handlesOf(it){
  const a = xy(it.a), out = [];
  if (a.x == null) return out;
  if (it.type === "long" || it.type === "short"){
    const x2 = S.chart.timeScale().logicalToCoordinate((it.a.t + it.w - t0of()) / stepOf()), yTp = S.series.candle.priceToCoordinate(it.tp), ySl = S.series.candle.priceToCoordinate(it.sl);
    if (x2 == null) return out;
    out.push({k:"move", x:a.x, y:a.y}, {k:"tp", x:(a.x + x2)/2, y:yTp}, {k:"sl", x:(a.x + x2)/2, y:ySl}, {k:"w", x:x2, y:a.y});
    return out;
  }
  if (it.type === "brush") return out;
  out.push({k:"a", x:a.x, y:a.y});
  if (it.b){ const b = xy(it.b); if (b.x != null) out.push({k:"b", x:b.x, y:b.y}); }
  if (it.type === "channel" && it.b){ const {a2, b2} = chanPts(it); if (a2.x != null && b2.x != null) out.push({k:"o", x:(a2.x+b2.x)/2, y:(a2.y+b2.y)/2}); }
  return out;
}
function hitTest(x, y){
  const st = S; if (!drawOn() || st.locked || st.hidden) return null;
  for (let i = st.items.length - 1; i >= 0; i--){
    const r = st.items[i].type === "long" || st.items[i].type === "short" ? 14 : 9;
    for (const h of handlesOf(st.items[i])) if (h.y != null && Math.abs(h.x - x) <= r && Math.abs(h.y - y) <= r) return {i, k:h.k};
  }
  return null;
}
function dragTo(d, x, y){
  const st = S, q = ptXY(x, y, true); if (!q) return;
  if (d.k === "hl"){ const h = st.hlines[d.i]; if (!h) return; h.price = q.p; try { if (h.line) h.line.applyOptions({price:q.p}); } catch(e){} return; }
  const it = st.items[d.i]; if (!it) return;
  if (d.k === "body"){
    const dt = q.t - d.q0.t, dp = q.p - d.q0.p;
    it.a = {t: d.a0.t + dt, p: d.a0.p + dp}; if (d.b0) it.b = {t: d.b0.t + dt, p: d.b0.p + dp};
    if (d.pts0) it.pts = d.pts0.map(o=>({t: o.t + dt, p: o.p + dp}));
    return;
  }
  if (d.k === "o"){                                              // channel width: the dot sits on the parallel line
    const span = (it.b.t - it.a.t) || 1, base = it.a.p + (it.b.p - it.a.p) * (q.t - it.a.t) / span;
    it.off = q.p - base; return;
  }
  if (d.k === "a") it.a = q;
  else if (d.k === "b") it.b = q;
  else if (d.k === "move"){ const dp = q.p - it.a.p; it.a = q; it.tp += dp; it.sl += dp; }
  else if (d.k === "tp") it.tp = q.p;
  else if (d.k === "sl") it.sl = q.p;
  else if (d.k === "w") it.w = Math.max(stepOf(), q.t - it.a.t);
}
function redraw(sync){
  const st = S; if (!st) return;
  if (st.rafPaint) return;
  st.rafPaint = requestAnimationFrame(()=>{ st.rafPaint = 0; paintOverlay(st); });
}
function paintOverlay(st){
  {
    if (st !== S || !st.chart) return;
    const dpr = Math.min(devicePixelRatio||1, 2), w = st.el.clientWidth, h = st.el.clientHeight, cv = st.cv, ctx = st.ctx;
    cv.style.left = st.el.offsetLeft+"px"; cv.style.top = st.el.offsetTop+"px";
    if (cv.width !== Math.round(w*dpr) || cv.height !== Math.round(h*dpr)){ cv.width = Math.round(w*dpr); cv.height = Math.round(h*dpr); cv.style.width = w+"px"; cv.style.height = h+"px"; }
    ctx.setTransform(dpr,0,0,dpr,0,0); ctx.clearRect(0,0,w,h);
    if (!drawOn()){ placeDel(st); return; }
    const ph = st.chart.panes()[0].getHeight(), pw = w - st.chart.priceScale("right").width();
    ctx.save(); ctx.beginPath(); ctx.rect(0,0,pw,ph); ctx.clip();
    drawListings(ctx, st, pw, ph);
    const hov = st.hoverHit, sel = st.sel && st.sel.kind === "item" ? st.sel.i : -1;
    if (!st.hidden) st.items.forEach((it, i)=>st.editing === i ? null : drawItem(ctx, it, pw, ph, st.tool === "cursor" && ((hov && hov.i === i) || (st.drag && st.drag.i === i) || sel === i || it.type === "long" || it.type === "short")));
    placeDel(st);
    if (st.ruler) drawRuler(ctx, st.ruler.a, st.ruler.b, pw);
    if (st.brush) drawItem(ctx, st.brush, pw, ph, false);
    if (st.pending && st.cursor){
      if (st.pending.mode === "ruler") drawRuler(ctx, st.pending.a, st.cursor, pw);
      else drawItem(ctx, {type:st.pending.mode, a:st.pending.a, b:st.cursor}, pw, ph, false);
    }
    ctx.restore();
  }
}

function drawListings(ctx, st, pw, ph){
  const items = st.data && st.data.listings;
  if (!items || !items.length || !st.showListings) return;
  const ts = st.chart.timeScale();
  const groups = new Map();
  const at = it => { const d = new Date(it.at * 1000), same = Math.floor(it.at / 86400) === Math.floor(it.time / 86400);
    return (same ? "" : `${d.getUTCDate()} ${MON[d.getUTCMonth()]} `) + `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`; };
  items.forEach(it => {
    const key = it.time + (it.upcoming ? "s" : "l");
    const g = groups.get(key) || {time: it.time, live: [], soon: []};
    if (it.upcoming) g.soon.push(`${it.ex.toUpperCase()} ${it.kind}` + (it.at ? ` ${at(it)}` : ""));
    else g.live.push(`${it.ex.toUpperCase()} ${it.kind}`);
    groups.set(key, g);
  });
  ctx.save();
  ctx.font = "500 9.5px JetBrains Mono, monospace";
  const boxes = [];
  [...groups.values()].sort((a, b) => a.time - b.time).forEach(g => {
    const x = ts.timeToCoordinate(g.time);
    if (x == null || x < 0 || x > pw) return;
    const upcoming = !g.live.length;
    const names = [...new Set(upcoming ? g.soon : g.live)];
    const col = upcoming ? "rgba(150,231,91,.28)" : "rgba(122,162,247,.4)";
    ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.setLineDash(upcoming ? [2,4] : [5,4]);
    ctx.beginPath(); ctx.moveTo(x + .5, 0); ctx.lineTo(x + .5, ph); ctx.stroke(); ctx.setLineDash([]);
    const label = (upcoming ? "Soon: " : "Listing: ") + names.slice(0, 3).join(", ") + (names.length > 3 ? ` +${names.length - 3}` : "");
    const w = ctx.measureText(label).width + 12;
    const bx = Math.min(Math.max(x - w / 2, 2), pw - w - 2);
    let y = ph - 18;
    while (boxes.some(b => y === b.y && bx < b.x + b.w + 6 && b.x < bx + w + 6) && y > 26) y -= 16;
    boxes.push({x: bx, y, w});
    ctx.fillStyle = "rgba(10,12,10,.8)";
    roundRect(ctx, bx, y, w, 14, 4); ctx.fill();
    ctx.fillStyle = upcoming ? "rgba(143,181,106,.8)" : "rgba(159,182,245,.75)";
    ctx.fillText(label, bx + 6, y + 10);
  });
  ctx.restore();
}

function movePanel(st, id, dir){
  const vis = st.panes.filter(p=>p.id!==0).map(p=>p.id), i = vis.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= vis.length) return;
  const other = vis[j], a = st.order.indexOf(id), b = st.order.indexOf(other);
  st.order[a] = other; st.order[b] = id;
  savePrefs(st); mount(true, false);
}
function paneAt(st, y){
  const ps = st.chart.panes(); let top = 0;
  for (let i = 0; i < ps.length; i++){ const h = ps[i].getHeight(); if (y >= top && y < top + h + 1) return i; top += h + 1; }
  return -1;
}

/* ---- select a drawing to delete it ---- */
function segDist(px0, py0, x1, y1, x2, y2){
  const dx = x2-x1, dy = y2-y1, L = dx*dx + dy*dy; let t = L ? ((px0-x1)*dx + (py0-y1)*dy) / L : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(px0 - (x1 + t*dx), py0 - (y1 + t*dy));
}
function itemAt(x, y){
  const st = S; if (!drawOn() || st.locked || st.hidden) return null;
  const pw = st.el.clientWidth - st.chart.priceScale("right").width();
  for (let i = st.items.length - 1; i >= 0; i--){
    const it = st.items[i], a = xy(it.a), b = it.b ? xy(it.b) : null;
    if (a.x == null || a.y == null) continue;
    if (it.type === "trend" && b && b.x != null && segDist(x, y, a.x, a.y, b.x, b.y) < 6) return {kind:"item", i};
    if (it.type === "ray" && x >= a.x - 6 && Math.abs(y - a.y) < 6) return {kind:"item", i};
    if ((it.type === "rect" || it.type === "fib") && b && b.x != null && x >= Math.min(a.x,b.x) - 4 && x <= Math.max(a.x,b.x) + 4 && y >= Math.min(a.y,b.y) - 4 && y <= Math.max(a.y,b.y) + 4) return {kind:"item", i};
    if (it.type === "text"){ const fs = it.fs || 12.5, h = Math.round(fs * 1.76); st.ctx.font = `500 ${fs}px Inter, system-ui, sans-serif`; const tw = st.ctx.measureText(it.text).width + 14; if (x >= a.x - 2 && x <= a.x + tw && y >= a.y - h + 5 && y <= a.y + 5) return {kind:"item", i}; }
    if (it.type === "arrow" && b && b.x != null && segDist(x, y, a.x, a.y, b.x, b.y) < 6) return {kind:"item", i};
    if (it.type === "range" && b && b.x != null && x >= Math.min(a.x,b.x) - 4 && x <= Math.max(a.x,b.x) + 4 && y >= Math.min(a.y,b.y) - 4 && y <= Math.max(a.y,b.y) + 4) return {kind:"item", i};
    if (it.type === "channel" && b && b.x != null){
      const {a2, b2} = chanPts(it);
      if (a2.x != null && (segDist(x, y, a.x, a.y, b.x, b.y) < 6 || segDist(x, y, a2.x, a2.y, b2.x, b2.y) < 6)) return {kind:"item", i};
    }
    if (it.type === "brush" && it.pts){
      for (let k = 1; k < it.pts.length; k++){ const p = xy(it.pts[k-1]), q = xy(it.pts[k]); if (p.x != null && q.x != null && segDist(x, y, p.x, p.y, q.x, q.y) < 6) return {kind:"item", i}; }
    }
    if (it.type === "long" || it.type === "short"){
      const x2 = st.chart.timeScale().logicalToCoordinate((it.a.t + it.w - t0of()) / stepOf()), yT = st.series.candle.priceToCoordinate(it.tp), yS = st.series.candle.priceToCoordinate(it.sl);
      if (x2 != null && yT != null && yS != null && x >= a.x && x <= x2 && y >= Math.min(yT, yS) - 10 && y <= Math.max(yT, yS) + 10) return {kind:"item", i};
    }
  }
  for (let i = st.hlines.length - 1; i >= 0; i--){
    const y0 = st.series.candle.priceToCoordinate(st.hlines[i].price);
    if (y0 != null && Math.abs(y - y0) < 6 && x <= pw) return {kind:"hline", i};
  }
  return null;
}
function selBox(st){
  const sel = st.sel; if (!sel) return null;
  if (sel.kind === "hline"){ const y0 = st.series.candle.priceToCoordinate(st.hlines[sel.i].price); return y0 == null ? null : {x: st.el.clientWidth - st.chart.priceScale("right").width() - 30, y: y0 - 26}; }
  const it = st.items[sel.i]; if (!it) return null;
  const pts = [xy(it.a)]; if (it.b) pts.push(xy(it.b));
  if (it.pts) it.pts.forEach((q, k)=>{ if (k % 4 === 0) pts.push(xy(q)); });
  if (it.type === "long" || it.type === "short"){
    pts.push({x: st.chart.timeScale().logicalToCoordinate((it.a.t + it.w - t0of()) / stepOf()), y: st.series.candle.priceToCoordinate(Math.max(it.tp, it.sl))});
  }
  const ok = pts.filter(p=>p.x!=null && p.y!=null); if (!ok.length) return null;
  return {x: Math.max(...ok.map(p=>p.x)) + 6, y: Math.min(...ok.map(p=>p.y)) - 28};
}
const STY_C = ["#5B8DEF","#96E75B","#F26D6D","#F2C94C","#E2E5E0","#8A9188"], STY_W = [1, 2, 3, 5, 8], STY_F = [12, 16, 22, 30, 40];
function selObj(st){ const s = st.sel; if (!s) return null; return s.kind === "hline" ? st.hlines[s.i] : st.items[s.i]; }
function placeDel(st){
  const btn = st.root.querySelector(".smc-del"), sty = st.root.querySelector(".smc-sty"), box = drawOn() ? selBox(st) : null;
  const o = box ? selObj(st) : null, styOk = o && !(o.type === "long" || o.type === "short" || o.type === "range");
  if (!box){ btn.classList.remove("on"); if (sty) sty.classList.remove("on"); return; }
  const pw = st.el.clientWidth - st.chart.priceScale("right").width();
  const bx = Math.max(4, Math.min(box.x, pw - 28)), by = Math.max(4, box.y);
  btn.style.left = (st.el.offsetLeft + bx) + "px";
  btn.style.top = (st.el.offsetTop + by) + "px";
  btn.classList.add("on");
  if (!sty) return;
  if (!styOk){ sty.classList.remove("on"); return; }
  const key = (st.sel.kind + st.sel.i) + "|" + (o.c || "") + "|" + (o.lw || "") + "|" + (o.fs || "");
  if (sty.dataset.k !== key){
    sty.dataset.k = key;
    const cur = o.c || (st.sel.kind === "hline" ? "#A2A79F" : o.type === "text" ? "#E2E5E0" : "#5B8DEF"), lw = o.lw || 0, fs = o.fs || 12.5;
    sty.innerHTML = STY_C.map(c=>`<b data-c="${c}" style="background:${c}"${c === cur ? ' class="on"' : ""}></b>`).join("") + `<i></i>` +
      (o.type === "text"
        ? STY_F.map(f=>`<em data-s="${f}"${f === fs ? ' class="on"' : ""} style="font:600 ${Math.round(8 + f*0.22)}px Inter,system-ui,sans-serif;color:#C9CEC6">A</em>`).join("")
        : STY_W.map(w=>`<em data-w="${w}"${w === lw ? ' class="on"' : ""}><span style="height:${w}px"></span></em>`).join(""));
  }
  sty.classList.add("on");
  const sw = sty.offsetWidth || 190;
  sty.style.left = (st.el.offsetLeft + Math.max(4, bx - sw - 6)) + "px";
  sty.style.top = (st.el.offsetTop + by) + "px";
}
function styClick(st, e){
  const o = selObj(st); if (!o) return;
  const c = e.target.closest("[data-c]"), w = e.target.closest("[data-w]"), f = e.target.closest("[data-s]");
  if (!c && !w && !f) return;
  e.stopPropagation();
  if (c) o.c = c.dataset.c;
  if (w) o.lw = +w.dataset.w;
  if (f) o.fs = +f.dataset.s;
  if (st.sel.kind === "hline" && o.line){ try { o.line.applyOptions({color:o.c || "#A2A79F", lineWidth:o.lw || 1}); } catch(err){} }
  saveDrawings(st); redraw();
}
(function(){                                                     // style bar look, once per page
  if (document.getElementById("smc-sty-css")) return;
  const css = document.createElement("style"); css.id = "smc-sty-css";
  css.textContent = ".smc-sty{position:absolute;z-index:6;display:none;align-items:center;gap:5px;padding:5px 7px;background:#0E110E;border:1px solid #2A302A;border-radius:7px;box-shadow:0 8px 22px -8px rgba(0,0,0,.8)}" +
    ".smc-sty.on{display:flex}.smc-sty b{width:15px;height:15px;border-radius:50%;cursor:pointer;border:2px solid transparent;box-sizing:border-box}" +
    ".smc-sty b.on{border-color:#E2E5E0}.smc-sty i{width:1px;height:16px;background:#2A302A;margin:0 2px}" +
    ".smc-sty em{width:22px;height:18px;display:flex;align-items:center;justify-content:center;cursor:pointer;border-radius:4px}" +
    ".smc-sty em span{display:block;width:14px;background:#C9CEC6;border-radius:1px}.smc-sty em.on,.smc-sty em:hover{background:#1B201B}" +
    ".smc-tools button[data-m].on{color:#96E75B}" +
    ".smc-fly{position:fixed;z-index:60;display:none;flex-direction:column;padding:5px;background:#0E110E;border:1px solid #2A302A;border-radius:8px;box-shadow:0 12px 30px -10px rgba(0,0,0,.85)}" +
    ".smc-fly.on{display:flex}.smc-fly button{display:flex;align-items:center;gap:10px;width:auto;height:34px;padding:0 14px 0 8px;background:transparent;border:0;border-radius:5px;color:#C9CEC6;cursor:pointer;font:500 12.5px Inter,system-ui,sans-serif;white-space:nowrap;text-align:left}" +
    ".smc-fly button svg{width:18px;height:18px;flex:none}.smc-fly button:hover{background:#171C17;color:#E2E5E0}.smc-fly button.on{color:#96E75B}" +
    ".smc-tools .gtri{position:absolute;right:3px;bottom:3px;width:0;height:0;border-left:4px solid transparent;border-bottom:4px solid currentColor;opacity:.55}" +
    ".smc-tools button[data-m=lock].on,.smc-tools button[data-m=eye].on{color:#F2C94C}" +
    ".smc-tin{position:absolute;z-index:7;min-width:140px;padding:3px 7px;font:500 12.5px Inter,system-ui,sans-serif;color:#F2F5F2;" +
    "background:rgba(11,13,11,.96);border:1px solid #5B8DEF;border-radius:5px;outline:none;box-shadow:0 6px 18px -6px rgba(0,0,0,.8)}";
  document.head.appendChild(css);
})();
function deleteSelected(st){
  const sel = st.sel; if (!sel) return;
  if (sel.kind === "hline"){ const h = st.hlines[sel.i]; try { if (h && h.line) st.series.candle.removePriceLine(h.line); } catch(e){} st.hlines.splice(sel.i, 1); }
  else st.items.splice(sel.i, 1);
  st.sel = null; st.hoverHit = null; st.hoverKey = "";
  saveDrawings(st); redraw();
}

/* ---- PNG of the whole chart: panes, scales, drawings, panel values ---- */
const PNG_W = 1600, PNG_H = 900, PNG_PAD = 16, PNG_HEAD = 40, PNG_FOOT = 30;
const nextFrame = () => new Promise(r => requestAnimationFrame(() => r()));
async function savePng(st){
  if (!st.chart) return;
  const el = st.el, box = st.box;
  const cw = PNG_W - PNG_PAD*2, ch = PNG_H - PNG_HEAD - PNG_FOOT;
  const lockedOn = st.locked ? [...st.ind].filter(i => LOCK_IDS.includes(i)) : [];   // guests: no locked panels in the picture
  if (lockedOn.length){ lockedOn.forEach(i => st.ind.delete(i)); if (LOCK_IDS.includes(st.only)) st.only = null; mount(true, false); await nextFrame(); await nextFrame(); }
  const cover = document.createElement("div"); cover.className = "smc-pngcover"; cover.textContent = "rendering png";
  box.appendChild(cover);
  const prev = {w: el.style.width, h: el.style.height, r: el.style.right, b: el.style.bottom};
  box.classList.add("smc-pngmode");
  el.style.right = "auto"; el.style.bottom = "auto"; el.style.width = cw + "px"; el.style.height = ch + "px";
  st.chart.resize(cw, ch, true);
  await nextFrame(); await nextFrame(); await new Promise(r => setTimeout(r, 80));
  st.lastKey = ""; redraw(); await nextFrame(); await nextFrame();
  let blob;
  try {
    const shot = st.chart.takeScreenshot();
    const k = shot.width / cw, scale = 2;                                  // output at 2x: 3200x1800
    const cv = document.createElement("canvas"); cv.width = PNG_W * scale; cv.height = PNG_H * scale;
    const c = cv.getContext("2d");
    c.fillStyle = "#070807"; c.fillRect(0, 0, cv.width, cv.height);
    c.save(); c.scale(scale, scale);
    c.drawImage(shot, 0, 0, shot.width, shot.height, PNG_PAD, PNG_HEAD, cw, ch);
    c.drawImage(st.cv, 0, 0, st.cv.width, st.cv.height, PNG_PAD, PNG_HEAD, cw, st.cv.height * (cw / st.cv.width));
    c.font = "800 18px JetBrains Mono, monospace"; c.fillStyle = "#E2E5E0";
    c.fillText(st.sym, PNG_PAD, 27);
    const symW = c.measureText(st.sym).width;
    c.font = "600 13px JetBrains Mono, monospace"; c.fillStyle = "#A2A79F";
    const pxEl = document.querySelector(st.opts.headSel || ""), priceTxt = pxEl ? pxEl.textContent.replace(/\s+/g, " ").trim() : "";
    c.fillText(`${st.tf.toUpperCase()}   ${priceTxt}`, PNG_PAD + symW + 14, 26);
    c.textAlign = "right"; c.fillStyle = "#656B63"; c.font = "12px JetBrains Mono, monospace";
    c.fillText(st.when.textContent, PNG_W - PNG_PAD, 26); c.textAlign = "left";
    const tops = []; let y = 0; st.chart.panes().forEach(pn=>{ tops.push(y); y += pn.getHeight() + 1; });
    [...st.labs.children].forEach((lab, i)=>{
      const t = tops[i]; if (t == null) return;
      const title = [...lab.querySelectorAll(".row > span")].map(sp=>sp.textContent.trim()).filter(Boolean).join("   ");
      const vals = lab.querySelector(".vals").textContent.trim();
      c.font = "11px JetBrains Mono, monospace"; c.fillStyle = "rgba(7,8,7,.82)";
      const w = Math.max(c.measureText(title).width, c.measureText(vals).width) + 12;
      c.fillRect(PNG_PAD + 4, PNG_HEAD + t + 4, w, 32);
      c.fillStyle = "#656B63"; c.fillText(title, PNG_PAD + 10, PNG_HEAD + t + 17);
      c.fillStyle = "#C9CEC6"; c.fillText(vals, PNG_PAD + 10, PNG_HEAD + t + 31);
    });
    c.font = "12px JetBrains Mono, monospace"; c.fillStyle = "#656B63";
    c.fillText("pumpglass.com/charts", PNG_PAD, PNG_H - 10);
    c.textAlign = "right"; c.fillText("Not financial advice", PNG_W - PNG_PAD, PNG_H - 10); c.textAlign = "left";
    c.restore();
    blob = await new Promise(r=>cv.toBlob(r, "image/png"));
  } finally {
    el.style.width = prev.w; el.style.height = prev.h; el.style.right = prev.r; el.style.bottom = prev.b;
    box.classList.remove("smc-pngmode");
    st.chart.resize(el.clientWidth, el.clientHeight, true);
    cover.remove(); st.lastKey = ""; redraw();
    if (lockedOn.length){ lockedOn.forEach(i => st.ind.add(i)); mount(true, false); }
  }
  if (!blob) return;
  const name = `pumpglass-${st.sym}-${st.tf}-${new Date().toISOString().slice(0,16).replace(/[-:T]/g,"")}.png`;
  const file = new File([blob], name, {type:"image/png"});
  if (mobileQ() && navigator.canShare && navigator.canShare({files:[file]})){
    try { await navigator.share({files:[file], title:`${st.sym} chart`}); return; } catch(e){ if (e.name === "AbortError") return; }
  }
  const u = URL.createObjectURL(blob), aEl = document.createElement("a");
  aEl.href = u; aEl.download = name; document.body.appendChild(aEl); aEl.click(); aEl.remove(); setTimeout(()=>URL.revokeObjectURL(u), 5000);
}

/* ---------------- ui events ---------------- */
function fsOpen(){ const st = S; if (!st) return; st.box.classList.add("fs"); document.body.classList.add("smc-noscroll");
  try { if (st.box.requestFullscreen && !mobileQ()) st.box.requestFullscreen().catch(()=>{}); } catch(e){} setTimeout(redraw, 80); }
function fsClose(){ const st = S; if (!st) return; st.box.classList.remove("fs"); document.body.classList.remove("smc-noscroll");
  try { if (document.fullscreenElement) document.exitFullscreen().catch(()=>{}); } catch(e){} setTimeout(redraw, 80); }

function setIndicator(st, id, on){
  if (on) st.ind.add(id); else st.ind.delete(id);
  if (!on && st.only === id) st.only = null;
  savePrefs(st);
  if (!st.res || !window.LightweightCharts) return;
  const pd = PANELS.find(p=>p.id===id);
  if (on && pd && pd.funding && !st.funding){
    loadFunding(st).then(()=>{ if (st === S){ mount(true, false); startLive(st); } });
    return;
  }
  if (on && pd && pd.flows && !st.flows){
    loadFlows(st).then(()=>{ if (st === S){ mount(true, false); startLive(st); } });
    return;
  }
  mount(true, false);
}
function bindEntryToggle(st){
  const row = st.labs.querySelector('.smc-lab[data-p="0"] .row'); if (!row) return;
  const x = row.querySelector(".ent-x"), a = row.querySelector(".ent-add");
  if (x) x.addEventListener("click", e=>{ e.stopPropagation(); setEntries(st, false); });
  if (a) a.addEventListener("click", e=>{ e.stopPropagation(); setEntries(st, true); });
}
function setEntries(st, on){
  if (on && st.locked && !ENT_FREE){ location.href = proUrl(); return; }
  st.entries = on; savePrefs(st);
  if (st.series.le){ st.series.le.applyOptions({visible:on}); st.series.se.applyOptions({visible:on}); }
  const lab = st.labs.querySelector('.smc-lab[data-p="0"] .row');
  if (lab){ lab.innerHTML = PANELS.find(x=>x.id===0).title(st.sym); bindEntryToggle(st); }
  const eb = st.root.querySelector('[data-a="entries"]'); if (eb) eb.classList.toggle("on", on);
  const ec = st.root.querySelector('.smc-indmenu input[data-e="entries"]'); if (ec) ec.checked = on;
  showValues(st.hoverTime);
}

function bindUi(){
  const st = S, root = st.root;
  root.querySelectorAll(".smc-seg").forEach(seg=>seg.addEventListener("click", e=>{
    const x = e.target.closest("span[data-v]"); if (!x) return;
    seg.querySelectorAll("span[data-v]").forEach(y=>y.classList.remove("on")); x.classList.add("on");
    if (seg.dataset.g === "tf"){ stopLive(st); st.tf = x.dataset.v; st.ruler = null; st.pending = null; st.sel = null; st.hlines.forEach(h=>h.line=null); savePrefs(st); load(false); }
    else { st.style = x.dataset.v; savePrefs(st); if (st.series.candle) st.series.candle.applyOptions(CSTYLE[st.style]); }
  }));
  root.querySelector('[data-a="fs"]').addEventListener("click", fsOpen);
  // share: copy the link or hand it to X or Telegram, the page carries its own preview card
  const shb = root.querySelector('[data-a="share"]');
  if (shb){
    const menu = root.querySelector(".smc-sharemenu");
    const shareText = () => {
      const sym = st.sym || "", base = sym.replace(/USDT$/, "");
      const last = a => (Array.isArray(a) && a.length) ? a[a.length - 1].value : null;
      const w = last(st.data && st.data.wl), cr = last(st.data && st.data.cr);
      const bits = [];
      if (w != null && isFinite(w)) bits.push(`whales ${Math.round(w)}% long`);
      if (cr != null && isFinite(cr)) bits.push(`crowd ${Math.round(cr)}% long`);
      return bits.length ? `${base}: ${bits.join(", ")}` : `${base} on PumpGlass`;
    };
    const url = () => location.origin + location.pathname;
    const close = () => { menu.classList.remove("open"); shb.classList.remove("on"); };
    shb.addEventListener("click", async e=>{
      e.stopPropagation();
      if (navigator.share && matchMedia("(max-width:760px)").matches){
        try { await navigator.share({title:"PumpGlass", text:shareText(), url:url()}); } catch(err){}
        return;
      }
      menu.classList.toggle("open"); shb.classList.toggle("on", menu.classList.contains("open"));
    });
    menu.addEventListener("click", async e=>{
      e.stopPropagation();
      const b = e.target.closest("[data-sh]"); if (!b) return;
      const u = url(), t = shareText();
      if (b.dataset.sh === "copy"){
        try { await navigator.clipboard.writeText(u); b.textContent = "Link copied"; setTimeout(()=>{ b.textContent = "Copy link"; }, 1400); } catch(err){}
        return;
      }
      const to = b.dataset.sh === "x"
        ? `https://twitter.com/intent/tweet?text=${encodeURIComponent(t)}&url=${encodeURIComponent(u)}`
        : `https://t.me/share/url?url=${encodeURIComponent(u)}&text=${encodeURIComponent(t)}`;
      window.open(to, "_blank", "noopener"); close();
    });
    document.addEventListener("click", close);
  }
  const pb = root.querySelector('[data-a="png"]');
  if (pb) pb.addEventListener("click", async ()=>{ pb.disabled = true; try { await savePng(st); } catch(e){} pb.disabled = false; });
  root.querySelector(".smc-del").addEventListener("click", e=>{ e.stopPropagation(); deleteSelected(st); });
  const sty = root.querySelector(".smc-sty");
  if (sty){ sty.addEventListener("pointerdown", e=>e.stopPropagation()); sty.addEventListener("click", e=>styClick(st, e)); }
  const mg = root.querySelector('.smc-tools button[data-m="magnet"]');
  if (mg){ try { st.magnet = localStorage.getItem("pg_magnet") === "1"; } catch(e){} mg.classList.toggle("on", !!st.magnet);
    mg.addEventListener("click", ()=>{ st.magnet = !st.magnet; mg.classList.toggle("on", st.magnet); try { localStorage.setItem("pg_magnet", st.magnet ? "1" : "0"); } catch(e){} }); }
  const ob = root.querySelector('[data-a="opens"]');
  if (ob) ob.addEventListener("click", ()=>{ const on = !st.ind.has(4); ob.classList.toggle("on", on); setIndicator(st, 4, on); });
  const eb = root.querySelector('[data-a="entries"]');
  if (eb) eb.addEventListener("click", ()=>setEntries(st, !st.entries));
  const ib = root.querySelector('[data-a="ind"]');
  if (ib){
    const menu = root.querySelector(".smc-indmenu");
    ib.addEventListener("click", e=>{ e.stopPropagation(); menu.classList.toggle("open"); ib.classList.toggle("on", menu.classList.contains("open")); });
    menu.addEventListener("click", e=>e.stopPropagation());
    document.addEventListener("click", ()=>{ menu.classList.remove("open"); ib.classList.remove("on"); });
    menu.querySelectorAll("input[data-i]").forEach(c=>c.addEventListener("change", ()=>setIndicator(st, +c.dataset.i, c.checked)));
    const ec = menu.querySelector('input[data-e="entries"]'); if (ec) ec.addEventListener("change", ()=>setEntries(st, ec.checked));
    const lc = menu.querySelector('input[data-e="listings"]');
    if (lc) lc.addEventListener("change", ()=>{ st.showListings = lc.checked; savePrefs(st); redraw(); });
  }
  const order = ["mono", "hollow", "solid"], sb = root.querySelector('[data-a="style"]');
  sb.addEventListener("click", ()=>{
    st.style = order[(order.indexOf(st.style) + 1) % order.length]; sb.textContent = st.style.toUpperCase(); savePrefs(st);
    root.querySelectorAll('.smc-seg[data-g="style"] span').forEach(y=>y.classList.toggle("on", y.dataset.v===st.style));
    if (st.series.candle) st.series.candle.applyOptions(CSTYLE[st.style]);
  });
  const tools = root.querySelector(".smc-tools"), db = root.querySelector('[data-a="draw"]');
  db.addEventListener("click", ()=>{ tools.classList.toggle("open"); db.classList.toggle("on", tools.classList.contains("open")); });
  tools.addEventListener("click", e=>{ if (e.target.closest("button[data-t]:not(.gbtn)") && mobileQ()){ tools.classList.remove("open"); db.classList.remove("on"); } });
  const fly = root.querySelector(".smc-fly");
  const flyClose = () => { fly.classList.remove("on"); fly.dataset.g = ""; };
  tools.querySelectorAll("button.gbtn").forEach(gb=>gb.addEventListener("click", e=>{
    e.stopPropagation();
    const g = gb.dataset.g; if (fly.dataset.g === g){ flyClose(); return; }
    const list = GROUPS.find(x=>x[0] === g)[1], r = gb.getBoundingClientRect();
    fly.innerHTML = list.map(k=>`<button data-t="${k}"${k === st.tool ? ' class="on"' : ""}>${ICON[k]}<span>${TIP[k]}</span></button>`).join("");
    fly.style.left = (r.right + 6) + "px"; fly.style.top = r.top + "px"; fly.dataset.g = g; fly.classList.add("on");
  }));
  fly.addEventListener("click", e=>{
    const b = e.target.closest("button[data-t]"); if (!b) return; e.stopPropagation();
    const g = fly.dataset.g, k = b.dataset.t, gb = tools.querySelector(`button.gbtn[data-g="${g}"]`);
    if (gb){ gb.dataset.t = k; gb.dataset.tip = TIP[k]; gb.innerHTML = ICON[k] + '<i class="gtri"></i>'; }
    try { localStorage.setItem("pg_grp_" + g, k); } catch(err){}
    flyClose(); setTool(k);
    if (mobileQ()){ tools.classList.remove("open"); db.classList.remove("on"); }
  });
  document.addEventListener("click", e=>{ if (!e.target.closest(".smc-fly") && !e.target.closest("button.gbtn")) flyClose(); });
  const lk = tools.querySelector('button[data-m="lock"]'), ey = tools.querySelector('button[data-m="eye"]'), ud = tools.querySelector('button[data-m="undo"]');
  if (lk){ lk.classList.toggle("on", !!st.locked); lk.addEventListener("click", ()=>setLocked(st, !st.locked)); }
  if (ey){ ey.classList.toggle("on", !!st.hidden); ey.addEventListener("click", ()=>setHidden(st, !st.hidden)); }
  if (ud) ud.addEventListener("click", ()=>undoDraw(st));
  root.querySelector('[data-a="fsclose"]').addEventListener("click", fsClose);
  root.querySelectorAll(".smc-tools button[data-t]").forEach(x=>x.addEventListener("click", ()=>setTool(x.dataset.t)));
  const el = st.el;
  const local = e => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  el.addEventListener("pointerenter", ()=> st.hover = true);
  el.addEventListener("pointerleave", ()=> { st.hover = false; if (st.hoverHit){ st.hoverHit = null; redraw(); } });
  el.addEventListener("pointermove", e=>{
    const [x, y] = local(e);
    if (st.brush){
      const lp = st.brushXY; if (Math.hypot(x - lp[0], y - lp[1]) >= 3){ const q = ptXY(x, y, true); if (q){ st.brush.pts.push(q); st.brushXY = [x, y]; redraw(); } }
      return;
    }
    if (st.drag){ dragTo(st.drag, x, y); redraw(); return; }
    st.cursor = ptXY(x, y);
    if (st.tool === "cursor"){ const h = hitTest(x, y); const k = h ? h.i+":"+h.k : ""; if (k !== (st.hoverKey || "")){ st.hoverKey = k; st.hoverHit = h; el.style.cursor = h ? "grab" : ""; redraw(); } }
    if (st.pending) redraw();
  });
  /* capture phase: grabbing a drawing handle must not scroll the chart */
  el.addEventListener("pointerdown", e=>{
    const [x, y] = local(e);
    if (st.tool === "brush" && drawOn()){
      const q = ptXY(x, y); if (!q) return;
      e.stopPropagation(); e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch(err){}
      st.brush = {type:"brush", a:q, pts:[q]}; st.brushXY = [x, y]; return;
    }
    if (st.tool === "cursor"){
      const h = hitTest(x, y);
      if (h){ e.stopPropagation(); e.preventDefault(); st.drag = h; try { el.setPointerCapture(e.pointerId); } catch(err){} el.style.cursor = "grabbing"; return; }
      const it2 = itemAt(x, y), q0 = ptXY(x, y, true);
      if (it2 && q0){
        const sel = st.sel && st.sel.kind === it2.kind && st.sel.i === it2.i;
        let d = null;
        if (it2.kind === "hline" && sel) d = {i:it2.i, k:"hl"};
        else if (it2.kind === "item"){
          const t2 = st.items[it2.i].type;
          if (["trend","ray","text","arrow","brush"].includes(t2) || (["rect","fib","channel","range"].includes(t2) && sel))
            d = {i:it2.i, k:"body", q0, a0:{...st.items[it2.i].a}, b0: st.items[it2.i].b ? {...st.items[it2.i].b} : null,
                 pts0: st.items[it2.i].pts ? st.items[it2.i].pts.map(o=>({...o})) : null};
        }
        if (d){ d.x0 = e.clientX; d.y0 = e.clientY; d.hit = it2; e.stopPropagation(); e.preventDefault(); st.drag = d; try { el.setPointerCapture(e.pointerId); } catch(err){} el.style.cursor = "grabbing"; return; }
      }
    }
    st.down = {x:e.clientX, y:e.clientY};
  }, true);
  el.addEventListener("pointerup", e=>{
    if (st.brush){
      const b = st.brush; st.brush = null; try { el.releasePointerCapture(e.pointerId); } catch(err){}
      if (b.pts.length > 1){ st.items.push(b); saveDrawings(st); }
      setTool("cursor"); return;
    }
    if (st.drag){
      const d = st.drag; st.drag = null; el.style.cursor = ""; try { el.releasePointerCapture(e.pointerId); } catch(err){}
      if (d.hit && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 4) st.sel = d.hit;   // a click on a drawing selects it
      saveDrawings(st); redraw(); return;
    }
    if (!st.down) return; const moved = Math.hypot(e.clientX-st.down.x, e.clientY-st.down.y); st.down = null;
    if (moved > 5) return;
    const [x, y] = local(e);
    if (e.shiftKey && !st.pending && drawOn()){                 // Shift + click: measure from here
      st.ruler = null; st.shiftRuler = true; st.pending = {mode:"ruler", a:ptXY(x, y)}; redraw(); return;
    }
    if (st.tool === "cursor" && !st.pending && !st.shiftRuler){
      const hit = itemAt(x, y);
      if (hit || st.sel){ st.sel = hit; redraw(); if (hit) return; }
    }
    click(ptXY(x, y));
  }, true);
  el.addEventListener("dblclick", e=>{
    if (st.tool !== "cursor" || !st.chart) return;
    const [x, y] = local(e);
    if (x > st.el.clientWidth - st.chart.priceScale("right").width()) return;      // price scale double click resets scale
    const hitD = itemAt(x, y);
    if (hitD){ if (hitD.kind === "item" && st.items[hitD.i].type === "text") textInput(st, st.items[hitD.i].a, hitD.i); return; }   // double click a text to edit it
    const i = paneAt(st, y); if (i < 0 || !st.panes[i]) return;
    const id = st.panes[i].id;
    st.only = st.only === id ? null : (st.only == null ? id : null);
    mount(true, false);
  });
}
addEventListener("keydown", e=>{
  const st = S; if (!st) return;
  if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === "z" || e.key === "Z" || e.key === "я" || e.key === "Я")){ undoDraw(st); e.preventDefault(); return; }
  if ((e.key === "Delete" || e.key === "Backspace") && (st.sel || st.hoverHit)){ if (!st.sel) st.sel = {kind:"item", i:st.hoverHit.i}; deleteSelected(st); e.preventDefault(); }
  if (e.key === "Escape"){ st.pending = null; st.ruler = null; st.shiftRuler = false; if (st.box.classList.contains("fs")) fsClose(); setTool("cursor"); }
});
document.addEventListener("fullscreenchange", ()=>{ if (S && !document.fullscreenElement && S.box.classList.contains("fs")) fsClose(); });
addEventListener("resize", redraw);
setInterval(()=>{ if (S && (S.items.length || S.ruler || S.pending)) redraw(); }, 250);

/* tap to open hints: phones do not focus plain elements on tap, so open them by class */
document.addEventListener("click", e=>{
  const t = e.target.closest && e.target.closest(".ptip");
  document.querySelectorAll(".ptip.open").forEach(x=>{ if (x !== t) x.classList.remove("open"); });
  if (t){ e.preventDefault(); e.stopPropagation(); t.classList.toggle("open"); }
}, true);
window.SMChart = {open, close};
})();
