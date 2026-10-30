/**
 * Regresi lifecycle episode pada DB lokal:
 *   WG_PRISMA_WASM=1 npx tsx scripts/test_episode_lifecycle.ts
 *
 * Regresi utama: episode yang lahir pada detik yang tidak selaras menit
 * (mis. :30) harus tetap dapat difinalisasi setelah 24 jam. Versi lama
 * membandingkan checkpoint close 1m dengan detik deadline sehingga episode
 * tersebut macet sebagai ALIVE selamanya.
 */
import assert from "node:assert/strict";
import { db } from "../src/lib/db";
import { lifecycleStep } from "../src/lib/market/episode";

// Jangan pernah jalankan test ini terhadap database produksi: stub kline akan
// menilai episode nyata memakai data palsu.
if (process.env.TURSO_DATABASE_URL) {
  console.error("test_episode_lifecycle hanya untuk DB lokal (TURSO_DATABASE_URL terdeteksi)");
  process.exit(1);
}

const originalFetch = globalThis.fetch;
const now = Math.floor(Date.now() / 1000);
const symbol = "TESTLIFEUSDT";
const symbolBreach = "TESTBREACHUSDT";

/** Stub REST kline: mengembalikan candle 1m berurutan dari startTime. */
let closeFor = (_symbol: string) => 101;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input));
  const sym = url.searchParams.get("symbol") ?? "";
  const startTime = Number(url.searchParams.get("startTime") ?? 0);
  const limit = Number(url.searchParams.get("limit") ?? 100);
  const startSec = Math.floor(startTime / 1000);
  const step = url.searchParams.get("interval") === "1m" ? 60 : 900;
  const close = closeFor(sym);
  const rows = Array.from({ length: limit }, (_, i) => {
    const t = (startSec + i * step) * 1000;
    return [t, String(close), String(close), String(close), String(close), "10", t + step * 1000 - 1, "1000", 1, "5", "500", "0"];
  });
  return { ok: true, status: 200, json: async () => rows } as Response;
}) as typeof fetch;

async function seedEpisode(sym: string, bornTs: number, alertPrice: number) {
  return db.pumpEpisode.create({
    data: {
      symbol: sym,
      source: "catcher",
      alertPrice,
      base: alertPrice * 0.97,
      risePct: 3,
      bornTs,
      signalId: `${sym}-${bornTs}`,
      state: "alive",
    },
  });
}

async function main() {
  const bornTs = now - 25 * 3600 - 30; // lahir pada detik :30, 25 jam lalu
  let epA: { id: string } | null = null;
  let epB: { id: string } | null = null;
  try {
    epA = await seedEpisode(symbol, bornTs, 100);
    // Episode lain dengan simbol berbeda; harga selalu di bawah ambang −5%.
    epB = await seedEpisode(symbolBreach, bornTs, 100);
    closeFor = (sym) => (sym === symbolBreach ? 90 : 101);

    const bulk = new Map<string, { price: number }>([
      [symbol, { price: 101 }],
      [symbolBreach, { price: 90 }],
    ]);
    await lifecycleStep(bulk, { maxFinalScans: 10, maxPeriodicScans: 0, maxLiveBreachChecks: 0, onlySymbols: [symbol, symbolBreach] });

    const a = await db.pumpEpisode.findUnique({ where: { id: epA.id } });
    const b = await db.pumpEpisode.findUnique({ where: { id: epB.id } });
    assert.equal(a?.state, "survived", "episode tanpa breach harus SURVIVED walau lahir di detik :30");
    assert.equal(a?.endTs, bornTs + 24 * 3600, "endTs harus tepat deadline 24 jam");
    assert.equal(b?.state, "eliminated", "episode dengan close 1m di bawah −5% harus ELIMINATED");
    console.log("✓ episode lahir detik :30 difinalisasi SURVIVED");
    console.log("✓ close 1m breach −5% mengeliminasi episode");

    // Idempoten: menjalankan lifecycle lagi tidak boleh mengubah state.
    await lifecycleStep(bulk, { maxFinalScans: 10, maxPeriodicScans: 0, maxLiveBreachChecks: 0, onlySymbols: [symbol, symbolBreach] });
    const a2 = await db.pumpEpisode.findUnique({ where: { id: epA.id } });
    assert.equal(a2?.state, "survived");
    console.log("✓ finalisasi idempoten");

    console.log("\n3 test lolos");
  } finally {
    globalThis.fetch = originalFetch;
    if (epA) await db.pumpEpisode.deleteMany({ where: { id: epA.id } }).catch(() => {});
    if (epB) await db.pumpEpisode.deleteMany({ where: { id: epB.id } }).catch(() => {});
    await db.trackEvent
      .deleteMany({ where: { name: "mfi_shadow", meta: { contains: symbol } } })
      .catch(() => {});
    await db.$disconnect().catch(() => {});
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
