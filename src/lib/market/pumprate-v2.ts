/**
 * PUMP RATE V2 — lintasan eksperimen INDEPENDEN di samping Pump Rate v1.
 *
 * v1 (`source="rate"`) sengaja tidak diubah: ia menjadi kontrol. v2
 * (`source="rate2"`) menguji hipotesis berbeda:
 *
 *   seller exhaustion (MFI trough + stabilisasi)
 *     → base senyap/rapat 45 menit
 *       → ignition breakout ternormalisasi ATR
 *         → skor kualitas + tier (bukan probabilitas)
 *
 * Perbedaan penting dari v1:
 * - MFI boleh mencapai trough dalam 6 candle terakhir, tidak wajib tepat
 *   di candle sebelum bakar.
 * - baseline volume memakai quote volume SEBELUM base/bakar (prior-only),
 *   bukan MA yang ikut memasukkan candle yang sedang dinilai.
 * - kekuatan bakar dinormalisasi median true-range token itu sendiri.
 * - close harus menembus high base dan menutup kuat; taker-buy ikut dinilai.
 * - lag deteksi dan jarak harga dari close bakar menurunkan skor/tier.
 *
 * PENTING: ambang v2 adalah hipotesis awal untuk duel live, bukan hasil
 * kalibrasi final. Skor 0–100 adalah skor kualitas setup, bukan peluang
 * pump. Episode/receipt memakai lifecycle yang sama dengan v1 agar hasil
 * +5% touch, MFE/MAE, target-first, dan survival dapat dibandingkan adil.
 */
import { db } from "@/lib/db";
import type { Kline } from "./binance";
import { bornEpisode, canBorn } from "./episode";
import { mfiShadowLog } from "./mfi";
import { pushPump, removePump } from "./store";

export const PR2_SOURCE = "rate2" as const;
export const PR2_WARMUP = 80;
export const PR2_DEPTH = 6;
export const PR2_MAX_LATE_SEC = 5400;
export const PR2_COOLDOWN_SEC = 4 * 3600;
export const PR2_MIN_SCORE = 55;

export type Pr2Tier = "A+" | "A" | "B";

export interface Pr2Components {
  exhaustion: number; // 0..25
  compression: number; // 0..20
  ignition: number; // 0..35
  context: number; // 0..10
  actionability: number; // 0..10
}

export interface Pr2Detect {
  i: number;
  time: number;
  closeTs: number;
  price: number; // close candle bakar
  prevClose: number;
  baseLow: number;
  baseHigh: number;
  low: number; // low candle bakar
  high: number; // high candle bakar
  chgPct: number;
  atrPct: number; // median true-range baseline, %
  atrX: number; // kenaikan bakar / median true-range
  mfiTrough: number;
  mfiPrev: number;
  mfiRecovery: number; // poin persen dari trough ke i-1
  quietVolX: number; // median quote-vol base / baseline sebelum base
  burnVolX: number; // quote-vol bakar / baseline sebelum base
  takerBuyPct: number;
  closeLocation: number; // 0..1
  bodyShare: number; // 0..1
  extension24Pct: number; // prevClose vs low lookback yang tersedia
  lagSec: number;
  chasePct: number | null; // harga deteksi vs close bakar
  score: number;
  tier: Pr2Tier;
  components: Pr2Components;
  reasons: string[];
}

interface DetectOptions {
  nowSec?: number;
  detectedPrice?: number | null;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const round2 = (v: number) => Math.round(v * 100) / 100;
const round1 = (v: number) => Math.round(v * 10) / 10;

function median(values: number[]): number | null {
  const clean = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!clean.length) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
}

function quoteVolume(k: Kline): number {
  if (Number.isFinite(k.quote) && k.quote > 0) return k.quote;
  return Number.isFinite(k.volume * k.close) ? k.volume * k.close : 0;
}

