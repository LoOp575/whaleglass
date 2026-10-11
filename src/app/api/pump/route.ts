import { NextResponse } from "next/server";
import { ensureScanner } from "@/lib/market/scanner";
import { store } from "@/lib/market/store";

export const dynamic = "force-dynamic";

/** Pump Catcher: tokens rising from their rolling 24h low (threshold 3%). */
export async function GET() {
  ensureScanner();
  const st = store();
  const cut = Math.floor(Date.now() / 1000);
  const rows = st.pump
    .filter((p) => cut - p.ts < 48 * 3600)
    .map((p) => ({
      ...p,
      fresh: cut - p.ts < 24 * 3600, // fresh signals = the "PRO tease" tier
      ageMin: Math.floor((cut - p.ts) / 60),
    }));
  const scanned = st.snaps.size;
  return NextResponse.json({
    rows,
    meta: {
      threshold: 3,
      scanned,
      watchlist: st.symbols.length,
      updated: cut,
    },
  });
}
