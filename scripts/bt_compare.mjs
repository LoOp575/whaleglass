/**
 * BACKTEST PERBANDINGAN ATURAN ALERT — read-only, data vision CSV (bukan produksi).
 *
 * Tiga mesin dijalankan pada data 1m YANG SAMA (warm-up 14 Okt + uji 15 Okt 2026 UTC):
 *  OLD  = produksi persis (episode.ts): elim wick < alert*0.995, survive 4j,
 *         re-arm ketat (price <= base*1.01) dalam scope 48j.
 *  NEW1 = usulan user literal: elim close < alert*0.95 (sekali sentuh),
 *         umur 24j, tanpa re-arm, cooldown lahir 60 menit per (koin, sumber).
 *  NEW2 = NEW1 + konfirmasi: butuh 2 candle berturut-turut close < alert*0.95.
 *
 * Metrik: BORN / ELIM / mati-muda (<60m) / bunuh-saat-pump (close >= base*1.10 saat mati)
 *         / coverage jejak hidup dari "mulai naik" ke puncak / menit alertable-terblokir / churn.
 */
import { readFileSync, readdirSync } from "node:fs";

const DIR = "/home/z/my-project/scripts/bt_csv";
const DAY_START = Math.floor(Date.UTC(2026, 9, 15) / 1000); // 15 Okt 00:00 UTC
const STEP = 60, WIN = 1440;
const THR = { catcher: 3, gate: 2 };
const GATE_VOL = 1_000_000;

const ENGINES = {
  OLD:  { elim: "wick",   factor: 0.995, confirm: 1, life: 4 * 3600,  rearm: true,  cool: 0 },
  NEW1: { elim: "close",  factor: 0.95,  confirm: 1, life: 24 * 3600, rearm: false, cool: 3600 },
  NEW2: { elim: "close",  factor: 0.95,  confirm: 2, life: 24 * 3600, rearm: false, cool: 3600 },
};

const coins = readFileSync("/home/z/my-project/scripts/bt_coins.txt", "utf8").trim().split("\n");
const px = (v) => v.toPrecision(6);

function loadCoin(sym) {
  const rows = [];
  for (const d of ["2026-10-14", "2026-10-15"]) {
    const p = `${DIR}/${sym}-1m-${d}.csv`;
    try {
      for (const l of readFileSync(p, "utf8").trim().split("\n").slice(1)) {
        const c = l.split(",");
        rows.push({ t: Math.floor(+c[0] / 1000) + STEP, h: +c[2], l: +c[3], c: +c[4], qv: +c[7] });
      }
    } catch { return null; }
  }
  rows.sort((a, b) => a.t - b.t);
  for (let i = rows.length - 1; i > 0; i--) if (rows[i].t === rows[i - 1].t) rows.splice(i, 1);
  return rows;
}

function runEngine(sym, C, eng) {
  const st = {};
  for (const s of Object.keys(THR)) st[s] = { ep: null, lastBorn: -Infinity, lastEnd: null, streak: 0 };
  const ev = [];
  const aliveSet = { catcher: new Set(), gate: new Set() }; // indeks candle saat episode hidup
  let alertableBlocked = 0, alertableStart = null;

  for (let i = WIN; i < C.length; i++) {
    const cur = C[i];
    if (cur.t < DAY_START) continue;
    let low24 = Infinity, vol24 = 0;
    for (let j = i - WIN; j < i; j++) { if (C[j].l < low24) low24 = C[j].l; vol24 += C[j].qv; }
    if (!isFinite(low24) || low24 <= 0) continue;
    const price = cur.c;
    const rise = ((price - low24) / low24) * 100;
    if (rise >= 3 && alertableStart === null) alertableStart = cur.t;

    // 1) lifecycle
    for (const s of Object.keys(THR)) {
      const e = st[s].ep;
      if (!e) continue;
      e.peak = Math.max(e.peak, cur.h);
      const age = cur.t - e.bornTs;
      // eliminasi
      const below = eng.elim === "wick" ? cur.l < e.alert * eng.factor : cur.c < e.alert * eng.factor;
      st[s].streak = below ? st[s].streak + 1 : 0;
      if (age >= eng.life) {
        ev.push({ t: cur.t, ev: "SURVIVED", src: s, alert: e.alert, price, base: e.base, age });
        st[s].ep = null; st[s].lastEnd = cur.t; st[s].streak = 0;
      } else if (below && st[s].streak >= eng.confirm) {
        ev.push({ t: cur.t, ev: "ELIMINATED", src: s, alert: e.alert, price: eng.elim === "wick" ? cur.l : cur.c, base: e.base, age, hot: price >= e.base * 1.10 });
        st[s].ep = null; st[s].lastEnd = cur.t; st[s].streak = 0;
      } else aliveSet[s].add(i);
    }

    // 2) deteksi + kelahiran
    if (rise >= THR.gate) {
      for (const s of Object.keys(THR)) {
        if (rise < THR[s]) continue;
        if (s === "gate" && vol24 < GATE_VOL) continue;
        if (st[s].ep) continue; // anti-duplikat (sama semua mesin)
        if (eng.cool && cur.t - st[s].lastBorn < eng.cool) { alertableBlocked += 1; continue; }
        if (eng.rearm && st[s].lastEnd !== null && cur.t - (st[s].lastBorn) <= 48 * 3600) {
          const last = ev.filter((e) => e.src === s && (e.ev === "SURVIVED" || e.ev === "ELIMINATED")).pop();
          if (last && !(price <= last.base * 1.01)) { alertableBlocked += 1; continue; }
        }
        st[s].ep = { alert: price, base: low24, bornTs: cur.t, peak: cur.h };
        st[s].lastBorn = cur.t; st[s].streak = 0;
        ev.push({ t: cur.t, ev: "BORN", src: s, alert: price, base: low24, rise });
      }
    }
  }
  // episode masih hidup di akhir window
  for (const s of Object.keys(THR)) if (st[s].ep) ev.push({ t: C[C.length - 1].t, ev: "ALIVE-EOD", src: s, alert: st[s].ep.alert, price: C[C.length - 1].c, base: st[s].ep.base });
  const borns = ev.filter((e) => e.ev === "BORN");
  const elims = ev.filter((e) => e.ev === "ELIMINATED");
  // coverage: % candle dalam [momen pertama alertable .. puncak harian] yang punya episode hidup
  let coverPct = null;
  if (alertableStart !== null) {
    let peakI = WIN, startI = null;
    for (let i = WIN; i < C.length; i++) {
      if (C[i].t < DAY_START) continue;
      if (startI === null && C[i].t >= alertableStart) startI = i;
      if (C[i].h > C[peakI].h) peakI = i;
    }
    if (startI !== null && C[peakI].t > alertableStart) {
      let alive = 0, total = 0;
      for (let i = startI; i <= peakI; i++) {
        total += 1;
        if (aliveSet.catcher.has(i) || aliveSet.gate.has(i)) alive += 1;
      }
      if (total > 0) coverPct = Math.round((alive / total) * 100);
    }
  }
  return { ev, borns, elims, coverPct, alertableBlocked, young: elims.filter((e) => e.age < 3600).length, hot: elims.filter((e) => e.hot).length };
}

