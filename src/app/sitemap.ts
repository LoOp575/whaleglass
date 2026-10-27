import type { MetadataRoute } from "next";
import { db } from "@/lib/db";
import { getExchangeMeta } from "@/lib/market/binance";

export const dynamic = "force-dynamic";

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://whaleglass.vercel.app").replace(/\/$/, "");
const STATIC_PATHS = [
  "/",
  "/long-short-ratio",
  "/funding-rates",
  "/pumping-coins-today",
  "/heatmap",
  "/crypto-market-today",
  "/pump-catcher",
  "/pump-gate",
  "/pump-rate",
  "/pump-rate-v2",
  "/pump-log",
  "/binance-delisting",
  "/pre-ipo",
  "/calculator",
  "/track-record",
  "/cara-kerja",
];
const FALLBACK_SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT", "ADAUSDT", "LINKUSDT"];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  let symbols = FALLBACK_SYMBOLS;
  try {
    const meta = await getExchangeMeta();
    if (meta.symbols.length) symbols = meta.symbols;
  } catch {
    // A sitemap must never fail the whole deployment because Binance is down.
  }

  let publicSignalSymbols: string[] = [];
  try {
    const cutoff = Math.floor(Date.now() / 1000) - 24 * 3600;
    const rows = await db.pumpSignal.findMany({
      where: { ts: { lte: cutoff } },
      distinct: ["symbol"],
      select: { symbol: true },
      orderBy: { ts: "desc" },
      take: 250,
    });
    publicSignalSymbols = rows.map((r) => r.symbol);
  } catch {
    publicSignalSymbols = [];
  }

  return [
    ...STATIC_PATHS.map((path) => ({
      url: `${SITE_URL}${path}`,
      lastModified: now,
      changeFrequency: "hourly" as const,
      priority: path === "/" ? 1 : 0.8,
    })),
    ...symbols.flatMap((symbol) => [
      {
        url: `${SITE_URL}/smart-money/${symbol}`,
        lastModified: now,
        changeFrequency: "hourly" as const,
        priority: 0.55,
      },
      {
        url: `${SITE_URL}/charts/${symbol}`,
        lastModified: now,
        changeFrequency: "hourly" as const,
        priority: 0.45,
      },
    ]),
    ...publicSignalSymbols.map((symbol) => ({
      url: `${SITE_URL}/signal/${symbol}`,
      lastModified: now,
      changeFrequency: "daily" as const,
      priority: 0.5,
    })),
  ];
}
