import type { Metadata } from "next";
import Home from "../../page";
import { encodeBinanceSymbol, normalizeBinanceSymbol } from "@/lib/market/symbol";

function cleanSymbol(raw: string): string {
  const symbol = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return /^[A-Z0-9]{5,24}$/.test(symbol) ? symbol : "BTCUSDT";
}

export async function generateMetadata({ params }: { params: Promise<{ symbol: string }> }): Promise<Metadata> {
  const symbol = cleanSymbol((await params).symbol);
  return {
    title: `${symbol} Chart — Volume, OI, Funding, CVD | WhaleGlass`,
    description: `Chart multi-timeframe ${symbol} dengan harga live, volume, whale/crowd positioning, open interest, funding history, CVD, dan estimasi net long/short.`,
    alternates: { canonical: `/charts/${encodeBinanceSymbol(symbol)}` },
  };
}

export default async function TokenChartPage({ params }: { params: Promise<{ symbol: string }> }) {
  const symbol = cleanSymbol((await params).symbol);
  return <Home initialTab="token" initialSymbol={symbol} />;
}
