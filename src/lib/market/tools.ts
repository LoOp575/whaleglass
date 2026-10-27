/**
 * Pure calculations for the PumpGlass-style tool suite.
 *
 * Everything in this module is deliberately deterministic and testable.
 * It only transforms public Binance market data that WhaleGlass already has
 * (klines, open interest, funding and order-book depth). In particular, the
 * liquidation map is an estimate from OI changes + assumed leverage buckets:
 * it is never presented as the exchange's private position ledger.
 */
import type { Kline, OiPoint } from "./binance";
import { medianNumber } from "./flow";

export function ratioFromLongPct(longPct: number): number | null {
  if (!Number.isFinite(longPct)) return null;
  const pct = Math.min(99.999, Math.max(0.001, longPct));
  return pct / (100 - pct);
}

export function fundingAprPct(rate: number, intervalHours: number): number {
  if (!Number.isFinite(rate) || !Number.isFinite(intervalHours) || intervalHours <= 0) return 0;
  return rate * (24 / intervalHours) * 365 * 100;
}

export type PositionSide = "long" | "short";

export interface LiquidationCalcInput {
  side: PositionSide;
  entryPrice: number;
  leverage: number;
  /** Isolated margin, or the full futures balance when modelling cross margin. */
  marginUsdt: number;
  maintenanceMarginRate: number; // fraction, e.g. 0.005 = 0.5%
  maintenanceAmountUsdt?: number;
}

export interface LiquidationCalcResult {
  quantityBase: number;
  notionalUsdt: number;
  liquidationPrice: number | null;
  distancePct: number | null;
}

/**
 * Single-position Binance-style liquidation estimate:
 *   liq = (margin + maintAmount - side*qty*entry)
 *         / (qty*MMR - side*qty)
 * side is +1 long / -1 short. Binance tiers and other cross positions can
 * move the real liquidation price, so callers must label this an estimate.
 */
export function calculateLiquidationPrice(input: LiquidationCalcInput): LiquidationCalcResult {
  const { entryPrice, leverage, marginUsdt, maintenanceMarginRate } = input;
  const maintenanceAmountUsdt = input.maintenanceAmountUsdt ?? 0;
  if (
    ![entryPrice, leverage, marginUsdt, maintenanceMarginRate, maintenanceAmountUsdt].every(Number.isFinite) ||
    entryPrice <= 0 ||
    leverage <= 0 ||
    marginUsdt <= 0 ||
    maintenanceMarginRate < 0 ||
    maintenanceMarginRate >= 1
  ) {
    return { quantityBase: 0, notionalUsdt: 0, liquidationPrice: null, distancePct: null };
  }
  const side = input.side === "long" ? 1 : -1;
  const quantityBase = (marginUsdt * leverage) / entryPrice;
  const notionalUsdt = quantityBase * entryPrice;
  const denominator = quantityBase * maintenanceMarginRate - side * quantityBase;
  if (quantityBase <= 0 || denominator === 0) {
    return { quantityBase, notionalUsdt, liquidationPrice: null, distancePct: null };
  }
  const liquidationPrice =
    (marginUsdt + maintenanceAmountUsdt - side * quantityBase * entryPrice) / denominator;
  if (!Number.isFinite(liquidationPrice) || liquidationPrice <= 0) {
    return { quantityBase, notionalUsdt, liquidationPrice: null, distancePct: null };
  }
  return {
    quantityBase,
    notionalUsdt,
    liquidationPrice,
    distancePct: Math.abs(liquidationPrice - entryPrice) / entryPrice * 100,
  };
}

export interface PnlCalcResult {
  quantityBase: number;
  notionalUsdt: number;
  grossPnlUsdt: number;
  feesUsdt: number;
  netPnlUsdt: number;
  roePct: number;
}

