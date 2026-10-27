"use client";

import { useEffect, useMemo, useState } from "react";
import { fmtPrice, fmtUsd } from "@/lib/market/format";
import { usePolling } from "./usePolling";
import { DataState, inputCls, LongBar, panelCls, signedPct, StatCard, tdCls, thCls, ToolHeader } from "./ToolBits";

interface FundingRow {
  symbol: string;
  price: number;
  ch24: number | null;
  quoteVol: number | null;
  ratePct: number;
  aprPct: number;
  intervalHours: number;
  nextFundingTime: number;
  crowdLong: number | null;
  whaleLong: number | null;
  gap: number | null;
  rateDelta24Pct: number | null;
  avg7dPct: number | null;
}

interface FundingMeta {
  pairs: number;
  medianRatePct: number | null;
  negativeCount: number;
  above005Count: number;
  mostNegative: { symbol: string; ratePct: number; intervalHours: number } | null;
  mostPositive: { symbol: string; ratePct: number; intervalHours: number } | null;
  nextByInterval: Record<string, number | null>;
}

type Mode = "positive" | "negative" | "absolute" | "volume";

function countdown(ts: number | null | undefined, now: number): string {
  if (!ts) return "—";
  const diff = Math.max(0, ts - now);
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function clock(ts: number): string {
  return new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ts * 1000));
}

