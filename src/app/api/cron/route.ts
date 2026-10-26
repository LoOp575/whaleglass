import { NextResponse } from "next/server";
import { after } from "next/server";
import { tickChain } from "@/lib/market/scanner";
import { backfillStep } from "@/lib/market/receipt";
import { store } from "@/lib/market/store";
import { bannedUntil, isBanned } from "@/lib/market/binance";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Endpoint untuk external cron (cron-job.org / UptimeRobot / GitHub Actions).
 * Panggil GET /api/cron tiap 1-2 menit supaya sweep berjalan tanpa trafik pengunjung.
 * 12 simbol per tick — respon INSTAN dan tick berantai (maks 3 tick / ~36 koin)
 * jalan via after() dalam batas maxDuration: satu panggilan tetap memajukan
 * ronda walaupun pemanggil berikutnya bolong (Task 37).
 * Sekalian backfill struk (receipt) untuk scoreboard track record.
 */
export async function GET() {
  const st = store();
  try {
    after(() => tickChain(3).catch(() => {}));
  } catch {
    /* di luar request scope — abaikan */
  }
  try {
    after(() => backfillStep(10).catch(() => {}));
  } catch {
    /* di luar request scope — abaikan */
  }
  return NextResponse.json({
    ok: true,
    chained: true,
    scanned: st.snaps.size,
    symbols: st.symbols.length,
    scans: st.scans,
    errs: st.errs,
    banned: isBanned(),
    bannedUntil: isBanned() ? bannedUntil() : null,
    ts: Math.floor(Date.now() / 1000),
  });
}
