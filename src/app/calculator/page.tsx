import type { Metadata } from "next";
import Home from "../page";

export const metadata: Metadata = {
  title: "Crypto Futures Calculator — Likuidasi, PnL, Ukuran Posisi | WhaleGlass",
  description: "Kalkulator futures gratis: estimasi harga likuidasi, PnL/ROE setelah fee, dan ukuran posisi dari persentase risiko akun.",
  alternates: { canonical: "/calculator" },
};

export default function CalculatorPage() {
  return <Home initialTab="calculator" />;
}
