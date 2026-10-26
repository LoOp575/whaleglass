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
    const [latestSnap, symbols15m, symbols60m, heartbeat, aliveEpisodes, latestAlert] =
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
        db.alert.findFirst({ orderBy: { ts: "desc" }, select: { ts: true, type: true } }),
      ]);

    const latestSnapshotAgeSec = latestSnap ? Math.max(0, now - latestSnap.ts) : null;
    const heartbeatAgeSec = heartbeat ? Math.max(0, now - heartbeat.ts) : null;
    const status =
      latestSnapshotAgeSec !== null && latestSnapshotAgeSec <= 10 * 60
        ? "ok"
        : latestSnapshotAgeSec !== null && latestSnapshotAgeSec <= 30 * 60
          ? "degraded"
          : "down";

    return NextResponse.json(
      {
        ok: status === "ok",
        status,
        ts: now,
        db: "ok",
        scanner: {
          latestSnapshotTs: latestSnap?.ts ?? null,
          latestSnapshotAgeSec,
          latestSymbol: latestSnap?.symbol ?? null,
          symbolsScanned15m: symbols15m.length,
          symbolsScanned60m: symbols60m.length,
          heartbeatTs: heartbeat?.ts ?? null,
          heartbeatAgeSec,
          aliveEpisodes,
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
