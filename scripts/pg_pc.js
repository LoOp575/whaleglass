/* PumpGlass Pump Catcher: live monitoring table. Shows 20 rows at a time, updates changed cells in place
   with a decrypt effect instead of rebuilding the table. Data: window.PC_DATA (server render) + /api/pumps every 30s. */
(function(){
"use strict";
const PAGE = 15, REFRESH_MS = 30000;
const GLYPHS = "0123456789#%$@&";
const REDUCE = matchMedia("(prefers-reduced-motion: reduce)").matches;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));

let RAW = (window.PC_DATA || []).slice();
let sortKey = "gain", sortAsc = false, timeFilter = "all", atPeak = false, atPeakUserSorted = false, limit = PAGE, lastUpdate = Date.now();

const fmtPct = v => (v>=0?"+":"") + v.toFixed(2) + "%";
function fmtPrice(v){ if (!v) return "n/a"; if (v<0.0001) return v.toFixed(8); if (v<1) return v.toFixed(6); if (v<100) return v.toFixed(4); return v.toFixed(2); }
function fmtUSD(v){ if (!v) return "n/a"; if (v>=1e9) return "$"+(v/1e9).toFixed(1)+"B"; if (v>=1e6) return "$"+(v/1e6).toFixed(1)+"M"; if (v>=1e3) return "$"+(v/1e3).toFixed(0)+"K"; return "$"+v.toFixed(0); }
function fmtDur(s){ if (!s) return "n/a"; if (s<60) return s+"s"; if (s<3600) return Math.floor(s/60)+"m";
  if (s<86400){ const h=Math.floor(s/3600), m=Math.floor(s%3600/60); return m ? h+"h "+m+"m" : h+"h"; }
  const d=Math.floor(s/86400), h=Math.floor(s%86400/3600); return h ? d+"d "+h+"h" : d+"d"; }
const fmtFund = v => (v>=0?"+":"") + v.toFixed(4) + "%";
const retrace = p => (!p.high || p.high<=0) ? null : (p.high - p.gain) / p.high * 100;
const offPeak = p => (!p.high || p.high<=0) ? null : (p.high - p.gain) / (100 + p.high) * 100;

/* matrix style decode: characters rain through katakana and digits, then lock in from left to right */
const MX = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789";
function scramble(el, dur){
  if (REDUCE) return;
  const final = el.textContent; if (!/\d/.test(final)) return;
  if (el._scr){ cancelAnimationFrame(el._scr); el.textContent = el._final || final; }
  el._final = final;
  const n = final.length, t0 = performance.now(), total = dur || 650;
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
        out += (e >= settle[i] || /[\s.,:%$+\-]/.test(ch)) ? ch : MX[Math.floor(Math.random() * MX.length)];
      }
      el.textContent = out;
    }
    if (e < end) el._scr = requestAnimationFrame(f);
    else { el.textContent = final; el._scr = 0; el.classList.remove("mx"); el.style.minWidth = ""; el.style.width = ""; if (inl) el.style.display = ""; }
  })(t0);
}

function icon(token){
  const ini = token.slice(0, 3);
  const url = "https://lcw.nyc3.cdn.digitaloceanspaces.com/production/currencies/32/" + token.toLowerCase() + ".png";
  return `<img src="${url}" alt="" width="24" height="24" loading="lazy" decoding="async" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'fb',textContent:'${esc(ini)}'}))">`;
}

function filtered(){
  let d = RAW.filter(p => timeFilter==="24h" ? p.dur<=86400 : timeFilter==="7d" ? p.dur<=604800 : timeFilter==="30d" ? p.dur<=2592000 : true);
  if (atPeak) d = d.filter(p => { const r = retrace(p); return r!==null && p.high>=50 && r>=0 && r<=10; });
  const byKey = (a,b) => { const va = sortKey==="token" ? a.token : a[sortKey], vb = sortKey==="token" ? b.token : b[sortKey];
    if (typeof va === "string") return sortAsc ? va.localeCompare(vb) : vb.localeCompare(va);
    return sortAsc ? va - vb : vb - va; };
  return d.slice().sort(atPeak && !atPeakUserSorted ? (a,b)=>b.gain-a.gain : byKey);
}

/* cells: [class, text] per column; token cell is built once. Locked rows (fresh catches, Pro only):
   made up numbers from the server under a blur, only the duration is real. */
