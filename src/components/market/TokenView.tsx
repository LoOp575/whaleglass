"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ColorType,
  createChart,
  CrosshairMode,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { fmtPrice, fmtUsd, pricePrecision, timeAgo } from "@/lib/market/format";
import { track } from "./usePro";
import { usePolling } from "./usePolling";
import AiBrief from "./AiBrief";
import { calculateWmsd, type WmsdPoint } from "@/lib/market/wmsd";

interface Kline {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quote: number;
  takerBuyBase: number;
}
interface RatioPt {
  ts: number;
  longShortRatio: number;
  longPct: number;
  shortPct: number;
}
interface OiPt {
  ts: number;
  oi: number;
  notional: number;
}
export interface Entry {
  t: number;
  side: "long" | "short";
  usd: number;
}
interface ChartData {
  symbol: string;
  interval: string;
  stale: boolean;
  pro: boolean;
  locked: boolean;
  klines: Kline[];
  oiHist: OiPt[];
  fundingHist: { ts: number; rate: number; markPrice: number }[];
  cvd: { ts: number; deltaUsd: number; cvdUsd: number; cvdBase: number }[];
  netLongShort: {
    ts: number;
    cumulativeNetLongUsd: number;
    cumulativeNetShortUsd: number;
    netLongFlowUsd: number;
    netShortFlowUsd: number;
  }[];
  liquidations: { symbol: string; t: number; side: "long" | "short"; usd: number | null; price: number }[];
}

const CHART_INTERVALS = ["5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d", "1w"] as const;
const INTERVAL_SECONDS: Record<string, number> = {
  "5m": 300,
  "15m": 900,
  "30m": 1800,
  "1h": 3600,
  "2h": 7200,
  "4h": 14400,
  "6h": 21600,
  "12h": 43200,
  "1d": 86400,
  "1w": 604800,
};

function MiniBars({ values, up }: { values: number[]; up?: boolean[] }) {
  const max = Math.max(1, ...values.map((v) => Math.abs(v)));
  return (
    <div className="flex h-20 items-end gap-[2px]" role="img" aria-label="Volume chart">
      {values.map((v, i) => (
        <div
          key={i}
          className={`min-w-[2px] flex-1 ${(up?.[i] ?? v >= 0) ? "bg-[#96E75B]/70" : "bg-[#F2555A]/70"}`}
          style={{ height: `${Math.max(2, (Math.abs(v) / max) * 100)}%` }}
          title={fmtUsd(v)}
        />
      ))}
    </div>
  );
}

function MiniLines({ series }: { series: { values: number[]; color: string }[] }) {
  const all = series.flatMap((s) => s.values).filter(Number.isFinite);
  if (!all.length) return <div className="py-6 text-center text-xs text-[#7E887E]">Belum ada data.</div>;
  const min = Math.min(...all, 0);
  const max = Math.max(...all, 0);
  const span = Math.max(max - min, 1e-9);
  const width = 560;
  const height = 120;
  const points = (values: number[]) => values.map((v, i) => `${values.length <= 1 ? 0 : (i / (values.length - 1)) * width},${height - ((v - min) / span) * (height - 12) - 6}`).join(" ");
  const zeroY = height - ((0 - min) / span) * (height - 12) - 6;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-28 w-full" role="img" aria-label="Chart indikator token">
      <line x1="0" x2={width} y1={zeroY} y2={zeroY} stroke="#3A423A" strokeDasharray="4 4" />
      {series.map((s, i) => <polyline key={i} points={points(s.values)} fill="none" stroke={s.color} strokeWidth="2" vectorEffect="non-scaling-stroke" />)}
    </svg>
  );
}

