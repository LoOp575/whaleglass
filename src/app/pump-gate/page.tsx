import type { Metadata } from "next";
import Home from "../page";

export const metadata: Metadata = {
  title: "Pump Gate — Filter Pump Binance Berbasis Volume & Umur | WhaleGlass",
  description: "Pump Gate adalah varian detector WhaleGlass dengan syarat kenaikan, volume, dan umur listing yang berbeda, lengkap dengan track record episode.",
  alternates: { canonical: "/pump-gate" },
};

export default function PumpGatePage() {
  return <Home initialTab="gate" />;
}
