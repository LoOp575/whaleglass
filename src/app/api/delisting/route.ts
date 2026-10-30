import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getExchangeMeta, getTickersBulk } from "@/lib/market/binance";
import { getBinanceAnnouncements } from "@/lib/market/announcements";
import { getLatestSnapshots } from "@/lib/market/snapshots";

export const dynamic = "force-dynamic";

export async function GET() {
  const nowMs = Date.now();
  const now = Math.floor(nowMs / 1000);
  const [meta, bulk, notices, snapshots] = await Promise.all([
    getExchangeMeta().catch(() => null),
    getTickersBulk().catch(() => new Map()),
    getBinanceAnnouncements(161, 30),
    getLatestSnapshots(now).catch(() => ({ bySymbol: new Map(), dbOk: false })),
  ]);

  const details = meta ? [...meta.details.values()] : [];
  const twoYearsMs = 2 * 365 * 24 * 3600 * 1000;
  const delistingStatuses = new Set(["SETTLING", "PRE_DELIVERING", "DELIVERING"]);
  const excludedHistoricalCount = details.filter(
    (d) => delistingStatuses.has(d.status) && (d.deliveryDate === null || d.deliveryDate <= nowMs)
  ).length;
  const upcoming = details
    .filter((d) => {
      // "Akan delist" wajib punya tanggal masa depan yang masuk akal. Status
      // SETTLING saja tidak cukup: exchangeInfo menyimpan banyak kontrak
      // historis yang deliveryDate-nya sudah lewat bertahun-tahun. Tanggal
      // 2100 pada perpetual aktif adalah sentinel Binance, bukan jadwal.
      if (
        d.deliveryDate === null ||
        d.deliveryDate <= nowMs ||
        d.deliveryDate >= nowMs + twoYearsMs
      ) return false;
      return (
        delistingStatuses.has(d.status) ||
        d.contractType === "PERPETUAL" ||
        d.contractType === "PERPETUAL_DELIVERING"
      );
    })
    .sort((a, b) => (a.deliveryDate ?? Infinity) - (b.deliveryDate ?? Infinity))
    .map((d) => {
      const ticker = bulk.get(d.symbol);
      const snap = snapshots.bySymbol.get(d.symbol);
      return {
        symbol: d.symbol,
        baseAsset: d.baseAsset,
        status: d.status,
        contractType: d.contractType,
        delistTime: d.deliveryDate ? Math.floor(d.deliveryDate / 1000) : null,
        secondsUntil: d.deliveryDate ? Math.max(0, Math.floor(d.deliveryDate / 1000) - now) : null,
        price: ticker?.price ?? snap?.price ?? null,
        ch24: ticker?.ch24 ?? snap?.ch24 ?? null,
        whaleLong: snap?.wl ?? null,
        crowdLong: snap?.cr ?? null,
      };
    });

  const active = new Set(meta?.symbols ?? []);
  let past: { symbol: string; lastSeenTs: number; lastPrice: number | null; lastCh24: number | null }[] = [];
  try {
    const grouped = await db.snapshot.groupBy({
      by: ["symbol"],
      where: { ts: { gte: now - 90 * 24 * 3600 } },
      _max: { ts: true },
    });
    const removed = grouped
      .filter((g) => g._max.ts !== null && !active.has(g.symbol))
      .sort((a, b) => (b._max.ts ?? 0) - (a._max.ts ?? 0))
      .slice(0, 50);
    const lastRows = removed.length
      ? await db.snapshot.findMany({
          where: { symbol: { in: removed.map((r) => r.symbol) } },
          orderBy: { ts: "desc" },
          select: { symbol: true, ts: true, price: true, ch24: true },
          take: 1000,
        })
      : [];
    const seen = new Set<string>();
    for (const row of lastRows) {
      if (seen.has(row.symbol)) continue;
      seen.add(row.symbol);
      past.push({ symbol: row.symbol, lastSeenTs: row.ts, lastPrice: row.price, lastCh24: row.ch24 });
    }
    past.sort((a, b) => b.lastSeenTs - a.lastSeenTs);
  } catch {
    past = [];
  }

  const monitoringNotices = notices.filter((n) => /monitoring tag|seed tag/i.test(n.title));
  return NextResponse.json({
    upcoming,
    past,
    notices,
    monitoringNotices,
    meta: {
      updated: now,
      upcomingCount: upcoming.length,
      excludedHistoricalCount,
      next: upcoming[0] ?? null,
      source:
        "Upcoming USD-M futures rows use Binance exchangeInfo deliveryDate, which Binance updates to the delisting time after announcement. Notices are best-effort from Binance's public announcement CMS (catalog 161). Past rows are symbols seen by the WhaleGlass scanner in the last 90 days but no longer active in exchangeInfo.",
    },
  });
}
