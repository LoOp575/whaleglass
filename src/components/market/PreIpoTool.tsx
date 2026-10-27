"use client";

import { useState } from "react";
import { fmtPrice, fmtUsd, fmtDate } from "@/lib/market/format";
import { usePolling } from "./usePolling";
import { DataState, LongBar, panelCls, signedPct, StatCard, ToolHeader } from "./ToolBits";

interface PreIpoRow {
  symbol: string;
  company: string;
  description: string;
  phase: string;
  price: number | null;
  ch24: number | null;
  quoteVol: number | null;
  fundingPct: number | null;
  crowdLong: number | null;
  whaleLong: number | null;
  onboardDate: number | null;
  underlyingType: string | null;
  underlyingSubType: string[];
}

export default function PreIpoTool({ onOpen }: { onOpen: (sym: string) => void }) {
  const [rows, setRows] = useState<PreIpoRow[]>([]);
  const [error, setError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  usePolling(async (signal) => {
    try {
      const r = await fetch("/api/pre-ipo", { cache: "no-store", signal });
      if (!r.ok) throw new Error(String(r.status));
      const d = await r.json();
      if (signal.aborted) return;
      setRows(d.rows || []);
      setError(false);
    } catch {
      if (!signal.aborted) setError(rows.length === 0);
    }
  }, 60_000, [reloadKey]);

  const totalVolume = rows.reduce((a, r) => a + (r.quoteVol ?? 0), 0);
  return (
    <div className="space-y-4">
      <ToolHeader
        eyebrow="TRADIFI · PRE-IPO PERPETUALS"
        title="Pre-IPO Crypto Contracts di Binance"
        description="Kontrak perpetual yang mengacu ke perusahaan privat sebelum atau di sekitar proses go-public. Ini bukan saham: tidak ada kepemilikan, suara, dividen, dan tetap bisa terlikuidasi."
      />

      {!rows.length ? (
        <DataState loading={!error} error={error} empty="Tidak ada kontrak yang cocok dengan metadata/list Pre-IPO Binance saat ini." onRetry={() => setReloadKey((k) => k + 1)} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <StatCard label="KONTRAK AKTIF" value={rows.length} sub="metadata Binance + fallback terkurasi" />
            <StatCard label="VOLUME 24J GABUNGAN" value={fmtUsd(totalVolume)} sub="USDT perpetual terdaftar" />
            <StatCard label="TERLIKUID" value={rows[0]?.company ?? "—"} sub={rows[0] ? `${rows[0].symbol} · ${fmtUsd(rows[0].quoteVol ?? 0)}` : ""} />
          </div>

          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {rows.map((r) => (
              <article key={r.symbol} className={`${panelCls} p-4`}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-[10px] tracking-[0.16em] text-[#E0A23A]">{r.phase.replace(/-/g, " ").toUpperCase()}</div>
                    <h2 className="mt-1 text-lg font-bold">{r.company}</h2>
                    <p className="mt-1 text-[11px] leading-relaxed text-[#8A928A]">{r.description}</p>
                  </div>
                  <span className="rounded border border-[#2A302A] px-2 py-1 text-[10px] text-[#C9CEC6]">{r.symbol}</span>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                  <div className="rounded bg-[#0B0D0B] p-2"><div className="text-[9px] text-[#7E887E]">HARGA</div><b className="text-sm">{r.price ? fmtPrice(r.price) : "—"}</b></div>
                  <div className="rounded bg-[#0B0D0B] p-2"><div className="text-[9px] text-[#7E887E]">24J</div><b className={`text-sm ${(r.ch24 ?? 0) >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>{signedPct(r.ch24, 1)}</b></div>
                  <div className="rounded bg-[#0B0D0B] p-2"><div className="text-[9px] text-[#7E887E]">FUNDING</div><b className="text-sm">{signedPct(r.fundingPct, 4)}</b></div>
                </div>
                <div className="mt-3 space-y-2">
                  <div><span className="text-[10px] text-[#7E887E]">WHALE LONG</span>{r.whaleLong !== null ? <LongBar pct={r.whaleLong} /> : <span className="ml-2 text-xs">—</span>}</div>
                  <div><span className="text-[10px] text-[#7E887E]">CROWD LONG</span>{r.crowdLong !== null ? <LongBar pct={r.crowdLong} /> : <span className="ml-2 text-xs">—</span>}</div>
                </div>
                <div className="mt-3 flex items-center justify-between text-[10px] text-[#7E887E]">
                  <span>{r.onboardDate ? `Listing ${fmtDate(r.onboardDate)}` : "Tanggal listing —"}</span>
                  <span>{r.underlyingType ?? "TRADIFI"}{r.underlyingSubType.length ? ` · ${r.underlyingSubType.join("/")}` : ""}</span>
                </div>
                <button type="button" onClick={() => onOpen(r.symbol)} className="mt-4 w-full rounded border border-[#96E75B]/40 bg-[#96E75B]/10 px-3 py-2 text-xs font-semibold text-[#96E75B]">Buka chart & positioning →</button>
              </article>
            ))}
          </div>
        </>
      )}
      <section className={`${panelCls} p-4 text-xs leading-relaxed text-[#8A928A]`}>
        <h3 className="mb-2 font-semibold text-[#F2F5F2]">Cara membaca</h3>
        <p>Harga perpetual dapat berada jauh dari valuasi privat terakhir dan tidak menjamin harga IPO. Periksa pengumuman produk Binance untuk index, settlement/conversion, leverage maksimum, dan perubahan fase dari pre-IPO ke regular.</p>
      </section>
    </div>
  );
}
