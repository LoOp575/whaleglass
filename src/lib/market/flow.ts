import type { Kline } from "./binance";

type FlowCandle = Pick<Kline, "volume" | "takerBuyBase" | "close">;

export function medianNumber(values: number[]): number | null {
  const clean = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!clean.length) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
}

export interface TakerFlowAnalysis {
  deltaBase: number;
  dominance: number;
  usd: number;
  side: "long" | "short";
  baselineMedianUsd: number | null;
  isOutlier: boolean;
}

/**
 * Net taker delta satu candle:
 *   delta = takerBuy - takerSell = 2×takerBuyBase − totalBaseVolume.
 * Baseline harus hanya berisi candle sebelum target. Fungsi ini murni
 * agar scanner, halaman token, dan unit test memakai definisi identik.
 */
export function analyzeTakerFlow(
  target: FlowCandle,
  baseline: FlowCandle[],
  opts: { dominanceMin?: number; medianMultiple?: number } = {}
): TakerFlowAnalysis {
  const deltaBase = 2 * target.takerBuyBase - target.volume;
  const dominance = Math.abs(deltaBase) / Math.max(target.volume, 1e-9);
  const usd = Math.abs(deltaBase) * target.close;
  const baselineMedianUsd = medianNumber(
    baseline.map((k) => Math.abs(2 * k.takerBuyBase - k.volume) * k.close)
  );
  const dominanceMin = opts.dominanceMin ?? 0.25;
  const medianMultiple = opts.medianMultiple ?? 2.5;

  return {
    deltaBase,
    dominance,
    usd,
    side: deltaBase > 0 ? "long" : "short",
    baselineMedianUsd,
    isOutlier:
      baselineMedianUsd !== null &&
      baselineMedianUsd > 0 &&
      dominance >= dominanceMin &&
      usd >= baselineMedianUsd * medianMultiple,
  };
}
