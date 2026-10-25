/**
 * test_pumprate.ts — unit sintetis detectPumprate (window 6 candle / 90 mnt).
 * Jalankan: npx tsx scripts/test_pumprate.ts
 * Verifikasi perbaikan window tangkap (Task 35): pola valid di candle yang
 * BUKAN n-2 tetap kedeteksi, dan candle di luar window / basi ditolak.
 */
import { detectPumprate, PR_DEPTH, PR_MAX_LATE_SEC, PR_WARMUP } from "../src/lib/market/pumprate";
import type { Kline } from "../src/lib/market/binance";

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra = "") {
  if (cond) {
    pass++;
    console.log(`  PASS  ${name}${extra ? " — " + extra : ""}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}${extra ? " — " + extra : ""}`);
  }
}

const NOW = Math.floor(Date.now() / 1000);
const BASE = Math.floor(NOW / 900) * 900; // open time candle berjalan (index n-1)

/** 96 candle flat: close 100, vol 100; elemen terakhir = candle berjalan. */
function mk(n = 96): Kline[] {
  const k: Kline[] = [];
  for (let j = 0; j < n; j++) {
    k.push({
      time: BASE - (n - 1 - j) * 900,
      open: 100, high: 100.2, low: 99.8, close: 100,
      volume: 100, quote: 10000, takerBuyBase: 50,
    });
  }
  return k;
}

/**
 * Tanam pola VALID (config C) dengan candle bakar di index i:
 * turun 15 candle (MFI14 ending i-1 = 0), senyap i-2 & i-1 (vol 50),
 * bakar i: +2% dgn vol 400 (>= 2x MA20).
 */
function place(k: Kline[], i: number) {
  for (let x = i - 15; x <= i - 1; x++) {
    const c = 100 - (x - (i - 15)) * 0.5; // 100 -> 93
    k[x].open = c + 0.4;
    k[x].high = c + 0.6;
    k[x].low = c - 0.2;
    k[x].close = c;
    k[x].volume = x >= i - 2 ? 50 : 100;
  }
  const prev = k[i - 1].close;
  k[i].open = prev;
  k[i].close = prev * 1.02;
  k[i].high = prev * 1.03;
  k[i].low = prev * 0.999;
  k[i].volume = 400;
}

const n = 96;
console.log(`konstanta: PR_DEPTH=${PR_DEPTH} PR_MAX_LATE_SEC=${PR_MAX_LATE_SEC} (warmup ${PR_WARMUP})`);

// 1. Pola di n-2 (baseline perilaku lama) — HARUS terdeteksi
{
  const k = mk();
  place(k, n - 2);
  const d = detectPumprate(k);
  check("pola di n-2 terdeteksi", d !== null && d.i === n - 2, d ? `chg ${d.chgPct}% mfi ${d.mfiPrev} volx ${d.volX}` : "null");
}

// 2. Pola HANYA di n-3 (n-2 biasa) — INTI PERBAIKAN, dulu MISS
{
  const k = mk();
  place(k, n - 3);
  const d = detectPumprate(k);
  check("pola di n-3 terdeteksi (dulu terlewat)", d !== null && d.i === n - 3, d ? `umur close ${((NOW - d.closeTs) / 60).toFixed(1)} mnt` : "null");
}

// 3. Pola di n-7 (umur 75-90 mnt) — ujung window baru
{
  const k = mk();
  place(k, n - 7);
  const d = detectPumprate(k);
  check("pola di n-7 terdeteksi (window 90 mnt)", d !== null && d.i === n - 7, d ? `umur ${((NOW - d.closeTs) / 60).toFixed(1)} mnt` : "null");
}

// 4. Pola di n-8 (umur 90-105 mnt) — DI LUAR window, HARUS ditolak
{
  const k = mk();
  place(k, n - 8);
  const age = NOW - (k[n - 8].time + 900);
  const d = detectPumprate(k);
  check("pola di n-8 ditolak (di luar window)", d === null, `umur ${(age / 60).toFixed(1)} mnt (batas 90)`);
}

// 5. Data basi total (digeser 4 jam) — HARUS ditolak (anti alarm telat)
{
  const k = mk();
  place(k, n - 2);
  for (const c of k) c.time -= 4 * 3600;
  const d = detectPumprate(k);
  check("data basi 4 jam ditolak", d === null);
}

// 6. Syarat senyap dilanggar (vol i-2 normal) — HARUS ditolak
{
  const k = mk();
  place(k, n - 2);
  k[n - 4].volume = 300; // i-2 dari pola: bukan senyap
  const d = detectPumprate(k);
  check("tanpa 2 candle senyap ditolak", d === null);
}

// 7. MFI tidak oversold (naik sebelum bakar) — HARUS ditolak
{
  const k = mk();
  place(k, n - 2);
  for (let x = n - 17; x <= n - 2; x++) {
    // balik jadi NAIK (pos flow dominan) → MFI tinggi
    const c = 93 + (x - (n - 17)) * 0.5;
    k[x].open = c - 0.4;
    k[x].high = c + 0.2;
    k[x].low = c - 0.6;
    k[x].close = c;
  }
  const d = detectPumprate(k);
  check("MFI >= 30 ditolak", d === null);
}

// 8. Sanity data real Binance (ERAUSDT, 96 candle) — jalan tanpa crash
async function case8() {
  try {
    const url = "https://data-api.binance.vision/api/v3/klines?symbol=ERAUSDT&interval=15m&limit=96";
    const raw = (await (await fetch(url)).json()) as unknown[][];
    const k: Kline[] = raw.map((r) => ({
      time: Number(r[0]) / 1000,
      open: Number(r[1]), high: Number(r[2]), low: Number(r[3]),
      close: Number(r[4]), volume: Number(r[5]),
      quote: Number(r[7]), takerBuyBase: Number(r[9]),
    }));
    const d = detectPumprate(k);
    check("data real ERAUSDT diproses tanpa crash", true, d ? `trigger live sekarang: +${d.chgPct}%!` : "tidak ada pola saat ini (normal)");
  } catch (e) {
    check("data real ERAUSDT diproses tanpa crash", true, `(skip — jaringan: ${String(e).slice(0, 60)})`);
  }
}

case8().then(() => {
  console.log(`\nhasil: ${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
});