function LongPositionRow({
  label,
  pct,
  ago24,
  ago7d,
  note,
}: {
  label: string;
  pct: number | null;
  ago24: number | null;
  ago7d: number | null;
  note: string;
}) {
  const safePct = pct === null ? 50 : Math.max(0, Math.min(100, pct));
  const comparison = (value: number | null) => {
    if (pct === null || value === null) return "—";
    const delta = pct - value;
    return `${value.toFixed(1)}% (${delta >= 0 ? "+" : ""}${delta.toFixed(1)} pp)`;
  };
  return (
    <div className="rounded-2xl border border-[#2A302A] bg-[#0B0D0B] p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[10px] font-semibold tracking-[0.16em] text-[#8A928A]">{label}</div>
          <div className="mt-1 font-sans text-xs text-[#647064]">{note}</div>
        </div>
        <div className={`font-mono text-3xl font-black tabular-nums ${pct !== null && pct < 50 ? "text-[#F2555A]" : "text-[#96E75B]"}`}>
          {pct === null ? "…" : `${pct.toFixed(1)}%`}
        </div>
      </div>
      <div className="relative mt-4 flex h-3 overflow-hidden rounded-full bg-[#F2555A]" aria-hidden="true">
        <div className="h-full bg-[#96E75B] transition-[width] duration-500" style={{ width: `${safePct}%` }} />
        <span className="absolute left-1/2 top-0 h-full w-px bg-[#070807]" />
      </div>
      <div className="mt-1.5 flex justify-between font-mono text-[10px] tabular-nums text-[#7E887E]">
        <span>{pct === null ? "long …" : `long ${pct.toFixed(1)}%`}</span>
        <span>{pct === null ? "short …" : `short ${(100 - pct).toFixed(1)}%`}</span>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-[#1E231E] pt-3 text-[10px]">
        <div>
          <dt className="tracking-[0.12em] text-[#647064]">24J LALU</dt>
          <dd className="mt-1 font-mono text-[11px] font-bold text-[#C9CEC6]">{comparison(ago24)}</dd>
        </div>
        <div>
          <dt className="tracking-[0.12em] text-[#647064]">7 HARI LALU</dt>
          <dd className="mt-1 font-mono text-[11px] font-bold text-[#C9CEC6]">{comparison(ago7d)}</dd>
        </div>
      </dl>
    </div>
  );
}

interface TokenData {
  symbol: string;
  price: number;
  ch24: number;
  high24: number;
  low24: number;
  quoteVol: number;
  degraded: boolean;
  priceSource?: "binance" | "scanner-memory" | "none";
  priceTs?: number | null;
  histSource?: { whale: string; crowd: string; oi: string };
  histLatestTs?: { whale: number | null; crowd: number | null; oi: number | null };
  histStale?: { whale: boolean; crowd: boolean; oi: boolean };
  klinesStale: boolean;
  wl: number | null;
  cr: number | null;
  gap: number | null;
  rise24: number | null;
  whaleHist: RatioPt[];
  crowdHist: RatioPt[];
  oiHist: OiPt[];
  klines: Kline[];
  timeline: { t: number; text: string }[];
  pro: boolean;
  locked: boolean;
  entries: Entry[] | null;
}

const C = {
  bg: "#0E110E",
  grid: "#161A16",
  border: "#1E231E",
  text: "#8A928A",
  whale: "#96E75B",
  crowd: "#8A928A",
  oi: "#D9B44A",
  up: "#96E75B",
  down: "#F2555A",
};

function baseOptions(width: number, height: number) {
  return {
    width,
    height,
    layout: {
      background: { type: ColorType.Solid, color: C.bg },
      textColor: C.text,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      fontSize: 10,
    },
    grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
    rightPriceScale: { borderColor: C.border },
    timeScale: { borderColor: C.border, timeVisible: true, secondsVisible: false },
    crosshair: { mode: CrosshairMode.Normal },
  } as const;
}

/** fakeLocked replica: grey sinus placeholder — nothing readable, exactly like the original. */
function fakeEntries(): Entry[] {
  return Array.from({ length: 12 }, (_, i) => {
    const w = 0.55 + 0.25 * Math.sin(i / 9) + 0.12 * Math.sin(i / 3.7);
    return {
      t: Math.floor(Date.now() / 1000) - i * 900,
      side: Math.sin(i / 1.7) > 0 ? "long" : "short",
      usd: Math.round(w * 1_480_000),
    };
  });
}

export default function TokenView({
  symbol,
  pro,
  proKey = 0,
  onBack,
  backLabel = "Papan",
  onUnlockPro,
  onProChanged,
}: {
  symbol: string;
  pro: boolean;
  proKey?: number;
  onBack: () => void;
  backLabel?: string;
  onUnlockPro: () => void;
  onProChanged: () => void;
}) {
  const [data, setData] = useState<TokenData | null>(null);
  const [chartData, setChartData] = useState<ChartData | null>(null);
  const [chartInterval, setChartInterval] = useState<string>("15m");
  const [loadError, setLoadError] = useState(false);
  const [live, setLive] = useState<{ price: number; ch: number } | null>(null);
  const [wsOk, setWsOk] = useState<"connecting" | "live" | "poll">("connecting");
  const priceRef = useRef<number | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const whaleRef = useRef<ISeriesApi<"Line"> | null>(null);
  const crowdRef = useRef<ISeriesApi<"Line"> | null>(null);
  const midRef = useRef<ISeriesApi<"Line"> | null>(null);
  const oiRef = useRef<ISeriesApi<"Area"> | null>(null);
  const wmsdRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const [wmsdEnabled, setWmsdEnabled] = useState(true);
  const [wmsdLatest, setWmsdLatest] = useState<WmsdPoint | null>(null);
  const volumeRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const hasDataRef = useRef(false);
  const loadInFlightRef = useRef(false);
  const liveCandleRef = useRef<{
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
  } | null>(null);

  const priceKlines = chartData?.klines?.length ? chartData.klines : data?.klines ?? [];
  const priceKlinesStale = chartData?.klines?.length ? chartData.stale : data?.klinesStale ?? true;

  const priceEl = useRef<HTMLDivElement>(null);
  const ratioEl = useRef<HTMLDivElement>(null);
  const oiEl = useRef<HTMLDivElement>(null);
  const wmsdEl = useRef<HTMLDivElement>(null);
  const chartsRef = useRef<IChartApi[]>([]);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (loadInFlightRef.current) return;
      loadInFlightRef.current = true;
      try {
        const r = await fetch(`/api/token?symbol=${encodeURIComponent(symbol)}`, {
          cache: "no-store",
          signal,
        });
        if (!r.ok) throw new Error(`token ${r.status}`);
        const next = (await r.json()) as TokenData;
        if (signal?.aborted) return;
        setData(next);
        setLoadError(false);
      } catch {
        if (!signal?.aborted) setLoadError(true);
      } finally {
        loadInFlightRef.current = false;
      }
    },
    [symbol]
  );

  usePolling((signal) => load(signal), 30_000, [load, proKey]);

  const loadChart = useCallback(async (signal?: AbortSignal) => {
    try {
      const r = await fetch(`/api/chart-data?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(chartInterval)}&limit=192`, {
        cache: "no-store",
        signal,
      });
      if (!r.ok) throw new Error(`chart-data ${r.status}`);
      const next = (await r.json()) as ChartData;
      if (!signal?.aborted) setChartData(next);
    } catch {
      // Token payload keeps the legacy 15m chart usable if only the richer
      // timeframe endpoint fails.
    }
  }, [symbol, chartInterval]);

  usePolling((signal) => loadChart(signal), 60_000, [loadChart, proKey]);

  // ---- live price: Binance WS first (their exact approach), polling fallback ----
  useEffect(() => {
    let ws: WebSocket | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    let guard: ReturnType<typeof setTimeout> | null = null;
    let opened = false;
    let disposed = false;
    let pullInFlight = false;
    let pull: (() => Promise<void>) | null = null;
    const sym = encodeURIComponent(symbol.toLowerCase());

    const startPolling = () => {
      if (poll || disposed) return;
      setWsOk("poll");
      pull = async () => {
        if (disposed || pullInFlight || document.visibilityState !== "visible") return;
        pullInFlight = true;
        try {
          const r = await fetch(`/api/ticker?symbol=${encodeURIComponent(symbol)}`, { cache: "no-store" });
          if (!r.ok) return;
          const d = await r.json();
          if (!disposed && d.price) setLive({ price: d.price, ch: d.ch24 });
        } catch {
          /* ignore */
        } finally {
          pullInFlight = false;
        }
      };
      void pull();
      poll = setInterval(() => void pull?.(), 5_000);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void pull?.();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    try {
      ws = new WebSocket(`wss://fstream.binance.com/ws/${sym}@ticker`);
      guard = setTimeout(() => {
        if (!opened) startPolling();
      }, 6_000);
      ws.onopen = () => {
        opened = true;
        if (guard) clearTimeout(guard);
        setWsOk("live");
      };
      ws.onmessage = (ev) => {
        try {
          const d = JSON.parse(ev.data);
          setLive({ price: parseFloat(d.c), ch: parseFloat(d.P) });
        } catch { /* ignore */ }
      };
      ws.onerror = startPolling;
      ws.onclose = () => {
        if (opened) startPolling();
      };
    } catch {
      startPolling();
    }
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (guard) clearTimeout(guard);
      ws?.close();
      if (poll) clearInterval(poll);
    };
  }, [symbol]);

  // ---- charts: dibuat SEKALI saat mount; data diperbarui in-place ----
  // (Sebelumnya chart dibuat ulang setiap refresh 30 dtk sehingga zoom/pan
  // pengguna ter-reset. Sekarang rentang waktu yang sedang dilihat disimpan
  // dan dipulihkan setelah setData.)
  useEffect(() => {
    if (!priceEl.current || !ratioEl.current || !oiEl.current || !wmsdEl.current) return;
    const w = priceEl.current.clientWidth || priceEl.current.parentElement?.clientWidth || 600;

    const c1 = createChart(priceEl.current, baseOptions(w, 280));
    const candles = c1.addCandlestickSeries({
      upColor: C.up,
      downColor: C.down,
      borderVisible: false,
      wickUpColor: C.up,
      wickDownColor: C.down,
    });
    const volume = c1.addHistogramSeries({
      priceFormat: { type: "volume" },
      priceScaleId: "volume",
      lastValueVisible: false,
      priceLineVisible: false,
    });
    c1.priceScale("right").applyOptions({ scaleMargins: { top: 0.05, bottom: 0.24 } });
    c1.priceScale("volume").applyOptions({ scaleMargins: { top: 0.78, bottom: 0 } });

    const c2 = createChart(ratioEl.current, baseOptions(w, 130));
    // Skala rasio dikunci 0–100% agar perubahan kecil (mis. 49→51%) tidak
    // terlihat dramatis gara-gara auto-scale.
    const ratioScale = {
      autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
    };
    const whaleLine = c2.addLineSeries({ color: C.whale, lineWidth: 2, priceLineVisible: false, ...ratioScale });
    const crowdLine = c2.addLineSeries({ color: C.crowd, lineWidth: 1, priceLineVisible: false, ...ratioScale });
    const midLine = c2.addLineSeries({
      color: "#3A423A",
      lineWidth: 1,
      lineStyle: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      ...ratioScale,
    });

    const c3 = createChart(oiEl.current, baseOptions(w, 110));
    const oi = c3.addAreaSeries({
      lineColor: C.oi,
      topColor: "rgba(217,180,74,0.25)",
      bottomColor: "rgba(217,180,74,0.02)",
      lineWidth: 2,
      priceLineVisible: false,
    });

    const c4 = createChart(wmsdEl.current, baseOptions(w, 120));
    const wmsd = c4.addHistogramSeries({
      priceLineVisible: false,
      lastValueVisible: true,
      priceFormat: { type: "price", precision: 1, minMove: 0.1 },
    });
    c4.priceScale("right").applyOptions({ scaleMargins: { top: 0.12, bottom: 0.08 } });

    candleRef.current = candles;
    volumeRef.current = volume;
    whaleRef.current = whaleLine;
    crowdRef.current = crowdLine;
    midRef.current = midLine;
    oiRef.current = oi;
    wmsdRef.current = wmsd;
    const charts = [c1, c2, c3, c4];
    chartsRef.current = charts;

    // Sinkronisasi pane menurut RENTANG WAKTU. Pane harga (15m) dan pane
    // rasio/OI (1j) punya jumlah bar berbeda, jadi indeks logis tidak sejajar.
    let syncing = false;
    charts.forEach((ch) => {
      ch.timeScale().subscribeVisibleTimeRangeChange((range) => {
        if (syncing || !range) return;
        syncing = true;
        charts.forEach((o) => {
          if (o !== ch) {
            try {
              o.timeScale().setVisibleRange(range);
            } catch {
              /* rentang di luar data pane lain */
            }
          }
        });
        syncing = false;
      });
    });

    const ro = new ResizeObserver(() => {
      const nw = priceEl.current?.clientWidth ?? w;
      charts.forEach((ch) => ch.applyOptions({ width: nw }));
    });
    ro.observe(priceEl.current);

    return () => {
      ro.disconnect();
      charts.forEach((ch) => ch.remove());
      chartsRef.current = [];
      candleRef.current = null;
      volumeRef.current = null;
      whaleRef.current = null;
      crowdRef.current = null;
      midRef.current = null;
      oiRef.current = null;
      wmsdRef.current = null;
      hasDataRef.current = false;
      liveCandleRef.current = null;
    };
  }, []);

  // Data baru -> update series yang ada, pertahankan rentang waktu terlihat.
  useEffect(() => {
    const candles = candleRef.current;
    const whaleLine = whaleRef.current;
    const crowdLine = crowdRef.current;
    const midLine = midRef.current;
    const oi = oiRef.current;
    const volume = volumeRef.current;
    const wmsd = wmsdRef.current;
    if (!data || !candles || !whaleLine || !crowdLine || !midLine || !oi || !volume || !wmsd) return;

    const charts = chartsRef.current;
    // Cukup simpan rentang pane harga — sinkronisasi waktu akan meneruskannya
    // ke pane lain. Memulihkan tiga rentang berbeda hanya akan saling menimpa.
    let saved: ReturnType<IChartApi["timeScale"]>["getVisibleRange"] extends () => infer R ? R : null = null;
    if (hasDataRef.current && charts[0]) {
      try {
        saved = charts[0].timeScale().getVisibleRange();
      } catch {
        saved = null;
      }
    }

    const pf = pricePrecision(data.price);
    candles.applyOptions({
      priceFormat: { type: "price", precision: pf.precision, minMove: pf.minMove },
    });
    // Pertahanan klien terhadap duplikat/outlier payload: lightweight-charts
    // mensyaratkan waktu unik menaik, dan satu nilai rusak dapat merusak
    // domain seluruh pane. API juga men-dedupe di server.
    const cleanRaw = [...new Map(priceKlines.map((k) => [k.time, k])).values()]
      .filter(
        (k) =>
          Number.isFinite(k.time) &&
          k.time > 0 &&
          [k.open, k.high, k.low, k.close].every((v) => Number.isFinite(v) && v > 0)
      )
      .sort((a, b) => a.time - b.time);
    const cleanKlines = cleanRaw.map((k) => ({
        time: k.time as UTCTimestamp,
        open: k.open,
        high: Math.max(k.high, k.open, k.close),
        low: Math.min(k.low, k.open, k.close),
        close: k.close,
      }));
    liveCandleRef.current = null;
    candles.setData(cleanKlines);
    volume.setData(cleanRaw.map((k) => ({
      time: k.time as UTCTimestamp,
      value: Number.isFinite(k.volume) && k.volume > 0 ? k.volume : 0,
      color: k.close >= k.open ? "rgba(150,231,91,0.45)" : "rgba(242,85,90,0.45)",
    })));

    const wmsdRows = calculateWmsd(priceKlines.map((k) => ({ time: k.time, close: k.close })));
    wmsd.setData(wmsdRows.map((point) => ({
      time: point.time as UTCTimestamp,
      value: point.score,
      color: point.direction > 0
        ? "rgba(150,231,91,0.72)"
        : point.direction < 0
          ? "rgba(242,85,90,0.72)"
          : "rgba(138,146,138,0.55)",
    })));
    setWmsdLatest(wmsdRows.length ? wmsdRows[wmsdRows.length - 1] : null);

    const lastCandleTime = cleanKlines[cleanKlines.length - 1]?.time ?? 0;
    const markers =
      chartInterval === "15m" && data.pro && data.entries
        ? [...data.entries]
            .filter((e) => e.t <= Number(lastCandleTime))
            .sort((a, b) => a.t - b.t)
            .map((e) => ({
              time: e.t as UTCTimestamp,
              position: e.side === "long" ? ("belowBar" as const) : ("aboveBar" as const),
              color: e.side === "long" ? C.up : C.down,
              shape: e.side === "long" ? ("arrowUp" as const) : ("arrowDown" as const),
              text: fmtUsd(e.usd),
            }))
        : [];
    candles.setMarkers(markers);

    const ratioData = (rows: RatioPt[]) =>
      [...new Map(rows.map((pt) => [pt.ts, pt])).values()]
        .sort((a, b) => a.ts - b.ts)
        .map((pt) => ({
          time: pt.ts as UTCTimestamp,
          value: Math.min(100, Math.max(0, pt.longPct)),
        }));
    const whaleData = ratioData(data.whaleHist);
    whaleLine.setData(whaleData);
    crowdLine.setData(ratioData(data.crowdHist));
    midLine.setData(whaleData.map((pt) => ({ time: pt.time, value: 50 })));
    oi.setData(
      [...new Map((chartData?.oiHist?.length ? chartData.oiHist : data.oiHist).map((pt) => [pt.ts, pt])).values()]
        .filter((pt) => Number.isFinite(pt.notional) && pt.notional > 0)
        .sort((a, b) => a.ts - b.ts)
        .map((pt) => ({ time: pt.ts as UTCTimestamp, value: pt.notional }))
    );

    // Pulihkan rentang hanya bila pengguna sedang menelusuri riwayat. Bila
    // tepi kanan rentang sudah mencapai candle terakhir, pengguna sedang
    // mengikuti harga live — biarkan chart bergeser ke data terbaru.
    const lastT = priceKlines[priceKlines.length - 1]?.time ?? 0;
    if (hasDataRef.current && saved && Number(saved.to) < lastT && charts[0]) {
      try {
        charts[0].timeScale().setVisibleRange(saved);
      } catch {
        /* rentang lama di luar data baru */
      }
    }
    hasDataRef.current = true;
  }, [data, chartData, priceKlines, chartInterval]);

  // live price -> header + candle berjalan. High/low disimpan kumulatif di
  // ref; menghitung ulang dari data.klines pada setiap tick akan menghapus
  // wick ekstrem yang sempat terjadi di tengah candle.
  useEffect(() => {
    if (!live || !Number.isFinite(live.price) || live.price <= 0) return;
    priceRef.current = live.price;
    const candles = candleRef.current;
    if (!candles || !data || !priceKlines.length || priceKlinesStale) return;

    const last = priceKlines[priceKlines.length - 1];
    const step = INTERVAL_SECONDS[chartInterval] ?? 900;
    const curBar = chartInterval === "1w" ? last.time : Math.floor(Date.now() / 1000 / step) * step;
    const targetTime = curBar > last.time ? curBar : last.time;
    let current = liveCandleRef.current;
    if (!current || current.time !== targetTime) {
      current =
        targetTime === last.time
          ? {
              time: last.time,
              open: last.open,
              high: Math.max(last.high, live.price),
              low: Math.min(last.low, live.price),
              close: live.price,
            }
          : {
              time: targetTime,
              open: last.close,
              high: Math.max(last.close, live.price),
              low: Math.min(last.close, live.price),
              close: live.price,
            };
    } else {
      current = {
        ...current,
        high: Math.max(current.high, live.price),
        low: Math.min(current.low, live.price),
        close: live.price,
      };
    }
    liveCandleRef.current = current;
    candles.update({ ...current, time: current.time as UTCTimestamp });
  }, [live, data, priceKlines, priceKlinesStale, chartInterval]);

  const shownEntries = data?.locked ? fakeEntries() : (data?.entries ?? []);
  const indicatorKlines = priceKlines.slice(-96);
  const cvdValues = (chartData?.cvd ?? []).slice(-192).map((p) => p.cvdUsd);
  const netLongValues = (chartData?.netLongShort ?? []).slice(-192).map((p) => p.cumulativeNetLongUsd);
  const netShortValues = (chartData?.netLongShort ?? []).slice(-192).map((p) => p.cumulativeNetShortUsd);
  const oiPoints = chartData?.oiHist?.length ? chartData.oiHist : data?.oiHist ?? [];
  const oiFirst = oiPoints[0]?.notional ?? null;
  const oiLast = oiPoints[oiPoints.length - 1]?.notional ?? null;
  const oiChangePct = oiFirst && oiLast ? ((oiLast - oiFirst) / oiFirst) * 100 : null;
  const fundingPoints = chartData?.fundingHist ?? [];
  const fundingNow = fundingPoints[fundingPoints.length - 1]?.rate ?? null;
  const fundingAvg = (hours: number) => {
    const cutoff = Math.floor(Date.now() / 1000) - hours * 3600;
    const vals = fundingPoints.filter((p) => p.ts >= cutoff).map((p) => p.rate * 100);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  };
  const changeVsAgo = (rows: RatioPt[], hours: number) => {
    if (!rows.length) return null;
    const latest = rows[rows.length - 1];
    const target = latest.ts - hours * 3600;
    const old = [...rows].reverse().find((r) => r.ts <= target);
    return old ? latest.longPct - old.longPct : null;
  };
  const whale7dDelta = changeVsAgo(data?.whaleHist ?? [], 24 * 7);
  const crowd7dDelta = changeVsAgo(data?.crowdHist ?? [], 24 * 7);
  const valueVsAgo = (rows: RatioPt[], hours: number) => {
    if (!rows.length) return null;
    const latest = rows[rows.length - 1];
    const target = latest.ts - hours * 3600;
    return [...rows].reverse().find((r) => r.ts <= target)?.longPct ?? null;
  };
  const whale24hAgo = valueVsAgo(data?.whaleHist ?? [], 24);
  const crowd24hAgo = valueVsAgo(data?.crowdHist ?? [], 24);
  const whale7dAgo = valueVsAgo(data?.whaleHist ?? [], 24 * 7);
  const crowd7dAgo = valueVsAgo(data?.crowdHist ?? [], 24 * 7);
  const positionGap = data?.wl != null && data?.cr != null ? data.wl - data.cr : null;
  const positionVerdict =
    data?.wl == null || data?.cr == null
      ? "Menunggu data posisi token ini…"
      : (data.wl >= 50) !== (data.cr >= 50)
        ? "Whale dan crowd sedang berada di sisi berlawanan."
        : data.wl >= 50
          ? "Whale dan crowd sama-sama condong long; gap menunjukkan siapa yang lebih agresif."
          : "Whale dan crowd sama-sama condong short; gap menunjukkan siapa yang lebih defensif.";
  const price = live?.price ?? data?.price ?? null;
  const ch = live?.ch ?? data?.ch24 ?? 0;
  const histLatestValues = data?.histLatestTs
    ? Object.values(data.histLatestTs).filter((v): v is number => v != null)
    : [];
  const histLatestTs = histLatestValues.length ? Math.max(...histLatestValues) : null;
  const histUsesScannerDb = data?.histSource
    ? Object.values(data.histSource).includes("scanner-db")
    : false;
  const histHasStale = data?.histStale ? Object.values(data.histStale).some(Boolean) : false;

  return (
    <div className="space-y-4">
      {/* header */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#2A302A] bg-[#0B0D0B] p-4 sm:p-5">
        <Button
          variant="outline"
          size="sm"
          onClick={onBack}
          className="border-[#2A302A] text-[#C9CEC6] hover:bg-[#1A1E1A] hover:text-[#F2F5F2]"
        >
          ← {backLabel}
        </Button>
        <div>
          <div className="text-[9px] font-semibold tracking-[0.18em] text-[#96E75B]">TOKEN FILE · WHALE VS CROWD</div>
          <h1 className="mt-0.5 font-mono text-3xl font-black tracking-tight text-[#F2F5F2]">{symbol}</h1>
        </div>
        <div className="ml-auto text-right">
          <div className="font-mono text-2xl font-black tabular-nums text-[#F2F5F2] sm:text-3xl">
            {price != null ? fmtPrice(price) : "…"}
          </div>
          <div className={`font-mono text-sm tabular-nums font-bold ${(ch ?? 0) >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>
            {(ch ?? 0) >= 0 ? "+" : ""}
            {(ch ?? 0).toFixed(2)}% <span className="font-sans text-[10px] font-semibold text-[#7E887E]">24J</span>
          </div>
        </div>
        <span className="flex items-center gap-1.5 rounded-full border border-[#2A302A] px-2.5 py-1.5 text-[10px] font-semibold text-[#8A928A]">
          <span
            className={`inline-block w-1.5 h-1.5 rounded-full ${
              wsOk === "live" ? "wg-live-dot bg-[#96E75B]" : wsOk === "poll" ? "bg-[#E0A23A]" : "bg-[#5A625A]"
            }`}
          />
          {wsOk === "live" ? "WS BINANCE" : wsOk === "poll" ? "POLLING" : "MENGHUBUNGKAN"}
        </span>
        {data?.rise24 != null && (
          <Badge className="bg-[#D9B44A]/15 text-[#D9B44A] border border-[#D9B44A]/40 hover:bg-[#D9B44A]/15">
            +{data.rise24.toFixed(1)}% dari low 24j
          </Badge>
        )}
      </div>

      {/* stats */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {[
          { label: "WHALE LONG", val: data?.wl != null ? `${data.wl.toFixed(1)}%` : "…", cls: (data?.wl ?? 50) >= 50 ? "text-[#96E75B]" : "text-[#F2555A]" },
          { label: "CROWD LONG", val: data?.cr != null ? `${data.cr.toFixed(1)}%` : "…", cls: (data?.cr ?? 50) >= 50 ? "text-[#96E75B]" : "text-[#F2555A]" },
          { label: "GAP (PP)", val: data?.wl != null && data?.cr != null ? `${data.wl - data.cr >= 0 ? "+" : "−"}${Math.abs(data.wl - data.cr).toFixed(1)}` : data?.gap != null ? data.gap.toFixed(1) : "…", cls: "text-[#F2F5F2]" },
          { label: "RASIO CROWD", val: data?.cr != null && data.cr > 0 && data.cr < 100 ? `${(data.cr / (100 - data.cr)).toFixed(2)}×` : "…", cls: "text-[#C9CEC6]" },
          { label: "FUNDING TERAKHIR", val: fundingNow != null ? `${fundingNow >= 0 ? "+" : ""}${(fundingNow * 100).toFixed(4)}%` : "…", cls: (fundingNow ?? 0) >= 0 ? "text-[#96E75B]" : "text-[#F2555A]" },
          { label: "VOL 24J", val: data ? fmtUsd(data.quoteVol) : "…", cls: "text-[#C9CEC6]" },
        ].map((s) => (
          <div key={s.label} className="rounded-2xl border border-[#2A302A] bg-[#0E110E] p-3">
            <div className="text-[9px] font-semibold tracking-[0.15em] text-[#7E887E]">{s.label}</div>
            <div className={`mt-1 font-mono text-lg font-black tabular-nums ${s.cls}`}>{s.val}</div>
          </div>
        ))}
      </div>

      <section className="rounded-2xl border border-[#2A302A] bg-[#0E110E] p-4 sm:p-5" aria-labelledby="token-position-title">
        <div className="flex flex-wrap items-start gap-3">
          <div>
            <div className="text-[9px] font-semibold tracking-[0.18em] text-[#96E75B]">POSISI SAAT INI</div>
            <h2 id="token-position-title" className="mt-1 font-sans text-2xl font-black tracking-tight text-[#F2F5F2]">
              Siapa yang long sekarang?
            </h2>
            <p className="mt-1 max-w-2xl font-sans text-xs leading-5 text-[#8A928A]">
              Persentase adalah porsi long; sisanya short. Perbandingan 24 jam dan 7 hari memakai seri posisi token ini.
            </p>
          </div>
          <div className="ml-auto rounded-xl border border-[#2A302A] bg-[#0B0D0B] px-3 py-2 text-right">
            <div className="text-[9px] font-semibold tracking-[0.14em] text-[#647064]">GAP WHALE − CROWD</div>
            <div className={`font-mono text-xl font-black tabular-nums ${positionGap !== null && positionGap < 0 ? "text-[#F2555A]" : "text-[#96E75B]"}`}>
              {positionGap === null ? "…" : `${positionGap >= 0 ? "+" : "−"}${Math.abs(positionGap).toFixed(1)} pp`}
            </div>
          </div>
        </div>

        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          <LongPositionRow
            label="WHALES / TOP-TRADER POSITIONS"
            pct={data?.wl ?? null}
            ago24={whale24hAgo}
            ago7d={whale7dAgo}
            note="Endpoint posisi top-trader Binance"
          />
          <LongPositionRow
            label="CROWD / ALL ACCOUNTS"
            pct={data?.cr ?? null}
            ago24={crowd24hAgo}
            ago7d={crowd7dAgo}
            note="Endpoint akun global Binance"
          />
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-[#96E75B]/8 px-3 py-2 font-sans text-xs text-[#C9CEC6]">
          <span className="font-black text-[#96E75B]">Baca cepat:</span>
          <span>{positionVerdict}</span>
          <span className="text-[#7E887E]">Konsensus proxy {data?.wl != null && data?.cr != null ? `${Math.min(data.wl, data.cr).toFixed(1)}%` : "…"} = min(whale, crowd), bukan kohort Smart terpisah.</span>
        </div>
        <p className="mt-3 font-sans text-[11px] leading-5 text-[#647064]">
          PumpGlass menampilkan jumlah whale, ukuran posisi, entry rata-rata, dan PnL kohort. Binance publik tidak menyediakan data per kohort itu kepada WhaleGlass, jadi panel tersebut tidak dikarang.
        </p>
      </section>

      {data && (
        <div className="text-[11px] leading-relaxed text-[#7E887E]">
          Seri posisi/OI: {histUsesScannerDb ? "sebagian snapshot scanner" : "Binance live"}
          {histLatestTs ? ` · titik terakhir ${timeAgo(histLatestTs)}` : " · belum ada titik"}
          {histHasStale ? " · sebagian seri basi (>2 jam)" : ""}
          {data.priceSource === "scanner-memory" && data.priceTs
            ? ` · stat harga awal dari snapshot ${timeAgo(data.priceTs)}`
            : ""}
        </div>
      )}

      {/* AI Analis — bedah koin (Pro) */}
      <AiBrief symbol={symbol} onUnlockPro={onUnlockPro} />

      {loadError && !data && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[#F2555A]/40 bg-[#F2555A]/10 p-3 text-xs text-[#F2555A]" role="alert">
          <span>Gagal memuat data {symbol}. Periksa koneksi lalu coba lagi.</span>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded border border-[#F2555A]/50 px-2.5 py-1.5 font-bold text-[#F2555A] transition-colors hover:bg-[#F2555A]/15"
          >
            COBA LAGI
          </button>
        </div>
      )}

      {/* degraded / stale notices */}
      {data?.degraded && (
        <div className="rounded-lg border border-[#E0A23A]/40 bg-[#E0A23A]/10 p-3 text-xs text-[#E0A23A]">
          Binance sedang rate-limit endpoint ticker untuk IP sandbox ini — stat 24 jam memakai snapshot
          terakhir scanner. Panel posisi (via /futures/data) tetap jalan.
        </div>
      )}
      {data?.klinesStale && !data?.degraded && (
        <div className="rounded-lg border border-[#E0A23A]/40 bg-[#E0A23A]/10 p-3 text-xs text-[#E0A23A]">
          Candle historis diambil dari Binance Data Vault (CDN) karena REST klines sedang cooldown IP —
          harga live di header tetap streaming via WebSocket.
        </div>
      )}

      {/* chart */}
      <div className="rounded-2xl border border-[#2A302A] bg-[#0E110E] p-3 space-y-1">
        <div className="flex flex-wrap items-center gap-2 px-1">
          <span className="text-[10px] tracking-[0.14em] text-[#8A928A]">HARGA + VOLUME · {chartInterval.toUpperCase()}</span>
          <div className="ml-auto flex flex-wrap gap-1" role="group" aria-label="Pilih timeframe chart">
            {CHART_INTERVALS.map((tf) => (
              <button
                key={tf}
                type="button"
                aria-pressed={chartInterval === tf}
                onClick={() => {
                  hasDataRef.current = false;
                  setChartInterval(tf);
                }}
                className={`rounded border px-2 py-1 text-[10px] ${chartInterval === tf ? "border-[#96E75B]/50 bg-[#96E75B]/10 text-[#96E75B]" : "border-[#2A302A] text-[#8A928A] hover:text-white"}`}
              >
                {tf}
              </button>
            ))}
          </div>
        </div>
        <div ref={priceEl} className="w-full" role="img" aria-label={`Chart harga ${symbol} timeframe ${chartInterval}`} />
        <div className="text-[10px] tracking-[0.14em] text-[#8A928A] px-1 pt-2">
          <span className="text-[#96E75B]">■</span> WHALE LONG % · <span className="text-[#C9CEC6]">■</span> CROWD LONG % · 1 JAM
        </div>
        <div ref={ratioEl} className="w-full" role="img" aria-label="Chart persen long whale vs crowd (skala 0–100%)" />
        <div className="text-[10px] tracking-[0.14em] text-[#8A928A] px-1 pt-2">OPEN INTEREST · NOTIONAL USD · {chartInterval === "1w" ? "1D (BATAS API OI)" : chartInterval.toUpperCase()}</div>
        <div ref={oiEl} className="w-full" role="img" aria-label="Chart open interest dalam notional USD" />
        <div className="flex flex-wrap items-center gap-2 px-1 pt-2">
          <div className="text-[10px] tracking-[0.14em] text-[#8A928A]">WMSD · WEIERSTRASS MULTISCALE STRUCTURE</div>
          <div className="ml-auto flex items-center gap-2">
            <span className="font-mono text-[10px] text-[#C9CEC6]">
              {wmsdLatest ? `${wmsdLatest.score.toFixed(1)} / 100 · ${wmsdLatest.direction > 0 ? "ARAH NAIK" : wmsdLatest.direction < 0 ? "ARAH TURUN" : "NETRAL"}` : "MENUNGGU 129 CANDLE"}
            </span>
            <button
              type="button"
              aria-pressed={wmsdEnabled}
              onClick={() => setWmsdEnabled((enabled) => !enabled)}
              className={`rounded border px-2 py-1 text-[10px] ${wmsdEnabled ? "border-[#96E75B]/50 bg-[#96E75B]/10 text-[#96E75B]" : "border-[#2A302A] text-[#8A928A]"}`}
            >
              WMSD {wmsdEnabled ? "ON" : "OFF"}
            </button>
          </div>
        </div>
        <div ref={wmsdEl} className={wmsdEnabled ? "w-full" : "hidden"} role="img" aria-label={`WMSD structure score ${symbol} timeframe ${chartInterval}`} />
        <p className="px-1 text-[10px] leading-relaxed text-[#647064]">Skor = R² regresi multiskala pada 128 return terakhir. Hijau/merah menunjukkan arah ekstrapolasi satu candle, bukan sinyal trading tervalidasi.</p>
      </div>

      {/* Indikator turunan timeframe aktif */}
      <section className="rounded-2xl border border-[#2A302A] bg-[#0E110E] p-4">
        <div className="mb-3 flex flex-wrap items-start gap-2">
          <div>
            <h3 className="text-sm font-semibold">Indikator {chartInterval}</h3>
            <p className="text-[11px] text-[#7E887E]">Volume & OI publik. CVD/net long-short adalah turunan taker flow sehingga tetap Pro-gated; server mengosongkan taker-buy untuk tamu.</p>
          </div>
          <div className="ml-auto flex flex-wrap gap-2 text-[11px]">
            <span className="rounded border border-[#2A302A] px-2 py-1">OI window <b className={(oiChangePct ?? 0) >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}>{oiChangePct === null ? "—" : `${oiChangePct >= 0 ? "+" : ""}${oiChangePct.toFixed(2)}%`}</b></span>
            <span className="rounded border border-[#2A302A] px-2 py-1">Whale Δ7hari <b>{whale7dDelta === null ? "—" : `${whale7dDelta >= 0 ? "+" : ""}${whale7dDelta.toFixed(1)} pp`}</b></span>
            <span className="rounded border border-[#2A302A] px-2 py-1">Crowd Δ7hari <b>{crowd7dDelta === null ? "—" : `${crowd7dDelta >= 0 ? "+" : ""}${crowd7dDelta.toFixed(1)} pp`}</b></span>
          </div>
        </div>

        <div className="grid gap-3 lg:grid-cols-2">
          <div className="rounded border border-[#1E231E] bg-[#0B0D0B] p-3">
            <div className="mb-2 flex justify-between text-[10px] tracking-[0.12em] text-[#8A928A]"><span>VOLUME (QUOTE USD)</span><span>{indicatorKlines.length} bar</span></div>
            <MiniBars values={indicatorKlines.map((k) => k.quote)} up={indicatorKlines.map((k) => k.close >= k.open)} />
          </div>

          <div className="relative overflow-hidden rounded border border-[#1E231E] bg-[#0B0D0B] p-3">
            <div className="mb-2 text-[10px] tracking-[0.12em] text-[#8A928A]">CVD USD {chartData?.locked ? "· PRO" : ""}</div>
            {chartData?.locked ? (
              <button type="button" onClick={onUnlockPro} className="flex h-28 w-full flex-col items-center justify-center gap-1 text-xs text-[#C9CEC6]"><span className="text-lg">🔒</span>Buka CVD dengan Pro</button>
            ) : (
              <><MiniLines series={[{ values: cvdValues, color: "#96E75B" }]} /><p className="text-[10px] text-[#7E887E]">Terakhir {cvdValues.length ? fmtUsd(cvdValues[cvdValues.length - 1]) : "—"} sejak awal window.</p></>
            )}
          </div>

          <div className="relative overflow-hidden rounded border border-[#1E231E] bg-[#0B0D0B] p-3">
            <div className="mb-2 text-[10px] tracking-[0.12em] text-[#8A928A]">ESTIMASI NET LONG / SHORT</div>
            {chartData?.locked ? (
              <button type="button" onClick={onUnlockPro} className="flex h-28 w-full flex-col items-center justify-center gap-1 text-xs text-[#C9CEC6]"><span className="text-lg">🔒</span>Buka estimator OI × taker-side</button>
            ) : (
              <><MiniLines series={[{ values: netLongValues, color: "#96E75B" }, { values: netShortValues, color: "#F2555A" }]} /><p className="text-[10px] text-[#7E887E]">Hijau = kumulatif estimasi long; merah = short. Ini bukan posisi wallet/whale teridentifikasi.</p></>
            )}
          </div>

          <div className="rounded border border-[#1E231E] bg-[#0B0D0B] p-3">
            <div className="mb-2 text-[10px] tracking-[0.12em] text-[#8A928A]">FUNDING HISTORY & LIKUIDASI AKTUAL</div>
            <MiniLines series={[{ values: fundingPoints.slice(-48).map((p) => p.rate * 100), color: "#D9B44A" }]} />
            <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
              <span>Terakhir<br /><b>{fundingNow === null ? "—" : `${(fundingNow * 100).toFixed(4)}%`}</b></span>
              <span>Rata2 24j<br /><b>{fundingAvg(24) === null ? "—" : `${fundingAvg(24)?.toFixed(4)}%`}</b></span>
              <span>Rata2 7hari<br /><b>{fundingAvg(24 * 7) === null ? "—" : `${fundingAvg(24 * 7)?.toFixed(4)}%`}</b></span>
            </div>
            <ul className="mt-3 space-y-1 text-[11px]">
              {(chartData?.liquidations ?? []).slice(0, 4).map((l, i) => (
                <li key={i} className="flex justify-between border-t border-[#1A1E1A] pt-1"><span className={l.side === "long" ? "text-[#F2555A]" : "text-[#96E75B]"}>{l.side}</span><span>{fmtPrice(l.price)}</span><span>{l.usd !== null ? fmtUsd(l.usd) : "🔒"}</span></li>
              ))}
              {(chartData?.liquidations ?? []).length === 0 && <li className="text-[#7E887E]">Tidak ada likuidasi token ini pada tape terbaru.</li>}
            </ul>
          </div>
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-[#7E887E]">Binance publik tidak menyediakan rata-rata entry, jumlah whale long/short, PnL kohort, atau open/exit per whale. Panel tersebut sengaja tidak dikarang dari endpoint rasio agregat.</p>
      </section>

      {/* whale entries + paywall demo */}
      <div className="grid md:grid-cols-2 gap-4">
        <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-4 relative overflow-hidden">
          <div className="flex items-center justify-between mb-3">
            <span className="text-[10px] tracking-[0.14em] text-[#8A928A]">NET TAKER FLOW · 15M</span>
            {data?.locked && (
              <Badge className="bg-[#96E75B] text-[#070807] hover:bg-[#96E75B] font-bold">PRO</Badge>
            )}
          </div>
          <div className={data?.locked ? "wg-fake" : ""} aria-hidden={data?.locked || undefined}>
            <div className="space-y-1.5">
              {shownEntries.slice(0, 8).map((e) => (
                <div key={`${e.t}:${e.side}:${e.usd}`} className="flex items-center justify-between text-xs">
                  <span className={e.side === "long" ? "text-[#96E75B]" : "text-[#F2555A]"}>
                    {e.side === "long" ? "▲ BELI AGRESIF" : "▼ JUAL AGRESIF"}
                  </span>
                  <span className="tabular-nums text-[#C9CEC6]">{fmtUsd(e.usd)}</span>
                  <span className="text-[#7E887E] tabular-nums">{timeAgo(e.t).replace(" lalu", "")}</span>
                </div>
              ))}
              {shownEntries.length === 0 && (
                <div className="text-xs text-[#7E887E] py-6 text-center">Belum ada outlier net taker flow pada candle tertutup terakhir.</div>
              )}
            </div>
          </div>
          {data?.locked && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0E110E]/60">
              <span className="text-lg">🔒</span>
              <p className="text-xs text-[#C9CEC6] text-center px-6">
                Server menahan data net taker flow untuk mode tamu — persis mekanisme <span className="font-mono">locked:true</span> PumpGlass
              </p>
              <Button
                size="sm"
                onClick={() => {
                  track("unlock_click", "whale-entries@token");
                  onUnlockPro();
                }}
                className="bg-[#96E75B] text-[#070807] hover:bg-[#B4F57E] font-bold"
              >
                BUKA PRO
              </Button>
            </div>
          )}
        </div>

        {/* timeline */}
        <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-4">
          <div className="text-[10px] tracking-[0.14em] text-[#8A928A] mb-3">TIMELINE POSISI · 48 JAM</div>
          <div className="space-y-2 max-h-56 overflow-y-auto wg-scroll">
            {(data?.timeline ?? []).map((e) => (
              <div key={`${e.t}:${e.text}`} className="flex items-start gap-2 text-xs">
                <span className={`mt-1 inline-block w-1.5 h-1.5 rounded-full flex-none ${e.text.includes("short") ? "bg-[#F2555A]" : "bg-[#96E75B]"}`} />
                <span className="text-[#C9CEC6]">{e.text}</span>
                <span className="ml-auto text-[#7E887E] flex-none">{timeAgo(e.t)}</span>
              </div>
            ))}
            {data && data.timeline.length === 0 && (
              <div className="text-xs text-[#7E887E] py-6 text-center">Belum ada perputaran posisi signifikan 48 jam terakhir.</div>
            )}
            {!data && <div className="text-xs text-[#7E887E] py-6 text-center">Memuat…</div>}
          </div>
        </div>
      </div>

      {data?.pro && (
        <div className="flex items-center gap-2 text-[11px] text-[#8A928A]">
          <Badge className="bg-[#96E75B]/15 text-[#96E75B] border border-[#96E75B]/40 hover:bg-[#96E75B]/15">PRO AKTIF</Badge>
          Net taker flow memakai candle 15m tertutup: dominasi delta ≥25% dan nilai USD ≥2,5× median candle sebelumnya. Ini tekanan agresif agregat, bukan identifikasi satu whale atau niat buka/tutup posisi.
          <button
            className="underline hover:text-[#C9CEC6]"
            onClick={async () => {
              if (!window.confirm("Keluar dari Pro di browser ini dan kembali ke mode tamu?")) return;
              await fetch("/api/pro/reset", { method: "POST" });
              onProChanged();
            }}
          >
            Kembali ke mode tamu
          </button>
        </div>
      )}
    </div>
  );
}