/** MFI14 standar yang berakhir di index j. Disalin dari definisi v1 agar v1 utuh. */
function mfiAt(k: Kline[], j: number): number | null {
  if (j < 14) return null;
  let pos = 0;
  let neg = 0;
  for (let x = j - 13; x <= j; x++) {
    const a = k[x - 1];
    const b = k[x];
    if (!a || !b || !Number.isFinite(b.close) || !Number.isFinite(b.volume)) continue;
    const tp0 = (a.high + a.low + a.close) / 3;
    const tp1 = (b.high + b.low + b.close) / 3;
    const mf = tp1 * b.volume;
    if (tp1 > tp0) pos += mf;
    else if (tp1 < tp0) neg += mf;
  }
  if (neg === 0) return 100;
  if (pos === neg) return 50;
  return 100 - 100 / (1 + pos / neg);
}

function trueRangePct(k: Kline[], j: number): number | null {
  const cur = k[j];
  const prev = k[j - 1];
  if (!cur || !prev || !(prev.close > 0)) return null;
  const tr = Math.max(
    cur.high - cur.low,
    Math.abs(cur.high - prev.close),
    Math.abs(cur.low - prev.close)
  );
  return Number.isFinite(tr) ? tr / prev.close : null;
}

function tierFor(score: number, lagSec: number, chasePct: number | null): Pr2Tier {
  let tier: Pr2Tier = score >= 82 ? "A+" : score >= 68 ? "A" : "B";
  if (lagSec > 3600 || (chasePct !== null && Math.abs(chasePct) > 4)) return "B";
  if (lagSec > 1800 && tier === "A+") tier = "A";
  return tier;
}

