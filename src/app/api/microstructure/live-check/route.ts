import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const ALLOWED = new Set(["BTCUSDT", "ETHUSDT"]);

export async function GET(request: NextRequest) {
  const symbol = (request.nextUrl.searchParams.get("symbol") || "BTCUSDT").toUpperCase();
  if (!ALLOWED.has(symbol)) {
    return NextResponse.json({ ok: false, error: "Only BTCUSDT and ETHUSDT are enabled for the live research check." }, { status: 400 });
  }

  const startedAt = Date.now();
  try {
    const response = await fetch(
      `https://fapi.binance.com/fapi/v1/depth?symbol=${symbol}&limit=100`,
      { cache: "no-store", signal: AbortSignal.timeout(8000) }
    );
    if (!response.ok) {
      return NextResponse.json({ ok: false, symbol, source: "binance-usdm-depth", upstreamStatus: response.status }, { status: 502 });
    }

    const book = await response.json() as {
      lastUpdateId?: number;
      E?: number;
      T?: number;
      bids?: [string, string][];
      asks?: [string, string][];
    };
    const bids = (book.bids || []).map(([p, q]) => [Number(p), Number(q)] as const);
    const asks = (book.asks || []).map(([p, q]) => [Number(p), Number(q)] as const);
    const bestBid = bids[0]?.[0];
    const bestBidQty = bids[0]?.[1];
    const bestAsk = asks[0]?.[0];
    const bestAskQty = asks[0]?.[1];

    if (typeof bestBid !== "number" || typeof bestBidQty !== "number" ||
        typeof bestAsk !== "number" || typeof bestAskQty !== "number" ||
        ![bestBid, bestBidQty, bestAsk, bestAskQty].every(Number.isFinite) ||
        bestBid <= 0 || bestAsk <= bestBid || bestBidQty < 0 || bestAskQty < 0) {
      return NextResponse.json({ ok: false, symbol, error: "Invalid or crossed order book snapshot." }, { status: 502 });
    }

    const mid = (bestBid + bestAsk) / 2;
    const spread = bestAsk - bestBid;
    const spreadBps = (spread / mid) * 10000;
    const topImbalance = (bestBidQty - bestAskQty) / (bestBidQty + bestAskQty || 1e-12);
    const weightedMid = mid + (spread / 2) * topImbalance;
    const bidDepth5 = bids.slice(0, 5).reduce((sum, [, qty]) => sum + qty, 0);
    const askDepth5 = asks.slice(0, 5).reduce((sum, [, qty]) => sum + qty, 0);
    const depthImbalance5 = (bidDepth5 - askDepth5) / (bidDepth5 + askDepth5 || 1e-12);

    return NextResponse.json({
      ok: true,
      mode: "LIVE_REST_SNAPSHOT",
      symbol,
      source: "Binance USDⓈ-M Futures REST depth",
      observedAt: new Date().toISOString(),
      elapsedMs: Date.now() - startedAt,
      lastUpdateId: book.lastUpdateId ?? null,
      exchangeEventTime: book.E ?? null,
      transactionTime: book.T ?? null,
      levelsRequested: 100,
      levelsReceived: { bids: bids.length, asks: asks.length },
      quote: { bestBid, bestBidQty, bestAsk, bestAskQty, mid, spread, spreadBps },
      features: {
        topImbalance,
        weightedMid,
        weightedMidGapBps: ((weightedMid - mid) / mid) * 10000,
        depthImbalanceTop5: depthImbalance5
      },
      researchValidity: {
        snapshotValid: true,
        eventLevelOfi: null,
        fiveMinutePrediction: null,
        executableBacktest: null,
        note: "A REST snapshot validates live connectivity and snapshot features only. It cannot produce event-level OFI, a five-minute prediction, or a backtest."
      }
    }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch (error) {
    return NextResponse.json({
      ok: false,
      symbol,
      source: "Binance USDⓈ-M Futures REST depth",
      error: error instanceof Error ? error.message : "Unknown upstream error",
      elapsedMs: Date.now() - startedAt
    }, { status: 502 });
  }
}
