"use client";

import { useMemo, useState } from "react";
import { fmtPrice, fmtUsd } from "@/lib/market/format";
import { usePolling } from "./usePolling";
import { DataState, inputCls, panelCls, signedPct, StatCard, tdCls, thCls, ToolHeader } from "./ToolBits";
import { symbolFromUserInput } from "@/lib/market/symbol";

interface Bin {
  price: number;
  distancePct: number;
  usd: number;
  side: "long" | "short" | "bid" | "ask";
  quantity?: number;
}

interface HeatmapData {
  symbol: string;
  range: string;
  interval: string;
  price: number;
  ch24: number | null;
  liquidationBins: Bin[];
  orderBookBins: Bin[];
  summary: {
    belowUsd: number;
    aboveUsd: number;
    topClusters: Bin[];
    topWalls: Bin[];
    orderBookTime: number | null;
    orderBookLevels: number;
  };
  recentLiquidations: { symbol: string; t: number; side: "long" | "short"; usd: number | null; price: number }[];
  methodology: { liquidationModel: string; orderBook: string };
}

const RANGES = ["12h", "24h", "3d", "7d"] as const;
type RangeKey = typeof RANGES[number];

function BinRows({ bins, price, kind }: { bins: Bin[]; price: number; kind: "liq" | "book" }) {
  const max = Math.max(1, ...bins.map((b) => b.usd));
  const sorted = [...bins].sort((a, b) => b.price - a.price);
  return (
    <div className="max-h-[560px] space-y-1 overflow-y-auto pr-1 wg-scroll" role="img" aria-label={kind === "liq" ? "Peta cluster likuidasi estimasi" : "Peta order book saat ini"}>
      {sorted.map((b, i) => {
        const above = b.price >= price;
        const intensity = 0.12 + (b.usd / max) * 0.88;
        const isBid = kind === "book" ? b.side === "bid" : !above;
        return (
          <div key={`${b.price}-${b.side}-${i}`} className="grid grid-cols-[92px_1fr_82px] items-center gap-2 text-[10px]">
            <span className="text-right tabular-nums text-[#8A928A]">{fmtPrice(b.price)}</span>
            <div className="flex h-4 items-center overflow-hidden rounded bg-[#111511]">
              <div
                className={`h-full ${isBid ? "bg-[#96E75B]" : "bg-[#F2555A]"}`}
                style={{ width: `${Math.max(1, (b.usd / max) * 100)}%`, opacity: intensity }}
                title={`${fmtPrice(b.price)} · ${signedPct(b.distancePct, 2)} · ${fmtUsd(b.usd)}`}
              />
            </div>
            <span className="tabular-nums text-[#C9CEC6]">{fmtUsd(b.usd)}</span>
          </div>
        );
      })}
      {sorted.length === 0 && <p className="p-3 text-xs text-[#7E887E]">Belum ada bin untuk rentang ini.</p>}
    </div>
  );
}