function cells(p){
  const out = cellsRaw(p);
  return p.locked ? out.map(([c, t], j) => j === 5 ? [c, t] : [c + " lkv", t]) : out;
}
function cellsRaw(p){
  const op = offPeak(p);
  return [
    ["num gain" + (p.gain<0?" neg":""), fmtPct(p.gain)],
    ["num peak", atPeak ? (op!==null ? op.toFixed(1)+"%" : "-") : fmtPct(p.high)],
    ["num dim", fmtPrice(p.entry_price)],
    ["num dim", fmtPrice(p.start_price)],
    ["num w", fmtPrice(p.price)],
    ["num", fmtDur(p.dur)],
    ["num", fmtUSD(p.vol24)],
    ["num", fmtUSD(p.oi)],
    ["num" + (p.funding>0.0001 ? " gain" : p.funding<-0.0001 ? " neg" : ""), fmtFund(p.funding)],
  ];
}

const rowsBySym = new Map();
const PRICING = window.PC_PRICING || "/pricing";
const LOCK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="1.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
function makeRow(p){
  if (p.locked){
    const tr = document.createElement("tr");
    tr.dataset.s = p.symbol; tr.className = "pc-link pc-lk";
    tr.innerHTML = `<td><span class="pc-lkc"><span class="pc-tok lk"><span class="fb"></span><span class="nm">XXXXX</span></span><a class="pc-ub" href="${esc(PRICING)}">${LOCK_SVG}UNLOCK</a></span></td>` +
      cells(p).map(([c,t]) => `<td class="${c}">${esc(t)}</td>`).join("");
    tr.addEventListener("click", e => { if (e.target.closest("a")) return; location.href = PRICING; });
    return tr;
  }
  const tr = document.createElement("tr");
  tr.dataset.s = p.symbol;
  tr.className = "pc-link";
  tr.innerHTML = `<td><a class="pc-tok" href="/signal/${encodeURIComponent(p.symbol)}" title="See where the scanner caught ${esc(p.token)}">${icon(p.token)}<span class="nm">${esc(p.token)}</span><svg class="gi" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17l5-6 4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></a></td>` +
    cells(p).map(([c,t]) => `<td class="${c}">${esc(t)}</td>`).join("");
  tr.addEventListener("click", e => { if (e.target.closest("a")) return; location.href = `/signal/${encodeURIComponent(p.symbol)}`; });
  return tr;
}

function render(animate){
  const tb = $("tb"), data = filtered(), shown = data.slice(0, limit);
  headers();
  if (!shown.length){
    tb.innerHTML = `<tr><td colspan="10" class="pc-empty">${atPeak ? "No tokens at peak right now" : "No active pumps right now"}</td></tr>`;
    rowsBySym.clear(); $("pcMore").hidden = true; return;
  }
  if (tb.querySelector(".pc-empty")) tb.innerHTML = "";
  const keep = new Set(shown.map(p => p.symbol));
  for (const [sym, tr] of rowsBySym) if (!keep.has(sym)){ tr.remove(); rowsBySym.delete(sym); }
  shown.forEach((p, i) => {
    let tr = rowsBySym.get(p.symbol);
    if (!tr){
      tr = makeRow(p); rowsBySym.set(p.symbol, tr);
      if (animate) tr.querySelectorAll("td.num").forEach(td => scramble(td, 650));
    } else {
      const tds = tr.querySelectorAll("td.num");
      cells(p).forEach(([c, t], j) => {
        const td = tds[j]; if (!td) return;
        if (td.className !== c) td.className = c;
        if (td.textContent !== t){ td.textContent = t; if (animate) scramble(td, 650); }
      });
    }
    if (tb.children[i] !== tr) tb.insertBefore(tr, tb.children[i] || null);
  });
  const left = data.length - shown.length;
  $("pcMore").hidden = left <= 0;
  $("pcMore").textContent = `Show ${Math.min(PAGE, left)} more`;
}

