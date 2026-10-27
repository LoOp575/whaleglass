import type { Metadata } from "next";
import Home from "../page";

export const metadata: Metadata = {
  title: "Pump Signal Log 30 Hari — WhaleGlass",
  description: "Log sinyal pump WhaleGlass: harga alert, gain sekarang, puncak 24 jam, dip sebelum puncak, waktu ke puncak, dan status episode.",
  alternates: { canonical: "/pump-log" },
};

export default function PumpLogPage() {
  return <Home initialTab="log" />;
}
