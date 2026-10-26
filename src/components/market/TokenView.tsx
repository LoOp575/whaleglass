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
  const [loadError, setLoadError] = useState(false);
  const [live, setLive] = useState<{ price: number; ch: number } | null>(null);
  const [wsOk, setWsOk] = useState<"connecting" | "live" | "poll">("connecting");
  const priceRef = useRef<number | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const whaleRef = useRef<ISeriesApi<"Line"> | null>(null);
  const crowdRef = useRef<ISeriesApi<"Line"> | null>(null);
  const midRef = useRef<ISeriesApi<"Line"> | null>(null);
  const oiRef = useRef<ISeriesApi<"Area"> | null>(null);
  const hasDataRef = useRef(false);
  const loadInFlightRef = useRef(false);
  const liveCandleRef = useRef<{
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
  } | null>(null);

  const priceEl = useRef<HTMLDivElement>(null);
  const ratioEl = useRef<HTMLDivElement>(null);
  const oiEl = useRef<HTMLDivElement>(null);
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

  // ---- live price: Binance WS first (their exact approach), polling fallback ----
  useEffect(() => {
    let ws: WebSocket | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    let guard: ReturnType<typeof setTimeout> | null = null;
    let opened = false;
    let disposed = false;
    let pullInFlight = false;
    let pull: (() => Promise<void>) | null = null;
    const sym = symbol.toLowerCase();

    const startPolling = () => {
      if (poll || disposed) return;
      setWsOk("poll");
      pull = async () => {
        if (disposed || pullInFlight || document.visibilityState !== "visible") return;
        pullInFlight = true;
        try {
          const r = await fetch(`/api/ticker?symbol=${symbol}`, { cache: "no-store" });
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
    if (!priceEl.current || !ratioEl.current || !oiEl.current) return;
    const w = priceEl.current.clientWidth || priceEl.current.parentElement?.clientWidth || 600;

    const c1 = createChart(priceEl.current, baseOptions(w, 280));
    const candles = c1.addCandlestickSeries({
      upColor: C.up,
      downColor: C.down,
      borderVisible: false,
      wickUpColor: C.up,
      wickDownColor: C.down,
    });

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

    candleRef.current = candles;
    whaleRef.current = whaleLine;
    crowdRef.current = crowdLine;
    midRef.current = midLine;
    oiRef.current = oi;
    const charts = [c1, c2, c3];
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
      whaleRef.current = null;
      crowdRef.current = null;
      midRef.current = null;
      oiRef.current = null;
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
    if (!data || !candles || !whaleLine || !crowdLine || !midLine || !oi) return;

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
    const cleanKlines = [...new Map(data.klines.map((k) => [k.time, k])).values()]
      .filter(
        (k) =>
          Number.isFinite(k.time) &&
          k.time > 0 &&
          [k.open, k.high, k.low, k.close].every((v) => Number.isFinite(v) && v > 0)
      )
      .sort((a, b) => a.time - b.time)
      .map((k) => ({
        time: k.time as UTCTimestamp,
        open: k.open,
        high: Math.max(k.high, k.open, k.close),
        low: Math.min(k.low, k.open, k.close),
        close: k.close,
      }));
    liveCandleRef.current = null;
    candles.setData(cleanKlines);

    const lastCandleTime = cleanKlines[cleanKlines.length - 1]?.time ?? 0;
    const markers =
      data.pro && data.entries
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
      [...new Map(data.oiHist.map((pt) => [pt.ts, pt])).values()]
        .filter((pt) => Number.isFinite(pt.notional) && pt.notional > 0)
        .sort((a, b) => a.ts - b.ts)
        .map((pt) => ({ time: pt.ts as UTCTimestamp, value: pt.notional }))
    );

    // Pulihkan rentang hanya bila pengguna sedang menelusuri riwayat. Bila
    // tepi kanan rentang sudah mencapai candle terakhir, pengguna sedang
    // mengikuti harga live — biarkan chart bergeser ke data terbaru.
    const lastT = data.klines[data.klines.length - 1]?.time ?? 0;
    if (hasDataRef.current && saved && Number(saved.to) < lastT && charts[0]) {
      try {
        charts[0].timeScale().setVisibleRange(saved);
      } catch {
        /* rentang lama di luar data baru */
      }
    }
    hasDataRef.current = true;
  }, [data]);

  // live price -> header + candle berjalan. High/low disimpan kumulatif di
  // ref; menghitung ulang dari data.klines pada setiap tick akan menghapus
  // wick ekstrem yang sempat terjadi di tengah candle.
  useEffect(() => {
    if (!live || !Number.isFinite(live.price) || live.price <= 0) return;
    priceRef.current = live.price;
    const candles = candleRef.current;
    if (!candles || !data || !data.klines.length || data.klinesStale) return;

    const last = data.klines[data.klines.length - 1];
    const curBar = Math.floor(Date.now() / 1000 / 900) * 900;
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
  }, [live, data]);

  const shownEntries = data?.locked ? fakeEntries() : (data?.entries ?? []);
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
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          size="sm"
          onClick={onBack}
          className="border-[#2A302A] text-[#C9CEC6] hover:bg-[#1A1E1A] hover:text-[#F2F5F2]"
        >
          ← {backLabel}
        </Button>
        <h2 className="text-xl font-bold text-[#F2F5F2] font-mono tracking-tight">{symbol}</h2>
        <span className="text-2xl font-bold tabular-nums text-[#F2F5F2]">
          {price != null ? fmtPrice(price) : "…"}
        </span>
        <span className={`text-sm tabular-nums font-semibold ${(ch ?? 0) >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>
          {(ch ?? 0) >= 0 ? "+" : ""}
          {(ch ?? 0).toFixed(2)}%
        </span>
        <span className="flex items-center gap-1.5 text-[11px] text-[#8A928A]">
          <span
            className={`inline-block w-1.5 h-1.5 rounded-full ${
              wsOk === "live" ? "wg-live-dot bg-[#96E75B]" : wsOk === "poll" ? "bg-[#E0A23A]" : "bg-[#5A625A]"
            }`}
          />
          {wsOk === "live" ? "WS BINANCE" : wsOk === "poll" ? "POLLING" : "…"}
        </span>
        {data?.rise24 != null && (
          <Badge className="bg-[#D9B44A]/15 text-[#D9B44A] border border-[#D9B44A]/40 hover:bg-[#D9B44A]/15">
            +{data.rise24.toFixed(1)}% dari low 24j
          </Badge>
        )}
      </div>

      {/* stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: "WHALE LONG", val: data?.wl != null ? `${data.wl.toFixed(1)}%` : "…", cls: (data?.wl ?? 50) >= 50 ? "text-[#96E75B]" : "text-[#F2555A]" },
          { label: "CROWD LONG", val: data?.cr != null ? `${data.cr.toFixed(1)}%` : "…", cls: (data?.cr ?? 50) >= 50 ? "text-[#96E75B]" : "text-[#F2555A]" },
          { label: "GAP (PP)", val: data?.wl != null && data?.cr != null ? `${data.wl - data.cr >= 0 ? "+" : "−"}${Math.abs(data.wl - data.cr).toFixed(1)}` : data?.gap != null ? data.gap.toFixed(1) : "…", cls: "text-[#F2F5F2]" },
          { label: "VOL 24J", val: data ? fmtUsd(data.quoteVol) : "…", cls: "text-[#C9CEC6]" },
        ].map((s) => (
          <div key={s.label} className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-3">
            <div className="text-[10px] tracking-[0.14em] text-[#8A928A]">{s.label}</div>
            <div className={`mt-1 text-lg font-bold tabular-nums ${s.cls}`}>{s.val}</div>
          </div>
        ))}
      </div>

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
      <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-3 space-y-1">
        <div className="text-[10px] tracking-[0.14em] text-[#8A928A] px-1">HARGA · 15 MENIT</div>
        <div ref={priceEl} className="w-full" role="img" aria-label={`Chart harga ${symbol} timeframe 15 menit`} />
        <div className="text-[10px] tracking-[0.14em] text-[#8A928A] px-1 pt-2">
          <span className="text-[#96E75B]">■</span> WHALE LONG % · <span className="text-[#C9CEC6]">■</span> CROWD LONG % · 1 JAM
        </div>
        <div ref={ratioEl} className="w-full" role="img" aria-label="Chart persen long whale vs crowd (skala 0–100%)" />
        <div className="text-[10px] tracking-[0.14em] text-[#8A928A] px-1 pt-2">OPEN INTEREST · NOTIONAL USD</div>
        <div ref={oiEl} className="w-full" role="img" aria-label="Chart open interest dalam notional USD" />
      </div>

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
