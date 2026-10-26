import { NextRequest, NextResponse } from "next/server";
import { getTicker } from "@/lib/market/binance";

export const dynamic = "force-dynamic";

/** Single-symbol ticker (used as live-price fallback when WS is blocked). */
export async function GET(req: NextRequest) {
  const rawSymbol = (req.nextUrl.searchParams.get("symbol") || "BTCUSDT").toUpperCase();
  const symbol = /^[A-Z0-9]{5,24}$/.test(rawSymbol) ? rawSymbol : "BTCUSDT";
  try {
    const t = await getTicker(symbol);
    return NextResponse.json(t);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "ticker failed" },
      { status: 502 }
    );
  }
}
