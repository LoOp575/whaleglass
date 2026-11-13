import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { isErr, parseOutcome } from "@/lib/market/receipt";
import { buildAudit, type AuditRow } from "@/lib/market/audit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET /api/audit?days=7 — audit akurasi lintasan pump.
 *
 * Murni membaca cache struk 24 jam di DB: nol request Binance, nol tulisan.
 * Hanya mengeluarkan AGREGAT (tanpa simbol/harga/id) sehingga tidak bisa
 * dipakai membongkar sinyal fresh yang masih terkunci PRO.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const daysRaw = parseInt(sp.get("days") || "7", 10) || 7;
  const days = [1, 3, 7, 14, 30, 90].includes(daysRaw) ? daysRaw : 7;
  const now = Math.floor(Date.now() / 1000);
  const from = now - days * 24 * 3600;
  // Hanya sinyal yang window 24 jamnya sudah tutup yang dihitung.
  const cut = Math.min(from, now - 24 * 3600 - 1800);

  let rows: AuditRow[] = [];
  try {
    rows = (await (db.pumpSignal as any).findMany({
      where: { ts: { gte: cut } },
      select: { source: true, ts: true, price: true, risePct: true, outcome: true },
    })) as AuditRow[];
  } catch {
    rows = [];
  }

  const { lanes, duelWindow } = buildAudit(rows, parseOutcome, { now });

  return NextResponse.json({
    ok: true,
    windowDays: days,
    generatedAt: now,
    sample: {
      signalsInWindow: rows.length,
      note: "Peak/MAE memakai high/low candle 5m (wick) = angka yang tampil di UI; versi Close = harga yang realistis direalisasikan.",
    },
    lanes,
    duelWindow,
    caveats: [
      "Touch ambang = candle menyentuh level, bukan jaminan fill di harga alert.",
      "Window tetap 24 jam sejak alert; angka 1/2/3 jam tidak dipisah.",
      "Sampel satu rezim pasar — bukan bukti lintas regime.",
      "Catcher dan gate jalan di watchlist sama, ambang beda (3% tanpa gate vs 2% + gate kualitas).",
    ],
  });
}
