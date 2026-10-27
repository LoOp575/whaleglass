import type { Metadata } from "next";
import Home from "../page";

export const metadata: Metadata = {
  title: "Crypto Funding Rates Binance — WhaleGlass",
  description: "Funding rate semua Binance USDT perpetual dengan interval 1j/4j/8j, APR sederhana, hitung mundur, dan konteks whale vs crowd.",
  alternates: { canonical: "/funding-rates" },
};

export default function FundingRatesPage() {
  return <Home initialTab="funding" />;
}
