import { NextResponse } from "next/server";
import { kickScanner, scannerWatchlistSize } from "@/lib/market/scanner";
import { store } from "@/lib/market/store";
import { bannedUntil, getFundingSnapshots, isBanned, type FundingSnapshot } from "@/lib/market/binance";
import { getBoardSnapshots } from "@/lib/market/snapshots";
import { ratioFromLongPct } from "@/lib/market/tools";

export const dynamic = "force-dynamic";

function round(value: number | null | undefined, digits = 4): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

async function fundingWithTimeout(ms = 3500): Promise<FundingSnapshot[]> {
  const request = getFundingSnapshots().catch(() => [] as FundingSnapshot[]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<FundingSnapshot[]>((resolve) => {
    timer = setTimeout(() => resolve([]), ms);
  });
  try {
    return await Promise.race([request, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function median(values: number[]): number | null {
  const clean = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!clean.length) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
}

/**
 * Whale-vs-crowd board.
 *
 * Sumber utama snapshot persisten DB + memory instance yang lebih baru.
 * wl  = top-trader position long %
 * cr  = global account long %
 * gap = |wl - cr|
 * Field 24j/ratio/funding ditambahkan untuk Board v2 dan halaman Long/Short.
 */
export async function GET() {
  kickScanner();
  const st = store();
  const now = Math.floor(Date.now() / 1000);
  const [{ current, ago24, dbOk }, fundingRows] = await Promise.all([
    getBoardSnapshots(now),
    fundingWithTimeout(),
  ]);
  const fundingBySymbol = new Map(fundingRows.map((f) => [f.symbol, f]));

  const snaps = [...current.values()].sort((a, b) => a.symbol.localeCompare(b.symbol));
  const rows = snaps.map((r) => {
    const ago = ago24.get(r.symbol);
    const funding = fundingBySymbol.get(r.symbol);
    const crowdRatio = ratioFromLongPct(r.cr);
    const crowdRatio24 = ago ? ratioFromLongPct(ago.cr) : null;
    return {
      s: r.symbol,
      p: r.price,
      ch: r.ch24,
      wl: r.wl,
      cr: r.cr,
      gap: r.gap,
      oi: r.oi,
      oiUsd: r.oi * r.price,
      oiChg: r.oiChg,
      wl24: ago?.wl ?? null,
      cr24: ago?.cr ?? null,
      wlDelta24: ago ? round(r.wl - ago.wl, 2) : null,
      crDelta24: ago ? round(r.cr - ago.cr, 2) : null,
      whaleRatio: round(ratioFromLongPct(r.wl), 4),
      crowdRatio: round(crowdRatio, 4),
      crowdRatioDelta24:
        crowdRatio !== null && crowdRatio24 !== null ? round(crowdRatio - crowdRatio24, 4) : null,
      fundingRate: funding?.lastFundingRate ?? null,
      fundingApr: funding ? round(funding.aprPct, 2) : null,
      fundingIntervalHours: funding?.intervalHours ?? null,
      nextFundingTime: funding?.nextFundingTime ?? null,
      ts: r.ts,
    };
  });

  const whaleLong = rows.reduce((a, r) => a + (r.wl > 50 ? 1 : 0), 0);
  const crowdLong = rows.reduce((a, r) => a + (r.cr > 50 ? 1 : 0), 0);
  const newestTs = rows.reduce((max, r) => Math.max(max, r.ts), 0);
  const oldestTs = rows.reduce((min, r) => (min === 0 ? r.ts : Math.min(min, r.ts)), 0);
  const sortedTs = rows.map((r) => r.ts).sort((a, b) => a - b);
  const medianTs = sortedTs.length ? sortedTs[Math.floor((sortedTs.length - 1) / 2)] : null;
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
      crowdMajorityLong: crowdLong,
      whaleMedianLong: round(median(rows.map((r) => r.wl)), 1),
      crowdMedianLong: round(median(rows.map((r) => r.cr)), 1),
      pumpThreshold: 3,
      cooldownUntil: isBanned() ? bannedUntil() : null,
      source: dbOk ? "db+memory" : "memory",
      newestTs: newestTs || null,
      medianTs,
      oldestTs: oldestTs || null,
      fresh15,
      fresh60,
      wl24Covered: rows.filter((r) => r.wl24 !== null).length,
      fundingCovered: rows.filter((r) => r.fundingRate !== null).length,
    },
  });
}
