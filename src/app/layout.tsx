import type { Metadata } from "next";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

// Font: system stack (didefinisikan di globals.css :root sebagai --font-mono /
// --font-grotesk). Sengaja TANPA next/font/google: itu mem-fetch font dari
// Google saat build, jadi build gagal total di jaringan terbatas/offline.
// Nuansa terminal tetap sama (ui-monospace dkk.), build jadi network-free.

export const metadata: Metadata = {
  title: "WhaleGlass | Uji Coba Smart Money Tracker Binance Futures",
  description:
    "PoC ala PumpGlass: posisi whale vs crowd di Binance USDT perpetual, deteksi pump, dan demo paywall server-side. Data langsung dari Binance.",
  icons: {
    icon: "https://z-cdn.chatglm.cn/z-ai/static/logo.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" suppressHydrationWarning>
      <body className="antialiased">
        {children}
        <Toaster />
      </body>
    </html>
  );
}
