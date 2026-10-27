import type { Metadata } from "next";
import Home from "../page";

export const metadata: Metadata = {
  title: "Pump Rate v2 — Duel Ignition Binance Futures | WhaleGlass",
  description:
    "Pump Rate v2 menguji exhaustion MFI, base senyap prior-only, breakout ternormalisasi ATR, taker-buy, dan skor kualitas dalam lintasan terpisah dari Pump Rate v1.",
  alternates: { canonical: "/pump-rate-v2" },
};

export default function PumpRateV2Page() {
  return <Home initialTab="rate2" />;
}
