/* PumpGlass Pump Catcher: alert log tab. Data: window.PL_DATA (server render) + /api/alert-log every 30s.
   Guests get alerts older than 24h plus a count of fresh ones; Pro gets everything. */
(function(){
"use strict";
const PAGE = 15, REFRESH_MS = 30000, DAY = 86400;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const LP = (location.pathname.match(/^\/(?:ru|tr|vi|es|id|de|fr|ko|ja|pt|ar)(?=\/|$)/) || [""])[0];
/* exact alert page: two alerts on one token open separately */
const sigUrl = r => `${LP}/signal/${encodeURIComponent(r.s)}/${new Date(r.ts * 1000).toISOString().slice(0, 10)}?ts=${r.ts}`;
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const REDUCE = matchMedia("(prefers-reduced-motion: reduce)").matches;
const MX = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789";
function scramble(el, total){
  if (REDUCE) return;
  const final = el.textContent; if (!/\d/.test(final)) return;
  const n = final.length, t0 = performance.now();
  const settle = Array.from({length:n}, (_, i) => total * (0.2 + 0.8 * i / Math.max(1, n - 1)) * (0.85 + Math.random() * 0.3));
  const end = Math.max(...settle), w = el.getBoundingClientRect().width;
  if (w){ el.style.display = "inline-block"; el.style.minWidth = w + "px"; }
  el.classList.add("mx");
  let last = 0;
  (function f(t){
    const e = t - t0;
    if (t - last >= 40){ last = t; let o = ""; for (let i = 0; i < n; i++){ const ch = final[i]; o += (e >= settle[i] || /[\s.,:%$+\-]/.test(ch)) ? ch : MX[Math.floor(Math.random() * MX.length)]; } el.textContent = o; }
    if (e < end) requestAnimationFrame(f); else { el.textContent = final; el.classList.remove("mx"); el.style.minWidth = ""; el.style.display = ""; }
  })(t0);
}
const PREV = new Map();
const LOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="1.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
let D = window.PL_DATA || {log: [], fresh_locked: 0}, days = 30, limit = PAGE, tab = "log";

function fmtPrice(v){ if (!v) return "n/a"; if (v<0.0001) return v.toFixed(8); if (v<1) return v.toFixed(6); if (v<100) return v.toFixed(4); return v.toFixed(2); }
function fmtIn(s){ if (s == null || s < 0) return ""; if (s < 3600) return Math.max(1, Math.round(s/60)) + "m";
  if (s < DAY){ const h = Math.floor(s/3600), m = Math.floor(s%3600/60); return m && h < 6 ? h+"h "+m+"m" : h+"h"; }
  const d = Math.floor(s/DAY), h = Math.floor(s%DAY/3600); return h ? d+"d "+h+"h" : d+"d"; }
const pad = n => (n < 10 ? "0" : "") + n;
function icon(token){
  const ini = esc(token.slice(0, 3));
  return `<img src="https://lcw.nyc3.cdn.digitaloceanspaces.com/production/currencies/32/${esc(token.toLowerCase())}.png" alt="" width="24" height="24" loading="lazy" decoding="async" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'fb',textContent:'${ini}'}))">`;
}
function rows(){
  const now = Date.now() / 1000;
  return (D.log || []).filter(r => now - r.ts <= days * DAY);
}

function render(){
  const tb = $("plTb"); if (!tb) return;
  const now = Date.now() / 1000, all = rows(), shown = all.slice(0, limit);
  const total = (D.log || []).filter(r => now - r.ts <= 30 * DAY).length + (D.fresh_locked || 0);
  const cnt = $("plCnt"); if (cnt) cnt.textContent = total + " · 30D";
  const mx = Math.max(100, ...shown.map(r => r.rise));
  let h = "";
  if (D.fresh_locked > 0){
    h += `<tr class="pl-lock"><td colspan="6"><div class="pl-lockrow"><span class="pl-lt"><span>New alerts in the last 24 hours:</span> <b>${D.fresh_locked}</b></span>` +
      `<a class="pl-unlock" href="${esc(window.PC_PRICING || "/pricing")}">${LOCK}<span>Unlock in Pro</span></a></div></td></tr>`;
  }
  if (!shown.length && !(D.fresh_locked > 0)) h += `<tr><td colspan="6" class="pl-empty">No alerts in this period</td></tr>`;
  for (const r of shown){
    const d = new Date(r.ts * 1000), tok = r.s.replace("USDT", "").replace("PERP", "");
    const z = r.rise < 0.05, dz = r.dip > -0.05;
    h += `<tr class="pc-link" data-s="${esc(r.s)}" data-u="${esc(sigUrl(r))}">` +
      `<td class="pl-tm"><b>${d.getDate()} ${MON[d.getMonth()]}${now - r.ts < DAY ? '<i class="pl-new">NEW</i>' : ""}</b>${pad(d.getHours())}:${pad(d.getMinutes())}</td>` +
      `<td><a class="pc-tok" href="${esc(sigUrl(r))}">${icon(tok)}<span class="nm">${esc(tok)}</span></a></td>` +
      `<td class="num pl-hs">${fmtPrice(r.p)}</td>` +
      `<td><div class="pl-rise"><span class="v${z ? " z" : ""}">+${r.rise.toFixed(1)}%</span><span class="bar"><i style="width:${Math.min(100, r.rise / mx * 100).toFixed(1)}%"></i></span><span class="t">${z ? "" : "<span>in</span> " + fmtIn(r.in)}</span></div></td>` +
      `<td class="num pl-dip${dz ? " z" : ""}">${dz ? "0.0%" : r.dip.toFixed(1) + "%"}</td>` +
      `<td class="num pl-hm"><span class="pl-st${r.open ? " on" : ""}">${r.open ? "TRACKING" : "CLOSED"}</span></td></tr>`;
  }
  tb.innerHTML = h;
  tb.querySelectorAll("tr.pc-link:not(.pl-lk)").forEach((tr, i) => {
    const k = tr.dataset.u, v = tr.querySelector(".pl-rise .v"), d = tr.querySelector(".pl-dip");
    const val = (v ? v.textContent : "") + "|" + (d ? d.textContent : ""), old = PREV.get(k);
    if (old !== val){ setTimeout(() => { if (v) scramble(v, 650); if (d) scramble(d, 650); }, old === undefined ? i * 25 : 0); }
    PREV.set(k, val);
  });
  const left = all.length - shown.length, m = $("plMore");
  if (m){ m.hidden = left <= 0; m.textContent = `Show ${Math.min(PAGE, left)} more`; }
}

function setTab(t){
  tab = t;
  document.querySelectorAll(".pl-tab").forEach(b => b.classList.toggle("on", b.dataset.tab === t));
  $("plLog").hidden = t !== "log"; $("plLive").hidden = t !== "live"; $("plPer").hidden = t !== "log";
  try { history.replaceState(null, "", t === "live" ? "#tracking" : location.pathname + location.search); } catch(e){}
}

async function refresh(){
  if (document.visibilityState === "hidden") return;
  try {
    const r = await fetch("/api/alert-log", {cache: "no-store"});
    if (!r.ok) return;
    D = await r.json(); render();
  } catch(e){}
}

function bind(){
  document.querySelectorAll(".pl-tab").forEach(b => b.addEventListener("click", () => setTab(b.dataset.tab)));
  $("plPer").addEventListener("click", e => {
    const s = e.target.closest("span[data-p]"); if (!s) return;
    $("plPer").querySelectorAll("span").forEach(x => x.classList.toggle("on", x === s));
    days = +s.dataset.p; limit = PAGE; render();
  });
  $("plMore").addEventListener("click", () => { limit += PAGE; render(); });
  $("plTb").addEventListener("click", e => {
    const a = e.target.closest("a.pl-unlock");
    if (a){ if (window.pgTrack) pgTrack("unlock_click", "pl-lock@pump-catcher"); return; }
    if (e.target.closest("a")) return;
    const tr = e.target.closest("tr.pc-link"); if (tr) location.href = tr.dataset.u;
  });
}


/* steps under the title: key words in green, per page language (the server already translated the text) */
(function hlHow(){
  const P = {
    en:["all Binance futures pairs","alert in seconds","every past alert"],
    ru:["всеми парами фьючерсов Binance","сигнал приходит за секунды","каждый прошлый сигнал"],
    tr:["tüm Binance vadeli işlem paritelerini","saniyeler içinde uyarı alırsınız","her geçmiş uyarıyı"],
    vi:["mọi cặp hợp đồng tương lai Binance","nhận cảnh báo trong vài giây","mọi cảnh báo trước đây"],
    es:["todos los pares de futuros de Binance","recibes la alerta en segundos","cada alerta pasada"],
    id:["semua pasangan futures Binance","menerima sinyal dalam hitungan detik","setiap sinyal sebelumnya"],
    de:["alle Binance-Futures-Paare","bekommst den Alert in Sekunden","jeden früheren Alert"],
    fr:["toutes les paires de futures Binance","recevez l'alerte en quelques secondes","chaque alerte passée"],
    ko:["모든 바이낸스 선물 페어","몇 초 안에 알림","지난 모든 알림"],
    ja:["Binance先物の全ペア","数秒でアラート","過去のすべてのアラート"],
    pt:["todos os pares de futuros da Binance","recebe o alerta em segundos","cada alerta anterior"],
    ar:["كل أزواج العقود الآجلة على Binance","يصلك التنبيه خلال ثوانٍ","كل تنبيه سابق"]};
  const L = (document.documentElement.lang || "en").slice(0, 2), ph = P[L] || P.en;
  document.querySelectorAll(".pl-how li > span").forEach((s, i) => {
    const t = s.textContent, k = ph[i];
    if (k && t.includes(k)) s.innerHTML = esc(t).replace(esc(k), "<em>" + esc(k) + "</em>");
  });
})();

if (!$("plTb")) return;
bind();
if (location.hash === "#tracking") setTab("live");
render();
setInterval(refresh, REFRESH_MS);
})();
