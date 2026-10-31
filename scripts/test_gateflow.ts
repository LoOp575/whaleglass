/**
 * Unit test DETEKSI Pump Gate Flow (source "gate2") — murni, tanpa DB/network.
 * Setiap syarat J1–J6 punya kasus positif dan kasus penolakan sendiri supaya
 * kesalahan di masa depan tidak bisa lolos diam-diam.
 */
import type { Kline } from "../src/lib/market/binance";
import {
  detectGateFlow,
  grossFlow,
  GF_MFI_MAX,
  GF_MIN_AGE_DAYS,
  GF_MIN_VOL24_USD,
} from "../src/lib/market/gateflow";

const START = 1_700_000_000 - (1_700_000_000 % 900);
const fails: string[] = [];

function ok(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${extra ? ` — ${extra}` : ""}`);
  if (!cond) fails.push(name);
}

interface Spec {
  /** taker-buy share pada candle spike jual (default 0.15) */
  spikeTaker?: number;
  /** volume candle spike jual (default 800) */
  spikeVol?: number;
  /** taker-buy share pada candle reclaim (default 0.60) */
  reclaimTaker?: number;
  /** volume candle reclaim (default 1000) */
  reclaimVol?: number;
  /** rasio close[k] / close[j] (default 1.005) */
  reclaimMove?: number;
  /** 15 candle terakhir naik (MFI tinggi) */
  risingTail?: boolean;
  /** riwayat volume beli liar (σ besar → Z kecil) */
  noisyHistory?: boolean;
  /** sebagian candle turun diganti naik → MFI di 10–30 (tier ALERT) */
  mild?: boolean;
  /** volume dasar riwayat */
  baseVol?: number;
  /** jumlah candle (default 110) */
  len?: number;
  /** skala harga (untuk uji ambang dolar) */
  scale?: number;
}

const J = 106; // index candle spike jual
const K = 107; // index candle reclaim

function build(sp: Spec = {}): { klines: Kline[]; now: number } {
  const len = sp.len ?? 110;
  const scale = sp.scale ?? 1;
  const rows: Kline[] = [];
  const closes: number[] = [];

  for (let i = 0; i < len; i++) {
    if (i <= 91) {
      closes.push(100 + i * 0.01);
    } else if (i <= J) {
      const up = sp.mild && (i - 92) % 5 === 2;
      closes.push(closes[i - 1] * (sp.risingTail ? 1.008 : up ? 1.012 : 0.992));
    } else if (i === K) {
      closes.push(closes[J] * (sp.reclaimMove ?? 1.005));
    } else {
      closes.push(closes[Math.min(i - 1, K)]);
    }
  }

  for (let i = 0; i < len; i++) {
    const close = closes[i] * scale;
    const open = i === 0 ? close : closes[i - 1] * scale;
    // Riwayat "bising": tiap candle ke-10 bervolume 50× → σ besar, Z kecil.
    // spike riwayat hanya di bagian lama (≤91) supaya jendela MFI 15 candle tetap bersih
    let vol = sp.noisyHistory && i % 10 === 9 && i <= 91 ? 5000 : (sp.baseVol ?? 100);
    let taker = 0.5;
    if (i === J) {
      vol = sp.spikeVol ?? 800;
      taker = sp.spikeTaker ?? 0.15;
    } else if (i === K) {
      vol = sp.reclaimVol ?? 1000;
      taker = sp.reclaimTaker ?? 0.6;
    }
    rows.push({
      time: START + i * 900,
      open,
      high: Math.max(open, close) * 1.001,
      low: Math.min(open, close) * 0.999,
      close,
      volume: vol,
      quote: vol * close,
      takerBuyBase: vol * taker,
    });
  }
  // candle 109 tertutup; now = close candle terakhir
  const now = START + (len - 1) * 900 + 900;
  return { klines: rows, now };
}

function run(sp: Spec = {}, ctx: { onboardTs?: number | null; vol24Usd?: number } = {}) {
  const { klines, now } = build(sp);
  return detectGateFlow(klines, {
    nowSec: now,
    onboardTs: ctx.onboardTs === undefined ? now - 400 * 86_400 : ctx.onboardTs,
    vol24Usd: ctx.vol24Usd,
  });
}

// ---------------------------------------------------------------- 0. dasar
{
  const { klines } = build();
  const f = grossFlow(klines[J]);
  ok(
    "grossFlow: beli + jual = quote_volume",
    Math.abs(f.buy + f.sell - klines[J].quote) < 1e-6,
    `buy=${f.buy.toFixed(0)} sell=${f.sell.toFixed(0)}`
  );
}

// ---------------------------------------------------------------- 1. positif
{
  const d = run();
  ok("setup lengkap terdeteksi", d !== null);
  if (d) {
    ok("spike jual ≥ 3× median", d.sellMult >= 3, `sellMult=${d.sellMult}`);
    ok("MFI di bawah 30", d.mfi < GF_MFI_MAX, `mfi=${d.mfi}`);
    ok("reclaim ≥ 60% dump", d.ratio >= 0.6, `ratio=${d.ratio}`);
    ok("entry = candle tepat setelah spike", d.k && d.lagCandles === 1, `lag=${d.lagCandles}`);
    ok("tier HOT untuk MFI sangat rendah", d.tier === "HOT", `tier=${d.tier} mfi=${d.mfi}`);
    ok("Z beli dilaporkan", Number.isFinite(d.zBuy));
  }
}

// ---------------------------------------------------------------- 2. J1
{
  const d = run({ spikeVol: 120 });
  ok("J1: spike jual < 3× median → ditolak", d === null);
}

// ---------------------------------------------------------------- 3. J2
{
  const d = run({ risingTail: true });
  ok("J2: harga naik (MFI tinggi) → ditolak", d === null);
}

// ---------------------------------------------------------------- 4. J4
{
  const d = run({ reclaimTaker: 0.5, reclaimVol: 500 });
  ok("J4: beli < 60% dari dump → ditolak", d === null);
}

// ---------------------------------------------------------------- 5. J5
{
  const d = run({ reclaimMove: 0.999 });
  ok("J5: close tidak berbalik naik → ditolak", d === null);
}

// ---------------------------------------------------------------- 6. J6
{
  const d = run({ reclaimMove: 1.02 });
  ok("J6: harga sudah lompat > +1% → ditolak (anti-chase)", d === null);
  const edge = run({ reclaimMove: 1.0099 });
  ok("J6: tepat di bawah +1% masih lolos", edge !== null);
}

// ---------------------------------------------------------------- 7. J3 umur
{
  const { now } = build();
  const d = run({}, { onboardTs: now - 5 * 86_400 });
  ok(`J3: umur koin < ${GF_MIN_AGE_DAYS} hari → ditolak`, d === null);
  const d2 = run({}, { onboardTs: null });
  ok("J3: onboard tidak diketahui → cek umur dilewati (fail-open)", d2 !== null);
}

// ---------------------------------------------------------------- 8. J3 volume
{
  const d = run({}, { vol24Usd: GF_MIN_VOL24_USD - 1 });
  ok("J3: vol24 < $1 juta → ditolak", d === null);
  const d2 = run({}, { vol24Usd: GF_MIN_VOL24_USD });
  ok("J3: vol24 tepat $1 juta → lolos", d2 !== null);
}

// ---------------------------------------------------------------- 9. basi
{
  const { klines, now } = build();
  const late = detectGateFlow(klines, { nowSec: now + 7200, onboardTs: now - 400 * 86_400 });
  ok("entry candle tutup > 1 jam lalu → ditolak (anti-basi)", late === null);
}

// ---------------------------------------------------------------- 10. σ = 0
{
  const { klines, now } = build();
  // seluruh riwayat volume beli identik → sd = 0 → Z tidak bisa dihitung
  for (let i = 0; i <= J - 1; i++) {
    klines[i].takerBuyBase = klines[i].volume * 0.5;
    klines[i].quote = 1000;
    klines[i].close = 100;
  }
  for (let i = 0; i <= J - 1; i++) klines[i].quote = 1000;
  const d = detectGateFlow(klines, { nowSec: now, onboardTs: now - 400 * 86_400 });
  ok("σ=0 tidak meledak (Z jatuh ke 0, deteksi tetap jalan)", d === null || d.zBuy === 0);
}

// ---------------------------------------------------------------- 11. tier & Z
{
  const flat = run();
  ok("MFI 0 → tier HOT (tidak bisa naik lagi)", flat !== null && flat.tier === "HOT" && flat.tierUp === false);

  const mildNoisy = run({ mild: true, noisyHistory: true });
  ok(
    "MFI 10–30 → tier ALERT, Z kecil → tidak naik",
    mildNoisy !== null && mildNoisy.tier === "ALERT" && mildNoisy.tierUp === false,
    mildNoisy ? `tier=${mildNoisy.tier} zBuy=${mildNoisy.zBuy} mfi=${mildNoisy.mfi.toFixed(1)}` : ""
  );

  const mildStrong = run({ mild: true });
  ok(
    "MFI 10–30 + Z beli ≥ 2 → tier naik satu tingkat",
    mildStrong !== null && mildStrong.tier === "HOT" && mildStrong.tierUp === true,
    mildStrong ? `tier=${mildStrong.tier} zBuy=${mildStrong.zBuy} mfi=${mildStrong.mfi.toFixed(1)}` : ""
  );
}

// ---------------------------------------------------------------- 12. candle berjalan
{
  const { klines, now } = build();
  const running: Kline = {
    time: START + 110 * 900,
    open: 90,
    high: 95,
    low: 89,
    close: 94,
    volume: 5000,
    quote: 5000 * 94,
    takerBuyBase: 5000 * 0.9,
  };
  const d = detectGateFlow([...klines, running], { nowSec: now, onboardTs: now - 400 * 86_400 });
  ok("candle berjalan diabaikan (tidak dipakai sebagai entry)", d !== null && d.k === K);
}

console.log(
  fails.length ? `\n${fails.length} FAIL: ${fails.join(", ")}` : "\nSEMUA TEST GATEFLOW LULUS"
);
if (fails.length) process.exit(1);