// ============ EKSEKUSI ============
const agg = {};
for (const en of Object.keys(ENGINES)) agg[en] = { born: 0, elim: 0, young: 0, hot: 0, surv: 0, aliveEod: 0, blocked: 0, covers: [] };
const agtDetail = {};
const perCoin = {};

for (const sym of coins) {
  const C = loadCoin(sym);
  if (!C || C.length < WIN + 100) { console.error(`skip ${sym} (data kurang)`); continue; }
  perCoin[sym] = {};
  for (const [name, eng] of Object.entries(ENGINES)) {
    const r = runEngine(sym, C, eng);
    const a = agg[name];
    a.born += r.borns.length; a.elim += r.elims.length; a.young += r.young; a.hot += r.hot;
    a.surv += r.elims.length; // placeholder dihitung ulang di bawah
    a.blocked += r.alertableBlocked;
    if (r.coverPct !== null) a.covers.push(r.coverPct);
    const surv = r.ev.filter((e) => e.ev === "SURVIVED").length;
    const aliveEod = r.ev.filter((e) => e.ev === "ALIVE-EOD").length;
    a.surv += surv - r.elims.length; // koreksi: SURVIVED terpisah
    a.aliveEod += aliveEod;
    perCoin[sym][name] = { born: r.borns.length, elim: r.elims.length, young: r.young, hot: r.hot, cover: r.coverPct };
    if (sym === "AGTUSDT") agtDetail[name] = r;
  }
}

console.log("=== AGREGAT 15 KOIN × 2 LINTASAN (15 Okt 2026, 1m) ===");
console.log("MESIN  BORN  ELIM  muda<1j  bunuh@pump  SURVIVED  hidup-EOD  menitTerblokir  coverMedian%");
for (const [name, a] of Object.entries(agg)) {
  const covMed = a.covers.length ? [...a.covers].sort((x, y) => x - y)[Math.floor(a.covers.length / 2)] : "-";
  console.log(`${name.padEnd(5)} ${String(a.born).padStart(4)} ${String(a.elim).padStart(5)} ${String(a.young).padStart(8)} ${String(a.hot).padStart(11)} ${String(a.surv).padStart(9)} ${String(a.aliveEod).padStart(10)} ${String(a.blocked).padStart(15)} ${String(covMed).padStart(12)}`);
}

console.log("\n=== PER KOIN (BORN/ELIM/muda/hot | cover%) ===");
console.log("KOIN          " + ["OLD", "NEW1", "NEW2"].map((n) => `${n.padEnd(18)}`).join(""));
for (const [sym, by] of Object.entries(perCoin)) {
  const line = [`${sym.padEnd(13)} `];
  for (const n of ["OLD", "NEW1", "NEW2"]) {
    const r = by[n];
    line.push(`${r.born}/${r.elim}/${r.young}/${r.hot}`.padEnd(10) + `${r.cover === null ? "-" : r.cover + "%"}`.padEnd(8) + " ");
  }
  console.log(line.join(""));
}

console.log("\n=== DETAIL AGT ===");
for (const [name, r] of Object.entries(agtDetail)) {
  console.log(`--- ${name} ---`);
  const fmt = (t) => new Date(t * 1000).toISOString().slice(11, 16);
  for (const e of r.ev) {
    const extra = e.ev === "BORN" ? `rise@lahir=${e.rise?.toFixed(1)}%` : (e.hot ? "MASIH DI ATAS base+10% (dibunuh saat pump!)" : "");
    console.log(`[${fmt(e.t)}] ${e.ev.padEnd(10)} ${e.src.padEnd(7)} alert=${px(e.alert)} ${extra}`);
  }
}

// Dump bahan chart (AGT) — dipakai scripts/bt_chart.py
import { writeFileSync } from "node:fs";
const agtC = loadCoin("AGTUSDT").filter((c) => c.t >= DAY_START).map((c) => ({ t: c.t, h: c.h, l: c.l, c: c.c }));
writeFileSync("/home/z/my-project/scripts/bt_events.json", JSON.stringify({
  candles: agtC,
  engines: Object.fromEntries(Object.entries(agtDetail).map(([k, v]) => [k, v.ev])),
}));
console.log("\nbt_events.json ditulis.");
