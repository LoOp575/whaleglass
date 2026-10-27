"use client";

/**
 * Pump Rate — menu lintasan ketiga. Rumus independen (hanya MFI14 + volume,
 * TF 15m): koin oversold yang DIAM dua candle lalu MELEDAK — candle bakar
 * ≥ +1.5% dengan volume ≥ 2× rata-rata = momen penciptaan momentum.
 *
 * Semua angka episode jujur dari lifecycle yang sama dengan Catcher/Gate
 * (elim close 1m −5%, survived 24 jam, struk publik). Blok statistik replay
 * 86 hari ditampilkan terpisah dari statistik live supaya tidak tertukar.
 */

import { Fragment, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import Receipt from "./Receipt";
import MfiCell from "./MfiCell";
import { fmtPrice, fmtUsd, timeAgo } from "@/lib/market/format";
import { track } from "./usePro";
import { usePolling } from "./usePolling";

interface PumpRow {
  id: string;
  symbol: string; // "••••••" dari server bila locked (tamu + fresh)
  risePct: number;
  price: number | null; // null = ditahan server (locked)
  ts: number;
  source: string;
  fresh: boolean;
  locked?: boolean; // server-side paywall: fresh <24 jam untuk tamu
  ageMin: number;
  sincePct: number | null;
  nowPrice: number | null;
  state: string;
  vol24: number | null;
  mfi: number | null;
  mfiBorn: number | null;
}

interface EpStats {
  alive: number;
  eliminated: number;
  survived: number;
}

interface PumpMeta {
  source: string;
  threshold: number;
  scanned: number;
  scannedWindowSec?: number;
  watchlist: number;
  updated?: number | null;
  newestTs?: number | null;
  episodes?: EpStats;
}

export default function PumpRate({
  onOpen,
  onUnlockPro,
  pro,
}: {
  onOpen: (sym: string) => void;
  onUnlockPro: () => void;
  pro: boolean;
}) {
  const [rows, setRows] = useState<PumpRow[]>([]);
  const [meta, setMeta] = useState<PumpMeta | null>(null);
  const [struk, setStruk] = useState<string | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ok" | "error">("loading");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    track("pricing_view", "pump-rate");
  }, []);

  usePolling(
    async (signal) => {
      try {
        const r = await fetch("/api/pump?source=rate", { cache: "no-store", signal });
        if (!r.ok) throw new Error(`pump ${r.status}`);
        const d = await r.json();
        if (signal.aborted) return;
        setRows(d.rows || []);
        setMeta(d.meta || null);
        setLoadState("ok");
      } catch {
        if (!signal.aborted) {
          setLoadState((prev) => (prev === "ok" ? prev : "error"));
        }
      }
    },
    20_000,
    [reloadKey]
  );

  const ep = meta?.episodes;

  return (
    <div className="space-y-4">
      {/* explainer */}
      <div className="rounded-lg border border-[#96E75B]/40 bg-[#0E110E] p-4">
        <div className="flex items-center gap-2">
          <Badge className="bg-[#96E75B] text-[#070807] hover:bg-[#96E75B] font-bold text-[10px]">
            ⚡ MENU BARU
          </Badge>
          <span className="text-sm font-bold text-[#F2F5F2]">Pump Rate</span>
          <span className="ml-auto text-[10px] text-[#7E887E]">rumus: MFI14 + volume · TF 15m</span>
        </div>
        <details className="mt-2">
          <summary className="cursor-pointer text-xs font-semibold text-[#8A928A]">Rumus tiga langkah &amp; hasil replay (beserta keterbatasannya)</summary>
          <p className="mt-2 font-sans text-sm text-[#C9CEC6] leading-relaxed">
          Radar pemicu yang beda rumus dari Catcher/Gate: menangkap koin{" "}
          <b className="text-[#96E75B]">oversold yang diam lalu meledak</b> — tiga langkah wajib
          berurutan di TF 15m:
        </p>
        <div className="mt-3 grid gap-2 md:grid-cols-3">
          <div className="rounded-lg border border-[#1E231E] bg-[#0B0D0B] p-2.5">
            <div className="text-[10px] font-bold tracking-wider text-[#96E75B]">1 · OVERSOLD</div>
            <div className="mt-1 text-[11px] text-[#C9CEC6]">
              MFI(14) &lt; <b>30</b> — arus duit keluar ekstrem, diukur di candle sebelum bakar
            </div>
          </div>
          <div className="rounded-lg border border-[#1E231E] bg-[#0B0D0B] p-2.5">
            <div className="text-[10px] font-bold tracking-wider text-[#E7C75B]">2 · SENYAP</div>
            <div className="mt-1 text-[11px] text-[#C9CEC6]">
              2 candle berturut volume &lt; <b>0.8×</b> rata-rata (MA20) — akumulasi diam-diam
            </div>
          </div>
          <div className="rounded-lg border border-[#1E231E] bg-[#0B0D0B] p-2.5">
            <div className="text-[10px] font-bold tracking-wider text-[#F2F5F2]">3 · BAKAR</div>
            <div className="mt-1 text-[11px] text-[#C9CEC6]">
              Candle naik ≥ <b>+1.5%</b> dengan volume ≥ <b>2.0×</b> MA20 → ⚡ alert + cooldown 2 jam
            </div>
          </div>
        </div>
        <div className="mt-3 text-[11px] leading-relaxed text-[#7E887E]">
          Hasil replay 86 hari (50 pair USDT terliquid, 391.139 candle baseline, 08 Apr–25 Okt 2026):{" "}
          <b className="text-[#C9CEC6]">32 alert</b> (0.4/hari) · 2 jam setelah alert{" "}
          <b className="text-[#96E75B]">21.9% menyentuh +3%</b> (3.71× lebih sering dari koin
          sembarang) · <b className="text-[#96E75B]">12.5% menyentuh +5%</b> (6.0×) · arahnya serupa di
          tiga sub-periode (16.7 / 25.0 / 25.0%). Keterbatasan replay: data spot (feed live memakai
          futures), 50 pair terliquid saat ini, threshold dipilih dari sampel yang sama (in-sample),
          dan deteksi live bisa tiba sampai ±90 menit setelah candle bakar — jadi angka replay adalah
          batas atas yang optimistis, bukan janji. Catatan jujur: median harga 2 jam kemudian{" "}
          <b className="text-[#F2555A]">−0.32%</b> — spike sering retrace, ini radar buat buka chart
          cepat, bukan tombol auto-buy. Sinyal baru (&lt;24 jam) khusus PRO: untuk tamu
          simbol &amp; harganya diburamkan (dan ditahan di server) — yang tampil hanya
          % kenaikan + umurnya; sinyal ≥24 jam terbuka gratis.
        </div>
        </details>
        <div className="mt-2 text-[11px] text-[#7E887E]">
          Watchlist {meta?.watchlist ?? "…"} token ·{" "}
          {meta ? `${meta.scanned}/${meta.watchlist} snapshot ≤60 mnt · scan terakhir ${meta.newestTs ? timeAgo(meta.newestTs) : "…"} · ` : ""}
          {ep ? `${ep.alive} episode hidup · ${ep.survived} survived · ${ep.eliminated} dieliminasi (48j) · ` : ""}
          auto-refresh 20 dtk
        </div>
      </div>

      {/* feed */}
      <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] overflow-hidden">
        <div className="max-h-[480px] overflow-y-auto overflow-x-auto wg-scroll">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="sticky top-0 bg-[#0B0D0B] z-10">
              <tr className="text-left text-[10px] tracking-[0.12em] text-[#8A928A]">
                <th className="py-2.5 px-3 font-medium">TOKEN</th>
                <th className="py-2.5 px-3 font-medium text-right text-[#96E75B]/80">BAKAR 15M</th>
                <th className="py-2.5 px-3 font-medium text-right">💵 MFI</th>
                <th className="py-2.5 px-3 font-medium text-right text-[#E7C75B]/80">HARGA DETEKSI</th>
                <th className="py-2.5 px-3 font-medium text-right">SEJAK ALERT</th>
                <th className="py-2.5 px-3 font-medium text-right hidden md:table-cell">VOL 24J</th>
                <th className="py-2.5 px-3 font-medium text-right">TERTANGKAP</th>
                <th className="py-2.5 px-3 font-medium text-right">BUKTI</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && loadState === "loading" && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[#8A928A] text-sm">
                    Memuat sinyal…
                  </td>
                </tr>
              )}
              {rows.length === 0 && loadState === "error" && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[#8A928A] text-sm">
                    Gagal memuat sinyal.{" "}
                    <button type="button" onClick={() => { setLoadState("loading"); setReloadKey((k) => k + 1); }} className="underline text-[#96E75B] underline-offset-4">
                      Coba lagi
                    </button>
                  </td>
                </tr>
              )}
              {rows.length === 0 && loadState === "ok" && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[#8A928A] text-sm">
                    Belum ada candle bakar tertangkap. Pola ini butuh tiga syarat berurutan —{" "}
                    {meta ? `±0.4 alert/hari di replay, jadi sinyal jarang tapi terpilih.` : "memuat…"}
                  </td>
                </tr>
              )}
              {rows.map((r, i) => {
                const rowLocked = r.locked === true || (r.fresh && !pro);
                const key = rowLocked ? `locked:${r.ts}:${i}` : `${r.symbol}:${r.ts}`;
                const open = struk === key && !rowLocked;
                return (
                <Fragment key={key}>
                <tr
                  key={key}
                  onClick={() => {
                    if (rowLocked) {
                      track("unlock_click", "rate-row@pump-rate");
                      onUnlockPro();
                    } else {
                      onOpen(r.symbol);
                    }
                  }}
                  className="border-t border-[#1A1E1A] hover:bg-[#141814] cursor-pointer transition-colors"
                >
                  <td className="py-2.5 px-3 font-semibold font-mono text-[#F2F5F2]">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (rowLocked) {
                          track("unlock_click", "rate-row@pump-rate");
                          onUnlockPro();
                        } else {
                          onOpen(r.symbol);
                        }
                      }}
                      className="font-semibold text-[#F2F5F2] underline-offset-4 hover:text-[#96E75B] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#96E75B]"
                      aria-label={rowLocked ? "Sinyal baru khusus Pro — buka penawaran Pro" : `Buka token ${r.symbol}`}
                    >
                      {rowLocked ? (
                        <span className="wg-fake" aria-hidden="true">{r.symbol}</span>
                      ) : (
                        r.symbol
                      )}
                    </button>
                    {r.state === "survived" && (
                      <Badge
                        className="ml-2 border border-[#E7C75B]/60 bg-transparent text-[#E7C75B] hover:bg-[#E7C75B]/10 font-bold text-[10px]"
                        title="Episode lolos 24 jam tanpa tersentuh eliminasi (close 1m tak pernah −5% di bawah alert)"
                      >
                        🛡 SURVIVED
                      </Badge>
                    )}
                    {r.fresh && (
                      <Badge className="ml-2 bg-[#96E75B] text-[#070807] hover:bg-[#96E75B] font-bold text-[10px]">
                        {rowLocked ? "PRO · BARU" : "BARU"}
                      </Badge>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-[#96E75B] font-semibold">
                    +{r.risePct.toFixed(2)}%
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    {rowLocked ? (
                      <span className="wg-fake" aria-hidden="true">••</span>
                    ) : (
                      <MfiCell mfi={r.mfi ?? null} born={r.mfiBorn ?? null} />
                    )}
                  </td>
                  <td
                    className="py-2.5 px-3 text-right tabular-nums text-[#E7C75B]"
                    title="Harga pasar saat scanner mendeteksi sinyal (bukan close candle bakar) — semua pengukuran sejak-alert memakai harga ini"
                  >
                    {rowLocked ? (
                      <span className="wg-fake" aria-hidden="true">•••</span>
                    ) : (
                      fmtPrice(r.price ?? 0)
                    )}
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums">
                    {rowLocked ? (
                      <span className="wg-fake" aria-hidden="true">•••</span>
                    ) : r.sincePct === null || r.sincePct === undefined ? (
                      <span className="text-[11px] text-[#7E887E] font-normal">—</span>
                    ) : (
                      <>
                        <div
                          className={`text-[11px] font-semibold ${
                            r.sincePct >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"
                          }`}
                        >
                          {r.sincePct >= 0 ? "+" : ""}
                          {r.sincePct.toFixed(2)}%
                        </div>
                        <div className="text-[10px] leading-tight">
                          {r.nowPrice != null ? (
                            <>
                              <span className="text-[#E7C75B]">{fmtPrice(r.price ?? 0)}</span>
                              <span className="text-[#7E887E]"> → </span>
                              <span className="text-[#C9CEC6]">{fmtPrice(r.nowPrice)}</span>
                            </>
                          ) : (
                            <span className="text-[#E7C75B]">{fmtPrice(r.price ?? 0)}</span>
                          )}
                        </div>
                      </>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-[#C9CEC6] hidden md:table-cell" title="Volume 24 jam koin (USD quote)">
                    {rowLocked ? (
                      <span className="wg-fake" aria-hidden="true">•••</span>
                    ) : r.vol24 != null ? (
                      fmtUsd(r.vol24)
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right text-[11px] text-[#7E887E]">
                    {r.fresh ? timeAgo(r.ts).replace(" lalu", "") : timeAgo(r.ts)}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        if (rowLocked) {
                          track("unlock_click", "rate-struk@pump-rate");
                          onUnlockPro();
                          return;
                        }
                        setStruk(open ? null : key);
                        if (!open) track("receipt_open", `rate@${r.symbol}`);
                      }}
                      className={`rounded border px-2.5 py-1.5 text-[11px] transition-colors ${
                        open
                          ? "border-[#96E75B]/60 bg-[#96E75B]/10 text-[#96E75B]"
                          : "border-[#2A302A] text-[#8A928A] hover:border-[#96E75B]/50 hover:text-[#96E75B]"
                      }`}
                      title={rowLocked ? "Struk sinyal baru khusus Pro" : "Struk: harga sejak sinyal, puncak searah, dan status target"}
                    >
                      🧾
                    </button>
                  </td>
                </tr>
                {open && (
                  <tr key={key + "-struk"} className="border-t border-[#1A1E1A] bg-[#0B0D0B]">
                    <td colSpan={8} className="px-3 py-2">
                      <div className="mb-1.5 text-[10px] text-[#8A928A]">
                        💵 MFI saat kondisi terpicu:{" "}
                        <b className={r.mfiBorn != null ? "text-[#C9CEC6]" : "text-[#7E887E]"}>
                          {r.mfiBorn != null ? `${r.mfiBorn.toFixed(0)} (oversold <30)` : "n/a"}
                        </b>
                        {" · "}MFI sekarang: {r.mfi != null ? r.mfi.toFixed(0) : "n/a"} — pengamat, belum jadi hakim
                      </div>
                      <Receipt kind="pump" id={r.id} symbol={r.symbol} price={r.price ?? 0} ts={r.ts} side="long" heightPx={64} />
                    </td>
                  </tr>
                )}
                </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
