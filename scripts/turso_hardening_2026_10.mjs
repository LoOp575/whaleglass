// Migrasi hardening Oktober 2026 untuk Turso/libSQL atau SQLite lokal.
//
// Tujuan:
// - satu amount lamports hanya untuk satu PaymentIntent pending per alamat
// - satu signature Solana hanya untuk satu order
// - satu dedupe Alert hanya untuk satu baris
// - satu bucket shadow MFI hourly hanya untuk satu episode
//
// Default AMAN: bila duplikat ditemukan, script berhenti dan hanya melapor.
// Opsi eksplisit:
//   --dedupe-alerts          hapus Alert duplikat, simpan baris paling awal
//   --dedupe-mfi-hourly      hapus shadow MFI hourly duplikat per episode/jam
//   --expire-duplicate-orders
//                            kedaluwarsakan order pending duplikat, simpan
//                            order terbaru untuk amount yang sama
// Duplikat signature pembayaran TIDAK pernah diubah otomatis karena itu
// membutuhkan keputusan finansial/manual.
//
// Turso:  TURSO_DATABASE_URL=... TURSO_AUTH_TOKEN=... node scripts/turso_hardening_2026_10.mjs
// Lokal:  node scripts/turso_hardening_2026_10.mjs --file db/custom.db
import { createClient } from "@libsql/client";
import fs from "node:fs";

function loadEnv() {
  const out = { ...process.env };
  try {
    for (const line of fs.readFileSync(".env", "utf8").split("\n")) {
      const i = line.indexOf("=");
      if (i > 0 && !line.startsWith("#")) {
        const k = line.slice(0, i).trim();
        if (!(k in out)) out[k] = line.slice(i + 1).trim().replace(/^"|"$/g, "");
      }
    }
  } catch {
    /* process.env saja */
  }
  return out;
}

const env = loadEnv();
const val = (name) =>
  env[name]?.trim() ||
  (env[`${name}_B64`]
    ? Buffer.from(env[`${name}_B64`].trim(), "base64").toString("utf8").trim()
    : undefined);

const args = new Set(process.argv.slice(2));
const fileArgIndex = process.argv.indexOf("--file");
const filePath = fileArgIndex >= 0 ? process.argv[fileArgIndex + 1] : null;

let client;
if (filePath) {
  client = createClient({ url: `file:${filePath}` });
  console.log(`Target: file lokal ${filePath}`);
} else {
  const url = val("TURSO_DATABASE_URL");
  const authToken = val("TURSO_AUTH_TOKEN");
  if (!url?.startsWith("libsql://") || !authToken) {
    console.error("FAIL: set TURSO_DATABASE_URL/TURSO_AUTH_TOKEN atau pakai --file <path>");
    process.exit(1);
  }
  client = createClient({ url, authToken });
  console.log("Target: Turso/libSQL dari environment");
}

async function scalar(sql) {
  const result = await client.execute(sql);
  return Number(result.rows[0]?.n ?? 0);
}

async function duplicateCounts() {
  return {
    pendingAmountGroups: await scalar(`
      SELECT COUNT(*) AS n FROM (
        SELECT "address", "amountLamports"
        FROM "PaymentIntent"
        WHERE "status" = 'pending'
        GROUP BY "address", "amountLamports"
        HAVING COUNT(*) > 1
      )`),
    signatureGroups: await scalar(`
      SELECT COUNT(*) AS n FROM (
        SELECT "signature"
        FROM "PaymentIntent"
        WHERE "signature" <> ''
        GROUP BY "signature"
        HAVING COUNT(*) > 1
      )`),
    alertDedupeGroups: await scalar(`
      SELECT COUNT(*) AS n FROM (
        SELECT "dedupe"
        FROM "Alert"
        WHERE "dedupe" <> ''
        GROUP BY "dedupe"
        HAVING COUNT(*) > 1
      )`),
    mfiHourlyGroups: await scalar(`
      SELECT COUNT(*) AS n FROM (
        SELECT "name", "path"
        FROM "TrackEvent"
        WHERE "name" = 'mfi_shadow' AND "path" LIKE '/mfi/hourly/%'
        GROUP BY "name", "path"
        HAVING COUNT(*) > 1
      )`),
  };
}

let counts = await duplicateCounts();
console.log("Preflight duplikat:", counts);

if (counts.alertDedupeGroups > 0 && args.has("--dedupe-alerts")) {
  const result = await client.execute(`
    DELETE FROM "Alert"
    WHERE "dedupe" <> ''
      AND rowid NOT IN (
        SELECT MIN(rowid) FROM "Alert" WHERE "dedupe" <> '' GROUP BY "dedupe"
      )`);
  console.log(`Alert duplikat dihapus: ${result.rowsAffected}`);
  counts = await duplicateCounts();
}

