import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { getTickersBulk } from "@/lib/market/binance";
import { receiptForRow, recentReceiptForRow, type ReceiptData } from "@/lib/market/receipt";
import { PRO_COOKIE, verifyProCookie } from "@/lib/market/pro";
import { kickScanner } from "@/lib/market/scanner";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function dipFromReceipt(r: ReceiptData | null): number | null {
  if (!r) return null;
  if (typeof r.dipBeforePeakPct === "number") return r.dipBeforePeakPct;
  if (r.troughTs && r.troughTs <= r.peakTs) return r.troughPct;
  const before = r.series.filter(([ts]) => ts <= r.peakTs);
  if (!before.length || !(r.refPrice > 0)) return null;
  const minClose = Math.min(...before.map(([, v]) => v));
  return ((minClose - r.refPrice) / r.refPrice) * 100;
}

export async function GET(req: NextRequest) {
  kickScanner();
  const sp = req.nextUrl.searchParams;
  const daysRaw = parseInt(sp.get("days") || "30", 10) || 30;
  const days = [1, 7, 30].includes(daysRaw) ? daysRaw : 30;
  const limit = Math.max(1, Math.min(parseInt(sp.get("limit") || "125", 10) || 125, 250));
  const sourceRaw = sp.get("source") || "all";
  const source = ["catcher", "gate", "gate2", "rate", "rate2"].includes(sourceRaw) ? sourceRaw : null;
  const now = Math.floor(Date.now() / 1000);
  const since = now - days * 24 * 3600;

  let isPro = false;
  try {
    const jar = await cookies();
    isPro = !!verifyProCookie(jar.get(PRO_COOKIE)?.value);
  } catch {
    isPro = false;
  }

  const freshCut = now - 24 * 3600;
  const baseWhere = { ts: { gte: since }, ...(source ? { source } : {}) };
  const visibleWhere = isPro
    ? baseWhere
    : { ...baseWhere, ts: { gte: since, lte: freshCut } };
  const [totalInWindow, lockedFreshCount, signals] = await Promise.all([
    db.pumpSignal.count({ where: baseWhere }).catch(() => 0),
    isPro
      ? Promise.resolve(0)
      : db.pumpSignal.count({ where: { ...baseWhere, ts: { gte: since, gt: freshCut } } }).catch(() => 0),
    db.pumpSignal.findMany({
      where: visibleWhere,
      orderBy: { ts: "desc" },
      take: limit,
      select: {
        id: true,
        symbol: true,
        source: true,
        ts: true,
        price: true,
        low24: true,
        high24: true,
        risePct: true,
        outcome: true,
        createdAt: true,
      },
    }).catch(() => []),
  ]);
  const ids = signals.map((s) => s.id);
  const episodes = ids.length
    ? await db.pumpEpisode.findMany({
        where: { signalId: { in: ids } },
        select: { signalId: true, state: true, endTs: true },
      }).catch(() => [])
    : [];
  const episodeBySignal = new Map(episodes.map((e) => [e.signalId, e]));
  const bulk = await getTickersBulk().catch(() => new Map());

  const visible = signals;
  const outcomes = new Map<string, ReceiptData | null>();
  for (const s of visible) {
    outcomes.set(s.id, recentReceiptForRow("pump", {
      id: s.id,
      symbol: s.symbol,
      price: s.price,
      ts: s.ts,
      side: "long",
      outcome: s.outcome,
      source: s.source,
      createdAt: s.createdAt,
    }, { scheduleRefresh: false }));
  }
  // Fill/refresh hanya sedikit receipt per request; backfill cron menangani
  // long tail agar halaman ini tidak memicu badai request Binance. Receipt
  // running basi sengaja null di atas sampai refresh selesai.
  const missing = visible.filter((s) => !outcomes.get(s.id)).slice(0, 6);
  await Promise.all(
    missing.map(async (s) => {
      const computed = await receiptForRow("pump", {
        id: s.id,
        symbol: s.symbol,
        price: s.price,
        ts: s.ts,
        side: "long",
        outcome: s.outcome,
        source: s.source,
        createdAt: s.createdAt,
      }).catch(() => ({ err: 1 as const }));
      outcomes.set(s.id, "series" in computed ? computed : null);
    })
  );

  const rows = visible.map((s) => {
    const receipt = outcomes.get(s.id) ?? null;
    const ep = episodeBySignal.get(s.id);
    const nowPrice = bulk.get(s.symbol)?.price ?? receipt?.last ?? null;
    const status = ep?.state === "alive" || (!ep && now - s.ts < 24 * 3600) ? "TRACKING" : "CLOSED";
    return {
      id: s.id,
      symbol: s.symbol,
      source: s.source,
      ts: s.ts,
      alertPrice: s.price,
      startPrice: s.low24,
      high24AtAlert: s.high24,
      riseFromLowPct: s.risePct,
      priceNow: nowPrice,
      gainNowPct: nowPrice && s.price > 0 ? ((nowPrice - s.price) / s.price) * 100 : null,
      peakPct: receipt?.peakPct ?? null,
      peakPrice: receipt?.peak ?? null,
      peakTs: receipt?.peakTs ?? null,
      timeToPeakSec: receipt ? (receipt.peakAfterSec ?? Math.max(0, receipt.peakTs - receipt.ts)) : null,
      dipBeforePeakPct: dipFromReceipt(receipt),
      final24hPct: receipt?.finalDirPct ?? receipt?.pnlPct ?? null,
      outcomeStatus: receipt?.status ?? "pending",
      status,
      episodeState: ep?.state ?? null,
      fresh: s.ts > freshCut,
    };
  });

  const [activeNow, overdueAlive] = await Promise.all([
    db.pumpEpisode.count({
      where: { state: "alive", ...(source ? { source } : {}) },
    }).catch(() => rows.filter((r) => r.status === "TRACKING").length),
    db.pumpEpisode.count({
      where: {
        state: "alive",
        bornTs: { lte: now - 24 * 3600 },
        ...(source ? { source } : {}),
      },
    }).catch(() => 0),
  ]);

  return NextResponse.json({
    rows,
    meta: {
      days,
      source: source ?? "all",
      pro: isPro,
      lockedFreshCount,
      totalInWindow,
      activeNow,
      overdueAlive,
      updated: now,
      note: "Peak/dip in this log use the existing 24h receipt window. Open a signal detail for the longer path since the alert.",
    },
  });
}
