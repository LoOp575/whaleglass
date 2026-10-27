import type { Metadata } from "next";
import Home from "../page";

export const metadata: Metadata = {
  title: "Pump Catcher Binance — Deteksi Kenaikan dari Low | WhaleGlass",
  description: "Pump Catcher WhaleGlass mendeteksi perpetual yang mulai naik dari low rolling dan memberi struk publik untuk setiap sinyal.",
  alternates: { canonical: "/pump-catcher" },
};

export default function PumpCatcherPage() {
  return <Home initialTab="pump" />;
}
