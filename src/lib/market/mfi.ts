/**
 * MFI 14 (Money Flow Index) di TF 15m — SHADOW MODE (Mesin Alert v2).
 *
 * PRINSIP BESI: MFI hanyalah PENGAMAT. Nilainya dicatat (TrackEvent) dan
 * ditampilkan sebagai tag di pesan Telegram — dia TIDAK PERNAH memutuskan
 * apapun (bukan filter BORN, bukan veto eliminasi di fase ini). Kegagalan
 * hitung → null → tanpa tag/log "n/a" → scanner tetap sehat. Iron rule
 * yang sama dengan Telegram: pengamat tak boleh membunuh mesin.
 *
 * Definisi (standar):
 *   TP    = (high + low + close) / 3
 *   RawMF = TP × volume
 *   MF+   = Σ RawMF pada candle yang TP-nya NAIK vs candle sebelumnya
 *   MF−   = Σ RawMF pada candle yang TP-nya TURUN
 *   MFI   = 100 − 100 / (1 + MF+/MF−)          skala 0–100
 * Dihitung dari 15 candle 15m TERAKHIR yang SUDAH TUTUP (candle berjalan
 * diabaikan) = 14 transisi TP. Koin dengan histori kurang → null.
 */
import { getKlines, type Kline } from "./binance";
import { db } from "@/lib/db";

const MFI_PERIOD = 14;
const CMF_PERIOD = 20;

type MoneyFlowCandle = Pick<Kline, "high" | "low" | "close" | "volume">;

/** MFI(14) murni dari candle tertutup yang sudah terurut waktu. */
export function computeMfi14(closed: MoneyFlowCandle[]): number | null {
  if (closed.length < MFI_PERIOD + 1) return null;
  const win = closed.slice(-(MFI_PERIOD + 1));
  let pos = 0;
  let neg = 0;
  for (let i = 1; i < win.length; i++) {
    const a = win[i - 1];
    const b = win[i];
    if (
      !isFinite(a.high) || !isFinite(a.low) || !isFinite(a.close) ||
      !isFinite(b.high) || !isFinite(b.low) || !isFinite(b.close) ||
      !isFinite(b.volume)
    ) {
      continue;
    }
    const tp0 = (a.high + a.low + a.close) / 3;
    const tp1 = (b.high + b.low + b.close) / 3;
    const mf = tp1 * b.volume;
    if (tp1 > tp0) pos += mf;
    else if (tp1 < tp0) neg += mf;
  }
  if (pos + neg <= 0) return null;
  if (neg <= 0) return 100;
  if (pos <= 0) return 0;
  return Math.round((100 - 100 / (1 + pos / neg)) * 10) / 10;
}

/**
 * Chaikin Money Flow (20) murni:
 * Σ(((2C-H-L)/(H-L))×V) / ΣV pada 20 candle tertutup terakhir.
 * Hanya dicatat sebagai shadow lifecycle; belum menjadi filter/verdict.
 */
export function computeCmf20(closed: MoneyFlowCandle[]): number | null {
  if (closed.length < CMF_PERIOD) return null;
  const win = closed.slice(-CMF_PERIOD);
  let numerator = 0;
  let denominator = 0;
  for (const k of win) {
    if (!isFinite(k.high) || !isFinite(k.low) || !isFinite(k.close) || !isFinite(k.volume)) {
      continue;
    }
    const range = k.high - k.low;
    const multiplier = range > 0 ? (2 * k.close - k.high - k.low) / range : 0;
    numerator += multiplier * k.volume;
    denominator += k.volume;
  }
  if (denominator <= 0) return null;
  return Math.round((numerator / denominator) * 1000) / 1000;
}

export interface MoneyFlow {
  mfi: number | null;
  cmf: number | null;
}

/** MFI + CMF dalam satu fetch kline agar shadow logging tidak menambah request. */
export async function moneyFlow15m(symbol: string): Promise<MoneyFlow> {
  try {
    const { klines, stale } = await getKlines(symbol, "15m", 96);
    if (stale) return { mfi: null, cmf: null };
    const now = Math.floor(Date.now() / 1000);
    const closed = klines.filter((k) => k.time + 900 <= now);
    return { mfi: computeMfi14(closed), cmf: computeCmf20(closed) };
  } catch {
    return { mfi: null, cmf: null }; // ban / timeout — pengamat diam
  }
}

/** MFI(14) TF 15m dari candle selesai. null = data kurang / gagal (silent). */
export async function mfi15m(symbol: string): Promise<number | null> {
  return (await moneyFlow15m(symbol)).mfi;
}

/** Label deskriptif MFI untuk pesan TG (shadow — bukan keputusan/sinyal). */
export function mfiLabel(mfi: number | null): string {
  if (mfi === null || !isFinite(mfi)) return "";
  const tag = mfi >= 55 ? "tinggi" : mfi >= 45 ? "netral" : "rendah";
  return `💵 MFI ${tag} (${mfi.toFixed(0)}) — pengamat, bukan sinyal`;
}

