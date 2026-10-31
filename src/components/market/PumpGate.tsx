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
import { usePolling } from "./usePolling";

interface PumpRow {
  id: string;
  symbol: string; // "••••••" dari server bila locked (tamu + fresh)
  risePct: number;
  price: number | null; // null = ditahan server (locked)
  low24: number | null;
  high24: number | null;
  ts: number;
  source: string;
  fresh: boolean;
  locked?: boolean; // server-side paywall: fresh <24 jam untuk tamu
  ageMin: number;
  sincePct: number | null;
  nowPrice: number | null;
  state: string; // alive | survived | "" (eliminated di-hide server)
  vol24: number | null;
  oiUsd: number | null;
  ageDays: number | null;
  mfi: number | null; // MFI 15m live (pengamat) — null = n/a
  mfiBorn: number | null; // MFI saat episode lahir
  gateFlow?: {
    tier: "WATCH" | "ALERT" | "HOT";
    tierUp: boolean;
    mfi: number;
    zBuy: number;
    zSell: number;
    sellMult: number;
    ratio: number;
    regainPct: number;
    lagCandles: number;
    lagSec: number;
  } | null;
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
  scannedWindowSec?: number;
  watchlist: number;
  updated?: number | null;
  newestTs?: number | null;
  gateWatch?: { passed: number; total: number };
  episodes?: EpStats;
  hidden?: number;
  duel?: { catcher: EpStats; gate: EpStats };
  duelGate2?: { classic: EpStats; flow: EpStats };
  gateFlow?: {
    sellMult: number;
    mfiMax: number;
    reclaimPct: number;
    maxChasePct: number;
    waitMin: number;
    zTierUp: number;
    cooldownMin: number;
    minVolUsd: number;
    minAgeDays: number;
  };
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
  // Survival rate hanya dari episode yang SUDAH resolved — episode yang
  // masih hidup belum punya hasil dan tidak boleh masuk penyebut.
  const resolved = s.survived + s.eliminated;
  const rate = resolved ? Math.round((s.survived / resolved) * 100) : null;
  return (
    <div className="rounded-lg border border-[#2A302A] bg-[#0B0D0B] p-3">
      <div className="flex items-center gap-2">
        <span className="text-[10px] font-bold tracking-[0.14em]" style={{ color: accent }}>
          {label}
        </span>
        <span className="ml-auto text-[10px] text-[#7E887E]">{note}</span>
      </div>
      <div className="mt-2 flex items-end gap-1.5">
        <span className="text-2xl font-bold tabular-nums leading-none" style={{ color: accent }}>
          {rate === null ? "—" : `${rate}%`}
        </span>
        <span className="pb-0.5 text-[10px] text-[#8A928A]">survived · dari {resolved} resolved (48j)</span>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-1.5 text-center text-[10px]">
        <div className="rounded border border-[#1E231E] px-1 py-1">
          <div className="text-[#7E887E]">hidup</div>
          <div className="font-bold tabular-nums text-[#C9CEC6]">{s.alive}</div>
        </div>
        <div className="rounded border border-[#1E231E] px-1 py-1">
          <div className="text-[#7E887E]">survived</div>
          <div className="font-bold tabular-nums text-[#E7C75B]">{s.survived}</div>
        </div>
        <div className="rounded border border-[#1E231E] px-1 py-1">
          <div className="text-[#7E887E]">eliminasi</div>
          <div className="font-bold tabular-nums text-[#F2555A]">{s.eliminated}</div>
        </div>
      </div>
    </div>
  );
}

