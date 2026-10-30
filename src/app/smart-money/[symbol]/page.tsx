import type { Metadata } from "next";
import Home from "../../page";
import { encodeBinanceSymbol, normalizeBinanceSymbol } from "@/lib/market/symbol";

function cleanSymbol(raw: string): string {
  return normalizeBinanceSymbol(raw, "BTCUSDT") ?? "BTCUSDT";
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
