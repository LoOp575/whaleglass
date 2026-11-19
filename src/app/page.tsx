"use client";

import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Board from "@/components/market/Board";
import PumpCatcher from "@/components/market/PumpCatcher";
import PumpGate from "@/components/market/PumpGate";
import PumpRate from "@/components/market/PumpRate";
import TrackRecord from "@/components/market/TrackRecord";
import HowItWorks from "@/components/market/HowItWorks";
import ProModal from "@/components/market/ProModal";
import AlertsBell from "@/components/market/AlertsBell";
import { usePro, track } from "@/components/market/usePro";
import { fmtDate } from "@/lib/market/format";
import { normalizeBinanceSymbol } from "@/lib/market/symbol";

type Tab =
  | "board"
  | "ls"
  | "funding"
  | "pumping"
  | "heatmap"
  | "today"
  | "pump"
  | "gate"
  | "rate"
  | "rate2"
  | "log"
  | "delisting"
  | "preipo"
  | "calculator"
  | "track"
  | "how"
  | "micro"
  | "quant"
  | "token"
  | "signal";
type NavTab = Exclude<Tab, "token" | "signal">;
type ReturnTab = Exclude<Tab, "token">;

const NAV_TABS: NavTab[] = [
  "board",
  "ls",
  "funding",
  "pumping",
  "heatmap",
  "today",
  "pump",
  "gate",
  "rate",
  "rate2",
  "log",
  "delisting",
  "preipo",
  "calculator",
  "track",
  "how",
  "micro",
  "quant",
];
const TAB_PATH: Record<NavTab, string> = {
  board: "/",
  ls: "/long-short-ratio",
  funding: "/funding-rates",
  pumping: "/pumping-coins-today",
  heatmap: "/heatmap",
  today: "/crypto-market-today",
  pump: "/pump-catcher",
  gate: "/pump-gate",
  rate: "/pump-rate",
  rate2: "/pump-rate-v2",
  log: "/pump-log",
  delisting: "/binance-delisting",
  preipo: "/pre-ipo",
  calculator: "/calculator",
  track: "/track-record",
  how: "/cara-kerja",
  micro: "/microstructure-lab",
  quant: "/quantitative-intelligence",
};
const PATH_TAB = new Map(Object.entries(TAB_PATH).map(([tab, path]) => [path, tab as NavTab]));
const BACK_LABEL: Record<ReturnTab, string> = {
  board: "Papan",
  ls: "Long/Short",
  funding: "Funding",
  pumping: "Pumping",
  heatmap: "Heatmap",
  today: "Pasar Hari Ini",
  pump: "Pump Catcher",
  gate: "Pump Gate",
  rate: "Pump Rate v1",
  rate2: "Pump Rate v2",
  log: "Pump Log",
  delisting: "Delisting",
  preipo: "Pre-IPO",
  calculator: "Kalkulator",
  track: "Track Record",
  how: "Cara Kerja",
  micro: "Microstructure Lab",
  quant: "Quantitative Intelligence",
  signal: "Detail Sinyal",
};

