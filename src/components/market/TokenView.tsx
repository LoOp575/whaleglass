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
      fontFamily: "var(--font-mono), monospace",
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
  onUnlockPro,
  onProChanged,
}: {
  symbol: string;
  pro: boolean;
  proKey?: number;
  onBack: () => void;
  onUnlockPro: () => void;
  onProChanged: () => void;
}) {
  const [data, setData] = useState<TokenData | null>(null);
  const [live, setLive] = useState<{ price: number; ch: number } | null>(null);
  const [wsOk, setWsOk] = useState<"connecting" | "live" | "poll">("connecting");
  const priceRef = useRef<number | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);

  const priceEl = useRef<HTMLDivElement>(null);
  const ratioEl = useRef<HTMLDivElement>(null);
  const oiEl = useRef<HTMLDivElement>(null);
  const chartsRef = useRef<IChartApi[]>([]);

  const load = useCallback(async () => {
    const r = await fetch(`/api/token?symbol=${encodeURIComponent(symbol)}`, { cache: "no-store" });
    if (r.ok) setData(await r.json());
  }, [symbol]);

  useEffect(() => {
    let alive = true;
    const t = setInterval(() => {
      if (alive) load();
    }, 30_000);
    const first = setTimeout(() => {
      if (alive) load();
    }, 0);
    return () => {
      alive = false;
      clearInterval(t);
      clearTimeout(first);
    };
  }, [load, proKey]);

  // ---- live price: Binance WS first (their exact approach), polling fallback ----
  useEffect(() => {
    let ws: WebSocket | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    let guard: ReturnType<typeof setTimeout> | null = null;
    let opened = false;
    const sym = symbol.toLowerCase();

    const startPolling = () => {
      if (poll) return;
      setWsOk("poll");
      const pull = async () => {
        try {
          const r = await fetch(`/api/ticker?symbol=${symbol}`, { cache: "no-store" });
          const d = await r.json();
          if (d.price) setLive({ price: d.price, ch: d.ch24 });
        } catch { /* ignore */ }
      };
      pull();
      poll = setInterval(pull, 5_000);
    };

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
      if (guard) clearTimeout(guard);
      ws?.close();
      if (poll) clearInterval(poll);
    };
  }, [symbol]);

  // ---- charts ----
  useEffect(() => {
    if (!data || !priceEl.current || !ratioEl.current || !oiEl.current) return;
    const w = priceEl.current.clientWidth;
    const charts: IChartApi[] = [];

    const c1 = createChart(priceEl.current, baseOptions(w, 280));
    const pf = pricePrecision(data.price);
    const candles = c1.addCandlestickSeries({
      upColor: C.up,
      downColor: C.down,
      borderVisible: false,
      wickUpColor: C.up,
      wickDownColor: C.down,
      priceFormat: { type: "price", precision: pf.precision, minMove: pf.minMove },
    });
    candles.setData(
      data.klines.map((k) => ({
        time: k.time as UTCTimestamp,
        open: k.open,
        high: k.high,
        low: k.low,
        close: k.close,
      }))
    );
    candleRef.current = candles;
    if (data.pro && data.entries) {
      candles.setMarkers(
        data.entries.map((e) => ({
          time: e.t as UTCTimestamp,
          position: e.side === "long" ? "belowBar" : "aboveBar",
          color: e.side === "long" ? C.up : C.down,
          shape: e.side === "long" ? "arrowUp" : "arrowDown",
          text: fmtUsd(e.usd),
        }))
      );
    }

    const c2 = createChart(ratioEl.current, baseOptions(w, 130));
    const whaleLine = c2.addLineSeries({ color: C.whale, lineWidth: 2, priceLineVisible: false });
    const crowdLine = c2.addLineSeries({ color: C.crowd, lineWidth: 1, priceLineVisible: false });
    whaleLine.setData(data.whaleHist.map((p) => ({ time: p.ts as UTCTimestamp, value: p.longPct })));
    crowdLine.setData(data.crowdHist.map((p) => ({ time: p.ts as UTCTimestamp, value: p.longPct })));
    c2.addLineSeries({
      color: "#3A423A",
      lineWidth: 1,
      lineStyle: 2,
      priceLineVisible: false,
      lastValueVisible: false,
    }).setData(
      data.whaleHist.map((p) => ({ time: p.ts as UTCTimestamp, value: 50 }))
    );

    const c3 = createChart(oiEl.current, baseOptions(w, 110));
    const oi = c3.addAreaSeries({
      lineColor: C.oi,
      topColor: "rgba(217,180,74,0.25)",
      bottomColor: "rgba(217,180,74,0.02)",
      lineWidth: 2,
      priceLineVisible: false,
    });
    oi.setData(data.oiHist.map((p) => ({ time: p.ts as UTCTimestamp, value: p.notional })));

    charts.push(c1, c2, c3);
    chartsRef.current = charts;

    // sync panes
    let syncing = false;
    charts.forEach((ch) => {
      ch.timeScale().subscribeVisibleLogicalRangeChange((range) => {
        if (syncing || !range) return;
        syncing = true;
        charts.forEach((o) => {
          if (o !== ch) o.timeScale().setVisibleLogicalRange(range);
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
    };
  }, [data]);

  // live price -> header + last candle close (only when chart is fresh)
  useEffect(() => {
    if (!live) return;
    priceRef.current = live.price;
    const candles = candleRef.current;
    if (candles && data && data.klines.length && !data.klinesStale) {
      const last = data.klines[data.klines.length - 1];
      candles.update({
        time: last.time as UTCTimestamp,
        open: last.open,
        high: Math.max(last.high, live.price),
        low: Math.min(last.low, live.price),
        close: live.price,
      });
    }
  }, [live, data]);

  const shownEntries = data?.locked ? fakeEntries() : (data?.entries ?? []);
  const price = live?.price ?? data?.price ?? null;
  const ch = live?.ch ?? data?.ch24 ?? 0;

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
          ← Papan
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
          { label: "GAP", val: data?.gap != null ? data.gap.toFixed(1) : "…", cls: "text-[#F2F5F2]" },
          { label: "VOL 24J", val: data ? fmtUsd(data.quoteVol) : "…", cls: "text-[#C9CEC6]" },
        ].map((s) => (
          <div key={s.label} className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-3">
            <div className="text-[10px] tracking-[0.14em] text-[#8A928A]">{s.label}</div>
            <div className={`mt-1 text-lg font-bold tabular-nums ${s.cls}`}>{s.val}</div>
          </div>
        ))}
      </div>

      {/* AI Analis — bedah koin (Pro) */}
      <AiBrief symbol={symbol} />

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
        <div ref={priceEl} className="w-full" />
        <div className="text-[10px] tracking-[0.14em] text-[#8A928A] px-1 pt-2">
          <span className="text-[#96E75B]">■</span> WHALE LONG % · <span className="text-[#C9CEC6]">■</span> CROWD LONG % · 1 JAM
        </div>
        <div ref={ratioEl} className="w-full" />
        <div className="text-[10px] tracking-[0.14em] text-[#8A928A] px-1 pt-2">OPEN INTEREST · NOTIONAL USD</div>
        <div ref={oiEl} className="w-full" />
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
          <div className={data?.locked ? "wg-fake" : ""}>
            <div className="space-y-1.5">
              {shownEntries.slice(0, 8).map((e, i) => (
                <div key={i} className="flex items-center justify-between text-xs">
                  <span className={e.side === "long" ? "text-[#96E75B]" : "text-[#F2555A]"}>
                    {e.side === "long" ? "▲ BELI AGRESIF" : "▼ JUAL AGRESIF"}
                  </span>
                  <span className="tabular-nums text-[#C9CEC6]">{fmtUsd(e.usd)}</span>
                  <span className="text-[#6A726A] tabular-nums">{timeAgo(e.t).replace(" lalu", "")}</span>
                </div>
              ))}
              {shownEntries.length === 0 && (
                <div className="text-xs text-[#6A726A] py-6 text-center">Belum ada outlier net taker flow pada candle tertutup terakhir.</div>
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
                BUKA PRO (SIMULASI)
              </Button>
            </div>
          )}
        </div>

        {/* timeline */}
        <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-4">
          <div className="text-[10px] tracking-[0.14em] text-[#8A928A] mb-3">TIMELINE POSISI · 48 JAM</div>
          <div className="space-y-2 max-h-56 overflow-y-auto wg-scroll">
            {(data?.timeline ?? []).map((e, i) => (
              <div key={i} className="flex items-start gap-2 text-xs">
                <span className={`mt-1 inline-block w-1.5 h-1.5 rounded-full flex-none ${e.text.includes("short") ? "bg-[#F2555A]" : "bg-[#96E75B]"}`} />
                <span className="text-[#C9CEC6]">{e.text}</span>
                <span className="ml-auto text-[#6A726A] flex-none">{timeAgo(e.t)}</span>
              </div>
            ))}
            {data && data.timeline.length === 0 && (
              <div className="text-xs text-[#6A726A] py-6 text-center">Belum ada perputaran posisi signifikan 48 jam terakhir.</div>
            )}
            {!data && <div className="text-xs text-[#6A726A] py-6 text-center">Memuat…</div>}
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
