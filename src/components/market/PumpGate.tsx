"use client";

/**
 * Pump Gate — menu eksperimen (Task 14): threshold 2% dari low 24 jam,
 * tapi hanya koin yang lolos GATE KUALITAS (volume 24j ≥ $1M + umur ≥ 10 hari).
 * Berlomba paralel dengan Pump Catcher (3%, semua koin) — data duel ditampilkan
 * langsung: makin awal bukan berarti makin berisik, kalau sumber noise dibuang
 * di pintu. Semua angka episode jujur dari lifecycle yang sama.
 */

import { Fragment, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import Receipt from "./Receipt";
import WhatsNew from "./WhatsNew";
import MfiCell from "./MfiCell";
import { fmtPrice, fmtUsd, timeAgo } from "@/lib/market/format";
import { track } from "./usePro";

interface PumpRow {
  id: string;
  symbol: string;
  risePct: number;
  price: number;
  low24: number;
  high24: number;
  ts: number;
  source: string;
  fresh: boolean;
  ageMin: number;
  sincePct: number | null;
  nowPrice: number | null;
  state: string; // alive | survived | "" (eliminated di-hide server)
  vol24: number | null;
  oiUsd: number | null;
  ageDays: number | null;
  mfi: number | null; // MFI 15m live (pengamat) — null = n/a
  mfiBorn: number | null; // MFI saat episode lahir
}

interface EpStats {
  alive: number;
  eliminated: number;
  survived: number;
}

interface PumpMeta {
  source: string;
  threshold: number;
  gate: { minVolUsd: number; minAgeDays: number };
  scanned: number;
  watchlist: number;
  gateWatch?: { passed: number; total: number };
  episodes?: EpStats;
  hidden?: number;
  duel?: { catcher: EpStats; gate: EpStats };
}

function fmtAge(d: number): string {
  if (d >= 365) return `${(d / 365).toFixed(1)} thn`;
  if (d >= 60) return `${Math.floor(d / 30)} bln`;
  return `${d} hr`;
}

function DuelCard({
  label,
  accent,
  s,
  note,
}: {
  label: string;
  accent: string;
  s: EpStats;
  note: string;
}) {
  const total = s.alive + s.survived + s.eliminated;
  const rate = total ? Math.round((s.survived / total) * 100) : null;
  return (
    <div className="rounded-lg border border-[#2A302A] bg-[#0B0D0B] p-3">
      <div className="flex items-center gap-2">
        <span className="text-[10px] font-bold tracking-[0.14em]" style={{ color: accent }}>
          {label}
        </span>
        <span className="ml-auto text-[9px] text-[#5A625A]">{note}</span>
      </div>
      <div className="mt-2 flex items-end gap-1.5">
        <span className="text-2xl font-bold tabular-nums leading-none" style={{ color: accent }}>
          {rate === null ? "—" : `${rate}%`}
        </span>
        <span className="pb-0.5 text-[9px] text-[#8A928A]">survived 48j</span>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-1.5 text-center text-[9px]">
        <div className="rounded border border-[#1E231E] px-1 py-1">
          <div className="text-[#5A625A]">hidup</div>
          <div className="font-bold tabular-nums text-[#C9CEC6]">{s.alive}</div>
        </div>
        <div className="rounded border border-[#1E231E] px-1 py-1">
          <div className="text-[#5A625A]">survived</div>
          <div className="font-bold tabular-nums text-[#E7C75B]">{s.survived}</div>
        </div>
        <div className="rounded border border-[#1E231E] px-1 py-1">
          <div className="text-[#5A625A]">eliminasi</div>
          <div className="font-bold tabular-nums text-[#F2555A]">{s.eliminated}</div>
        </div>
      </div>
    </div>
  );
}

export default function PumpGate({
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
        const r = await fetch("/api/pump?source=gate", { cache: "no-store" });
        const d = await r.json();
        if (!alive) return;
        setRows(d.rows || []);
        setMeta(d.meta || null);
      } catch { /* ignore */ }
    };
    track("pricing_view", "pump-gate");
    load();
    const t = setInterval(load, 20_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  const duel = meta?.duel;

  return (
    <div className="space-y-4">
      <WhatsNew />
      <div className="rounded-lg border border-[#E7C75B]/40 bg-[#0E110E] p-4">
        <div className="flex items-center gap-2">
          <Badge className="bg-[#E7C75B] text-[#070807] hover:bg-[#E7C75B] font-bold text-[10px]">
            🧪 UJI COBA
          </Badge>
          <span className="text-sm font-bold text-[#F2F5F2]">Pump Gate</span>
        </div>
        <p className="mt-2 text-sm text-[#C9CEC6] leading-relaxed">
          Eksperimen: bel pump diturunkan ke <b className="text-[#96E75B]">≥ {meta?.threshold ?? 2}% dari low
          24 jam</b> (lebih awal dari Pump Catcher yang 3%) — tapi hanya boleh berbunyi di koin yang lolos{" "}
          <b className="text-[#E7C75B]">gate kualitas</b>: volume 24 jam ≥{" "}
          <b>{fmtUsd(meta?.gate?.minVolUsd ?? 1_000_000)}</b> dan umur koin ≥{" "}
          <b>{meta?.gate?.minAgeDays ?? 10} hari</b> sejak onboard Binance. Koin sepi dan koin baru-listing
          (sumber utama sinyal palsu) tidak pernah dapat bel — jadi sensitivitas naik tanpa menaikkan noise.
          Aturan episode sama persis dengan Pump Catcher (kematian tunggal: close 1m −5% di bawah
          alert, badge 🛡 SURVIVED 24 jam, re-entry instan + cooldown 60 menit) — jadi duel-nya adil:
          yang dibandingkan cuma pintu + threshold.
        </p>
        <div className="mt-2 text-[11px] text-[#6A726A]">
          Watchlist {meta?.watchlist ?? "…"} token ·{" "}
          {meta?.gateWatch
            ? `${meta.gateWatch.passed} lolos gate sekarang (${Math.round(
                (meta.gateWatch.passed / Math.max(1, meta.gateWatch.total)) * 100
              )}%) · `
            : ""}
          {meta?.episodes
            ? `${meta.episodes.alive} episode hidup · ${meta.episodes.survived} survived · ${meta.episodes.eliminated} dieliminasi (48j) · `
            : ""}
          auto-refresh 20 dtk
        </div>
      </div>

      {duel && (
        <div className="grid gap-3 md:grid-cols-2">
          <DuelCard
            label="PUMP CATCHER"
            accent="#8A928A"
            s={duel.catcher}
            note="3% · semua koin · grup kontrol"
          />
          <DuelCard
            label="PUMP GATE 🧪"
            accent="#E7C75B"
            s={duel.gate}
            note="2% · koin lolos gate · eksperimen"
          />
        </div>
      )}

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
                <th className="py-2.5 px-3 font-medium text-right hidden md:table-cell">START 24J</th>
                <th className="py-2.5 px-3 font-medium text-right hidden md:table-cell">VOL 24J</th>
                <th className="py-2.5 px-3 font-medium text-right hidden lg:table-cell">UMUR</th>
                <th className="py-2.5 px-3 font-medium text-right">TERTANGKAP</th>
                <th className="py-2.5 px-3 font-medium text-right">BUKTI</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-[#8A928A] text-sm">
                    Belum ada alert lolos gate. Koin berkualitas yang naik ≥ {meta?.threshold ?? 2}% dari low
                    24 jam akan muncul di sini.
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
                      track("unlock_click", "pg-row@pump-gate");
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
                  <td
                    className="py-2.5 px-3 text-right tabular-nums text-[#8A928A] hidden md:table-cell"
                    title="Low 24 jam saat episode lahir — titik start pergerakan"
                  >
                    {fmtPrice(r.low24)}
                  </td>
                  <td
                    className="py-2.5 px-3 text-right tabular-nums text-[#C9CEC6] hidden md:table-cell"
                    title="Volume 24 jam (USD quote) — syarat gate ≥ $1M"
                  >
                    {r.vol24 != null ? fmtUsd(r.vol24) : "—"}
                  </td>
                  <td
                    className="py-2.5 px-3 text-right tabular-nums text-[#C9CEC6] hidden lg:table-cell"
                    title="Umur koin sejak onboard Binance — syarat gate ≥ 10 hari"
                  >
                    {r.ageDays != null ? fmtAge(r.ageDays) : "—"}
                  </td>
                  <td className="py-2.5 px-3 text-right text-[11px] text-[#6A726A]">
                    {r.fresh ? timeAgo(r.ts).replace(" lalu", "") : timeAgo(r.ts)}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setStruk(open ? null : key);
                        if (!open) track("receipt_open", `gate@${r.symbol}`);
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
                    <td colSpan={10} className="px-3 py-2">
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
