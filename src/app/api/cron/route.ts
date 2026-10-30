import { NextRequest, NextResponse } from "next/server";
import { after } from "next/server";
import { finalizeEpisodeBacklog, tickChain } from "@/lib/market/scanner";
import { backfillStep } from "@/lib/market/receipt";
import { store } from "@/lib/market/store";
import { bannedUntil, isBanned } from "@/lib/market/binance";
import { cronSecretConfigured, verifyCronSecret } from "@/lib/market/pro";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Endpoint untuk external cron (GitHub Actions / cron-job.org / UptimeRobot).
 *
 * Satu panggilan menjalankan, berurutan di dalam after():
 *  1. tickChain — beberapa tick scanner (12 simbol/tick) supaya ronda maju
 *     walau pemanggil berikutnya bolong (Task 37).
 *  2. finalizeEpisodeBacklog — menuntaskan episode yang sudah lewat 24 jam
 *     (survived/eliminated). Kuota di sini lebih besar daripada tick biasa
 *     agar backlog besar tidak menyandera tick pengguna.
 *  3. backfillStep — struk receipt untuk scoreboard track record.
 *
 * Urutan serial penting: tick dan finalisasi sama-sama menulis episode, dan
 * menjalankan keduanya paralel hanya menambah kontensi lease/DB.
 *
 * Keamanan transisi: tanpa WG_CRON_SECRET endpoint mempertahankan perilaku
 * lama. Setelah secret yang sama dipasang di server dan pemanggil cron,
 * Authorization: Bearer <secret> atau x-cron-secret menjadi wajib.
 */
export async function GET(req: NextRequest) {
  if (
    cronSecretConfigured() &&
    !verifyCronSecret(
      req.headers.get("authorization") ?? req.headers.get("x-cron-secret")
    )
  ) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const st = store();
  const work = (async () => {
    // Finalisasi backlog lebih dulu: tanpa ini episode lama menyandera feed,
    // scoreboard, dan notifikasi. Anggaran total dijaga di bawah maxDuration
    // 60 dtk supaya tidak dipotong di tengah jalan.
    const finalize = await finalizeEpisodeBacklog(120, 32_000).catch(() => ({
      survived: 0,
      scanned: 0,
    }));
    const ticks = await tickChain(3, 18_000, {
      maxBatch: 12,
      lifecycle: {
        maxFinalScans: 6,
        maxPeriodicScans: 4,
        maxLiveBreachChecks: 16,
        maxDurationMs: 10_000,
      },
    }).catch(() => 0);
    const backfilled = await backfillStep(24).catch(() => 0);
    return { ticks, finalize, backfilled };
  })();

  try {
    after(() => work.then(() => undefined));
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

/**
 * Laporan hasil kerja panggilan cron sebelumnya tidak tersedia lintas
 * instance serverless; /api/health tetap menjadi sumber observabilitas.
 */
export async function POST(req: NextRequest) {
  return GET(req);
}
