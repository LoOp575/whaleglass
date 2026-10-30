import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  getCrowdRatioHist,
  getKlines,
  getOiHistLong,
  getTicker,
  getWhaleRatioHist,
  type Kline,
} from "@/lib/market/binance";
import { kickScanner } from "@/lib/market/scanner";
import { analyzeTakerFlow } from "@/lib/market/flow";
import { PRO_COOKIE, verifyProCookie } from "@/lib/market/pro";
import { store } from "@/lib/market/store";
import { db } from "@/lib/db";
import { normalizeBinanceSymbol } from "@/lib/market/symbol";

export const dynamic = "force-dynamic";

export interface Entry {
  t: number;
  side: "long" | "short";
  usd: number;
}

/**
 * Net taker-flow outliers (Pro data): closed candles whose taker delta is
 * large versus the median of PRIOR closed candles. This measures aggregate
 * aggressive buy/sell pressure; it does not identify an individual whale or
 * whether flow opened/closed a futures position.
 */
function deriveEntries(klines: Kline[]): Entry[] {
  const now = Math.floor(Date.now() / 1000);
  const closed = [...klines]
    .filter((k) => k.time + 900 <= now)
    .sort((a, b) => a.time - b.time);
  const out: Entry[] = [];

  for (let i = 20; i < closed.length; i++) {
    const k = closed[i];
    const flow = analyzeTakerFlow(k, closed.slice(Math.max(0, i - 96), i));
    if (flow.isOutlier) {
      out.push({
        t: k.time + 900, // tersedia hanya setelah candle tutup
        side: flow.side,
        usd: Math.round(flow.usd),
      });
    }
  }
  return out.sort((a, b) => b.usd - a.usd).slice(0, 24).sort((a, b) => a.t - b.t);
}

function dedupeByTs<T extends { ts: number }>(rows: T[]): T[] {
  const byTs = new Map<number, T>();
  for (const row of rows) {
    if (Number.isFinite(row.ts) && row.ts > 0) byTs.set(row.ts, row);
  }
  return [...byTs.values()].sort((a, b) => a.ts - b.ts);
}

function latestTs(rows: { ts: number }[]): number | null {
  return rows.length ? rows[rows.length - 1].ts : null;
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
      if (prev < 50 && cur >= 50) evts.push({ t: rows[i].ts, text: `${who} berbalik long.` });
      else if (prev >= 50 && cur < 50) evts.push({ t: rows[i].ts, text: `${who} berbalik short.` });
      else if (prev < cur - 12) evts.push({ t: rows[i].ts, text: `${who} menambah long tajam.` });
      else if (prev > cur + 12) evts.push({ t: rows[i].ts, text: `${who} memangkas long tajam.` });
    }
  };
  scan(whale, "Whale");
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
    const rawRows = await db.snapshot.findMany({
      where: { symbol: sym, ts: { gte: cut } },
      orderBy: { ts: "asc" },
      select: { ts: true, wl: true, cr: true, oi: true, price: true },
    });
    // Snapshot lama dapat berisi timestamp sama dari instance berbeda.
    // Baris terakhir untuk timestamp itu menang sebelum downsample.
    const rows = dedupeByTs(rawRows);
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
      // Snapshot menyimpan OI dalam satuan base + harga saat itu — notional
      // USD direkonstruksi dari keduanya (sebelumnya 0 → chart datar).
      oi: picked.map((r) => ({ ts: r.ts, oi: r.oi, notional: r.oi * r.price })),
    };
  } catch {
    return { whale: [], crowd: [], oi: [] };
  }
}

