import type { Metadata } from "next";
import { JetBrains_Mono, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

const mono = JetBrains_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
});

const grotesk = Space_Grotesk({
  variable: "--font-grotesk",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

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
      <body className={`${mono.variable} ${grotesk.variable} antialiased`}>
        {children}
        <Toaster />
      </body>
    </html>
  );
}
