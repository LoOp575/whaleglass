(function(){
"use strict";

/* ================= utils ================= */
const API = "/smart-money/api";
// language prefix of the address (/ru/..., /de/...): routes are read without it and kept on navigation
const LANG_RE = /^\/(?:ru|tr|vi|es|id|de|fr|ko|ja|pt|ar)(?=\/|$)/;
const LP = (location.pathname.match(LANG_RE) || [""])[0];
const curPath = () => location.pathname.replace(LANG_RE, "") || "/";
// interface texts in the page language: the server puts the dictionary into the page, English is the key and the fallback
const TR = window.PG_T || {};
const tt = (s, v) => { let x = TR[s] || s; if (v) for (const k in v) x = x.split("{" + k + "}").join(v[k]); return x; };
const PG_DATE = window.PG_LANG && window.PG_LANG !== "en" ? new Intl.DateTimeFormat(window.PG_LANG + "-u-nu-latn", {day:"numeric", month:"short", timeZone:"UTC"}) : null;
const phraseT = s => { let m;
  if ((m = /^Most (whales|smart traders) are (long|short), (\d+)% of them in profit$/.exec(s))) return tt(`Most ${m[1]} are ${m[2]}, {p}% of them in profit`, {p: m[3]});
  if ((m = /^(Whales|Smart traders) are split, (\d+)% long$/.exec(s))) return tt(`${m[1]} are split, {p}% long`, {p: m[2]});
  return tt(s); };
const $ = id => document.getElementById(id);
const mobile = matchMedia("(max-width:640px)").matches;
const REDUCE = matchMedia("(prefers-reduced-motion: reduce)").matches;
const GLYPHS = "0123456789#%$@&█▓▒░<>/\\";
const rnd = n => Math.floor(Math.random()*n);
const pad = n => String(n).padStart(2,"0");
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const LOGO = '<img src="/static/brand/logo-180.png" alt="" aria-hidden="true">';
const SHOT = new URLSearchParams(location.search).get("shot") === "1";
if (SHOT) document.body.classList.add("shot-mode");

const bar = (p, w) => { if (p==null) return "░".repeat(w); const f = Math.round(Math.max(0,Math.min(100,p))/100*w); return "█".repeat(f)+"░".repeat(w-f); };
function fPrice(p){
  if (p==null) return "-";
  if (p>=1000) return p.toLocaleString("en-US",{maximumFractionDigits:1});
  if (p>=1) return p.toFixed(p>=100?2:4);
  return String(Number(p.toPrecision(4)));
}
function fUsd(v, signed){
  if (v==null) return "-";
  const s = v<0 ? "-" : (signed ? "+" : ""), a = Math.abs(v);
  if (a>=1e9) return s+"$"+(a/1e9).toFixed(2)+"B";
  if (a>=1e6) return s+"$"+(a/1e6).toFixed(2)+"M";
  if (a>=1e3) return s+"$"+Math.round(a/1e3)+"K";
  return s+"$"+Math.round(a);
}
const fPct = v => v==null ? "-" : Math.round(v)+"%";
const sPct = v => v==null ? "-" : (v>0?"+":"")+v.toFixed(1)+"%";
const dstr = t => { const d = new Date(t*1000); return PG_DATE ? PG_DATE.format(d) : `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };
const tstr = t => { const d = new Date(t*1000); return `${dstr(t)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
const hm = t => { const d = new Date(t*1000); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };

async function api(path){
  const r = await fetch(API + path, {headers:{Accept:"application/json"}});
  let j = null; try { j = await r.json(); } catch(e) {}
  if (!r.ok) throw new Error((j && j.error) || `Request failed (${r.status})`);
  return j;
}

/* matrix style decode: characters rain through katakana and digits, then lock in from left to right */
const MX = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789";
function scramble(el, dur){
  if (REDUCE || SHOT) return;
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
document.querySelectorAll("[data-logo]").forEach(el => el.innerHTML = LOGO + el.textContent);

/* ================= board ================= */
const tbl = $("tbl");
let board = null, lastSnap = null, limit = 20;
const PAGE = 20;
let preset = "gap";
const PRESETS = {
  gap: {key:"gap", dir:-1, short:false},
  wl:  {key:"wl",  dir:-1, short:false},
  ws:  {key:"wl",  dir:1,  short:true},     // lowest long share = most short
  chg: {key:"chg", dir:-1, short:false, abs:true},
  pnlL:{key:"pnlL", dir:-1, short:false},   // whale longs, biggest profit first
  pnlS:{key:"pnlS", dir:-1, short:true},    // whale shorts, biggest profit first
};
const inv = (v, sh) => v==null ? null : (sh ? Math.round((100 - v)*10)/10 : v);

function sorted(){
  const p = PRESETS[preset];
  return board.rows.filter(r => (r.wusd || 0) >= 100000 && r.cr != null).sort((a,b)=>{   // ratings: whales hold $100K+ and crowd data exists
    let va = a[p.key], vb = b[p.key];
    if (p.abs){ va = va==null?null:Math.abs(va); vb = vb==null?null:Math.abs(vb); }
    if (va==null && vb==null) return 0;
    if (va==null) return 1;
    if (vb==null) return -1;
    return p.dir === -1 ? vb - va : va - vb;
  });
}
function renderBoard(decrypt){
  if (!board) return;
  const sh = PRESETS[preset].short;
  const rows = sorted(), list = rows.slice(0, limit);
  const bw = mobile ? 6 : 10, side = sh ? "short" : "long";
  const tip = t => `<span class="thtip" tabindex="0" data-tip="${t}">i</span>`;
  const sd = tt(side), od = tt(sh ? "long" : "short");
  tbl.innerHTML = `<tr><th>${tt("Token")}</th>` +
    `<th>${tt("Whales {side}", {side: sd})} ${tip(tt("The largest and most profitable traders. The figure is the share of their open positions that is {side}; the rest is {other}, so 56% {side} means 44% {other}.", {side: sd, other: od}))}</th>` +
    `<th>${tt("Crowd {side}", {side: sd})}</th>` +
    `<th>${tt("Gap")} ${tip(tt("How far whales stand from the crowd: whales {side} minus crowd {side}, in percentage points.", {side: sd}))}</th><th>${tt("Smart {side}", {side: sd})} ${tip(tt("Profitable traders with smaller positions than whales. The figure is the share of open positions that is {side}; the rest is {other}.", {side: sd, other: od}))}</th>` +
    `<th class="hm">${tt("PnL long")} ${tip(tt("Unrealized profit or loss of all long whale positions on this token, at the current price."))}</th>` +
    `<th class="hm">${tt("PnL short")}</th>` +
    `<th>${tt("Whales 24h ago")}</th><th>${tt("Price")}</th><th>24h</th></tr>` +
    list.map(x => {
      const f = x.basis === "smart", w = inv(x.wl, sh), c = inv(x.cr, sh);
      return `<tr data-open="${esc(x.s)}">
        <td class="w">${esc(x.s)}</td>
        <td><span class="w${f?" few":""}">${fPct(w)}${f?"*":""}</span> <span class="mb"><u style="width:${Math.max(0,Math.min(100,w==null?0:w)).toFixed(0)}%"></u></span></td>
        <td><span class="w">${fPct(c)}</span> <span class="mb"><u style="width:${Math.max(0,Math.min(100,c==null?0:c)).toFixed(0)}%"></u></span></td>
        <td class="w">${x.gap==null?"-":Math.round(x.gap)}</td>
        <td>${fPct(inv(x.sl, sh))}</td>
        <td class="hm ${x.pnlL==null?"na":x.pnlL<0?"short":"long"}">${x.pnlL==null?"-":fUsd(x.pnlL, true)}</td>
        <td class="hm ${x.pnlS==null?"na":x.pnlS<0?"short":"long"}">${x.pnlS==null?"-":fUsd(x.pnlS, true)}</td>
        <td class="dimc">${fPct(inv(x.wl24, sh))}</td>
        <td>${fPrice(x.p)}</td>
        <td class="${x.ch==null?"na":x.ch<0?"short":"long"}">${x.ch==null?"-":sPct(x.ch)}</td></tr>`;
    }).join("");
  const left = rows.length - list.length;
  $("more").hidden = left <= 0;
  $("more").textContent = `Show ${Math.min(PAGE, left)} more`;
  if (decrypt) decryptTable();
}
function decryptTable(){
  [...tbl.querySelectorAll("tr[data-open]")].slice(0, 20).forEach((tr,row)=>{
    tr.querySelectorAll("td, td span.w").forEach(el=>{
      if (el.tagName==="TD" && el.children.length) return;
      setTimeout(()=>scramble(el, 420+rnd(240)), row*45);
    });
  });
}
const nf = v => v==null ? "-" : v.toLocaleString("en-US");

/* ---- ALL TOKENS strip: changes every 10s, tap to see the next group ---- */
const Agg = {groups:[], i:0, timer:null, paused:false};
const AGG_SEC = 10;
function aggGroups(m){
  return [
    {l:tt("Whale positions"),       n:nf(m.whale_positions),          sub:tt("{a} long / {b} short", {a: nf(m.whale_long), b: nf(m.whale_short)})},
    {l:tt("Whales long by volume"), n:fPct(m.whales_long_pct),        sub:tt("{a} long / {b} short", {a: fUsd(m.whale_long_usd), b: fUsd(m.whale_short_usd)})},
    {l:tt("Long whales in profit"), n:fPct(m.long_whales_profit_pct), sub:tt("short whales in profit {p}", {p: fPct(m.short_whales_profit_pct)})},
    {l:tt("Smart money positions"), n:nf(m.smart_positions),          sub:tt("{a} open, {p} long", {a: fUsd(m.smart_usd), p: fPct(m.smart_long_pct)})},
  ];
}
function aggShow(i, animate){
  const g = Agg.groups[i], body = $("agg-body"); if (!g || !body) return;
  Agg.i = i;
  body.innerHTML = `<span class="row"><span class="l${animate?" fade":""}">${g.l}</span><b class="n">${g.n}</b></span><span class="sub${animate?" fade":""}">${esc(g.sub)}</span>`;
  if (animate) body.querySelectorAll(".n").forEach(el=>scramble(el, 520));
  const c = $("agg-dots"); if (c) c.innerHTML = `<span class="agg-count">${i+1}/${Agg.groups.length}</span>`;
}
function aggRestart(){
  clearInterval(Agg.timer);
  Agg.timer = setInterval(()=>{ if (!Agg.paused && Agg.groups.length) aggShow((Agg.i+1) % Agg.groups.length, true); }, AGG_SEC*1000);
}
function renderMarket(meta){
  const m = meta.market; if (!m || !$("agg-body")) return;
  if (document.body.classList.contains("file")) return;     // the token page shows token data only
  const first = !Agg.groups.length;
  Agg.groups = aggGroups(m);
  aggShow(first ? 0 : Agg.i, first);
  if (!Agg.timer) aggRestart();
}
(function aggEvents(){
  const el = $("agg"); if (!el) return;
  el.addEventListener("mouseenter", ()=>Agg.paused = true);
  el.addEventListener("mouseleave", ()=>Agg.paused = false);
  el.addEventListener("click", ()=>{ if (Agg.groups.length){ aggShow((Agg.i+1) % Agg.groups.length, true); aggRestart(); } });
})();

async function loadBoard(){
  try {
    board = await api("/board");
    const snapChanged = board.meta.snapshot !== lastSnap;
    lastSnap = board.meta.snapshot;
    renderMarket(board.meta);
    if (!board.rows.length) { tbl.innerHTML = `<tr><td class="loading">${tt("collecting first scans")}</td></tr>`; return; }
    renderBoard(snapChanged);
  } catch(e) {
    if (!board) tbl.innerHTML = `<tr><td><div class="errbox">${tt("Could not load positions.")} ${esc(e.message)}</div></td></tr>`;
  }
}
document.querySelectorAll("#tabs span").forEach(f=>f.addEventListener("click",()=>{
  document.querySelectorAll("#tabs span").forEach(x=>x.classList.remove("on"));
  const same = preset === f.dataset.sort;
  f.classList.add("on");
  if (same && /^pnl/.test(f.dataset.sort)){
    PRESETS[preset].dir = -PRESETS[preset].dir;
    f.dataset.flip = PRESETS[preset].dir === 1 ? "1" : "";
  } else {
    preset = f.dataset.sort;
    if (/^pnl/.test(preset)){ PRESETS[preset].dir = -1; f.dataset.flip = ""; }
  }
  limit = PAGE; renderBoard(true);
}));
$("more").addEventListener("click", ()=>{ limit += PAGE; renderBoard(false); });
(function info(){
  const b = $("info-btn"), n = $("info-note"); if (!b || !n) return;
  b.addEventListener("click", ()=>{ n.hidden = !n.hidden; b.setAttribute("aria-expanded", String(!n.hidden)); b.classList.toggle("on", !n.hidden); });
})();
(function swipeHint(){
  const h = $("swipe"), sc = $("tscroll"); if (!h || !sc) return;
  const off = () => h.classList.add("off");
  setTimeout(off, 3500); sc.addEventListener("scroll", off, {once:true}); sc.addEventListener("touchstart", off, {once:true});
})();
loadBoard(); setInterval(()=>{ if (!document.body.classList.contains("file")) loadBoard(); }, 60000);

/* ================= autocomplete ================= */
let symbols = [];
function renderTry(){
  const el = document.querySelector(".hint .try");
  if (!el || !symbols.length) return;
  const top = symbols.filter(t => t.c != null).sort((a, b) => b.c - a.c).slice(0, 3);
  if (top.length) el.innerHTML = top.map(t => `<u data-open="${esc(t.s)}">${esc(t.s)}</u>`).join(", ");
}
function loadSymbols(){ return api("/symbols").then(s => { symbols = s; renderTry(); }).catch(()=>{}); }
loadSymbols();
setInterval(loadSymbols, 30 * 60 * 1000);          // the movers change through the day
/* one search box, used twice: on the board and inside the token card */
function makeSearch(inputId, listId, wrapSel, max){   // search five v1: max items in the list
  const q = $(inputId), ac = $(listId);
  if (!q || !ac) return null;
  let items = [], sel = -1;
  const hl = (text, term) => { const i = text.toUpperCase().indexOf(term);
    return i < 0 ? esc(text) : esc(text.slice(0, i)) + "<em>" + esc(text.slice(i, i + term.length)) + "</em>" + esc(text.slice(i + term.length)); };
  function render(){                  // same markup as the Charts search: header, ticker, price, 24h change
    const term = q.value.trim().toUpperCase(), top = !term;
    ac.classList.add("cpx");               // styles of the Charts list
    if (top) items = symbols.filter(t => t.c != null).sort((a, b) => b.c - a.c).slice(0, max || 8);
    else {
      const starts = symbols.filter(t => t.s.startsWith(term) || (t.b || "").startsWith(term));
      const rest = symbols.filter(t => !starts.includes(t) && t.s.includes(term));
      items = [...starts, ...rest].slice(0, max || 8);
    }
    sel = items.length ? 0 : -1;
    if (!items.length && top){ ac.classList.remove("on"); q.setAttribute("aria-expanded", "false"); return; }
    const ch = t => t.c == null ? "-" : `${t.c >= 0 ? "+" : ""}${Number(t.c).toFixed(2)}%`;
    ac.innerHTML = items.length
      ? `<div class="hd"><span>${top ? tt("Top gainers 24h") : tt("Ticker")}</span><span>${tt("Price")}</span><span>${tt("24h change")}</span></div>` +
        items.map((t, i) => `<div role="option" data-i="${i}" class="${i === sel ? "sel" : ""}"><b>${top ? esc(t.b || t.s) : hl(t.b || t.s, term)}</b><u>${fPrice(t.p)}</u><i class="${t.c >= 0 ? "long" : "short"}">${ch(t)}</i></div>`).join("")
      : `<div class="empty">${tt('No Binance USDT perpetual matches "{q}"', {q: esc(term)})}</div>`;
    ac.classList.add("on"); q.setAttribute("aria-expanded", "true");
  }
  function pick(i){
    const t = items[i]; if (!t) return;
    q.value = ""; ac.classList.remove("on"); openFile(t.s);
  }
  q.addEventListener("input", render);
  q.addEventListener("focus", render);
  q.addEventListener("keydown", e => {
    if (e.key === "Enter"){                       // the card search has no form around it
      e.preventDefault();
      if (ac.classList.contains("on") && items.length && sel >= 0) pick(sel);
      else if (q.value.trim()) openFile(q.value.trim().toUpperCase());
      return;
    }
    if (!ac.classList.contains("on") || !items.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp"){
      e.preventDefault();
      sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      ac.querySelectorAll("[data-i]").forEach(el => el.classList.toggle("sel", +el.dataset.i === sel));
    }
    if (e.key === "Escape") ac.classList.remove("on");
  });
  ac.addEventListener("mousedown", e => { const el = e.target.closest("[data-i]"); if (el){ e.preventDefault(); pick(+el.dataset.i); } });
  document.addEventListener("click", e => { if (!e.target.closest(wrapSel)) ac.classList.remove("on"); });
  return {q, ac, render, pick, get items(){ return items; }, get sel(){ return sel; }};
}

const boardSearch = makeSearch("q", "ac", ".sboxwrap:not(.fsearch)", 5);
makeSearch("fq", "fac", ".fsearch");                 // the same box inside the token card
$("sform").addEventListener("submit", e => {
  e.preventDefault();
  if (!boardSearch) return;
  if (boardSearch.ac.classList.contains("on") && boardSearch.items.length && boardSearch.sel >= 0) boardSearch.pick(boardSearch.sel);
  else if (boardSearch.q.value.trim()) openFile(boardSearch.q.value.trim().toUpperCase());
});

/* ================= routing ================= */
function pathToken(){
  const m = curPath().match(/^\/smart-money\/([^/]+USDT)\/?$/i);
  return m ? decodeURIComponent(m[1]).toUpperCase() : new URLSearchParams(location.search).get("t");
}
function openFile(sym, push=true){
  document.body.classList.add("file"); window.scrollTo(0,0);
  if (push) history.pushState({t:sym}, "", `${LP}/smart-money/${encodeURIComponent(sym)}`);
  loadFile(sym);
}
function closeFile(push=true){
  if (window.SMChart) SMChart.close();
  document.body.classList.remove("file");
  if (push) history.pushState({}, "", LP + "/smart-money");
  document.title = tt("Smart Money Tracker: Binance whale positions vs the crowd | PumpGlass");
  loadBoard();
}
document.addEventListener("click", e=>{ const o = e.target.closest("[data-open]"); if (o) openFile(o.dataset.open); });
if ($("back")) $("back").addEventListener("click", ()=>closeFile());   // the link is gone from the card, keep the guard
addEventListener("popstate", ()=>{
  const t = pathToken();
  if (t) openFile(t, false); else closeFile(false);
});

/* ================= token file ================= */
const fbody = $("f-body");
let fileReq = 0;

async function loadFile(sym){
  const my = ++fileReq;
  fbody.innerHTML = `<div class="loading">${tt("decrypting {s} file", {s: esc(sym)})}</div>`;
  let d;
  try { d = await api(`/token?symbol=${encodeURIComponent(sym)}`); }
  catch(e){ if (my===fileReq) fbody.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; if (SHOT) document.body.dataset.shot = "error"; return; }
  if (my !== fileReq) return;
  document.title = tt("{s} whale positions | Smart Money Tracker", {s: d.symbol});
  if (!SHOT) history.replaceState({t:d.symbol}, "", `${LP}/smart-money/${encodeURIComponent(d.symbol)}`);
  const tagHtml = "";  // метка стороны китов убрана 06.10: читалась как торговый сигнал
  const few = d.basis === "smart";
  const who = few ? "smart traders" : "whales";
  // who is who, right where the numbers are
  const WHO_TIP = {"whales":"The largest and most profitable traders on Binance futures.",
                   "smart traders":"Profitable traders with smaller positions than whales.",
                   "crowd":"Everyone else trading the same pair."};
  const whoTip = k => { const t = WHO_TIP[String(k).toLowerCase()];
    return t ? ` <span class="thtip" tabindex="0" data-tip="${tt(t)}">i</span>` : ""; };
  const nowRows = d.now.map(r=>`<span class="k">${esc(tt(r.k))}${whoTip(r.k)}</span><span class="n">${fPct(r.v)}</span><span class="b"><span class="nbar${r.v==null?" none":""}"><i class="l" style="width:${r.v==null?0:Math.max(0,Math.min(100,r.v)).toFixed(0)}%"></i><i class="s" style="width:${r.v==null?100:(100-Math.max(0,Math.min(100,r.v))).toFixed(0)}%"></i></span></span><span class="was">${r.was==null?"":"7d ago "+fPct(r.was)}</span>`).join("");

  const sideHtml = (s, isLong) => {
    const m = s.entry_vs_price_pct;
    let beK = "-", beV = "-";
    if (m != null){
      if (isLong){ if (m>0){ beK=tt("Back to break even"); beV=tt("price up {p}%", {p: m.toFixed(1)}); } else { beK=tt("Longs go negative"); beV=tt("price down {p}%", {p: Math.abs(m).toFixed(1)}); } }
      else { if (m>0){ beK=tt("Shorts go negative"); beV=tt("price up {p}%", {p: m.toFixed(1)}); } else { beK=tt("Back to break even"); beV=tt("price down {p}%", {p: Math.abs(m).toFixed(1)}); } }
    }
    const pnlCls = s.pnl_usd==null ? "" : s.pnl_usd>=0 ? "long" : "short";
    return `<div><div class="h ${isLong?"long":"short"}">${tt("{n} " + (isLong?"long":"short") + " " + who, {n: s.count})}</div><dl>
      <dt>${tt("Position size")}</dt><dd>${fUsd(s.size_usd)}</dd>
      <dt>${tt("Avg entry")}</dt><dd>${fPrice(s.avg_entry)}</dd>
      <dt>${tt("Unrealized PnL")}</dt><dd class="${pnlCls}">${fUsd(s.pnl_usd, true)}</dd>
      <dt>${tt("In profit")}</dt><dd>${fPct(s.in_profit_pct)}</dd>
      <dt>${beK}</dt><dd>${beV}</dd></dl></div>`;
  };

  // the latest few events stay visible, the rest folds away so the page does not grow with history
  const TL_SHOW = 4;
  const tlRow = (e, i) => `<span class="d${i >= TL_SHOW ? " tl-more" : ""}">${tstr(e.t)}</span><span class="e${i >= TL_SHOW ? " tl-more" : ""}">${esc(tt(e.text))}</span>`;
  const tl = d.timeline.length
    ? d.timeline.map(tlRow).join("") + (d.timeline.length > TL_SHOW
        ? `<button type="button" class="tl-toggle" data-less="${esc(tt("show less"))}" data-all="${esc(tt("show all {n}", {n: d.timeline.length}))}" onclick="this.parentNode.classList.toggle('open');this.textContent=this.parentNode.classList.contains('open')?this.dataset.less:this.dataset.all">${tt("show all {n}", {n: d.timeline.length})}</button>` : "")
    : `<span class="empty">${tt("No flips in the collected history yet.")}</span>`;

  fbody.innerHTML = `
    <div id="shot" class="shot">
    <div class="wm shot-wm wm2"><b>PUMPGLASS</b><span>pumpglass.com/smart-money</span></div>
    <div class="fhead">

      <h1>${esc(d.symbol)}</h1>
      <div class="px"><span class="pxv">${fPrice(d.price)}</span> ${d.change_24h==null?"":`<span class="${d.change_24h<0?"short":"long"}">${sPct(d.change_24h)} 24h</span>`}</div>
      <div class="st">${tagHtml}<span class="ph">${esc(phraseT(d.phrase))}</span></div>
    </div>
    <div class="sec2">
      <h3 class="h3-row"><span class="t">${tt("Who is long right now")}</span><span class="sub">${tt("share of open positions, the rest is short. scanned {t} UTC", {t: hm(d.scanned_at)})}</span>
        </h3>
      <div class="now">${nowRows}</div>
      ${few?`<div class="fnote">${tt("* only {n} whales on this token, smart traders shown instead", {n: d.whale_count})}</div>`:""}
    </div>
    <div class="sec2">
      <h3>${tt(few?"Smart trader positions":"Whale positions")}</h3>
      <div class="pos">${sideHtml(d.long,true)}${sideHtml(d.short,false)}</div>
    </div>
    <div class="shot-foot">pumpglass.com/smart-money // ${pad(new Date(d.scanned_at*1000).getUTCDate())} ${MON[new Date(d.scanned_at*1000).getUTCMonth()].toUpperCase()} ${hm(d.scanned_at)} UTC // Binance futures data</div>
    </div>
    <div class="sec2">
      <h3>${tt("History")}<span id="h-sub"></span></h3>
      <div id="smchart"></div>
    </div>
    <div class="sec2" style="border-bottom:0">
      <h3>${tt("Timeline")}<span>${tt("last 30 days")}</span></h3>
      <div class="tl">${tl}</div>
    </div>`;
  fbody.querySelectorAll(".fhead .pxv, .now .n, .pos dd").forEach((el,i)=>setTimeout(()=>scramble(el, 450), i*25));
  bindPng(d.symbol);
  placeFollow(d.symbol);
  if (SHOT) { document.body.dataset.shot = "ready"; return; }
  if (window.SMChart) SMChart.open(d.symbol, $("smchart"));
}

/* ================= history ================= */
const hist = {sym:null, range:"14d", end:null, data:null, req:0};

async function loadHistory(){
  const my = ++hist.req, box = $("spark"); if (!box) return;
  let h;
  try { h = await api(`/history?symbol=${encodeURIComponent(hist.sym)}&range=${hist.range}${hist.end?`&end=${hist.end}`:""}`); }
  catch(e){ if (my===hist.req) box.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  if (my !== hist.req) return;
  hist.data = h; drawHistory();
}
function linePath(vals, x, y){
  let d = "", pen = false;
  vals.forEach((v,i)=>{ if (v==null){ pen = false; return; } d += (pen?"L":"M") + x(i).toFixed(2) + " " + y(v).toFixed(2) + " "; pen = true; });
  return d;
}
function gapPath(a, b, x, y){
  let d = "", seg = [];
  const flush = () => {
    if (seg.length > 1){
      d += "M" + seg.map(i=>`${x(i).toFixed(2)} ${y(a[i]).toFixed(2)}`).join(" L") +
           " L" + seg.slice().reverse().map(i=>`${x(i).toFixed(2)} ${y(b[i]).toFixed(2)}`).join(" L") + " Z ";
    }
    seg = [];
  };
  a.forEach((v,i)=>{ if (v!=null && b[i]!=null) seg.push(i); else flush(); });
  flush();
  return d;
}
function drawHistory(){
  const h = hist.data, box = $("spark"); if (!h || !box) return;
  const n = h.bars.length, W = 1000;
  const x = i => n>1 ? i/(n-1)*W : W/2;
  const P = h.bars.map(b=>b.p), Wv = h.bars.map(b=>b.w), C = h.bars.map(b=>b.c);
  const ps = P.filter(v=>v!=null), pLo = ps.length ? Math.min(...ps) : 0, pHi = ps.length ? Math.max(...ps) : 1;
  const PH = 70, MH = 200;
  const yp = v => PH - 6 - (v-pLo)/((pHi-pLo)||1)*(PH-12);
  const ym = v => MH - 8 - v/100*(MH-16);
  const last = arr => { for (let i=arr.length-1;i>=0;i--) if (arr[i]!=null) return arr[i]; return null; };
  const flips = h.flips.map(f=>{ const xi = (f.t-h.start)/(h.end-h.start)*W; return `<line x1="${xi}" x2="${xi}" y1="0" y2="${MH}" stroke="#E2E5E0" stroke-width="1" vector-effect="non-scaling-stroke" opacity=".6"/>`; }).join("");
  const who = h.basis === "smart" ? "Smart traders" : "Whales";
  const nL = mobile ? 3 : 5;
  const labels = Array.from({length:nL},(_,k)=>{ const i = Math.round(k*(n-1)/(nL-1)); const t = h.bars[i].t;
    const tf = k===0 ? "" : k===nL-1 ? "transform:translateX(-100%)" : "transform:translateX(-50%)";
    return `<span style="left:${x(i)/W*100}%;${tf}">${h.range==="24h"?hm(t):dstr(t)}</span>`; }).join("");
  const noW = Wv.every(v=>v==null);
  const dots = (arr, yf, H, cls) => arr.map((v,i)=> (v!=null && (i===0||arr[i-1]==null) && (i===n-1||arr[i+1]==null))
      ? `<i class="dot ${cls}" style="left:${x(i)/W*100}%;top:${yf(v)/H*100}%"></i>` : "").join("");
  box.innerHTML = `
    <div class="hleg"><span><i></i>${who} long %</span><span><i class="cr"></i>Crowd long %</span><span><i class="gp"></i>gap between them</span></div>
    <div class="hrow" style="margin-top:12px"><span class="k"><i class="pr"></i>Price</span>
      <div class="hplot"><svg viewBox="0 0 ${W} ${PH}" preserveAspectRatio="none" width="100%" height="${PH}" style="display:block;width:100%">
        <path d="${linePath(P,x,yp)}" fill="none" stroke="#656B63" stroke-width="1.5" vector-effect="non-scaling-stroke"/>
      </svg>${dots(P,yp,PH,"pr")}<div class="xh"></div></div>
      <span class="v">${fPrice(last(P))}</span></div>
    <div class="hrow" style="margin-top:10px"><span class="k">Long %${noW?`<br><span style="color:var(--t3);font-size:11.5px">whale history grows daily</span>`:""}</span>
      <div class="hplot"><svg viewBox="0 0 ${W} ${MH}" preserveAspectRatio="none" width="100%" height="${MH}" style="display:block;width:100%">
        <line x1="0" x2="${W}" y1="${ym(50)}" y2="${ym(50)}" stroke="#2A2E29" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>
        <path d="${gapPath(Wv,C,x,ym)}" fill="rgba(226,229,224,.08)"/>
        ${flips}
        <path d="${linePath(C,x,ym)}" fill="none" stroke="#A2A79F" stroke-width="2" stroke-dasharray="6 4" vector-effect="non-scaling-stroke"/>
        <path d="${linePath(Wv,x,ym)}" fill="none" stroke="#E2E5E0" stroke-width="2.2" vector-effect="non-scaling-stroke"/>
      </svg>${dots(C,ym,MH,"cr")}${dots(Wv,ym,MH,"")}<div class="xh"></div></div>
      <span class="v">${fPct(last(Wv))}<small>crowd ${fPct(last(C))}</small></span></div>
    <div class="haxis"><span></span><div class="d">${labels}</div><span></span></div>`;
  const per = h.bucket>=86400 ? "1 day" : (h.bucket/3600)+"h";
  $("h-sub").textContent = `one point = ${per}, dashed line = 50%${h.flips.length?", vertical line = whales flipped side":""}`;
  $("win").textContent = `${dstr(h.start)} to ${h.now_end?"now":dstr(h.end-1)}`;
  $("newer").disabled = h.now_end;
  $("older").disabled = h.start <= h.earliest;
  $("tip").textContent = "hover or tap the chart to see values";
  box.querySelectorAll(".hplot").forEach(pl => {
    const move = cx => {
      const r = pl.getBoundingClientRect(); const k = Math.max(0, Math.min(1, (cx - r.left)/r.width));
      const i = Math.round(k*(n-1)); const b = h.bars[i];
      box.querySelectorAll(".xh").forEach(xh=>{ xh.style.display = "block"; xh.style.left = (x(i)/W*100)+"%"; });
      $("tip").innerHTML = `<b>${h.range==="30d"?dstr(b.t):tstr(b.t)} UTC</b><b>price ${fPrice(b.p)}</b><b>${who.toLowerCase()} ${fPct(b.w)} long</b><b>crowd ${fPct(b.c)} long</b>`;
    };
    pl.addEventListener("mousemove", e=>move(e.clientX));
    pl.addEventListener("touchstart", e=>move(e.touches[0].clientX), {passive:true});
    pl.addEventListener("touchmove", e=>move(e.touches[0].clientX), {passive:true});
    pl.addEventListener("mouseleave", ()=>box.querySelectorAll(".xh").forEach(xh=>xh.style.display="none"));
  });
}
function shift(barsDelta){
  const h = hist.data; if (!h || !barsDelta) return;
  const end = h.end + barsDelta*h.bucket;
  if (barsDelta < 0 && h.start <= h.earliest) return;
  hist.end = end >= Math.floor(Date.now()/1000) ? null : end;
  loadHistory();
}
function bindHistory(){
  document.querySelectorAll("#rng span").forEach(el=>el.addEventListener("click",()=>{
    document.querySelectorAll("#rng span").forEach(x=>x.classList.remove("on"));
    el.classList.add("on"); hist.range = el.dataset.r; hist.end = null; loadHistory();
  }));
  $("older").onclick = ()=>{ if (hist.data) shift(-Math.max(1, Math.floor(hist.data.bars.length/2))); };
  $("newer").onclick = ()=>{ if (hist.data) shift(Math.max(1, Math.floor(hist.data.bars.length/2))); };
}

/* ================= alert button in the card tool row ================= */
const TG_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 10l-4 4l6 6l4-16l-18 7l4 2l2 6l3-4"/></svg>';
/* text version of the matrix decode: every letter rains through katakana, then locks in left to right */
function mxText(el, dur){
  if (!el || REDUCE || SHOT || el._run) return;
  const final = el.textContent, n = final.length, t0 = performance.now();
  el._run = 1; el.style.display = "inline-block"; el.style.minWidth = el.getBoundingClientRect().width + "px";
  const settle = Array.from({length:n}, (_, i) => dur * (0.15 + 0.85 * i / Math.max(1, n - 1)) * (0.85 + Math.random() * 0.3));
  const end = Math.max(...settle); let last = 0;
  (function f(t){
    const e = t - t0;
    if (t - last >= 45){
      last = t; let o = "";
      for (let i = 0; i < n; i++){ const c = final[i]; o += (e >= settle[i] || c === " ") ? c : MX[Math.floor(Math.random() * MX.length)]; }
      el.textContent = o;
    }
    if (e < end) requestAnimationFrame(f);
    else { el.textContent = final; el.style.minWidth = ""; el.style.display = ""; el._run = 0; }
  })(t0);
}
/* the button carries a long and a short label, the matrix runs on the one on screen */
const visTx = a => [...a.querySelectorAll(".tx")].find(e => e.offsetParent) || null;
function placeFollow(sym){
  let me = null; try { me = JSON.parse(localStorage.getItem("pg_me") || "null"); } catch(e){}
  if (!me || !me.enabled) return;                       // Pro is off: no button yet
  const isPro = !!(me.signed_in && me.pro);
  const PL = (location.pathname.match(/^\/(ru|tr|vi|es|id|de|fr|ko|ja|pt|ar)(\/|$)/) || [])[1];
  const pricing = (PL ? "/" + PL : "") + "/pricing";
  const st = document.querySelector("#f-body .fhead .st"); if (!st || SHOT) return;
  let a = $("pg-follow");
  if (!a){
    a = document.createElement("a");
    a.id = "pg-follow"; a.className = "pg-wa"; a.target = "_blank"; a.rel = "noopener";
    a.addEventListener("mouseenter", () => mxText(visTx(a), 700));
  }
  a.href = isPro ? `https://t.me/pumpglasswhalesbot?start=src_token_${sym}` : pricing;   // members set up alerts in the bot, others see Pro
  a.target = isPro ? "_blank" : "_self";
  const base = esc(sym.replace(/USDT$/,""));
  if (!document.getElementById("pg-wa-css")){ const c = document.createElement("style"); c.id = "pg-wa-css";
    c.textContent = ".pg-wa{display:inline-flex;align-items:center;gap:7px;height:30px;padding:0 12px;margin-left:10px;border:1.5px solid #2A302A;border-radius:7px;" +
      "color:#E2E5E0!important;font:700 11.5px 'JetBrains Mono',ui-monospace,monospace;letter-spacing:.8px;text-transform:uppercase;text-decoration:none!important;white-space:nowrap;vertical-align:middle}" +
      ".pg-wa:hover{border-color:#96E75B}.pg-wa svg{width:14px;height:14px;fill:none;stroke:#96E75B;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;flex:none}" +
      ".pg-wa .pl{color:#96E75B;border:1px solid #3A5528;border-radius:4px;padding:0 5px;font-size:10px;line-height:15px;letter-spacing:.8px}";
    document.head.appendChild(c); }
  a.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg><span class="tx">${tt("Whale alerts")}</span>` + (isPro ? "" : `<span class="pl">PRO</span>`);
  if (a.parentNode !== st) st.appendChild(a);
  setTimeout(() => mxText(visTx(a), 900), 600);
  if (!placeFollow.t) placeFollow.t = setInterval(() => {
    const x = $("pg-follow");
    if (x && !document.hidden && x.offsetParent) mxText(visTx(x), 900);
  }, 20000);
}

/* ================= save png ================= */
function bindPng(sym){
  const b = $("png-btn"); if (!b || SHOT) return;
  const reset = () => { b.classList.remove("busy","ok","err"); b.disabled = false; };
  b.onclick = async () => {
    if (b.disabled) return;
    b.disabled = true; b.classList.add("busy");
    let blob, name = `pumpglass-${sym}.png`;
    try {
      const r = await fetch(`${API}/png?symbol=${encodeURIComponent(sym)}`);
      if (!r.ok){ let m = "Could not render image"; try { m = (await r.json()).error || m; } catch(e){} throw new Error(m); }
      blob = await r.blob();
      const cd = r.headers.get("Content-Disposition") || "", mm = cd.match(/filename="([^"]+)"/); if (mm) name = mm[1];
    } catch(e){ b.classList.remove("busy"); b.classList.add("err"); setTimeout(reset, 2200); return; }
    const file = new File([blob], name, {type:"image/png"});
    let shared = false;
    if (mobile && navigator.canShare && navigator.canShare({files:[file]})){
      try { await navigator.share({files:[file], title:`${sym} smart money`}); shared = true; }
      catch(e){ if (e.name === "AbortError") shared = true; }
    }
    if (!shared){
      const u = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(()=>URL.revokeObjectURL(u), 5000);
    }
    b.classList.remove("busy"); b.classList.add("ok"); setTimeout(reset, 1500);
  };
}

/* ================= start ================= */
const t0 = pathToken();
if (t0) openFile(t0, false);
})();

/* share the token page: the link carries its own preview card */
(function share(){
  const b = document.getElementById("share-btn"); if (!b) return;
  b.addEventListener("click", async ()=>{
    const url = location.origin + location.pathname;
    const name = (document.querySelector(".fhead h1") || {}).textContent || "";
    const TRs = window.PG_T || {};
    const text = name ? (TRs["{n} whale positions on PumpGlass"] || "{n} whale positions on PumpGlass").split("{n}").join(name.replace(/USDT$/, "")) : "PumpGlass";
    if (navigator.share){ try { await navigator.share({title:"PumpGlass", text, url}); } catch(e){} return; }
    try { await navigator.clipboard.writeText(url); b.classList.add("ok"); b.dataset.tip = TRs["Link copied"] || "Link copied";
          setTimeout(()=>{ b.classList.remove("ok"); delete b.dataset.tip; }, 1400); } catch(e){}
  });
})();

/* tap to open table hints on phones */
document.addEventListener("click", e=>{
  const t = e.target.closest && e.target.closest(".thtip");
  document.querySelectorAll(".thtip.open").forEach(x=>{ if (x !== t) x.classList.remove("open"); });
  if (t){ e.preventDefault(); e.stopPropagation(); t.classList.toggle("open"); }
}, true);
