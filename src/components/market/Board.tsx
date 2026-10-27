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
  oiUsd?: number;
  oiChg: number;
  wl24: number | null;
  cr24?: number | null;
  wlDelta24?: number | null;
  crDelta24?: number | null;
  whaleRatio?: number | null;
  crowdRatio?: number | null;
  crowdRatioDelta24?: number | null;
  fundingRate?: number | null;
  fundingApr?: number | null;
  fundingIntervalHours?: number | null;
  nextFundingTime?: number | null;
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
  crowdMedianLong?: number | null;
  whaleMedianLong?: number | null;
  crowdMajorityLong?: number;
  wl24Covered?: number;
  fundingCovered?: number;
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

type SortKey =
  | "gap"
  | "wl"
  | "wlShort"
  | "cr"
  | "crShort"
  | "consensus"
  | "changed24"
  | "ch"
  | "chLosers"
  | "oi"
  | "funding"
  | "s";

const RANK_OPTIONS: { id: SortKey; label: string }[] = [
  { id: "gap", label: "Gap terbesar" },
  { id: "wl", label: "Whale paling long" },
  { id: "wlShort", label: "Whale paling short" },
  { id: "cr", label: "Crowd paling long" },
  { id: "crShort", label: "Crowd paling short" },
  { id: "consensus", label: "Konsensus long" },
  { id: "changed24", label: "Berubah 24j" },
  { id: "ch", label: "Gainers 24j" },
  { id: "chLosers", label: "Losers 24j" },
  { id: "oi", label: "OI USD" },
  { id: "funding", label: "Funding ekstrem" },
];

function SideBar({ pct }: { pct: number }) {
  const safePct = Math.max(0, Math.min(100, pct));
  return (
    <div className="flex min-w-[112px] items-center gap-2" title={`${safePct.toFixed(1)}% long · ${(100 - safePct).toFixed(1)}% short`}>
      <div className="relative flex h-2 flex-1 overflow-hidden rounded-full bg-[#F2555A]">
        <div className="h-full bg-[#96E75B]" style={{ width: `${safePct}%` }} />
        <span className="absolute left-1/2 top-0 h-full w-px bg-[#070807]/80" aria-hidden="true" />
      </div>
      <span className="w-9 text-right text-[11px] tabular-nums text-[#C9CEC6]">
        {safePct.toFixed(0)}%
      </span>
    </div>
  );
}

function median(values: number[]): number | null {
  const clean = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!clean.length) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
}

