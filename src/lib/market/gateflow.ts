/**
 * Gate Flow — candidate-based reversal qualifier.
 *
 * Input is ONLY a Pump Catcher or classic Pump Gate alert. This module does
 * not discover new market candidates. It independently checks 7d demand,
 * recent taker flow, relative volume, OI context and price structure.
 *
 * Only qualified candidates create source="gate2" PumpSignal rows. Failed or
 * incomplete candidates are deliberately absent from the Gate Flow feed.
 */
import { db } from "@/lib/db";
import type { Kline, OiPoint } from "./binance";
import { getExchangeMeta, getKlines, getOiHistLong } from "./binance";
import { bornEpisode, canBorn } from "./episode";
import { pushPump, removePump, type PumpSig } from "./store";

export const GF_SOURCE = "gate2" as const;
export const GF_HISTORY_CANDLES = 672; // 7 days × 24h × 4 candles/hour
export const GF_OI_POINTS = 168; // 7 days of 1h OI history
export const GF_MIN_AGE_DAYS = 10;
export const GF_MIN_VOL24_USD = 1_000_000;
export const GF_MIN_HISTORY_CANDLES = 640;
export const GF_MIN_OI_POINTS = 120;
export const GF_MIN_BUY_SHARE_7D = 0.525;
export const GF_MIN_BUY_SHARE_1H = 0.52;
export const GF_MIN_REL_VOLUME_1H = 1.15;
export const GF_MAX_OI_DROP_1H_PCT = -0.5;
export const GF_MIN_SCORE = 80;
export const GF_COOLDOWN_SEC = 7200;

export interface GateFlowResult {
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

function finitePositive(n: number): boolean {
  return Number.isFinite(n) && n > 0;
}

function flowOf(k: Kline): { buy: number; sell: number } {
  const quote = finitePositive(k.quote) ? k.quote : Math.max(0, k.volume * k.close);
  const share = k.volume > 0
    ? Math.max(0, Math.min(1, k.takerBuyBase / k.volume))
    : 0;
  const buy = quote * share;
  return { buy, sell: Math.max(0, quote - buy) };
}

function median(values: number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x) && x >= 0).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** Pure scoring function, intentionally strict about historical coverage. */
export function evaluateGateFlow(
  klines: Kline[],
  oiHistory: OiPoint[],
  nowSec = Math.floor(Date.now() / 1000)
): GateFlowResult | null {
  const closed = klines
    .filter((k) => Number.isFinite(k.time) && k.time + 900 <= nowSec)
    .sort((a, b) => a.time - b.time);
  const oi = oiHistory
    .filter((p) => finitePositive(p.oi) && Number.isFinite(p.ts))
    .sort((a, b) => a.ts - b.ts);

  if (closed.length < GF_MIN_HISTORY_CANDLES || oi.length < GF_MIN_OI_POINTS) return null;
  const spanSec = closed[closed.length - 1].time - closed[0].time;
  if (spanSec < 6.5 * 86400) return null;

  const recentHour = closed.slice(-4);
  const priorHour = closed.slice(-8, -4);
  if (recentHour.length !== 4 || priorHour.length !== 4) return null;

  let totalBuy = 0;
  let totalQuote = 0;
  for (const k of closed) {
    const f = flowOf(k);
    totalBuy += f.buy;
    totalQuote += f.buy + f.sell;
  }
  if (!(totalQuote > 0)) return null;
  const buyShare7d = totalBuy / totalQuote;

  const recentFlows = recentHour.map(flowOf);
  const buy1h = recentFlows.reduce((s, f) => s + f.buy, 0);
  const sell1h = recentFlows.reduce((s, f) => s + f.sell, 0);
  const quote1h = buy1h + sell1h;
  if (!(quote1h > 0)) return null;
  const buyShare1h = buy1h / quote1h;
  const cvd1hUsd = buy1h - sell1h;

  // UTC-hour buckets: compare the latest completed hour with prior hours.
  const hourly = new Map<number, number>();
  for (const k of closed.slice(0, -4)) {
    const bucket = Math.floor(k.time / 3600);
    hourly.set(bucket, (hourly.get(bucket) ?? 0) + Math.max(0, k.quote));
  }
  const baseline = median([...hourly.values()].slice(-48));
  if (baseline === null || !(baseline > 0)) return null;
  const relVol1h = quote1h / baseline;

  const oiNow = oi[oi.length - 1];
  const oiPrev = [...oi].reverse().find((p) => p.ts < oiNow.ts && oiNow.ts - p.ts <= 2 * 3600);
  if (!oiPrev) return null;
  const oiChange1hPct = ((oiNow.oi - oiPrev.oi) / oiPrev.oi) * 100;

  const recentLow = Math.min(...recentHour.map((k) => k.low));
  const priorLow = Math.min(...priorHour.map((k) => k.low));
  const structurePass =
    recentLow > priorLow &&
    recentHour[recentHour.length - 1].close > priorHour[priorHour.length - 1].close;

  const organicPass = buyShare7d >= GF_MIN_BUY_SHARE_7D;
  const cvdPass = cvd1hUsd > 0 && buyShare1h >= GF_MIN_BUY_SHARE_1H;
  const volumePass = relVol1h >= GF_MIN_REL_VOLUME_1H;
  const oiPass = oiChange1hPct >= GF_MAX_OI_DROP_1H_PCT;

  // Organic demand, positive CVD and improving price structure are mandatory.
  // Relative volume or non-collapsing OI must also confirm. OI is context,
  // never proof that long positions dominate.
  const score =
    (organicPass ? 25 : 0) +
    (cvdPass ? 25 : 0) +
    (volumePass ? 20 : 0) +
    (oiPass ? 10 : 0) +
    (structurePass ? 20 : 0);

  return {
    score,
    buyShare7d,
    buyShare1h,
    cvd1hUsd,
    relVol1h,
    oiChange1hPct,
    priceStructure: structurePass,
    volumePass,
    organicPass,
    cvdPass,
    oiPass,
    structurePass,
  };
}

