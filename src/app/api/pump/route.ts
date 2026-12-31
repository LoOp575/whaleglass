import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  kickScanner,
  gateWatch,
  latestScanTs,
  countScannedSince,
  scannerWatchlistSize,
} from "@/lib/market/scanner";
import { store, type PumpSig } from "@/lib/market/store";
import { getTickersBulk, getExchangeMeta } from "@/lib/market/binance";
import { episodeStats, RULE_VERSION, RULES_V2_TS, EP_ELIM_FACTOR, EP_SURVIVE_SEC, EP_COOLDOWN_SEC } from "@/lib/market/episode";
import { mfiNeedsRefresh, mfiLive, mfiDisplay } from "@/lib/market/mfi";
import { GATE_MIN_VOL24_USD, GATE_MIN_AGE_DAYS, GATE_THRESHOLD_PCT } from "@/lib/market/constants";
import { PR_MAX_LATE_SEC } from "@/lib/market/pumprate";
import { PR2_MAX_LATE_SEC, PR2_MIN_SCORE } from "@/lib/market/pumprate-v2";
import {
  GF_COOLDOWN_SEC,
  GF_MIN_AGE_DAYS,
  GF_MIN_BUY_SHARE_7D,
  GF_MIN_REL_VOLUME_1H,
  GF_MIN_OI_POINTS,
  GF_MIN_SCORE,
  GF_MIN_VOL24_USD,
  GF_HISTORY_CANDLES,
} from "@/lib/market/gateflow";
import { db } from "@/lib/db";
import { PRO_COOKIE, verifyProCookie } from "@/lib/market/pro";

export const dynamic = "force-dynamic";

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

/** Rincian setup Pump Gate flow (source gate2) dari TrackEvent "gateflow". */
interface GateFlowMeta {
  source: "catcher" | "gate";
  score: number;
  buyShare7d: number;
  buyShare1h: number;
  cvd1hUsd: number;
  relVol1h: number;
  oiChange1hPct: number;
  priceStructure: boolean;
  volumePass: boolean;
  organicPass: boolean;
  cvdPass: boolean;
  oiPass: boolean;
  structurePass: boolean;
}

interface PumpRow extends Omit<PumpSig, "price" | "low24" | "high24"> {
  price: number | null; // null = ditahan server untuk tamu (baris fresh terkunci)
  low24: number | null;
  high24: number | null;
  fresh: boolean; // <24 jam = tier "PRO tease"
  locked: boolean; // fresh + bukan Pro → simbol/harga disamarkan di server
  ageMin: number;
  id: string; // PumpSignal.id (untuk struk)
  sincePct: number | null; // % harga live vs harga alert
  nowPrice: number | null; // harga live sekarang (bulk ticker) — pasangan "alert → sekarang"
  state: string; // alive | survived | eliminated (hidden) | "" pra-lifecycle
  vol24: number | null; // volume 24 jam live (USD quote) — bukti gate
  oiUsd: number | null; // open interest notional (USD) dari snapshot terakhir koin
  ageDays: number | null; // umur koin (hari sejak onboard) — bukti gate
  mfi: number | null; // MFI 15m LIVE (cache 10 mnt) — pengamat, bukan hakim
  mfiBorn: number | null; // MFI 15m saat episode lahir (TrackEvent mfi_shadow)
  rateV2: RateV2Meta | null; // fitur/skor lahir khusus source=rate2
  gateFlow: GateFlowMeta | null; // rincian setup khusus source=gate2
}

// Feed ini tidak memakai outcome. Select eksplisit mencegah JSON outcome
// yang besar ikut terbawa hanya karena objek DB disebar ke respons.
type PumpFeedSignal = Pick<
  PumpSig,
  "symbol" | "source" | "ts" | "price" | "low24" | "high24" | "risePct"
>;

/**
 * Pump feed (Pump Catcher & Pump Gate) — DB-first (48 jam) sehingga TAHAN
 * COLD START. `?source=gate` → feed lintasan gate (2% + gate kualitas);
 * default = catcher (3%, semua koin). Episode lifecycle dipakai untuk:
 *   - hide baris mayat (episode eliminated — tetap hidup di Track Record)
 *   - badge SURVIVED utk episode yang lolos 24 jam
 *   - dedupe baris pra-lifecycle per simbol (transisi data lama)
 * meta.duel = statistik episode kedua lintasan (48 jam) untuk blok duel UI.
 * Kolom MFI: live = cache TTL (maks 3 hitung baru per request — anti
 * rate-limit); born = TrackEvent mfi_shadow fase "born" terdekat dgn ts sinyal.
 */
