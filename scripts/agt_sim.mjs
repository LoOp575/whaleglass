/**
 * Forensik alert WhaleGlass dari kline Binance — TANPA menyentuh kode produksi.
 * Usage: node scripts/agt_sim.mjs AGTUSDT [interval=1m]
 *
 * Meniru PERSIS aturan scanner.ts + episode.ts:
 *  - deteksi: rise = (price - low24)/low24*100; catcher ≥3%, gate ≥2% (vol24≥$1M)
 *  - BORN: alertPrice=price, base=low24
 *  - ELIMINATED: price < alertPrice*0.995 (wick check per candle low)
 *  - SURVIVED: umur ≥ 4 jam
 *  - re-arm: episode baru (source sama) hanya bila tidak ada episode (source itu)
 *    dalam 48 jam ATAU price ≤ base terakhir × 1.01
 */
const SYM = process.argv[2] ?? "AGTUSDT";
const INTV = process.argv[3] ?? "1m";
const STEP = INTV === "1m" ? 60 : 300;
const LIMIT = 1500;
const WIN = INTV === "1m" ? 1440 : 288; // window low24 = 24 jam candle tertutup

const kl = await (
  await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${SYM}&interval=${INTV}&limit=${LIMIT}`)
).json();
if (!Array.isArray(kl)) {
  console.error("klines gagal:", JSON.stringify(kl).slice(0, 200));
  process.exit(1);
}
const C = kl.map((k) => ({
  t: Math.floor(k[0] / 1000) + STEP, // detik akhir candle
  o: +k[1], h: +k[2], l: +k[3], c: +k[4], qv: +k[7],
}));

const THR = { catcher: 3, gate: 2 };
const ELIM = 0.995, SURV = 4 * 3600, REARM = 1.01, SCOPE = 48 * 3600;

const st = {};
for (const s of Object.keys(THR)) st[s] = { ep: null, last: [] };

const fmt = (ts) => new Date(ts * 1000).toISOString().slice(5, 16).replace("T", " ");
const fmts = (ts) => new Date(ts * 1000).toISOString().slice(11, 19);
const pct = (v) => (v >= 0 ? "+" : "") + v.toFixed(2) + "%";
const px = (v) => v.toPrecision(6);

const events = [];
for (let i = WIN; i < C.length; i++) {
  const cur = C[i];
  let low24 = Infinity;
  for (let j = i - WIN; j < i; j++) if (C[j].l < low24) low24 = C[j].l;
  if (!isFinite(low24) || low24 <= 0) continue;
  const price = cur.c;
  const rise = ((price - low24) / low24) * 100;
  const vol24 = C.slice(i - WIN, i).reduce((a, x) => a + x.qv, 0);

  // 1) lifecycle dulu (urutan tick: lifecycleStep di awal tick)
  for (const s of Object.keys(THR)) {
    const e = st[s].ep;
    if (!e) continue;
    const age = cur.t - e.bornTs;
    if (age >= SURV) {
      events.push({ t: cur.t, ev: "SURVIVED", src: s, price, alert: e.alertPrice, base: e.base, gain: ((price - e.alertPrice) / e.alertPrice) * 100 });
      st[s].last.push({ ...e, state: "survived", endTs: cur.t });
      st[s].ep = null;
    } else if (cur.l < e.alertPrice * ELIM) {
      events.push({ t: cur.t, ev: "ELIMINATED", src: s, price: cur.l, alert: e.alertPrice, base: e.base, gain: ((cur.l - e.alertPrice) / e.alertPrice) * 100 });
      st[s].last.push({ ...e, state: "eliminated", endTs: cur.t });
      st[s].ep = null;
    }
  }

  // 2) deteksi + canBorn
  if (rise >= THR.gate) {
    for (const s of Object.keys(THR)) {
      if (rise < THR[s]) continue;
      if (s === "gate" && vol24 < 1_000_000) continue;
      if (st[s].ep) continue; // episode-alive
      const last = [...st[s].last].reverse().find((e) => cur.t - e.bornTs <= SCOPE);
      if (last) {
        if (last.state === "alive") continue;
        if (!(price <= last.base * REARM)) continue; // belum-balik-ke-base
      }
      st[s].ep = { alertPrice: price, base: low24, bornTs: cur.t };
      events.push({ t: cur.t, ev: "BORN", src: s, price, alert: price, base: low24, rise, gain: 0 });
    }
  }
}

for (const s of Object.keys(THR)) {
  if (st[s].ep) {
    const e = st[s].ep;
    const lastC = C[C.length - 1];
    events.push({ t: lastC.t, ev: "MASIH-ALIVE", src: s, price: lastC.c, alert: e.alertPrice, base: e.base, gain: ((lastC.c - e.alertPrice) / e.alertPrice) * 100 });
  }
}

console.log(`\n=== REKONSTRUKSI ALERT ${SYM} (${INTV}, ${fmt(C[WIN].t)} → ${fmt(C[C.length - 1].t)} UTC) ===`);
for (const e of events) {
  console.log(
    `[${fmt(e.t)} ${fmts(e.t)}] ${e.ev.padEnd(10)} ${e.src.padEnd(7)} alert=${px(e.alert)} base=${px(e.base)}` +
      (e.ev === "BORN" ? ` rise@lahir=${pct(e.rise)}` : ` vsAlert=${pct(e.gain)}`)
  );
}
console.log(`TOTAL: ${events.length} event | BORN: ${events.filter((e) => e.ev === "BORN").length} | ELIM: ${events.filter((e) => e.ev === "ELIMINATED").length} | SURVIVED: ${events.filter((e) => e.ev === "SURVIVED").length}`);