export async function GET(req: NextRequest) {
  kickScanner();
  const sym = normalizeBinanceSymbol(req.nextUrl.searchParams.get("symbol"), "BTCUSDT") ?? "BTCUSDT";
  const jar = await cookies();
  const isPro = !!verifyProCookie(jar.get(PRO_COOKIE)?.value);

  const [tk, wrH0, crH0, oiH0, klRes] = await Promise.all([
    getTicker(sym).catch(() => null),
    getWhaleRatioHist(sym, "1h", 48).catch(() => []),
    getCrowdRatioHist(sym, "1h", 48).catch(() => []),
    getOiHistLong(sym, "1h", 48).catch(() => []),
    getKlines(sym, "15m", 96).catch(() => null),
  ]);
  // live ratio endpoints rate-limited? fall back to persisted snapshots
  let wrH = dedupeByTs(wrH0);
  let crH = dedupeByTs(crH0);
  let oiH = dedupeByTs(oiH0);
  const histSource = {
    whale: wrH.length ? "binance" : "none",
    crowd: crH.length ? "binance" : "none",
    oi: oiH.length ? "binance" : "none",
  } as const;
  let whaleSource: string = histSource.whale;
  let crowdSource: string = histSource.crowd;
  let oiSource: string = histSource.oi;
  if (!wrH.length || !crH.length || !oiH.length) {
    const dbh = await dbHistories(sym);
    if (!wrH.length && dbh.whale.length) {
      wrH = dedupeByTs(dbh.whale);
      whaleSource = "scanner-db";
    }
    if (!crH.length && dbh.crowd.length) {
      crH = dedupeByTs(dbh.crowd);
      crowdSource = "scanner-db";
    }
    if (!oiH.length && dbh.oi.length) {
      oiH = dedupeByTs(dbh.oi);
      oiSource = "scanner-db";
    }
  }
  const klinesByTime = new Map<number, Kline>();
  for (const k of klRes?.klines ?? []) klinesByTime.set(k.time, k);
  const klines = [...klinesByTime.values()].sort((a, b) => a.time - b.time);
  const klinesStale = klRes?.stale ?? true;
  const now = Math.floor(Date.now() / 1000);
  const histLatestTs = {
    whale: latestTs(wrH),
    crowd: latestTs(crH),
    oi: latestTs(oiH),
  };
  const histStale = {
    whale: histLatestTs.whale == null || now - histLatestTs.whale > 2 * 3600,
    crowd: histLatestTs.crowd == null || now - histLatestTs.crowd > 2 * 3600,
    oi: histLatestTs.oi == null || now - histLatestTs.oi > 2 * 3600,
  };

  const st = store();
  const snap = st.snaps.get(sym);
  const wlNow = wrH.length ? wrH[wrH.length - 1].longPct : snap?.wl ?? null;
  const crNow = crH.length ? crH[crH.length - 1].longPct : snap?.cr ?? null;

  // Server-side paywall: whale entries are withheld from guests (locked).
  const entries = isPro && !klinesStale && klines.length ? deriveEntries(klines) : [];
  const locked = !isPro;
  // Bahan baku net taker flow (takerBuyBase) tidak dikirim ke tamu —
  // tanpa itu entries terkunci tidak bisa direkonstruksi dari payload ini.
  const outKlines = isPro ? klines : klines.map((k) => ({ ...k, takerBuyBase: 0 }));

  return NextResponse.json({
    symbol: sym,
    price: tk?.price ?? snap?.price ?? 0,
    ch24: tk?.ch24 ?? snap?.ch24 ?? 0,
    high24: tk?.high24 ?? 0,
    low24: tk?.low24 ?? 0,
    quoteVol: tk?.quoteVol ?? 0,
    degraded: !tk,
    priceSource: tk ? "binance" : snap ? "scanner-memory" : "none",
    priceTs: tk ? now : snap?.ts ?? null,
    histSource: { whale: whaleSource, crowd: crowdSource, oi: oiSource },
    histLatestTs,
    histStale,
    klinesStale,
    wl: wlNow == null ? null : Math.round(wlNow * 10) / 10,
    cr: crNow == null ? null : Math.round(crNow * 10) / 10,
    gap: wlNow != null && crNow != null ? Math.round(Math.abs(wlNow - crNow) * 10) / 10 : null,
    rise24:
      tk && tk.low24 > 0 ? Math.round(((tk.price - tk.low24) / tk.low24) * 10000) / 100 : null,
    whaleHist: wrH,
    crowdHist: crH,
    oiHist: oiH,
    klines: outKlines,
    timeline: buildTimeline(wrH, crH),
    pro: isPro,
    locked,
    entries,
  });
}
