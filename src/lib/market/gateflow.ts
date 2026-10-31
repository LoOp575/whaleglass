/**
 * PUMP GATE — LINTASAN BARU ("gate2"): flow-absorption di area oversold.
 *
 * Lintasan lama (`source="gate"`, rise ≥2% dari low 24 jam) TIDAK diubah dan
 * tetap berjalan sebagai kontrol. Lintasan ini menjawab hipotesis yang
 * berbeda dan tidak bisa dijawab gate lama:
 *
 *   "penjual sudah kehabisan tenaga" — bukan sekadar "harga sedang naik".
 *
 * Rumus (TF 15m, semua bahan dari kline yang SUDAH di-fetch scanner —
 * nol request API tambahan):
 *
 *   gross_beli[t] = quote_volume[t] × (taker_buy_base[t] / volume[t])
 *   gross_jual[t] = quote_volume[t] − gross_beli[t]
 *
 *   J1  gross_jual[j] ≥ 3 × median(gross_jual, 96 candle sebelum j)
 *   J2  MFI(14)[j] < 30                (tier dasar: 30 / 20 / 10)
 *   J3  volume 24 jam ≥ $1 juta  DAN  umur koin ≥ 10 hari
 *   J4  gross_beli[k] ≥ 0.6 × gross_jual[j]        k = j+1 … j+3 (maks 45 mnt)
 *   J5  close[k] > close[j]
 *   J6  close[k] ≤ close[j] × 1.01                 (anti-chase)
 *
 *   Za  (x − μ) / σ untuk x = gross_beli[k], μ/σ = 96 candle sebelum k
 *       Za ≥ 2 → tier naik satu tingkat + label "beli kuat"
 *       Za < 2 → alert tetap aktif, tier normal  (SKOR, BUKAN GERBANG)
 *   Zs  label "Spike Xσ" untuk candle jual — bukan syarat.
 *
 * Cooldown 2 jam per koin. Episode/receipt/lifecycle dipinjam utuh dari
 * lintasan lain supaya perbandingan di Track Record adil.
 *
 * BUKTI SIMULASI (86 koin, kline 1m asli 17–22 Okt 2026, 193 coin-days):
 *   +5% dalam 24 jam 57.7% (n=26, CI ±19.0) vs kontrol koin-hari-sama 29.6%
 *   → lift 1.95×. Di 2 jam: +3% 34.3%, +5% 0/35 → ini RADAR 24 jam,
 *     bukan alat scalping.
 *   Uji tanpa J2 (MFI) jatuh ke 26.6% (di bawah baseline 35.3%) → J2 adalah
 *   syarat yang menanggung beban; jangan dilepas.
 *   Uji Za sebagai gerbang keras tidak menambah kualitas (45.5% vs 54.2%)
 *   → tetap skor/tier saja.
 *
 * PRINSIP: gagal DB/kline/episode = silent. Pengamat tak boleh membunuh mesin.
 */
import { db } from "@/lib/db";
import type { Kline } from "./binance";
import { getExchangeMeta } from "./binance";
import { computeMfi14, mfiShadowLog } from "./mfi";
import { bornEpisode, canBorn } from "./episode";
import { pushPump, removePump } from "./store";

export const GF_SOURCE = "gate2" as const;
/** Window statistik median/μ/σ (96 candle 15m = 24 jam). */
export const GF_STATS_WIN = 96;
/** Minimum sampel sebelum statistik dianggap sah. */
export const GF_MIN_SAMPLES = 40;
/** J1: kelipatan median gross jual. */
export const GF_SELL_MULT = 3;
/** J2: MFI(14) harus di bawah ini. */
export const GF_MFI_MAX = 30;
/** J4: gross beli minimal sebesar ini × gross jual candle spike. */
export const GF_RECLAIM = 0.6;
/** J6: harga entry maksimal +1% di atas close candle spike (anti-chase). */
export const GF_MAX_CHASE = 0.01;
/** Jendela reclaim: maksimal 3 candle (45 menit) setelah candle spike. */
export const GF_WAIT = 3;
/** Kedalaman pindai candle tertutup terakhir (8 candle = 2 jam). */
export const GF_DEPTH = 8;
/** Alert hanya sah bila candle entry tutup ≤ 60 menit lalu (anti-basi). */
export const GF_MAX_LATE_SEC = 3600;
/** Za di atas ini menaikkan tier satu tingkat. */
export const GF_Z_TIER_UP = 2;
/** Cooldown antar alert per koin (detik) = 2 jam. */
export const GF_COOLDOWN_SEC = 7200;
/** J3: likuiditas minimum (USD, 24 jam). */
export const GF_MIN_VOL24_USD = 1_000_000;
/** J3: umur minimum koin sejak onboard Binance (hari). */
export const GF_MIN_AGE_DAYS = 10;