function oiWeight(row: BoardRow): number {
  const value = row.oiUsd ?? row.oi * row.p;
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function weightedLong(rows: BoardRow[], key: "wl" | "cr"): number | null {
  let numerator = 0;
  let denominator = 0;
  for (const row of rows) {
    const weight = oiWeight(row);
    if (!weight) continue;
    numerator += weight * row[key];
    denominator += weight;
  }
  return denominator ? numerator / denominator : null;
}

function MarketPositionBar({
  label,
  pct,
  detail,
}: {
  label: string;
  pct: number | null;
  detail: string;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[10px] font-semibold tracking-[0.16em] text-[#8A928A]">{label}</span>
        <span className="text-lg font-bold tabular-nums text-[#F2F5F2]">
          {pct === null ? "…" : `${pct.toFixed(1)}% long`}
        </span>
      </div>
      <div className="relative mt-1.5 flex h-3 overflow-hidden rounded-full bg-[#F2555A]" aria-hidden="true">
        <div className="h-full bg-[#96E75B] transition-[width] duration-500" style={{ width: `${pct ?? 50}%` }} />
        <span className="absolute left-1/2 top-0 h-full w-px bg-[#070807]" />
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-[#7E887E]">
        <span>{detail}</span>
        <span>{pct === null ? "memuat" : `${(100 - pct).toFixed(1)}% short`}</span>
      </div>
    </div>
  );
}

function Delta({ value, suffix = " pp" }: { value?: number | null; suffix?: string }) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return <span className="text-[#5A625A]">—</span>;
  }
  return (
    <span className={value > 0 ? "text-[#96E75B]" : value < 0 ? "text-[#F2555A]" : "text-[#8A928A]"}>
      {value > 0 ? "▲ +" : value < 0 ? "▼ " : ""}
      {value.toFixed(Math.abs(value) < 1 ? 2 : 1)}
      {suffix}
    </span>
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
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(60);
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

  const allView = useMemo(() => {
    const f = rows.filter((r) => r.s.toLowerCase().includes(q.trim().toLowerCase()));
    const fundingAbs = (r: BoardRow) => Math.abs(r.fundingRate ?? 0);
    const changed = (r: BoardRow) => Math.max(Math.abs(r.wlDelta24 ?? 0), Math.abs(r.crDelta24 ?? 0));
    const cmp: Record<SortKey, (a: BoardRow, b: BoardRow) => number> = {
      gap: (a, b) => b.gap - a.gap,
      wl: (a, b) => b.wl - a.wl,
      wlShort: (a, b) => a.wl - b.wl,
      cr: (a, b) => b.cr - a.cr,
      crShort: (a, b) => a.cr - b.cr,
      consensus: (a, b) => Math.min(b.wl, b.cr) - Math.min(a.wl, a.cr),
      changed24: (a, b) => changed(b) - changed(a),
      ch: (a, b) => b.ch - a.ch,
      chLosers: (a, b) => a.ch - b.ch,
      // Sort OI harus notional USD; jumlah koin mentah tidak dapat
      // dibandingkan lintas token dengan harga yang sangat berbeda.
      oi: (a, b) => (b.oiUsd ?? b.oi * b.p) - (a.oiUsd ?? a.oi * a.p),
      funding: (a, b) => fundingAbs(b) - fundingAbs(a),
      s: (a, b) => a.s.localeCompare(b.s),
    };
    return [...f].sort(cmp[sort]);
  }, [rows, q, sort]);
  const pageCount = Math.max(1, Math.ceil(allView.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const view = allView.slice(safePage * pageSize, safePage * pageSize + pageSize);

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

  // Agregat gaya "semua token" di PumpGlass, tetapi diberi label jujur:
  // Binance publik tidak memberi jumlah posisi kohort, jadi ini proxy
  // persentase long per token yang ditimbang open interest USD.
  const whaleWeightedLong = weightedLong(rows, "wl");
  const crowdWeightedLong = weightedLong(rows, "cr");
  const aggregateGap =
    whaleWeightedLong !== null && crowdWeightedLong !== null
      ? whaleWeightedLong - crowdWeightedLong
      : null;
  const whaleMedianLong = meta?.whaleMedianLong ?? median(rows.map((r) => r.wl));
  const crowdMedianLong = meta?.crowdMedianLong ?? median(rows.map((r) => r.cr));
  const whaleMajorityLong = meta?.whaleMajorityLong ?? rows.filter((r) => r.wl > 50).length;
  const crowdMajorityLong = meta?.crowdMajorityLong ?? rows.filter((r) => r.cr > 50).length;
  const totalOiUsd = rows.reduce((sum, row) => sum + oiWeight(row), 0);
  const leaderGap = rows.reduce<BoardRow | null>((best, row) => (!best || row.gap > best.gap ? row : best), null);
  const leaderWhaleLong = rows.reduce<BoardRow | null>((best, row) => (!best || row.wl > best.wl ? row : best), null);
  const leaderWhaleShort = rows.reduce<BoardRow | null>((best, row) => (!best || row.wl < best.wl ? row : best), null);
  const leaderChanged = rows.reduce<BoardRow | null>((best, row) => {
    const score = Math.max(Math.abs(row.wlDelta24 ?? 0), Math.abs(row.crDelta24 ?? 0));
    const bestScore = best ? Math.max(Math.abs(best.wlDelta24 ?? 0), Math.abs(best.crDelta24 ?? 0)) : -1;
    return score > bestScore ? row : best;
  }, null);
  const leaderFunding = rows.reduce<BoardRow | null>((best, row) => {
    const score = Math.abs(row.fundingRate ?? 0);
    const bestScore = Math.abs(best?.fundingRate ?? 0);
    return !best || score > bestScore ? row : best;
  }, null);
  const tokenExamples = rows.length
    ? [...rows].sort((a, b) => oiWeight(b) - oiWeight(a)).slice(0, 3).map((r) => r.s)
    : ["BTCUSDT", "ETHUSDT", "SOLUSDT"];
  const leaderCards: {
    sort: SortKey;
    label: string;
    row: BoardRow | null;
    metric: (row: BoardRow) => string;
  }[] = [
    {
      sort: "gap",
      label: "Gap terbesar",
      row: leaderGap,
      metric: (row) => `${row.wl >= row.cr ? "+" : "−"}${row.gap.toFixed(1)} pp`,
    },
    {
      sort: "wl",
      label: "Whale paling long",
      row: leaderWhaleLong,
      metric: (row) => `${row.wl.toFixed(1)}% long`,
    },
    {
      sort: "wlShort",
      label: "Whale paling short",
      row: leaderWhaleShort,
      metric: (row) => `${(100 - row.wl).toFixed(1)}% short`,
    },
    {
      sort: "changed24",
      label: "Paling berubah 24j",
      row: leaderChanged,
      metric: (row) => `${Math.max(Math.abs(row.wlDelta24 ?? 0), Math.abs(row.crDelta24 ?? 0)).toFixed(1)} pp`,
    },
    {
      sort: "funding",
      label: "Funding ekstrem",
      row: leaderFunding,
      metric: (row) => (row.fundingRate == null ? "—" : `${row.fundingRate >= 0 ? "+" : ""}${(row.fundingRate * 100).toFixed(4)}%`),
    },
  ];

  const openTypedToken = () => {
    const raw = q.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!raw) return;
    const typedSymbol = raw.endsWith("USDT") ? raw : `${raw}USDT`;
    if (/^[A-Z0-9]{5,24}$/.test(typedSymbol)) onOpen(typedSymbol);
  };

  return (
    <div className="space-y-4">
      {/* cooldown notice */}
      {meta?.cooldownUntil && meta.cooldownUntil > Date.now() / 1000 && (
        <div className="rounded-lg border border-[#E0A23A]/40 bg-[#E0A23A]/10 p-3 text-xs text-[#E0A23A]">
          ⏳ Binance sedang cooldown rate-limit (IP dibanned sementara karena scanner terlalu agresif —
          pelajaran pertama dari membangun pipeline ini). Scanner otomatis lanjut setelah {new Date(meta.cooldownUntil * 1000).toLocaleTimeString("id-ID")}.
        </div>
      )}

      {/* PumpGlass menaruh konteks pasar dan pencarian file token sebelum
          tabel. Susunan yang sama dipakai di sini, tetapi agregatnya jelas
          dilabeli proxy karena sumber publik tidak membuka posisi kohort. */}
      <section className="overflow-hidden rounded-2xl border border-[#2A302A] bg-[#0B0D0B] shadow-[0_18px_60px_rgba(0,0,0,0.28)]">
        <div className="grid lg:grid-cols-[1.08fr_0.92fr]">
          <div className="relative p-5 sm:p-7">
            <div className="pointer-events-none absolute -left-20 -top-24 h-64 w-64 rounded-full bg-[#96E75B]/10 blur-3xl" aria-hidden="true" />
            <div className="relative">
              <div className="flex flex-wrap items-center gap-2 text-[10px] font-semibold tracking-[0.18em] text-[#96E75B]">
                <span>BINANCE USDT-M · SMART MONEY TRACKER</span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#2A302A] px-2 py-1 tracking-normal text-[#8A928A]" role="status">
                  <span className={`${freshness.pulse ? "wg-live-dot " : ""}inline-block h-1.5 w-1.5 rounded-full ${freshness.dot}`} />
                  {freshness.label}
                </span>
              </div>
              <h1 className="mt-4 max-w-xl font-sans text-4xl font-black leading-[0.98] tracking-tight text-[#F2F5F2] sm:text-5xl">
                Whale vs crowd, <span className="text-[#96E75B]">langsung kelihatan.</span>
              </h1>
              <p className="mt-3 max-w-2xl font-sans text-sm leading-6 text-[#A8B0A8] sm:text-base">
                Bandingkan posisi long top-trader dan seluruh akun di semua perpetual Binance, lalu buka file token untuk melihat chart, OI, funding, CVD, dan riwayat posisinya.
              </p>

              <form
                className="mt-6"
                onSubmit={(e) => {
                  e.preventDefault();
                  openTypedToken();
                }}
              >
                <label htmlFor="board-token-search" className="text-[10px] font-semibold tracking-[0.16em] text-[#8A928A]">
                  BUKA FILE TOKEN / Saring PAPAN
                </label>
                <div className="mt-2 flex max-w-xl gap-2">
                  <Input
                    id="board-token-search"
                    value={q}
                    onChange={(e) => {
                      setQ(e.target.value.toUpperCase());
                      setPage(0);
                    }}
                    placeholder="BTC, SOL, atau BTCUSDT…"
                    aria-label="Cari atau buka token"
                    className="h-12 flex-1 border-[#3A423A] bg-[#070807] font-mono text-base uppercase text-[#F2F5F2] placeholder:text-[#647064]"
                  />
                  <button
                    type="submit"
                    className="h-12 flex-none rounded-lg bg-[#96E75B] px-5 font-sans text-sm font-black text-[#071007] transition hover:bg-[#B2F27E] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#96E75B]"
                  >
                    Buka →
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-[#7E887E]">
                  <span>Coba:</span>
                  {tokenExamples.map((example) => (
                    <button
                      key={example}
                      type="button"
                      onClick={() => onOpen(example)}
                      className="rounded border border-[#2A302A] px-2 py-1 font-mono text-[#C9CEC6] transition hover:border-[#96E75B]/50 hover:text-[#96E75B]"
                    >
                      {example}
                    </button>
                  ))}
                </div>
              </form>

              <dl className="mt-6 grid grid-cols-2 gap-3 font-sans sm:grid-cols-4">
                {[
                  { label: "Token terscan", value: meta ? `${meta.scanned}/${meta.symbols}` : "…", sub: "snapshot ≤60 menit" },
                  { label: "OI terscan", value: rows.length ? fmtUsd(totalOiUsd) : "…", sub: "proxy tertimbang OI" },
                  { label: "Whale tape 30m", value: tape ? `${tape.flow30.net >= 0 ? "+" : "−"}${fmtUsd(Math.abs(tape.flow30.net))}` : "…", sub: tape ? `${SRC_LABEL[tape.ws.src] ?? "…"} · ${tape.flow30.count} cetakan` : "memuat tape" },
                  { label: "Data terbaru", value: meta?.newestTs ? timeAgo(meta.newestTs).replace(" lalu", "") : "…", sub: medianTs ? `median ${timeAgo(medianTs)}` : "snapshot scanner" },
                ].map((item) => (
                  <div key={item.label} className="border-l border-[#2A302A] pl-3">
                    <dt className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#7E887E]">{item.label}</dt>
                    <dd className="mt-1 truncate font-mono text-base font-bold text-[#F2F5F2]">{item.value}</dd>
                    <dd className="truncate text-[10px] text-[#7E887E]">{item.sub}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>

          <aside className="border-t border-[#2A302A] bg-[#0E110E] p-5 sm:p-7 lg:border-l lg:border-t-0" aria-label="Ringkasan posisi semua token terscan">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[10px] font-semibold tracking-[0.18em] text-[#8A928A]">SEMUA TOKEN TERSCAN</div>
                <div className="mt-1 font-sans text-xl font-black text-[#F2F5F2]">Posisi pasar saat ini</div>
              </div>
              <span className="rounded-full border border-[#96E75B]/30 bg-[#96E75B]/10 px-2.5 py-1 text-[10px] font-semibold text-[#96E75B]">PROXY OI</span>
            </div>

            <div className="mt-6 space-y-5">
              <MarketPositionBar
                label="WHALE / TOP-TRADER LONG"
                pct={whaleWeightedLong}
                detail={`median token ${whaleMedianLong === null ? "…" : `${whaleMedianLong.toFixed(1)}%`}`}
              />
              <MarketPositionBar
                label="CROWD LONG"
                pct={crowdWeightedLong}
                detail={`median token ${crowdMedianLong === null ? "…" : `${crowdMedianLong.toFixed(1)}%`}`}
              />
            </div>

            <div className="mt-6 grid grid-cols-3 gap-3 border-t border-[#2A302A] pt-4 text-center">
              <div>
                <div className={`font-mono text-xl font-black ${aggregateGap !== null && aggregateGap < 0 ? "text-[#F2555A]" : "text-[#96E75B]"}`}>
                  {aggregateGap === null ? "…" : `${aggregateGap >= 0 ? "+" : "−"}${Math.abs(aggregateGap).toFixed(1)}`}
                </div>
                <div className="mt-0.5 text-[9px] uppercase tracking-[0.12em] text-[#7E887E]">Gap pp</div>
              </div>
              <div>
                <div className="font-mono text-xl font-black text-[#F2F5F2]">{rows.length ? whaleMajorityLong : "…"}</div>
                <div className="mt-0.5 text-[9px] uppercase tracking-[0.12em] text-[#7E887E]">Whale &gt;50% long</div>
              </div>
              <div>
                <div className="font-mono text-xl font-black text-[#F2F5F2]">{rows.length ? crowdMajorityLong : "…"}</div>
                <div className="mt-0.5 text-[9px] uppercase tracking-[0.12em] text-[#7E887E]">Crowd &gt;50% long</div>
              </div>
            </div>
            <p className="mt-4 font-sans text-[11px] leading-5 text-[#7E887E]">
              {aggregateGap === null
                ? "Menunggu snapshot scanner…"
                : aggregateGap >= 0
                  ? "Secara agregat tertimbang OI, whale saat ini lebih long daripada crowd."
                  : "Secara agregat tertimbang OI, crowd saat ini lebih long daripada whale."}{" "}
              Ini bukan hitungan posisi atau PnL kohort—Binance publik tidak menerbitkannya.
            </p>
          </aside>
        </div>
      </section>

      <section className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-5" aria-label="Sorotan papan smart money">
        {leaderCards.map((card) => (
          <button
            key={card.sort}
            type="button"
            onClick={() => {
              setSort(card.sort);
              setPage(0);
            }}
            aria-pressed={sort === card.sort}
            className={`rounded-xl border p-3 text-left transition ${
              sort === card.sort
                ? "border-[#96E75B]/60 bg-[#96E75B]/10"
                : "border-[#2A302A] bg-[#0E110E] hover:border-[#465046]"
            }`}
          >
            <span className="block text-[9px] font-semibold uppercase tracking-[0.14em] text-[#7E887E]">{card.label}</span>
            <span className="mt-1.5 block truncate font-mono text-base font-black text-[#F2F5F2]">{card.row?.s ?? "Memuat…"}</span>
            <span className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-[#96E75B]">
              <span className="tabular-nums">{card.row ? card.metric(card.row) : "…"}</span>
              <span aria-hidden="true">↗</span>
            </span>
          </button>
        ))}
      </section>

      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center gap-1 text-[11px] text-[#8A928A]">
          <span className="mr-1 font-semibold tracking-[0.12em]">PERINGKAT</span>
          {RANK_OPTIONS.map((option) => (
            <button
              key={option.id}
              onClick={() => {
                setSort(option.id);
                setPage(0);
              }}
              aria-pressed={sort === option.id}
              className={`rounded-full px-2.5 py-2 border transition-colors ${
                sort === option.id
                  ? "border-[#96E75B]/60 text-[#96E75B] bg-[#96E75B]/10"
                  : "border-[#2A302A] text-[#8A928A] hover:text-[#C9CEC6]"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
        <span className="ml-auto text-[11px] text-[#7E887E]">
          {allView.length.toLocaleString("id-ID")} token cocok · dicek {updated ? timeAgo(Math.floor(updated / 1000)) : "…"}
        </span>
      </div>

      {/* table */}
      <div className="overflow-hidden rounded-2xl border border-[#2A302A] bg-[#0E110E]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[#2A302A] px-4 py-3">
          <h2 className="font-sans text-base font-black text-[#F2F5F2]">Whales vs Crowd</h2>
          <span className="text-[11px] text-[#7E887E]">Klik token untuk membuka file lengkapnya.</span>
          <span className="ml-auto text-[11px] text-[#7E887E] lg:hidden">Geser tabel untuk funding, OI, dan harga →</span>
        </div>
        <div className="max-h-[620px] overflow-y-auto overflow-x-auto wg-scroll">
          <table className="w-full min-w-[1240px] font-mono text-sm">
            <thead className="sticky top-0 bg-[#0B0D0B] z-10">
              <tr className="text-left text-[10px] tracking-[0.12em] text-[#8A928A]">
                <th className="sticky left-0 top-0 z-20 bg-[#0B0D0B] py-2.5 px-3 font-medium shadow-[1px_0_0_#2A302A]"># / TOKEN</th>
                <th className="py-2.5 px-3 font-medium">WHALE LONG</th>
                <th className="py-2.5 px-3 font-medium">CROWD LONG</th>
                <th className="py-2.5 px-3 font-medium">GAP (PP)</th>
                <th className="py-2.5 px-3 font-medium text-right">KONSENSUS</th>
                <th className="py-2.5 px-3 font-medium text-right">WHALE 24J LALU</th>
                <th className="py-2.5 px-3 font-medium text-right">CROWD Δ24J</th>
                <th className="py-2.5 px-3 font-medium text-right">RASIO CROWD</th>
                <th className="py-2.5 px-3 font-medium text-right">FUNDING</th>
                <th className="py-2.5 px-3 font-medium text-right">OI Δ / USD</th>
                <th className="py-2.5 px-3 font-medium text-right">HARGA</th>
                <th className="py-2.5 px-3 font-medium text-right">24J</th>
                <th className="py-2.5 px-3 font-medium text-right">SCAN</th>
              </tr>
            </thead>
            <tbody>
              {view.length === 0 && (
                <tr>
                  <td colSpan={13} className="py-10 text-center text-[#8A928A] text-sm">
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
              {view.map((r, index) => (
                <tr
                  key={r.s}
                  onClick={() => onOpen(r.s)}
                  className="group border-t border-[#1A1E1A] hover:bg-[#141814] cursor-pointer transition-colors"
                >
                  <td className="sticky left-0 z-[1] bg-[#0E110E] py-2.5 px-3 font-semibold text-[#F2F5F2] font-mono shadow-[1px_0_0_#1A1E1A] group-hover:bg-[#141814]">
                    <div className="flex items-start gap-2.5">
                      <span className="w-7 flex-none pt-0.5 text-right text-[10px] font-normal tabular-nums text-[#647064]">
                        {safePage * pageSize + index + 1}
                      </span>
                      <span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpen(r.s);
                          }}
                          className="font-bold underline-offset-4 hover:text-[#96E75B] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#96E75B]"
                          aria-label={`Buka token ${r.s}`}
                        >
                          {r.s}
                        </button>
                        <span className="mt-0.5 block text-[10px] font-normal text-[#7E887E]">
                          scan {timeAgo(r.ts)}
                        </span>
                      </span>
                    </div>
                  </td>
                  <td className="py-2.5 px-3"><SideBar pct={r.wl} /></td>
                  <td className="py-2.5 px-3"><SideBar pct={r.cr} /></td>
                  <td className="py-2.5 px-3"><GapBadge gap={r.gap} signed={r.wl - r.cr} /></td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-[#C9CEC6]" title="Proxy konsensus: minimum whale-long dan crowd-long; bukan kohort smart-money terpisah.">
                    {Math.min(r.wl, r.cr).toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-[11px]">
                    {r.wl24 !== null && r.wl24 !== undefined ? (
                      <>
                        <div className="text-[#C9CEC6]">{r.wl24.toFixed(1)}%</div>
                        <Delta value={r.wlDelta24} />
                      </>
                    ) : <span className="text-[#5A625A]">—</span>}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-[11px]"><Delta value={r.crDelta24} /></td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-[#C9CEC6]">
                    {r.crowdRatio !== null && r.crowdRatio !== undefined ? `${r.crowdRatio.toFixed(2)}×` : "—"}
                  </td>
                  <td className={`py-2.5 px-3 text-right tabular-nums text-[11px] ${(r.fundingRate ?? 0) >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>
                    {r.fundingRate !== null && r.fundingRate !== undefined ? (
                      <>
                        <div>{r.fundingRate >= 0 ? "+" : ""}{(r.fundingRate * 100).toFixed(4)}%</div>
                        <div className="text-[#7E887E]">APR {r.fundingApr !== null && r.fundingApr !== undefined ? `${r.fundingApr >= 0 ? "+" : ""}${r.fundingApr.toFixed(1)}%` : "—"}</div>
                      </>
                    ) : "—"}
                  </td>
                  <td className={`py-2.5 px-3 text-right tabular-nums ${r.oiChg >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>
                    {r.oiChg >= 0 ? "+" : ""}
                    {r.oiChg.toFixed(2)}%
                    <div className="text-[10px] text-[#7E887E]">{fmtUsd(r.oiUsd ?? r.oi * r.p)}</div>
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-[#C9CEC6]">{fmtPrice(r.p)}</td>
                  <td className={`py-2.5 px-3 text-right tabular-nums ${r.ch >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>
                    {r.ch >= 0 ? "+" : ""}
                    {r.ch.toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-3 text-right text-[11px] text-[#7E887E]">
                    {timeAgo(r.ts).replace(" lalu", "")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-[#1A1E1A] px-3 py-2 text-[11px] text-[#8A928A]">
          <span>
            Menampilkan {allView.length ? safePage * pageSize + 1 : 0}–{Math.min(allView.length, safePage * pageSize + view.length)} dari {allView.length} token
          </span>
          <span className="text-[#5A625A]">·</span>
          <span>Median crowd {meta?.crowdMedianLong !== null && meta?.crowdMedianLong !== undefined ? `${meta.crowdMedianLong.toFixed(1)}% long` : "—"}</span>
          <span>Perbandingan 24j tersedia {meta?.wl24Covered ?? 0} token</span>
          <div className="ml-auto flex items-center gap-1">
            <button type="button" disabled={safePage <= 0} onClick={() => setPage((p) => Math.max(0, p - 1))} className="rounded border border-[#2A302A] px-2 py-1 disabled:opacity-40">‹</button>
            <span>Halaman {safePage + 1}/{pageCount}</span>
            <button type="button" disabled={safePage >= pageCount - 1} onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))} className="rounded border border-[#2A302A] px-2 py-1 disabled:opacity-40">›</button>
            <select
              aria-label="Baris per halaman"
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(0);
              }}
              className="ml-2 rounded border border-[#2A302A] bg-[#0E110E] px-2 py-1"
            >
              {[25, 50, 60, 100].map((n) => <option key={n} value={n}>{n}/hal</option>)}
            </select>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 text-[11px] text-[#7E887E]">
        <Badge variant="outline" className="border-[#2A302A] text-[#8A928A]">Whale = posisi top-trader (proxy publik Binance)</Badge>
        <Badge variant="outline" className="border-[#2A302A] text-[#8A928A]">Crowd = seluruh akun</Badge>
        <Badge variant="outline" className="border-[#2A302A] text-[#8A928A]">Gap = whale − crowd (poin persen, + = whale lebih long)</Badge>
        <Badge variant="outline" className="border-[#2A302A] text-[#8A928A]">Agregat atas = proxy tertimbang OI, bukan jumlah posisi</Badge>
        <Badge variant="outline" className="border-[#2A302A] text-[#8A928A]">Konsensus = min(whale, crowd), bukan kohort Smart terpisah</Badge>
        <Badge variant="outline" className="border-[#2A302A] text-[#8A928A]">PnL/entry rata-rata kohort tidak dipublikasikan Binance — tidak dibuat-buat</Badge>
        <Badge variant="outline" className="border-[#2A302A] text-[#8A928A]">Data edukasi, bukan saran finansial</Badge>
      </div>
    </div>
  );
}
