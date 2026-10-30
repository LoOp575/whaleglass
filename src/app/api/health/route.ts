import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { bannedUntil, isBanned } from "@/lib/market/binance";
import { store } from "@/lib/market/store";

export const dynamic = "force-dynamic";

/**
 * Health observasional global. Endpoint ini sengaja TIDAK memicu scanner:
 * monitor eksternal harus dapat membedakan "cron hidup" dari sekadar
 * "health check yang membuka halaman ikut menggerakkan scanner".
 */
export async function GET() {
  const now = Math.floor(Date.now() / 1000);
  const st = store();

  try {
    const [latestSnap, symbols15m, symbols60m, heartbeat, aliveEpisodes, overdueEpisodes, latestAlert] =
      await Promise.all([
        db.snapshot.findFirst({ orderBy: { ts: "desc" }, select: { ts: true, symbol: true } }),
        db.snapshot.groupBy({
          by: ["symbol"],
          where: { ts: { gte: now - 15 * 60 } },
          _max: { ts: true },
        }),
        db.snapshot.groupBy({
          by: ["symbol"],
          where: { ts: { gte: now - 60 * 60 } },
          _max: { ts: true },
        }),
        db.trackEvent.findFirst({
          where: { name: "scanner_heartbeat" },
          orderBy: { ts: "desc" },
          select: { ts: true, meta: true },
        }),
        db.pumpEpisode.count({ where: { state: "alive" } }),
        db.pumpEpisode.count({
          where: { state: "alive", bornTs: { lte: now - 24 * 3600 } },
        }),
        db.alert.findFirst({ orderBy: { ts: "desc" }, select: { ts: true, type: true } }),
      ]);

    const latestSnapshotAgeSec = latestSnap ? Math.max(0, now - latestSnap.ts) : null;
    const heartbeatAgeSec = heartbeat ? Math.max(0, now - heartbeat.ts) : null;

    let heartbeatSymbols = 0;
    if (heartbeat?.meta) {
      try {
        const parsed = JSON.parse(heartbeat.meta) as { symbols?: unknown };
        if (typeof parsed.symbols === "number" && parsed.symbols > 0) {
          heartbeatSymbols = Math.floor(parsed.symbols);
        }
      } catch {
        /* meta lama/rusak — denominator dari instance saja */
      }
    }
    const totalSymbols = Math.max(st.symbols.length, heartbeatSymbols);
    const coveragePct = (count: number) =>
      totalSymbols > 0 ? Math.round((count / totalSymbols) * 1000) / 10 : null;
    const coverage15mPct = coveragePct(symbols15m.length);
    const coverage60mPct = coveragePct(symbols60m.length);

    // Satu snapshot yang sangat baru tidak cukup untuk menyatakan scanner
    // sehat. Status ok juga mensyaratkan cakupan minimum: >=5% watchlist
    // dalam 15 menit dan >=50% dalam 60 menit. Tanpa denominator yang
    // diketahui, status terbaik adalah degraded, bukan klaim ok.
    const enoughCoverage =
      totalSymbols >= 50 &&
      coverage15mPct !== null &&
      coverage60mPct !== null &&
      coverage15mPct >= 5 &&
      coverage60mPct >= 50;
    const status =
      latestSnapshotAgeSec !== null && latestSnapshotAgeSec <= 10 * 60 && enoughCoverage
        ? "ok"
        : latestSnapshotAgeSec !== null && latestSnapshotAgeSec <= 30 * 60
          ? "degraded"
          : "down";

    // Alasan eksplisit supaya monitoring bisa membedakan outage, cron bolong,
    // dan backlog finalisasi tanpa menebak dari satu angka.
    const reasons: string[] = [];
    if (latestSnapshotAgeSec === null) reasons.push("belum ada snapshot sama sekali");
    else if (latestSnapshotAgeSec > 30 * 60) reasons.push(`snapshot terbaru ${Math.round(latestSnapshotAgeSec / 60)} menit lalu`);
    else if (latestSnapshotAgeSec > 10 * 60) reasons.push(`snapshot terbaru ${latestSnapshotAgeSec} dtk lalu (>10 menit)`);
    if (totalSymbols < 50) reasons.push("denominator watchlist belum diketahui");
    if ((coverage15mPct ?? 0) < 5) reasons.push(`coverage 15m ${coverage15mPct ?? 0}% (<5%)`);
    if ((coverage60mPct ?? 0) < 50) reasons.push(`coverage 60m ${coverage60mPct ?? 0}% (<50%)`);
    if (overdueEpisodes > 0) reasons.push(`${overdueEpisodes} episode lewat 24 jam belum difinalisasi`);

    return NextResponse.json(
      {
        ok: status === "ok",
        status,
        reasons,
        ts: now,
        db: "ok",
        scanner: {
          latestSnapshotTs: latestSnap?.ts ?? null,
          latestSnapshotAgeSec,
          latestSymbol: latestSnap?.symbol ?? null,
          symbolsScanned15m: symbols15m.length,
          symbolsScanned60m: symbols60m.length,
          totalSymbols: totalSymbols || null,
          coverage15mPct,
          coverage60mPct,
          heartbeatTs: heartbeat?.ts ?? null,
          heartbeatAgeSec,
          aliveEpisodes,
          overdueEpisodes,
          latestAlertTs: latestAlert?.ts ?? null,
          latestAlertType: latestAlert?.type ?? null,
        },
        instance: {
          symbolsLoaded: st.symbols.length,
          localSnapshots: st.snaps.size,
          localScans: st.scans,
          localErrors: st.errs,
          startedAt: Math.floor(st.startedAt / 1000),
        },
        binance: {
          banned: isBanned(),
          bannedUntil: isBanned() ? bannedUntil() : null,
        },
      },
      { status: status === "down" ? 503 : 200 }
    );
  } catch {
    return NextResponse.json(
      {
        ok: false,
        status: "down",
        ts: now,
        db: "unavailable",
        instance: {
          symbolsLoaded: st.symbols.length,
          localSnapshots: st.snaps.size,
          localScans: st.scans,
          localErrors: st.errs,
        },
      },
      { status: 503 }
    );
  }
}