const g = globalThis as unknown as {
  __wg_gateflow_v2?: { fired: Map<string, number>; inflight: Map<string, Promise<boolean>> };
};
function state() {
  return (g.__wg_gateflow_v2 ??= { fired: new Map(), inflight: new Map() });
}

/**
 * Called only after a catcher/gate episode has been persisted successfully.
 * Historical market requests happen on-demand, never for the whole universe.
 */
export async function gateFlowStep(candidate: PumpSig, vol24Usd: number): Promise<boolean> {
  const key = candidate.symbol;
  const st = state();
  const active = st.inflight.get(key);
  if (active) return active;

  const task = (async (): Promise<boolean> => {
    try {
      const now = Math.floor(Date.now() / 1000);
      if (!["catcher", "gate"].includes(candidate.source)) return false;
      if (!(vol24Usd >= GF_MIN_VOL24_USD)) return false;

      const onboardTs = await getExchangeMeta()
        .then((m) => m.onboard.get(key) ?? null)
        .catch(() => null);
      if (onboardTs == null || Date.now() - onboardTs < GF_MIN_AGE_DAYS * 86400_000) return false;

      const [market, oiHistory] = await Promise.all([
        getKlines(key, "15m", GF_HISTORY_CANDLES),
        getOiHistLong(key, "1h", GF_OI_POINTS),
      ]);
      if (market.stale) return false; // Data Vault T-2/T-3 is not live evidence

      const result = evaluateGateFlow(market.klines, oiHistory, now);
      if (!result) return false;

      const passed =
        result.score >= GF_MIN_SCORE &&
        result.organicPass &&
        result.cvdPass &&
        result.structurePass &&
        (result.volumePass || result.oiPass);
      if (!passed) return false;

      const last = await db.pumpSignal.findFirst({
        where: { symbol: key, source: GF_SOURCE },
        orderBy: { ts: "desc" },
        select: { ts: true },
      }).catch(() => null);
      if (last && now - last.ts < GF_COOLDOWN_SEC) return false;
      const firedAt = st.fired.get(key) ?? 0;
      if (firedAt && now - firedAt < GF_COOLDOWN_SEC) return false;

      const guard = await canBorn(key, GF_SOURCE).catch(() => null);
      if (!guard?.ok) return false;

      const sig: PumpSig = {
        symbol: key,
        source: GF_SOURCE,
        ts: now,
        price: candidate.price,
        low24: candidate.low24,
        high24: candidate.high24,
        risePct: candidate.risePct,
      };
      if (!pushPump(sig, { force: guard.reason !== "db-down-fail-open" })) return false;
      const row = await db.pumpSignal.create({ data: sig }).catch(() => null);
      if (!row) {
        removePump(sig);
        return false;
      }

      // Metadata is required by the Gate Flow feed. If it cannot be
      // persisted, roll back the candidate instead of leaving an invisible row.
      try {
        await db.trackEvent.create({
          data: {
            name: "gateflow",
            path: "/gate2",
            ts: now,
            meta: JSON.stringify({
              p: "born",
              signalId: row.id,
              symbol: key,
              source: candidate.source,
              score: result.score,
              buyShare7d: result.buyShare7d,
              buyShare1h: result.buyShare1h,
              cvd1hUsd: result.cvd1hUsd,
              relVol1h: result.relVol1h,
              oiChange1hPct: result.oiChange1hPct,
              priceStructure: result.priceStructure,
              volumePass: result.volumePass,
              organicPass: result.organicPass,
              cvdPass: result.cvdPass,
              oiPass: result.oiPass,
              structurePass: result.structurePass,
            }),
          },
        });
      } catch {
        await db.pumpSignal.delete({ where: { id: row.id } }).catch(() => {});
        removePump(sig);
        return false;
      }

      const born = await bornEpisode({
        symbol: key,
        source: GF_SOURCE,
        alertPrice: sig.price,
        base: sig.low24,
        risePct: sig.risePct,
        bornTs: sig.ts,
        signalId: row.id,
      }).catch(() => false);
      if (!born) {
        await db.pumpSignal.delete({ where: { id: row.id } }).catch(() => {});
        removePump(sig);
        return false;
      }

      st.fired.set(key, now);
      return true;
    } catch {
      return false;
    }
  })();

  st.inflight.set(key, task);
  try {
    return await task;
  } finally {
    if (st.inflight.get(key) === task) st.inflight.delete(key);
  }
}
