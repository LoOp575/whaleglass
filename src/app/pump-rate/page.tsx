import type { Metadata } from "next";
import Home from "../page";

export const metadata: Metadata = {
  title: "Pump Rate — Kecepatan Kenaikan Binance Futures | WhaleGlass",
  description: "Pump Rate memeringkat kecepatan kenaikan harga perpetual Binance dan membandingkannya dengan konteks smart-money WhaleGlass.",
  alternates: { canonical: "/pump-rate" },
};

export default function PumpRatePage() {
  return <Home initialTab="rate" />;
}
