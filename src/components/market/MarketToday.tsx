"use client";

import { useState } from "react";
import { fmtPrice, fmtUsd, timeAgo } from "@/lib/market/format";
import { usePolling } from "./usePolling";
import { DataState, LongBar, panelCls, signedPct, StatCard, tdCls, thCls, ToolHeader } from "./ToolBits";

interface TickerRow {
  symbol: string;
  price: number;
  ch24: number;
  quoteVol: number;
}

interface MarketTodayData {
  meta: {
    updated: number;
    pairs: number;
    direction: "up" | "down" | "mixed";
    weightedChangePct: number | null;
    green: number;
    red: number;
    benchmarks: TickerRow[];
    note: string;
  };
  positioning: {
    crowdMedianLong: number | null;
    whaleMedianLong: number | null;
    fundingAveragePct: number | null;
    fundingMedianPct: number | null;
    oiChange24Pct: number | null;
    oiNowUsd: number;
    oiPairs: number;
    btcWhaleLong: number | null;
    btcWhaleLong24hAgo: number | null;
  };
  movers: { gainers: TickerRow[]; losers: TickerRow[]; volume: TickerRow[] };
  sectors: { name: string; changePct: number | null; covered: number }[];
  liquidationsRecent: { symbol: string; longCount: number; shortCount: number; longUsd: number; shortUsd: number }[];
}

