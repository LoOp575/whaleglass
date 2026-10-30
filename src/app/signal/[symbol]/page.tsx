import type { Metadata } from "next";
import Home from "../../page";
import { encodeBinanceSymbol, normalizeBinanceSymbol } from "@/lib/market/symbol";

function cleanSymbol(raw: string): string {
  return normalizeBinanceSymbol(raw, "BTCUSDT") ?? "BTCUSDT";
}

export async function generateMetadata({ params }: { params: Promise<{ symbol: string }> }): Promise<Metadata> {
  const symbol = cleanSymbol((await params).symbol);
  return {
    title: `${symbol} Pump Signal — Harga Alert, Puncak & Dip | WhaleGlass`,
    description: `Detail sinyal pump ${symbol}: harga alert, gain sekarang, puncak sejak sinyal, dip sebelum puncak, dan status tracking. Detail fresh <24 jam tetap khusus Pro.`,
    alternates: { canonical: `/signal/${symbol}` },
  };
}

export default async function SignalPage({
  params,
  searchParams,
}: {
  params: Promise<{ symbol: string }>;
  searchParams: Promise<{ id?: string | string[] }>;
}) {
  const symbol = cleanSymbol((await params).symbol);
  const query = await searchParams;
  const id = Array.isArray(query.id) ? query.id[0] : query.id;
  return <Home initialTab="signal" initialSymbol={symbol} initialSignalId={id ?? null} />;
}
