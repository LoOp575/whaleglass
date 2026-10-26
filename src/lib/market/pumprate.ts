/**
 * PUMP RATE — lintasan ketiga (Mesin Alert v2), rumus INDEPENDEN dari
 * catcher/gate. Hanya dua bahan: MFI(14) + volume, TF 15m.
 *
 * Resep (persis replay 86 hari — scripts/pumprate_sim90.py, config C):
 *   1. OVERSOLD   MFI14 < 30, diukur di candle SEBELUM candle bakar (i-1)
 *   2. SENYAP     2 candle berturut (i-2, i-1) volume < 0.8 × MA20 volume
 *                 (MA20 dihitung pada index masing-masing, termasuk dirinya)
 *   3. BAKAR      candle i: close ≥ +1.5% vs close[i-1] DAN volume ≥ 2.0 × MA20
 *   → ⚡ alert ala pump gate; cooldown 2 jam per koin (8 candle 15m).
 *
 * Indikasi replay SPOT (50 pair USDT terliquid, 08 Apr–25 Okt 2026,
 * 391.139 candle baseline): 32 trigger, P(≥3% dalam 2 jam) 21.9% = lift
 * 3.71× vs baseline, P(≥5%) 12.5% = 6.0×. Ini belum bukti live futures:
 * universe dipilih dari volume saat replay dan konfigurasi dibandingkan
 * pada sampel yang sama. Median close+2h = −0.32% → RADAR, bukan auto-buy.
 *
 * WINDOW TANGKAP (perbaikan 25 Okt 2026 — bukti miss nyata ERAUSDT 11:30 WIB
 * live tapi rows 0): awalnya cuma candle closed TERAKHIR (n-2) dievaluasi →
 * candle bakar cuma terlihat 15 mnt, padahal ronda penuh 522 koin butuh
 * 43.5–87 mnt (cron eksternal 1–2 mnt x 12 koin) → mayoritas trigger koin
 * non-hot lewat tak terdeteksi. Kini n-2..n-7 (6 candle closed terakhir,
 * 90 mnt) dievaluasi tertua → terbaru = urutan alert persis sim. NOL API
 * tambahan (96 candle tetap), dedup per-candle + cooldown DB tetap.
 *
 * PRINSIP BESI (sama dengan MFI shadow): langkah ini dijalankan di dalam
 * blok try evalAlerts yang KLINE 15m-nya SUDAH di-fetch untuk cek whale
 * entry — NOL request API tambahan. Gagal db/episode → silent → scanner
 * tetap sehat. Episode lifecycle (elim −5%, survived 24 jam, struk, track
 * record) dipinjam utuh lewat source "rate" — satu rumus baru, nol tabel baru.
 */
import { db } from "@/lib/db";
import type { Kline } from "./binance";
import { canBorn, bornEpisode } from "./episode";
import { pushPump, removePump, store } from "./store";
import { mfiShadowLog } from "./mfi";
import { tgQueueRate } from "./telegram";

/** MFI maksimum candle i-1 agar dianggap oversold. */
export const PR_MFI_MAX = 30;
/** Volume candle senyap < ambang × MA20. */
export const PR_QUIET_MULT = 0.8;
/** Volume candle bakar ≥ ambang × MA20. */
export const PR_BURN_VOLX = 2.0;
/** Kenaikan minimum candle bakar (desimal: 0.015 = +1.5%). */
export const PR_BURN_CHG = 0.015;
/** Cooldown antar trigger per koin (detik) — 8 candle 15m = 2 jam (sim). */
export const PR_COOLDOWN_SEC = 7200;
/** Window MA volume. */
export const PR_MA_WIN = 20;
/** Warmup minimum candle (sim mulai evaluasi di index 60). */
export const PR_WARMUP = 60;
/**
 * Kedalaman window tangkap: candle closed terakhir yang dievaluasi
 * (n-2 sampai n-2-DEPTH+1). 6 candle = 90 mnt > ronda terlama (522/12 koin
 * x cron 2 mnt = 87 mnt) → tiap candle pasti ke-evaluasi minimal 1×.
 */
export const PR_DEPTH = 6;
/** Umur maksimum candle bakar sejak close (detik) — 90 mnt = 6 candle 15m. */
export const PR_MAX_LATE_SEC = 5400;

export interface PrDetect {
  i: number; // index candle bakar (closed terakhir)
  time: number; // open time candle bakar (detik)
  closeTs: number; // momen candle bakar tutup = momen alert
  chgPct: number; // % kenaikan candle bakar
  mfiPrev: number; // MFI14 di candle i-1 (< 30)
  volX: number; // volume bakar / MA20
  price: number; // close candle bakar (harga alert)
  low: number; // low candle bakar
  high: number; // high candle bakar
  prevClose: number; // close[i-1] — pijakan catapult
}

