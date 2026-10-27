"use client";

import { useMemo, useState } from "react";
import { fmtPrice, fmtUsd } from "@/lib/market/format";
import { usePolling } from "./usePolling";
import { DataState, inputCls, LongBar, panelCls, signedPct, StatCard, tdCls, thCls, ToolHeader } from "./ToolBits";

interface PumpRow {
  symbol: string;
  price: number;
  ch24: number;
  ch1h: number | null;
  quoteVol: number;
  belowHighPct: number | null;
  aboveLowPct: number | null;
  whaleLong: number | null;
  crowdLong: number | null;
  gap: number | null;
  oiUsd: number | null;
  oiChg: number | null;
  fundingPct: number | null;
}

interface PumpMeta {
  pairs: number;
  green: number;
  red: number;
  with1h: number;
  biggest24h: PumpRow | null;
  btcCh24: number | null;
}

type Mode = "gainers" | "losers" | "ch1h" | "volume" | "fresh";
type Horizon = "1h" | "24h";

const MODES: { id: Mode; label: string }[] = [
  { id: "gainers", label: "Top gainers" },
  { id: "losers", label: "Top losers" },
  { id: "ch1h", label: "Momentum 1j" },
  { id: "volume", label: "Volume" },
  { id: "fresh", label: "Dekat high 24j" },
];

