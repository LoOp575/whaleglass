import { NextResponse } from "next/server";
import { ensureScanner } from "@/lib/market/scanner";
import { boardRows, snap24hAgo, store } from "@/lib/market/store";
import { bannedUntil, isBanned } from "@/lib/market/binance";

export const dynamic = "force-dynamic";

/**
 * Whale-vs-crowd board (mirror of PumpGlass /smart-money/api/board).
 * wl  = top-trader position long % ("whale" proxy)
 * cr  = global account long % ("crowd")
 * gap = |wl - cr|
 */
export async function GET() {
  ensureScanner();
  const st = store();
  const rows = boardRows().map((r) => {
    const ago = snap24hAgo(r.symbol);
    return {
      s: r.symbol,
      p: r.price,
      ch: r.ch24,
      wl: r.wl,
      cr: r.cr,
      gap: r.gap,
      oi: r.oi,
      oiChg: r.oiChg,
      wl24: ago ? ago.wl : null,
      ts: r.ts,
    };
  });
  const whaleLong = rows.reduce((a, r) => a + (r.wl > 50 ? 1 : 0), 0);
  return NextResponse.json({
    rows,
    meta: {
      updated: Math.floor(Date.now() / 1000),
      symbols: st.symbols.length,
      scanned: rows.length,
      scans: st.scans,
      startedAt: Math.floor(st.startedAt / 1000),
      errs: st.errs,
      whaleMajorityLong: whaleLong,
      pumpThreshold: 3,
      cooldownUntil: isBanned() ? bannedUntil() : null,
    },
  });
}
