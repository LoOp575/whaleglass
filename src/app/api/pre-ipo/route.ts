import { NextResponse } from "next/server";
import { getExchangeMeta, getFundingSnapshots, getTickersBulk, type FundingSnapshot } from "@/lib/market/binance";
import { isPreIpoSymbol, KNOWN_PRE_IPO } from "@/lib/market/categories";
import { getLatestSnapshots } from "@/lib/market/snapshots";

export const dynamic = "force-dynamic";

export async function GET() {
  const now = Math.floor(Date.now() / 1000);
  const [meta, bulk, funding, snapshots] = await Promise.all([
    getExchangeMeta().catch(() => null),
    getTickersBulk().catch(() => new Map()),
    getFundingSnapshots().catch(() => [] as FundingSnapshot[]),
    getLatestSnapshots(now).catch(() => ({ bySymbol: new Map(), dbOk: false })),
  ]);
  const known = new Map(KNOWN_PRE_IPO.map((x) => [x.symbol, x]));
  const symbols = new Set<string>(KNOWN_PRE_IPO.map((x) => x.symbol));
  if (meta) {
    for (const detail of meta.details.values()) {
      if (detail.status === "TRADING" && isPreIpoSymbol(detail.symbol, detail)) symbols.add(detail.symbol);
    }
  }
  const fundingBySymbol = new Map(funding.map((f) => [f.symbol, f]));
  const rows = [...symbols]
    .filter((symbol) => !meta || meta.symbols.includes(symbol) || bulk.has(symbol))
    .map((symbol) => {
      const info = known.get(symbol);
      const detail = meta?.details.get(symbol);
      const ticker = bulk.get(symbol);
      const f = fundingBySymbol.get(symbol);
      const snap = snapshots.bySymbol.get(symbol);
      return {
        symbol,
        company: info?.company ?? detail?.baseAsset ?? symbol.replace(/USDT$/, ""),
        description: info?.description ?? "Kontrak perpetual Binance bertanda Pre-IPO",
        phase: info?.phase ?? "pre-ipo",
        price: ticker?.price ?? f?.markPrice ?? snap?.price ?? null,
        ch24: ticker?.ch24 ?? snap?.ch24 ?? null,
        quoteVol: ticker?.quoteVol ?? null,
        fundingPct: f ? f.lastFundingRate * 100 : null,
        crowdLong: snap?.cr ?? null,
        whaleLong: snap?.wl ?? null,
        onboardDate: detail?.onboardDate ? Math.floor(detail.onboardDate / 1000) : null,
        underlyingType: detail?.underlyingType ?? null,
        underlyingSubType: detail?.underlyingSubType ?? [],
      };
    })
    .sort((a, b) => (b.quoteVol ?? 0) - (a.quoteVol ?? 0));

  return NextResponse.json({
    rows,
    meta: {
      updated: now,
      count: rows.length,
      note: "A Binance pre-IPO perpetual is a leveraged derivative, not a share: it gives no ownership, voting rights, or dividends and can be liquidated.",
      source: "Binance exchangeInfo classification plus a maintained fallback list for known pre-IPO contracts.",
    },
  });
}