// TokenView memuat lightweight-charts — pisahkan dari bundle awal agar
// tab default (Board) tidak ikut membayar biaya unduhnya.
function toolLoading(label: string) {
  return () => (
    <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-6 text-sm text-[#8A928A]">Memuat {label}…</div>
  );
}
const LongShortRatio = dynamic(() => import("@/components/market/LongShortRatio"), { loading: toolLoading("Long/Short Ratio") });
const FundingRates = dynamic(() => import("@/components/market/FundingRates"), { loading: toolLoading("Funding Rates") });
const PumpingToday = dynamic(() => import("@/components/market/PumpingToday"), { loading: toolLoading("Pumping Coins") });
const HeatmapTool = dynamic(() => import("@/components/market/HeatmapTool"), { loading: toolLoading("Heatmap") });
const MarketToday = dynamic(() => import("@/components/market/MarketToday"), { loading: toolLoading("Crypto Market Today") });
const DelistingTool = dynamic(() => import("@/components/market/DelistingTool"), { loading: toolLoading("Delisting Tracker") });
const PreIpoTool = dynamic(() => import("@/components/market/PreIpoTool"), { loading: toolLoading("Pre-IPO") });
const CryptoCalculator = dynamic(() => import("@/components/market/CryptoCalculator"), { loading: toolLoading("Kalkulator") });
const PumpRateV2 = dynamic(() => import("@/components/market/PumpRateV2"), { loading: toolLoading("Pump Rate v2") });
const PumpLog = dynamic(() => import("@/components/market/PumpLog"), { loading: toolLoading("Pump Log") });
const SignalDetail = dynamic(() => import("@/components/market/SignalDetail"), { loading: toolLoading("Detail Sinyal") });
const MicrostructureLab = dynamic(() => import("@/components/market/MicrostructureLab"), { loading: toolLoading("Microstructure Lab") });
const QuantitativeIntelligence = dynamic(() => import("@/components/market/QuantitativeIntelligence"), { loading: toolLoading("Quantitative Intelligence") });

const TokenView = dynamic(() => import("@/components/market/TokenView"), {
  loading: () => (
    <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-6 text-sm text-[#8A928A]">
      Memuat chart token…
    </div>
  ),
});

function HomeToolExplorer({
  onOpenTab,
  onOpenToken,
}: {
  onOpenTab: (tab: NavTab) => void;
  onOpenToken: (symbol: string) => void;
}) {
  const tools: {
    href: string;
    glyph: string;
    kicker: string;
    title: string;
    description: string;
    run: () => void;
  }[] = [
    {
      href: "/heatmap",
      glyph: "▦",
      kicker: "LIKUIDASI + DEPTH",
      title: "Heatmap",
      description: "Model klaster likuidasi dan dinding order-book asli dalam satu layar.",
      run: () => onOpenTab("heatmap"),
    },
    {
      href: "/charts/BTCUSDT",
      glyph: "↗",
      kicker: "CHART MULTI-TIMEFRAME",
      title: "Chart BTC",
      description: "Harga, volume, OI, funding, CVD Pro, dan estimasi net long/short.",
      run: () => onOpenToken("BTCUSDT"),
    },
    {
      href: "/pump-catcher",
      glyph: "◎",
      kicker: "DETEKTOR LIVE",
      title: "Pump Catcher",
      description: "Episode pump yang sedang berjalan beserta status dan bukti receipt-nya.",
      run: () => onOpenTab("pump"),
    },
    {
      href: "/long-short-ratio",
      glyph: "⇄",
      kicker: "POSISI CROWD",
      title: "Long / Short Ratio",
      description: "Token dengan crowd paling long, paling short, dan perubahan 24 jam terbesar.",
      run: () => onOpenTab("ls"),
    },
    {
      href: "/funding-rates",
      glyph: "%",
      kicker: "BINANCE PERPETUAL",
      title: "Funding Rates",
      description: "Rate, interval, APR sederhana, countdown, dan funding paling ekstrem.",
      run: () => onOpenTab("funding"),
    },
    {
      href: "/pumping-coins-today",
      glyph: "▲",
      kicker: "MOMENTUM PASAR",
      title: "Pumping Coins Today",
      description: "Mover 24 jam dan 1 jam dengan konteks whale, crowd, OI, serta funding.",
      run: () => onOpenTab("pumping"),
    },
    {
      href: "/crypto-market-today",
      glyph: "◉",
      kicker: "RINGKASAN HARIAN",
      title: "Crypto Market Today",
      description: "Breadth, sektor, benchmark, posisi pasar, mover, dan likuidasi terbaru.",
      run: () => onOpenTab("today"),
    },
    {
      href: "/pump-log",
      glyph: "≡",
      kicker: "RIWAYAT 30 HARI",
      title: "Pump Log",
      description: "Jalur tiap sinyal: peak, dip sebelum peak, waktu ke puncak, dan hasil akhirnya.",
      run: () => onOpenTab("log"),
    },
    {
      href: "/pump-gate",
      glyph: "⌁",
      kicker: "KHAS WHALEGLASS",
      title: "Pump Gate",
      description: "Saringan kualitas episode sebelum momentum dianggap layak diperhatikan.",
      run: () => onOpenTab("gate"),
    },
    {
      href: "/pump-rate",
      glyph: "ƒ",
      kicker: "KONTROL V1",
      title: "Pump Rate v1",
      description: "Rumus asli MFI + dua candle senyap + candle bakar; tetap berjalan sebagai pembanding.",
      run: () => onOpenTab("rate"),
    },
    {
      href: "/pump-rate-v2",
      glyph: "ƒ²",
      kicker: "DUEL EKSPERIMEN",
      title: "Pump Rate v2",
      description: "Exhaustion, base prior-only, breakout ATR, taker-buy, skor kualitas, dan duel hasil melawan v1.",
      run: () => onOpenTab("rate2"),
    },
    {
      href: "/binance-delisting",
      glyph: "!",
      kicker: "RISIKO KONTRAK",
      title: "Binance Delisting",
      description: "Perpetual yang deliveryDate-nya menunjukkan jadwal penghentian perdagangan.",
      run: () => onOpenTab("delisting"),
    },
    {
      href: "/pre-ipo",
      glyph: "◇",
      kicker: "KONTRAK DERIVATIF",
      title: "Pre-IPO & Saham",
      description: "Perpetual SpaceX, OpenAI, Anthropic, dan underlying non-kripto lainnya.",
      run: () => onOpenTab("preipo"),
    },
    {
      href: "/calculator",
      glyph: "=",
      kicker: "MANAJEMEN RISIKO",
      title: "Futures Calculator",
      description: "Harga likuidasi, PnL/ROE, dan ukuran posisi dari batas risiko per trade.",
      run: () => onOpenTab("calculator"),
    },
    {
      href: "/track-record",
      glyph: "✓",
      kicker: "BUKTI, BUKAN KLAIM",
      title: "Track Record",
      description: "Receipt 24 jam, survival episode, dan scoreboard detektor WhaleGlass.",
      run: () => onOpenTab("track"),
    },
    {
      href: "/microstructure-lab",
      glyph: "∿",
      kicker: "RISET ORDER FLOW · 5 MENIT",
      title: "Microstructure Lab",
      description: "Laboratorium terpisah untuk OFI, Micro-Price, prediksi arah, dan pengujian entry lima menit.",
      run: () => onOpenTab("micro"),
    },
    {
      href: "/quantitative-intelligence",
      glyph: "∑",
      kicker: "QUANTITATIVE RESEARCH · 6 ENGINES",
      title: "Quantitative Intelligence",
      description: "Probabilitas Fokker-Planck, tail risk, jaringan aset, order flow, open interest, dan deteksi anomali.",
      run: () => onOpenTab("quant"),
    },
  ];

  return (
    <section className="mt-8" aria-labelledby="home-tools-title">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <div className="text-[10px] font-semibold tracking-[0.18em] text-[#96E75B]">JELAJAHI TOOL LAINNYA</div>
          <h2 id="home-tools-title" className="mt-1 font-sans text-2xl font-black tracking-tight text-[#F2F5F2]">
            Semua terminal pasar, satu tempat.
          </h2>
        </div>
        <p className="max-w-xl font-sans text-sm leading-6 text-[#8A928A] lg:ml-auto">
          Tool baru tidak lagi cuma bersembunyi di menu atas—pilih langsung dari beranda.
        </p>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {tools.map((tool) => (
          <a
            key={tool.href}
            href={tool.href}
            onClick={(e) => {
              e.preventDefault();
              tool.run();
            }}
            className="group rounded-2xl border border-[#2A302A] bg-[#0E110E] p-4 transition hover:-translate-y-0.5 hover:border-[#96E75B]/50 hover:bg-[#111511] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#96E75B]"
          >
            <span className="flex items-start justify-between gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#96E75B]/10 font-mono text-xl font-black text-[#96E75B]" aria-hidden="true">
                {tool.glyph}
              </span>
              <span className="text-[9px] font-semibold tracking-[0.15em] text-[#647064]">{tool.kicker}</span>
            </span>
            <span className="mt-4 flex items-center justify-between gap-3 font-sans text-lg font-black text-[#F2F5F2]">
              {tool.title}
              <span className="text-[#96E75B] transition-transform group-hover:translate-x-1" aria-hidden="true">→</span>
            </span>
            <span className="mt-1 block font-sans text-[13px] leading-5 text-[#8A928A]">{tool.description}</span>
          </a>
        ))}
      </div>
    </section>
  );
}

export default function Home({
  initialTab = "board",
  initialSymbol = "BTCUSDT",
  initialSignalId = null,
}: {
  initialTab?: Tab;
  initialSymbol?: string;
  initialSignalId?: string | null;
} = {}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [returnTab, setReturnTab] = useState<ReturnTab>(initialTab === "token" ? "board" : initialTab);
  const [symbol, setSymbol] = useState(initialSymbol.toUpperCase());
  const [signalSymbol, setSignalSymbol] = useState(initialSymbol.toUpperCase());
  const [signalId, setSignalId] = useState<string | null>(initialSignalId);
  const [proOpen, setProOpen] = useState(false);
  const [proKey, setProKey] = useState(0);
  const pro = usePro();

  // Clean public paths are canonical. Legacy ?tab=… / ?token=… links remain
  // readable in the popstate parser below, but new navigation writes paths
  // that dedicated Next route wrappers can render after a hard reload.
  const writeUrl = useCallback((next: Tab, sym: string, sig?: { id: string | null; symbol: string }) => {
    let url: string;
    if (next === "token") url = `/smart-money/${encodeURIComponent(sym)}`;
    else if (next === "signal") {
      const sigSymbol = sig?.symbol ?? sym;
      url = `/signal/${encodeURIComponent(sigSymbol)}${sig?.id ? `?id=${encodeURIComponent(sig.id)}` : ""}`;
    } else url = TAB_PATH[next];
    window.history.pushState(null, "", url);
  }, []);

  const gotoTab = useCallback(
    (next: ReturnTab) => {
      setTab(next);
      if (next !== "signal") setReturnTab(next);
      writeUrl(next, symbol, next === "signal" ? { id: signalId, symbol: signalSymbol } : undefined);
    },
    [writeUrl, symbol, signalId, signalSymbol]
  );

  const openToken = useCallback(
    (sym: string) => {
      if (tab !== "token") setReturnTab(tab);
      setSymbol(sym);
      setTab("token");
      writeUrl("token", sym);
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
    },
    [tab, writeUrl]
  );

  const openSignal = useCallback(
    (sig: { id: string; symbol: string }) => {
      if (tab !== "token" && tab !== "signal") setReturnTab(tab);
      setSignalId(sig.id);
      setSignalSymbol(sig.symbol);
      setTab("signal");
      writeUrl("signal", sig.symbol, sig);
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
    },
    [tab, writeUrl]
  );

  useEffect(() => {
    const apply = () => {
      const params = new URLSearchParams(window.location.search);
      const parts = window.location.pathname.split("/").filter(Boolean).map((p) => decodeURIComponent(p));
      const pathTab = PATH_TAB.get(window.location.pathname);
      const pathSymbol = parts.length >= 2 ? normalizeBinanceSymbol(parts[1]) : null;
      if ((parts[0] === "smart-money" || parts[0] === "charts") && pathSymbol) {
        setSymbol(pathSymbol);
        setTab("token");
        return;
      }
      if (parts[0] === "signal" && pathSymbol) {
        setSignalSymbol(pathSymbol);
        setSignalId(params.get("id"));
        setTab("signal");
        return;
      }
      if (pathTab) {
        setTab(pathTab);
        setReturnTab(pathTab);
        return;
      }
      const tok = (params.get("token") || "").toUpperCase();
      const t = params.get("tab");
      if (/^[A-Z0-9]{5,24}$/.test(tok)) {
        setSymbol(tok);
        setTab("token");
      } else if (t && (NAV_TABS as string[]).includes(t)) {
        setTab(t as NavTab);
        setReturnTab(t as NavTab);
      } else if (window.location.pathname === "/") {
        setTab("board");
      }
    };
    apply();
    window.addEventListener("popstate", apply);
    return () => window.removeEventListener("popstate", apply);
  }, []);

  useEffect(() => {
    track("pricing_view", "app-load");
  }, []);

  const tabs: { id: NavTab; label: string }[] = [
    { id: "board", label: "Smart Money" },
    { id: "ls", label: "Long/Short" },
    { id: "funding", label: "Funding" },
    { id: "pumping", label: "Pumping" },
    { id: "heatmap", label: "Heatmap" },
    { id: "today", label: "Pasar Hari Ini" },
    { id: "pump", label: "Pump Catcher" },
    { id: "gate", label: "Pump Gate" },
    { id: "rate", label: "Pump Rate v1" },
    { id: "rate2", label: "Pump Rate v2" },
    { id: "log", label: "Pump Log" },
    { id: "delisting", label: "Delisting" },
    { id: "preipo", label: "Pre-IPO" },
    { id: "calculator", label: "Kalkulator" },
    { id: "track", label: "Track Record" },
    { id: "how", label: "Cara Kerja" },
    { id: "micro", label: "Microstructure Lab" },
    { id: "quant", label: "Quant Intelligence" },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#070807] text-[#F2F5F2] font-sans">
      {/* header */}
      <header className="sticky top-0 z-40 border-b border-[#1E231E] bg-[#070807]/95 backdrop-blur">
        <div className="mx-auto max-w-[1440px] px-4 h-14 flex items-center gap-4">
          <button
            onClick={() => gotoTab("board")}
            className="flex items-center gap-1.5 font-bold text-lg tracking-tight"
          >
            <span className="text-[#96E75B]">⚡</span>
            <span>
              Whale<span className="text-[#96E75B]">Glass</span>
            </span>
            <span className="text-[9px] font-semibold tracking-[0.14em] text-[#7E887E] self-end mb-0.5 hidden sm:inline">
              BINANCE USDT-M
            </span>
          </button>

          <nav className="hidden xl:flex max-w-[820px] items-center gap-1 ml-4 overflow-x-auto wg-scroll" aria-label="Navigasi utama">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => gotoTab(t.id)}
                aria-current={tab === t.id ? "page" : undefined}
                className={`flex-none rounded-full px-3 py-1.5 text-xs transition-colors ${
                  tab === t.id
                    ? "bg-[#96E75B]/15 font-bold text-[#96E75B] ring-1 ring-[#96E75B]/35"
                    : "text-[#8A928A] hover:bg-[#141814] hover:text-[#F2F5F2]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            <AlertsBell onOpenToken={openToken} pro={pro.pro} onUnlockPro={() => setProOpen(true)} demoAllowed={pro.payment?.demoTools === true} />
            {pro.pro ? (
              <span className="flex items-center gap-1.5 rounded-full border border-[#96E75B]/40 bg-[#96E75B]/10 px-3 py-1.5 text-[11px] font-semibold text-[#96E75B]">
                <span className="wg-live-dot">⚡</span> {pro.plan === "admin" ? "ADMIN" : "PRO"}
                {pro.pro_until && (
                  <span className="hidden text-[#8A928A] font-normal sm:inline">hingga {fmtDate(pro.pro_until)}</span>
                )}
              </span>
            ) : (
              <button
                onClick={() => {
                  track("unlock_click", "header@home");
                  setProOpen(true);
                }}
                className="flex items-center gap-1.5 rounded-lg bg-[#E2E5E0] px-3.5 py-1.5 text-[11px] font-bold text-[#070807] hover:bg-white transition-colors"
              >
                <span>⚡</span> DAPATKAN PRO
              </button>
            )}
          </div>
        </div>

        {/* mobile nav */}
        <nav className="xl:hidden flex gap-1 px-3 pb-2 overflow-x-auto wg-scroll" aria-label="Navigasi utama (mobile)">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => gotoTab(t.id)}
              aria-current={tab === t.id ? "page" : undefined}
              className={`flex-none rounded-full px-3 py-2.5 min-h-[40px] text-xs ${
                tab === t.id
                  ? "bg-[#96E75B]/15 font-bold text-[#96E75B] ring-1 ring-[#96E75B]/35"
                  : "text-[#8A928A]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      {/* body */}
      <main className="flex-1 mx-auto w-full max-w-[1440px] px-4 py-5 sm:py-6">
        {tab === "board" && (
          <>
            <Board onOpen={openToken} />
            <HomeToolExplorer onOpenTab={gotoTab} onOpenToken={openToken} />
          </>
        )}
        {tab === "ls" && <LongShortRatio onOpen={openToken} />}
        {tab === "funding" && <FundingRates onOpen={openToken} />}
        {tab === "pumping" && <PumpingToday onOpen={openToken} />}
        {tab === "heatmap" && <HeatmapTool onOpen={openToken} initialSymbol={symbol} />}
        {tab === "today" && <MarketToday onOpen={openToken} />}
        {tab === "pump" && <PumpCatcher onOpen={openToken} onUnlockPro={() => setProOpen(true)} pro={pro.pro} />}
        {tab === "gate" && <PumpGate onOpen={openToken} onUnlockPro={() => setProOpen(true)} pro={pro.pro} />}
        {tab === "rate" && <PumpRate onOpen={openToken} onUnlockPro={() => setProOpen(true)} pro={pro.pro} />}
        {tab === "rate2" && <PumpRateV2 onOpen={openToken} onUnlockPro={() => setProOpen(true)} pro={pro.pro} />}
        {tab === "log" && (
          <PumpLog
            pro={pro.pro}
            onOpenToken={openToken}
            onOpenSignal={openSignal}
            onUnlockPro={() => setProOpen(true)}
          />
        )}
        {tab === "delisting" && <DelistingTool onOpen={openToken} />}
        {tab === "preipo" && <PreIpoTool onOpen={openToken} />}
        {tab === "calculator" && <CryptoCalculator onOpen={openToken} />}
        {tab === "track" && <TrackRecord onOpen={openToken} />}
        {tab === "how" && <HowItWorks />}
        {tab === "micro" && <MicrostructureLab />}
        {tab === "quant" && <QuantitativeIntelligence />}
        {tab === "signal" && (
          <SignalDetail
            key={signalId ?? signalSymbol}
            signalId={signalId}
            symbol={signalSymbol}
            pro={pro.pro}
            onBack={() => gotoTab(returnTab === "signal" ? "log" : returnTab)}
            onOpenToken={openToken}
            onOpenSignal={openSignal}
            onUnlockPro={() => setProOpen(true)}
          />
        )}
        {tab === "token" && (
          <TokenView
            key={symbol}
            symbol={symbol}
            pro={pro.pro}
            proKey={proKey}
            onBack={() => gotoTab(returnTab)}
            backLabel={BACK_LABEL[returnTab]}
            onUnlockPro={() => setProOpen(true)}
            onProChanged={() => {
              void pro.refresh();
              setProKey((k) => k + 1);
            }}
          />
        )}
      </main>

      {/* footer — sticky via flex */}
      <footer className="mt-auto border-t border-[#1E231E]">
        <div className="mx-auto max-w-[1440px] px-4 py-4 space-y-3 text-[11px] text-[#7E887E]">
          <nav className="flex flex-wrap gap-x-4 gap-y-2" aria-label="Semua tool WhaleGlass">
            {tabs.map((t) => (
              <a
                key={t.id}
                href={TAB_PATH[t.id]}
                onClick={(e) => {
                  e.preventDefault();
                  gotoTab(t.id);
                }}
                className="hover:text-[#F2F5F2]"
              >
                {t.label}
              </a>
            ))}
            <a href="/smart-money/BTCUSDT" onClick={(e) => { e.preventDefault(); openToken("BTCUSDT"); }} className="hover:text-[#F2F5F2]">BTC Smart Money</a>
            <a href="/signal/BTCUSDT" onClick={(e) => { e.preventDefault(); openSignal({ id: "", symbol: "BTCUSDT" }); }} className="hover:text-[#F2F5F2]">Sinyal BTC Terakhir</a>
          </nav>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="font-semibold text-[#8A928A]">⚡ WhaleGlass</span>
            <span>Smart-money terminal Binance Futures · data publik, formula transparan</span>
            <span className="ml-auto">Bukan saran finansial · PoC edukasi</span>
          </div>
        </div>
      </footer>

      <ProModal
        open={proOpen}
        onOpenChange={setProOpen}
        onPaid={() => {
          pro.refresh();
          setProKey((k) => k + 1);
        }}
      />
    </div>
  );
}
