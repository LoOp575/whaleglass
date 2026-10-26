"use client";

/**
 * AiBrief — "Bedah AI" di halaman token (Task 16).
 * Tombol → /api/ai/brief → narasi 4-6 kalimat dari data live.
 * State rapi: Pro-locked / AI belum terpasang / error / loading.
 * Desain: panel gelap konsisten tema WhaleGlass (border #2A302A, hijau #96E75B).
 */
import { useState } from "react";

type State =
  | { s: "idle" }
  | { s: "loading" }
  | { s: "done"; brief: string; cached: boolean; stale: boolean }
  | { s: "locked" }
  | { s: "noai" }
  | { s: "err"; msg: string };

export default function AiBrief({
  symbol,
  onUnlockPro,
}: {
  symbol: string;
  onUnlockPro?: () => void;
}) {
  const [st, setSt] = useState<State>({ s: "idle" });

  const run = async () => {
    setSt({ s: "loading" });
    try {
      const r = await fetch(`/api/ai/brief?symbol=${encodeURIComponent(symbol)}`);
      const j = await r.json();
      if (j?.ok) setSt({ s: "done", brief: j.brief, cached: !!j.cached, stale: !!j.stale });
      else if (j?.locked) setSt({ s: "locked" });
      else if (j?.reason === "ai-not-configured") setSt({ s: "noai" });
      else if (j?.reason === "data-unavailable") setSt({ s: "err", msg: "Data koin belum tersedia — coba lagi beberapa detik." });
      else setSt({ s: "err", msg: "Model AI sedang kepanasan (terlalu ramai) — tunggu 1-2 menit lalu klik lagi." });
    } catch {
      setSt({ s: "err", msg: "Koneksi bermasalah — coba lagi." });
    }
  };

  return (
    <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-[10px] tracking-[0.14em] text-[#8A928A]">AI ANALIS</div>
          <div className="mt-0.5 text-xs text-[#7E887E]">
            Narasi 4-6 kalimat dari data live: harga, volume, OI, whale vs kerumunan.
          </div>
        </div>
        <button
          onClick={run}
          disabled={st.s === "loading"}
          className="shrink-0 rounded-md border border-[#96E75B]/40 bg-[#96E75B]/10 px-3 py-2 text-xs font-bold tracking-wide text-[#96E75B] transition-colors hover:bg-[#96E75B]/20 disabled:opacity-50"
        >
          {st.s === "loading" ? "MENYUSUN…" : "🤖 BEDAH AI"}
        </button>
      </div>

      {st.s === "done" && (
        <div className="mt-3 rounded-md border border-[#2A302A] bg-[#0A0C0A] p-3">
          <p className="text-sm leading-relaxed text-[#DDE2DA] whitespace-pre-line">{st.brief}</p>
          <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-[#7E887E]">
            <span>Bukan saran keuangan · disusun dari data live WhaleGlass</span>
            <span className="shrink-0">{st.stale ? "hasil sebelumnya · cache lama" : st.cached ? "cache 15 mnt" : ""}</span>
          </div>
        </div>
      )}
      {st.s === "locked" && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-md border border-[#D9B44A]/40 bg-[#D9B44A]/10 p-3 text-xs text-[#D9B44A]">
          <span>🔒 Bedah AI adalah fitur Pro.</span>
          {onUnlockPro && (
            <button
              type="button"
              onClick={onUnlockPro}
              className="rounded-md bg-[#96E75B] px-3 py-1.5 font-bold text-[#070807] transition-colors hover:bg-[#B4F57E]"
            >
              AKTIFKAN PRO
            </button>
          )}
        </div>
      )}
      {st.s === "noai" && (
        <div className="mt-3 rounded-md border border-[#E0A23A]/40 bg-[#E0A23A]/10 p-3 text-xs text-[#E0A23A]">
          Layanan AI belum terpasang di server (env LLM belum lengkap). Fitur otomatis menyala begitu kredensial diset.
        </div>
      )}
      {st.s === "err" && (
        <div className="mt-3 rounded-md border border-[#F2555A]/40 bg-[#F2555A]/10 p-3 text-xs text-[#F2555A]">
          {st.msg}
        </div>
      )}
    </div>
  );
}
