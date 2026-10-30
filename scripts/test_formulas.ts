/**
 * Unit murni rumus deskriptif yang dipakai scanner/board:
 *   npx tsx scripts/test_formulas.ts
 *
 * Test ini membuktikan aritmetika, bukan kemampuan prediktif. Klaim
 * probabilitas tetap harus berasal dari receipt/backtest out-of-sample.
 */
import assert from "node:assert/strict";
import { longPctFromRatio } from "../src/lib/market/binance";
import { analyzeTakerFlow, medianNumber } from "../src/lib/market/flow";
import { computeCmf20, computeMfi14 } from "../src/lib/market/mfi";
import {
  encodeBinanceSymbol,
  normalizeBinanceSymbol,
  symbolFromUserInput,
} from "../src/lib/market/symbol";
import {
  breachScanCompletesWindow,
  findClosedBreach,
  requiredBreachThroughTs,
} from "../src/lib/market/episode";
import {
  aggregateOrderBookBins,
  buildCvdSeries,
  calculateLiquidationPrice,
  calculatePnlRoe,
  calculatePositionSize,
  estimateLiquidationClusters,
  estimateNetLongShort,
  fundingAprPct,
  ratioFromLongPct,
  summarizeSignalPath,
} from "../src/lib/market/tools";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

test("konversi long/short ratio ke long percentage", () => {
  assert.equal(longPctFromRatio(0), 0);
  assert.equal(longPctFromRatio(1), 50);
  assert.equal(longPctFromRatio(3), 75);
  assert.ok(Number.isNaN(longPctFromRatio(-1)));
});

test("median memakai rata-rata dua nilai tengah untuk jumlah genap", () => {
  assert.equal(medianNumber([4, 1, 3, 2]), 2.5);
  assert.equal(medianNumber([]), null);
});

function risingCandles(n = 20) {
  return Array.from({ length: n }, (_, i) => ({
    high: 101 + i,
    low: 99 + i,
    close: 100 + i,
    volume: 10,
  }));
}

function fallingCandles(n = 20) {
  return Array.from({ length: n }, (_, i) => ({
    high: 201 - i,
    low: 199 - i,
    close: 200 - i,
    volume: 10,
  }));
}

test("MFI naik semua = 100 dan turun semua = 0", () => {
  assert.equal(computeMfi14(risingCandles()), 100);
  assert.equal(computeMfi14(fallingCandles()), 0);
});

test("CMF close di high = 1, di low = -1, di tengah = 0", () => {
  const atHigh = Array.from({ length: 20 }, () => ({ high: 110, low: 100, close: 110, volume: 5 }));
  const atLow = Array.from({ length: 20 }, () => ({ high: 110, low: 100, close: 100, volume: 5 }));
  const atMid = Array.from({ length: 20 }, () => ({ high: 110, low: 100, close: 105, volume: 5 }));
  assert.equal(computeCmf20(atHigh), 1);
  assert.equal(computeCmf20(atLow), -1);
  assert.equal(computeCmf20(atMid), 0);
});

test("taker delta = 2*takerBuy - volume dan baseline hanya masa lalu", () => {
  const baseline = Array.from({ length: 20 }, () => ({
    volume: 100,
    takerBuyBase: 55, // delta 10 base = $1.000 pada close 100
    close: 100,
  }));
  const result = analyzeTakerFlow(
    { volume: 100, takerBuyBase: 90, close: 100 },
    baseline
  );
  assert.equal(result.deltaBase, 80);
  assert.equal(result.dominance, 0.8);
  assert.equal(result.usd, 8000);
  assert.equal(result.baselineMedianUsd, 1000);
  assert.equal(result.side, "long");
  assert.equal(result.isOutlier, true);
});

test("rekonstruksi episode menemukan close 1m breach dan menolak celah data", () => {
  const bornTs = 1_800_000_030;
  const start = bornTs - 30;
  const mk = (offsetMin: number, close: number) => ({
    time: start + offsetMin * 60,
    close,
  });
  const opts = {
    bornTs,
    alertPrice: 100,
    fromTs: bornTs,
    untilTs: start + 180,
    nowTs: start + 180,
  };

  assert.deepEqual(
    findClosedBreach([mk(0, 99), mk(1, 94.9), mk(2, 101)], opts),
    { kind: "breach", ts: start + 120, price: 94.9 }
  );
  assert.deepEqual(
    findClosedBreach([mk(0, 99), mk(1, 95), mk(2, 101)], opts),
    { kind: "clear", through: start + 180 }
  );
  assert.deepEqual(findClosedBreach([mk(0, 99), mk(2, 101)], opts), {
    kind: "unavailable",
  });
});