export function calculatePnlRoe(input: {
  side: PositionSide;
  entryPrice: number;
  exitPrice: number;
  leverage: number;
  marginUsdt: number;
  feeRatePerSide?: number; // fraction, e.g. 0.0005 = 0.05%
}): PnlCalcResult {
  const { entryPrice, exitPrice, leverage, marginUsdt } = input;
  const feeRate = input.feeRatePerSide ?? 0;
  if (
    ![entryPrice, exitPrice, leverage, marginUsdt, feeRate].every(Number.isFinite) ||
    entryPrice <= 0 || exitPrice <= 0 || leverage <= 0 || marginUsdt <= 0 || feeRate < 0
  ) {
    return { quantityBase: 0, notionalUsdt: 0, grossPnlUsdt: 0, feesUsdt: 0, netPnlUsdt: 0, roePct: 0 };
  }
  const side = input.side === "long" ? 1 : -1;
  const quantityBase = (marginUsdt * leverage) / entryPrice;
  const grossPnlUsdt = side * quantityBase * (exitPrice - entryPrice);
  const feesUsdt = quantityBase * (entryPrice + exitPrice) * feeRate;
  const netPnlUsdt = grossPnlUsdt - feesUsdt;
  return {
    quantityBase,
    notionalUsdt: quantityBase * entryPrice,
    grossPnlUsdt,
    feesUsdt,
    netPnlUsdt,
    roePct: (netPnlUsdt / marginUsdt) * 100,
  };
}

export interface PositionSizeResult {
  riskAmountUsdt: number;
  stopDistancePct: number;
  notionalUsdt: number;
  quantityBase: number;
  marginUsdt: number;
  takeProfitPnlUsdt: number | null;
  rewardRisk: number | null;
}

export function calculatePositionSize(input: {
  side: PositionSide;
  accountBalanceUsdt: number;
  riskPct: number; // percent, e.g. 1 = 1%
  entryPrice: number;
  stopLossPrice: number;
  leverage: number;
  takeProfitPrice?: number | null;
}): PositionSizeResult {
  const { accountBalanceUsdt, riskPct, entryPrice, stopLossPrice, leverage } = input;
  const empty = {
    riskAmountUsdt: 0,
    stopDistancePct: 0,
    notionalUsdt: 0,
    quantityBase: 0,
    marginUsdt: 0,
    takeProfitPnlUsdt: null,
    rewardRisk: null,
  };
  if (
    ![accountBalanceUsdt, riskPct, entryPrice, stopLossPrice, leverage].every(Number.isFinite) ||
    accountBalanceUsdt <= 0 || riskPct <= 0 || entryPrice <= 0 || stopLossPrice <= 0 || leverage <= 0
  ) return empty;
  const stopDistancePct = (Math.abs(entryPrice - stopLossPrice) / entryPrice) * 100;
  if (stopDistancePct <= 0) return empty;
  const riskAmountUsdt = accountBalanceUsdt * (riskPct / 100);
  const notionalUsdt = riskAmountUsdt / (stopDistancePct / 100);
  const quantityBase = notionalUsdt / entryPrice;
  let takeProfitPnlUsdt: number | null = null;
  let rewardRisk: number | null = null;
  if (input.takeProfitPrice && Number.isFinite(input.takeProfitPrice) && input.takeProfitPrice > 0) {
    const side = input.side === "long" ? 1 : -1;
    takeProfitPnlUsdt = side * quantityBase * (input.takeProfitPrice - entryPrice);
    rewardRisk = riskAmountUsdt > 0 ? takeProfitPnlUsdt / riskAmountUsdt : null;
  }
  return {
    riskAmountUsdt,
    stopDistancePct,
    notionalUsdt,
    quantityBase,
    marginUsdt: notionalUsdt / leverage,
    takeProfitPnlUsdt,
    rewardRisk,
  };
}

export interface CvdPoint {
  ts: number;
  deltaBase: number;
  deltaUsd: number;
  cvdBase: number;
  cvdUsd: number;
}

/** Cumulative volume delta from kline taker-buy base volume. */
export function buildCvdSeries(klines: Pick<Kline, "time" | "volume" | "takerBuyBase" | "close">[]): CvdPoint[] {
  let cvdBase = 0;
  let cvdUsd = 0;
  return [...klines]
    .sort((a, b) => a.time - b.time)
    .filter((k) => Number.isFinite(k.time) && Number.isFinite(k.volume) && Number.isFinite(k.takerBuyBase))
    .map((k) => {
      const deltaBase = 2 * k.takerBuyBase - k.volume;
      const deltaUsd = deltaBase * (Number.isFinite(k.close) ? k.close : 0);
      cvdBase += deltaBase;
      cvdUsd += deltaUsd;
      return { ts: k.time, deltaBase, deltaUsd, cvdBase, cvdUsd };
    });
}

