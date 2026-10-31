"use client";

import { useMemo, useState } from "react";
import { fmtPrice, timeAgo } from "@/lib/market/format";
import { usePolling } from "./usePolling";
import { DataState, panelCls, signedPct, StatCard, tdCls, thCls, ToolHeader } from "./ToolBits";

interface PumpLogRow {
  id: string;
  symbol: string;
  source: string;
  ts: number;
  alertPrice: number;
  startPrice: number;
  riseFromLowPct: number;
  priceNow: number | null;
  gainNowPct: number | null;
  peakPct: number | null;
  peakPrice: number | null;
  timeToPeakSec: number | null;
  dipBeforePeakPct: number | null;
  final24hPct: number | null;
  status: "TRACKING" | "CLOSED";
  episodeState: string | null;
  fresh: boolean;
}

function duration(sec: number | null): string {
  if (sec === null) return "—";
  if (sec < 3600) return `${Math.round(sec / 60)} mnt`;
  if (sec < 86400) return `${Math.round(sec / 360) / 10} jam`;
  return `${Math.round(sec / 8640) / 10} hari`;
}

export default function PumpLog({
  pro,
  onOpenToken,
  onOpenSignal,
  onUnlockPro,
}: {
  pro: boolean;
  onOpenToken: (sym: string) => void;
  onOpenSignal: (signal: { id: string; symbol: string }) => void;
  onUnlockPro: () => void;
}) {
  const [rows, setRows] = useState<PumpLogRow[]>([]);
  const [meta, setMeta] = useState<{ activeNow: number; overdueAlive?: number; totalInWindow: number; lockedFreshCount: number; days: number } | null>(null);
  const [days, setDays] = useState<1 | 7 | 30>(30);
  const [source, setSource] = useState("all");
  const [status, setStatus] = useState("all");
  const [error, setError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  usePolling(async (signal) => {
    try {
      const r = await fetch(`/api/pump-log?days=${days}&source=${encodeURIComponent(source)}&limit=125`, { cache: "no-store", signal });
      if (!r.ok) throw new Error(String(r.status));
      const d = await r.json();
      if (signal.aborted) return;
      setRows(d.rows || []);
      setMeta(d.meta || null);
      setError(false);
    } catch {
      if (!signal.aborted) setError(rows.length === 0);
    }
  }, 60_000, [days, source, reloadKey, pro]);

  const view = useMemo(() => status === "all" ? rows : rows.filter((r) => r.status === status), [rows, status]);
  const peakValues = rows.map((r) => r.peakPct).filter((v): v is number => v !== null && Number.isFinite(v));
  const medianPeak = peakValues.length ? [...peakValues].sort((a, b) => a - b)[Math.floor((peakValues.length - 1) / 2)] : null;
  const hit5 = rows.filter((r) => (r.peakPct ?? -Infinity) >= 5).length;

  return (
    <div className="space-y-4">
      <ToolHeader
        eyebrow="PUMP CATCHER · ALERT HISTORY"
        title="Pump Signal Log"
        description="Semua sinyal dapat diaudit: harga alert, kenaikan awal, posisi sekarang, puncak 24 jam, dip sebelum puncak, dan waktu mencapai puncak. Klik baris untuk rekam perjalanan penuh."
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard label="SEDANG TRACKING" value={meta?.activeNow ?? rows.filter((r) => r.status === "TRACKING").length} sub={(meta?.overdueAlive ?? 0) > 0 ? `${meta?.overdueAlive} episode lewat 24j menunggu finalisasi` : "episode pump yang masih alive"} tone={(meta?.overdueAlive ?? 0) > 0 ? "warn" : "up"} />
        <StatCard label={`SINYAL ${days} HARI`} value={meta?.totalInWindow ?? rows.length} sub={`${rows.length} baris detail dapat ditampilkan`} />
        <StatCard label="SENTUH +5% (24J)" value={rows.length ? `${hit5}/${rows.length}` : "—"} sub={rows.length ? `${((hit5 / rows.length) * 100).toFixed(1)}% dari detail tampil` : ""} />
        <StatCard label="MEDIAN PUNCAK 24J" value={signedPct(medianPeak, 1)} sub="bukan return exit" />
        <StatCard label="FRESH TERKUNCI" value={meta?.lockedFreshCount ?? 0} sub={pro ? "Anda Pro; tidak ada baris fresh yang disembunyikan" : "sinyal <24 jam untuk tamu"} tone={pro ? "up" : "warn"} />
      </div>

      {!pro && (meta?.lockedFreshCount ?? 0) > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[#E0A23A]/40 bg-[#E0A23A]/5 p-3 text-xs text-[#E0A23A]">
          <span>🔒 {meta?.lockedFreshCount} sinyal berumur kurang dari 24 jam tidak dikirim ke tamu—termasuk simbol dan harga.</span>
          <button type="button" onClick={onUnlockPro} className="rounded bg-[#E0A23A] px-2.5 py-1.5 font-semibold text-[#070807]">Dapatkan Pro</button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {([1, 7, 30] as const).map((d) => (
          <button key={d} type="button" onClick={() => setDays(d)} aria-pressed={days === d} className={`rounded border px-2.5 py-2 text-[11px] ${days === d ? "border-[#96E75B]/50 bg-[#96E75B]/10 text-[#96E75B]" : "border-[#2A302A] text-[#8A928A]"}`}>{d} hari</button>
        ))}
        <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Sumber sinyal" className="rounded border border-[#2A302A] bg-[#0E110E] px-2 py-2 text-[11px]">
          <option value="all">Semua detector</option><option value="catcher">Pump Catcher</option><option value="gate">Pump Gate (klasik)</option><option value="gate2">Pump Gate Flow</option><option value="rate">Pump Rate v1</option><option value="rate2">Pump Rate v2</option>
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status sinyal" className="rounded border border-[#2A302A] bg-[#0E110E] px-2 py-2 text-[11px]">
          <option value="all">Semua status</option><option value="TRACKING">TRACKING</option><option value="CLOSED">CLOSED</option>
        </select>
      </div>

      {!rows.length ? (
        <DataState loading={!error} error={error} empty="Tidak ada sinyal yang dapat ditampilkan pada filter ini." onRetry={() => setReloadKey((k) => k + 1)} />
      ) : (
        <section className={`${panelCls} overflow-hidden`}>
          <div className="max-h-[720px] overflow-auto wg-scroll">
            <table className="w-full min-w-[1220px] text-sm">
              <thead className="sticky top-0 bg-[#0B0D0B] text-left text-[10px] tracking-[0.12em] text-[#8A928A]">
                <tr><th className={thCls}>Token / sinyal</th><th className={thCls}>Umur</th><th className={thCls}>Status</th><th className={`${thCls} text-right`}>dari low</th><th className={`${thCls} text-right`}>Alert → sekarang</th><th className={`${thCls} text-right`}>Gain sekarang</th><th className={`${thCls} text-right`}>Puncak 24j</th><th className={`${thCls} text-right`}>Dip sebelum puncak</th><th className={`${thCls} text-right`}>Akhir 24j</th><th className={thCls}>Aksi</th></tr>
              </thead>
              <tbody>
                {view.map((r) => (
                  <tr key={r.id} onClick={() => onOpenSignal({ id: r.id, symbol: r.symbol })} className="cursor-pointer border-t border-[#1A1E1A] hover:bg-[#141814]">
                    <td className={tdCls}><b>{r.symbol}</b><div className="text-[10px] font-normal text-[#7E887E]">{r.source === "rate2" ? "Pump Rate v2" : r.source === "rate" ? "Pump Rate v1" : r.source === "gate2" ? "Pump Gate Flow" : r.source === "gate" ? "Pump Gate" : r.source} · {new Date(r.ts * 1000).toLocaleString("id-ID")}</div></td>
                    <td className={tdCls}>{timeAgo(r.ts).replace(" lalu", "")}</td>
                    <td className={tdCls}><span className={`rounded border px-1.5 py-0.5 text-[10px] ${r.status === "TRACKING" ? "border-[#96E75B]/40 bg-[#96E75B]/10 text-[#96E75B]" : "border-[#2A302A] text-[#8A928A]"}`}>{r.episodeState?.toUpperCase() ?? r.status}</span></td>
                    <td className={`${tdCls} text-right tabular-nums`}>{signedPct(r.riseFromLowPct, 1)}</td>
                    <td className={`${tdCls} text-right tabular-nums text-[11px]`}>{fmtPrice(r.alertPrice)} → {r.priceNow ? fmtPrice(r.priceNow) : "—"}</td>
                    <td className={`${tdCls} text-right tabular-nums ${(r.gainNowPct ?? 0) >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>{signedPct(r.gainNowPct, 1)}</td>
                    <td className={`${tdCls} text-right tabular-nums`}>{signedPct(r.peakPct, 1)}<div className="text-[10px] text-[#7E887E]">dalam {duration(r.timeToPeakSec)}</div></td>
                    <td className={`${tdCls} text-right tabular-nums ${(r.dipBeforePeakPct ?? 0) >= 0 ? "text-[#C9CEC6]" : "text-[#F2555A]"}`}>{signedPct(r.dipBeforePeakPct, 1)}</td>
                    <td className={`${tdCls} text-right tabular-nums ${(r.final24hPct ?? 0) >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>{signedPct(r.final24hPct, 1)}</td>
                    <td className={tdCls}><button type="button" onClick={(e) => { e.stopPropagation(); onOpenToken(r.symbol); }} className="rounded border border-[#2A302A] px-2 py-1 text-[10px] text-[#8A928A] hover:text-[#96E75B]">Chart</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <p className="text-[11px] leading-relaxed text-[#7E887E]">Puncak adalah ekskursi maksimum dalam window struk 24 jam, bukan profit yang dapat direalisasikan setelah latensi, fees, slippage, dan drawdown.</p>
    </div>
  );
}
