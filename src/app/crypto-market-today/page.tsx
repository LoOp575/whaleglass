import type { Metadata } from "next";
import Home from "../page";

export const metadata: Metadata = {
  title: "Crypto Market Today — Ringkasan Pasar Binance | WhaleGlass",
  description: "Pasar crypto hari ini dalam angka: breadth, benchmark, whale/crowd positioning, funding, open interest, sektor, movers, dan likuidasi terbaru.",
  alternates: { canonical: "/crypto-market-today" },
};

export default function CryptoMarketTodayPage() {
  return <Home initialTab="today" />;
}
