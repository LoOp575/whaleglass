import type { Metadata } from "next";
import Home from "../page";

export const metadata: Metadata = {
  title: "Binance Delisting Tracker — Jadwal Perpetual & Pengumuman | WhaleGlass",
  description: "Daftar Binance USDT perpetual yang dijadwalkan delisting dari exchangeInfo resmi, hitung mundur, kontrak yang baru hilang, dan pengumuman terbaru.",
  alternates: { canonical: "/binance-delisting" },
};

export default function BinanceDelistingPage() {
  return <Home initialTab="delisting" />;
}