/** MFI14 standar yang BERAKHIR di index j (14 transisi j-13..j). null = data kurang. */
function mfiAt(k: Kline[], j: number): number | null {
  if (j < 14) return null;
  let pos = 0;
  let neg = 0;
  for (let x = j - 13; x <= j; x++) {
    const a = k[x - 1];
    const b = k[x];
    if (!a || !b || !isFinite(b.close) || !isFinite(b.volume)) continue;
    const tp0 = (a.high + a.low + a.close) / 3;
    const tp1 = (b.high + b.low + b.close) / 3;
    const mf = tp1 * b.volume;
    if (tp1 > tp0) pos += mf;
    else if (tp1 < tp0) neg += mf;
  }
  // edge handling persis sim (pumprate_sim90.mfi_series)
  if (neg === 0) return 100;
  if (pos === neg) return 50;
  return 100 - 100 / (1 + pos / neg);
}

/** MA volume 20 candle yang BERAKHIR di index j (termasuk dirinya). null = data kurang. */
function maVolAt(k: Kline[], j: number): number | null {
  if (j < PR_MA_WIN - 1) return null;
  let s = 0;
  for (let x = j - PR_MA_WIN + 1; x <= j; x++) {
    const v = k[x]?.volume;
    if (!isFinite(v)) return null;
    s += v;
  }
  return s / PR_MA_WIN;
}

/**
 * Cek pola di SATU candle closed (index i). Persis replay sim90 config C.
 */
function matchAt(k: Kline[], i: number, closeTs: number): PrDetect | null {
  const mfiPrev = mfiAt(k, i - 1);
  if (mfiPrev === null || !(mfiPrev < PR_MFI_MAX)) return null;

  const maI2 = maVolAt(k, i - 2);
  const maI1 = maVolAt(k, i - 1);
  const maI = maVolAt(k, i);
  if (maI2 === null || maI1 === null || maI === null) return null;
  if (!(k[i - 2].volume < PR_QUIET_MULT * maI2)) return null;
  if (!(k[i - 1].volume < PR_QUIET_MULT * maI1)) return null;
  if (!(k[i].volume >= PR_BURN_VOLX * maI)) return null;

  const prevClose = k[i - 1].close;
  if (!(prevClose > 0)) return null;
  const chg = k[i].close / prevClose - 1;
  if (!(chg >= PR_BURN_CHG)) return null;

  return {
    i,
    time: k[i].time,
    closeTs,
    chgPct: Math.round(chg * 10000) / 100,
    mfiPrev: Math.round(mfiPrev * 10) / 10,
    volX: Math.round((k[i].volume / maI) * 100) / 100,
    price: k[i].close,
    low: k[i].low,
    high: k[i].high,
    prevClose,
  };
}

/**
 * Deteksi pola di candle CLOSED TERAKHIR sampai PR_DEPTH candle ke belakang
 * (array getKlines: elemen terakhir = candle berjalan). Dievaluasi TERTUA →
 * TERBARU supaya urutan alert = urutan waktu seperti sim (kalau 2 candle
 * lolos sekaligus, yang tua dulu; yang muda nanti keblokir cooldown DB).
 * Return null bila tidak trigger / data kurang / semua basi.
 */
export function detectPumprate(k: Kline[]): PrDetect | null {
  const n = k.length;
  if (n < PR_WARMUP + 1) return null;
  const now = Math.floor(Date.now() / 1000);
  for (let d = PR_DEPTH - 1; d >= 0; d--) {
    const i = n - 2 - d;
    if (i < 15) break; // butuh MFI14 di i-1
    const closeTs = k[i].time + 15 * 60;
    // candle lebih tua dari window → skip (kandidat lebih muda masih bisa lolos)
    if (now - closeTs > PR_MAX_LATE_SEC) continue;
    const det = matchAt(k, i, closeTs);
    if (det) return det;
  }
  return null;
}

// ---- dedupe memori: satu candle bakar = satu alert per proses ---------------
const gPr = globalThis as unknown as {
  __wg_pr?: { fired: Map<string, number>; lastTry: Map<string, number> };
};

function prState() {
  return (gPr.__wg_pr ??= { fired: new Map(), lastTry: new Map() });
}

/**
 * Orkestrasi PUMP RATE untuk satu simbol — panggil dari evalAlerts scanner
 * (kline 15m sudah di tangan). Return true bila alert lahir di proses ini.
 * Semua kegagalan silent (pengamat tak boleh membunuh mesin).
 */
