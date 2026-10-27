"use client";

/**
 * Pump Rate v2 — menu duel eksperimen di samping Pump Rate v1.
 *
 * v1 tidak diubah dan tetap berjalan sebagai kontrol. v2 memakai source
 * terpisah (`rate2`) agar episode, receipt, Pump Log, dan scoreboard bisa
 * dibandingkan langsung. Skor di layar adalah skor kualitas setup, bukan
 * probabilitas pump.
 */

import { Fragment, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import Receipt from "./Receipt";
import MfiCell from "./MfiCell";
import { fmtPrice, fmtUsd, timeAgo } from "@/lib/market/format";
import { track } from "./usePro";
import { usePolling } from "./usePolling";

interface RateV2Meta {
  score: number;
  tier: "A+" | "A" | "B";
  components: {
    exhaustion: number;
    compression: number;
    ignition: number;
    context: number;
    actionability: number;
  };
  lagSec: number;
  chasePct: number | null;
  burnCloseTs: number;
  burnClose: number;
  baseLow: number;
  baseHigh: number;
  atrPct: number;
  atrX: number;
  mfiTrough: number;
  mfiPrev: number;
  mfiRecovery: number;
  quietVolX: number;
  burnVolX: number;
  takerBuyPct: number;
  closeLocation: number;
  bodyShare: number;
  extension24Pct: number;
  reasons: string[];
}

interface PumpRow {
  id: string;
  symbol: string;
  risePct: number;
  price: number | null;
  ts: number;
  source: string;
  fresh: boolean;
  locked?: boolean;
  ageMin: number;
  sincePct: number | null;
  nowPrice: number | null;
  state: string;
  vol24: number | null;
  mfi: number | null;
  mfiBorn: number | null;
  rateV2: RateV2Meta | null;
}

interface EpStats {
  alive: number;
  eliminated: number;
  survived: number;
}

interface PumpMeta {
  source: string;
  minScore?: number;
  scanned: number;
  watchlist: number;
  updated?: number | null;
  newestTs?: number | null;
  episodes?: EpStats;
  pumpRateDuel?: { v1: EpStats; v2: EpStats };
}

interface GroupStat {
  total: number;
  resolved?: number;
  wins: number;
  winRate: number;
  medPeakPct: number | null;
  medMaePct?: number | null;
  medFinalPct?: number | null;
  targetFirstRate?: number | null;
  medWinHours: number | null;
}

interface ScorePair {
  v1: GroupStat | null;
  v2: GroupStat | null;
}

const pct = (v: number | null | undefined, digits = 1) =>
  v == null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(digits)}%`;

function lagLabel(sec: number | null | undefined): string {
  if (sec == null) return "n/a";
  if (sec < 60) return `${Math.round(sec)} dtk`;
  if (sec < 3600) return `${Math.round(sec / 60)} mnt`;
  return `${(sec / 3600).toFixed(1)} jam`;
}

function tierStyle(tier: RateV2Meta["tier"] | undefined): string {
  if (tier === "A+") return "border-[#96E75B]/70 bg-[#96E75B]/15 text-[#96E75B]";
  if (tier === "A") return "border-[#7DD7FC]/60 bg-[#7DD7FC]/10 text-[#7DD7FC]";
  return "border-[#E7C75B]/60 bg-[#E7C75B]/10 text-[#E7C75B]";
}

function DuelCard({
  title,
  accent,
  episodes,
  score,
  formula,
}: {
  title: string;
  accent: string;
  episodes?: EpStats;
  score: GroupStat | null;
  formula: string;
}) {
  const resolved = score?.resolved ?? score?.total ?? 0;
  const epTotal = episodes ? episodes.alive + episodes.survived + episodes.eliminated : 0;
  return (
    <div className="rounded-lg border border-[#1E231E] bg-[#0B0D0B] p-3">
      <div className="flex items-center gap-2">
        <span className="text-[11px] font-bold tracking-[0.14em]" style={{ color: accent }}>{title}</span>
        <span className="ml-auto text-[10px] text-[#7E887E]">{epTotal} episode / 48j</span>
      </div>
      <p className="mt-1 text-[10px] leading-relaxed text-[#7E887E]">{formula}</p>
      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        <div>
          <div className="text-lg font-bold tabular-nums" style={{ color: accent }}>{resolved}</div>
          <div className="text-[9px] tracking-wide text-[#7E887E]">RESOLVED 7H</div>
        </div>
        <div>
          <div className="text-lg font-bold tabular-nums text-[#F2F5F2]">
            {resolved ? `${score?.winRate.toFixed(0)}%` : "—"}
          </div>
          <div className="text-[9px] tracking-wide text-[#7E887E]">SENTUH +5%</div>
        </div>
        <div>
          <div className="text-lg font-bold tabular-nums text-[#F2F5F2]">
            {score?.targetFirstRate != null ? `${score.targetFirstRate.toFixed(0)}%` : "—"}
          </div>
          <div className="text-[9px] tracking-wide text-[#7E887E]">TARGET DULU</div>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2 text-[10px] text-[#8A928A]">
        <span>Puncak med. <b className="block text-[#F2F5F2]">{pct(score?.medPeakPct)}</b></span>
        <span>Lawan med. <b className="block text-[#F2555A]">{score?.medMaePct != null ? `-${score.medMaePct.toFixed(1)}%` : "—"}</b></span>
        <span>Akhir 24j <b className="block text-[#F2F5F2]">{pct(score?.medFinalPct)}</b></span>
      </div>
      <div className="mt-2 text-[10px] text-[#7E887E]">
        Episode: {episodes?.alive ?? 0} hidup · {episodes?.survived ?? 0} survived · {episodes?.eliminated ?? 0} eliminasi
      </div>
      {resolved > 0 && resolved < 30 && (
        <div className="mt-2 inline-block rounded border border-[#E0A23A]/40 bg-[#E0A23A]/10 px-2 py-0.5 text-[10px] font-semibold text-[#E0A23A]">
          Sampel kecil — belum konklusif
        </div>
      )}
    </div>
  );
}

function ScoreMeter({ label, value, max, color }: { label: string; value: number; max: number; color: string }) {
  return (
    <div>
      <div className="flex items-center justify-between text-[10px] text-[#8A928A]">
        <span>{label}</span>
        <span className="tabular-nums font-semibold text-[#F2F5F2]">{value.toFixed(1)}/{max}</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded bg-[#1E231E]">
        <div className="h-full rounded" style={{ width: `${Math.max(0, Math.min(100, (value / max) * 100))}%`, background: color }} />
      </div>
    </div>
  );
}

export default function PumpRateV2({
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
  const [scores, setScores] = useState<ScorePair>({ v1: null, v2: null });
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ok" | "error">("loading");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    track("pricing_view", "pump-rate-v2");
  }, []);

  usePolling(
    async (signal) => {
      try {
        const r = await fetch("/api/pump?source=rate2", { cache: "no-store", signal });
        if (!r.ok) throw new Error(`pump ${r.status}`);
        const d = await r.json();
        if (signal.aborted) return;
        setRows(d.rows || []);
        setMeta(d.meta || null);
        setLoadState("ok");
      } catch {
        if (!signal.aborted) setLoadState((prev) => (prev === "ok" ? prev : "error"));
      }
    },
    20_000,
    [reloadKey, pro]
  );

  usePolling(
    async (signal) => {
      try {
        const r = await fetch("/api/track-record", { cache: "no-store", signal });
        if (!r.ok) return;
        const d = await r.json();
        if (signal.aborted) return;
        setScores({
          v1: d.scoreboard?.groups?.pump_rate ?? null,
          v2: d.scoreboard?.groups?.pump_rate_v2 ?? null,
        });
      } catch { /* panel duel tetap memakai episode stats */ }
    },
    30_000,
    [reloadKey]
  );

  const ep = meta?.episodes;
  const duel = meta?.pumpRateDuel;

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-[#7DD7FC]/45 bg-[#0E110E] p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge className="bg-[#7DD7FC] text-[#070807] hover:bg-[#7DD7FC] font-bold text-[10px]">
            🧪 DUEL EKSPERIMEN
          </Badge>
          <span className="text-sm font-bold text-[#F2F5F2]">Pump Rate v2</span>
          <span className="rounded border border-[#96E75B]/40 bg-[#96E75B]/10 px-2 py-0.5 text-[10px] font-semibold text-[#96E75B]">
            v1 tetap berjalan, tidak diubah
          </span>
          <span className="ml-auto text-[10px] text-[#7E887E]">source rate2 · TF 15m · skor ≥{meta?.minScore ?? 55}</span>
        </div>

        <p className="mt-3 font-sans text-sm leading-relaxed text-[#C9CEC6]">
          v2 menguji urutan yang lebih lengkap: <b className="text-[#7DD7FC]">seller exhaustion → base senyap → ignition breakout</b>.
          Tujuannya bukan menggantikan v1 secara membabi buta, tetapi membiarkan keduanya bertanding memakai
          episode, struk, dan target +5%/24 jam yang sama. Skor 0–100 adalah <b>skor kualitas setup</b>,
          bukan probabilitas pump.
        </p>

        <details className="mt-3">
          <summary className="cursor-pointer text-xs font-semibold text-[#8A928A]">Lihat rumus v2 &amp; cara membaca tier</summary>
          <div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-4">
            {[
              ["1 · EXHAUSTION", "#7DD7FC", "MFI14 mencapai trough ≤32 dalam 6 candle, mulai pulih/masih oversold, dan harga berhenti membuat low baru yang dalam."],
              ["2 · BASE 45M", "#E7C75B", "Tiga candle senyap. Baseline volume hanya memakai 20 candle sebelum base, jadi candle bakar tidak mengotori pembandingnya sendiri."],
              ["3 · IGNITION", "#96E75B", "Close menembus high base dengan gerak ≥0.8× median true-range (min. +1.2%), volume ≥2.1× baseline, close kuat, dan taker-buy ≥52%."],
              ["4 · BISA DIEKSEKUSI?", "#F2A6C1", "Lag deteksi dan jarak harga live dari close bakar menurunkan skor/tier. Sinyal yang sudah lari >8% atau jatuh >4% sebelum terlihat tidak dilahirkan."],
            ].map(([title, color, body]) => (
              <div key={title} className="rounded-lg border border-[#1E231E] bg-[#0B0D0B] p-3">
                <div className="text-[10px] font-bold tracking-wider" style={{ color }}>{title}</div>
                <p className="mt-1 text-[11px] leading-relaxed text-[#C9CEC6]">{body}</p>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-[#7E887E]">
            Tier <b className="text-[#96E75B]">A+ ≥82</b>, <b className="text-[#7DD7FC]">A 68–81</b>, dan
            <b className="text-[#E7C75B]"> B 55–67</b>. Bobot awal: exhaustion 25, compression 20, ignition 35,
            konteks 10, actionability 10. Ini hipotesis yang sengaja ditulis terbuka untuk diuji live —
            bukan angka yang sudah terbukti. Seperti v1, sinyal fresh &lt;24 jam khusus Pro dan detailnya ditahan server untuk tamu.
          </p>
        </details>

        <div className="mt-2 text-[11px] text-[#7E887E]">
          Watchlist {meta?.watchlist ?? "…"} token · {meta ? `${meta.scanned}/${meta.watchlist} snapshot ≤60 mnt · scan terakhir ${meta.newestTs ? timeAgo(meta.newestTs) : "…"} · ` : ""}
          {ep ? `${ep.alive} episode v2 hidup · ${ep.survived} survived · ${ep.eliminated} eliminasi (48j) · ` : ""}auto-refresh 20 dtk
        </div>
      </div>

      <section className="rounded-lg border border-[#2A302A] bg-[#0E110E] p-4" aria-label="Perbandingan Pump Rate v1 dan v2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold tracking-[0.14em] text-[#F2F5F2]">DUEL V1 VS V2 — BUKTI, BUKAN KLAIM</span>
          <span className="text-[10px] text-[#7E887E]">scoreboard 7 hari · target sama +5% dari harga deteksi</span>
        </div>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <DuelCard
            title="PUMP RATE V1 ⚡"
            accent="#96E75B"
            episodes={duel?.v1}
            score={scores.v1}
            formula="MFI<30 tepat sebelum bakar → 2 candle senyap → +1.5% & volume ≥2× MA20."
          />
          <DuelCard
            title="PUMP RATE V2 🧪"
            accent="#7DD7FC"
            episodes={duel?.v2}
            score={scores.v2}
            formula="Trough/recovery → base prior-only → breakout ATR, kualitas candle, taker-buy, lag & skor."
          />
        </div>
        <p className="mt-2 text-[10px] leading-relaxed text-[#7E887E]">
          Belum ada pemenang sampai sampel resolved cukup. Nilai dari lebih dari sekadar win rate: puncak median,
          gerak lawan terburuk, target-dulu-atau-stop-dulu, dan hasil akhir 24 jam. Semua sinyal gagal tetap masuk Track Record.
        </p>
      </section>

      <div className="overflow-hidden rounded-lg border border-[#2A302A] bg-[#0E110E]">
        <div className="max-h-[620px] overflow-y-auto overflow-x-auto wg-scroll">
          <table className="w-full min-w-[1120px] text-sm">
            <thead className="sticky top-0 z-10 bg-[#0B0D0B]">
              <tr className="text-left text-[10px] tracking-[0.12em] text-[#8A928A]">
                <th className="px-3 py-2.5 font-medium">TOKEN</th>
                <th className="px-3 py-2.5 text-right font-medium text-[#7DD7FC]/90">SKOR / TIER</th>
                <th className="px-3 py-2.5 text-right font-medium text-[#96E75B]/80">BAKAR</th>
                <th className="px-3 py-2.5 text-right font-medium">MFI TROUGH</th>
                <th className="px-3 py-2.5 text-right font-medium">IGNITION</th>
                <th className="px-3 py-2.5 text-right font-medium text-[#E7C75B]/80">HARGA DETEKSI</th>
                <th className="px-3 py-2.5 text-right font-medium">SEJAK ALERT</th>
                <th className="hidden px-3 py-2.5 text-right font-medium md:table-cell">VOL 24J</th>
                <th className="px-3 py-2.5 text-right font-medium">LAG</th>
                <th className="px-3 py-2.5 text-right font-medium">BUKTI</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && loadState === "loading" && (
                <tr><td colSpan={10} className="py-10 text-center text-sm text-[#8A928A]">Memuat sinyal v2…</td></tr>
              )}
              {rows.length === 0 && loadState === "error" && (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-sm text-[#8A928A]">
                    Gagal memuat sinyal v2.{" "}
                    <button type="button" onClick={() => { setLoadState("loading"); setReloadKey((k) => k + 1); }} className="text-[#7DD7FC] underline underline-offset-4">Coba lagi</button>
                  </td>
                </tr>
              )}
              {rows.length === 0 && loadState === "ok" && (
                <tr>
                  <td colSpan={10} className="py-10 px-4 text-center text-sm text-[#8A928A]">
                    Belum ada sinyal v2 yang lolos. Lintasan ini baru mulai mengumpulkan bukti dan memang selektif;
                    Pump Rate v1 tetap berjalan di menu sebelahnya.
                  </td>
                </tr>
              )}
              {rows.map((r, i) => {
                const rowLocked = r.locked === true || (r.fresh && !pro);
                const key = rowLocked ? `locked:${r.ts}:${i}` : `${r.symbol}:${r.ts}:${r.id}`;
                const open = openKey === key && !rowLocked;
                const v2 = rowLocked ? null : r.rateV2;
                return (
                  <Fragment key={key}>
                    <tr
                      onClick={() => {
                        if (rowLocked) {
                          track("unlock_click", "rate2-row@pump-rate-v2");
                          onUnlockPro();
                        } else onOpen(r.symbol);
                      }}
                      className="cursor-pointer border-t border-[#1A1E1A] transition-colors hover:bg-[#141814]"
                    >
                      <td className="px-3 py-2.5 font-mono font-semibold text-[#F2F5F2]">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (rowLocked) {
                              track("unlock_click", "rate2-row@pump-rate-v2");
                              onUnlockPro();
                            } else onOpen(r.symbol);
                          }}
                          className="font-semibold text-[#F2F5F2] underline-offset-4 hover:text-[#7DD7FC] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#7DD7FC]"
                          aria-label={rowLocked ? "Sinyal v2 baru khusus Pro — buka penawaran Pro" : `Buka token ${r.symbol}`}
                        >
                          {rowLocked ? <span className="wg-fake" aria-hidden="true">{r.symbol}</span> : r.symbol}
                        </button>
                        {r.state === "survived" && (
                          <Badge className="ml-2 border border-[#E7C75B]/60 bg-transparent text-[10px] font-bold text-[#E7C75B] hover:bg-[#E7C75B]/10">🛡 SURVIVED</Badge>
                        )}
                        {r.fresh && (
                          <Badge className="ml-2 bg-[#7DD7FC] text-[10px] font-bold text-[#070807] hover:bg-[#7DD7FC]">{rowLocked ? "PRO · BARU" : "BARU"}</Badge>
                        )}
                        <div className="mt-0.5 text-[10px] font-normal text-[#7E887E]">{r.fresh ? timeAgo(r.ts).replace(" lalu", "") : timeAgo(r.ts)}</div>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {v2 ? (
                          <>
                            <div className="flex items-center justify-end gap-2">
                              <span className="text-lg font-bold tabular-nums text-[#F2F5F2]">{v2.score}</span>
                              <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${tierStyle(v2.tier)}`}>{v2.tier}</span>
                            </div>
                            <div className="text-[9px] tracking-wide text-[#7E887E]">SKOR KUALITAS</div>
                          </>
                        ) : <span className="wg-fake" aria-hidden="true">••</span>}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        <div className="font-semibold text-[#96E75B]">+{r.risePct.toFixed(2)}%</div>
                        <div className="text-[10px] text-[#7E887E]">{v2 ? `${v2.atrX.toFixed(1)}× ATR` : "15m"}</div>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {v2 ? (
                          <>
                            <div className="tabular-nums font-semibold text-[#F2F5F2]">{v2.mfiTrough.toFixed(0)} → {v2.mfiPrev.toFixed(0)}</div>
                            <div className="text-[10px] text-[#7E887E]">recovery +{v2.mfiRecovery.toFixed(0)} poin</div>
                          </>
                        ) : rowLocked ? <span className="wg-fake" aria-hidden="true">••</span> : <MfiCell mfi={r.mfi ?? null} born={r.mfiBorn ?? null} />}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {v2 ? (
                          <>
                            <div className="font-semibold text-[#F2F5F2]">{v2.burnVolX.toFixed(1)}× vol</div>
                            <div className="text-[10px] text-[#7E887E]">taker buy {v2.takerBuyPct.toFixed(0)}% · close {(v2.closeLocation * 100).toFixed(0)}%</div>
                          </>
                        ) : <span className="wg-fake" aria-hidden="true">•••</span>}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-[#E7C75B]" title="Harga pasar saat scanner mendeteksi sinyal; receipt diukur dari harga ini">
                        {rowLocked ? <span className="wg-fake" aria-hidden="true">•••</span> : fmtPrice(r.price ?? 0)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {rowLocked ? <span className="wg-fake" aria-hidden="true">•••</span> : r.sincePct == null ? "—" : (
                          <>
                            <div className={`text-[11px] font-semibold ${r.sincePct >= 0 ? "text-[#96E75B]" : "text-[#F2555A]"}`}>{pct(r.sincePct, 2)}</div>
                            <div className="text-[10px] text-[#7E887E]">→ {r.nowPrice != null ? fmtPrice(r.nowPrice) : "—"}</div>
                          </>
                        )}
                      </td>
                      <td className="hidden px-3 py-2.5 text-right tabular-nums text-[#C9CEC6] md:table-cell">
                        {rowLocked ? <span className="wg-fake" aria-hidden="true">•••</span> : r.vol24 != null ? fmtUsd(r.vol24) : "—"}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-[#C9CEC6]">
                        {v2 ? lagLabel(v2.lagSec) : <span className="wg-fake" aria-hidden="true">••</span>}
                        {v2?.chasePct != null && <div className="text-[10px] text-[#7E887E]">{pct(v2.chasePct)} dari close</div>}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (rowLocked) {
                              track("unlock_click", "rate2-struk@pump-rate-v2");
                              onUnlockPro();
                              return;
                            }
                            setOpenKey(open ? null : key);
                            if (!open) track("receipt_open", `rate2@${r.symbol}`);
                          }}
                          className={`rounded border px-2.5 py-1.5 text-[11px] transition-colors ${open ? "border-[#7DD7FC]/60 bg-[#7DD7FC]/10 text-[#7DD7FC]" : "border-[#2A302A] text-[#8A928A] hover:border-[#7DD7FC]/50 hover:text-[#7DD7FC]"}`}
                          title={rowLocked ? "Detail sinyal baru khusus Pro" : "Buka rincian skor dan struk"}
                        >
                          🧾
                        </button>
                      </td>
                    </tr>
                    {open && (
                      <tr className="border-t border-[#1A1E1A] bg-[#0B0D0B]">
                        <td colSpan={10} className="px-3 py-3">
                          {v2 ? (
                            <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
                              <div className="space-y-2">
                                <ScoreMeter label="Exhaustion" value={v2.components.exhaustion} max={25} color="#7DD7FC" />
                                <ScoreMeter label="Compression" value={v2.components.compression} max={20} color="#E7C75B" />
                                <ScoreMeter label="Ignition" value={v2.components.ignition} max={35} color="#96E75B" />
                                <ScoreMeter label="Konteks" value={v2.components.context} max={10} color="#F2A6C1" />
                                <ScoreMeter label="Actionability" value={v2.components.actionability} max={10} color="#C9CEC6" />
                              </div>
                              <div>
                                <div className="flex flex-wrap gap-1.5">
                                  {v2.reasons.map((reason) => (
                                    <span key={reason} className="rounded border border-[#2A302A] bg-[#0E110E] px-2 py-1 text-[10px] text-[#C9CEC6]">{reason}</span>
                                  ))}
                                </div>
                                <p className="mt-2 text-[10px] leading-relaxed text-[#7E887E]">
                                  Base {fmtPrice(v2.baseLow)}–{fmtPrice(v2.baseHigh)} · close bakar {fmtPrice(v2.burnClose)} · ATR baseline {v2.atrPct.toFixed(2)}% ·
                                  base volume {v2.quietVolX.toFixed(2)}× · ekstensi dari low lookback {pct(v2.extension24Pct)}.
                                  Skor ini tidak dikalibrasi sebagai probabilitas.
                                </p>
                                <div className="mt-2">
                                  <Receipt kind="pump" id={r.id} symbol={r.symbol} price={r.price ?? 0} ts={r.ts} side="long" heightPx={64} />
                                </div>
                              </div>
                            </div>
                          ) : (
                            <Receipt kind="pump" id={r.id} symbol={r.symbol} price={r.price ?? 0} ts={r.ts} side="long" heightPx={64} />
                          )}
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
