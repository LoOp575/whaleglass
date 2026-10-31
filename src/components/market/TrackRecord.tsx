"use client";

/**
 * TrackRecord — scoreboard publik WhaleGlass: "setiap alert punya struk 🧾".
 * Agregat win rate / median puncak / median waktu menuju ambang dari struk
 * yang sudah resolved (window 7 hari), plus daftar struk terbaru yang bisa
 * diverifikasi siapa pun. Semua angka dihitung dari kline asli Binance —
 * alert yang gagal tetap tampil (transparansi = kredibilitas).
 */

import { useEffect, useState } from "react";
import Receipt, { type ReceiptData } from "./Receipt";
import { timeAgo } from "@/lib/market/format";
import { track } from "./usePro";
import { usePolling } from "./usePolling";

interface GroupStat {
  total: number;
  eligible?: number;
  resolved?: number;
  unresolved?: number;
  resolvedRate?: number | null;
  wins: number;
  winRate: number;
  medPeakPct: number | null;
  medMaePct?: number | null;
  medFinalPct?: number | null;
  positiveFinalRate?: number | null;
  targetFirst?: number;
  targetFirstRate?: number | null;
  medWinHours: number | null;
  best: { symbol: string; ts: number; pct: number } | null;
  worst: { symbol: string; ts: number; pct: number } | null;
}

interface Scoreboard {
  windowDays: number;
  generatedAt: number;
  groups: {
    pump: GroupStat;
    pump_gate: GroupStat;
    pump_rate: GroupStat;
    pump_rate_v2?: GroupStat;
    pump_gate2?: GroupStat;
    whale_long: GroupStat;
    whale_short: GroupStat;
  };
  byType?: Record<string, GroupStat>;
  eligibleTotal?: number;
  resolvedTotal: number;
  unresolvedTotal?: number;
}

interface RecentItem {
  kind: "pump" | "whale";
  id: string;
  symbol: string;
  side: string;
  ts: number;
  refPrice: number;
  risePct?: number;
  source?: string;
  type?: string;
  receipt?: ReceiptData | null;
}

/** Interval kepercayaan Wilson 95% untuk proporsi wins/n. */
function wilson(wins: number, n: number): [number, number] | null {
  if (n <= 0) return null;
  const z = 1.96;
  const phat = wins / n;
  const denom = 1 + (z * z) / n;
  const center = (phat + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((phat * (1 - phat)) / n + (z * z) / (4 * n * n))) / denom;
  return [Math.max(0, (center - half) * 100), Math.min(100, (center + half) * 100)];
}

const GROUP_META: Record<string, { label: string; accent: string; desc: string }> = {
  pump: {
    label: "PUMP CATCHER",
    accent: "#E7C75B",
    desc: "Sinyal pump ≥3% dari low 24 jam · target tersentuh bila +5% dari harga sinyal tercapai dalam 24 jam",
  },
  pump_gate: {
    label: "PUMP GATE 🧪",
    accent: "#F2F5F2",
    desc: "Eksperimen: pump ≥2% tapi hanya koin lolos gate (vol 24j ≥ $1M + umur ≥ 10 hari) · target +5% dalam 24 jam",
  },
  pump_gate2: {
    label: "PUMP GATE FLOW 🧪",
    accent: "#F0A85B",
    desc: "Lintasan baru: spike jual ≥3× median + MFI<30 → pembeli menyerap ≥60% dalam ≤45 menit + close berbalik (anti-chase +1%) · target +5% dalam 24 jam",
  },
  pump_rate: {
    label: "PUMP RATE V1 ⚡",
    accent: "#96E75B",
    desc: "Eksperimen MFI+volume: MFI<30 → 2 candle senyap → candle bakar ≥+1.5% (vol ≥2× MA20) · target +5% dalam 24 jam",
  },
  pump_rate_v2: {
    label: "PUMP RATE V2 🧪",
    accent: "#7DD7FC",
    desc: "Duel baru: MFI trough/recovery → base 45m prior-only → breakout ATR + taker-buy + skor kualitas ≥55 · target +5% dalam 24 jam",
  },
  whale_long: {
    label: "ALERT LONG",
    accent: "#96E75B",
    desc: "Alert searah long (flip/add/flow/print/ekstrem) · target +3% tersentuh dalam 24 jam",
  },
  whale_short: {
    label: "ALERT SHORT",
    accent: "#F2555A",
    desc: "Alert searah short (flip/cut/flow/print jual/ekstrem) · target −3% tersentuh dalam 24 jam",
  },
};

