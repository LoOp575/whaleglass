"use client";

/**
 * TrackRecord — scoreboard publik WhaleGlass: "setiap alert punya struk 🧾".
 * Agregat win rate / median puncak / median waktu menuju ambang dari struk
 * yang sudah resolved (window 7 hari), plus daftar struk terbaru yang bisa
 * diverifikasi siapa pun. Semua angka dihitung dari kline asli Binance —
 * alert yang gagal tetap tampil (transparansi = kredibilitas).
 */

import { useEffect, useState } from "react";
import Receipt from "./Receipt";
import { timeAgo } from "@/lib/market/format";
import { track } from "./usePro";

interface GroupStat {
  total: number;
  wins: number;
  winRate: number;
  medPeakPct: number | null;
  medWinHours: number | null;
  best: { symbol: string; ts: number; pct: number } | null;
  worst: { symbol: string; ts: number; pct: number } | null;
}

interface Scoreboard {
  windowDays: number;
  generatedAt: number;
  groups: { pump: GroupStat; pump_gate: GroupStat; pump_rate: GroupStat; whale_long: GroupStat; whale_short: GroupStat };
  resolvedTotal: number;
}

interface RecentItem {
  kind: "pump" | "whale";
  id: string;
  symbol: string;
  side: string;
  ts: number;
  refPrice: number;
  risePct?: number;
}

const GROUP_META: Record<string, { label: string; accent: string; desc: string }> = {
  pump: {
    label: "PUMP CATCHER",
    accent: "#E7C75B",
    desc: "Sinyal pump ≥3% dari low 24 jam · WIN bila +5% dari harga sinyal tersentuh dalam 24 jam",
  },
  pump_gate: {
    label: "PUMP GATE 🧪",
    accent: "#F2F5F2",
    desc: "Eksperimen: pump ≥2% tapi hanya koin lolos gate (vol 24j ≥ $1M + umur ≥ 10 hari) · WIN bila +5% dalam 24 jam",
  },
  pump_rate: {
    label: "PUMP RATE ⚡",
    accent: "#96E75B",
    desc: "Rumus MFI+volume: MFI<30 → 2 candle senyap → candle bakar ≥+1.5% (vol ≥2× MA20) · WIN bila +5% dalam 24 jam",
  },
  whale_long: {
    label: "WHALE LONG",
    accent: "#96E75B",
    desc: "Alert searah long (flip/add/entry/print/ekstrem) · WIN bila +3% tersentuh dalam 24 jam",
  },
  whale_short: {
    label: "WHALE SHORT",
    accent: "#F2555A",
    desc: "Alert searah short (flip/cut/print jual/likuidasi short) · WIN bila −3% tersentuh dalam 24 jam",
  },
};

