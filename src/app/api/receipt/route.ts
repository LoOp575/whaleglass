import { NextRequest, NextResponse } from "next/server";
import { kickScanner } from "@/lib/market/scanner";
import { computeReceipt, receiptForRow, type ReceiptData, type ReceiptKind } from "@/lib/market/receipt";
import { db } from "@/lib/db";
import { isValidBinanceSymbol, normalizeBinanceSymbol } from "@/lib/market/symbol";

export const dynamic = "force-dynamic";

/**
 * GET /api/receipt — "struk" satu alert/pump: rekonstruksi harga sejak
 * momen alert (kline 5m, window 24 jam) → peak/trough/win/pnl.
 *
 * Dua cara panggil:
 *  1. ?kind=pump|whale&id=<cuid>          (baris DB — pakai cache outcome)
 *  2. ?kind=...&symbol=&price=&ts=&side=  (fallback utk demo alert memori)
 *
 * Publik (tanpa paywall): struk = alat bukti/marketing, bukan produk premium.
 */
export async function GET(req: NextRequest) {
  kickScanner();
  const sp = req.nextUrl.searchParams;
  const kind = (sp.get("kind") === "pump" ? "pump" : "whale") as ReceiptKind;
  const id = sp.get("id") || "";

  try {
    if (id && !id.startsWith("demo")) {
      if (kind === "pump") {
        const row = await db.pumpSignal.findUnique({ where: { id } });
        if (row) {
          const r = await receiptForRow("pump", row);
          return NextResponse.json({ ok: true, receipt: r });
        }
      } else {
        const row = await db.alert.findUnique({ where: { id } });
        if (row?.type === "whale_liq") {
          return NextResponse.json(
            { ok: false, reason: "non_directional_liquidation" },
            { status: 422 }
          );
        }
        if (row && row.price > 0) {
          const r = await receiptForRow("whale", row);
          return NextResponse.json({ ok: true, receipt: r });
        }
      }
      // id tidak ketemu → jatuh ke params bila lengkap
    }

    const symbol = normalizeBinanceSymbol(sp.get("symbol")) ?? "";
    const price = parseFloat(sp.get("price") || "0");
    const ts = parseInt(sp.get("ts") || "0", 10);
    const side = sp.get("side") || "long";
    const now = Math.floor(Date.now() / 1000);
    if (
      /^[A-Z0-9]{5,24}$/.test(symbol) &&
      Number.isFinite(price) &&
      price > 0 &&
      ts >= now - 90 * 24 * 3600 &&
      ts <= now + 300
    ) {
      const r: ReceiptData = await computeReceipt({ kind, symbol, side, refPrice: price, ts });
      return NextResponse.json({ ok: true, receipt: r });
    }
    return NextResponse.json({ ok: false, reason: "params_kurang" }, { status: 400 });
  } catch (e) {
    const reason = e instanceof Error && e.message === "klines_unavailable" ? "klines_unavailable" : "error";
    return NextResponse.json({ ok: false, reason }, { status: 502 });
  }
}
