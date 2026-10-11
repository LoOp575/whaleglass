import { NextRequest, NextResponse } from "next/server";
import { ensureScanner } from "@/lib/market/scanner";
import { pushAlert, store, type AlertItem } from "@/lib/market/store";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Alert feed (app-wide "timeline"): whale flips, sharp position moves,
 * whale entries with USD size. Memory first, DB fallback after restarts.
 */
export async function GET() {
  ensureScanner();
  let rows: AlertItem[] = store().alerts;
  if (!rows.length) {
    try {
      const dbRows = await db.alert.findMany({ orderBy: { ts: "desc" }, take: 100 });
      rows = dbRows.map((r) => ({
        id: r.id,
        symbol: r.symbol,
        type: r.type as AlertItem["type"],
        text: r.text,
        side: r.side as AlertItem["side"],
        usd: r.usd ?? null,
        price: r.price,
        ts: r.ts,
      }));
    } catch {
      rows = [];
    }
  }
  return NextResponse.json({ rows: rows.slice(0, 100), ts: Math.floor(Date.now() / 1000) });
}

/**
 * Insert clearly-labeled demo alerts so the feed can be tested before the
 * scanner accumulates real signals (e.g. while Binance rate-limit cooldown).
 * Demo items live in memory only — they never touch the database.
 */
export async function POST(req: NextRequest) {
  ensureScanner();
  let body: { demo?: boolean } = {};
  try {
    body = (await req.json()) as { demo?: boolean };
  } catch {
    /* empty body ok */
  }
  if (!body.demo) {
    return NextResponse.json({ error: "only demo inserts allowed" }, { status: 400 });
  }
  const now = Math.floor(Date.now() / 1000);
  const demos: Omit<AlertItem, "id">[] = [
    {
      symbol: "BTCUSDT",
      type: "whale_flip_long",
      side: "long",
      usd: null,
      price: 82977.7,
      ts: now - 40,
      text: "DEMO · Whale berbalik LONG — 63.4% posisi long (sebelumnya 46.2%)",
    },
    {
      symbol: "SOLUSDT",
      type: "whale_entry",
      side: "long",
      usd: 12_400_000,
      price: 109.97,
      ts: now - 300,
      text: "DEMO · Whale entry LONG terdeteksi (delta taker 15 menit)",
    },
    {
      symbol: "ETHUSDT",
      type: "whale_add",
      side: "long",
      usd: null,
      price: 2508.5,
      ts: now - 900,
      text: "DEMO · Whale tambah long tajam +9.6 poin → 71.3% long · OI ikut naik",
    },
    {
      symbol: "SOLUSDT",
      type: "whale_print",
      side: "long",
      usd: 1_420_000,
      price: 109.97,
      ts: now - 60,
      text: "DEMO · Cetakan whale BELI $1.42M sekali eksekusi @ 109.97",
    },
    {
      symbol: "BTCUSDT",
      type: "whale_liq",
      side: "long",
      usd: 850_000,
      price: 82977.7,
      ts: now - 150,
      text: "DEMO · Likuidasi LONG $850K @ 82,977.7",
    },
  ];
  for (const d of demos) {
    pushAlert({ ...d, id: `demo-${d.symbol}-${d.ts}` });
  }
  return NextResponse.json({ ok: true, rows: store().alerts.slice(0, 20) });
}
