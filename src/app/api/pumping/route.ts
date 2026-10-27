import { NextResponse } from "next/server";
import { getExchangeMeta, getFundingSnapshots, getTickersBulk, type FundingSnapshot } from "@/lib/market/binance";
import { getLatestSnapshots, getSnapshotsNear } from "@/lib/market/snapshots";
import { kickScanner } from "@/lib/market/scanner";

export const dynamic = "force-dynamic";

function pct(now: number, before: number | null | undefined): number | null {
  if (!before || !(before > 0) || !(now > 0)) return null;
  return ((now - before) / before) * 100;
}

export async function GET() {
  kickScanner();
  const now = Math.floor(Date.now() / 1000);
  const [bulk, meta, current, ago1h, funding] = await Promise.all([
    getTickersBulk().catch(() => new Map()),
    getExchangeMeta().catch(() => null),
    getLatestSnapshots(now).catch(() => ({ bySymbol: new Map(), dbOk: false })),
    getSnapshotsNear(now - 3600, 20 * 60).catch(() => ({ bySymbol: new Map(), dbOk: false })),
    getFundingSnapshots().catch(() => [] as FundingSnapshot[]),
  ]);
  const active = meta ? new Set(meta.symbols) : null;
  const fundingBySymbol = new Map(funding.map((f) => [f.symbol, f]));
  const rows = [...bulk.values()]
    .filter((t) => t.symbol.endsWith("USDT") && (!active || active.has(t.symbol)))
    .map((t) => {
      const snap = current.bySymbol.get(t.symbol);
      const old = ago1h.bySymbol.get(t.symbol);
      const f = fundingBySymbol.get(t.symbol);
      return {
        symbol: t.symbol,
        price: t.price,
        ch24: t.ch24,
        ch1h: pct(t.price, old?.price),
        quoteVol: t.quoteVol,
        high24: t.high24,
        low24: t.low24,
        belowHighPct: pct(t.price, t.high24),
        aboveLowPct: pct(t.price, t.low24),
        whaleLong: snap?.wl ?? null,
        crowdLong: snap?.cr ?? null,
        gap: snap ? snap.wl - snap.cr : null,
        oiUsd: snap ? snap.oi * t.price : null,
        oiChg: snap?.oiChg ?? null,
        fundingPct: f ? f.lastFundingRate * 100 : null,
        scanTs: snap?.ts ?? null,
      };
    })
    .sort((a, b) => b.quoteVol - a.quoteVol);

  return NextResponse.json({
    rows,
    meta: {
      updated: now,
      pairs: rows.length,
      green: rows.filter((r) => r.ch24 >= 0).length,
      red: rows.filter((r) => r.ch24 < 0).length,
      with1h: rows.filter((r) => r.ch1h !== null).length,
      biggest24h: [...rows].sort((a, b) => Math.abs(b.ch24) - Math.abs(a.ch24))[0] ?? null,
      btcCh24: rows.find((r) => r.symbol === "BTCUSDT")?.ch24 ?? null,
      source: "Binance bulk 24h ticker; 1h change from scanner snapshots near T-1h",
    },
  });
}
