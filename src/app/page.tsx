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
  | "log"
  | "delisting"
  | "preipo"
  | "calculator"
  | "track"
  | "how"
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
  "log",
  "delisting",
  "preipo",
  "calculator",
  "track",
  "how",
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
  log: "/pump-log",
  delisting: "/binance-delisting",
  preipo: "/pre-ipo",
  calculator: "/calculator",
  track: "/track-record",
  how: "/cara-kerja",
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
  rate: "Pump Rate",
  log: "Pump Log",
  delisting: "Delisting",
  preipo: "Pre-IPO",
  calculator: "Kalkulator",
  track: "Track Record",
  how: "Cara Kerja",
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
const PumpLog = dynamic(() => import("@/components/market/PumpLog"), { loading: toolLoading("Pump Log") });
const SignalDetail = dynamic(() => import("@/components/market/SignalDetail"), { loading: toolLoading("Detail Sinyal") });

const TokenView = dynamic(() => import("@/components/market/TokenView"), {
  loading: () => (
    <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-6 text-sm text-[#8A928A]">
      Memuat chart token…
    </div>
  ),
});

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
      const pathSymbol = parts.length >= 2 ? parts[1].toUpperCase() : "";
      if ((parts[0] === "smart-money" || parts[0] === "charts") && /^[A-Z0-9]{5,24}$/.test(pathSymbol)) {
        setSymbol(pathSymbol);
        setTab("token");
        return;
      }
      if (parts[0] === "signal" && /^[A-Z0-9]{5,24}$/.test(pathSymbol)) {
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
    { id: "rate", label: "Pump Rate" },
    { id: "log", label: "Pump Log" },
    { id: "delisting", label: "Delisting" },
    { id: "preipo", label: "Pre-IPO" },
    { id: "calculator", label: "Kalkulator" },
    { id: "track", label: "Track Record" },
    { id: "how", label: "Cara Kerja" },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#070807] text-[#F2F5F2] font-mono">
      {/* header */}
      <header className="sticky top-0 z-40 border-b border-[#1E231E] bg-[#070807]/95 backdrop-blur">
        <div className="mx-auto max-w-6xl px-4 h-14 flex items-center gap-4">
          <button
            onClick={() => gotoTab("board")}
            className="flex items-center gap-1.5 font-bold text-lg tracking-tight"
          >
            <span className="text-[#96E75B]">⚡</span>
            <span>
              Whale<span className="text-[#96E75B]">Glass</span>
            </span>
            <span className="text-[10px] text-[#7E887E] self-end mb-0.5 hidden sm:inline">
              .uji-coba
            </span>
          </button>

          <nav className="hidden xl:flex max-w-[610px] items-center gap-1 ml-4 overflow-x-auto wg-scroll" aria-label="Navigasi utama">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => gotoTab(t.id)}
                aria-current={tab === t.id ? "page" : undefined}
                className={`flex-none rounded px-3 py-1.5 text-xs transition-colors ${
                  tab === t.id
                    ? "bg-[#1A1E1A] text-[#F2F5F2]"
                    : "text-[#8A928A] hover:text-[#F2F5F2]"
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
              className={`flex-none rounded px-3 py-2.5 min-h-[40px] text-xs ${
                tab === t.id ? "bg-[#1A1E1A] text-[#F2F5F2]" : "text-[#8A928A]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      {/* body */}
      <main className="flex-1 mx-auto w-full max-w-6xl px-4 py-6">
        {tab === "board" && <Board onOpen={openToken} />}
        {tab === "ls" && <LongShortRatio onOpen={openToken} />}
        {tab === "funding" && <FundingRates onOpen={openToken} />}
        {tab === "pumping" && <PumpingToday onOpen={openToken} />}
        {tab === "heatmap" && <HeatmapTool onOpen={openToken} initialSymbol={symbol} />}
        {tab === "today" && <MarketToday onOpen={openToken} />}
        {tab === "pump" && <PumpCatcher onOpen={openToken} onUnlockPro={() => setProOpen(true)} pro={pro.pro} />}
        {tab === "gate" && <PumpGate onOpen={openToken} onUnlockPro={() => setProOpen(true)} pro={pro.pro} />}
        {tab === "rate" && <PumpRate onOpen={openToken} onUnlockPro={() => setProOpen(true)} pro={pro.pro} />}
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
        <div className="mx-auto max-w-6xl px-4 py-4 space-y-3 text-[11px] text-[#7E887E]">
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
            <span>Uji coba mekanisme ala PumpGlass · data Binance Futures publik</span>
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
