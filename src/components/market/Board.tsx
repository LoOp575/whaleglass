"use client";

import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { fmtPrice, fmtUsd, timeAgo } from "@/lib/market/format";
import { usePolling } from "./usePolling";

export interface BoardRow {
  s: string;
  p: number;
  ch: number;
  wl: number;
  cr: number;
  gap: number;
  oi: number;
  oiChg: number;
  wl24: number | null;
  ts: number;
}

export interface BoardMeta {
  updated: number | null;
  symbols: number;
  scanned: number;
  scannedWindowSec?: number;
  scans: number;
  errs: number;
  whaleMajorityLong: number;
  pumpThreshold: number;
  cooldownUntil: number | null;
  /** Timestamp snapshot scanner terbaru (detik). */
  newestTs: number | null;
  /** Median timestamp baris tampil — ukuran kesegaran board yang lebih jujur. */
  medianTs?: number | null;
  fresh15?: number;
  fresh60?: number;
}

interface Tape {
  ws: {
    connected: boolean;
    status: string;
    attempt: number;
    since: number;
    msgs: number;
    symbols: number;
    src: "ws" | "rest" | "off";
  };
  flow30: { buy: number; sell: number; net: number; count: number };
  prints: { symbol: string; t: number; side: "buy" | "sell"; usd: number | null; price: number }[];
  liqs: { symbol: string; t: number; side: "long" | "short"; usd: number | null; price: number }[];
}

const SRC_LABEL: Record<string, string> = {
  ws: "🟢 ws langsung",
  rest: "🟡 rest 58 koin",
  off: "🔴 offline (cooldown)",
};

type SortKey = "gap" | "wl" | "cr" | "ch" | "oi" | "s";