export async function GET(req: Request) {
  kickScanner();
  const url = new URL(req.url);
  const src = url.searchParams.get("source");
  const source =
    src === "gate" || src === "gate2" || src === "rate" || src === "rate2" ? src : "catcher";
  const st = store();
  const cut = Math.floor(Date.now() / 1000);
  const since = cut - 48 * 3600;
  // harga live semua simbol (1 bulk request, cache ±20 dtk) — kolom "sejak alert" + vol24
  const bulk = await getTickersBulk();
  // umur koin untuk bukti gate (cached 6h — murah)
  const onboard = await getExchangeMeta()
    .then((m) => m.onboard)
    .catch(() => new Map<string, number>());

  const decorate = (p: PumpFeedSignal, id: string, state: string): PumpRow => {
    const t = bulk.get(p.symbol);
    const sincePct =
      t && p.price > 0 ? Math.round(((t.price - p.price) / p.price) * 10000) / 100 : null;
    const nowPrice = t ? t.price : null;
    const od = onboard.get(p.symbol);
    const snap = st.snaps.get(p.symbol);
    return {
      symbol: p.symbol,
      source: p.source,
      ts: p.ts,
      price: p.price,
      low24: p.low24,
      high24: p.high24,
      risePct: p.risePct,
      fresh: cut - p.ts < 24 * 3600,
      locked: false, // diisi blok paywall sebelum respons (khusus tamu)
      ageMin: Math.floor((cut - p.ts) / 60),
      id,
      sincePct,
      nowPrice,
      state,
      vol24: t?.quoteVol ?? null,
      oiUsd: snap && t ? snap.oi * t.price : null,
      ageDays: od ? Math.floor((Date.now() - od) / 86_400_000) : null,
      mfi: null, // diisi blok MFI di bawah (live cache)
      mfiBorn: null, // diisi blok MFI di bawah (TrackEvent born)
      rateV2: null, // diisi TrackEvent pumprate_v2 untuk source=rate2
      gateFlow: null, // diisi TrackEvent gateflow untuk source=gate2
    };
  };

  let rows: PumpRow[] = [];
  let dbOk = true;
  try {
    const [sigs, eps] = await Promise.all([
      db.pumpSignal.findMany({
        where: { ts: { gte: since }, source },
        orderBy: { ts: "desc" },
        take: 300,
        select: {
          id: true,
          symbol: true,
          source: true,
          ts: true,
          price: true,
          low24: true,
          high24: true,
          risePct: true,
        },
      }),
      db.pumpEpisode.findMany({
        where: { bornTs: { gte: since }, source },
        select: { signalId: true, state: true },
      }),
    ]);
    const stateBySignal = new Map(eps.map((e) => [e.signalId, e.state]));
    rows = sigs.map((s) => decorate(s, s.id, stateBySignal.get(s.id) ?? ""));
    // transisi data pra-lifecycle: maks 1 baris (terbaru) per simbol utk
    // sinyal tanpa episode; baris ber-episode lewat apa adanya (1/episode).
    const seen = new Set<string>();
    rows = rows.filter((r) => {
      if (r.state) return true;
      if (seen.has(r.symbol)) return false;
      seen.add(r.symbol);
      return true;
    });
  } catch {
    dbOk = false; // DB down — fallback memory (perilaku lama)
  }
  if (!dbOk) {
    rows = st.pump
      .filter((p) => cut - p.ts < 48 * 3600 && p.source === source)
      .map((p) => decorate(p, "", ""));
  }

  // mayat di-hide dari feed — struknya tetap tampil di Track Record
  const hidden = rows.filter((r) => r.state === "eliminated").length;
  rows = rows.filter((r) => r.state !== "eliminated");

  // ---- MFI (pengamat, v2) ----------------------------------------------
  // 1) LIVE: refresh maks 6 simbol paling basi per request (pacing), sisanya
  //    dari cache. Gagal hitung → null → UI n/a. NOL dampak ke mesin.
  const uniq = [...new Set(rows.map((r) => r.symbol))];
  const due = uniq.filter(mfiNeedsRefresh).slice(0, 6);
  await Promise.all(due.map((s) => mfiLive(s).catch(() => null)));
  // 2) SAAT LAHIR: satu query mfi_shadow fase "born" dlm window 48j → dipetakan
  //    per simbol|lintasan, dipilih event dgn ts terdekat ke ts sinyal (±30 mnt).
  const bornMfi = new Map<string, { ts: number; v: number | null }[]>();
  const bornBySignal = new Map<string, number | null>();
  try {
    const evs = await db.trackEvent.findMany({
      where: {
        name: "mfi_shadow",
        ts: { gte: since - 600 },
        meta: { contains: '"p":"born"' },
      },
      orderBy: { ts: "desc" },
      select: { meta: true, ts: true },
      take: 2000,
    });
    for (const e of evs) {
      try {
        const m = JSON.parse(e.meta) as {
          p?: string;
          symbol?: string;
          source?: string;
          mfi?: number | null;
          signalId?: string;
        };
        if (m.p !== "born" || !m.symbol) continue;
        if (m.signalId && !bornBySignal.has(m.signalId)) {
          bornBySignal.set(m.signalId, m.mfi ?? null);
        }
        const k = `${m.symbol}|${m.source ?? "catcher"}`;
        (bornMfi.get(k) ?? bornMfi.set(k, []).get(k)!).push({ ts: e.ts, v: m.mfi ?? null });
      } catch { /* meta rusak — lewati */ }
    }
  } catch { /* DB isap — born n/a semua, feed tetap hidup */ }
  for (const r of rows) {
    r.mfi = mfiDisplay(r.symbol);
    if (r.id && bornBySignal.has(r.id)) {
      r.mfiBorn = bornBySignal.get(r.id) ?? null;
      continue;
    }
    const arr = bornMfi.get(`${r.symbol}|${source}`);
    if (!arr || arr.length === 0) { r.mfiBorn = null; continue; }
    // event born terdekat ke ts sinyal (toleransi ±30 mnt — born terlog sesaat
    // setelah sinyal masuk episode)
    let best: { ts: number; v: number | null } | null = null;
    let bestD = Infinity;
    for (const x of arr) {
      const d = Math.abs(x.ts - r.ts);
      if (d < bestD) { best = x; bestD = d; }
    }
    r.mfiBorn = best && bestD <= 1800 ? best.v : null;
  }

  // Fitur lahir Pump Rate v2. TrackEvent dipakai agar tidak perlu migrasi
  // skema; field dibatasi eksplisit sebelum masuk respons publik.
  if (source === "rate2") {
    try {
      const evs = await db.trackEvent.findMany({
        where: {
          name: "pumprate_v2",
          ts: { gte: since - 600 },
        },
        orderBy: { ts: "desc" },
        select: { meta: true },
        take: 2000,
      });
      const bySignal = new Map<string, RateV2Meta>();
      for (const e of evs) {
        try {
          const m = JSON.parse(e.meta) as Partial<RateV2Meta> & {
            p?: string;
            signalId?: string;
          };
          if (m.p !== "born" || !m.signalId || bySignal.has(m.signalId)) continue;
          if (typeof m.score !== "number" || typeof m.tier !== "string") continue;
          bySignal.set(m.signalId, {
            score: m.score,
            tier: m.tier === "A+" || m.tier === "A" ? m.tier : "B",
            components: {
              exhaustion: Number(m.components?.exhaustion ?? 0),
              compression: Number(m.components?.compression ?? 0),
              ignition: Number(m.components?.ignition ?? 0),
              context: Number(m.components?.context ?? 0),
              actionability: Number(m.components?.actionability ?? 0),
            },
            lagSec: Number(m.lagSec ?? 0),
            chasePct: typeof m.chasePct === "number" ? m.chasePct : null,
            burnCloseTs: Number(m.burnCloseTs ?? 0),
            burnClose: Number(m.burnClose ?? 0),
            baseLow: Number(m.baseLow ?? 0),
            baseHigh: Number(m.baseHigh ?? 0),
            atrPct: Number(m.atrPct ?? 0),
            atrX: Number(m.atrX ?? 0),
            mfiTrough: Number(m.mfiTrough ?? 0),
            mfiPrev: Number(m.mfiPrev ?? 0),
            mfiRecovery: Number(m.mfiRecovery ?? 0),
            quietVolX: Number(m.quietVolX ?? 0),
            burnVolX: Number(m.burnVolX ?? 0),
            takerBuyPct: Number(m.takerBuyPct ?? 0),
            closeLocation: Number(m.closeLocation ?? 0),
            bodyShare: Number(m.bodyShare ?? 0),
            extension24Pct: Number(m.extension24Pct ?? 0),
            reasons: Array.isArray(m.reasons) ? m.reasons.filter((x): x is string => typeof x === "string") : [],
          });
        } catch { /* meta rusak — lewati */ }
      }
      for (const r of rows) r.rateV2 = r.id ? bySignal.get(r.id) ?? null : null;
    } catch { /* skor n/a — feed tetap hidup */ }
  }

  // Rincian setup Pump Gate flow — pola sama dengan rate2: TrackEvent, nol migrasi.
  if (source === "gate2") {
    try {
      const evs = await db.trackEvent.findMany({
        where: { name: "gateflow", ts: { gte: since - 600 } },
        orderBy: { ts: "desc" },
        select: { meta: true },
        take: 2000,
      });
      const bySignal = new Map<string, GateFlowMeta>();
      for (const e of evs) {
        try {
          const m = JSON.parse(e.meta) as Partial<GateFlowMeta> & {
            p?: string;
            signalId?: string;
          };
          if (m.p !== "born" || !m.signalId || bySignal.has(m.signalId)) continue;
          if (typeof m.score !== "number" || typeof m.buyShare7d !== "number") continue;
          if (m.source !== "catcher" && m.source !== "gate") continue;
          bySignal.set(m.signalId, {
            source: m.source,
            score: Number(m.score),
            buyShare7d: Number(m.buyShare7d),
            buyShare1h: Number(m.buyShare1h ?? 0),
            cvd1hUsd: Number(m.cvd1hUsd ?? 0),
            relVol1h: Number(m.relVol1h ?? 0),
            oiChange1hPct: Number(m.oiChange1hPct ?? 0),
            priceStructure: m.priceStructure === true,
            volumePass: m.volumePass === true,
            organicPass: m.organicPass === true,
            cvdPass: m.cvdPass === true,
            oiPass: m.oiPass === true,
            structurePass: m.structurePass === true,
          });
        } catch { /* meta rusak — lewati */ }
      }
      for (const r of rows) r.gateFlow = r.id ? bySignal.get(r.id) ?? null : null;
      // Gate Flow lama memakai rumus kandidat mandiri. Sembunyikan record
      // legacy yang tidak memiliki bukti kelolosan dari reversal scanner baru.
      rows = rows.filter((r) => !!r.gateFlow);
    } catch { /* tanpa metadata terverifikasi, jangan tampilkan alert Gate Flow */ rows = []; }
  }

  // ---- Paywall server-side (tier "PRO tease") ---------------------------
  // Sinyal fresh (<24 jam) adalah produk berbayar: untuk tamu, simbol +
  // harga + id struk DITAHAN DI SERVER — bukan sekadar diblur di browser
  // (konsisten dengan entries /api/token & nominal /api/alerts). Yang
  // tetap tampil sebagai tease: risePct, umur sinyal, dan status episode.
  let isPro = false;
  try {
    const jar = await cookies();
    isPro = !!verifyProCookie(jar.get(PRO_COOKIE)?.value);
  } catch {
    isPro = false;
  }
  if (!isPro) {
    rows = rows.map((r) =>
      r.fresh
        ? {
            ...r,
            locked: true,
            id: "",
            symbol: "••••••",
            price: null,
            low24: null,
            high24: null,
            sincePct: null,
            nowPrice: null,
            vol24: null,
            oiUsd: null,
            ageDays: null,
            mfi: null,
            mfiBorn: null,
            rateV2: null,
            gateFlow: null,
          }
        : r
    );
  }

  const [stats, duelCatcher, duelGate, duelGate2, duelRate, gate] = await Promise.all([
    episodeStats(48 * 3600, source),
    episodeStats(48 * 3600, "catcher"),
    episodeStats(48 * 3600, "gate"),
    // Pembanding khusus menu gate2: gate klasik vs flow, 48 jam.
    source === "gate2" ? episodeStats(48 * 3600, "gate") : Promise.resolve(null),
    // Panel duel hanya dipakai halaman v2; jangan bebani feed lain.
    source === "rate2" ? episodeStats(48 * 3600, "rate") : Promise.resolve(null),
    source === "gate" || source === "gate2" ? gateWatch() : Promise.resolve(null),
  ]);
  const [dbNewestTs, dbScanned60m, watchlist] = await Promise.all([
    latestScanTs().catch(() => 0),
    countScannedSince(cut - 3600).catch(() => 0),
    scannerWatchlistSize().catch(() => st.symbols.length),
  ]);
  const memoryNewestTs = [...st.snaps.values()].reduce(
    (max, snap) => Math.max(max, snap.ts),
    0
  );
  const newestTs = Math.max(dbNewestTs, memoryNewestTs) || null;
  const scanned = Math.max(st.snaps.size, dbScanned60m);
  return NextResponse.json({
    rows,
    meta: {
      source,
      threshold:
        source === "gate"
          ? GATE_THRESHOLD_PCT
          : source === "gate2"
            ? 0
            : source === "rate"
            ? 1.5
            : source === "rate2"
              ? PR2_MIN_SCORE
              : 3,
      // window tangkap candle bakar (menit) — v1 dan v2 sama-sama 90 menit
      windowMin:
        source === "rate"
          ? PR_MAX_LATE_SEC / 60
          : source === "rate2"
            ? PR2_MAX_LATE_SEC / 60
            : undefined,
      minScore: source === "rate2" ? PR2_MIN_SCORE : undefined,
      // Konfigurasi lintasan gate2 — ditampilkan di UI supaya user tahu apa
      // yang sedang diuji, bukan angka yang disembunyikan di kode.
      gateFlow:
        source === "gate2"
          ? {
              historyCandles: GF_HISTORY_CANDLES,
              minOiPoints: GF_MIN_OI_POINTS,
              minBuyShare7dPct: Math.round(GF_MIN_BUY_SHARE_7D * 1000) / 10,
              minRelativeVolume1h: GF_MIN_REL_VOLUME_1H,
              minScore: GF_MIN_SCORE,
              cooldownMin: GF_COOLDOWN_SEC / 60,
              minVolUsd: GF_MIN_VOL24_USD,
              minAgeDays: GF_MIN_AGE_DAYS,
            }
          : undefined,
      gate: { minVolUsd: GATE_MIN_VOL24_USD, minAgeDays: GATE_MIN_AGE_DAYS },
      scanned,
      scannedWindowSec: 3600,
      watchlist: Math.max(watchlist, scanned),
      gateWatch: gate ?? undefined, // { passed, total } — koin lolos pintu saat ini
      updated: newestTs,
      newestTs,
      // Mesin Alert v2 — versi aturan dicantumkan supaya perbandingan Track
      // Record sebelum/sesudah batas ini jujur (perubahan aturan ≠ perubahan
      // kemampuan prediksi). Episode lahir ≥ sinceTs = aturan v2.
      rules: {
        version: RULE_VERSION,
        sinceTs: RULES_V2_TS,
        elimPct: Math.round((1 - EP_ELIM_FACTOR) * 10000) / 100, // 5 (close 1m)
        surviveHours: EP_SURVIVE_SEC / 3600, // 24
        cooldownMin: EP_COOLDOWN_SEC / 60, // 60
      },
      episodes: stats, // { alive, eliminated, survived } dalam 48 jam (lintasan ini)
      hidden,
      duel: { catcher: duelCatcher, gate: duelGate }, // statistik kedua lintasan
      duelGate2:
        source === "gate2" && duelGate2 ? { classic: duelGate2, flow: stats } : undefined,
      pumpRateDuel: duelRate ? { v1: duelRate, v2: stats } : undefined, // head-to-head 48 jam
    },
  });
}
