import type { Metadata } from "next";
import Home from "../page";

export const metadata: Metadata = {
  title: "Pumping Coins Today — Binance Perpetual Movers | WhaleGlass",
  description: "Ranking perpetual Binance yang sedang pump atau dump dalam 1 jam dan 24 jam, dengan whale/crowd positioning, OI, funding, dan volume.",
  alternates: { canonical: "/pumping-coins-today" },
};

export default function PumpingCoinsTodayPage() {
  return <Home initialTab="pumping" />;
}
