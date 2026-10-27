import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { getKlinesFrom, getTicker } from "@/lib/market/binance";
import { summarizeSignalPath } from "@/lib/market/tools";
import { PRO_COOKIE, verifyProCookie } from "@/lib/market/pro";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type SignalRow = NonNullable<Awaited<ReturnType<typeof db.pumpSignal.findUnique>>>;

function chooseInterval(ageSec: number): { interval: string; limit: number; seconds: number } {
  if (ageSec <= 2 * 86400) return { interval: "5m", limit: 600, seconds: 300 };
  if (ageSec <= 14 * 86400) return { interval: "15m", limit: 1400, seconds: 900 };
  if (ageSec <= 60 * 86400) return { interval: "1h", limit: 1450, seconds: 3600 };
  return { interval: "4h", limit: 1500, seconds: 14400 };
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const id = sp.get("id") || "";
  const rawSymbol = (sp.get("symbol") || "").toUpperCase();
  const symbol = /^[A-Z0-9]{5,24}$/.test(rawSymbol) ? rawSymbol : "";
  const requestedTs = parseInt(sp.get("ts") || "0", 10) || 0;
  const now = Math.floor(Date.now() / 1000);

  let isPro = false;
  try {
    const jar = await cookies();
    isPro = !!verifyProCookie(jar.get(PRO_COOKIE)?.value);
  } catch {
    isPro = false;
  }

  let signal: SignalRow | null = null;
  if (id) {
    signal = await db.pumpSignal.findUnique({ where: { id } }).catch(() => null);
  } else if (symbol && requestedTs > 0) {
    signal = await db.pumpSignal.findFirst({
      where: { symbol, ts: requestedTs },
      orderBy: { ts: "desc" },
    }).catch(() => null);
  } else if (symbol) {
    // A public /signal/<SYMBOL> URL should resolve to the latest *public*
    // signal for guests; an exact fresh ID/ts remains locked below.
    signal = await db.pumpSignal.findFirst({
      where: isPro ? { symbol } : { symbol, ts: { lte: now - 24 * 3600 } },
      orderBy: { ts: "desc" },
    }).catch(() => null);
  }
  if (!signal) {
    return NextResponse.json({ ok: false, reason: "signal-not-found" }, { status: 404 });
  }

  const fresh = now - signal.ts < 24 * 3600;
  if (!isPro && fresh) {
    return NextResponse.json({
      ok: true,
      locked: true,
      fresh: true,
      source: signal.source,
      ts: signal.ts,
      riseFromLowPct: signal.risePct,
      note: "Fresh pump signals are withheld from guests for 24 hours.",
    });
  }

  const episode = await db.pumpEpisode.findFirst({
    where: { signalId: signal.id },
    select: { state: true, bornTs: true, endTs: true, alertPrice: true, base: true },
  }).catch(() => null);
  const plan = chooseInterval(Math.max(0, now - signal.ts));
  const [klines, ticker] = await Promise.all([
    getKlinesFrom(signal.symbol, plan.interval, Math.max(0, signal.ts - plan.seconds), plan.limit).catch(() => []),
    getTicker(signal.symbol).catch(() => null),
  ]);
  const path = summarizeSignalPath(klines, signal.ts, signal.price);
  const step = Math.max(1, Math.ceil(klines.length / 240));
  const series = klines
    .filter((k) => k.time >= signal.ts - plan.seconds)
    .filter((_, i) => i % step === 0)
    .map((k) => [k.time, k.close] as [number, number]);
  const status = episode?.state === "alive" || (!episode && fresh) ? "TRACKING" : "CLOSED";

  const activeEpisodes = await db.pumpEpisode.findMany({
    where: { state: "alive" },
    orderBy: { bornTs: "desc" },
    take: 30,
    select: { signalId: true, symbol: true, bornTs: true, alertPrice: true, source: true },
  }).catch(() => []);
  const activeSignals = activeEpisodes
    .filter((e) => isPro || now - e.bornTs >= 24 * 3600)
    .slice(0, 15)
    .map((e) => ({
      id: e.signalId,
      symbol: e.symbol,
      ts: e.bornTs,
      alertPrice: e.alertPrice,
      source: e.source,
      status: "TRACKING",
    }));

  return NextResponse.json({
    ok: true,
    locked: false,
    pro: isPro,
    signal: {
      id: signal.id,
      symbol: signal.symbol,
      source: signal.source,
      ts: signal.ts,
      alertPrice: signal.price,
      startPrice: signal.low24,
      high24AtAlert: signal.high24,
      riseFromLowPct: signal.risePct,
      status,
      episodeState: episode?.state ?? null,
      episodeEndTs: episode?.endTs ?? null,
    },
    path: {
      ...path,
      lastPrice: ticker?.price ?? path.lastPrice,
      gainNowPct:
        ticker && signal.price > 0 ? ((ticker.price - signal.price) / signal.price) * 100 : path.gainNowPct,
    },
    series,
    interval: plan.interval,
    activeSignals,
    updated: now,
  });
}
