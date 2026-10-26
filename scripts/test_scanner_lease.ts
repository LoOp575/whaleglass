/**
 * Regresi lease scanner lintas instance pada DB lokal:
 *   WG_PRISMA_WASM=1 npx tsx scripts/test_scanner_lease.ts
 *
 * Lease aktif milik owner lain wajib menolak tick ini; lease kedaluwarsa
 * boleh diambil alih; owner yang sama boleh memperbarui lease miliknya.
 */
import assert from "node:assert/strict";
import { db } from "../src/lib/db";
import {
  acquireScannerLease,
  releaseScannerLease,
} from "../src/lib/market/scanner";

let passed = 0;
function pass(name: string) {
  passed += 1;
  console.log(`✓ ${name}`);
}

async function main() {
  await db.scannerLease.deleteMany({ where: { id: "scanner" } });

  assert.equal(await acquireScannerLease(60), true);
  pass("lease pertama berhasil dibuat");

  assert.equal(await acquireScannerLease(60), true);
  pass("owner yang sama dapat memperbarui lease");

  const now = Math.floor(Date.now() / 1000);
  await db.scannerLease.update({
    where: { id: "scanner" },
    data: { owner: "instance-lain", expiresTs: now + 600 },
  });
  assert.equal(await acquireScannerLease(60), false);
  pass("lease aktif instance lain menolak tick duplikat");

  await db.scannerLease.update({
    where: { id: "scanner" },
    data: { expiresTs: now - 1 },
  });
  assert.equal(await acquireScannerLease(60), true);
  pass("lease kedaluwarsa dapat diambil alih");

  await releaseScannerLease();
  const released = await db.scannerLease.findUnique({ where: { id: "scanner" } });
  assert.ok(released);
  assert.ok(released.expiresTs <= Math.floor(Date.now() / 1000));
  pass("release hanya mengakhiri lease milik owner ini");

  await db.scannerLease.deleteMany({ where: { id: "scanner" } });
  console.log(`\n${passed} test lolos`);
}

main()
  .then(async () => {
    await db.$disconnect().catch(() => {});
  })
  .catch(async (error) => {
    console.error(error);
    await db.$disconnect().catch(() => {});
    process.exit(1);
  });
