import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getDepth, getKlines, getOiHistLong, getTicker } from "@/lib/market/binance";
import { aggregateOrderBookBins, estimateLiquidationClusters } from "@/lib/market/tools";
import { tapeSnapshot } from "@/lib/market/wsfeed";
import { kickScanner } from "@/lib/market/scanner";
import { PRO_COOKIE, verifyProCookie } from "@/lib/market/pro";
import { normalizeBinanceSymbol } from "@/lib/market/symbol";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const RANGES = {
  "12h": { interval: "5m", limit: 144 },
  "24h": { interval: "5m", limit: 288 },
  "3d": { interval: "15m", limit: 288 },
  "7d": { interval: "1h", limit: 168 },
} as const;

function roundUsd(v: number) {
  return Math.round(v / 1000) * 1000;
}

export async function GET(req: NextRequest) {
  kickScanner();
  const sp = req.nextUrl.searchParams;
  const symbol = normalizeBinanceSymbol(sp.get("symbol"), "BTCUSDT") ?? "BTCUSDT";
  const rangeKey = (sp.get("range") || "24h") as keyof typeof RANGES;
  const range = RANGES[rangeKey] ?? RANGES["24h"];

  const [ticker, klinesRes, oiHist, depth] = await Promise.all([
    getTicker(symbol).catch(() => null),
    getKlines(symbol, range.interval, range.limit).catch(() => null),
    getOiHistLong(symbol, range.interval, range.limit).catch(() => []),
    getDepth(symbol, 500).catch(() => null),
  ]);
  const klines = klinesRes?.klines ?? [];
  const currentPrice = ticker?.price ?? klines[klines.length - 1]?.close ?? 0;
  const liquidationBins = estimateLiquidationClusters({
    klines,
    oiHist,
    currentPrice,
    binPct: 0.25,
    maxDistancePct: 15,
  }).map((b) => ({ ...b, usd: roundUsd(b.usd) }));

  const bestBid = depth?.bids[0]?.price ?? currentPrice;
  const bestAsk = depth?.asks[0]?.price ?? currentPrice;
  const midPrice = bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) / 2 : currentPrice;
  const orderBookBins = depth
    ? aggregateOrderBookBins({
        bids: depth.bids,
        asks: depth.asks,
        midPrice,
        binPct: 0.25,
        maxDistancePct: 5,
      }).map((b) => ({ ...b, usd: roundUsd(b.usd) }))
    : [];

  const below = liquidationBins.filter((b) => b.price < currentPrice);
  const above = liquidationBins.filter((b) => b.price >= currentPrice);
  const sum = (rows: typeof liquidationBins) => rows.reduce((a, b) => a + b.usd, 0);
  const topClusters = [...liquidationBins].sort((a, b) => b.usd - a.usd).slice(0, 8);
  const topWalls = [...orderBookBins].sort((a, b) => b.usd - a.usd).slice(0, 8);

  let isPro = false;
  try {
    const jar = await cookies();
    isPro = !!verifyProCookie(jar.get(PRO_COOKIE)?.value);
  } catch {
    isPro = false;
  }
  const recentLiquidations = tapeSnapshot().liqs
    .filter((l) => l.symbol === symbol)
    .slice(0, 12)
    .map((l) => isPro ? l : { ...l, usd: null, usdLocked: true });

  return NextResponse.json({
    symbol,
    range: rangeKey in RANGES ? rangeKey : "24h",
    interval: range.interval,
    price: currentPrice,
    ch24: ticker?.ch24 ?? null,
    klinesStale: klinesRes?.stale ?? true,
    liquidationBins,
    orderBookBins,
    summary: {
      belowUsd: sum(below),
      aboveUsd: sum(above),
      topClusters,
      topWalls,
      orderBookTime: depth?.time ?? null,
      orderBookLevels: depth ? depth.bids.length + depth.asks.length : 0,
    },
    recentLiquidations,
    whaleAverageEntry: {
      long: null,
      short: null,
      available: false,
      reason: "Binance public ratio endpoints do not publish cohort average entries.",
    },
    methodology: {
      liquidationModel:
        "Estimate only: OI-base increases are split across 5x/10x/20x/50x leverage buckets on the taker-aggressor side; OI decreases shrink cohorts proportionally; bins are 0.25% within ±15%.",
      orderBook: "Current REST depth snapshot aggregated into 0.25% bins within ±5%; historical order-book bands require a persistent depth collector.",
      updated: Math.floor(Date.now() / 1000),
    },
  });
}
