import type { Metadata } from "next";
import Home from "../page";

export const metadata: Metadata = {
  title: "Crypto Liquidation & Order Book Heatmap — WhaleGlass",
  description: "Peta estimasi cluster likuidasi dari perubahan open interest dan dinding order book Binance saat ini, dengan metodologi transparan.",
  alternates: { canonical: "/heatmap" },
};

export default function HeatmapPage() {
  return <Home initialTab="heatmap" />;
}