function GroupCard({ g, meta }: { g: GroupStat; meta: { label: string; accent: string; desc: string } }) {
  const n = g.resolved ?? g.total;
  const ci = wilson(g.wins, n);
  const lowSample = n > 0 && n < 30;
  return (
    <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-4">
      <div className="flex items-center gap-2">
        <span className="text-[11px] font-bold tracking-[0.14em]" style={{ color: meta.accent }}>
          {meta.label}
        </span>
        <span className="ml-auto text-[10px] text-[#7E887E]">
          {n}{g.eligible != null ? `/${g.eligible}` : ""} eligible resolved
        </span>
      </div>
      <div className="mt-3 flex items-end gap-2">
        <span className="text-4xl font-bold tabular-nums leading-none" style={{ color: meta.accent }}>
          {n ? `${g.winRate.toFixed(0)}%` : "—"}
        </span>
        <span className="pb-0.5 text-[10px] text-[#8A928A]">
          sentuh target{n ? ` · ${g.wins}/${n} resolved` : ""}
          {ci ? ` · KI95% ${ci[0].toFixed(0)}–${ci[1].toFixed(0)}%` : ""}
        </span>
      </div>
      {(g.unresolved ?? 0) > 0 && (
        <div className="mt-2 block rounded border border-[#5A4A22] bg-[#17130A] px-2 py-1 text-[10px] text-[#D8C48A]">
          ⚠ {g.unresolved} sinyal eligible belum resolved — persentase di atas hanya dari {n} receipt resolved.
        </div>
      )}
      {lowSample && (
        <div className="mt-2 inline-block rounded border border-[#E0A23A]/40 bg-[#E0A23A]/10 px-2 py-0.5 text-[10px] font-semibold text-[#E0A23A]">
          Sampel kecil (n={n}) — belum konklusif
        </div>
      )}
      <p className="mt-2 text-[10px] leading-relaxed text-[#7E887E]">{meta.desc}</p>
      <div className="mt-3 grid grid-cols-2 gap-2 text-[10px]">
        <div className="rounded border border-[#1E231E] bg-[#0B0D0B] px-2 py-1.5">
          <div className="text-[#7E887E]">median puncak searah</div>
          <div className="tabular-nums font-bold text-[#F2F5F2]">
            {g.medPeakPct != null ? `${g.medPeakPct >= 0 ? "+" : ""}${g.medPeakPct.toFixed(1)}%` : "—"}
          </div>
        </div>
        <div className="rounded border border-[#1E231E] bg-[#0B0D0B] px-2 py-1.5">
          <div className="text-[#7E887E]">median lawan arah</div>
          <div className="tabular-nums font-bold text-[#F2555A]">
            {g.medMaePct != null ? `-${g.medMaePct.toFixed(1)}%` : "—"}
          </div>
        </div>
        <div className="rounded border border-[#1E231E] bg-[#0B0D0B] px-2 py-1.5">
          <div className="text-[#7E887E]">median akhir 24j</div>
          <div className="tabular-nums font-bold text-[#F2F5F2]">
            {g.medFinalPct != null ? `${g.medFinalPct >= 0 ? "+" : ""}${g.medFinalPct.toFixed(1)}%` : "—"}
          </div>
        </div>
        <div className="rounded border border-[#1E231E] bg-[#0B0D0B] px-2 py-1.5">
          <div className="text-[#7E887E]">median ke target</div>
          <div className="tabular-nums font-bold text-[#F2F5F2]">{g.medWinHours != null ? `${g.medWinHours} jam` : "—"}</div>
        </div>
        <div className="rounded border border-[#1E231E] bg-[#0B0D0B] px-2 py-1.5">
          <div className="text-[#7E887E]">puncak terbaik</div>
          <div className="tabular-nums font-bold text-[#96E75B]">
            {g.best ? `${g.best.symbol.replace("USDT", "")} ${g.best.pct >= 0 ? "+" : ""}${g.best.pct.toFixed(1)}%` : "—"}
          </div>
        </div>
        <div className="rounded border border-[#1E231E] bg-[#0B0D0B] px-2 py-1.5">
          <div className="text-[#7E887E]">puncak searah terendah</div>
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
    track("pricing_view", "track-record");
  }, []);

  usePolling(async (signal) => {
    try {
      const r = await fetch("/api/track-record", { cache: "no-store", signal });
      if (!r.ok) throw new Error(`track-record ${r.status}`);
      const d = await r.json();
      if (signal.aborted) return;
      setErr(false);
      setSb(d.scoreboard ?? null);
      setRecent(d.recent ?? []);
    } catch {
      if (!signal.aborted) setErr(true);
    }
  }, 30_000);

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-4">
        <p className="text-sm text-[#C9CEC6] leading-relaxed">
          <b className="text-[#E7C75B]">Setiap alert punya struk.</b> Setelah alert/pump keluar, sistem merekonstruksi
          harga dari kline 5m Binance selama window 24 jam: puncak tertinggi, terendah, dan apakah ambang target
          tersentuh. Angka di bawah murni dari kline asli — <b>alert yang tidak mencapai target tetap tampil</b>, tidak ada
          cherry-picking. Struk individual bisa dibuka dari ikon 🧾 di Pump Catcher &amp; panel alert.
        </p>
        <div className="mt-2 text-[11px] text-[#7E887E]">
          Window {sb?.windowDays ?? 7} hari · {sb?.resolvedTotal ?? 0}
          {sb?.eligibleTotal != null ? `/${sb.eligibleTotal}` : ""} eligible resolved
          {sb?.unresolvedTotal ? ` · ${sb.unresolvedTotal} menunggu receipt` : ""} · scoreboard backfill
          bertahap via cron · auto-refresh 30 dtk
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
        {sb ? (
          <>
            <GroupCard g={sb.groups.pump} meta={GROUP_META.pump} />
            <GroupCard g={sb.groups.pump_gate} meta={GROUP_META.pump_gate} />
            {sb.groups.pump_gate2 && (sb.groups.pump_gate2.eligible ?? sb.groups.pump_gate2.total) > 0 && (
              <GroupCard g={sb.groups.pump_gate2} meta={GROUP_META.pump_gate2} />
            )}
            <GroupCard g={sb.groups.pump_rate} meta={GROUP_META.pump_rate} />
            {sb.groups.pump_rate_v2 && (
              <GroupCard g={sb.groups.pump_rate_v2} meta={GROUP_META.pump_rate_v2} />
            )}
            <GroupCard g={sb.groups.whale_long} meta={GROUP_META.whale_long} />
            <GroupCard g={sb.groups.whale_short} meta={GROUP_META.whale_short} />
          </>
        ) : (
          <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-4 text-sm text-[#8A928A] md:col-span-4">
            {err ? "Gagal memuat scoreboard — coba lagi sebentar." : "memuat scoreboard…"}
          </div>
        )}
      </div>

      {sb?.byType && Object.keys(sb.byType).length > 0 && (
        <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold tracking-[0.14em] text-[#F2F5F2]">
              RINCIAN PER TIPE ALERT
            </span>
            <span className="text-[10px] text-[#7E887E]">
              sampel kecil belum cukup untuk klaim akurasi
            </span>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[11px]">
              <thead className="text-[#7E887E]">
                <tr>
                  <th className="py-1 pr-3 font-medium">Tipe</th>
                  <th className="py-1 pr-3 font-medium">Eligible</th>
                  <th className="py-1 pr-3 font-medium">Resolved</th>
                  <th className="py-1 pr-3 font-medium">Belum</th>
                  <th className="py-1 pr-3 font-medium">Sentuh target</th>
                  <th className="py-1 pr-3 font-medium">Median akhir</th>
                  <th className="py-1 pr-3 font-medium">Median lawan</th>
                  <th className="py-1 font-medium">Target dulu</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(sb.byType)
                  .sort(([, a], [, b]) => (b.resolved ?? b.total) - (a.resolved ?? a.total))
                  .map(([key, g]) => (
                    <tr key={key} className="border-t border-[#1E231E] text-[#C9CEC6]">
                      <td className="py-2 pr-3 font-mono">{key}</td>
                      <td className="py-2 pr-3 tabular-nums">{g.eligible ?? g.resolved ?? g.total}</td>
                      <td className="py-2 pr-3 tabular-nums">{g.resolved ?? g.total}</td>
                      <td className="py-2 pr-3 tabular-nums">{g.unresolved ?? 0}</td>
                      <td className="py-2 pr-3 tabular-nums">{g.winRate.toFixed(1)}%</td>
                      <td className="py-2 pr-3 tabular-nums">
                        {g.medFinalPct != null ? `${g.medFinalPct >= 0 ? "+" : ""}${g.medFinalPct.toFixed(1)}%` : "—"}
                      </td>
                      <td className="py-2 pr-3 tabular-nums">
                        {g.medMaePct != null ? `-${g.medMaePct.toFixed(1)}%` : "—"}
                      </td>
                      <td className="py-2 tabular-nums">
                        {g.targetFirstRate != null ? `${g.targetFirstRate.toFixed(1)}%` : "—"}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-4">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-bold tracking-[0.14em] text-[#F2F5F2]">🧾 STRUK TERBARU</span>
          <span className="text-[10px] text-[#7E887E]">· maksimal 12, klik simbol untuk buka chart</span>
        </div>
        {recent.length === 0 ? (
          <p className="mt-3 text-[11px] text-[#7E887E]">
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
                    {it.kind === "pump"
                      ? `${it.source === "rate2" ? "PUMP RATE V2" : it.source === "rate" ? "PUMP RATE V1" : it.source === "gate2" ? "PUMP GATE FLOW" : it.source === "gate" ? "PUMP GATE" : "PUMP CATCHER"} +${it.risePct?.toFixed(1) ?? "?"}%`
                      : `${(it.type ?? "alert").replaceAll("_", " ").toUpperCase()} · ${it.side === "short" ? "SHORT" : "LONG"}`}
                  </span>
                  <span className="text-[#7E887E]">alert @ {it.refPrice}</span>
                  <span className="ml-auto text-[#7E887E]">{timeAgo(it.ts)}</span>
                </div>
                <Receipt kind={it.kind} id={it.id} symbol={it.symbol} price={it.refPrice} ts={it.ts} side={it.side} heightPx={56} prefetched={it.receipt ?? null} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
