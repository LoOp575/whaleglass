"use client";

import { useMemo, useState } from "react";
import { fmtPrice } from "@/lib/market/format";
import { usePolling } from "./usePolling";
import type { BoardMeta, BoardRow } from "./Board";
import { DataState, DeltaPp, inputCls, LongBar, panelCls, ratioFromPct, signedPct, StatCard, tdCls, thCls, ToolHeader } from "./ToolBits";

type Mode = "long" | "short" | "onesided" | "balanced" | "changed";

const MODES: { id: Mode; label: string }[] = [
  { id: "long", label: "Paling long" },
  { id: "short", label: "Paling short" },
  { id: "onesided", label: "Paling satu sisi" },
  { id: "balanced", label: "Paling seimbang" },
  { id: "changed", label: "Rasio berubah 24j" },
];

function median(values: number[]): number | null {
  const clean = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!clean.length) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
}

export default function LongShortRatio({ onOpen }: { onOpen: (sym: string) => void }) {
  const [rows, setRows] = useState<BoardRow[]>([]);
  const [meta, setMeta] = useState<BoardMeta | null>(null);
  const [mode, setMode] = useState<Mode>("long");
  const [q, setQ] = useState("");
  const [error, setError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  usePolling(async (signal) => {
    try {
      const r = await fetch("/api/board", { cache: "no-store", signal });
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

  const enriched = useMemo(() => rows.map((r) => ({
    ...r,
    ratio: r.crowdRatio ?? ratioFromPct(r.cr),
    shortPct: 100 - r.cr,
  })), [rows]);
  const stats = useMemo(() => {
    const med = median(enriched.map((r) => r.cr));
    return {
      median: med,
      medianRatio: med !== null ? ratioFromPct(med) : null,
      above55: enriched.filter((r) => r.cr >= 55).length,
      below45: enriched.filter((r) => r.cr <= 45).length,
      aboveRatio1: enriched.filter((r) => (r.ratio ?? 0) > 1).length,
      mostLong: [...enriched].sort((a, b) => b.cr - a.cr)[0] ?? null,
      mostShort: [...enriched].sort((a, b) => a.cr - b.cr)[0] ?? null,
    };
  }, [enriched]);
  const buckets = useMemo(() => {
    const defs = [
      { label: "<40%", test: (v: number) => v < 40 },
      { label: "40–45%", test: (v: number) => v >= 40 && v < 45 },
      { label: "45–50%", test: (v: number) => v >= 45 && v < 50 },
      { label: "50–55%", test: (v: number) => v >= 50 && v < 55 },
      { label: "55–60%", test: (v: number) => v >= 55 && v < 60 },
      { label: "≥60%", test: (v: number) => v >= 60 },
    ];
    return defs.map((d) => ({ ...d, count: enriched.filter((r) => d.test(r.cr)).length }));
  }, [enriched]);
  const view = useMemo(() => {
    const filtered = enriched.filter((r) => r.s.toLowerCase().includes(q.trim().toLowerCase()));
    const cmp: Record<Mode, (a: typeof filtered[number], b: typeof filtered[number]) => number> = {
      long: (a, b) => b.cr - a.cr,
      short: (a, b) => a.cr - b.cr,
      onesided: (a, b) => Math.abs(Math.log(b.ratio ?? 1)) - Math.abs(Math.log(a.ratio ?? 1)),
      balanced: (a, b) => Math.abs(a.cr - 50) - Math.abs(b.cr - 50),
      changed: (a, b) => Math.abs(b.crowdRatioDelta24 ?? b.crDelta24 ?? 0) - Math.abs(a.crowdRatioDelta24 ?? a.crDelta24 ?? 0),
    };
    return [...filtered].sort(cmp[mode]).slice(0, 100);
  }, [enriched, mode, q]);

  if (!rows.length) {
    return (
      <div className="space-y-4">
        <ToolHeader eyebrow="BINANCE USDT-M · CROWD POSITIONING" title="Long / Short Ratio" description="Berapa persen akun crowd yang net long di setiap perpetual, dan token mana yang positioning-nya paling miring." />
        <DataState loading={!error} error={error} empty="Scanner belum mempunyai snapshot positioning." onRetry={() => setReloadKey((k) => k + 1)} />
      </div>
    );
  }

  const crowdLean = (stats.median ?? 50) >= 50 ? "LONG" : "SHORT";
  return (
    <div className="space-y-4">
      <ToolHeader
        eyebrow="BINANCE USDT-M · CROWD POSITIONING"
        title="Long / Short Ratio Binance"
        description="Rasio akun global Binance: di atas 1,00× berarti akun long lebih banyak daripada short. Ini jumlah akun, bukan ukuran posisi; whale pada Board memakai endpoint posisi top-trader yang berbeda."
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard label="MEDIAN CROWD LONG" value={stats.median !== null ? `${stats.median.toFixed(1)}%` : "—"} sub={`rasio ${stats.medianRatio?.toFixed(2) ?? "—"}×`} tone={crowdLean === "LONG" ? "up" : "down"} />
        <StatCard label="LEAN PASAR" value={crowdLean} sub="dari median token terscan" tone={crowdLean === "LONG" ? "up" : "down"} />
        <StatCard label="LONG ≥55%" value={stats.above55} sub="crowd condong long" tone="up" />
        <StatCard label="LONG ≤45%" value={stats.below45} sub="crowd condong short" tone="down" />
        <StatCard label="PALING LONG" value={stats.mostLong ? stats.mostLong.s.replace("USDT", "") : "—"} sub={stats.mostLong ? `${stats.mostLong.cr.toFixed(1)}% · ${(stats.mostLong.ratio ?? 0).toFixed(2)}×` : ""} />
        <StatCard label="PALING SHORT" value={stats.mostShort ? stats.mostShort.s.replace("USDT", "") : "—"} sub={stats.mostShort ? `${stats.mostShort.cr.toFixed(1)}% long · ${(stats.mostShort.ratio ?? 0).toFixed(2)}×` : ""} />
      </div>

      <section className={`${panelCls} p-4`}>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Distribusi crowd-long</h2>
            <p className="text-[11px] text-[#7E887E]">{stats.aboveRatio1} dari {enriched.length} token mempunyai rasio &gt;1,00× · cakupan 24j: {meta?.wl24Covered ?? 0} token</p>
          </div>
          <span className="text-[10px] text-[#7E887E]">Rasio = long% / (100 − long%)</span>
        </div>
        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
          {buckets.map((b) => (
            <div key={b.label} className="rounded border border-[#1E231E] bg-[#0B0D0B] p-2">
              <div className="flex justify-between text-[10px] text-[#8A928A]"><span>{b.label}</span><b className="text-[#F2F5F2]">{b.count}</b></div>
              <div className="mt-2 h-2 overflow-hidden rounded bg-[#1A1E1A]">
                <div className={`h-full ${b.label.startsWith("<") || b.label.startsWith("40") ? "bg-[#F2555A]" : "bg-[#96E75B]"}`} style={{ width: `${enriched.length ? (b.count / enriched.length) * 100 : 0}%` }} />
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari token…" aria-label="Cari token long short" className={`${inputCls} w-52`} />
        {MODES.map((m) => (
          <button key={m.id} type="button" onClick={() => setMode(m.id)} aria-pressed={mode === m.id} className={`rounded border px-2.5 py-2 text-[11px] ${mode === m.id ? "border-[#96E75B]/50 bg-[#96E75B]/10 text-[#96E75B]" : "border-[#2A302A] text-[#8A928A]"}`}>
            {m.label}
          </button>
        ))}
      </div>

      <section className={`${panelCls} overflow-hidden`}>
        <div className="overflow-x-auto wg-scroll">
          <table className="w-full min-w-[980px] text-sm">
            <thead className="bg-[#0B0D0B] text-left text-[10px] tracking-[0.12em] text-[#8A928A]">
              <tr>
                <th className={thCls}>#</th><th className={thCls}>TOKEN</th><th className={`${thCls} text-right`}>HARGA</th>
                <th className={thCls}>CROWD LONG</th><th className={`${thCls} text-right`}>SHORT</th><th className={`${thCls} text-right`}>RASIO L/S</th>
                <th className={`${thCls} text-right`}>Δ RASIO 24J</th><th className={thCls}>WHALE LONG</th><th className={`${thCls} text-right`}>GAP</th><th className={`${thCls} text-right`}>24J HARGA</th>
              </tr>
            </thead>
            <tbody>
              {view.map((r, i) => (
                <tr key={r.s} className="cursor-pointer border-t border-[#1A1E1A] hover:bg-[#141814]" onClick={() => onOpen(r.s)}>
                  <td className={`${tdCls} text-[#7E887E]`}>{i + 1}</td>
                  <td className={`${tdCls} font-semibold`}>{r.s}</td>
                  <td className={`${tdCls} text-right tabular-nums`}>{fmtPrice(r.p)}</td>
                  <td className={tdCls}><LongBar pct={r.cr} /></td>
                  <td className={`${tdCls} text-right tabular-nums text-[#F2555A]`}>{r.shortPct.toFixed(1)}%</td>
                  <td className={`${tdCls} text-right font-semibold tabular-nums`}>{r.ratio ? `${r.ratio.toFixed(2)}×` : "—"}</td>
                  <td className={`${tdCls} text-right`}><DeltaPp value={r.crowdRatioDelta24 ?? r.crDelta24} /></td>
                  <td className={tdCls}><LongBar pct={r.wl} /></td>
                  <td className={`${tdCls} text-right tabular-nums`}>{(r.wl - r.cr >= 0 ? "+" : "")}{(r.wl - r.cr).toFixed(1)}</td>
                  <td className={`${tdCls} text-right tabular-nums ${r.ch >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>{signedPct(r.ch, 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <p className="text-[11px] leading-relaxed text-[#7E887E]">Crowd yang ekstrem dapat berarti squeeze risk, bukan otomatis sinyal berlawanan. Binance tidak mempublikasikan jumlah akun absolut, ukuran posisi crowd, atau PnL-nya.</p>
    </div>
  );
}