export interface NetLongShortPoint {
  ts: number;
  oiDeltaUsd: number;
  takerDeltaBase: number;
  longOpenedUsd: number;
  shortOpenedUsd: number;
  longClosedUsd: number;
  shortClosedUsd: number;
  netLongFlowUsd: number;
  netShortFlowUsd: number;
  cumulativeNetLongUsd: number;
  cumulativeNetShortUsd: number;
}

/**
 * PumpGlass describes this estimator as splitting OI changes by taker side:
 * OI up + buyers => longs opened; OI up + sellers => shorts opened;
 * OI down + buyers => shorts closed; OI down + sellers => longs closed.
 * It remains an estimate because each futures contract has two counterparties.
 */
export function estimateNetLongShort(
  klines: Pick<Kline, "time" | "volume" | "takerBuyBase">[],
  oiHist: Pick<OiPoint, "ts" | "notional">[]
): NetLongShortPoint[] {
  const sortedK = [...klines].sort((a, b) => a.time - b.time);
  const sortedOi = [...oiHist].sort((a, b) => a.ts - b.ts);
  const out: NetLongShortPoint[] = [];
  let cumulativeNetLongUsd = 0;
  let cumulativeNetShortUsd = 0;

  for (let i = 1; i < sortedOi.length; i++) {
    const prev = sortedOi[i - 1];
    const cur = sortedOi[i];
    if (![prev.notional, cur.notional].every(Number.isFinite)) continue;
    const oiDeltaUsd = cur.notional - prev.notional;
    // Nearest candle ending at/before the OI timestamp, otherwise nearest overall.
    let candle = sortedK[0];
    let best = Infinity;
    for (const k of sortedK) {
      const distance = Math.abs(k.time - cur.ts);
      if (distance < best) {
        best = distance;
        candle = k;
      }
    }
    if (!candle) continue;
    const takerDeltaBase = 2 * candle.takerBuyBase - candle.volume;
    const amount = Math.abs(oiDeltaUsd);
    let longOpenedUsd = 0;
    let shortOpenedUsd = 0;
    let longClosedUsd = 0;
    let shortClosedUsd = 0;
    if (oiDeltaUsd > 0 && takerDeltaBase >= 0) longOpenedUsd = amount;
    else if (oiDeltaUsd > 0) shortOpenedUsd = amount;
    else if (oiDeltaUsd < 0 && takerDeltaBase >= 0) shortClosedUsd = amount;
    else if (oiDeltaUsd < 0) longClosedUsd = amount;

    const netLongFlowUsd = longOpenedUsd - longClosedUsd;
    const netShortFlowUsd = shortOpenedUsd - shortClosedUsd;
    cumulativeNetLongUsd += netLongFlowUsd;
    cumulativeNetShortUsd += netShortFlowUsd;
    out.push({
      ts: cur.ts,
      oiDeltaUsd,
      takerDeltaBase,
      longOpenedUsd,
      shortOpenedUsd,
      longClosedUsd,
      shortClosedUsd,
      netLongFlowUsd,
      netShortFlowUsd,
      cumulativeNetLongUsd,
      cumulativeNetShortUsd,
    });
  }
  return out;
}

export interface SignalPathSummary {
  peakPrice: number | null;
  peakTs: number | null;
  peakPct: number | null;
  dipBeforePeakPrice: number | null;
  dipBeforePeakTs: number | null;
  dipBeforePeakPct: number | null;
  troughPrice: number | null;
  troughTs: number | null;
  troughPct: number | null;
  lastPrice: number | null;
  gainNowPct: number | null;
  timeToPeakSec: number | null;
  peakAfterSec: number | null;
}

