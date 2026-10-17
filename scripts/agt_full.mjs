/**
 * Rekonstruksi alert AGT penuh (2 hari) dari CSV arsip + API — TANPA sentuh produksi.
 * Rule identik scanner.ts + episode.ts (1m granularity):
 *  rise=(close-low24)/low24; catcher≥3%, gate≥2% (vol24≥$1M); BORN: alert=close, base=low24
 *  ELIM: low candle < alert*0.995; SURV: umur≥4h; re-arm: tanpa episode 48j ATAU close ≤ base*1.01
 */
const SYM = "AGTUSDT";
const STEP = 60, WIN = 1440;
const THR = { catcher: 3, gate: 2 };
const ELIM = 0.995, SURV = 4 * 3600, REARM = 1.01, SCOPE = 48 * 3600;

// Mulai 48 jam lalu (rapat) — cukup untuk window low24 penuh + cerita pump
const START_MS = Date.now() - 50 * 3600 * 1000;
const C = [];
let cursor = START_MS;
while (true) {
  const r = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${SYM}&interval=1m&limit=1500&startTime=${cursor}`);
  const kl = await r.json();
  if (!Array.isArray(kl) || !kl.length) break;
  for (const k of kl) C.push({ t: Math.floor(k[0] / 1000) + STEP, o: +k[1], h: +k[2], l: +k[3], c: +k[4], qv: +k[7] });
  if (kl.length < 1500) break;
  cursor = kl[kl.length - 1][0] + 60_000;
  await new Promise((res) => setTimeout(res, 400));
}
C.sort((a, b) => a.t - b.t);
for (let i = C.length - 1; i > 0; i--) if (C[i].t === C[i - 1].t) C.splice(i, 1);

const fmt = (ts) => new Date(ts * 1000).toISOString().slice(5, 16).replace("T", " ");
const pct = (v) => (v >= 0 ? "+" : "") + v.toFixed(1) + "%";
const px = (v) => v.toPrecision(6);

const st = {};
for (const s of Object.keys(THR)) st[s] = { ep: null, last: [] };
const events = [];

let peakSinceBorn = {}; // per source: max close sejak born (utk cerita "naik terus")

for (let i = WIN; i < C.length; i++) {
  const cur = C[i];
  let low24 = Infinity;
  for (let j = i - WIN; j < i; j++) if (C[j].l < low24) low24 = C[j].l;
  if (!isFinite(low24) || low24 <= 0) continue;
  const price = cur.c;
  const rise = ((price - low24) / low24) * 100;
  const vol24 = C.slice(i - WIN, i).reduce((a, x) => a + x.qv, 0);

  for (const s of Object.keys(THR)) {
    const e = st[s].ep;
    if (e) {
      e.peak = Math.max(e.peak ?? e.alertPrice, cur.h);
      const age = cur.t - e.bornTs;
      if (age >= SURV) {
        events.push({ t: cur.t, ev: "SURVIVED", src: s, price, alert: e.alertPrice, base: e.base, peak: e.peak });
        st[s].last.push({ ...e, state: "survived", endTs: cur.t });
        st[s].ep = null;
      } else if (cur.l < e.alertPrice * ELIM) {
        events.push({ t: cur.t, ev: "ELIMINATED", src: s, price: cur.l, alert: e.alertPrice, base: e.base, peak: e.peak });
        st[s].last.push({ ...e, state: "eliminated", endTs: cur.t });
        st[s].ep = null;
      }
    }
  }

  if (rise >= THR.gate) {
    for (const s of Object.keys(THR)) {
      if (rise < THR[s]) continue;
      if (s === "gate" && vol24 < 1_000_000) continue;
      if (st[s].ep) continue;
      const last = [...st[s].last].reverse().find((e) => cur.t - e.bornTs <= SCOPE);
      if (last) {
        if (last.state === "alive") continue;
        if (!(price <= last.base * REARM)) continue;
      }
      st[s].ep = { alertPrice: price, base: low24, bornTs: cur.t, peak: cur.h };
      events.push({ t: cur.t, ev: "BORN", src: s, price, alert: price, base: low24, rise });
    }
  }
}

for (const s of Object.keys(THR)) {
  if (st[s].ep) {
    const e = st[s].ep, lastC = C[C.length - 1];
    events.push({ t: lastC.t, ev: "MASIH-ALIVE", src: s, price: lastC.c, alert: e.alertPrice, base: e.base, peak: e.peak });
  }
}

console.log(`\n=== REKONSTRUKSI PENUH ${SYM} (${fmt(C[WIN].t)} → ${fmt(C[C.length - 1].t)} UTC, ${C.length} candle 1m) ===`);
for (const e of events) {
  let line = `[${fmt(e.t)}] ${e.ev.padEnd(10)} ${e.src.padEnd(7)} alert=${px(e.alert)} base=${px(e.base)}`;
  if (e.ev === "BORN") line += ` rise@lahir=${pct(e.rise)}`;
  else line += ` peakSejakAlert=${px(e.peak)} (${pct(((e.peak - e.alert) / e.alert) * 100)} dr alert)`;
  console.log(line);
}
console.log(`TOTAL: ${events.length} | BORN:${events.filter((e) => e.ev === "BORN").length} ELIM:${events.filter((e) => e.ev === "ELIMINATED").length} SURV:${events.filter((e) => e.ev === "SURVIVED").length}`);

// Ringkasan harga: kapan low & kapan peak
let lo = C[0], hi = C[0];
for (const c of C) { if (c.l < lo.l) lo = c; if (c.h > hi.h) hi = c; }
console.log(`\nLOW periode : ${px(lo.l)} @ ${fmt(lo.t)} (UTC)`);
console.log(`PEAK periode: ${px(hi.h)} @ ${fmt(hi.t)} (UTC)  → ${pct(((hi.h - lo.l) / lo.l) * 100)} dari low`);
