"use client";

import { useEffect, useState } from "react";
import { fmtDate, fmtPrice, timeAgo } from "@/lib/market/format";
import { usePolling } from "./usePolling";
import { DataState, LongBar, panelCls, signedPct, StatCard, tdCls, thCls, ToolHeader } from "./ToolBits";

interface Upcoming {
  symbol: string;
  status: string;
  contractType: string;
  delistTime: number | null;
  secondsUntil: number | null;
  price: number | null;
  ch24: number | null;
  whaleLong: number | null;
  crowdLong: number | null;
}
interface Past {
  symbol: string;
  lastSeenTs: number;
  lastPrice: number | null;
  lastCh24: number | null;
}
interface Notice {
  id: string;
  title: string;
  publishedTs: number | null;
  url: string;
}
interface DelistingData {
  upcoming: Upcoming[];
  past: Past[];
  notices: Notice[];
  monitoringNotices: Notice[];
  meta: { updated: number; upcomingCount: number; excludedHistoricalCount?: number; next: Upcoming | null; source: string };
}

function duration(seconds: number | null): string {
  if (seconds === null || seconds < 0) return "—";
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  return days > 0 ? `${days}h ${hours}j` : hours > 0 ? `${hours}j ${mins}m` : `${mins}m`;
}

export default function DelistingTool({ onOpen }: { onOpen: (sym: string) => void }) {
  const [data, setData] = useState<DelistingData | null>(null);
  const [error, setError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 30_000);
    return () => clearInterval(id);
  }, []);

  usePolling(async (signal) => {
    try {
      const r = await fetch("/api/delisting", { cache: "no-store", signal });
      if (!r.ok) throw new Error(String(r.status));
      const d = (await r.json()) as DelistingData;
      if (signal.aborted) return;
      setData(d);
      setError(false);
    } catch {
      if (!signal.aborted) setError(!data);
    }
  }, 300_000, [reloadKey]);

  if (!data) {
    return (
      <div className="space-y-4">
        <ToolHeader eyebrow="BINANCE LISTINGS · RISK" title="Binance Delisting Tracker" description="Jadwal penghentian perpetual yang dapat dibaca mesin dari metadata resmi Binance, plus pengumuman terbaru." />
        <DataState loading={!error} error={error} empty="Metadata delisting belum tersedia." onRetry={() => setReloadKey((k) => k + 1)} />
      </div>
    );
  }

  const nextTs = data.meta.next?.delistTime ?? null;
  const countdownSec = nextTs ? Math.max(0, nextTs - now) : null;
  return (
    <div className="space-y-4">
      <ToolHeader
        eyebrow="BINANCE LISTINGS · RISK"
        title="Binance Delisting Tracker"
        description="Untuk USD-M futures, Binance mengubah deliveryDate pada exchangeInfo menjadi waktu delisting setelah pengumuman. Itu sumber jadwal di tabel utama; pengumuman CMS hanya pelengkap."
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="AKAN DELIST" value={data.meta.upcomingCount} sub={data.meta.excludedHistoricalCount ? `jadwal aktif · ${data.meta.excludedHistoricalCount} kontrak historis disembunyikan` : "perpetual dengan jadwal delisting aktif"} tone={data.meta.upcomingCount ? "warn" : "up"} />
        <StatCard label="BERIKUTNYA" value={data.meta.next ? data.meta.next.symbol.replace("USDT", "") : "—"} sub={nextTs ? fmtDate(nextTs) : "tidak ada jadwal aktif"} />
        <StatCard label="HITUNG MUNDUR" value={duration(countdownSec)} sub={nextTs ? `target ${new Date(nextTs * 1000).toLocaleString("id-ID")}` : ""} tone="warn" />
        <StatCard label="TERAKHIR DIPERBARUI" value={timeAgo(data.meta.updated).replace(" lalu", "")} sub="metadata exchangeInfo di-cache server" />
      </div>

      <section className={`${panelCls} overflow-hidden`}>
        <h2 className="px-4 pt-4 text-sm font-semibold">Perpetual dijadwalkan berhenti</h2>
        {data.upcoming.length ? (
          <div className="overflow-x-auto wg-scroll">
            <table className="mt-2 w-full min-w-[980px] text-sm">
              <thead className="bg-[#0B0D0B] text-left text-[10px] tracking-[0.12em] text-[#8A928A]"><tr><th className={thCls}>Kontrak</th><th className={thCls}>Status</th><th className={thCls}>Waktu delist</th><th className={`${thCls} text-right`}>Sisa</th><th className={`${thCls} text-right`}>Harga</th><th className={`${thCls} text-right`}>24j</th><th className={thCls}>Whale long</th><th className={thCls}>Crowd long</th></tr></thead>
              <tbody>
                {data.upcoming.map((r) => (
                  <tr key={r.symbol} onClick={() => onOpen(r.symbol)} className="cursor-pointer border-t border-[#1A1E1A] hover:bg-[#141814]">
                    <td className={`${tdCls} font-semibold`}>{r.symbol}<div className="text-[10px] font-normal text-[#7E887E]">{r.contractType}</div></td>
                    <td className={tdCls}><span className="rounded border border-[#E0A23A]/40 bg-[#E0A23A]/10 px-1.5 py-0.5 text-[10px] text-[#E0A23A]">{r.status}</span></td>
                    <td className={tdCls}>{r.delistTime ? new Date(r.delistTime * 1000).toLocaleString("id-ID") : "—"}</td>
                    <td className={`${tdCls} text-right font-semibold text-[#E0A23A]`}>{duration(r.delistTime ? r.delistTime - now : null)}</td>
                    <td className={`${tdCls} text-right tabular-nums`}>{r.price ? fmtPrice(r.price) : "—"}</td>
                    <td className={`${tdCls} text-right tabular-nums ${(r.ch24 ?? 0) >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>{signedPct(r.ch24, 1)}</td>
                    <td className={tdCls}>{r.whaleLong !== null ? <LongBar pct={r.whaleLong} /> : "—"}</td>
                    <td className={tdCls}>{r.crowdLong !== null ? <LongBar pct={r.crowdLong} /> : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="p-6 text-center text-sm text-[#96E75B]">Tidak ada perpetual USDT-M dengan jadwal delisting dalam dua tahun ke depan.</div>}
      </section>

      <div className="grid gap-3 lg:grid-cols-2">
        <section className={`${panelCls} overflow-hidden`}>
          <h3 className="px-4 pt-4 text-sm font-semibold">Baru hilang dari exchangeInfo (90 hari scanner)</h3>
          {data.past.length ? (
            <table className="mt-2 w-full text-xs">
              <thead className="text-left text-[10px] text-[#8A928A]"><tr><th className={thCls}>Simbol</th><th className={thCls}>Terakhir terlihat</th><th className={`${thCls} text-right`}>Harga snapshot</th><th className={`${thCls} text-right`}>24j saat itu</th></tr></thead>
              <tbody>{data.past.map((r) => <tr key={r.symbol} className="border-t border-[#1A1E1A]"><td className={`${tdCls} font-semibold`}>{r.symbol}</td><td className={tdCls}>{fmtDate(r.lastSeenTs)}</td><td className={`${tdCls} text-right`}>{r.lastPrice ? fmtPrice(r.lastPrice) : "—"}</td><td className={`${tdCls} text-right`}>{signedPct(r.lastCh24, 1)}</td></tr>)}</tbody>
            </table>
          ) : <p className="p-4 text-xs text-[#7E887E]">Tidak ada simbol yang menghilang pada window snapshot yang tersimpan.</p>}
        </section>

        <section className={`${panelCls} p-4`}>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Pengumuman delisting & Monitoring Tag</h3>
            <span className="text-[10px] text-[#7E887E]">best effort</span>
          </div>
          {[...data.monitoringNotices, ...data.notices].slice(0, 12).length ? (
            <ul className="mt-3 space-y-2">
              {[...data.monitoringNotices, ...data.notices].slice(0, 12).map((notice) => (
                <li key={`${notice.id}-${notice.title}`} className="border-b border-[#1A1E1A] pb-2 text-xs">
                  <a href={notice.url} target="_blank" rel="noreferrer" className="text-[#F2F5F2] underline-offset-4 hover:text-[#96E75B] hover:underline">{notice.title}</a>
                  <div className="mt-0.5 text-[#7E887E]">{notice.publishedTs ? fmtDate(notice.publishedTs) : "tanggal tidak tersedia"} {/monitoring/i.test(notice.title) ? "· Monitoring Tag" : ""}</div>
                </li>
              ))}
            </ul>
          ) : <p className="mt-3 text-xs leading-relaxed text-[#7E887E]">Feed pengumuman Binance tidak tersedia sekarang. Jadwal dari exchangeInfo tetap ditampilkan di tabel utama.</p>}
          <a href="https://www.binance.com/en/support/announcement" target="_blank" rel="noreferrer" className="mt-3 inline-block text-[11px] text-[#96E75B] underline underline-offset-4">Semua pengumuman resmi Binance ↗</a>
        </section>
      </div>

      <p className="text-[11px] leading-relaxed text-[#7E887E]">{data.meta.source} Keputusan posisi harus selalu dicek ke pengumuman resmi karena Binance dapat mengubah jadwal, leverage, margin, dan mode close-only.</p>
    </div>
  );
}
