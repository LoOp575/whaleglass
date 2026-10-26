"use client";

import { Fragment, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import Receipt from "./Receipt";
import WhatsNew from "./WhatsNew";
import MfiCell from "./MfiCell";
import { fmtPrice, timeAgo } from "@/lib/market/format";
import { track } from "./usePro";

interface PumpRow {
  id: string;
  symbol: string;
  risePct: number;
  price: number;
  low24: number;
  high24: number;
  ts: number;
  fresh: boolean;
  ageMin: number;
  sincePct: number | null; // % harga live vs harga saat alert
  nowPrice: number | null; // harga live sekarang — pasangan "alert → sekarang"
  state: string; // alive | survived | "" (pra-lifecycle); eliminated di-hide server
  mfi: number | null; // MFI 15m live (pengamat) — null = n/a
  mfiBorn: number | null; // MFI saat episode lahir
}

interface PumpMeta {
  threshold: number;
  scanned: number;
  watchlist: number;
  episodes?: { alive: number; eliminated: number; survived: number };
  hidden?: number;
}

export default function PumpCatcher({
  onOpen,
  onUnlockPro,
}: {
  onOpen: (sym: string) => void;
  onUnlockPro: () => void;
}) {
  const [rows, setRows] = useState<PumpRow[]>([]);
  const [meta, setMeta] = useState<PumpMeta | null>(null);
  const [struk, setStruk] = useState<string | null>(null); // key symbol:ts dgn struk terbuka

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch("/api/pump", { cache: "no-store" });
        const d = await r.json();
        if (!alive) return;
        setRows(d.rows || []);
        setMeta(d.meta || null);
      } catch { /* ignore */ }
    };
    track("pricing_view", "pump-catcher");
    load();
    const t = setInterval(load, 20_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  return (
    <div className="space-y-4">
      <WhatsNew />
      <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-4">
        <p className="text-sm text-[#C9CEC6] leading-relaxed">
          Scanner memantau setiap token USDT perpetual dan menandai momen harga naik{" "}
          <b className="text-[#96E75B]">≥ {meta?.threshold ?? 3}% dari low 24 jam berjalan</b> — definisi
          &quot;pump awal&quot; yang sama dengan Pump Catcher. Setiap baris memuat dua harga:
          <b className="text-[#E7C75B]"> HARGA ALERT</b> (terkunci saat sinyal tertangkap) dan harga
          sekarang — berapapun telatnya lo buka HP, tetap terlihat <b>0.97 → 1.00</b> begitu saja.
          Kolom <b>SEJAK ALERT</b> adalah pergerakan live sejak sinyal: hijau = masih di atas harga
          alert, merah = di bawahnya. Setiap pergerakan = <b>satu episode</b> dengan kematian tunggal:
          cuma <b className="text-[#F2555A]">close candle 1m −5% di bawah harga alert</b> yang mengeliminasi
          (wick kecil tidak berbahaya — pump tidak mematikan episode). Baris mayat otomatis di-hide dari
          feed (struknya tetap tampil di Track Record — anti cherry-picking); lolos 24 jam dapat badge{" "}
          <b className="text-[#E7C75B]">SURVIVED</b>. Begitu tereliminasi, koin langsung dapat tiket balik
          ke kolam scan (cooldown 60 menit) — pump lanjutan tetap tertangkap, tanpa blackout 48 jam.
          Kolom <b className="text-[#E7C75B]">💵 MFI</b> = arus duit 15 menit (Money Flow Index 14):
          Level MFI tinggi/netral/rendah — murni pengamat v2, bukan sinyal atau hakim; n/a = koin baru
          belum cukup data. Sinyal <b>baru (&lt;24 jam)</b> diberi badge PRO:
          di sistem aslinya, sinyal real-time berbayar, sinyal lama gratis.
        </p>
        <div className="mt-2 text-[11px] text-[#6A726A]">
          Watchlist {meta?.watchlist ?? "…"} token · {meta?.scanned ?? 0} sudah terscan ·{" "}
          {meta?.episodes
            ? `${meta.episodes.alive} episode hidup · ${meta.episodes.survived} survived · ${meta.episodes.eliminated} dieliminasi (2 hari terakhir) · `
            : ""}
          auto-refresh 20 dtk
        </div>
      </div>

      <div className="rounded-lg border border-[#2A302A] bg-[#0E110E] overflow-hidden">
        <div className="max-h-[480px] overflow-y-auto wg-scroll">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-[#0B0D0B] z-10">
              <tr className="text-left text-[10px] tracking-[0.12em] text-[#8A928A]">
                <th className="py-2.5 px-3 font-medium">TOKEN</th>
                <th className="py-2.5 px-3 font-medium text-right">RISE DARI LOW</th>
                <th className="py-2.5 px-3 font-medium text-right">SEJAK ALERT</th>
                <th className="py-2.5 px-3 font-medium text-right">💵 MFI</th>
                <th className="py-2.5 px-3 font-medium text-right text-[#E7C75B]/80">HARGA ALERT</th>
                <th className="py-2.5 px-3 font-medium text-right hidden md:table-cell">LOW 24J</th>
                <th className="py-2.5 px-3 font-medium text-right">TERTANGKAP</th>
                <th className="py-2.5 px-3 font-medium text-right">BUKTI</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[#8A928A] text-sm">
                    Belum ada pump tertangkap. Scanner baru menyala — pantau terus.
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
                      track("unlock_click", "pc-row@pump-catcher");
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
                    +{r.risePct.toFixed(1)}%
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
                        <div
                          className="text-[9px] leading-tight"
                          title={`alert ${fmtPrice(r.price)} → sekarang ${
                            r.nowPrice != null ? fmtPrice(r.nowPrice) : "?"
                          }`}
                        >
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
                  <td className="py-2.5 px-3 text-right">
                    <MfiCell mfi={r.mfi ?? null} born={r.mfiBorn ?? null} />
                  </td>
                  <td
                    className="py-2.5 px-3 text-right tabular-nums text-[#E7C75B]"
                    title="Harga terkunci saat alert tertangkap (bukan harga sekarang)"
                  >
                    {fmtPrice(r.price)}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-[#8A928A] hidden md:table-cell">
                    {fmtPrice(r.low24)}
                  </td>
                  <td className="py-2.5 px-3 text-right text-[11px] text-[#6A726A]">
                    {r.fresh ? timeAgo(r.ts).replace(" lalu", "") : timeAgo(r.ts)}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setStruk(open ? null : key);
                        if (!open) track("receipt_open", `pump@${r.symbol}`);
                      }}
                      className={`rounded border px-1.5 py-0.5 text-[10px] transition-colors ${
                        open
                          ? "border-[#E7C75B]/60 bg-[#E7C75B]/10 text-[#E7C75B]"
                          : "border-[#2A302A] text-[#8A928A] hover:border-[#E7C75B]/50 hover:text-[#E7C75B]"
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
                        💵 Money Flow saat lahir:{" "}
                        <b className={r.mfiBorn != null ? (r.mfiBorn >= 55 ? "text-[#96E75B]" : r.mfiBorn >= 45 ? "text-[#E7C75B]" : "text-[#F2555A]") : "text-[#5A625A]"}>
                          {r.mfiBorn != null ? `${r.mfiBorn.toFixed(0)} (${r.mfiBorn >= 55 ? "TINGGI" : r.mfiBorn >= 45 ? "NETRAL" : "RENDAH"})` : "n/a"}
                        </b>
                        {" · "}sekarang: {r.mfi != null ? r.mfi.toFixed(0) : "n/a"} — pengamat, belum jadi hakim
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
