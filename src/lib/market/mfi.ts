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
import { getKlines } from "./binance";
import { db } from "@/lib/db";

const MFI_PERIOD = 14;

/** MFI(14) TF 15m dari candle selesai. null = data kurang / gagal (silent). */
export async function mfi15m(symbol: string): Promise<number | null> {
  try {
    const { klines, stale } = await getKlines(symbol, "15m", 96);
    if (stale) return null; // data vault T-2/T-3 — bukan money flow hari ini
    const closed = klines.slice(0, -1); // buang candle berjalan
    if (closed.length < MFI_PERIOD + 1) return null;
    const win = closed.slice(-(MFI_PERIOD + 1));
    let pos = 0;
    let neg = 0;
    for (let i = 1; i < win.length; i++) {
      const a = win[i - 1];
      const b = win[i];
      if (!isFinite(b.close) || !isFinite(b.volume)) continue;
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
  } catch {
    return null; // ban / timeout / klines tak tersedia — pengamat diam
  }
}

/** Label arus duit untuk pesan TG (shadow — bukan keputusan). */
export function mfiLabel(mfi: number | null): string {
  if (mfi === null || !isFinite(mfi)) return "";
  const tag = mfi >= 55 ? "KUAT" : mfi >= 45 ? "NETRAL" : "LEMES";
  return `💵 Money Flow: ${tag} (MFI ${mfi.toFixed(0)})`;
}

export type MfiPhase = "born" | "elim" | "survived" | "hourly";

export interface MfiShadowEvent {
  symbol: string;
  source: string;
  alertPrice: number;
  price: number | null;
  mfi: number | null;
}

/**
 * Catat nilai MFI di momen penting episode → TrackEvent (tabel analytics
 * yang sudah ada — NOL migration, pola toggle bot Task 18).
 * name = "mfi_shadow", meta = JSON kecil, path = "/mfi" (dibedakan dari
 * event funnel manusia). Silent-fail total: gagal tulis = log console saja.
 * Retensi 14 hari dipangkas prune() scanner.
 */
export async function mfiShadowLog(
  phase: MfiPhase,
  ev: MfiShadowEvent
): Promise<void> {
  try {
    await db.trackEvent.create({
      data: {
        name: "mfi_shadow",
        meta: JSON.stringify({ p: phase, ...ev, rule: 2 }),
        path: "/mfi",
        ts: Math.floor(Date.now() / 1000),
      },
    });
  } catch (e) {
    console.warn(
      "[mfi] shadow log gagal:",
      e instanceof Error ? e.message : e
    );
  }
}