/** Peak-after-alert and the lowest low seen before that peak (long signals). */
export function summarizeSignalPath(
  klines: Pick<Kline, "time" | "high" | "low" | "close">[],
  alertTs: number,
  alertPrice: number
): SignalPathSummary {
  const rows = [...klines]
    .filter((k) => k.time >= alertTs - 300 && [k.high, k.low, k.close].every((v) => Number.isFinite(v) && v > 0))
    .sort((a, b) => a.time - b.time);
  if (!rows.length || !(alertPrice > 0)) {
    return {
      peakPrice: null,
      peakTs: null,
      peakPct: null,
      dipBeforePeakPrice: null,
      dipBeforePeakTs: null,
      dipBeforePeakPct: null,
      troughPrice: null,
      troughTs: null,
      troughPct: null,
      lastPrice: null,
      gainNowPct: null,
      timeToPeakSec: null,
      peakAfterSec: null,
    };
  }
  let peak = rows[0];
  for (const k of rows) if (k.high > peak.high) peak = k;
  let dip = rows[0];
  for (const k of rows) {
    if (k.time > peak.time) break;
    if (k.low < dip.low) dip = k;
  }
  let trough = rows[0];
  for (const k of rows) if (k.low < trough.low) trough = k;
  const pct = (v: number) => ((v - alertPrice) / alertPrice) * 100;
  const last = rows[rows.length - 1];
  return {
    peakPrice: peak.high,
    peakTs: peak.time,
    peakPct: pct(peak.high),
    dipBeforePeakPrice: dip.low,
    dipBeforePeakTs: dip.time,
    dipBeforePeakPct: pct(dip.low),
    troughPrice: trough.low,
    troughTs: trough.time,
    troughPct: pct(trough.low),
    lastPrice: last.close,
    gainNowPct: pct(last.close),
    timeToPeakSec: Math.max(0, peak.time - alertTs),
    peakAfterSec: Math.max(0, peak.time - alertTs),
  };
}

export interface LiquidationBin {
  side: PositionSide;
  price: number;
  distancePct: number; // signed vs current price
  usd: number;
}

interface LiquidationCohort {
  side: PositionSide;
  entryTs: number;
  entryPrice: number;
  liquidationPrice: number;
  usd: number;
}

const DEFAULT_LEVERAGE_BUCKETS: { leverage: number; weight: number }[] = [
  { leverage: 5, weight: 0.15 },
  { leverage: 10, weight: 0.30 },
  { leverage: 20, weight: 0.30 },
  { leverage: 50, weight: 0.25 },
];

/**
 * Estimate liquidation clusters from OI-base increases. Each increase is
 * treated as newly opened notional on the taker-aggressor side, split across
 * common leverage buckets. OI decreases shrink all cohorts proportionally.
 * A cohort disappears after price trades through its estimated level.
 */