export default function PumpGate({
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
  // Dua lintasan berdampingan: "gate" (kontrol, rise 2%) dan "gate2" (baru,
  // flow absorption). Gate lama tidak pernah dimatikan selama uji.
  const [lane, setLane] = useState<"gate" | "gate2">("gate");

  useEffect(() => {
    track("pricing_view", "pump-gate");
  }, []);

  usePolling(
    async (signal) => {
      try {
        const r = await fetch(`/api/pump?source=${lane}`, { cache: "no-store", signal });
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
    [reloadKey, lane]
  );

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
        <div className="mt-3 flex flex-wrap gap-2">
          {(
            [
              { id: "gate" as const, label: "GATE KLASIK · kontrol" },
              { id: "gate2" as const, label: "GATE FLOW · baru" },
            ]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setLane(t.id)}
              aria-pressed={lane === t.id}
              className={`rounded border px-2.5 py-1 text-[10px] font-bold tracking-[0.08em] transition-colors ${
                lane === t.id
                  ? "border-[#E7C75B] bg-[#E7C75B] text-[#070807]"
                  : "border-[#2A302A] text-[#8A928A] hover:border-[#E7C75B]/60 hover:text-[#E7C75B]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {lane === "gate" ? (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs font-semibold text-[#8A928A]">Cara membaca &amp; hipotesis eksperimen ini</summary>
          <p className="mt-2 font-sans text-sm text-[#C9CEC6] leading-relaxed">
          Eksperimen: bel pump diturunkan ke <b className="text-[#96E75B]">≥ {meta?.threshold ?? 2}% dari low
          24 jam</b> (lebih awal dari Pump Catcher yang 3%) — tapi hanya boleh berbunyi di koin yang lolos{" "}
          <b className="text-[#E7C75B]">gate kualitas</b>: volume 24 jam ≥{" "}
          <b>{fmtUsd(meta?.gate?.minVolUsd ?? 1_000_000)}</b> dan umur koin ≥{" "}
          <b>{meta?.gate?.minAgeDays ?? 10} hari</b> sejak onboard Binance. Koin sepi dan koin baru-listing
          (diduga sumber utama sinyal palsu) tidak pernah dapat bel. Hipotesis yang sedang diuji:
          sensitivitas bisa naik tanpa menaikkan noise — buktinya dibaca dari duel episode di bawah,
          dan sampai sekarang belum terbukti lebih baik dari Pump Catcher.
          Aturan episode sama persis dengan Pump Catcher (kematian tunggal: close 1m −5% di bawah
          alert, badge 🛡 SURVIVED 24 jam, re-entry instan + cooldown 60 menit) — jadi duel-nya adil:
          yang dibandingkan cuma pintu + threshold. Sama seperti Pump Catcher, sinyal baru
          (&lt;24 jam) khusus PRO — untuk tamu simbol &amp; harganya diburamkan (dan ditahan
          di server); yang tampil hanya % kenaikan + umurnya.
        </p>
        </details>
        ) : (
        <details className="mt-2" open>
          <summary className="cursor-pointer text-xs font-semibold text-[#8A928A]">Rumus lintasan baru (flow absorption) — apa yang diukur</summary>
          <p className="mt-2 font-sans text-sm text-[#C9CEC6] leading-relaxed">
          Lintasan ini <b className="text-[#96E75B]">tidak</b> menunggu harga naik dulu. Yang dicari:
          penjual sudah kehabisan tenaga, lalu pembeli agresif masuk. Empat syarat di TF 15 menit —
          <b className="text-[#E7C75B]"> (1)</b> volume jual satu candle ≥ {meta?.gateFlow?.sellMult ?? 3}× median
          24 jam koin itu sendiri (bukan ambang dolar, supaya adil untuk koin besar dan kecil);
          <b className="text-[#E7C75B]"> (2)</b> MFI(14) di candle itu &lt; {meta?.gateFlow?.mfiMax ?? 30} (oversold);
          <b className="text-[#E7C75B]"> (3)</b> dalam ≤ {meta?.gateFlow?.waitMin ?? 45} menit sesudahnya volume beli
          ≥ {meta?.gateFlow?.reclaimPct ?? 60}% dari volume jual tadi;
          <b className="text-[#E7C75B]"> (4)</b> harga close berbalik naik tapi belum lari &gt; {meta?.gateFlow?.maxChasePct ?? 1}% (anti-chase).
          Tier WATCH/ALERT/HOT mengikuti kedalaman MFI (30/20/10); Z-score volume beli hanya menaikkan tier
          bila ≥ {meta?.gateFlow?.zTierUp ?? 2} — <b>skor, bukan gerbang</b>.
          Cooldown {meta?.gateFlow?.cooldownMin ?? 120} menit. Gate klasik tetap berjalan sebagai kontrol,
          jadi kedua lintasan bisa dibandingkan di Track Record.
          <br />
          <span className="text-[#8A928A]">Bukti simulasi (86 koin, 5 hari, 1m asli): target +5% dalam 24 jam tercapai
          57,7% vs 29,6% untuk koin yang sama di hari yang sama (lift 1,95×, n=26 → margin lebar). Di 2 jam
          hampir tidak ada yang menyentuh +5% — ini radar 24 jam, bukan alat scalping. Tanpa syarat MFI,
          pola ini justru <b className="text-[#F2555A]">di bawah</b> koin sembarang, jadi MFI bukan hiasan.</span>
          </p>
        </details>
        )}
        <div className="mt-2 text-[11px] text-[#7E887E]">
          Watchlist {meta?.watchlist ?? "…"} token ·{" "}
          {meta?.gateWatch
            ? `${meta.gateWatch.passed} lolos gate sekarang (${Math.round(
                (meta.gateWatch.passed / Math.max(1, meta.gateWatch.total)) * 100
              )}%) · `
            : ""}
          {meta ? `${meta.scanned}/${meta.watchlist} snapshot ≤60 mnt · scan terakhir ${meta.newestTs ? timeAgo(meta.newestTs) : "…"} · ` : ""}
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
        <div className="max-h-[480px] overflow-y-auto overflow-x-auto wg-scroll">
          <table className="w-full min-w-[880px] text-sm">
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
              {rows.length === 0 && loadState === "loading" && (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-[#8A928A] text-sm">
                    Memuat sinyal…
                  </td>
                </tr>
              )}
              {rows.length === 0 && loadState === "error" && (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-[#8A928A] text-sm">
                    Gagal memuat sinyal.{" "}
                    <button type="button" onClick={() => { setLoadState("loading"); setReloadKey((k) => k + 1); }} className="underline text-[#96E75B] underline-offset-4">
                      Coba lagi
                    </button>
                  </td>
                </tr>
              )}
              {rows.length === 0 && loadState === "ok" && (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-[#8A928A] text-sm">
                    {lane === "gate2"
                      ? "Belum ada setup flow-absorption. Syaratnya: spike jual ≥3× median + MFI<30 + pembeli menyerap ≥60% dalam 45 menit."
                      : `Belum ada alert lolos gate. Koin berkualitas yang naik ≥ ${meta?.threshold ?? 2}% dari low 24 jam akan muncul di sini.`}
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
                      track("unlock_click", "pg-row@pump-gate");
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
                          track("unlock_click", "pg-row@pump-gate");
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
                    {r.gateFlow && (
                      <Badge
                        className={`ml-2 border bg-transparent font-bold text-[10px] ${
                          r.gateFlow.tier === "HOT"
                            ? "border-[#96E75B]/60 text-[#96E75B] hover:bg-[#96E75B]/10"
                            : r.gateFlow.tier === "ALERT"
                              ? "border-[#E7C75B]/60 text-[#E7C75B] hover:bg-[#E7C75B]/10"
                              : "border-[#3A423A] text-[#8A928A] hover:bg-[#3A423A]/20"
                        }`}
                        title="Kedalaman MFI saat candle jual: WATCH <30 · ALERT <20 · HOT <10"
                      >
                        {r.gateFlow.tier}
                        {r.gateFlow.tierUp ? " · beli kuat" : ""}
                      </Badge>
                    )}
                    {r.gateFlow && !rowLocked && (
                      <div className="mt-0.5 font-sans text-[10px] font-normal text-[#7E887E]">
                        MFI {Math.round(r.gateFlow.mfi)} · jual {r.gateFlow.sellMult.toFixed(1)}× median ·
                        beli {Math.round(r.gateFlow.ratio * 100)}% · pantul +{r.gateFlow.regainPct.toFixed(2)}%
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-[#96E75B] font-semibold">
                    +{r.risePct.toFixed(1)}%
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
                        <div
                          className="text-[10px] leading-tight"
                          title={`alert ${fmtPrice(r.price ?? 0)} → sekarang ${
                            r.nowPrice != null ? fmtPrice(r.nowPrice) : "?"
                          }`}
                        >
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
                  <td className="py-2.5 px-3 text-right">
                    {rowLocked ? (
                      <span className="wg-fake" aria-hidden="true">••</span>
                    ) : (
                      <MfiCell mfi={r.mfi ?? null} born={r.mfiBorn ?? null} />
                    )}
                  </td>
                  <td
                    className="py-2.5 px-3 text-right tabular-nums text-[#E7C75B]"
                    title="Harga terkunci saat alert tertangkap (bukan harga sekarang)"
                  >
                    {rowLocked ? (
                      <span className="wg-fake" aria-hidden="true">•••</span>
                    ) : (
                      fmtPrice(r.price ?? 0)
                    )}
                  </td>
                  <td
                    className="py-2.5 px-3 text-right tabular-nums text-[#8A928A] hidden md:table-cell"
                    title="Low 24 jam saat episode lahir — titik start pergerakan"
                  >
                    {rowLocked ? (
                      <span className="wg-fake" aria-hidden="true">•••</span>
                    ) : (
                      fmtPrice(r.low24 ?? 0)
                    )}
                  </td>
                  <td
                    className="py-2.5 px-3 text-right tabular-nums text-[#C9CEC6] hidden md:table-cell"
                    title="Volume 24 jam (USD quote) — syarat gate ≥ $1M"
                  >
                    {rowLocked ? (
                      <span className="wg-fake" aria-hidden="true">•••</span>
                    ) : r.vol24 != null ? (
                      fmtUsd(r.vol24)
                    ) : (
                      "—"
                    )}
                  </td>
                  <td
                    className="py-2.5 px-3 text-right tabular-nums text-[#C9CEC6] hidden lg:table-cell"
                    title="Umur koin sejak onboard Binance — syarat gate ≥ 10 hari"
                  >
                    {rowLocked ? (
                      <span className="wg-fake" aria-hidden="true">•••</span>
                    ) : r.ageDays != null ? (
                      fmtAge(r.ageDays)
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
                          track("unlock_click", "pg-struk@pump-gate");
                          onUnlockPro();
                          return;
                        }
                        setStruk(open ? null : key);
                        if (!open) track("receipt_open", `gate@${r.symbol}`);
                      }}
                      className={`rounded border px-2.5 py-1.5 text-[11px] transition-colors ${
                        open
                          ? "border-[#E7C75B]/60 bg-[#E7C75B]/10 text-[#E7C75B]"
                          : "border-[#2A302A] text-[#8A928A] hover:border-[#E7C75B]/50 hover:text-[#E7C75B]"
                      }`}
                      title={rowLocked ? "Struk sinyal baru khusus Pro" : "Struk: harga sejak sinyal, puncak searah, dan status target"}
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
                        <b className={r.mfiBorn != null ? "text-[#C9CEC6]" : "text-[#7E887E]"}>
                          {r.mfiBorn != null ? `${r.mfiBorn.toFixed(0)} (${r.mfiBorn >= 55 ? "TINGGI" : r.mfiBorn >= 45 ? "NETRAL" : "RENDAH"})` : "n/a"}
                        </b>
                        {" · "}sekarang: {r.mfi != null ? r.mfi.toFixed(0) : "n/a"} — pengamat, belum jadi hakim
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
