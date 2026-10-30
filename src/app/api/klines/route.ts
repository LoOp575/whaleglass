import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getKlines } from "@/lib/market/binance";
import { PRO_COOKIE, verifyProCookie } from "@/lib/market/pro";
import { normalizeBinanceSymbol } from "@/lib/market/symbol";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const symbol = normalizeBinanceSymbol(sp.get("symbol"), "BTCUSDT") ?? "BTCUSDT";
  const allowedIntervals = new Set(["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d"]);
  const rawInterval = sp.get("interval") || "15m";
  const interval = allowedIntervals.has(rawInterval) ? rawInterval : "15m";
  const parsedLimit = parseInt(sp.get("limit") || "96", 10) || 96;
  const limit = Math.max(1, Math.min(parsedLimit, 500));
  try {
    const klines = await getKlines(symbol, interval, limit);
    // Konsisten dengan /api/token: takerBuyBase (bahan baku net taker flow
    // khusus Pro) di-nol-kan untuk tamu.
    let isPro = false;
    try {
      const jar = await cookies();
      isPro = !!verifyProCookie(jar.get(PRO_COOKIE)?.value);
    } catch {
      isPro = false;
    }
    return NextResponse.json({
      symbol,
      interval,
      klines: isPro ? klines : { ...klines, klines: klines.klines.map((k) => ({ ...k, takerBuyBase: 0 })) },
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "klines failed" },
      { status: 502 }
    );
  }
}
