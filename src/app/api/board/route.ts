import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { kickScanner, scannerWatchlistSize } from "@/lib/market/scanner";
import { boardRows, snap24hAgo, store, type Snap } from "@/lib/market/store";
import { bannedUntil, isBanned } from "@/lib/market/binance";

export const dynamic = "force-dynamic";

function toSnap(row: {
  symbol: string;
  price: number;
  ch24: number;
  wl: number;
  cr: number;
  gap: number;
  oi: number;
  oiChg: number;
  ts: number;
}): Snap {
  return {
    symbol: row.symbol,
    price: row.price,
    ch24: row.ch24,
    wl: row.wl,
    cr: row.cr,
    gap: row.gap,
    oi: row.oi,
    oiChg: row.oiChg,
    ts: row.ts,
  };
}

/**
 * Whale-vs-crowd board.
 *
 * Sumber utama sekarang snapshot persisten di DB, digabung dengan memory
 * instance yang menjawab bila lebih baru. Board karena itu tidak lagi
 * menyusut menjadi hanya simbol yang sempat discan satu function Vercel.
 * wl  = top-trader position long %
 * cr  = global account long %
 * gap = |wl - cr|
 */
export async function GET() {
  kickScanner();
  const st = store();
  const now = Math.floor(Date.now() / 1000);
  const bySymbol = new Map<string, Snap>();
  const agoBySymbol = new Map<string, Snap>();
  let dbOk = false;

  try {
    const targetAgo = now - 24 * 3600;
    const [currentRows, agoRows] = await Promise.all([
      db.snapshot.findMany({
        where: { ts: { gte: now - 12 * 3600 } },
        orderBy: { ts: "desc" },
        take: 20_000,
        select: {
          symbol: true,
          price: true,
          ch24: true,
          wl: true,
          cr: true,
          gap: true,
          oi: true,
          oiChg: true,
          ts: true,
        },
      }),
      db.snapshot.findMany({
        where: { ts: { gte: targetAgo - 3 * 3600, lte: targetAgo + 3 * 3600 } },
        orderBy: { ts: "asc" },
        take: 20_000,
        select: {
          symbol: true,
          price: true,
          ch24: true,
          wl: true,
          cr: true,
          gap: true,
          oi: true,
          oiChg: true,
          ts: true,
        },
      }),
    ]);
    dbOk = true;

    for (const row of currentRows) {
      if (!bySymbol.has(row.symbol)) bySymbol.set(row.symbol, toSnap(row));
    }

    const bestDiff = new Map<string, number>();
    for (const row of agoRows) {
      const diff = Math.abs(row.ts - targetAgo);
      if (diff < (bestDiff.get(row.symbol) ?? Infinity)) {
        bestDiff.set(row.symbol, diff);
        agoBySymbol.set(row.symbol, toSnap(row));
      }
    }
  } catch {
    /* fallback memory di bawah */
  }

  for (const row of boardRows()) {
    const current = bySymbol.get(row.symbol);
    if (!current || row.ts >= current.ts) bySymbol.set(row.symbol, row);
    if (!agoBySymbol.has(row.symbol)) {
      const ago = snap24hAgo(row.symbol);
      if (ago) agoBySymbol.set(row.symbol, ago);
    }
  }

  const snaps = [...bySymbol.values()].sort((a, b) => a.symbol.localeCompare(b.symbol));
  const rows = snaps.map((r) => ({
    s: r.symbol,
    p: r.price,
    ch: r.ch24,
    wl: r.wl,
    cr: r.cr,
    gap: r.gap,
    oi: r.oi,
    oiChg: r.oiChg,
    wl24: agoBySymbol.get(r.symbol)?.wl ?? null,
    ts: r.ts,
  }));

  const whaleLong = rows.reduce((a, r) => a + (r.wl > 50 ? 1 : 0), 0);
  const newestTs = rows.reduce((max, r) => Math.max(max, r.ts), 0);
  const oldestTs = rows.reduce((min, r) => (min === 0 ? r.ts : Math.min(min, r.ts)), 0);
  const sortedTs = rows.map((r) => r.ts).sort((a, b) => a - b);
  const medianTs = sortedTs.length
    ? sortedTs[Math.floor((sortedTs.length - 1) / 2)]
    : null;
  const fresh15 = rows.filter((r) => r.ts >= now - 15 * 60).length;
  const fresh60 = rows.filter((r) => r.ts >= now - 60 * 60).length;
  const watchlist = await scannerWatchlistSize().catch(() => st.symbols.length);

  return NextResponse.json({
    rows,
    meta: {
      updated: newestTs || null,
      symbols: Math.max(watchlist, rows.length),
      scanned: fresh60,
      scannedWindowSec: 3600,
      rowsWindowSec: 12 * 3600,
      scans: st.scans,
      startedAt: Math.floor(st.startedAt / 1000),
      errs: st.errs,
      whaleMajorityLong: whaleLong,
      pumpThreshold: 3,
      cooldownUntil: isBanned() ? bannedUntil() : null,
      source: dbOk ? "db+memory" : "memory",
      newestTs: newestTs || null,
      medianTs,
      oldestTs: oldestTs || null,
      fresh15,
      fresh60,
      wl24Covered: rows.filter((r) => r.wl24 !== null).length,
    },
  });
}
