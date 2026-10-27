import type { Metadata } from "next";
import Home from "../page";

export const metadata: Metadata = {
  title: "Cara Kerja WhaleGlass — Data, Formula, dan Batasan",
  description: "Penjelasan sumber data Binance, formula whale vs crowd, Pump Catcher/Gate/Rate, MFI, struk sinyal, dan batasan yang tidak boleh dilewatkan.",
  alternates: { canonical: "/cara-kerja" },
};

export default function CaraKerjaPage() {
  return <Home initialTab="how" />;
}
