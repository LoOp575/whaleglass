import { NextResponse } from "next/server";
import { kickScanner } from "@/lib/market/scanner";
import { store } from "@/lib/market/store";
import { getTickersBulk } from "@/lib/market/binance";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Pump Catcher: tokens rising from their rolling 24h low (threshold 3%). */
export async function GET() {
  kickScanner();
  const st = store();
  const cut = Math.floor(Date.now() / 1000);
  // harga live semua simbol (1 bulk request, cache ±20 dtk) — untuk kolom "sejak alert"
  const bulk = await getTickersBulk();
  const rows = st.pump
    .filter((p) => cut - p.ts < 48 * 3600)
    .map((p) => {
      const t = bulk.get(p.symbol);
      const sincePct =
        t && p.price > 0 ? Math.round(((t.price - p.price) / p.price) * 10000) / 100 : null;
      return {
        ...p,
        fresh: cut - p.ts < 24 * 3600, // fresh signals = the "PRO tease" tier
        ageMin: Math.floor((cut - p.ts) / 60),
        id: "", // diisi dari DB di bawah (untuk struk)
        sincePct, // % harga live vs harga saat alert (null = tidak tersedia)
      };
    });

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
