import { NextResponse } from "next/server";
import { after } from "next/server";
import { cookies } from "next/headers";
import { kickScanner } from "@/lib/market/scanner";
import { tapeRestStep, tapeSnapshot } from "@/lib/market/wsfeed";
import { PRO_COOKIE, verifyProCookie } from "@/lib/market/pro";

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
  const snap = tapeSnapshot();
  // Konsisten dengan /api/alerts: nominal presisi per cetakan/likuidasi
  // adalah data Pro. Tamu tetap menerima agregat flow30 (dipakai Board),
  // tetapi nominal per item ditahan di server.
  let isPro = false;
  try {
    const jar = await cookies();
    isPro = !!verifyProCookie(jar.get(PRO_COOKIE)?.value);
  } catch {
    isPro = false;
  }
  if (isPro) return NextResponse.json(snap);
  return NextResponse.json({
    ...snap,
    prints: snap.prints.map((p) => ({ ...p, usd: null, usdLocked: true })),
    liqs: snap.liqs.map((l) => ({ ...l, usd: null, usdLocked: true })),
  });
}
