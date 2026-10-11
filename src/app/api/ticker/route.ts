import { NextRequest, NextResponse } from "next/server";
import { getTicker } from "@/lib/market/binance";

export const dynamic = "force-dynamic";

/** Single-symbol ticker (used as live-price fallback when WS is blocked). */
export async function GET(req: NextRequest) {
  const symbol = (req.nextUrl.searchParams.get("symbol") || "BTCUSDT").toUpperCase();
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
