"use client";

import { useMemo, useState } from "react";
import { fmtDate, fmtPrice, timeAgo } from "@/lib/market/format";
import { usePolling } from "./usePolling";
import { DataState, panelCls, signedPct, StatCard, ToolHeader } from "./ToolBits";

interface SignalDetailData {
  ok: boolean;
  locked: boolean;
  fresh?: boolean;
  signal?: {
    id: string;
    symbol: string;
    source: string;
    ts: number;
    alertPrice: number;
    startPrice: number;
    high24AtAlert: number;
    riseFromLowPct: number;
    status: string;
    episodeState: string | null;
  };
  path?: {
    lastPrice: number | null;
    gainNowPct: number | null;
    peakPrice: number | null;
    peakPct: number | null;
    peakTs: number | null;
    peakAfterSec: number | null;
    dipBeforePeakPrice: number | null;
    dipBeforePeakPct: number | null;
    dipBeforePeakTs: number | null;
    troughPrice: number | null;
    troughPct: number | null;
    troughTs: number | null;
  };
  series?: [number, number][];
  interval?: string;
  activeSignals?: { id: string; symbol: string; ts: number; alertPrice: number; source: string; status: string }[];
}

function duration(sec: number | null | undefined): string {
  if (sec === null || sec === undefined) return "—";
  if (sec < 3600) return `${Math.round(sec / 60)} menit`;
  if (sec < 86400) return `${Math.round(sec / 360) / 10} jam`;
  return `${Math.round(sec / 8640) / 10} hari`;
}

