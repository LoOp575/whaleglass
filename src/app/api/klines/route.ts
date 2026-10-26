import { NextRequest, NextResponse } from "next/server";
import { getKlines } from "@/lib/market/binance";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const rawSymbol = (sp.get("symbol") || "BTCUSDT").toUpperCase();
  const symbol = /^[A-Z0-9]{5,24}$/.test(rawSymbol) ? rawSymbol : "BTCUSDT";
  const allowedIntervals = new Set(["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d"]);
  const rawInterval = sp.get("interval") || "15m";
  const interval = allowedIntervals.has(rawInterval) ? rawInterval : "15m";
  const parsedLimit = parseInt(sp.get("limit") || "96", 10) || 96;
  const limit = Math.max(1, Math.min(parsedLimit, 500));
  try {
    const klines = await getKlines(symbol, interval, limit);
    return NextResponse.json({ symbol, interval, klines });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "klines failed" },
      { status: 502 }
    );
  }
}
