import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

// Font: system stack (didefinisikan di globals.css :root sebagai --font-mono /
// --font-grotesk). Sengaja TANPA next/font/google: itu mem-fetch font dari
// Google saat build, jadi build gagal total di jaringan terbatas/offline.
// Nuansa terminal tetap sama (ui-monospace dkk.), build jadi network-free.

const SITE_TITLE = "WhaleGlass | Smart Money Tracker Binance Futures";
const SITE_DESC =
  "Posisi whale vs crowd di Binance USDT perpetual, deteksi pump (Pump Catcher, Pump Gate, Pump Rate), dan struk publik untuk setiap sinyal. Data langsung dari Binance.";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://whaleglass.vercel.app"),
  title: SITE_TITLE,
  description: SITE_DESC,
  alternates: { canonical: "/" },
  icons: {
    icon: "/favicon.svg",
  },
  openGraph: {
    title: SITE_TITLE,
    description: SITE_DESC,
    type: "website",
    locale: "id_ID",
    siteName: "WhaleGlass",
  },
  twitter: {
    card: "summary",
    title: SITE_TITLE,
    description: SITE_DESC,
  },
};

export const viewport: Viewport = {
  themeColor: "#070807",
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
