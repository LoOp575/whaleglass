"use client";

/**
 * Receipt — "setiap alert punya struk" 🧾
 * Sparkline harga sejak momen alert (rekonstruksi kline 5m via /api/receipt):
 * garis emas = harga alert, area = pergerakan sesudahnya, label puncak,
 * badge target tersentuh/belum berdasar ambang arah sinyal (pump 5%, alert 3%).
 * Sumbu-X = window observasi penuh 24 jam → struk running terlihat
 * "berjalan" sebagian; resolved memenuhi lebar.
 */

import { useEffect, useState } from "react";
import { fmtPrice } from "@/lib/market/format";

export interface ReceiptData {
  kind: "pump" | "whale";
  symbol: string;
  side: "long" | "short";
  refPrice: number;
  ts: number;
  status: "running" | "resolved";
  series: [number, number][];
  peak: number;
  peakTs: number;
  peakPct: number;
  trough: number;
  troughPct: number;
  last: number;
  pnlPct: number;
  win: boolean;
  threshold: number;
  winTs: number | null;
  winHours: number | null;
}

export default function Receipt({
  kind,
  id,
  symbol,
  price,
  ts,
  side,
  heightPx = 76,
  prefetched,
}: {
  kind: "pump" | "whale";
  id?: string;
  symbol: string;
  price: number;
  ts: number;
  side?: string;
  heightPx?: number;
  /** Struk yang sudah ikut terkirim dari API induk — hindari fetch ganda. */
  prefetched?: ReceiptData | null;
}) {
  const [nonce, setNonce] = useState(0);
  const requestKey = `${kind}|${id ?? ""}|${symbol}|${price}|${ts}|${side ?? ""}|${nonce}`;
  const [result, setResult] = useState<{
    key: string;
    state: "ok" | "unavail";
    data: ReceiptData | null;
  } | null>(() =>
    prefetched?.series?.length ? { key: requestKey, state: "ok", data: prefetched } : null
  );
  const state = result?.key === requestKey ? result.state : "loading";
  const data = result?.key === requestKey ? result.data : null;

  useEffect(() => {
    if (prefetched?.series?.length) return; // sudah punya struk dari API induk
    let alive = true;
    const qs =
      id && !id.startsWith("demo")
        ? `kind=${kind}&id=${encodeURIComponent(id)}`
        : `kind=${kind}&symbol=${encodeURIComponent(symbol)}&price=${price}&ts=${ts}&side=${side || "long"}`;
    fetch(`/api/receipt?${qs}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        if (d?.ok && d?.receipt?.series?.length) {
          setResult({ key: requestKey, state: "ok", data: d.receipt as ReceiptData });
        } else {
          setResult({ key: requestKey, state: "unavail", data: null });
        }
      })
      .catch(() => {
        if (alive) setResult({ key: requestKey, state: "unavail", data: null });
      });
    return () => {
      alive = false;
    };
  }, [kind, id, symbol, price, ts, side, requestKey, prefetched]);

  if (state === "loading") {
    return (
      <div className="rounded-md border border-[#1E231E] bg-[#0B0D0B] px-3 py-2 text-[10px] text-[#7E887E]">
        🧾 merakit struk… (kline 5m sejak alert)
      </div>
    );
  }
  if (state === "unavail" || !data) {
    return (
      <div className="flex items-center gap-2 rounded-md border border-[#1E231E] bg-[#0B0D0B] px-3 py-2 text-[10px] text-[#7E887E]">
        <span>🧾 struk belum tersedia — kline tidak terjangkau (rate-limit/egress).</span>
        <button
          onClick={() => setNonce((n) => n + 1)}
          className="rounded border border-[#2A302A] px-1.5 py-0.5 text-[#8A928A] hover:border-[#96E75B]/50 hover:text-[#96E75B] transition-colors"
        >
          coba lagi
        </button>
      </div>
    );
  }

  const W = 100;
  const H = 40;
  const t0 = data.ts;
  const t1 = data.ts + 24 * 3600;
  const now = Math.floor(Date.now() / 1000);

  const prices = data.series.map((p) => p[1]).concat([data.refPrice]);
  const yMin = Math.min(...prices);
  const yMax = Math.max(...prices);
  const pad = (yMax - yMin) * 0.12 || yMax * 0.001 || 1;
  const lo = yMin - pad;
  const hi = yMax + pad;
  const yOf = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const xOf = (t: number) => ((t - t0) / (t1 - t0)) * W;

  const pts = data.series.map(([t, v]) => `${xOf(t).toFixed(2)},${yOf(v).toFixed(2)}`);
  // Warna garis mengikuti hasil SEARAH sinyal: short yang berhasil (harga
  // turun) harus hijau, bukan merah seperti warna pergerakan harga mentah.
  const dirPnlPct = data.side === "short" ? -data.pnlPct : data.pnlPct;
  const lineColor = dirPnlPct >= 0 ? "#96E75B" : "#F2555A";
  const refY = yOf(data.refPrice);
  const peakX = Math.min(100, Math.max(0, xOf(data.peakTs)));
  const peakY = yOf(data.peak);
  const lastX = xOf(data.series[data.series.length - 1][0]);
  const lastY = yOf(data.last);

  const dirPct = data.side === "short" ? -data.troughPct : data.peakPct;

  return (
    <div className="rounded-md border border-[#1E231E] bg-[#0B0D0B] overflow-hidden">
      {/* header badges */}
      <div className="flex flex-wrap items-center gap-2 px-3 pt-2 text-[10px]">
        <span className="rounded bg-[#E7C75B]/15 px-1.5 py-0.5 font-bold text-[#E7C75B]">🧾 STRUK</span>
        {data.status === "running" ? (
          <span className="flex items-center gap-1 text-[#E7C75B]">
            <span className="wg-live-dot" /> LIVE · window 24 jam
          </span>
        ) : (
          <span className="text-[#7E887E]">RESOLVED · 24 jam selesai</span>
        )}
        <span
          className={`ml-auto rounded px-1.5 py-0.5 font-bold ${
            data.win ? "bg-[#96E75B]/15 text-[#96E75B]" : "bg-[#F2555A]/10 text-[#F2555A]"
          }`}
        >
          {data.win ? `TARGET ${data.side === "short" ? "-" : "+"}${data.threshold}% tersentuh${data.winHours != null ? ` dalam ${data.winHours}j` : ""}` : `BELUM TARGET · puncak searah ${dirPct >= 0 ? "+" : ""}${dirPct.toFixed(1)}% (butuh ${data.side === "short" ? "-" : "+"}${data.threshold}%)`}
        </span>
      </div>

      {/* sparkline */}
      <div className="relative mx-3 my-2" style={{ height: heightPx }}>
        <svg className="absolute inset-0 h-full w-full" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
          <defs>
            <linearGradient id={`rg-${kind}-${ts}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={lineColor} stopOpacity="0.28" />
              <stop offset="100%" stopColor={lineColor} stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {/* garis harga alert */}
          <line
            x1="0"
            y1={refY}
            x2={W}
            y2={refY}
            stroke="#E7C75B"
            strokeWidth="1"
            strokeDasharray="3 2"
            vectorEffect="non-scaling-stroke"
            opacity="0.75"
          />
          {/* area + garis harga */}
          {pts.length > 1 && (
            <>
              <polygon
                points={`0,${H} ${pts.join(" ")} ${lastX.toFixed(2)},${H}`}
                fill={`url(#rg-${kind}-${ts})`}
              />
              <polyline
                points={pts.join(" ")}
                fill="none"
                stroke={lineColor}
                strokeWidth="1.5"
                vectorEffect="non-scaling-stroke"
              />
            </>
          )}
        </svg>
        {/* penanda HTML (bebas distorsi) */}
        <span
          className="absolute -translate-y-1/2 rounded bg-[#E7C75B]/90 px-1 text-[8px] font-bold text-[#070807]"
          style={{ left: "0%", top: `${(refY / H) * 100}%` }}
          title="harga saat alert"
        >
          ALERT {fmtPrice(data.refPrice)}
        </span>
        <span
          className="absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#F2F5F2]"
          style={{ left: `${lastX}%`, top: `${(lastY / H) * 100}%` }}
          title="harga terakhir"
        />
        <span
          className="absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#96E75B] ring-2 ring-[#96E75B]/25"
          style={{ left: `${peakX}%`, top: `${(peakY / H) * 100}%` }}
          title={`puncak ${fmtPrice(data.peak)}`}
        />
        {data.win && (
          <span
            className="absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#E7C75B] ring-2 ring-[#E7C75B]/30"
            style={{ left: `${Math.min(100, ((data.winTs ?? t0) - t0) / (t1 - t0) * 100)}%`, top: `${(refY / H) * 100}%` }}
            title="ambang tersentuh"
          />
        )}
      </div>

      {/* footer */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-t border-[#1E231E] px-3 py-1.5 text-[10px] text-[#8A928A]">
        <span>
          puncak <b className="text-[#96E75B]">{fmtPrice(data.peak)}</b> ({data.peakPct >= 0 ? "+" : ""}
          {data.peakPct.toFixed(2)}%)
        </span>
        <span>
          terendah <b className="text-[#F2555A]">{fmtPrice(data.trough)}</b> ({data.troughPct.toFixed(2)}%)
        </span>
        <span className="ml-auto">
          {data.status === "running"
            ? `sekarang ${fmtPrice(data.last)} (${data.pnlPct >= 0 ? "+" : ""}${data.pnlPct.toFixed(2)}%)`
            : `akhir window ${fmtPrice(data.last)} (${data.pnlPct >= 0 ? "+" : ""}${data.pnlPct.toFixed(2)}%)`}
        </span>
      </div>
    </div>
  );
}
