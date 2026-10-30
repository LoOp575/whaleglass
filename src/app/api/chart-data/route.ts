import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getFundingHistory, getKlines, getOiHistLong } from "@/lib/market/binance";
import { buildCvdSeries, estimateNetLongShort } from "@/lib/market/tools";
import { tapeSnapshot } from "@/lib/market/wsfeed";
import { PRO_COOKIE, verifyProCookie } from "@/lib/market/pro";
import { normalizeBinanceSymbol } from "@/lib/market/symbol";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const INTERVALS = new Set(["5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d", "1w"]);
const OI_PERIOD: Record<string, string> = {
  "5m": "5m",
  "15m": "15m",
  "30m": "30m",
  "1h": "1h",
  "2h": "2h",
  "4h": "4h",
  "6h": "6h",
  "12h": "12h",
  "1d": "1d",
  "1w": "1d",
};

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const symbol = normalizeBinanceSymbol(sp.get("symbol"), "BTCUSDT") ?? "BTCUSDT";
  const rawInterval = sp.get("interval") || "15m";
  const interval = INTERVALS.has(rawInterval) ? rawInterval : "15m";
  const parsedLimit = parseInt(sp.get("limit") || "192", 10) || 192;
  const limit = Math.max(24, Math.min(parsedLimit, 500));

  let isPro = false;
  try {
    const jar = await cookies();
    isPro = !!verifyProCookie(jar.get(PRO_COOKIE)?.value);
  } catch {
    isPro = false;
  }

  const [klinesRes, oiHist, fundingHist] = await Promise.all([
    getKlines(symbol, interval, limit).catch(() => null),
    getOiHistLong(symbol, OI_PERIOD[interval] ?? "15m", limit).catch(() => []),
    getFundingHistory(symbol, 200).catch(() => []),
  ]);
  const klines = klinesRes?.klines ?? [];
  const stale = klinesRes?.stale ?? true;
  const firstTs = klines[0]?.time ?? 0;
  const lastTs = klines[klines.length - 1]?.time ?? Math.floor(Date.now() / 1000);
  const funding = fundingHist.filter((f) => f.ts >= firstTs - 8 * 3600 && f.ts <= lastTs + 8 * 3600);
  const cvd = isPro && !stale ? buildCvdSeries(klines) : [];
  const netLongShort = isPro && !stale ? estimateNetLongShort(klines, oiHist) : [];
  const liquidations = tapeSnapshot().liqs
    .filter((l) => l.symbol === symbol)
    .slice(0, 30)
    .map((l) => isPro ? l : { ...l, usd: null, usdLocked: true });

  return NextResponse.json({
    symbol,
    interval,
    stale,
    pro: isPro,
    locked: !isPro,
    klines: isPro ? klines : klines.map((k) => ({ ...k, takerBuyBase: 0 })),
    oiHist,
    fundingHist: funding,
    cvd,
    netLongShort,
    liquidations,
    indicators: {
      cvdAvailable: isPro && !stale,
      netLongShortAvailable: isPro && !stale,
      whaleAverageEntryAvailable: false,
      whaleOpensExitsAvailable: false,
      note: "CVD and estimated net long/short are taker-flow derivatives and remain Pro-gated consistently with /api/token. Binance public data does not identify individual whale opens/exits or cohort average entries.",
    },
  });
}