export function estimateLiquidationClusters(input: {
  klines: Pick<Kline, "time" | "high" | "low" | "close" | "volume" | "takerBuyBase">[];
  oiHist: Pick<OiPoint, "ts" | "oi">[];
  currentPrice: number;
  binPct?: number;
  maxDistancePct?: number;
  maintenanceMarginRate?: number;
  leverageBuckets?: { leverage: number; weight: number }[];
}): LiquidationBin[] {
  const binPct = input.binPct ?? 0.25;
  const maxDistancePct = input.maxDistancePct ?? 15;
  const mmr = input.maintenanceMarginRate ?? 0.005;
  const buckets = input.leverageBuckets ?? DEFAULT_LEVERAGE_BUCKETS;
  const klines = [...input.klines].sort((a, b) => a.time - b.time);
  const oi = [...input.oiHist].sort((a, b) => a.ts - b.ts);
  if (!klines.length || oi.length < 2 || !(input.currentPrice > 0) || binPct <= 0) return [];

  const nearestKline = (ts: number) => {
    let best = klines[0];
    let bestDistance = Infinity;
    for (const k of klines) {
      const d = Math.abs(k.time - ts);
      if (d < bestDistance) {
        best = k;
        bestDistance = d;
      }
    }
    return best;
  };

  let cohorts: LiquidationCohort[] = [];
  for (let i = 1; i < oi.length; i++) {
    const prev = oi[i - 1];
    const cur = oi[i];
    if (![prev.oi, cur.oi].every(Number.isFinite) || prev.oi <= 0 || cur.oi <= 0) continue;
    const candle = nearestKline(cur.ts);
    const deltaBase = cur.oi - prev.oi;
    if (deltaBase < 0) {
      const scale = cur.oi / prev.oi;
      cohorts = cohorts.map((c) => ({ ...c, usd: c.usd * scale })).filter((c) => c.usd > 0);
      continue;
    }
    if (deltaBase === 0) continue;
    const takerDelta = 2 * candle.takerBuyBase - candle.volume;
    const side: PositionSide = takerDelta >= 0 ? "long" : "short";
    const openedUsd = deltaBase * candle.close;
    for (const bucket of buckets) {
      if (!(bucket.leverage > 1) || !(bucket.weight > 0)) continue;
      const liquidationPrice = side === "long"
        ? candle.close * (1 - 1 / bucket.leverage + mmr)
        : candle.close * (1 + 1 / bucket.leverage - mmr);
      if (liquidationPrice > 0) {
        cohorts.push({
          side,
          entryTs: candle.time,
          entryPrice: candle.close,
          liquidationPrice,
          usd: openedUsd * bucket.weight,
        });
      }
    }
  }

  const bins = new Map<string, LiquidationBin>();
  for (const cohort of cohorts) {
    const tradedThrough = klines.some((k) =>
      k.time >= cohort.entryTs && (cohort.side === "long"
        ? k.low <= cohort.liquidationPrice
        : k.high >= cohort.liquidationPrice)
    );
    if (tradedThrough) continue;
    const distancePct = ((cohort.liquidationPrice - input.currentPrice) / input.currentPrice) * 100;
    if (Math.abs(distancePct) > maxDistancePct) continue;
    const binIndex = Math.floor(distancePct / binPct);
    const representativeDistance = (binIndex + 0.5) * binPct;
    const price = input.currentPrice * (1 + representativeDistance / 100);
    const key = `${cohort.side}:${binIndex}`;
    const existing = bins.get(key);
    if (existing) existing.usd += cohort.usd;
    else bins.set(key, { side: cohort.side, price, distancePct: representativeDistance, usd: cohort.usd });
  }
  return [...bins.values()].sort((a, b) => b.price - a.price);
}

export interface OrderBookLevelInput {
  price: number;
  quantity: number;
}

export interface OrderBookBin {
  side: "bid" | "ask";
  price: number;
  distancePct: number;
  usd: number;
  quantity: number;
  wallMultiple: number | null;
}

/** Aggregate a depth snapshot into fixed percentage bins around mid-price. */
export function aggregateOrderBookBins(input: {
  bids: OrderBookLevelInput[];
  asks: OrderBookLevelInput[];
  midPrice: number;
  binPct?: number;
  maxDistancePct?: number;
}): OrderBookBin[] {
  const binPct = input.binPct ?? 0.25;
  const maxDistancePct = input.maxDistancePct ?? 5;
  if (!(input.midPrice > 0) || binPct <= 0) return [];
  const bins = new Map<string, OrderBookBin>();
  const add = (side: "bid" | "ask", levels: OrderBookLevelInput[]) => {
    for (const level of levels) {
      if (![level.price, level.quantity].every(Number.isFinite) || level.price <= 0 || level.quantity <= 0) continue;
      const distancePct = ((level.price - input.midPrice) / input.midPrice) * 100;
      if (Math.abs(distancePct) > maxDistancePct) continue;
      const binIndex = Math.floor(distancePct / binPct);
      const representativeDistance = (binIndex + 0.5) * binPct;
      const price = input.midPrice * (1 + representativeDistance / 100);
      const key = `${side}:${binIndex}`;
      const existing = bins.get(key);
      if (existing) {
        existing.usd += level.price * level.quantity;
        existing.quantity += level.quantity;
      } else {
        bins.set(key, {
          side,
          price,
          distancePct: representativeDistance,
          usd: level.price * level.quantity,
          quantity: level.quantity,
          wallMultiple: null,
        });
      }
    }
  };
  add("bid", input.bids);
  add("ask", input.asks);
  const rows = [...bins.values()];
  const medianUsd = medianNumber(rows.map((r) => r.usd).filter((v) => v > 0));
  for (const row of rows) row.wallMultiple = medianUsd && medianUsd > 0 ? row.usd / medianUsd : null;
  return rows.sort((a, b) => b.price - a.price);
}