export type MfiPhase = "born" | "elim" | "survived" | "hourly";

export interface MfiShadowEvent {
  symbol: string;
  source: string;
  alertPrice: number;
  price: number | null;
  mfi: number | null;
  cmf?: number | null;
  signalId?: string;
  episodeId?: string;
  bornTs?: number;
  detectedTs?: number;
  lagSec?: number;
}

/**
 * Catat nilai MFI di momen penting episode → TrackEvent (tabel analytics
 * yang sudah ada — NOL migration, pola toggle bot Task 18).
 * name = "mfi_shadow", meta = JSON kecil, path = "/mfi" (dibedakan dari
 * event funnel manusia). Silent-fail total: gagal tulis = log console saja.
 * Retensi 90 hari dipangkas prune() scanner untuk analisis lintas regime.
 */
export async function mfiShadowLog(
  phase: MfiPhase,
  ev: MfiShadowEvent
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  // Hourly memakai kunci deterministik episode+bucket umur (mis.
  // /mfi/hourly/<episodeId>/3). Pre-check + partial unique index pada
  // (name,path) mencegah instance serverless lain mencatat jam yang sama.
  const hourlyBucket =
    phase === "hourly" && ev.episodeId && ev.bornTs
      ? Math.max(0, Math.floor((now - ev.bornTs) / 3600))
      : null;
  const path =
    hourlyBucket !== null
      ? `/mfi/hourly/${ev.episodeId}/${hourlyBucket}`
      : "/mfi";

  try {
    if (hourlyBucket !== null) {
      const existing = await db.trackEvent.findFirst({
        where: { name: "mfi_shadow", path },
        select: { id: true },
      });
      if (existing) return;
    }
    await db.trackEvent.create({
      data: {
        name: "mfi_shadow",
        meta: JSON.stringify({ p: phase, ...ev, rule: 2 }),
        path,
        ts: now,
      },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (/unique constraint/i.test(message)) return; // instance lain menang
    console.warn("[mfi] shadow log gagal:", message);
  }
}

// ---- MFI live untuk feed web (cache TTL — anti rate-limit) ------------------
// /api/pump dipoll tiap 20 dtk per client; menghitung MFI per baris per request
// = bunuh kuota Binance. Maka: cache per simbol (TTL 10 menit — MFI TF 15m
// bergerak lambat) + route hanya menghitung MAKS 3 simbol per request, sisanya
// disajikan dari cache. Pengamat tetap pengamat: nilai ini HANYA tampilan.

const MFI_LIVE_TTL = 600; // detik — umur cache segar
const MFI_LIVE_MAX_AGE = 1800; // detik — di atas ini dianggap basi (null)

const gMfiLive = globalThis as unknown as {
  __wg_mfi_live?: Map<string, { v: number | null; ts: number }>;
};

export interface MfiLive {
  v: number | null; // null = warm-up koin baru / data kurang / belum dihitung
  ageSec: number; // umur nilai cache (0 = baru dihitung)
}

function mfiLiveMap(): Map<string, { v: number | null; ts: number }> {
  return (gMfiLive.__wg_mfi_live ??= new Map());
}

/** Nilai cache apa adanya (tanpa hitung). null = belum ada entri. */
export function mfiCached(symbol: string): MfiLive | null {
  const hit = mfiLiveMap().get(symbol);
  if (!hit) return null;
  return { v: hit.v, ageSec: Math.floor(Date.now() / 1000) - hit.ts };
}

/** Cache-segar? (untuk route memilih simbol mana yang di-refresh tick ini) */
export function mfiNeedsRefresh(symbol: string): boolean {
  const hit = mfiLiveMap().get(symbol);
  if (!hit) return true;
  return Math.floor(Date.now() / 1000) - hit.ts >= MFI_LIVE_TTL;
}

/** Ambil MFI: dari cache bila segar, hitung baru bila kedaluwarsa. */
export async function mfiLive(symbol: string): Promise<MfiLive> {
  const m = mfiLiveMap();
  const now = Math.floor(Date.now() / 1000);
  const hit = m.get(symbol);
  if (hit && now - hit.ts < MFI_LIVE_TTL) {
    return { v: hit.v, ageSec: now - hit.ts };
  }
  const v = await mfi15m(symbol);
  m.set(symbol, { v, ts: now });
  return { v, ageSec: 0 };
}

/** Nilai siap-tampil untuk baris feed: null bila basi/belum ada. */
export function mfiDisplay(symbol: string): number | null {
  const hit = mfiLiveMap().get(symbol);
  if (!hit) return null;
  const age = Math.floor(Date.now() / 1000) - hit.ts;
  if (age > MFI_LIVE_MAX_AGE) return null; // basi → jangan menyesatkan
  return hit.v;
}

/** Level MFI deskriptif (untuk warna/label web). null = n/a. */
export function mfiTier(mfi: number | null): "tinggi" | "netral" | "rendah" | null {
  if (mfi === null || !isFinite(mfi)) return null;
  if (mfi >= 55) return "tinggi";
  if (mfi >= 45) return "netral";
  return "rendah";
}
