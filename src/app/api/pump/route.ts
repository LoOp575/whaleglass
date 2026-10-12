import { NextResponse } from "next/server";
import { kickScanner } from "@/lib/market/scanner";
import { store } from "@/lib/market/store";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Pump Catcher: tokens rising from their rolling 24h low (threshold 3%). */
export async function GET() {
  kickScanner();
  const st = store();
  const cut = Math.floor(Date.now() / 1000);
  const rows = st.pump
    .filter((p) => cut - p.ts < 48 * 3600)
    .map((p) => ({
      ...p,
      fresh: cut - p.ts < 24 * 3600, // fresh signals = the "PRO tease" tier
      ageMin: Math.floor((cut - p.ts) / 60),
      id: "", // diisi dari DB di bawah (untuk struk)
    }));

  // lampirkan id PumpSignal dari DB (hasil create saat sinyal lahir)
  // agar kartu bisa minta struk via /api/receipt?kind=pump&id=...
  try {
    const since = cut - 7 * 24 * 3600;
    const dbRows = await db.pumpSignal.findMany({
      where: { ts: { gte: since } },
      select: { id: true, symbol: true, ts: true },
    });
    const byKey = new Map(dbRows.map((r) => [`${r.symbol}:${r.ts}`, r.id]));
    for (const r of rows) r.id = byKey.get(`${r.symbol}:${r.ts}`) ?? "";
  } catch {
    /* DB down — struk jatuh ke mode params */
  }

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