test("simbol Binance Unicode dipertahankan dan di-encode untuk URL", () => {
  const symbol = "币安人生USDT";
  assert.equal(normalizeBinanceSymbol(symbol), symbol);
  assert.equal(normalizeBinanceSymbol(encodeURIComponent(symbol)), symbol);
  assert.equal(symbolFromUserInput("币安人生"), symbol);
  assert.equal(symbolFromUserInput("btc/usdt"), "BTCUSDT");
  assert.equal(encodeBinanceSymbol(symbol), "%E5%B8%81%E5%AE%89%E4%BA%BA%E7%94%9FUSDT");
  assert.equal(normalizeBinanceSymbol("BTC USDT?x=1", "BTCUSDT"), "BTCUSDT");
});

test("deadline episode tidak selaras menit selesai pada close 1m terakhir di window", () => {
  const bornTs = 1_800_000_030; // detik :30
  const start = bornTs - 30;
  const deadline = bornTs + 24 * 3600;
  const lastClosedMinute = start + 24 * 3600;

  assert.equal(requiredBreachThroughTs(deadline), lastClosedMinute);
  assert.equal(
    breachScanCompletesWindow({ kind: "clear", through: lastClosedMinute }, deadline),
    true
  );
  assert.equal(
    breachScanCompletesWindow({ kind: "clear", through: lastClosedMinute - 60 }, deadline),
    false
  );
  assert.equal(
    breachScanCompletesWindow({ kind: "unavailable" }, deadline),
    false
  );
});

test("tool suite: ratio, funding APR, liquidation, PnL, dan position sizing", () => {
  assert.ok(Math.abs((ratioFromLongPct(75) ?? 0) - 3) < 1e-12);
  assert.ok(Math.abs(fundingAprPct(0.0001, 8) - 10.95) < 1e-10);
  const liq = calculateLiquidationPrice({
    side: "long",
    entryPrice: 60_000,
    leverage: 10,
    marginUsdt: 1000,
    maintenanceMarginRate: 0.005,
  });
  assert.ok(liq.liquidationPrice !== null && Math.abs(liq.liquidationPrice - 54_271.36) < 0.1);
  const pnl = calculatePnlRoe({
    side: "long",
    entryPrice: 60_000,
    exitPrice: 61_200,
    leverage: 10,
    marginUsdt: 500,
  });
  assert.equal(Math.round(pnl.netPnlUsdt), 100);
  assert.equal(Math.round(pnl.roePct), 20);
  const size = calculatePositionSize({
    side: "long",
    accountBalanceUsdt: 1000,
    riskPct: 1,
    entryPrice: 100,
    stopLossPrice: 98,
    leverage: 5,
  });
  assert.equal(size.riskAmountUsdt, 10);
  assert.equal(size.notionalUsdt, 500);
  assert.equal(size.marginUsdt, 100);
});

test("tool suite: CVD, estimasi net long/short, signal path, order book, cluster likuidasi", () => {
  const klines = [
    { time: 1000, open: 100, high: 105, low: 95, close: 102, volume: 100, quote: 10_000, takerBuyBase: 80 },
    { time: 1300, open: 102, high: 120, low: 101, close: 115, volume: 100, quote: 11_000, takerBuyBase: 40 },
    { time: 1600, open: 115, high: 116, low: 90, close: 110, volume: 100, quote: 10_500, takerBuyBase: 50 },
  ];
  const cvd = buildCvdSeries(klines);
  assert.equal(cvd[0].deltaBase, 60);
  assert.equal(cvd[1].cvdBase, 40);
  const net = estimateNetLongShort(klines, [
    { ts: 1000, oi: 10, notional: 1000 },
    { ts: 1300, oi: 12, notional: 1300 },
  ]);
  assert.equal(net[0].shortOpenedUsd, 300); // OI naik tetapi delta taker candle terdekat negatif
  const path = summarizeSignalPath(klines, 1000, 100);
  assert.equal(path.peakPrice, 120);
  assert.equal(path.dipBeforePeakPrice, 95);
  assert.equal(path.dipBeforePeakPct, -5);
  assert.equal(path.troughPrice, 90);
  assert.equal(path.peakAfterSec, path.timeToPeakSec);
  assert.equal(path.gainNowPct, 10);
  const book = aggregateOrderBookBins({
    midPrice: 100,
    bids: [{ price: 99.9, quantity: 10 }],
    asks: [{ price: 100.1, quantity: 20 }],
  });
  assert.equal(book.length, 2);
  assert.ok(book.every((b) => b.usd > 0));
  const clusters = estimateLiquidationClusters({
    klines,
    oiHist: [
      { ts: 1000, oi: 100, notional: 10_000 },
      { ts: 1300, oi: 150, notional: 17_250 },
    ],
    currentPrice: 110,
    leverageBuckets: [{ leverage: 10, weight: 1 }],
  });
  assert.ok(clusters.length >= 1);
  assert.ok(clusters.every((c) => Math.abs(c.distancePct) <= 15));
});

console.log(`\n${passed} test lolos`);