function GroupCard({ g, meta }: { g: GroupStat; meta: { label: string; accent: string; desc: string } }) {
  return (
    <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-4">
      <div className="flex items-center gap-2">
        <span className="text-[11px] font-bold tracking-[0.14em]" style={{ color: meta.accent }}>
          {meta.label}
        </span>
        <span className="ml-auto text-[10px] text-[#5A625A]">{g.total} struk resolved</span>
      </div>
      <div className="mt-3 flex items-end gap-2">
        <span className="text-4xl font-bold tabular-nums leading-none" style={{ color: meta.accent }}>
          {g.total ? `${g.winRate.toFixed(0)}%` : "—"}
        </span>
        <span className="pb-0.5 text-[10px] text-[#8A928A]">
          win rate{g.total ? ` · ${g.wins}/${g.total}` : ""}
        </span>
      </div>
      <p className="mt-2 text-[10px] leading-relaxed text-[#6A726A]">{meta.desc}</p>
      <div className="mt-3 grid grid-cols-2 gap-2 text-[10px]">
        <div className="rounded border border-[#1E231E] bg-[#0B0D0B] px-2 py-1.5">
          <div className="text-[#5A625A]">median puncak</div>
          <div className="tabular-nums font-bold text-[#F2F5F2]">
            {g.medPeakPct != null ? `${g.medPeakPct >= 0 ? "+" : ""}${g.medPeakPct.toFixed(1)}%` : "—"}
          </div>
        </div>
        <div className="rounded border border-[#1E231E] bg-[#0B0D0B] px-2 py-1.5">
          <div className="text-[#5A625A]">median ke ambang</div>
          <div className="tabular-nums font-bold text-[#F2F5F2]">{g.medWinHours != null ? `${g.medWinHours} jam` : "—"}</div>
        </div>
        <div className="rounded border border-[#1E231E] bg-[#0B0D0B] px-2 py-1.5">
          <div className="text-[#5A625A]">terbaik</div>
          <div className="tabular-nums font-bold text-[#96E75B]">
            {g.best ? `${g.best.symbol.replace("USDT", "")} +${g.best.pct.toFixed(1)}%` : "—"}
          </div>
        </div>
        <div className="rounded border border-[#1E231E] bg-[#0B0D0B] px-2 py-1.5">
          <div className="text-[#5A625A]">terburuk</div>
          <div className="tabular-nums font-bold text-[#F2555A]">
            {g.worst ? `${g.worst.symbol.replace("USDT", "")} ${g.worst.pct.toFixed(1)}%` : "—"}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function TrackRecord({ onOpen }: { onOpen: (sym: string) => void }) {
  const [sb, setSb] = useState<Scoreboard | null>(null);
  const [recent, setRecent] = useState<RecentItem[]>([]);
  const [err, setErr] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch("/api/track-record", { cache: "no-store" });
        const d = await r.json();
        if (!alive) return;
        setErr(false);
        setSb(d.scoreboard ?? null);
        setRecent(d.recent ?? []);
      } catch {
        if (alive) setErr(true);
      }
    };
    track("pricing_view", "track-record");
    load();
    const t = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-4">
        <p className="text-sm text-[#C9CEC6] leading-relaxed">
          <b className="text-[#E7C75B]">Setiap alert punya struk.</b> Setelah alert/pump keluar, sistem merekonstruksi
          harga dari kline 5m Binance selama window 24 jam: puncak tertinggi, terendah, dan apakah ambang win
          tersentuh. Angka di bawah murni dari kline asli — <b>alert yang gagal tetap tampil</b>, tidak ada
          cherry-picking. Struk individual bisa dibuka dari ikon 🧾 di Pump Catcher &amp; panel alert.
        </p>
        <div className="mt-2 text-[11px] text-[#6A726A]">
          Window {sb?.windowDays ?? 7} hari · {sb?.resolvedTotal ?? 0} struk resolved · scoreboard backfill bertahap
          via cron · auto-refresh 30 dtk
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-5">
        {sb ? (
          <>
            <GroupCard g={sb.groups.pump} meta={GROUP_META.pump} />
            <GroupCard g={sb.groups.pump_gate} meta={GROUP_META.pump_gate} />
            <GroupCard g={sb.groups.pump_rate} meta={GROUP_META.pump_rate} />
            <GroupCard g={sb.groups.whale_long} meta={GROUP_META.whale_long} />
            <GroupCard g={sb.groups.whale_short} meta={GROUP_META.whale_short} />
          </>
        ) : (
          <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-4 text-sm text-[#8A928A] md:col-span-4">
            {err ? "Gagal memuat scoreboard — coba lagi sebentar." : "memuat scoreboard…"}
          </div>
        )}
      </div>

      <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-4">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-bold tracking-[0.14em] text-[#F2F5F2]">🧾 STRUK TERBARU</span>
          <span className="text-[10px] text-[#5A625A]">· maksimal 12, klik simbol untuk buka chart</span>
        </div>
        {recent.length === 0 ? (
          <p className="mt-3 text-[11px] text-[#5A625A]">
            Belum ada struk terhitung. Scoreboard mengisi sendiri: begitu alert mengalir dan window 24 jam selesai
            (atau cron berjalan), struk direkonstruksi otomatis dan muncul di sini.
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            {recent.map((it) => (
              <div key={`${it.kind}-${it.id}`}>
                <div className="mb-1 flex items-center gap-2 text-[10px]">
                  <button
                    onClick={() => {
                      track("receipt_open", `tr@${it.symbol}`);
                      onOpen(it.symbol);
                    }}
                    className="rounded bg-[#1A1E1A] px-1.5 py-0.5 font-bold text-[#F2F5F2] hover:bg-[#96E75B] hover:text-[#070807] transition-colors"
                  >
                    {it.symbol}
                  </button>
                  <span className={it.kind === "pump" ? "text-[#E7C75B]" : it.side === "short" ? "text-[#F2555A]" : "text-[#96E75B]"}>
                    {it.kind === "pump" ? `PUMP +${it.risePct?.toFixed(1) ?? "?"}%` : it.side === "short" ? "WHALE SHORT" : "WHALE LONG"}
                  </span>
                  <span className="text-[#5A625A]">alert @ {it.refPrice}</span>
                  <span className="ml-auto text-[#5A625A]">{timeAgo(it.ts)}</span>
                </div>
                <Receipt kind={it.kind} id={it.id} symbol={it.symbol} price={it.refPrice} ts={it.ts} side={it.side} heightPx={56} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