export default function HeatmapTool({ onOpen, initialSymbol = "BTCUSDT" }: { onOpen: (sym: string) => void; initialSymbol?: string }) {
  const [symbol, setSymbol] = useState(initialSymbol);
  const [activeSymbol, setActiveSymbol] = useState(initialSymbol);
  const [range, setRange] = useState<RangeKey>("24h");
  const [data, setData] = useState<HeatmapData | null>(null);
  const [error, setError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  usePolling(async (signal) => {
    try {
      const r = await fetch(`/api/heatmap?symbol=${encodeURIComponent(activeSymbol)}&range=${range}`, { cache: "no-store", signal });
      if (!r.ok) throw new Error(String(r.status));
      const d = (await r.json()) as HeatmapData;
      if (signal.aborted) return;
      setData(d);
      setError(false);
    } catch {
      if (!signal.aborted) setError(!data);
    }
  }, 30_000, [activeSymbol, range, reloadKey]);

  const nearest = useMemo(() => {
    if (!data) return { below: null as Bin | null, above: null as Bin | null };
    const below = data.liquidationBins.filter((b) => b.price < data.price).sort((a, b) => Math.abs(a.distancePct) - Math.abs(b.distancePct))[0] ?? null;
    const above = data.liquidationBins.filter((b) => b.price >= data.price).sort((a, b) => Math.abs(a.distancePct) - Math.abs(b.distancePct))[0] ?? null;
    return { below, above };
  }, [data]);

  const applySymbol = () => {
    const clean = symbolFromUserInput(symbol);
    if (clean) setActiveSymbol(clean);
  };

  return (
    <div className="space-y-4">
      <ToolHeader
        eyebrow="LIQUIDATIONS + ORDER BOOK · BINANCE"
        title="Liquidation & Order-Book Heatmap"
        description="Sisi kiri adalah model estimasi dari perubahan OI dan bucket leverage—bukan daftar posisi privat Binance. Sisi kanan adalah snapshot depth REST asli saat halaman diperbarui."
      >
        <div className="flex flex-wrap items-center gap-2">
          <input value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} onBlur={applySymbol} onKeyDown={(e) => e.key === "Enter" && applySymbol()} className={`${inputCls} w-36`} aria-label="Simbol heatmap" />
          {RANGES.map((r) => (
            <button key={r} type="button" onClick={() => setRange(r)} aria-pressed={range === r} className={`rounded border px-2.5 py-2 text-[11px] ${range === r ? "border-[#96E75B]/50 bg-[#96E75B]/10 text-[#96E75B]" : "border-[#2A302A] text-[#8A928A]"}`}>{r}</button>
          ))}
        </div>
      </ToolHeader>

      {!data ? (
        <DataState loading={!error} error={error} empty="Heatmap belum dapat dibentuk." onRetry={() => setReloadKey((k) => k + 1)} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <StatCard label={data.symbol} value={fmtPrice(data.price)} sub={`24j ${signedPct(data.ch24, 1)} · interval ${data.interval}`} tone={(data.ch24 ?? 0) >= 0 ? "up" : "down"} />
            <StatCard label="EST. RISIKO di bawah" value={fmtUsd(data.summary.belowUsd)} sub="long liquidation model" tone="down" />
            <StatCard label="EST. RISIKO di atas" value={fmtUsd(data.summary.aboveUsd)} sub="short liquidation model" tone="up" />
            <StatCard label="CLUSTER TERDEKAT di bawah / ATAS" value={nearest.below ? fmtPrice(nearest.below.price) : "—"} sub={nearest.above ? `di atas ${fmtPrice(nearest.above.price)} (${signedPct(nearest.above.distancePct, 2)})` : "tidak ada bin atas"} />
            <StatCard label="ORDER BOOK" value={`${data.summary.orderBookLevels} level`} sub="REST snapshot, bukan histori dinding" />
          </div>

          <div className="flex flex-wrap gap-2">
            {["BTCUSDT", "ETHUSDT", "SOLUSDT"].map((s) => (
              <button key={s} type="button" onClick={() => { setSymbol(s); setActiveSymbol(s); }} className="rounded border border-[#2A302A] px-2.5 py-1.5 text-[11px] text-[#8A928A] hover:text-white">{s}</button>
            ))}
            <button type="button" onClick={() => onOpen(data.symbol)} className="rounded border border-[#96E75B]/40 bg-[#96E75B]/10 px-2.5 py-1.5 text-[11px] text-[#96E75B]">Buka chart token →</button>
          </div>

          <div className="grid gap-3 xl:grid-cols-2">
            <section className={`${panelCls} p-4`}>
              <div className="mb-3 flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold">Estimated liquidation clusters</h2>
                  <p className="text-[11px] text-[#7E887E]">Bin 0,25% · ±15% dari harga · merah = short berisiko di atas, hijau = long berisiko di bawah</p>
                </div>
                <span className="rounded bg-[#E0A23A]/10 px-2 py-1 text-[10px] text-[#E0A23A]">MODEL</span>
              </div>
              <BinRows bins={data.liquidationBins} price={data.price} kind="liq" />
              <p className="mt-3 text-[11px] leading-relaxed text-[#7E887E]">{data.methodology.liquidationModel}</p>
            </section>

            <section className={`${panelCls} p-4`}>
              <div className="mb-3 flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold">Order-book walls — snapshot sekarang</h2>
                  <p className="text-[11px] text-[#7E887E]">Bin 0,25% · ±5% · hijau bid, merah ask</p>
                </div>
                <span className="rounded bg-[#96E75B]/10 px-2 py-1 text-[10px] text-[#96E75B]">DEPTH ASLI</span>
              </div>
              <BinRows bins={data.orderBookBins} price={data.price} kind="book" />
              <p className="mt-3 text-[11px] leading-relaxed text-[#7E887E]">{data.methodology.orderBook}</p>
            </section>
          </div>

          <div className="grid gap-3 lg:grid-cols-3">
            <section className={`${panelCls} overflow-hidden lg:col-span-1`}>
              <h3 className="px-4 pt-4 text-sm font-semibold">Cluster terbesar</h3>
              <table className="mt-2 w-full text-xs">
                <thead className="text-left text-[10px] text-[#8A928A]"><tr><th className={thCls}>Harga</th><th className={`${thCls} text-right`}>Jarak</th><th className={`${thCls} text-right`}>Estimasi</th></tr></thead>
                <tbody>{data.summary.topClusters.map((b, i) => <tr key={i} className="border-t border-[#1A1E1A]"><td className={tdCls}>{fmtPrice(b.price)}</td><td className={`${tdCls} text-right`}>{signedPct(b.distancePct, 2)}</td><td className={`${tdCls} text-right`}>{fmtUsd(b.usd)}</td></tr>)}</tbody>
              </table>
            </section>
            <section className={`${panelCls} overflow-hidden lg:col-span-1`}>
              <h3 className="px-4 pt-4 text-sm font-semibold">Dinding terbesar</h3>
              <table className="mt-2 w-full text-xs">
                <thead className="text-left text-[10px] text-[#8A928A]"><tr><th className={thCls}>Harga</th><th className={thCls}>Sisi</th><th className={`${thCls} text-right`}>Ukuran</th></tr></thead>
                <tbody>{data.summary.topWalls.map((b, i) => <tr key={i} className="border-t border-[#1A1E1A]"><td className={tdCls}>{fmtPrice(b.price)}</td><td className={tdCls}>{b.side}</td><td className={`${tdCls} text-right`}>{fmtUsd(b.usd)}</td></tr>)}</tbody>
              </table>
            </section>
            <section className={`${panelCls} p-4`}>
              <h3 className="text-sm font-semibold">Likuidasi aktual terbaru {data.symbol}</h3>
              {data.recentLiquidations.length ? (
                <ul className="mt-2 space-y-1 text-xs">
                  {data.recentLiquidations.map((l, i) => (
                    <li key={i} className="flex justify-between border-b border-[#1A1E1A] py-1.5">
                      <span className={l.side === "long" ? "text-[#F2555A]" : "text-[#96E75B]"}>{l.side.toUpperCase()}</span>
                      <span>{fmtPrice(l.price)}</span>
                      <span>{l.usd !== null ? fmtUsd(l.usd) : "🔒 Pro"}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-2 text-xs text-[#7E887E]">Tidak ada cetakan force-order token ini pada tape terbaru.</p>}
              <p className="mt-3 text-[11px] leading-relaxed text-[#7E887E]">Whale average-entry lines tidak ditampilkan karena endpoint publik Binance tidak menerbitkan entry rata-rata kohort.</p>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
