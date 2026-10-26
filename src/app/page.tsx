"use client";

import { useCallback, useEffect, useState } from "react";
import Board from "@/components/market/Board";
import TokenView from "@/components/market/TokenView";
import PumpCatcher from "@/components/market/PumpCatcher";
import PumpGate from "@/components/market/PumpGate";
import PumpRate from "@/components/market/PumpRate";
import TrackRecord from "@/components/market/TrackRecord";
import HowItWorks from "@/components/market/HowItWorks";
import ProModal from "@/components/market/ProModal";
import AlertsBell from "@/components/market/AlertsBell";
import { usePro, track } from "@/components/market/usePro";
import { fmtDate } from "@/lib/market/format";

type Tab = "board" | "pump" | "gate" | "rate" | "track" | "how" | "token";

export default function Home() {
  const [tab, setTab] = useState<Tab>("board");
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [proOpen, setProOpen] = useState(false);
  const [proKey, setProKey] = useState(0);
  const pro = usePro();

  const openToken = useCallback((sym: string) => {
    setSymbol(sym);
    setTab("token");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  useEffect(() => {
    track("pricing_view", "app-load");
  }, []);

  const tabs: { id: Tab; label: string }[] = [
    { id: "board", label: "Smart Money Board" },
    { id: "pump", label: "Pump Catcher 🆕" },
    { id: "gate", label: "Pump Gate 🆕" },
    { id: "rate", label: "Pump Rate ⚡" },
    { id: "track", label: "Track Record 🧾" },
    { id: "how", label: "Cara Kerja" },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#070807] text-[#F2F5F2] font-mono">
      {/* header */}
      <header className="sticky top-0 z-40 border-b border-[#1E231E] bg-[#070807]/95 backdrop-blur">
        <div className="mx-auto max-w-6xl px-4 h-14 flex items-center gap-4">
          <button
            onClick={() => setTab("board")}
            className="flex items-center gap-1.5 font-bold text-lg tracking-tight"
          >
            <span className="text-[#96E75B]">⚡</span>
            <span>
              Whale<span className="text-[#96E75B]">Glass</span>
            </span>
            <span className="text-[10px] text-[#5A625A] self-end mb-0.5 hidden sm:inline">
              .uji-coba
            </span>
          </button>

          <nav className="hidden md:flex items-center gap-1 ml-4">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`rounded px-3 py-1.5 text-xs transition-colors ${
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
            <AlertsBell onOpenToken={openToken} pro={pro.pro} />
            {pro.pro ? (
              <span className="flex items-center gap-1.5 rounded-full border border-[#96E75B]/40 bg-[#96E75B]/10 px-3 py-1.5 text-[11px] font-semibold text-[#96E75B]">
                <span className="wg-live-dot">⚡</span> {pro.plan === "admin" ? "ADMIN" : "PRO"}
                {pro.pro_until && (
                  <span className="text-[#8A928A] font-normal">hingga {fmtDate(pro.pro_until)}</span>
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
        <nav className="md:hidden flex gap-1 px-3 pb-2 overflow-x-auto wg-scroll">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex-none rounded px-3 py-1.5 text-xs ${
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
        {tab === "pump" && <PumpCatcher onOpen={openToken} onUnlockPro={() => setProOpen(true)} />}
        {tab === "gate" && <PumpGate onOpen={openToken} onUnlockPro={() => setProOpen(true)} />}
        {tab === "rate" && <PumpRate onOpen={openToken} onUnlockPro={() => setProOpen(true)} />}
        {tab === "track" && <TrackRecord onOpen={openToken} />}
        {tab === "how" && <HowItWorks />}
        {tab === "token" && (
          <TokenView
            key={symbol}
            symbol={symbol}
            pro={pro.pro}
            proKey={proKey}
            onBack={() => setTab("board")}
            onUnlockPro={() => setProOpen(true)}
            onProChanged={pro.refresh}
          />
        )}
      </main>

      {/* footer — sticky via flex */}
      <footer className="mt-auto border-t border-[#1E231E]">
        <div className="mx-auto max-w-6xl px-4 py-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#5A625A]">
          <span className="font-semibold text-[#8A928A]">⚡ WhaleGlass</span>
          <span>Uji coba mekanisme ala PumpGlass · data Binance Futures publik</span>
          <span className="ml-auto">Bukan saran finansial · PoC edukasi</span>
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
