import { NextResponse } from "next/server";
import { getExchangeMeta, getFundingSnapshots, getTickersBulk } from "@/lib/market/binance";
import { getBoardSnapshots } from "@/lib/market/snapshots";
import { SECTOR_SYMBOLS } from "@/lib/market/categories";
import { tapeSnapshot } from "@/lib/market/wsfeed";
import { kickScanner } from "@/lib/market/scanner";

export const dynamic = "force-dynamic";

function median(values: number[]): number | null {
  const clean = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!clean.length) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
}

function average(values: number[]): number | null {
  const clean = values.filter(Number.isFinite);
  return clean.length ? clean.reduce((a, b) => a + b, 0) / clean.length : null;
}

function roundUsd(v: number) {
  const bucket = Math.abs(v) < 100_000 ? 10_000 : Math.abs(v) < 1_000_000 ? 50_000 : 100_000;
  return Math.round(v / bucket) * bucket;
}

export async function GET() {
  kickScanner();
  const now = Math.floor(Date.now() / 1000);
  const [bulk, meta, funding, snapshots] = await Promise.all([
    getTickersBulk().catch(() => new Map()),
    getExchangeMeta().catch(() => null),
    getFundingSnapshots().catch(() => []),
    getBoardSnapshots(now).catch(() => ({ current: new Map(), ago24: new Map(), dbOk: false })),
  ]);
  const active = meta ? new Set(meta.symbols) : null;
  const rows = [...bulk.values()].filter((t) => t.symbol.endsWith("USDT") && (!active || active.has(t.symbol)));
  const bySymbol = new Map(rows.map((r) => [r.symbol, r]));
  const topByVolume = [...rows].sort((a, b) => b.quoteVol - a.quoteVol).slice(0, 100);
  const volumeWeightedChange = (() => {
    const totalVol = topByVolume.reduce((a, r) => a + r.quoteVol, 0);
    return totalVol > 0 ? topByVolume.reduce((a, r) => a + r.ch24 * r.quoteVol, 0) / totalVol : null;
  })();

  const currentSnaps = [...snapshots.current.values()];
  let oiNowUsd = 0;
  let oiAgoUsd = 0;
  let oiPairs = 0;
  for (const snap of currentSnaps) {
    const ago = snapshots.ago24.get(snap.symbol);
    if (!ago) continue;
    oiNowUsd += snap.oi * snap.price;
    oiAgoUsd += ago.oi * ago.price;
    oiPairs += 1;
  }
  const topFundingSymbols = new Set(topByVolume.map((r) => r.symbol));
  const fundingTop = funding.filter((f) => topFundingSymbols.has(f.symbol));

  const sectors = Object.entries(SECTOR_SYMBOLS).map(([name, symbols]) => ({
    name,
    changePct: average(symbols.map((s) => bySymbol.get(s)?.ch24).filter((v): v is number => typeof v === "number")),
    covered: symbols.filter((s) => bySymbol.has(s)).length,
  })).sort((a, b) => (b.changePct ?? -Infinity) - (a.changePct ?? -Infinity));

  const tape = tapeSnapshot();
  const liqBySymbol = new Map<string, { symbol: string; longCount: number; shortCount: number; longUsd: number; shortUsd: number }>();
  for (const liq of tape.liqs) {
    const row = liqBySymbol.get(liq.symbol) ?? { symbol: liq.symbol, longCount: 0, shortCount: 0, longUsd: 0, shortUsd: 0 };
    if (liq.side === "long") {
      row.longCount += 1;
      row.longUsd += liq.usd;
    } else {
      row.shortCount += 1;
      row.shortUsd += liq.usd;
    }
    liqBySymbol.set(liq.symbol, row);
  }
  const liquidationsRecent = [...liqBySymbol.values()]
    .sort((a, b) => b.longUsd + b.shortUsd - (a.longUsd + a.shortUsd))
    .slice(0, 10)
    .map((r) => ({ ...r, longUsd: roundUsd(r.longUsd), shortUsd: roundUsd(r.shortUsd), rounded: true }));

  const benchmarks = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "QQQUSDT", "XAUUSDT"].map((symbol) => {
    const t = bySymbol.get(symbol);
    return t ? { symbol, price: t.price, ch24: t.ch24 } : null;
  }).filter(Boolean);

  const btcSnap = snapshots.current.get("BTCUSDT");
  const btcAgo = snapshots.ago24.get("BTCUSDT");
  const direction = volumeWeightedChange === null ? "mixed" : volumeWeightedChange >= 0.25 ? "up" : volumeWeightedChange <= -0.25 ? "down" : "mixed";

  return NextResponse.json({
    meta: {
      updated: now,
      pairs: rows.length,
      direction,
      weightedChangePct: volumeWeightedChange,
      green: rows.filter((r) => r.ch24 >= 0).length,
      red: rows.filter((r) => r.ch24 < 0).length,
      benchmarks,
      note: "Liquidations are the recent in-memory force-order tape, not a persisted 24h total. A persistent collector is required for PumpGlass-style daily liquidation totals.",
    },
    positioning: {
      crowdMedianLong: median(currentSnaps.map((s) => s.cr)),
      whaleMedianLong: median(currentSnaps.map((s) => s.wl)),
      fundingAveragePct: average(fundingTop.map((f) => f.lastFundingRate * 100)),
      fundingMedianPct: median(funding.map((f) => f.lastFundingRate * 100)),
      oiChange24Pct: oiAgoUsd > 0 ? ((oiNowUsd - oiAgoUsd) / oiAgoUsd) * 100 : null,
      oiNowUsd,
      oiPairs,
      btcWhaleLong: btcSnap?.wl ?? null,
      btcWhaleLong24hAgo: btcAgo?.wl ?? null,
    },
    movers: {
      gainers: [...rows].sort((a, b) => b.ch24 - a.ch24).slice(0, 10),
      losers: [...rows].sort((a, b) => a.ch24 - b.ch24).slice(0, 10),
      volume: topByVolume.slice(0, 10),
    },
    sectors,
    liquidationsRecent,
  });
}
