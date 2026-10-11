import { NextRequest, NextResponse } from "next/server";
import { getKlines } from "@/lib/market/binance";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const symbol = (sp.get("symbol") || "BTCUSDT").toUpperCase();
  const interval = sp.get("interval") || "15m";
  const limit = Math.min(parseInt(sp.get("limit") || "96", 10) || 96, 500);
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
