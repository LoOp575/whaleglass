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
import { findClosedBreach } from "../src/lib/market/episode";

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

console.log(`\n${passed} test lolos`);