function matchAt(
  k: Kline[],
  i: number,
  closeTs: number,
  opts: Required<DetectOptions>
): Pr2Detect | null {
  const burn = k[i];
  const prev = k[i - 1];
  if (!burn || !prev || !(prev.close > 0)) return null;
  if (
    ![burn.open, burn.high, burn.low, burn.close, burn.volume].every(Number.isFinite) ||
    burn.high <= burn.low ||
    burn.volume <= 0
  ) {
    return null;
  }

  // --- 1) Exhaustion: trough MFI dalam 6 candle sebelum bakar -------------
  const mfiWindow: { idx: number; value: number }[] = [];
  for (let j = i - 6; j <= i - 1; j++) {
    const value = mfiAt(k, j);
    if (value === null) return null;
    mfiWindow.push({ idx: j, value });
  }
  const trough = mfiWindow.reduce((best, x) => (x.value < best.value ? x : best), mfiWindow[0]);
  const mfiPrev = mfiWindow[mfiWindow.length - 1].value;
  const mfiRecovery = mfiPrev - trough.value;
  if (trough.value > 32) return null;
  // Pulih dari trough ATAU masih oversold tepat sebelum bakar (kasus klasik).
  if (!(mfiRecovery >= 2 || mfiPrev <= 32 || trough.idx >= i - 2)) return null;

  const earlyLow = Math.min(...k.slice(i - 6, i - 3).map((x) => x.low));
  const recentLow = Math.min(...k.slice(i - 3, i).map((x) => x.low));
  if (!(recentLow >= earlyLow * 0.995)) return null; // masih membuat low baru

  // --- 2) Compression: 3 candle base; baseline murni sebelum base ---------
  const baseline = k.slice(i - 23, i - 3); // 20 candle, berakhir i-4
  const quiet = k.slice(i - 3, i);
  if (baseline.length !== 20 || quiet.length !== 3) return null;

  const baselineQuote = median(baseline.map(quoteVolume));
  const quietQuoteValues = quiet.map(quoteVolume);
  const quietQuote = median(quietQuoteValues);
  if (!baselineQuote || !quietQuote || baselineQuote <= 0 || quietQuote <= 0) return null;
  const quietVolX = quietQuote / baselineQuote;
  const quietMaxX = Math.max(...quietQuoteValues) / baselineQuote;
  if (quietVolX > 0.9 || quietMaxX > 1.2) return null;

  const baselineTr = median(
    baseline.map((_, offset) => trueRangePct(k, i - 23 + offset) ?? Number.NaN)
  );
  if (!baselineTr || !(baselineTr > 0)) return null;

  const baseLow = Math.min(...quiet.map((x) => x.low));
  const baseHigh = Math.max(...quiet.map((x) => x.high));
  const baseRangePct = (baseHigh - baseLow) / prev.close;
  const avgQuietRangePct =
    quiet.reduce((sum, x) => sum + (x.high - x.low) / prev.close, 0) / quiet.length;
  if (baseRangePct > Math.max(0.025, 2.4 * baselineTr)) return null;
  if (avgQuietRangePct > Math.max(0.012, 1.3 * baselineTr)) return null;

  // --- 3) Ignition: breakout kuat, ternormalisasi volatilitas token -------
  const chg = burn.close / prev.close - 1;
  const requiredChg = Math.max(0.012, Math.min(0.03, 0.8 * baselineTr));
  if (!(chg >= requiredChg) || !(burn.close > baseHigh)) return null;

  const range = burn.high - burn.low;
  const closeLocation = (burn.close - burn.low) / range;
  const bodyShare = Math.abs(burn.close - burn.open) / range;
  if (closeLocation < 0.68 || bodyShare < 0.4) return null;

  const burnQuote = quoteVolume(burn);
  const burnVolX = burnQuote / baselineQuote;
  const burnVsQuietX = burnQuote / quietQuote;
  if (burnVolX < 2.1 || burnVsQuietX < 2.4) return null;

  const takerBuyPct = (burn.takerBuyBase / burn.volume) * 100;
  if (!Number.isFinite(takerBuyPct) || takerBuyPct < 52) return null;

  const lagSec = Math.max(0, opts.nowSec - closeTs);
  const chasePct =
    opts.detectedPrice && opts.detectedPrice > 0
      ? (opts.detectedPrice / burn.close - 1) * 100
      : null;
  // Harga sudah lari terlalu jauh atau ignition sudah gagal sebelum user
  // bisa melihatnya: jangan lahirkan sinyal basi.
  if (chasePct !== null && (chasePct > 8 || chasePct < -4)) return null;

  // --- Skor komponen (hipotesis transparan; bukan probabilitas) -----------
  const divergence = recentLow <= earlyLow * 1.002 && mfiRecovery >= 5;
  const exhaustion = round1(
    clamp01((34 - trough.value) / 24) * 15 +
      clamp01(mfiRecovery / 12) * 6 +
      (recentLow >= earlyLow ? 2 : 1) +
      (divergence ? 2 : 0)
  );

  const normalizedBaseRange = baseRangePct / baselineTr;
  const compression = round1(
    clamp01((1 - quietVolX) / 0.45) * 10 +
      clamp01((2.4 - normalizedBaseRange) / 1.6) * 10
  );

  const atrX = chg / baselineTr;
  const upperWickShare = (burn.high - Math.max(burn.open, burn.close)) / range;
  const ignition = round1(
    clamp01((atrX - 0.8) / 1.7) * 11 +
      clamp01((burnVolX - 2.1) / 3) * 11 +
      clamp01((closeLocation - 0.68) / 0.32) * 5 +
      clamp01((bodyShare - 0.4) / 0.5) * 3 +
      clamp01((takerBuyPct - 52) / 18) * 5
  );

  const lookbackStart = Math.max(0, i - 96);
  const rollingLow = Math.min(...k.slice(lookbackStart, i).map((x) => x.low));
  const extension24Pct = rollingLow > 0 ? (prev.close / rollingLow - 1) * 100 : 0;
  const extensionScore =
    extension24Pct <= 8 ? 7 : extension24Pct <= 15 ? 5 : extension24Pct <= 25 ? 3 : 1;
  const context = round1(extensionScore + clamp01(1 - upperWickShare) * 3);

  const lagScore = lagSec <= 300 ? 6 : lagSec <= 900 ? 5 : lagSec <= 1800 ? 3 : lagSec <= 3600 ? 1 : 0;
  const chaseAbs = Math.abs(chasePct ?? 0);
  const chaseScore = chasePct === null ? 4 : chaseAbs <= 1 ? 4 : chaseAbs <= 2 ? 3 : chaseAbs <= 4 ? 1 : 0;
  const actionability = round1(lagScore + chaseScore);

  const components: Pr2Components = {
    exhaustion,
    compression,
    ignition,
    context,
    actionability,
  };
  const score = Math.round(
    components.exhaustion +
      components.compression +
      components.ignition +
      components.context +
      components.actionability
  );
  if (score < PR2_MIN_SCORE) return null;

  const reasons = [
    `MFI trough ${trough.value.toFixed(0)} → ${mfiPrev.toFixed(0)}`,
    "Base senyap 45m",
    `Breakout ${atrX.toFixed(1)}× ATR`,
    `Volume ${burnVolX.toFixed(1)}× baseline`,
    `Taker buy ${takerBuyPct.toFixed(0)}%`,
  ];
  if (divergence) reasons.push("Potensi divergensi MFI");
  if (lagSec > 1800) reasons.push(`Lag ${Math.round(lagSec / 60)}m`);
  if (chasePct !== null && Math.abs(chasePct) > 2) {
    reasons.push(`Harga deteksi ${chasePct >= 0 ? "+" : ""}${chasePct.toFixed(1)}% dari close bakar`);
  }

  return {
    i,
    time: burn.time,
    closeTs,
    price: burn.close,
    prevClose: prev.close,
    baseLow,
    baseHigh,
    low: burn.low,
    high: burn.high,
    chgPct: round2(chg * 100),
    atrPct: round2(baselineTr * 100),
    atrX: round2(atrX),
    mfiTrough: round1(trough.value),
    mfiPrev: round1(mfiPrev),
    mfiRecovery: round1(mfiRecovery),
    quietVolX: round2(quietVolX),
    burnVolX: round2(burnVolX),
    takerBuyPct: round1(takerBuyPct),
    closeLocation: round2(closeLocation),
    bodyShare: round2(bodyShare),
    extension24Pct: round2(extension24Pct),
    lagSec,
    chasePct: chasePct === null ? null : round2(chasePct),
    score,
    tier: tierFor(score, lagSec, chasePct),
    components,
    reasons,
  };
}