export default function SignalDetail({
  signalId,
  symbol,
  pro,
  onBack,
  onOpenToken,
  onOpenSignal,
  onUnlockPro,
}: {
  signalId?: string | null;
  symbol: string;
  pro: boolean;
  onBack: () => void;
  onOpenToken: (sym: string) => void;
  onOpenSignal: (signal: { id: string; symbol: string }) => void;
  onUnlockPro: () => void;
}) {
  const [data, setData] = useState<SignalDetailData | null>(null);
  const [error, setError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  usePolling(async (pollSignal) => {
    try {
      const query = signalId ? `id=${encodeURIComponent(signalId)}` : `symbol=${encodeURIComponent(symbol)}`;
      const r = await fetch(`/api/signal?${query}`, { cache: "no-store", signal: pollSignal });
      if (!r.ok) throw new Error(String(r.status));
      const d = (await r.json()) as SignalDetailData;
      if (pollSignal.aborted) return;
      setData(d);
      setError(false);
    } catch {
      if (!pollSignal.aborted) setError(!data);
    }
  }, 60_000, [signalId, symbol, reloadKey, pro]);

  const chart = useMemo(() => {
    const series = data?.series ?? [];
    if (!series.length || !data?.signal) return null;
    const width = 760;
    const height = 240;
    const values = series.map(([, v]) => v);
    const min = Math.min(...values, data.signal.alertPrice);
    const max = Math.max(...values, data.signal.alertPrice);
    const span = Math.max(max - min, max * 0.001, 1e-12);
    const x = (i: number) => (series.length <= 1 ? 0 : (i / (series.length - 1)) * width);
    const y = (v: number) => height - ((v - min) / span) * (height - 20) - 10;
    const points = series.map(([, v], i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
    const area = `0,${height} ${points} ${width},${height}`;
    return { width, height, points, area, alertY: y(data.signal.alertPrice), min, max };
  }, [data]);

  if (!data) {
    return (
      <div className="space-y-4">
        <button type="button" onClick={onBack} className="text-xs text-[#8A928A] hover:text-white">← Kembali ke log sinyal</button>
        <DataState loading={!error} error={error} empty="Sinyal tidak ditemukan." onRetry={() => setReloadKey((k) => k + 1)} />
      </div>
    );
  }
  if (data.locked || !data.signal || !data.path) {
    return (
      <div className="space-y-4">
        <button type="button" onClick={onBack} className="text-xs text-[#8A928A] hover:text-white">← Kembali ke log sinyal</button>
        <ToolHeader eyebrow="PUMP SIGNAL · FRESH" title="Sinyal fresh khusus Pro" description="Untuk mencegah kebocoran paywall, server tidak mengirim harga, jalur, atau detail sinyal yang berumur kurang dari 24 jam kepada tamu." />
        <div className={`${panelCls} p-6 text-center`}>
          <div className="text-3xl">🔒</div>
          <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-[#8A928A]">Sinyal ini dibuat {data.signal?.ts ? timeAgo(data.signal.ts) : "baru-baru ini"}. Setelah berusia 24 jam, detailnya menjadi publik untuk audit.</p>
          <button type="button" onClick={onUnlockPro} className="mt-4 rounded bg-[#E2E5E0] px-4 py-2 text-xs font-bold text-[#070807]">DAPATKAN PRO</button>
        </div>
      </div>
    );
  }

  const s = data.signal;
  const p = data.path;
  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="text-xs text-[#8A928A] hover:text-white">← Kembali ke log sinyal</button>
      <ToolHeader
        eyebrow={`PUMP SIGNAL · ${s.source === "rate2" ? "PUMP RATE V2" : s.source === "rate" ? "PUMP RATE V1" : s.source === "gate2" ? "PUMP GATE FLOW" : s.source === "gate" ? "PUMP GATE" : s.source.toUpperCase()} · ${s.status}`}
        title={`${s.symbol} pump signal`}
        description={`Terdeteksi ${timeAgo(s.ts)} pada ${new Date(s.ts * 1000).toLocaleString("id-ID")} setelah naik ${signedPct(s.riseFromLowPct, 1)} dari low rolling 24 jam. Jalur di bawah direkonstruksi dari candle ${data.interval}.`}
      >
        <button type="button" onClick={() => onOpenToken(s.symbol)} className="rounded border border-[#96E75B]/40 bg-[#96E75B]/10 px-3 py-2 text-xs text-[#96E75B]">Chart & positioning →</button>
      </ToolHeader>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard label="HARGA ALERT" value={fmtPrice(s.alertPrice)} sub={`start low ${fmtPrice(s.startPrice)}`} />
        <StatCard label="SEKARANG" value={p.lastPrice !== null ? fmtPrice(p.lastPrice) : "—"} sub={signedPct(p.gainNowPct, 1)} tone={(p.gainNowPct ?? 0) >= 0 ? "up" : "down"} />
        <StatCard label="PUNCAK SEJAK ALERT" value={signedPct(p.peakPct, 1)} sub={`${p.peakPrice !== null ? fmtPrice(p.peakPrice) : "—"} · dalam ${duration(p.peakAfterSec)}`} tone="up" />
        <StatCard label="DIP SEBELUM PUNCAK" value={signedPct(p.dipBeforePeakPct, 1)} sub={p.dipBeforePeakPrice ? fmtPrice(p.dipBeforePeakPrice) : "—"} tone={(p.dipBeforePeakPct ?? 0) < 0 ? "down" : "neutral"} />
        <StatCard label="TITIK TERENDAH" value={signedPct(p.troughPct, 1)} sub={`${p.troughPrice !== null ? fmtPrice(p.troughPrice) : "—"}${p.troughTs ? ` · ${fmtDate(p.troughTs)}` : ""}`} tone="down" />
        <StatCard label="STATUS EPISODE" value={s.episodeState ?? s.status} sub="SURVIVED mensyaratkan tidak ada close 1m di bawah −5% selama 24j" />
      </div>

      <section className={`${panelCls} p-4`}>
        <div className="mb-2 flex flex-wrap justify-between gap-2 text-[11px] text-[#7E887E]">
          <span>Garis kuning putus-putus = harga alert.</span>
          {chart && <span>Range jalur {fmtPrice(chart.min)} – {fmtPrice(chart.max)}</span>}
        </div>
        {chart ? (
          <svg viewBox={`0 0 ${chart.width} ${chart.height}`} role="img" aria-label={`Jalur harga ${s.symbol} sejak sinyal`} className="h-60 w-full">
            <defs>
              <linearGradient id="signal-area" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#96E75B" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#96E75B" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            <line x1="0" x2={chart.width} y1={chart.alertY} y2={chart.alertY} stroke="#E7C75B" strokeDasharray="5 4" />
            <polygon points={chart.area} fill="url(#signal-area)" />
            <polyline points={chart.points} fill="none" stroke={(p.gainNowPct ?? 0) >= 0 ? "#96E75B" : "#F2555A"} strokeWidth="2" vectorEffect="non-scaling-stroke" />
          </svg>
        ) : <p className="p-6 text-sm text-[#8A928A]">Candle historis tidak tersedia untuk rekonstruksi.</p>}
      </section>

      <section className={`${panelCls} p-4`}>
        <h3 className="text-sm font-semibold">Sinyal lain yang masih tracking</h3>
        <div className="mt-3 flex flex-wrap gap-2">
          {(data.activeSignals ?? []).map((a) => (
            <button key={a.id} type="button" onClick={() => onOpenSignal({ id: a.id, symbol: a.symbol })} className="rounded border border-[#2A302A] bg-[#0B0D0B] px-3 py-2 text-left text-xs hover:border-[#96E75B]/40">
              <b>{a.symbol}</b><span className="ml-2 text-[#7E887E]">{timeAgo(a.ts)} · {fmtPrice(a.alertPrice)}</span>
            </button>
          ))}
          {(data.activeSignals ?? []).length === 0 && <span className="text-xs text-[#7E887E]">Tidak ada sinyal aktif yang dapat ditampilkan pada tingkat akses ini.</span>}
        </div>
      </section>
      <p className="text-[11px] leading-relaxed text-[#7E887E]">Puncak dan dip adalah statistik jalur, bukan instruksi entry/exit dan bukan return bersih. Volume, OI, dan funding historis pada momen sinyal memerlukan arsip snapshot yang lebih lengkap; lihat chart token untuk konteks saat ini.</p>
    </div>
  );
}