export async function pumprateStep(
  symbol: string,
  klines: Kline[],
  stale: boolean,
  detected?: { detectedTs?: number; detectedPrice?: number }
): Promise<boolean> {
  try {
    if (stale) return false; // data vault T-2/T-3 — bukan kondisi pasar hari ini
    const d = detectPumprate(klines);
    if (!d) return false;

    const st = prState();
    const now = Math.floor(Date.now() / 1000);

    // satu candle bakar hanya di-proses sekali per proses — selama window 90
    // mnt candle yang sama bisa terlihat di beberapa sweep; kunci dedup =
    // open time candle (d.time), bukan index array
    if (st.fired.get(symbol) === d.time) return false;
    // pacing DB: maks 1 query cooldown per simbol per 60 dtk (burn candle bisa
    // terlihat di beberapa sweep; setelah fired/Cooldown tercatat di memori)
    const lastTry = st.lastTry.get(symbol) ?? 0;
    if (now - lastTry < 60 && st.fired.has(symbol)) return false;
    st.lastTry.set(symbol, now);

    // Cooldown 2 jam per koin — sumber kebenaran DB (tahan cold start), pola sim
    // `i - last < 8 candle`.
    const lastSig = await db.pumpSignal
      .findFirst({
        where: { symbol, source: "rate" },
        orderBy: { ts: "desc" },
        select: { ts: true },
      })
      .catch(() => null);
    if (lastSig && (detected?.detectedTs ?? d.closeTs) - lastSig.ts < PR_COOLDOWN_SEC) {
      st.fired.set(symbol, d.time); // candle ini memang dalam cooldown
      return false;
    }

    // Episode guard: blok bila episode "rate" koin ini masih alive / baru
    // berakhir < 60 mnt (anti duplikat + anti churn, pola lintasan lain).
    const guard = await canBorn(symbol, "rate").catch(() => null);
    if (!guard || !guard.ok) {
      st.fired.set(symbol, d.time);
      return false;
    }

    // Sinyal publik diukur dari momen scanner benar-benar mendeteksi pola,
    // bukan dari close candle bakar yang bisa sudah lewat sampai 90 menit.
    // Close historis tetap dapat direkonstruksi dari detectedTs-lagSec di
    // shadow log; receipt/episode memakai harga yang tersedia bagi user.
    const detectedTs = detected?.detectedTs ?? d.closeTs;
    const detectedPrice =
      detected?.detectedPrice && detected.detectedPrice > 0
        ? detected.detectedPrice
        : d.price;
    const sig = {
      symbol,
      risePct: d.chgPct,
      price: detectedPrice,
      low24: d.low,
      high24: d.high,
      ts: detectedTs,
      source: "rate",
    };
    if (!pushPump(sig, { force: guard.reason !== "db-down-fail-open" })) {
      st.fired.set(symbol, d.time);
      return false;
    }
    const row = await db.pumpSignal.create({ data: sig }).catch(() => null);
    if (!row) {
      // DB gagal — cabut ghost memory dan JANGAN tandai fired: candle masih
      // di window 90 mnt, scan berikutnya wajib retry candle yang sama.
      removePump(sig);
      return false;
    }
    const born = await bornEpisode({
      symbol,
      source: "rate",
      alertPrice: sig.price,
      base: d.prevClose,
      risePct: sig.risePct,
      bornTs: sig.ts,
      signalId: row.id,
    }).catch(() => false);
    st.fired.set(symbol, d.time);
    if (!born) {
      // instance lain menang INSERT → hapus sinyal duplikat dari DB + memory
      await db.pumpSignal.delete({ where: { id: row.id } }).catch(() => {});
      removePump(sig);
      return false;
    }

    // Shadow log MFI di momen lahir — nilai PERSIS yang memicu (MFI i-1).
    // signalId membuat pemetaan feed deterministik; lag dicatat agar
    // evaluasi tidak menyamakan close candle dengan waktu user menerima.
    await mfiShadowLog("born", {
      symbol,
      source: "rate",
      alertPrice: sig.price,
      price: detected?.detectedPrice ?? sig.price,
      mfi: d.mfiPrev,
      signalId: row.id,
      detectedTs: detected?.detectedTs ?? now,
      lagSec: Math.max(0, (detected?.detectedTs ?? now) - d.closeTs),
    }).catch(() => {});

    // Kurir TG (dikirim tgFlush akhir tick; mfi tag bawaan dari bornBlock rate)
    const tk = store().ticker.get(symbol);
    const snap = store().snaps.get(symbol);
    tgQueueRate({
      symbol,
      alertPrice: sig.price,
      chgPct: d.chgPct,
      volX: d.volX,
      mfi: d.mfiPrev,
      price: tk?.price ?? sig.price,
      vol24: tk?.quoteVol ?? 0,
      oiUsd: snap && tk ? snap.oi * tk.price : 0,
    });
    return true;
  } catch {
    return false; // pengamat diam — scanner tetap sehat
  }
}
