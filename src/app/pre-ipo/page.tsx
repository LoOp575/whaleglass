import type { Metadata } from "next";
import Home from "../page";

export const metadata: Metadata = {
  title: "Pre-IPO Contracts di Binance — Anthropic, OpenAI, SpaceX | WhaleGlass",
  description: "Kontrak perpetual pre-IPO Binance untuk perusahaan privat: harga, volume, funding, whale/crowd positioning, dan peringatan bahwa ini bukan saham.",
  alternates: { canonical: "/pre-ipo" },
};

export default function PreIpoPage() {
  return <Home initialTab="preipo" />;
}
