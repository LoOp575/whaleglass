/**
 * Regresi receipt v3 pada DB lokal:
 *   WG_PRISMA_WASM=1 npx tsx scripts/test_receipt.ts
 *
 * - troughTs menunjuk candle low terendah (dibutuhkan marker arah short)
 * - dua komputasi bersamaan tidak saling menimpa outcome secara membabi buta
 */
import assert from "node:assert/strict";
import { db } from "../src/lib/db";
import { receiptForRow, type ReceiptData } from "../src/lib/market/receipt";

const originalFetch = globalThis.fetch;
const now = Math.floor(Date.now() / 1000);
const base = Math.floor((now - 3600) / 300) * 300;
const testId = `test-receipt-${Date.now()}`;

function kline(time: number, open: number, high: number, low: number, close: number) {
  return [
    time * 1000,
    String(open),
    String(high),
    String(low),
    String(close),
    "10",
    time * 1000 + 299_999,
    "1000",
    1,
    "5",
    "500",
    "0",
  ];
}

let fetchCalls = 0;
globalThis.fetch = (async () => {
  fetchCalls += 1;
  await new Promise((resolve) => setTimeout(resolve, 10));
  return {
    ok: true,
    status: 200,
    json: async () => [
      kline(base, 100, 101, 99, 100),
      kline(base + 300, 100, 106, 98, 104),
      kline(base + 600, 104, 105, 94, 96),
    ],
  } as Response;
}) as typeof fetch;

async function main() {
  try {
    const row = await db.pumpSignal.create({
      data: {
        id: testId,
        symbol: "TESTUSDT",
        risePct: 3,
        price: 100,
        low24: 97,
        high24: 101,
        ts: base,
        source: "catcher",
        outcome: "",
      },
    });

    const [a, b] = await Promise.all([
      receiptForRow("pump", row),
      receiptForRow("pump", row),
    ]);
    assert.ok(!("err" in a));
    assert.ok(!("err" in b));
    const first = a as ReceiptData;
    assert.equal(first.trough, 94);
    assert.equal(first.troughTs, base + 600);
    assert.equal(first.evaluationVersion, 4);
    console.log("✓ troughTs dan evaluationVersion v4 terisi");

    const persisted = await db.pumpSignal.findUnique({ where: { id: testId } });
    assert.ok(persisted);
    const outcome = JSON.parse(persisted.outcome) as ReceiptData;
    assert.equal(outcome.troughTs, base + 600);
    assert.equal(outcome.evaluationVersion, 4);
    assert.ok(fetchCalls >= 1);
    console.log("✓ outcome persisten hasil komputasi bersamaan valid");

    console.log("\n2 test lolos");
  } finally {
    globalThis.fetch = originalFetch;
    await db.pumpSignal.deleteMany({ where: { id: testId } }).catch(() => {});
    await db.$disconnect().catch(() => {});
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