export type GfTier = "WATCH" | "ALERT" | "HOT";

export interface GfDetect {
  /** index candle spike jual di array tertutup */
  j: number;
  /** index candle reclaim / entry */
  k: number;
  jTime: number;
  kTime: number;
  closeTs: number;
  price: number; // close[k] — harga pola
  prevClose: number; // close[j] — pijakan pantulan
  low24: number;
  high24: number;
  riseFromLowPct: number; // konsisten dengan kolom "RISE DARI LOW" lintasan lain
  regainPct: number; // (close[k] − close[j]) / close[j] — besar pantulan
  mfi: number;
  sellUsd: number;
  buyUsd: number;
  sellMult: number; // gross_jual[j] / median
  ratio: number; // gross_beli[k] / gross_jual[j]
  zSell: number;
  zBuy: number;
  tier: GfTier;
  tierUp: boolean;
  vol24Usd: number;
  /** jarak candle entry dari candle spike (1..3) */
  lagCandles: number;
}

export interface GfCtx {
  nowSec?: number;
  /** epoch detik onboard Binance. null/undefined → cek umur dilewati. */
  onboardTs?: number | null;
  /** override volume 24 jam (mis. dari bulk ticker). Default: hitung dari kline. */
  vol24Usd?: number;
}

/** Gross beli/jual USD satu candle, diturunkan dari share taker-buy base. */
export function grossFlow(k: Kline): { buy: number; sell: number } {
  const qv = k.quote > 0 ? k.quote : k.volume * k.close;
  const vol = k.volume;
  const share = vol > 0 ? Math.max(0, Math.min(1, k.takerBuyBase / vol)) : 0;
  const buy = qv * share;
  return { buy, sell: Math.max(0, qv - buy) };
}

function median(values: number[]): number | null {
  const clean = values.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (clean.length < GF_MIN_SAMPLES) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
}

function meanSd(values: number[], from: number, to: number): { mu: number; sd: number } | null {
  const w = values.slice(Math.max(0, from), to).filter((v) => Number.isFinite(v) && v >= 0);
  if (w.length < GF_MIN_SAMPLES) return null;
  const mu = w.reduce((a, b) => a + b, 0) / w.length;
  const sd = Math.sqrt(w.reduce((a, b) => a + (b - mu) ** 2, 0) / w.length);
  if (!(sd > 0)) return null;
  return { mu, sd };
}

/** Z-score satu titik terhadap 96 candle SEBELUMNYA (tanpa look-ahead). */
export function zAt(values: number[], i: number): number | null {
  const st = meanSd(values, i - GF_STATS_WIN, i);
  if (!st) return null;
  return (values[i] - st.mu) / st.sd;
}

/**
 * Deteksi murni (tanpa DB/network) — dipakai scanner dan unit test.
 * `klines` boleh memuat candle berjalan; hanya candle tertutup yang dinilai.
 */