function SideBar({ pct, tone }: { pct: number; tone: "long" | "short" }) {
  const color = tone === "long" ? "bg-[#96E75B]" : "bg-[#F2555A]";
  return (
    <div className="flex items-center gap-2 min-w-[92px]">
      <div className="h-1.5 flex-1 rounded bg-[#1A1E1A] overflow-hidden">
        <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-[11px] tabular-nums text-[#C9CEC6] w-9 text-right">
        {pct.toFixed(0)}%
      </span>
    </div>
  );
}

function GapBadge({ gap, signed }: { gap: number; signed: number }) {
  const tone =
    gap >= 30
      ? "bg-[#F2555A]/15 text-[#F2555A] border-[#F2555A]/40"
      : gap >= 20
        ? "bg-[#E0A23A]/15 text-[#E0A23A] border-[#E0A23A]/40"
        : gap >= 10
          ? "bg-[#96E75B]/10 text-[#96E75B] border-[#96E75B]/30"
          : "bg-[#1A1E1A] text-[#8A928A] border-[#2A302A]";
  return (
    <span
      className={`inline-block rounded border px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${tone}`}
      title={`Selisih whale − crowd: ${signed >= 0 ? "+" : "−"}${gap.toFixed(1)} poin persen (${signed >= 0 ? "whale lebih long" : "crowd lebih long"})`}
    >
      {signed >= 0 ? "+" : "−"}
      {gap.toFixed(1)}
    </span>
  );
}

export default function Board({ onOpen }: { onOpen: (sym: string) => void }) {
  const [rows, setRows] = useState<BoardRow[]>([]);
  const [meta, setMeta] = useState<BoardMeta | null>(null);
  const [tape, setTape] = useState<Tape | null>(null);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortKey>("gap");
  const [updated, setUpdated] = useState<number>(0);
  const [loadState, setLoadState] = useState<"loading" | "ok" | "error">("loading");
  const [reloadKey, setReloadKey] = useState(0);

  usePolling(
    async (signal) => {
      try {
        const r = await fetch("/api/board", { cache: "no-store", signal });
        if (!r.ok) throw new Error(`board ${r.status}`);
        const d = await r.json();
        if (signal.aborted) return;
        setRows(d.rows || []);
        setMeta(d.meta || null);
        setUpdated(Date.now());
        setLoadState("ok");
      } catch {
        if (!signal.aborted) {
          setLoadState((prev) => (prev === "ok" ? prev : "error"));
        }
      }
    },
    15_000,
    [reloadKey]
  );

  usePolling(
    async (signal) => {
      try {
        const r = await fetch("/api/tape", { cache: "no-store", signal });
        if (!r.ok) return;
        const d = (await r.json()) as Tape;
        if (!signal.aborted) setTape(d);
      } catch {
        /* tape gagal sesaat tidak boleh mengosongkan board */
      }
    },
    10_000,
    [reloadKey]
  );

  const view = useMemo(() => {
    const f = rows.filter((r) => r.s.toLowerCase().includes(q.trim().toLowerCase()));
    const cmp: Record<SortKey, (a: BoardRow, b: BoardRow) => number> = {
      gap: (a, b) => b.gap - a.gap,
      wl: (a, b) => b.wl - a.wl,
      cr: (a, b) => b.cr - a.cr,
      ch: (a, b) => b.ch - a.ch,
      // Sort OI harus notional USD; jumlah koin mentah tidak dapat
      // dibandingkan lintas token dengan harga yang sangat berbeda.
      oi: (a, b) => b.oi * b.p - a.oi * a.p,
      s: (a, b) => a.s.localeCompare(b.s),
    };
    return [...f].sort(cmp[sort]).slice(0, 60);
  }, [rows, q, sort]);

  // Kesegaran board tidak boleh ditentukan satu snapshot paling baru.
  // Status aktif mensyaratkan scan terbaru <=5 menit dan median baris
  // tampil <=30 menit; label selalu menyebutkan umur median tersebut.
  const nowSec = Math.floor(Date.now() / 1000);
  const newestAgeSec =
    meta?.newestTs != null ? Math.max(0, nowSec - meta.newestTs) : null;
  const medianTs = meta?.medianTs ?? meta?.newestTs ?? null;
  const medianAgeSec = medianTs != null ? Math.max(0, nowSec - medianTs) : null;
  const freshness =
    newestAgeSec == null || medianAgeSec == null || medianTs == null
      ? { label: "Memanaskan scanner…", dot: "bg-[#5A625A]", pulse: false }
      : newestAgeSec <= 300 && medianAgeSec <= 1800
        ? { label: `AKTIF · median ${timeAgo(medianTs)}`, dot: "bg-[#96E75B]", pulse: true }
        : newestAgeSec <= 900
          ? { label: `TERLAMBAT · median ${timeAgo(medianTs)}`, dot: "bg-[#E0A23A]", pulse: false }
          : { label: `STALE · median ${timeAgo(medianTs)}`, dot: "bg-[#F2555A]", pulse: false };

  return (
    <div className="space-y-4">
      {/* cooldown notice */}
      {meta?.cooldownUntil && meta.cooldownUntil > Date.now() / 1000 && (
        <div className="rounded-lg border border-[#E0A23A]/40 bg-[#E0A23A]/10 p-3 text-xs text-[#E0A23A]">
          ⏳ Binance sedang cooldown rate-limit (IP dibanned sementara karena scanner terlalu agresif —
          pelajaran pertama dari membangun pipeline ini). Scanner otomatis lanjut setelah {new Date(meta.cooldownUntil * 1000).toLocaleTimeString("id-ID")}.
        </div>
      )}

      {/* meta strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {[
          { label: "TOKEN TERSCAN", val: meta ? `${meta.scanned}/${meta.symbols}` : "…", sub: "snapshot ≤60 mnt · USDT perpetual" },
          { label: "TOTAL SCAN", val: meta ? meta.scans.toLocaleString("id-ID") : "…", sub: "instance ini sejak jalan" },
          tape
            ? {
                label: "WHALE TAPE 30M",
                val: `${tape.flow30.net >= 0 ? "+" : "−"}${fmtUsd(Math.abs(tape.flow30.net))}`,
                sub: `${SRC_LABEL[tape.ws.src] ?? "…"} · ${tape.flow30.count} cetakan`,
              }
            : { label: "WHALE TAPE 30M", val: "…", sub: "websocket Binance" },
          { label: "WHALE MAJORITAS LONG", val: meta ? `${meta.whaleMajorityLong}` : "…", sub: `dari ${rows.length} token tampil` },
          { label: "DATA TERBARU", val: meta?.newestTs ? timeAgo(meta.newestTs).replace(" lalu", "") : "…", sub: medianTs ? `median baris ${timeAgo(medianTs)} · dicek ${updated ? timeAgo(Math.floor(updated / 1000)).replace(" lalu", "") : "…"}` : "snapshot scanner" },
        ].map((c) => (
          <div key={c.label} className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-3">
            <div className="text-[10px] tracking-[0.14em] text-[#8A928A]">{c.label}</div>
            <div
              className={`mt-1 text-xl font-bold tabular-nums ${
                c.label === "WHALE TAPE 30M"
                  ? (tape?.flow30.net ?? 0) >= 0
                    ? "text-[#96E75B]"
                    : "text-[#F2555A]"
                  : "text-[#F2F5F2]"
              }`}
            >
              {c.val}
            </div>
            <div className="text-[10px] text-[#7E887E]">{c.sub}</div>
          </div>
        ))}
      </div>

      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Cari token… (BTC, SOL, …)"
          aria-label="Cari token"
          className="w-56 bg-[#0E110E] border-[#2A302A] text-[#F2F5F2] placeholder:text-[#7E887E] font-mono text-sm"
        />
        <div className="flex items-center gap-1 text-[11px] text-[#8A928A]">
          URUT:
          {(["gap", "wl", "cr", "ch", "oi"] as SortKey[]).map((k) => (
            <button
              key={k}
              onClick={() => setSort(k)}
              aria-pressed={sort === k}
              className={`rounded px-2 py-2 border transition-colors ${
                sort === k
                  ? "border-[#96E75B]/50 text-[#96E75B] bg-[#96E75B]/10"
                  : "border-[#2A302A] text-[#8A928A] hover:text-[#C9CEC6]"
              }`}
            >
              {k === "gap" ? "GAP" : k === "wl" ? "WHALE" : k === "cr" ? "CROWD" : k === "ch" ? "24J" : "OI $"}
            </button>
          ))}
        </div>
        <span className="ml-auto flex items-center gap-1.5 text-[11px] text-[#8A928A]" role="status">
          <span className={`${freshness.pulse ? "wg-live-dot " : ""}inline-block w-1.5 h-1.5 rounded-full ${freshness.dot}`} />
          {freshness.label}
        </span>
      </div>

      {/* table */}
      <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] overflow-hidden">
        <div className="max-h-[540px] overflow-y-auto overflow-x-auto wg-scroll">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="sticky top-0 bg-[#0B0D0B] z-10">
              <tr className="text-left text-[10px] tracking-[0.12em] text-[#8A928A]">
                <th className="py-2.5 px-3 font-medium">TOKEN</th>
                <th className="py-2.5 px-3 font-medium text-right">HARGA</th>
                <th className="py-2.5 px-3 font-medium text-right">24J</th>
                <th className="py-2.5 px-3 font-medium">WHALE LONG</th>
                <th className="py-2.5 px-3 font-medium">CROWD LONG</th>
                <th className="py-2.5 px-3 font-medium">GAP (PP)</th>
                <th className="py-2.5 px-3 font-medium text-right hidden md:table-cell">OI Δ</th>
                <th className="py-2.5 px-3 font-medium text-right hidden lg:table-cell">SCAN</th>
              </tr>
            </thead>
            <tbody>
              {view.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[#8A928A] text-sm">
                    {loadState === "error" && rows.length === 0 ? (
                      <>
                        Gagal memuat board.{" "}
                        <button
                          type="button"
                          onClick={() => {
                            setLoadState("loading");
                            setReloadKey((k) => k + 1);
                          }}
                          className="underline text-[#96E75B] underline-offset-4"
                        >
                          Coba lagi
                        </button>
                      </>
                    ) : loadState === "loading" && rows.length === 0 ? (
                      "Memuat board…"
                    ) : rows.length === 0 ? (
                      "Scanner sedang menyapu pasar pertama kali… (±2 menit)"
                    ) : (
                      "Tidak ada token yang cocok."
                    )}
                  </td>
                </tr>
              )}
              {view.map((r) => (
                <tr
                  key={r.s}
                  onClick={() => onOpen(r.s)}
                  className="border-t border-[#1A1E1A] hover:bg-[#141814] cursor-pointer transition-colors"
                >
                  <td className="py-2.5 px-3 font-semibold text-[#F2F5F2] font-mono">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpen(r.s);
                      }}
                      className="font-semibold underline-offset-4 hover:text-[#96E75B] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#96E75B]"
                      aria-label={`Buka token ${r.s}`}
                    >
                      {r.s}
                    </button>
                    <div className="mt-0.5 block text-[10px] font-normal text-[#7E887E] lg:hidden">
                      scan {timeAgo(r.ts)}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-[#C9CEC6]">{fmtPrice(r.p)}</td>
                  <td className={`py-2.5 px-3 text-right tabular-nums ${r.ch >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>
                    {r.ch >= 0 ? "+" : ""}
                    {r.ch.toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-3"><SideBar pct={r.wl} tone={r.wl >= 50 ? "long" : "short"} /></td>
                  <td className="py-2.5 px-3"><SideBar pct={r.cr} tone={r.cr >= 50 ? "long" : "short"} /></td>
                  <td className="py-2.5 px-3"><GapBadge gap={r.gap} signed={r.wl - r.cr} /></td>
                  <td className={`py-2.5 px-3 text-right tabular-nums hidden md:table-cell ${r.oiChg >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>
                    {r.oiChg >= 0 ? "+" : ""}
                    {r.oiChg.toFixed(2)}%
                  </td>
                  <td className="py-2.5 px-3 text-right text-[11px] text-[#7E887E] hidden lg:table-cell">
                    {timeAgo(r.ts).replace(" lalu", "")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 text-[11px] text-[#7E887E]">
        <Badge variant="outline" className="border-[#2A302A] text-[#8A928A]">Whale = posisi top-trader (proxy publik Binance)</Badge>
        <Badge variant="outline" className="border-[#2A302A] text-[#8A928A]">Crowd = seluruh akun</Badge>
        <Badge variant="outline" className="border-[#2A302A] text-[#8A928A]">Gap = whale − crowd (poin persen, + = whale lebih long)</Badge>
        <Badge variant="outline" className="border-[#2A302A] text-[#8A928A]">Data edukasi, bukan saran finansial</Badge>
      </div>
    </div>
  );
}
