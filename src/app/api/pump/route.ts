import { NextResponse } from "next/server";
import { kickScanner, gateWatch } from "@/lib/market/scanner";
import { store, type PumpSig } from "@/lib/market/store";
import { getTickersBulk, getExchangeMeta } from "@/lib/market/binance";
import { episodeStats, RULE_VERSION, RULES_V2_TS, EP_ELIM_FACTOR, EP_SURVIVE_SEC, EP_COOLDOWN_SEC } from "@/lib/market/episode";
import { GATE_MIN_VOL24_USD, GATE_MIN_AGE_DAYS, GATE_THRESHOLD_PCT } from "@/lib/market/constants";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

interface PumpRow extends PumpSig {
  fresh: boolean; // <24 jam = tier "PRO tease"
  ageMin: number;
  id: string; // PumpSignal.id (untuk struk)
  sincePct: number | null; // % harga live vs harga alert
  nowPrice: number | null; // harga live sekarang (bulk ticker) — pasangan "alert → sekarang"
  state: string; // alive | survived | eliminated (hidden) | "" pra-lifecycle
  vol24: number | null; // volume 24 jam live (USD quote) — bukti gate
  oiUsd: number | null; // open interest notional (USD) dari snapshot terakhir koin
  ageDays: number | null; // umur koin (hari sejak onboard) — bukti gate
}

/**
 * Pump feed (Pump Catcher & Pump Gate) — DB-first (48 jam) sehingga TAHAN
 * COLD START. `?source=gate` → feed lintasan gate (2% + gate kualitas);
 * default = catcher (3%, semua koin). Episode lifecycle dipakai untuk:
 *   - hide baris mayat (episode eliminated — tetap hidup di Track Record)
 *   - badge SURVIVED utk episode yang lolos 4 jam
 *   - dedupe baris pra-lifecycle per simbol (transisi data lama)
 * meta.duel = statistik episode kedua lintasan (48 jam) untuk blok duel UI.
 */
export async function GET(req: Request) {
  kickScanner();
  const url = new URL(req.url);
  const source = url.searchParams.get("source") === "gate" ? "gate" : "catcher";
  const st = store();
  const cut = Math.floor(Date.now() / 1000);
  const since = cut - 48 * 3600;
  // harga live semua simbol (1 bulk request, cache ±20 dtk) — kolom "sejak alert" + vol24
  const bulk = await getTickersBulk();
  // umur koin untuk bukti gate (cached 6h — murah)
  const onboard = await getExchangeMeta()
    .then((m) => m.onboard)
    .catch(() => new Map<string, number>());

  const decorate = (p: PumpSig, id: string, state: string): PumpRow => {
    const t = bulk.get(p.symbol);
    const sincePct =
      t && p.price > 0 ? Math.round(((t.price - p.price) / p.price) * 10000) / 100 : null;
    const nowPrice = t ? t.price : null;
    const od = onboard.get(p.symbol);
    const snap = st.snaps.get(p.symbol);
    return {
      ...p,
      fresh: cut - p.ts < 24 * 3600,
      ageMin: Math.floor((cut - p.ts) / 60),
      id,
      sincePct,
      nowPrice,
      state,
      vol24: t?.quoteVol ?? null,
      oiUsd: snap && t ? snap.oi * t.price : null,
      ageDays: od ? Math.floor((Date.now() - od) / 86_400_000) : null,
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
      }),
      db.pumpEpisode.findMany({ where: { bornTs: { gte: since }, source } }),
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

  const [stats, duelCatcher, duelGate, gate] = await Promise.all([
    episodeStats(48 * 3600, source),
    episodeStats(48 * 3600, "catcher"),
    episodeStats(48 * 3600, "gate"),
    source === "gate" ? gateWatch() : Promise.resolve(null),
  ]);
  const scanned = st.snaps.size;
  return NextResponse.json({
    rows,
    meta: {
      source,
      threshold: source === "gate" ? GATE_THRESHOLD_PCT : 3,
      gate: { minVolUsd: GATE_MIN_VOL24_USD, minAgeDays: GATE_MIN_AGE_DAYS },
      scanned,
      watchlist: st.symbols.length,
      gateWatch: gate ?? undefined, // { passed, total } — koin lolos pintu saat ini
      updated: cut,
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
    },
  });
}
