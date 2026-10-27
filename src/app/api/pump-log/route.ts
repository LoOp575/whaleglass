import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { getTickersBulk } from "@/lib/market/binance";
import { receiptForRow, type ReceiptData } from "@/lib/market/receipt";
import { PRO_COOKIE, verifyProCookie } from "@/lib/market/pro";
import { kickScanner } from "@/lib/market/scanner";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function parseOutcome(raw: string): ReceiptData | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as ReceiptData & { err?: number };
    return !value.err && Array.isArray(value.series) ? value : null;
  } catch {
    return null;
  }
}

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
  const source = ["catcher", "gate", "rate", "rate2"].includes(sourceRaw) ? sourceRaw : null;
  const now = Math.floor(Date.now() / 1000);
  const since = now - days * 24 * 3600;

  let isPro = false;
  try {
    const jar = await cookies();
    isPro = !!verifyProCookie(jar.get(PRO_COOKIE)?.value);
  } catch {
    isPro = false;
  }

  const signals = await db.pumpSignal.findMany({
    where: { ts: { gte: since }, ...(source ? { source } : {}) },
    orderBy: { ts: "desc" },
    take: 500,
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
    },
  }).catch(() => []);
  const ids = signals.map((s) => s.id);
  const episodes = ids.length
    ? await db.pumpEpisode.findMany({
        where: { signalId: { in: ids } },
        select: { signalId: true, state: true, endTs: true },
      }).catch(() => [])
    : [];
  const episodeBySignal = new Map(episodes.map((e) => [e.signalId, e]));
  const bulk = await getTickersBulk().catch(() => new Map());

  const freshCut = now - 24 * 3600;
  const lockedCount = isPro ? 0 : signals.filter((s) => s.ts > freshCut).length;
  const visible = (isPro ? signals : signals.filter((s) => s.ts <= freshCut)).slice(0, limit);

  const outcomes = new Map<string, ReceiptData | null>();
  for (const s of visible) outcomes.set(s.id, parseOutcome(s.outcome));
  // Fill a small number of missing receipts per request; the cron backfill
  // remains responsible for the long tail and avoids a Binance request storm.
  let fills = 0;
  for (const s of visible) {
    if (outcomes.get(s.id) || fills >= 6) continue;
    fills += 1;
    const computed = await receiptForRow("pump", {
      id: s.id,
      symbol: s.symbol,
      price: s.price,
      ts: s.ts,
      side: "long",
      outcome: s.outcome,
      source: s.source,
    }).catch(() => ({ err: 1 as const }));
    outcomes.set(s.id, "series" in computed ? computed : null);
  }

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

  const activeNow = await db.pumpEpisode.count({
    where: { state: "alive", ...(source ? { source } : {}) },
  }).catch(() => rows.filter((r) => r.status === "TRACKING").length);

  return NextResponse.json({
    rows,
    meta: {
      days,
      source: source ?? "all",
      pro: isPro,
      lockedFreshCount: lockedCount,
      totalInWindow: signals.length,
      activeNow,
      updated: now,
      note: "Peak/dip in this log use the existing 24h receipt window. Open a signal detail for the longer path since the alert.",
    },
  });
}
