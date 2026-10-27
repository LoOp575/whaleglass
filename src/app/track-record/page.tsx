import type { Metadata } from "next";
import Home from "../page";

export const metadata: Metadata = {
  title: "Track Record & Struk Sinyal — WhaleGlass",
  description: "Rekam jejak publik detector WhaleGlass, termasuk sinyal gagal, evaluasi 24 jam, episode survival, dan perbandingan metode.",
  alternates: { canonical: "/track-record" },
};

export default function TrackRecordPage() {
  return <Home initialTab="track" />;
}
