import { NextRequest, NextResponse } from "next/server";
import { getTicker } from "@/lib/market/binance";
import { normalizeBinanceSymbol } from "@/lib/market/symbol";

export const dynamic = "force-dynamic";

/** Single-symbol ticker (used as live-price fallback when WS is blocked). */
export async function GET(req: NextRequest) {
  const symbol = normalizeBinanceSymbol(req.nextUrl.searchParams.get("symbol"), "BTCUSDT") ?? "BTCUSDT";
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
