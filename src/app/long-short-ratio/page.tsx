import type { Metadata } from "next";
import Home from "../page";

export const metadata: Metadata = {
  title: "Long Short Ratio Binance — WhaleGlass",
  description: "Rasio long/short akun Binance USDT perpetual: token paling long, paling short, paling seimbang, dan perubahan 24 jam.",
  alternates: { canonical: "/long-short-ratio" },
};

export default function LongShortRatioPage() {
  return <Home initialTab="ls" />;
}