if (counts.mfiHourlyGroups > 0 && args.has("--dedupe-mfi-hourly")) {
  const result = await client.execute(`
    DELETE FROM "TrackEvent"
    WHERE "name" = 'mfi_shadow'
      AND "path" LIKE '/mfi/hourly/%'
      AND rowid NOT IN (
        SELECT MIN(rowid)
        FROM "TrackEvent"
        WHERE "name" = 'mfi_shadow' AND "path" LIKE '/mfi/hourly/%'
        GROUP BY "name", "path"
      )`);
  console.log(`Shadow MFI hourly duplikat dihapus: ${result.rowsAffected}`);
  counts = await duplicateCounts();
}

if (counts.pendingAmountGroups > 0 && args.has("--expire-duplicate-orders")) {
  const result = await client.execute(`
    UPDATE "PaymentIntent"
    SET "status" = 'expired'
    WHERE "status" = 'pending'
      AND rowid NOT IN (
        SELECT MAX(rowid)
        FROM "PaymentIntent"
        WHERE "status" = 'pending'
        GROUP BY "address", "amountLamports"
      )`);
  console.log(`Order pending duplikat dikedaluwarsakan: ${result.rowsAffected}`);
  counts = await duplicateCounts();
}

const blockers = [];
if (counts.pendingAmountGroups > 0) blockers.push("amount pending duplikat");
if (counts.signatureGroups > 0) blockers.push("signature pembayaran duplikat (wajib audit manual)");
if (counts.alertDedupeGroups > 0) blockers.push("dedupe Alert duplikat");
if (counts.mfiHourlyGroups > 0) blockers.push("shadow MFI hourly duplikat");

if (blockers.length) {
  console.error(`STOP: index belum dipasang karena ${blockers.join(", ")}.`);
  console.error("Jalankan ulang dengan opsi eksplisit yang sesuai setelah meninjau data.");
  client.close();
  process.exit(2);
}

await client.execute(`
  CREATE UNIQUE INDEX IF NOT EXISTS "PaymentIntent_pending_amount_uniq"
  ON "PaymentIntent"("address", "amountLamports")
  WHERE "status" = 'pending'`);
await client.execute(`
  CREATE UNIQUE INDEX IF NOT EXISTS "PaymentIntent_signature_uniq"
  ON "PaymentIntent"("signature")
  WHERE "signature" <> ''`);
await client.execute(`
  CREATE UNIQUE INDEX IF NOT EXISTS "Alert_dedupe_uniq"
  ON "Alert"("dedupe")
  WHERE "dedupe" <> ''`);
await client.execute(`
  CREATE UNIQUE INDEX IF NOT EXISTS "TrackEvent_mfi_hourly_uniq"
  ON "TrackEvent"("name", "path")
  WHERE "name" = 'mfi_shadow' AND "path" LIKE '/mfi/hourly/%'`);

// Fondasi reliabilitas scanner: lease singleton lintas instance dan
// checkpoint rekonstruksi episode yang bertahan melewati cold start.
await client.execute(`
  CREATE TABLE IF NOT EXISTS "ScannerLease" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "owner" TEXT NOT NULL,
    "expiresTs" INTEGER NOT NULL,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
const episodeColumns = await client.execute(`PRAGMA table_info("PumpEpisode")`);
if (!episodeColumns.rows.some((r) => r.name === "verifiedThroughTs")) {
  await client.execute(`ALTER TABLE "PumpEpisode" ADD COLUMN "verifiedThroughTs" INTEGER`);
  console.log("Kolom PumpEpisode.verifiedThroughTs ditambahkan");
}

const indexes = await client.execute(`
  SELECT name FROM sqlite_master
  WHERE type = 'index'
    AND name IN (
      'PaymentIntent_pending_amount_uniq',
      'PaymentIntent_signature_uniq',
      'Alert_dedupe_uniq',
      'TrackEvent_mfi_hourly_uniq'
    )
  ORDER BY name`);
console.log("Index aktif:", indexes.rows.map((r) => r.name).join(", "));
const scannerObjects = await client.execute(`
  SELECT name FROM sqlite_master
  WHERE type = 'table' AND name = 'ScannerLease'`);
const episodeColumnsAfter = await client.execute(`PRAGMA table_info("PumpEpisode")`);
console.log(
  "ScannerLease:",
  scannerObjects.rows.length ? "ada" : "tidak ada",
  "· PumpEpisode.verifiedThroughTs:",
  episodeColumnsAfter.rows.some((r) => r.name === "verifiedThroughTs") ? "ada" : "tidak ada"
);
console.log("OK: migrasi hardening selesai");
client.close();
