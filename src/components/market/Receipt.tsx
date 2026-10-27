"use client";

/**
 * Receipt — "setiap alert punya struk" 🧾
 * Sparkline harga sejak momen alert (rekonstruksi kline 5m via /api/receipt):
 * garis emas = harga alert, area = pergerakan sesudahnya, label puncak,
 * badge target tersentuh/belum berdasar ambang arah sinyal (pump 5%, alert 3%).
 * Sumbu-X = window observasi penuh 24 jam → struk running terlihat
 * "berjalan" sebagian; resolved memenuhi lebar.
 */

import { useId, useState } from "react";
import { fmtPrice } from "@/lib/market/format";
import { usePolling } from "./usePolling";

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
  troughTs?: number;
  troughPct: number;
  last: number;
  pnlPct: number;
  win: boolean;
  threshold: number;
  winTs: number | null;
  winHours: number | null;
  dipBeforePeakPct?: number;
  dipBeforePeakTs?: number | null;
  peakAfterSec?: number | null;
  computedAt?: number;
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
  const gradientId = `rg-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const requestKey = `${kind}|${id ?? ""}|${symbol}|${price}|${ts}|${side ?? ""}|${nonce}`;
  const [result, setResult] = useState<{
    key: string;
    state: "ok" | "unavail";
    data: ReceiptData | null;
  } | null>(() =>
    prefetched?.series?.length ? { key: requestKey, state: "ok", data: prefetched } : null
  );

  const prefetchedData = prefetched?.series?.length ? prefetched : null;
  const fetchedData = result?.key === requestKey ? result.data : null;
  // Prefetched dari API induk selalu dibaca sebagai prop terbaru; jangan
  // membekukannya di initial state ketika induk melakukan polling.
  const data =
    prefetchedData && fetchedData
      ? (fetchedData.computedAt ?? 0) > (prefetchedData.computedAt ?? 0)
        ? fetchedData
        : prefetchedData
      : (prefetchedData ?? fetchedData);
  const state = data
    ? "ok"
    : result?.key === requestKey
      ? result.state
      : "loading";

  usePolling(
    async (signal) => {
      const qs =
        id && !id.startsWith("demo")
          ? `kind=${kind}&id=${encodeURIComponent(id)}`
          : `kind=${kind}&symbol=${encodeURIComponent(symbol)}&price=${price}&ts=${ts}&side=${side || "long"}`;
      try {
        const r = await fetch(`/api/receipt?${qs}`, { cache: "no-store", signal });
        const d = await r.json().catch(() => null);
        if (signal.aborted) return;
        if (r.ok && d?.ok && d?.receipt?.series?.length) {
          setResult({ key: requestKey, state: "ok", data: d.receipt as ReceiptData });
        } else {
          // Kegagalan refresh sesaat tidak menghapus struk yang sudah tampil.
          setResult((prev) =>
            prev?.key === requestKey && prev.data
              ? prev
              : { key: requestKey, state: "unavail", data: null }
          );
        }
      } catch {
        if (!signal.aborted) {
          setResult((prev) =>
            prev?.key === requestKey && prev.data
              ? prev
              : { key: requestKey, state: "unavail", data: null }
          );
        }
      }
    },
    120_000,
    [requestKey],
    !prefetchedData && data?.status !== "resolved"
  );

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
  const targetPrice =
    data.refPrice * (1 + ((data.side === "short" ? -data.threshold : data.threshold) / 100));

  // Domain wajib mencakup high/low intra-candle dan level target. Domain
  // berbasis close saja dapat menempatkan marker peak/trough di luar chart.
  const prices = data.series
    .map((p) => p[1])
    .concat([data.refPrice, data.peak, data.trough, data.last, targetPrice])
    .filter((v) => Number.isFinite(v) && v > 0);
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
  const lastX = xOf(data.series[data.series.length - 1][0]);
  const lastY = yOf(data.last);

  const isShort = data.side === "short";
  const dirPct = isShort ? -data.troughPct : data.peakPct;
  const adversePct = Math.max(0, isShort ? data.peakPct : -data.troughPct);
  const favorablePrice = isShort ? data.trough : data.peak;
  const adversePrice = isShort ? data.peak : data.trough;
  const favorableTs =
    (isShort ? data.troughTs : data.peakTs) ??
    data.series.reduce(
      (best, point) =>
        isShort
          ? point[1] < best[1]
            ? point
            : best
          : point[1] > best[1]
            ? point
            : best,
      data.series[0]
    )[0];
  const adverseTs =
    (isShort ? data.peakTs : data.troughTs) ??
    data.series.reduce(
      (best, point) =>
        isShort
          ? point[1] > best[1]
            ? point
            : best
          : point[1] < best[1]
            ? point
            : best,
      data.series[0]
    )[0];
  const favorableX = Math.min(100, Math.max(0, xOf(favorableTs)));
  const favorableY = yOf(favorablePrice);
  const adverseX = Math.min(100, Math.max(0, xOf(adverseTs)));
  const adverseY = yOf(adversePrice);
  const targetY = yOf(targetPrice);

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
          {data.win
            ? `TARGET ${data.side === "short" ? "-" : "+"}${data.threshold}% tersentuh${data.winHours != null ? ` dalam ${data.winHours}j` : ""}`
            : `${data.status === "resolved" ? "TARGET TIDAK TERCAPAI" : "BELUM TARGET"} · ekskursi searah ${dirPct >= 0 ? "+" : ""}${dirPct.toFixed(1)}% (butuh ${data.side === "short" ? "-" : "+"}${data.threshold}%)`}
        </span>
      </div>

      {/* sparkline */}
      <div className="relative mx-3 my-2" style={{ height: heightPx }}>
        <svg className="absolute inset-0 h-full w-full" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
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
                fill={`url(#${gradientId})`}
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
          style={{ left: `${favorableX}%`, top: `${(favorableY / H) * 100}%` }}
          title={`ekskursi searah maksimum ${fmtPrice(favorablePrice)} (${dirPct >= 0 ? "+" : ""}${dirPct.toFixed(2)}% searah sinyal)`}
        />
        <span
          className="absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#F2555A] ring-2 ring-[#F2555A]/20"
          style={{ left: `${adverseX}%`, top: `${(adverseY / H) * 100}%` }}
          title={`ekskursi lawan arah maksimum ${fmtPrice(adversePrice)} (${adversePct.toFixed(2)}% melawan sinyal)`}
        />
        {data.win && (
          <span
            className="absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#E7C75B] ring-2 ring-[#E7C75B]/30"
            style={{ left: `${Math.min(100, Math.max(0, xOf(data.winTs ?? t0)))}%`, top: `${(targetY / H) * 100}%` }}
            title={`ambang target tersentuh di ${fmtPrice(targetPrice)}`}
          />
        )}
      </div>

      {/* footer */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-t border-[#1E231E] px-3 py-1.5 text-[10px] text-[#8A928A]">
        <span>
          {isShort ? "terendah (searah)" : "puncak (searah)"}{" "}
          <b className="text-[#96E75B]">{fmtPrice(favorablePrice)}</b> ({dirPct >= 0 ? "+" : ""}
          {dirPct.toFixed(2)}% searah)
        </span>
        <span>
          {isShort ? "puncak (lawan)" : "terendah (lawan)"}{" "}
          <b className="text-[#F2555A]">{fmtPrice(adversePrice)}</b> ({adversePct.toFixed(2)}% lawan)
        </span>
        {data.dipBeforePeakPct !== undefined && (
          <span>
            dip sebelum puncak <b className="text-[#C9CEC6]">{data.dipBeforePeakPct >= 0 ? "+" : ""}{data.dipBeforePeakPct.toFixed(2)}%</b>
          </span>
        )}
        <span className="ml-auto">
          {data.status === "running"
            ? `sekarang ${fmtPrice(data.last)} (${dirPnlPct >= 0 ? "+" : ""}${dirPnlPct.toFixed(2)}% searah)`
            : `akhir window ${fmtPrice(data.last)} (${dirPnlPct >= 0 ? "+" : ""}${dirPnlPct.toFixed(2)}% searah)`}
        </span>
      </div>
    </div>
  );
}