function MoverTable({ title, rows, onOpen }: { title: string; rows: TickerRow[]; onOpen: (sym: string) => void }) {
  return (
    <section className={`${panelCls} overflow-hidden`}>
      <h3 className="px-4 pt-4 text-sm font-semibold">{title}</h3>
      <table className="mt-2 w-full text-xs">
        <thead className="text-left text-[10px] text-[#8A928A]"><tr><th className={thCls}>Token</th><th className={`${thCls} text-right`}>Harga</th><th className={`${thCls} text-right`}>24j</th><th className={`${thCls} text-right`}>Volume</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.symbol} onClick={() => onOpen(r.symbol)} className="cursor-pointer border-t border-[#1A1E1A] hover:bg-[#141814]">
              <td className={`${tdCls} font-semibold`}>{r.symbol}</td>
              <td className={`${tdCls} text-right tabular-nums`}>{fmtPrice(r.price)}</td>
              <td className={`${tdCls} text-right tabular-nums ${r.ch24 >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>{signedPct(r.ch24, 1)}</td>
              <td className={`${tdCls} text-right tabular-nums`}>{fmtUsd(r.quoteVol)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export default function MarketToday({ onOpen }: { onOpen: (sym: string) => void }) {
  const [data, setData] = useState<MarketTodayData | null>(null);
  const [error, setError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  usePolling(async (signal) => {
    try {
      const r = await fetch("/api/market-today", { cache: "no-store", signal });
      if (!r.ok) throw new Error(String(r.status));
      const d = (await r.json()) as MarketTodayData;
      if (signal.aborted) return;
      setData(d);
      setError(false);
    } catch {
      if (!signal.aborted) setError(!data);
    }
  }, 60_000, [reloadKey]);

  if (!data) {
    return (
      <div className="space-y-4">
        <ToolHeader eyebrow="DAILY BRIEF · BINANCE USDT-M" title="Crypto Market Today" description="Satu halaman angka pasar: arah, breadth, posisi, funding, OI, sektor, movers, dan likuidasi terbaru." />
        <DataState loading={!error} error={error} empty="Ringkasan pasar belum tersedia." onRetry={() => setReloadKey((k) => k + 1)} />
      </div>
    );
  }

  const p = data.positioning;
  const greenShare = data.meta.pairs ? (data.meta.green / data.meta.pairs) * 100 : 0;
  const headline = data.meta.direction === "up" ? "Pasar condong naik" : data.meta.direction === "down" ? "Pasar condong turun" : "Pasar campuran / sideways";
  const btcWhaleDelta = p.btcWhaleLong !== null && p.btcWhaleLong24hAgo !== null ? p.btcWhaleLong - p.btcWhaleLong24hAgo : null;

  return (
    <div className="space-y-4">
      <ToolHeader
        eyebrow="DAILY BRIEF · BINANCE USDT-M"
        title={`Crypto Market Today: ${headline}`}
        description={`Ringkasan rolling 24 jam diperbarui ${timeAgo(data.meta.updated)}. Angka adalah fakta deskriptif dari Binance/scanner WhaleGlass, bukan prediksi.`}
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard label="TOP-100 TERTIMBANG VOLUME" value={signedPct(data.meta.weightedChangePct, 2)} sub="perubahan 24j rata-rata berbobot quote volume" tone={(data.meta.weightedChangePct ?? 0) >= 0 ? "up" : "down"} />
        <StatCard label="BREADTH" value={`${data.meta.green}/${data.meta.pairs}`} sub={`${greenShare.toFixed(1)}% hijau · ${data.meta.red} merah`} tone={greenShare >= 50 ? "up" : "down"} />
        <StatCard label="OI 24J" value={signedPct(p.oiChange24Pct, 2)} sub={`${fmtUsd(p.oiNowUsd)} pada ${p.oiPairs} pair berpasangan`} tone={(p.oiChange24Pct ?? 0) >= 0 ? "up" : "down"} />
        <StatCard label="FUNDING TOP-100" value={signedPct(p.fundingAveragePct, 4)} sub={`median semua pair ${signedPct(p.fundingMedianPct, 4)}`} tone={(p.fundingAveragePct ?? 0) >= 0 ? "up" : "down"} />
        <StatCard label="BTC WHALE LONG" value={p.btcWhaleLong !== null ? `${p.btcWhaleLong.toFixed(1)}%` : "—"} sub={btcWhaleDelta !== null ? `${btcWhaleDelta >= 0 ? "+" : ""}${btcWhaleDelta.toFixed(1)} pp vs 24j lalu` : "data 24j belum cukup"} />
      </div>

      <section className={`${panelCls} p-4`}>
        <div className="grid gap-4 md:grid-cols-[1fr_auto] md:items-center">
          <div>
            <h2 className="text-sm font-semibold">Benchmark</h2>
            <div className="mt-2 flex flex-wrap gap-2">
              {data.meta.benchmarks.map((b) => (
                <button key={b.symbol} type="button" onClick={() => onOpen(b.symbol)} className="rounded border border-[#2A302A] bg-[#0B0D0B] px-3 py-2 text-left hover:border-[#96E75B]/40">
                  <span className="font-semibold">{b.symbol}</span> <span className="text-[#8A928A]">{fmtPrice(b.price)}</span>{" "}
                  <b className={b.ch24 >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}>{signedPct(b.ch24, 2)}</b>
                </button>
              ))}
            </div>
          </div>
          <div className="grid min-w-[260px] gap-2">
            <div><span className="text-[10px] text-[#7E887E]">MEDIAN CROWD LONG</span>{p.crowdMedianLong !== null ? <LongBar pct={p.crowdMedianLong} /> : "—"}</div>
            <div><span className="text-[10px] text-[#7E887E]">MEDIAN WHALE LONG</span>{p.whaleMedianLong !== null ? <LongBar pct={p.whaleMedianLong} /> : "—"}</div>
          </div>
        </div>
      </section>

      <div className="grid gap-3 xl:grid-cols-3">
        <MoverTable title="Top gainers 24j" rows={data.movers.gainers} onOpen={onOpen} />
        <MoverTable title="Top losers 24j" rows={data.movers.losers} onOpen={onOpen} />
        <MoverTable title="Volume terbesar" rows={data.movers.volume} onOpen={onOpen} />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <section className={`${panelCls} p-4`}>
          <h3 className="text-sm font-semibold">Sektor (rata-rata sederhana 24j)</h3>
          <div className="mt-3 space-y-2">
            {data.sectors.map((s) => (
              <div key={s.name} className="grid grid-cols-[92px_1fr_70px] items-center gap-2 text-xs">
                <span>{s.name}</span>
                <div className="h-2 overflow-hidden rounded bg-[#1A1E1A]">
                  <div className={`h-full ${(s.changePct ?? 0) >= 0 ? "bg-[#96E75B]" : "bg-[#F2555A]"}`} style={{ width: `${Math.min(100, Math.abs(s.changePct ?? 0) * 8)}%` }} />
                </div>
                <b className={`text-right ${(s.changePct ?? 0) >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>{signedPct(s.changePct, 2)}</b>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] text-[#7E887E]">Klasifikasi adalah kurasi kasar untuk membaca rotasi; bukan indeks resmi.</p>
        </section>

        <section className={`${panelCls} overflow-hidden`}>
          <h3 className="px-4 pt-4 text-sm font-semibold">Likuidasi pada tape terbaru</h3>
          {data.liquidationsRecent.length ? (
            <table className="mt-2 w-full text-xs">
              <thead className="text-left text-[10px] text-[#8A928A]"><tr><th className={thCls}>Token</th><th className={`${thCls} text-right`}>Long liq.</th><th className={`${thCls} text-right`}>Short liq.</th><th className={`${thCls} text-right`}>Jumlah</th></tr></thead>
              <tbody>
                {data.liquidationsRecent.map((r) => (
                  <tr key={r.symbol} onClick={() => onOpen(r.symbol)} className="cursor-pointer border-t border-[#1A1E1A] hover:bg-[#141814]">
                    <td className={`${tdCls} font-semibold`}>{r.symbol}</td>
                    <td className={`${tdCls} text-right text-[#F2555A]`}>{fmtUsd(r.longUsd)}</td>
                    <td className={`${tdCls} text-right text-[#96E75B]`}>{fmtUsd(r.shortUsd)}</td>
                    <td className={`${tdCls} text-right`}>{r.longCount + r.shortCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="p-4 text-xs text-[#7E887E]">Belum ada force-order pada buffer tape instance ini.</p>}
          <p className="p-4 text-[11px] leading-relaxed text-[#7E887E]">{data.meta.note}</p>
        </section>
      </div>

      <p className="text-[11px] leading-relaxed text-[#7E887E]">Kalender ekonomi eksternal tidak disematkan karena WhaleGlass belum memiliki sumber jadwal yang andal dan berlisensi jelas; tanggal yang kedaluwarsa lebih buruk daripada tidak menampilkannya.</p>
    </div>
  );
}
