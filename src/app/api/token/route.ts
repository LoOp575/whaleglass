import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  getCrowdRatioHist,
  getKlines,
  getOiHistLong,
  getTicker,
  getWhaleRatioHist,
} from "@/lib/market/binance";
import { ensureScanner } from "@/lib/market/scanner";
import { store } from "@/lib/market/store";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export interface Entry {
  t: number;
  side: "long" | "short";
  usd: number;
}

/**
 * Simulated whale entries (Pro data): candles whose taker delta (both in
 * dominance and absolute USD) stands out vs the median are treated as
 * "whale entries". Transparent PoC stand-in for PumpGlass's proprietary
 * classification.
 */
function deriveEntries(
  klines: Awaited<ReturnType<typeof getKlines>>
): Entry[] {
  if (!klines.length) return [];
  const usds = klines
    .map((k) => Math.abs(2 * k.takerBuyBase - k.volume) * k.close)
    .sort((a, b) => a - b);
  const med = usds[Math.floor(usds.length / 2)] || 1;
  const out: Entry[] = [];
  for (const k of klines) {
    const delta = 2 * k.takerBuyBase - k.volume;
    const dominance = Math.abs(delta) / Math.max(k.volume, 1e-9);
    const usd = Math.abs(delta) * k.close;
    if (dominance >= 0.25 && usd >= med * 2.5) {
      out.push({
        t: k.time,
        side: delta > 0 ? "long" : "short",
        usd: Math.round(usd),
      });
    }
  }
  return out.sort((a, b) => b.usd - a.usd).slice(0, 24).sort((a, b) => a.t - b.t);
}

/** Timeline events like "Crowd turned long" from ratio-history crossings. */
function buildTimeline(
  whale: { ts: number; longPct: number }[],
  crowd: { ts: number; longPct: number }[]
): { t: number; text: string }[] {
  const evts: { t: number; text: string }[] = [];
  const scan = (rows: typeof whale, who: string) => {
    for (let i = 1; i < rows.length; i++) {
      const prev = rows[i - 1].longPct;
      const cur = rows[i].longPct;
      if (prev < 50 && cur >= 50) evts.push({ t: rows[i].ts, text: `${who} turned long.` });
      else if (prev >= 50 && cur < 50) evts.push({ t: rows[i].ts, text: `${who} turned short.` });
      else if (prev < cur - 12) evts.push({ t: rows[i].ts, text: `${who} added longs sharply.` });
      else if (prev > cur + 12) evts.push({ t: rows[i].ts, text: `${who} cut longs sharply.` });
    }
  };
  scan(whale, "Whales");
  scan(crowd, "Crowd");
  return evts.sort((a, b) => b.t - a.t).slice(0, 12);
}

/**
 * Fallback history from persisted scanner snapshots (survives restarts and
 * fills in while live ratio endpoints are rate-limited). Downsampled to ≤400
 * points over the last 48h so chart payloads stay small.
 */
async function dbHistories(sym: string) {
  const cut = Math.floor(Date.now() / 1000) - 48 * 3600;
  try {
    const rows = await db.snapshot.findMany({
      where: { symbol: sym, ts: { gte: cut } },
      orderBy: { ts: "asc" },
    });
    if (!rows.length) return { whale: [], crowd: [], oi: [] };
    const step = Math.max(1, Math.ceil(rows.length / 400));
    const picked = rows.filter((_, i) => i % step === 0 || i === rows.length - 1);
    const ratio = (pct: number) => (pct > 0 && pct < 100 ? pct / (100 - pct) : 1);
    return {
      whale: picked.map((r) => ({
        ts: r.ts,
        longPct: r.wl,
        shortPct: 100 - r.wl,
        longShortRatio: ratio(r.wl),
      })),
      crowd: picked.map((r) => ({
        ts: r.ts,
        longPct: r.cr,
        shortPct: 100 - r.cr,
        longShortRatio: ratio(r.cr),
      })),
      oi: picked.map((r) => ({ ts: r.ts, oi: r.oi, notional: 0 })),
    };
  } catch {
    return { whale: [], crowd: [], oi: [] };
  }
}

export async function GET(req: NextRequest) {
  ensureScanner();
  const sym = (req.nextUrl.searchParams.get("symbol") || "BTCUSDT").toUpperCase();
  const jar = await cookies();
  const raw = jar.get("wg_pro")?.value;
  const until = raw ? parseInt(raw, 10) : 0;
  const isPro = until > Math.floor(Date.now() / 1000);

  const [tk, wrH0, crH0, oiH0, klRes] = await Promise.all([
    getTicker(sym).catch(() => null),
    getWhaleRatioHist(sym, "1h", 48).catch(() => []),
    getCrowdRatioHist(sym, "1h", 48).catch(() => []),
    getOiHistLong(sym, "1h", 48).catch(() => []),
    getKlines(sym, "15m", 96).catch(() => null),
  ]);
  // live ratio endpoints rate-limited? fall back to persisted snapshots
  let wrH = wrH0;
  let crH = crH0;
  let oiH = oiH0;
  if (!wrH.length || !crH.length || !oiH.length) {
    const dbh = await dbHistories(sym);
    if (!wrH.length) wrH = dbh.whale;
    if (!crH.length) crH = dbh.crowd;
    if (!oiH.length) oiH = dbh.oi;
  }
  const klines = klRes?.klines ?? [];
  const klinesStale = klRes?.stale ?? true;

  const st = store();
  const snap = st.snaps.get(sym);
  const wlNow = wrH.length ? wrH[wrH.length - 1].longPct : snap?.wl ?? null;
  const crNow = crH.length ? crH[crH.length - 1].longPct : snap?.cr ?? null;

  // Server-side paywall: whale entries are withheld from guests (locked).
  const entries = isPro && klines.length ? deriveEntries(klines) : [];
  const locked = !isPro;

  return NextResponse.json({
    symbol: sym,
    price: tk?.price ?? snap?.price ?? 0,
    ch24: tk?.ch24 ?? snap?.ch24 ?? 0,
    high24: tk?.high24 ?? 0,
    low24: tk?.low24 ?? 0,
    quoteVol: tk?.quoteVol ?? 0,
    degraded: !tk,
    klinesStale,
    wl: wlNow == null ? null : Math.round(wlNow * 10) / 10,
    cr: crNow == null ? null : Math.round(crNow * 10) / 10,
    gap: wlNow != null && crNow != null ? Math.round(Math.abs(wlNow - crNow) * 10) / 10 : null,
    rise24:
      tk && tk.low24 > 0 ? Math.round(((tk.price - tk.low24) / tk.low24) * 10000) / 100 : null,
    whaleHist: wrH,
    crowdHist: crH,
    oiHist: oiH,
    klines,
    timeline: buildTimeline(wrH, crH),
    pro: isPro,
    locked,
    entries,
  });
}