export default function PumpingToday({ onOpen }: { onOpen: (sym: string) => void }) {
  const [rows, setRows] = useState<PumpRow[]>([]);
  const [meta, setMeta] = useState<PumpMeta | null>(null);
  const [mode, setMode] = useState<Mode>("gainers");
  const [horizon, setHorizon] = useState<Horizon>("24h");
  const [q, setQ] = useState("");
  const [minVolume, setMinVolume] = useState(0);
  const [error, setError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  usePolling(async (signal) => {
    try {
      const r = await fetch("/api/pumping", { cache: "no-store", signal });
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
    const filtered = rows.filter((r) => r.symbol.toLowerCase().includes(q.trim().toLowerCase()) && r.quoteVol >= minVolume);
    const cmp: Record<Mode, (a: PumpRow, b: PumpRow) => number> = {
      gainers: (a, b) => (horizon === "1h" ? (b.ch1h ?? -Infinity) - (a.ch1h ?? -Infinity) : b.ch24 - a.ch24),
      losers: (a, b) => (horizon === "1h" ? (a.ch1h ?? Infinity) - (b.ch1h ?? Infinity) : a.ch24 - b.ch24),
      ch1h: (a, b) => Math.abs(b.ch1h ?? 0) - Math.abs(a.ch1h ?? 0),
      volume: (a, b) => b.quoteVol - a.quoteVol,
      fresh: (a, b) => (b.belowHighPct ?? -Infinity) - (a.belowHighPct ?? -Infinity),
    };
    return [...filtered].sort(cmp[mode]).slice(0, 125);
  }, [rows, mode, horizon, q, minVolume]);

  if (!rows.length) {
    return (
      <div className="space-y-4">
        <ToolHeader eyebrow="BINANCE USDT-M · MOMENTUM" title="Pumping Coins Today" description="Ranking perpetual yang sedang bergerak, lengkap dengan konteks whale, crowd, OI, dan funding." />
        <DataState loading={!error} error={error} empty="Bulk ticker Binance belum tersedia." onRetry={() => setReloadKey((k) => k + 1)} />
      </div>
    );
  }

  const biggest = meta?.biggest24h;
  return (
    <div className="space-y-4">
      <ToolHeader
        eyebrow="BINANCE USDT-M · MOMENTUM"
        title="Pumping Coins Today"
        description="Ranking 24 jam bersifat rolling (bukan sejak tengah malam). Perubahan 1 jam dihitung dari snapshot scanner terdekat dengan T−1 jam; cakupannya ditampilkan agar tidak terlihat seperti feed historis lengkap."
      >
        <div className="flex rounded border border-[#2A302A] bg-[#0E110E] p-1" role="group" aria-label="Horizon ranking">
          {(["1h", "24h"] as Horizon[]).map((h) => (
            <button key={h} type="button" onClick={() => setHorizon(h)} aria-pressed={horizon === h} className={`rounded px-3 py-1.5 text-xs ${horizon === h ? "bg-[#96E75B] font-bold text-[#070807]" : "text-[#8A928A]"}`}>{h.toUpperCase()}</button>
          ))}
        </div>
      </ToolHeader>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard label="PERPETUAL HIJAU / MERAH" value={`${meta?.green ?? 0} / ${meta?.red ?? 0}`} sub={`dari ${meta?.pairs ?? rows.length} pair`} />
        <StatCard label="GERAKAN 24J TERBESAR" value={biggest ? biggest.symbol.replace("USDT", "") : "—"} sub={biggest ? signedPct(biggest.ch24, 1) : ""} tone={(biggest?.ch24 ?? 0) >= 0 ? "up" : "down"} />
        <StatCard label="BTC 24J" value={signedPct(meta?.btcCh24, 1)} sub="patokan pasar" tone={(meta?.btcCh24 ?? 0) >= 0 ? "up" : "down"} />
        <StatCard label="CAKUPAN Δ1J" value={`${meta?.with1h ?? 0}/${meta?.pairs ?? rows.length}`} sub="snapshot dekat T−1j ±20 menit" />
        <StatCard label="RANKING AKTIF" value={MODES.find((m) => m.id === mode)?.label} sub={`horizon tombol atas: ${horizon}`} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari token…" aria-label="Cari token pumping" className={`${inputCls} w-52`} />
        {MODES.map((m) => (
          <button key={m.id} type="button" onClick={() => setMode(m.id)} aria-pressed={mode === m.id} className={`rounded border px-2.5 py-2 text-[11px] ${mode === m.id ? "border-[#96E75B]/50 bg-[#96E75B]/10 text-[#96E75B]" : "border-[#2A302A] text-[#8A928A]"}`}>{m.label}</button>
        ))}
        <select value={minVolume} onChange={(e) => setMinVolume(Number(e.target.value))} aria-label="Volume minimum" className={inputCls}>
          <option value={0}>Semua volume</option>
          <option value={1_000_000}>Volume ≥ $1 jt</option>
          <option value={10_000_000}>Volume ≥ $10 jt</option>
          <option value={50_000_000}>Volume ≥ $50 jt</option>
        </select>
      </div>

      <section className={`${panelCls} overflow-hidden`}>
        <div className="max-h-[680px] overflow-auto wg-scroll">
          <table className="w-full min-w-[1180px] text-sm">
            <thead className="sticky top-0 bg-[#0B0D0B] text-left text-[10px] tracking-[0.12em] text-[#8A928A]">
              <tr>
                <th className={thCls}>#</th><th className={thCls}>TOKEN</th><th className={`${thCls} text-right`}>HARGA</th>
                <th className={`${thCls} text-right`}>1J</th><th className={`${thCls} text-right`}>24J</th><th className={`${thCls} text-right`}>VOLUME</th>
                <th className={`${thCls} text-right`}>dari HIGH / LOW</th><th className={thCls}>WHALE</th><th className={thCls}>CROWD</th>
                <th className={`${thCls} text-right`}>OI Δ / USD</th><th className={`${thCls} text-right`}>FUNDING</th>
              </tr>
            </thead>
            <tbody>
              {view.map((r, i) => (
                <tr key={r.symbol} className="cursor-pointer border-t border-[#1A1E1A] hover:bg-[#141814]" onClick={() => onOpen(r.symbol)}>
                  <td className={`${tdCls} text-[#7E887E]`}>{i + 1}</td>
                  <td className={`${tdCls} font-semibold`}>{r.symbol}</td>
                  <td className={`${tdCls} text-right tabular-nums`}>{fmtPrice(r.price)}</td>
                  <td className={`${tdCls} text-right tabular-nums ${(r.ch1h ?? 0) >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>{signedPct(r.ch1h, 2)}</td>
                  <td className={`${tdCls} text-right font-semibold tabular-nums ${r.ch24 >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>{signedPct(r.ch24, 1)}</td>
                  <td className={`${tdCls} text-right tabular-nums`}>{fmtUsd(r.quoteVol)}</td>
                  <td className={`${tdCls} text-right text-[11px] tabular-nums text-[#C9CEC6]`}>{signedPct(r.belowHighPct, 1)}<div className="text-[#7E887E]">{signedPct(r.aboveLowPct, 1)} dari low</div></td>
                  <td className={tdCls}>{r.whaleLong !== null ? <LongBar pct={r.whaleLong} /> : "—"}</td>
                  <td className={tdCls}>{r.crowdLong !== null ? <LongBar pct={r.crowdLong} /> : "—"}</td>
                  <td className={`${tdCls} text-right tabular-nums ${(r.oiChg ?? 0) >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>{signedPct(r.oiChg, 2)}<div className="text-[10px] text-[#7E887E]">{r.oiUsd !== null ? fmtUsd(r.oiUsd) : "—"}</div></td>
                  <td className={`${tdCls} text-right tabular-nums ${(r.fundingPct ?? 0) >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>{signedPct(r.fundingPct, 4)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <p className="text-[11px] leading-relaxed text-[#7E887E]">Naik paling besar tidak berarti masih layak dikejar. Periksa jarak dari high 24 jam, OI, funding, dan chart token sebelum menyimpulkan momentum masih segar.</p>
    </div>
  );
}
