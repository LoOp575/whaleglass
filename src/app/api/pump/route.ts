import { NextResponse } from "next/server";
import { kickScanner } from "@/lib/market/scanner";
import { store, type PumpSig } from "@/lib/market/store";
import { getTickersBulk } from "@/lib/market/binance";
import { episodeStats } from "@/lib/market/episode";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

interface PumpRow extends PumpSig {
  fresh: boolean; // <24 jam = tier "PRO tease"
  ageMin: number;
  id: string; // PumpSignal.id (untuk struk)
  sincePct: number | null; // % harga live vs harga alert
  nowPrice: number | null; // harga live sekarang (bulk ticker) — pasangan "alert → sekarang"
  state: string; // alive | survived | eliminated (hidden) | "" pra-lifecycle
}

/**
 * Pump Catcher feed — DB-first (PumpSignal 48 jam) sehingga TAHAN COLD START
 * (dulu feed hilang tiap instance tidur dan isi balik lewat re-deteksi =
 * sumber duplikat). Episode lifecycle dipakai untuk:
 *   - hide baris mayat (episode eliminated — tetap hidup di Track Record)
 *   - badge SURVIVED utk episode yang lolos 4 jam
 *   - dedupe baris pra-lifecycle per simbol (transisi data lama)
 */
export async function GET() {
  kickScanner();
  const st = store();
  const cut = Math.floor(Date.now() / 1000);
  const since = cut - 48 * 3600;
  // harga live semua simbol (1 bulk request, cache ±20 dtk) — kolom "sejak alert"
  const bulk = await getTickersBulk();

  const decorate = (p: PumpSig, id: string, state: string): PumpRow => {
    const t = bulk.get(p.symbol);
    const sincePct =
      t && p.price > 0 ? Math.round(((t.price - p.price) / p.price) * 10000) / 100 : null;
    const nowPrice = t ? t.price : null;
    return {
      ...p,
      fresh: cut - p.ts < 24 * 3600,
      ageMin: Math.floor((cut - p.ts) / 60),
      id,
      sincePct,
      nowPrice,
      state,
    };
  };

  let rows: PumpRow[] = [];
  let dbOk = true;
  try {
    const [sigs, eps] = await Promise.all([
      db.pumpSignal.findMany({ where: { ts: { gte: since } }, orderBy: { ts: "desc" }, take: 300 }),
      db.pumpEpisode.findMany({ where: { bornTs: { gte: since } } }),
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
      .filter((p) => cut - p.ts < 48 * 3600)
      .map((p) => decorate(p, "", ""));
  }

  // mayat di-hide dari feed — struknya tetap tampil di Track Record
  const hidden = rows.filter((r) => r.state === "eliminated").length;
  rows = rows.filter((r) => r.state !== "eliminated");

  const stats = await episodeStats(48 * 3600);
  const scanned = st.snaps.size;
  return NextResponse.json({
    rows,
    meta: {
      threshold: 3,
      scanned,
      watchlist: st.symbols.length,
      updated: cut,
      episodes: stats, // { alive, eliminated, survived } dalam 48 jam
      hidden,
    },
  });
}