export function detectGateFlow(klines: Kline[], ctx: GfCtx = {}): GfDetect | null {
  const now = ctx.nowSec ?? Math.floor(Date.now() / 1000);
  const closed = klines.filter((k) => Number.isFinite(k.time) && k.time + 900 <= now);
  const n = closed.length;
  if (n < GF_STATS_WIN + GF_WAIT + 2) return null;

  const flows = closed.map(grossFlow);
  const buys = flows.map((f) => f.buy);
  const sells = flows.map((f) => f.sell);

  const newest = n - 1;
  const oldest = Math.max(GF_STATS_WIN + GF_WAIT, newest - GF_DEPTH + 1);

  for (let k = newest; k >= oldest; k--) {
    const closeTs = closed[k].time + 900;
    // candle entry sudah terlalu lama → alert tidak lagi actionable.
    if (now - closeTs > GF_MAX_LATE_SEC) break;

    for (let j = k - 1; j >= Math.max(k - GF_WAIT, GF_STATS_WIN); j--) {
      // J1 — spike jual luar biasa untuk koin INI (bukan ambang dolar global)
      const med = median(sells.slice(j - GF_STATS_WIN, j));
      if (med === null || !(med > 0)) continue;
      if (!(sells[j] >= GF_SELL_MULT * med)) continue;

      // J2 — MFI di candle spike (memakai definisi repo: base volume)
      const mfi = computeMfi14(closed.slice(Math.max(0, j - 14), j + 1));
      if (mfi === null || !(mfi < GF_MFI_MAX)) continue;

      // J3 — likuiditas + umur koin
      const vol24Usd =
        ctx.vol24Usd ?? closed.slice(Math.max(0, j - 95), j + 1).reduce((a, x) => a + x.quote, 0);
      if (!(vol24Usd >= GF_MIN_VOL24_USD)) continue;
      if (ctx.onboardTs != null) {
        if (!(closed[j].time - ctx.onboardTs >= GF_MIN_AGE_DAYS * 86_400)) continue;
      }

      // J4–J6 — reclaim
      if (!(buys[k] >= GF_RECLAIM * sells[j])) continue;
      if (!(closed[k].close > closed[j].close)) continue;
      if (!(closed[k].close <= closed[j].close * (1 + GF_MAX_CHASE))) continue;

      const zBuy = zAt(buys, k);
      const zSell = zAt(sells, j);
      const order: GfTier[] = ["WATCH", "ALERT", "HOT"];
      let tier: GfTier = mfi < 10 ? "HOT" : mfi < 20 ? "ALERT" : "WATCH";
      let tierUp = false;
      if (zBuy !== null && zBuy >= GF_Z_TIER_UP && tier !== "HOT") {
        tier = order[order.indexOf(tier) + 1];
        tierUp = true;
      }

      const win = closed.slice(Math.max(0, k - 95), k + 1);
      const low24 = Math.min(...win.map((x) => x.low));
      const high24 = Math.max(...win.map((x) => x.high));
      const prevClose = closed[j].close;

      return {
        j,
        k,
        jTime: closed[j].time,
        kTime: closed[k].time,
        closeTs,
        price: closed[k].close,
        prevClose,
        low24,
        high24,
        riseFromLowPct: low24 > 0 ? Math.round(((closed[k].close - low24) / low24) * 10000) / 100 : 0,
        regainPct: prevClose > 0 ? Math.round(((closed[k].close - prevClose) / prevClose) * 10000) / 100 : 0,
        mfi,
        sellUsd: sells[j],
        buyUsd: buys[k],
        sellMult: Math.round((sells[j] / med) * 100) / 100,
        ratio: Math.round((buys[k] / sells[j]) * 1000) / 1000,
        zSell: zSell === null ? 0 : Math.round(zSell * 100) / 100,
        zBuy: zBuy === null ? 0 : Math.round(zBuy * 100) / 100,
        tier,
        tierUp,
        vol24Usd,
        lagCandles: k - j,
      };
    }
  }
  return null;
}

// ---- dedupe memori: satu candle spike = satu alert per proses --------------
const gGf = globalThis as unknown as { __wg_gateflow?: { fired: Map<string, number> } };
function gfState() {
  return (gGf.__wg_gateflow ??= { fired: new Map() });
}

/**
 * Orkestrasi untuk satu simbol — dipanggil dari evalAlerts scanner (kline 15m
 * sudah di tangan). Return true bila alert lahir di proses ini.
 */