/**
 * Evaluasi candle closed terakhir sampai 6 candle ke belakang (90 menit),
 * tertua → terbaru. Window ini mempertahankan capture rate pada scanner
 * ronda saat ini; lag tetap menghukum skor agar tier tidak menipu.
 */
export function detectPumprateV2(k: Kline[], options: DetectOptions = {}): Pr2Detect | null {
  const n = k.length;
  if (n < PR2_WARMUP + 1) return null;
  const opts: Required<DetectOptions> = {
    nowSec: options.nowSec ?? Math.floor(Date.now() / 1000),
    detectedPrice: options.detectedPrice ?? null,
  };

  for (let d = PR2_DEPTH - 1; d >= 0; d--) {
    const i = n - 2 - d;
    if (i < 60) continue;
    const closeTs = k[i].time + 15 * 60;
    if (opts.nowSec - closeTs > PR2_MAX_LATE_SEC) continue;
    if (closeTs > opts.nowSec + 60) continue;
    const det = matchAt(k, i, closeTs, opts);
    if (det) return det;
  }
  return null;
}

const gPr2 = globalThis as unknown as {
  __wg_pr2?: { fired: Map<string, number>; lastTry: Map<string, number> };
};

function pr2State() {
  return (gPr2.__wg_pr2 ??= { fired: new Map(), lastTry: new Map() });
}

/**
 * Orkestrasi live v2. Dipanggil setelah v1 dengan array kline yang sama —
 * nol request Binance tambahan. Semua kegagalan silent.
 */
