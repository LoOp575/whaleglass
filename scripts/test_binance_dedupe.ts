/**
 * Regresi dedupe request Binance yang identik:
 *   npx tsx scripts/test_binance_dedupe.ts
 *
 * Dua panggilan bersamaan untuk cache key yang sama harus berbagi satu
 * fetch, bukan masuk antrean serial lalu fetch ulang satu per satu.
 */
import assert from "node:assert/strict";
import { getTicker } from "../src/lib/market/binance";

let calls = 0;
const originalFetch = globalThis.fetch;

globalThis.fetch = (async () => {
  calls += 1;
  await new Promise((resolve) => setTimeout(resolve, 25));
  return {
    ok: true,
    status: 200,
    json: async () => ({
      symbol: "BTCUSDT",
      lastPrice: "100",
      priceChangePercent: "1.25",
      highPrice: "101",
      lowPrice: "99",
      quoteVolume: "123456",
    }),
  } as Response;
}) as typeof fetch;

async function main() {
  try {
    const [a, b] = await Promise.all([getTicker("BTCUSDT"), getTicker("BTCUSDT")]);
    assert.equal(a.price, 100);
    assert.equal(b.price, 100);
    assert.equal(calls, 1);
    console.log("✓ dua request identik bersamaan hanya fetch sekali");

    const c = await getTicker("BTCUSDT");
    assert.equal(c.price, 100);
    assert.equal(calls, 1);
    console.log("✓ request berikutnya memakai TTL cache");

    console.log("\n2 test lolos");
  } finally {
    globalThis.fetch = originalFetch;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