export default function FundingRates({ onOpen }: { onOpen: (sym: string) => void }) {
  const [rows, setRows] = useState<FundingRow[]>([]);
  const [meta, setMeta] = useState<FundingMeta | null>(null);
  const [mode, setMode] = useState<Mode>("positive");
  const [q, setQ] = useState("");
  const [error, setError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);

  usePolling(async (signal) => {
    try {
      const r = await fetch("/api/funding", { cache: "no-store", signal });
      if (!r.ok) throw new Error(String(r.status));
      const d = await r.json();
      if (signal.aborted) return;
      setRows(d.rows || []);
      setMeta(d.meta || null);
      setError(false);
    } catch {
      if (!signal.aborted) setError(rows.length === 0);
    }
  }, 30_000, [reloadKey]);

  const view = useMemo(() => {
    const filtered = rows.filter((r) => r.symbol.toLowerCase().includes(q.trim().toLowerCase()));
    const cmp: Record<Mode, (a: FundingRow, b: FundingRow) => number> = {
      positive: (a, b) => b.ratePct - a.ratePct,
      negative: (a, b) => a.ratePct - b.ratePct,
      absolute: (a, b) => Math.abs(b.ratePct) - Math.abs(a.ratePct),
      volume: (a, b) => (b.quoteVol ?? 0) - (a.quoteVol ?? 0),
    };
    return [...filtered].sort(cmp[mode]).slice(0, 125);
  }, [rows, mode, q]);
  const maxAbs = Math.max(0.05, ...view.map((r) => Math.abs(r.ratePct)));

  if (!rows.length) {
    return (
      <div className="space-y-4">
        <ToolHeader eyebrow="BINANCE USDT-M · FUNDING" title="Funding Rates" description="Siapa yang membayar siapa di perpetual Binance, lengkap dengan interval dan APR sederhana." />
        <DataState loading={!error} error={error} empty="Binance premiumIndex belum mengembalikan funding." onRetry={() => setReloadKey((k) => k + 1)} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ToolHeader
        eyebrow="BINANCE USDT-M · FUNDING"
        title="Crypto Funding Rates — Binance Perpetuals"
        description="Rate positif: long membayar short. Rate negatif: short membayar long. APR adalah annualisasi sederhana dari rate interval berjalan, bukan janji rate berikutnya."
      >
        <div className="flex gap-2">
          {[1, 4, 8].map((h) => (
            <div key={h} className="rounded border border-[#2A302A] bg-[#0E110E] px-3 py-2 text-center">
              <div className="text-[9px] tracking-[0.14em] text-[#7E887E]">FUNDING {h}J</div>
              <div className="text-sm font-bold tabular-nums text-[#96E75B]">{countdown(meta?.nextByInterval[String(h)], now)}</div>
            </div>
          ))}
        </div>
      </ToolHeader>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard label="MEDIAN RATE" value={signedPct(meta?.medianRatePct, 4)} sub={`dari ${meta?.pairs ?? rows.length} perpetual`} tone={(meta?.medianRatePct ?? 0) >= 0 ? "up" : "down"} />
        <StatCard label="RATE NEGATIF" value={meta?.negativeCount ?? 0} sub="short membayar long" tone="down" />
        <StatCard label="di atas 0,05%" value={meta?.above005Count ?? 0} sub="long membayar mahal" tone="warn" />
        <StatCard label="PALING NEGATIF" value={meta?.mostNegative ? meta.mostNegative.symbol.replace("USDT", "") : "—"} sub={meta?.mostNegative ? `${signedPct(meta.mostNegative.ratePct, 4)} / ${meta.mostNegative.intervalHours}j` : ""} tone="down" />
        <StatCard label="PALING POSITIF" value={meta?.mostPositive ? meta.mostPositive.symbol.replace("USDT", "") : "—"} sub={meta?.mostPositive ? `${signedPct(meta.mostPositive.ratePct, 4)} / ${meta.mostPositive.intervalHours}j` : ""} tone="up" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari token…" aria-label="Cari token funding" className={`${inputCls} w-52`} />
        {([
          ["positive", "Paling positif"],
          ["negative", "Paling negatif"],
          ["absolute", "Ekstrem (±)"],
          ["volume", "Volume"],
        ] as [Mode, string][]).map(([id, label]) => (
          <button key={id} type="button" onClick={() => setMode(id)} aria-pressed={mode === id} className={`rounded border px-2.5 py-2 text-[11px] ${mode === id ? "border-[#96E75B]/50 bg-[#96E75B]/10 text-[#96E75B]" : "border-[#2A302A] text-[#8A928A]"}`}>{label}</button>
        ))}
      </div>

      <section className={`${panelCls} overflow-hidden`}>
        <div className="max-h-[680px] overflow-auto wg-scroll">
          <table className="w-full min-w-[1120px] text-sm">
            <thead className="sticky top-0 bg-[#0B0D0B] text-left text-[10px] tracking-[0.12em] text-[#8A928A]">
              <tr>
                <th className={thCls}>TOKEN</th><th className={`${thCls} text-right`}>HARGA</th><th className={`${thCls} text-right`}>24J</th>
                <th className={thCls}>FUNDING / INTERVAL</th><th className={`${thCls} text-right`}>APR</th><th className={`${thCls} text-right`}>BERIKUTNYA</th>
                <th className={thCls}>CROWD LONG</th><th className={thCls}>WHALE LONG</th><th className={`${thCls} text-right`}>VOLUME 24J</th>
              </tr>
            </thead>
            <tbody>
              {view.map((r) => (
                <tr key={r.symbol} className="cursor-pointer border-t border-[#1A1E1A] hover:bg-[#141814]" onClick={() => onOpen(r.symbol)}>
                  <td className={`${tdCls} font-semibold`}>{r.symbol}</td>
                  <td className={`${tdCls} text-right tabular-nums`}>{fmtPrice(r.price)}</td>
                  <td className={`${tdCls} text-right tabular-nums ${(r.ch24 ?? 0) >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>{signedPct(r.ch24, 1)}</td>
                  <td className={tdCls}>
                    <div className="flex min-w-[180px] items-center gap-2">
                      <span className={`w-20 text-right font-semibold tabular-nums ${r.ratePct >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>{signedPct(r.ratePct, 4)}</span>
                      <div className="h-1.5 flex-1 overflow-hidden rounded bg-[#1A1E1A]">
                        <div className={`h-full ${r.ratePct >= 0 ? "bg-[#96E75B]" : "bg-[#F2555A]"}`} style={{ width: `${(Math.abs(r.ratePct) / maxAbs) * 100}%` }} />
                      </div>
                      <span className="text-[10px] text-[#7E887E]">{r.intervalHours}j</span>
                    </div>
                  </td>
                  <td className={`${tdCls} text-right tabular-nums ${r.aprPct >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>{signedPct(r.aprPct, 1)}</td>
                  <td className={`${tdCls} text-right tabular-nums text-[#C9CEC6]`}>{countdown(r.nextFundingTime, now)}<div className="text-[10px] text-[#7E887E]">{clock(r.nextFundingTime)}</div></td>
                  <td className={tdCls}>{r.crowdLong !== null ? <LongBar pct={r.crowdLong} /> : "—"}</td>
                  <td className={tdCls}>{r.whaleLong !== null ? <LongBar pct={r.whaleLong} /> : "—"}</td>
                  <td className={`${tdCls} text-right tabular-nums`}>{r.quoteVol !== null ? fmtUsd(r.quoteVol) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <p className="text-[11px] leading-relaxed text-[#7E887E]">Funding ekstrem berarti satu sisi membayar mahal untuk mempertahankan posisi, bukan otomatis arah berikutnya. Endpoint publik Binance menyediakan histori per token; Δ24j dan rata-rata 7 hari ditampilkan pada chart token terpilih untuk menghindari ratusan request pada satu halaman.</p>
    </div>
  );
}