function headers(){
  document.querySelectorAll("#pcTbl th[data-k]").forEach(th => {
    const k = th.dataset.k, a = th.querySelector(".arr"); if (a) a.remove();
    th.classList.toggle("sorted", k === sortKey && !(atPeak && !atPeakUserSorted));
    if (k === sortKey && !(atPeak && !atPeakUserSorted)) th.insertAdjacentHTML("beforeend", `<span class="arr">${sortAsc ? "&#8593;" : "&#8595;"}</span>`);
  });
  const th = $("thHigh");
  if (th){
    const label = atPeak
      ? `Off Peak <span class="tip" tabindex="0" data-tip="How far the current price is from the maximum expansion tracked by the algorithm after detection." onclick="event.stopPropagation()">i</span>`
      : `Peak % <span class="tip" tabindex="0" data-tip="Highest price after the alert, measured from the alert price. Not a trade result." onclick="event.stopPropagation()">i</span>`;
    const arr = th.querySelector(".arr");
    th.innerHTML = label; if (arr) th.appendChild(arr);
  }
}

function copySymbol(sym){
  if (!navigator.clipboard) return;
  navigator.clipboard.writeText(sym).then(() => {
    const el = document.createElement("div");
    el.textContent = "Copied: " + sym;
    el.style.cssText = "position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#96E75B;color:#070807;padding:8px 18px;border-radius:8px;font:700 13px 'JetBrains Mono',monospace;z-index:9999";
    document.body.appendChild(el); setTimeout(() => el.remove(), 1500);
  });
}

function setStat(id, text){
  const el = $(id); if (!el || el.textContent === String(text)) return;
  el.textContent = text; scramble(el, 700);
}

async function refresh(){
  try {
    const r = await fetch("/api/pumps", {cache:"no-store"});
    const j = await r.json();
    RAW = (j.pumps || []).map(p => ({token: p.locked ? "" : p.symbol.replace("USDT","").replace("PERP",""), symbol: p.symbol, locked: !!p.locked,
      gain: p.gain_pct, high: p.high_pct, price: p.current_price, entry_price: p.entry_price || 0, start_price: p.start_price || 0,
      dur: p.duration_sec, vol24: p.vol24, oi: p.oi, funding: p.funding * 100}));
    lastUpdate = Date.now();
    render(true);
    setStat("stA", RAW.length);
  } catch(e){}
}

function bind(){
  document.querySelectorAll("#pcTbl th[data-k]").forEach(th => th.addEventListener("click", () => {
    const k = th.dataset.k;
    if (sortKey === k) sortAsc = !sortAsc; else { sortKey = k; sortAsc = k === "token"; }
    if (atPeak) atPeakUserSorted = true;
    $("volSortBtn").classList.toggle("on", sortKey === "vol24");
    limit = PAGE; render(false);
  }));
  $("atPeakBtn").addEventListener("click", e => { atPeak = !atPeak; atPeakUserSorted = false; e.currentTarget.classList.toggle("on", atPeak); limit = PAGE; render(true); });
  $("volSortBtn").addEventListener("click", e => { const on = sortKey !== "vol24"; sortKey = on ? "vol24" : "gain"; sortAsc = false; e.currentTarget.classList.toggle("on", on); limit = PAGE; render(false); });
  $("timeSeg").addEventListener("click", e => {
    const s = e.target.closest("span[data-time]"); if (!s) return;
    $("timeSeg").querySelectorAll("span").forEach(x => x.classList.toggle("on", x === s));
    timeFilter = s.dataset.time; limit = PAGE; render(true);
  });
  $("pcMore").addEventListener("click", () => { limit += PAGE; render(true); });
  const hint = $("swipeHint");
  if (hint){ const off = () => { hint.style.opacity = "0"; setTimeout(() => hint.remove(), 400); };
    setTimeout(off, 3500); const sc = document.querySelector(".pc-tscroll"); if (sc) sc.addEventListener("touchstart", off, {once:true, passive:true}); }
  setInterval(() => {
    const s = Math.round((Date.now() - lastUpdate) / 1000), u = $("pcUpd");
    if (u) u.textContent = s < 5 ? "updated just now" : `updated ${s < 90 ? s + "s" : Math.round(s/60) + "m"} ago`;
  }, 1000);
}

bind();
render(true);
(function hint(){
  const sc = document.querySelector(".pc-tscroll"); if (!sc || document.querySelector(".pc-hint")) return;
  const h = document.createElement("div"); h.className = "pc-hint";
  h.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17l5-6 4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Tap a token to see where the scanner caught it and how far it went.</span>`;
  sc.parentNode.insertBefore(h, sc);
  const first = document.querySelector("#tb tr:not(.pc-lk) .pc-tok"); if (first) first.classList.add("pulse");
})();
document.querySelectorAll(".pc-stat .v").forEach(el => scramble(el, 800));
setInterval(refresh, REFRESH_MS);
})();
