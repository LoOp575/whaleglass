import { NextResponse } from "next/server";
import { after } from "next/server";
import { kickScanner } from "@/lib/market/scanner";
import { tapeRestStep, tapeSnapshot } from "@/lib/market/wsfeed";

export const dynamic = "force-dynamic";

/**
 * Whale tape real-time (WebSocket Binance): cetakan besar per koin watchlist,
 * likuidasi terbaru, dan flow beli/jual 30 menit. Tidak terpengaruh rate-limit REST.
 * Di Vercel: WS di-skip default (hemat cost) — data tetap mengalir via REST
 * round-robin yang digerakkan request (after).
 */
export async function GET() {
  kickScanner();
  try {
    after(() => tapeRestStep().catch(() => {}));
  } catch {
    /* di luar request scope — abaikan */
  }
  return NextResponse.json(tapeSnapshot());
}
