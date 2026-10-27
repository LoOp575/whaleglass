import { NextResponse } from "next/server";
import { getExchangeMeta, getFundingSnapshots, getTickersBulk } from "@/lib/market/binance";
import { getLatestSnapshots } from "@/lib/market/snapshots";
import { kickScanner } from "@/lib/market/scanner";

export const dynamic = "force-dynamic";

function median(values: number[]): number | null {
  const clean = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!clean.length) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
}

export async function GET() {
  kickScanner();
  const now = Math.floor(Date.now() / 1000);
  const [funding, bulk, meta, snapshots] = await Promise.all([
    getFundingSnapshots().catch(() => []),
    getTickersBulk().catch(() => new Map()),
    getExchangeMeta().catch(() => null),
    getLatestSnapshots(now).catch(() => ({ bySymbol: new Map(), dbOk: false })),
  ]);
  const active = meta ? new Set(meta.symbols) : null;
  const rows = funding
    .filter((f) => !active || active.has(f.symbol))
    .map((f) => {
      const ticker = bulk.get(f.symbol);
      const snap = snapshots.bySymbol.get(f.symbol);
      return {
        symbol: f.symbol,
        price: ticker?.price ?? f.markPrice,
        markPrice: f.markPrice,
        indexPrice: f.indexPrice,
        ch24: ticker?.ch24 ?? snap?.ch24 ?? null,
        quoteVol: ticker?.quoteVol ?? null,
        rate: f.lastFundingRate,
        ratePct: f.lastFundingRate * 100,
        aprPct: f.aprPct,
        intervalHours: f.intervalHours,
        nextFundingTime: f.nextFundingTime,
        crowdLong: snap?.cr ?? null,
        whaleLong: snap?.wl ?? null,
        gap: snap ? snap.wl - snap.cr : null,
        // Binance history is per-symbol; all-market 24h/7d aggregates require
        // a persisted funding collector. Token/chart endpoints fetch history
        // for the selected symbol instead of inventing all-market values.
        rateDelta24Pct: null as number | null,
        avg7dPct: null as number | null,
      };
    });

  const nextByInterval: Record<string, number | null> = {};
  for (const hours of [1, 4, 8]) {
    const candidates = rows
      .filter((r) => r.intervalHours === hours && r.nextFundingTime > now)
      .map((r) => r.nextFundingTime)
      .sort((a, b) => a - b);
    nextByInterval[String(hours)] = candidates[0] ?? null;
  }
  const mostNegative = [...rows].sort((a, b) => a.ratePct - b.ratePct)[0] ?? null;
  const mostPositive = [...rows].sort((a, b) => b.ratePct - a.ratePct)[0] ?? null;

  return NextResponse.json({
    rows,
    meta: {
      updated: now,
      pairs: rows.length,
      medianRatePct: median(rows.map((r) => r.ratePct)),
      negativeCount: rows.filter((r) => r.ratePct < 0).length,
      above005Count: rows.filter((r) => r.ratePct > 0.05).length,
      mostNegative: mostNegative ? { symbol: mostNegative.symbol, ratePct: mostNegative.ratePct, intervalHours: mostNegative.intervalHours } : null,
      mostPositive: mostPositive ? { symbol: mostPositive.symbol, ratePct: mostPositive.ratePct, intervalHours: mostPositive.intervalHours } : null,
      nextByInterval,
      source: "Binance premiumIndex + fundingInfo",
      historyMode: "selected-symbol-only",
    },
  });
}
