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

interface PumpRow {
  id: string;
  symbol: string;
  risePct: number;
  price: number;
  ts: number;
  source: string;
  fresh: boolean;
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
  watchlist: number;
  episodes?: EpStats;
}

export default function PumpRate({
  onOpen,
  onUnlockPro,
}: {
  onOpen: (sym: string) => void;
  onUnlockPro: () => void;
}) {
  const [rows, setRows] = useState<PumpRow[]>([]);
  const [meta, setMeta] = useState<PumpMeta | null>(null);
  const [struk, setStruk] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch("/api/pump?source=rate", { cache: "no-store" });
        const d = await r.json();
        if (!alive) return;
        setRows(d.rows || []);
        setMeta(d.meta || null);
      } catch { /* ignore */ }
    };
    track("pricing_view", "pump-rate");
    load();
    const t = setInterval(load, 20_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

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
          <span className="ml-auto text-[9px] text-[#5A625A]">rumus: MFI14 + volume · TF 15m</span>
        </div>
        <p className="mt-2 text-sm text-[#C9CEC6] leading-relaxed">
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
        <div className="mt-3 text-[11px] leading-relaxed text-[#6A726A]">
          Hasil replay 86 hari (50 pair USDT terliquid, 391.139 candle baseline, 08 Apr–25 Okt 2026):{" "}
          <b className="text-[#C9CEC6]">32 alert</b> (0.4/hari) · 2 jam setelah alert{" "}
          <b className="text-[#96E75B]">21.9% menyentuh +3%</b> (3.71× lebih sering dari koin
          sembarang) · <b className="text-[#96E75B]">12.5% menyentuh +5%</b> (6.0×) · konsisten di
          semua periode (16.7 / 25.0 / 25.0%). Catatan jujur: median harga 2 jam kemudian{" "}
          <b className="text-[#F2555A]">−0.32%</b> — spike sering retrace, ini radar buat buka chart
          cepat, bukan tombol auto-buy.
        </div>
        <div className="mt-2 text-[11px] text-[#6A726A]">
          Watchlist {meta?.watchlist ?? "…"} token ·{" "}
          {ep ? `${ep.alive} episode hidup · ${ep.survived} survived · ${ep.eliminated} dieliminasi (48j) · ` : ""}
          auto-refresh 20 dtk
        </div>
      </div>

      {/* feed */}
      <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] overflow-hidden">
        <div className="max-h-[480px] overflow-y-auto wg-scroll">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-[#0B0D0B] z-10">
              <tr className="text-left text-[10px] tracking-[0.12em] text-[#8A928A]">
                <th className="py-2.5 px-3 font-medium">TOKEN</th>
                <th className="py-2.5 px-3 font-medium text-right text-[#96E75B]/80">BAKAR 15M</th>
                <th className="py-2.5 px-3 font-medium text-right">💵 MFI</th>
                <th className="py-2.5 px-3 font-medium text-right text-[#E7C75B]/80">HARGA ALERT</th>
                <th className="py-2.5 px-3 font-medium text-right">SEJAK ALERT</th>
                <th className="py-2.5 px-3 font-medium text-right hidden md:table-cell">VOL 24J</th>
                <th className="py-2.5 px-3 font-medium text-right">TERTANGKAP</th>
                <th className="py-2.5 px-3 font-medium text-right">BUKTI</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[#8A928A] text-sm">
                    Belum ada candle bakar tertangkap. Pola ini butuh tiga syarat berurutan —{" "}
                    {meta ? `±0.4 alert/hari di replay, jadi sinyal jarang tapi terpilih.` : "memuat…"}
                  </td>
                </tr>
              )}
              {rows.map((r) => {
                const key = `${r.symbol}:${r.ts}`;
                const open = struk === key;
                return (
                <Fragment key={key}>
                <tr
                  key={key}
                  onClick={() => {
                    if (r.fresh) {
                      track("unlock_click", "rate-row@pump-rate");
                      onUnlockPro();
                    } else {
                      onOpen(r.symbol);
                    }
                  }}
                  className="border-t border-[#1A1E1A] hover:bg-[#141814] cursor-pointer transition-colors"
                >
                  <td className="py-2.5 px-3 font-semibold font-mono text-[#F2F5F2]">
                    {r.symbol}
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
                        PRO · BARU
                      </Badge>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-[#96E75B] font-semibold">
                    +{r.risePct.toFixed(2)}%
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <MfiCell mfi={r.mfi ?? null} born={r.mfiBorn ?? null} />
                  </td>
                  <td
                    className="py-2.5 px-3 text-right tabular-nums text-[#E7C75B]"
                    title="Harga close candle bakar saat alert tertangkap"
                  >
                    {fmtPrice(r.price)}
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums">
                    {r.sincePct === null || r.sincePct === undefined ? (
                      <span className="text-[11px] text-[#6A726A] font-normal">—</span>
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
                        <div className="text-[9px] leading-tight">
                          {r.nowPrice != null ? (
                            <>
                              <span className="text-[#E7C75B]">{fmtPrice(r.price)}</span>
                              <span className="text-[#6A726A]"> → </span>
                              <span className="text-[#C9CEC6]">{fmtPrice(r.nowPrice)}</span>
                            </>
                          ) : (
                            <span className="text-[#E7C75B]">{fmtPrice(r.price)}</span>
                          )}
                        </div>
                      </>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-[#C9CEC6] hidden md:table-cell" title="Volume 24 jam koin (USD quote)">
                    {r.vol24 != null ? fmtUsd(r.vol24) : "—"}
                  </td>
                  <td className="py-2.5 px-3 text-right text-[11px] text-[#6A726A]">
                    {r.fresh ? timeAgo(r.ts).replace(" lalu", "") : timeAgo(r.ts)}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setStruk(open ? null : key);
                        if (!open) track("receipt_open", `rate@${r.symbol}`);
                      }}
                      className={`rounded border px-1.5 py-0.5 text-[10px] transition-colors ${
                        open
                          ? "border-[#96E75B]/60 bg-[#96E75B]/10 text-[#96E75B]"
                          : "border-[#2A302A] text-[#8A928A] hover:border-[#96E75B]/50 hover:text-[#96E75B]"
                      }`}
                      title="Struk: harga sejak sinyal, puncak, WIN/MISS"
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
                        <b className={r.mfiBorn != null ? (r.mfiBorn >= 55 ? "text-[#96E75B]" : r.mfiBorn >= 45 ? "text-[#E7C75B]" : "text-[#F2555A]") : "text-[#5A625A]"}>
                          {r.mfiBorn != null ? `${r.mfiBorn.toFixed(0)} (oversold <30)` : "n/a"}
                        </b>
                        {" · "}MFI sekarang: {r.mfi != null ? r.mfi.toFixed(0) : "n/a"} — pengamat, belum jadi hakim
                      </div>
                      <Receipt kind="pump" id={r.id} symbol={r.symbol} price={r.price} ts={r.ts} side="long" heightPx={64} />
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
