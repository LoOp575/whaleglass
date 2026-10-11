import { NextResponse } from "next/server";
import { ensureScanner } from "@/lib/market/scanner";
import { tapeSnapshot } from "@/lib/market/wsfeed";

export const dynamic = "force-dynamic";

/**
 * Whale tape real-time (WebSocket Binance): cetakan besar per koin watchlist,
 * likuidasi terbaru, dan flow beli/jual 30 menit. Tidak terpengaruh rate-limit REST.
 */
export async function GET() {
  ensureScanner();
  return NextResponse.json(tapeSnapshot());
}