export async function pumprateV2Step(
  symbol: string,
  klines: Kline[],
  stale: boolean,
  detected?: { detectedTs?: number; detectedPrice?: number }
): Promise<boolean> {
  try {
    if (stale) return false;
    const detectedTs = detected?.detectedTs ?? Math.floor(Date.now() / 1000);
    const detectedPrice = detected?.detectedPrice ?? null;
    const d = detectPumprateV2(klines, { nowSec: detectedTs, detectedPrice });
    if (!d) return false;

    const st = pr2State();
    if (st.fired.get(symbol) === d.time) return false;
    const lastTry = st.lastTry.get(symbol) ?? 0;
    if (detectedTs - lastTry < 60 && st.fired.has(symbol)) return false;
    st.lastTry.set(symbol, detectedTs);

    const lastSig = await db.pumpSignal
      .findFirst({
        where: { symbol, source: PR2_SOURCE },
        orderBy: { ts: "desc" },
        select: { ts: true },
      })
      .catch(() => null);
    if (lastSig && detectedTs - lastSig.ts < PR2_COOLDOWN_SEC) {
      st.fired.set(symbol, d.time);
      return false;
    }

    const guard = await canBorn(symbol, PR2_SOURCE).catch(() => null);
    if (!guard || !guard.ok) {
      st.fired.set(symbol, d.time);
      return false;
    }

    const sig = {
      symbol,
      risePct: d.chgPct,
      price: detectedPrice && detectedPrice > 0 ? detectedPrice : d.price,
      low24: d.baseLow,
      high24: d.high,
      ts: detectedTs,
      source: PR2_SOURCE,
    };
    if (!pushPump(sig, { force: guard.reason !== "db-down-fail-open" })) {
      st.fired.set(symbol, d.time);
      return false;
    }

    const row = await db.pumpSignal.create({ data: sig }).catch(() => null);
    if (!row) {
      removePump(sig);
      return false;
    }

    const born = await bornEpisode({
      symbol,
      source: PR2_SOURCE,
      alertPrice: sig.price,
      base: d.baseLow,
      risePct: sig.risePct,
      bornTs: sig.ts,
      signalId: row.id,
    }).catch(() => false);
    st.fired.set(symbol, d.time);
    if (!born) {
      await db.pumpSignal.delete({ where: { id: row.id } }).catch(() => {});
      removePump(sig);
      return false;
    }

    await mfiShadowLog("born", {
      symbol,
      source: PR2_SOURCE,
      alertPrice: sig.price,
      price: detectedPrice ?? sig.price,
      mfi: d.mfiPrev,
      signalId: row.id,
      detectedTs,
      lagSec: d.lagSec,
    }).catch(() => {});

    await db.trackEvent
      .create({
        data: {
          name: "pumprate_v2",
          path: `/pump-rate-v2/born/${row.id}`,
          ts: detectedTs,
          meta: JSON.stringify({
            p: "born",
            version: 2,
            signalId: row.id,
            symbol,
            source: PR2_SOURCE,
            score: d.score,
            tier: d.tier,
            components: d.components,
            lagSec: d.lagSec,
            chasePct: d.chasePct,
            burnCloseTs: d.closeTs,
            burnClose: d.price,
            baseLow: d.baseLow,
            baseHigh: d.baseHigh,
            atrPct: d.atrPct,
            atrX: d.atrX,
            mfiTrough: d.mfiTrough,
            mfiPrev: d.mfiPrev,
            mfiRecovery: d.mfiRecovery,
            quietVolX: d.quietVolX,
            burnVolX: d.burnVolX,
            takerBuyPct: d.takerBuyPct,
            closeLocation: d.closeLocation,
            bodyShare: d.bodyShare,
            extension24Pct: d.extension24Pct,
            reasons: d.reasons,
          }),
        },
      })
      .catch(() => {});

    return true;
  } catch {
    return false;
  }
}