export async function gateFlowStep(
  symbol: string,
  klines: Kline[],
  stale: boolean,
  detected?: { detectedTs?: number; detectedPrice?: number }
): Promise<boolean> {
  try {
    if (stale) return false; // data vault T-2/T-3 — bukan kondisi pasar hari ini
    const onboardTs = await getExchangeMeta()
      .then((m) => m.onboard.get(symbol) ?? null)
      .catch(() => null);
    const d = detectGateFlow(klines, {
      nowSec: detected?.detectedTs ?? Math.floor(Date.now() / 1000),
      onboardTs,
    });
    if (!d) return false;

    const st = gfState();
    // satu candle spike hanya diproses sekali per proses
    if (st.fired.get(symbol) === d.jTime) return false;

    const detectedTs = detected?.detectedTs ?? d.closeTs;
    const detectedPrice = detected?.detectedPrice && detected.detectedPrice > 0 ? detected.detectedPrice : d.price;

    // Cooldown 2 jam per koin — DB sebagai sumber kebenaran (tahan cold start)
    const last = await db.pumpSignal
      .findFirst({
        where: { symbol, source: GF_SOURCE },
        orderBy: { ts: "desc" },
        select: { ts: true },
      })
      .catch(() => null);
    if (last && detectedTs - last.ts < GF_COOLDOWN_SEC) {
      st.fired.set(symbol, d.jTime);
      return false;
    }

    // Episode guard (alive / re-entry < 60 mnt) — sama seperti lintasan lain
    const guard = await canBorn(symbol, GF_SOURCE).catch(() => null);
    if (!guard || !guard.ok) {
      st.fired.set(symbol, d.jTime);
      return false;
    }

    const sig = {
      symbol,
      risePct: d.riseFromLowPct,
      price: detectedPrice,
      low24: d.low24,
      high24: d.high24,
      ts: detectedTs,
      source: GF_SOURCE,
    };
    if (!pushPump(sig, { force: guard.reason !== "db-down-fail-open" })) {
      st.fired.set(symbol, d.jTime);
      return false;
    }
    const row = await db.pumpSignal.create({ data: sig }).catch(() => null);
    if (!row) {
      removePump(sig); // jangan tinggalkan ghost di memory
      return false;
    }
    const born = await bornEpisode({
      symbol,
      source: GF_SOURCE,
      alertPrice: sig.price,
      base: d.prevClose,
      risePct: sig.risePct,
      bornTs: sig.ts,
      signalId: row.id,
    }).catch(() => false);
    st.fired.set(symbol, d.jTime);
    if (!born) {
      // instance lain menang INSERT → hapus sinyal duplikat
      await db.pumpSignal.delete({ where: { id: row.id } }).catch(() => {});
      removePump(sig);
      return false;
    }

    // Rincian setup disimpan sebagai TrackEvent (nol migrasi skema), dibaca
    // /api/pump?source=gate2 untuk menampilkan tier + angka pendukung.
    await db.trackEvent
      .create({
        data: {
          name: "gateflow",
          meta: JSON.stringify({
            p: "born",
            signalId: row.id,
            symbol,
            tier: d.tier,
            tierUp: d.tierUp,
            mfi: d.mfi,
            zBuy: d.zBuy,
            zSell: d.zSell,
            sellMult: d.sellMult,
            ratio: d.ratio,
            regainPct: d.regainPct,
            lagCandles: d.lagCandles,
            jTime: d.jTime,
            kTime: d.kTime,
            lagSec: Math.max(0, detectedTs - d.closeTs),
          }),
          path: "/gate2",
          ts: Math.floor(Date.now() / 1000),
        },
      })
      .catch(() => {});

    // Shadow MFI (pengamat, bukan keputusan) — konsisten dengan lintasan lain.
    await mfiShadowLog("born", {
      symbol,
      source: GF_SOURCE,
      alertPrice: sig.price,
      price: detectedPrice,
      mfi: d.mfi,
      signalId: row.id,
      detectedTs,
      lagSec: Math.max(0, detectedTs - d.closeTs),
    }).catch(() => {});

    // Sengaja TANPA notifikasi Telegram selama fase observasi: lintasan
    // eksperimen tidak boleh menambah noise di kanal yang sudah berjalan.
    return true;
  } catch {
    return false; // pengamat diam — scanner tetap sehat
  }
}
