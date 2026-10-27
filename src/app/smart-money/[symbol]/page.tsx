import type { Metadata } from "next";
import Home from "../../page";

function cleanSymbol(raw: string): string {
  const symbol = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return /^[A-Z0-9]{5,24}$/.test(symbol) ? symbol : "BTCUSDT";
}

export async function generateMetadata({ params }: { params: Promise<{ symbol: string }> }): Promise<Metadata> {
  const symbol = cleanSymbol((await params).symbol);
  return {
    title: `${symbol} Smart Money — Whale vs Crowd | WhaleGlass`,
    description: `Posisi whale dan crowd, open interest, funding, volume, CVD, dan chart multi-timeframe untuk ${symbol} di Binance USDT perpetual.`,
    alternates: { canonical: `/smart-money/${symbol}` },
  };
}

export default async function SmartMoneyTokenPage({ params }: { params: Promise<{ symbol: string }> }) {
  const symbol = cleanSymbol((await params).symbol);
  return <Home initialTab="token" initialSymbol={symbol} />;
}
