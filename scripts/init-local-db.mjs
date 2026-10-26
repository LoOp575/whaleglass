// Init DB lokal (file SQLite) tanpa prisma schema-engine binary.
//
// Kenapa script ini ada:
// 1. Lingkungan offline/terbatas (binaries.prisma.sh tak terjangkau) tidak bisa
//    menjalankan `prisma db push` — tapi DDL schema ini sederhana & stabil,
//    jadi dibuat langsung via @libsql/client (dependensi yang sudah ada).
// 2. Partial unique index PumpEpisode (anti-duplikat episode ALIVE lintas
//    instance) TIDAK bisa diekspresikan di schema.prisma — di produksi dia
//    dipasang manual ke Turso (scripts/turso_gate_migrate_v2.mjs). Tanpa
//    index ini, bornEpisode() kehilangan guard race-nya. Script ini
//    memasangnya juga, jadi DB lokal = perilaku produksi.
//
// Idempoten (IF NOT EXISTS). Pakai:  node scripts/init-local-db.mjs [path]
// Default path: db/custom.db (relatif root repo, sama seperti fallback db.ts).
import { createClient } from "@libsql/client";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const path = process.argv[2] || "db/custom.db";
mkdirSync(dirname(path), { recursive: true });

const c = createClient({ url: `file:${path}` });

// DDL setara output `prisma db push` untuk prisma/schema.prisma
const DDL = [
  `CREATE TABLE IF NOT EXISTS "Snapshot" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "symbol" TEXT NOT NULL,
    "price" REAL NOT NULL,
    "ch24" REAL NOT NULL,
    "wl" REAL NOT NULL,
    "cr" REAL NOT NULL,
    "gap" REAL NOT NULL,
    "oi" REAL NOT NULL,
    "oiChg" REAL NOT NULL,
    "basis" TEXT NOT NULL DEFAULT 'whales',
    "ts" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS "Snapshot_symbol_ts_idx" ON "Snapshot"("symbol", "ts")`,
  `CREATE INDEX IF NOT EXISTS "Snapshot_ts_idx" ON "Snapshot"("ts")`,

  `CREATE TABLE IF NOT EXISTS "PumpSignal" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "symbol" TEXT NOT NULL,
    "risePct" REAL NOT NULL,
    "price" REAL NOT NULL,
    "low24" REAL NOT NULL,
    "high24" REAL NOT NULL,
    "ts" INTEGER NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'catcher',
    "outcome" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS "PumpSignal_symbol_ts_idx" ON "PumpSignal"("symbol", "ts")`,
  `CREATE INDEX IF NOT EXISTS "PumpSignal_ts_idx" ON "PumpSignal"("ts")`,
  // paritas produksi (turso_gate_migrate_v2.mjs)
  `CREATE INDEX IF NOT EXISTS "PumpSignal_source_ts_idx" ON "PumpSignal"("source", "ts")`,

  `CREATE TABLE IF NOT EXISTS "PumpEpisode" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "symbol" TEXT NOT NULL,
    "alertPrice" REAL NOT NULL,
    "base" REAL NOT NULL,
    "risePct" REAL NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'catcher',
    "state" TEXT NOT NULL DEFAULT 'alive',
    "bornTs" INTEGER NOT NULL,
    "endTs" INTEGER,
    "verifiedThroughTs" INTEGER,
    "signalId" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS "PumpEpisode_symbol_bornTs_idx" ON "PumpEpisode"("symbol", "bornTs")`,
  `CREATE INDEX IF NOT EXISTS "PumpEpisode_state_idx" ON "PumpEpisode"("state")`,
  `CREATE INDEX IF NOT EXISTS "PumpEpisode_source_state_idx" ON "PumpEpisode"("source", "state")`,
  // KRITIS: maks 1 episode ALIVE per (simbol, lintasan). bornEpisode()
  // mengandalkan unique-violation dari index ini untuk anti-race.
  `CREATE UNIQUE INDEX IF NOT EXISTS "PumpEpisode_symbol_source_alive_uniq"
     ON "PumpEpisode"("symbol", "source") WHERE "state" = 'alive'`,

  `CREATE TABLE IF NOT EXISTS "ScannerLease" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "owner" TEXT NOT NULL,
    "expiresTs" INTEGER NOT NULL,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,

  `CREATE TABLE IF NOT EXISTS "TrackEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "meta" TEXT NOT NULL DEFAULT '',
    "path" TEXT NOT NULL DEFAULT '/',
    "ts" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS "TrackEvent_name_idx" ON "TrackEvent"("name")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "TrackEvent_mfi_hourly_uniq"
     ON "TrackEvent"("name", "path") WHERE "name" = 'mfi_shadow' AND "path" LIKE '/mfi/hourly/%'`,

  `CREATE TABLE IF NOT EXISTS "Alert" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "symbol" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "side" TEXT NOT NULL DEFAULT '',
    "usd" REAL,
    "price" REAL NOT NULL DEFAULT 0,
    "dedupe" TEXT NOT NULL DEFAULT '',
    "outcome" TEXT NOT NULL DEFAULT '',
    "ts" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS "Alert_ts_idx" ON "Alert"("ts")`,
  `CREATE INDEX IF NOT EXISTS "Alert_dedupe_idx" ON "Alert"("dedupe")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "Alert_dedupe_uniq"
     ON "Alert"("dedupe") WHERE "dedupe" <> ''`,

  `CREATE TABLE IF NOT EXISTS "PaymentIntent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "plan" TEXT NOT NULL,
    "priceUsd" REAL NOT NULL,
    "solUsdRate" REAL NOT NULL,
    "amountSol" REAL NOT NULL,
    "amountLamports" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "signature" TEXT NOT NULL DEFAULT '',
    "expiresTs" INTEGER NOT NULL,
    "paidTs" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS "PaymentIntent_status_idx" ON "PaymentIntent"("status")`,
  `CREATE INDEX IF NOT EXISTS "PaymentIntent_signature_idx" ON "PaymentIntent"("signature")`,
  `CREATE INDEX IF NOT EXISTS "PaymentIntent_amountLamports_idx" ON "PaymentIntent"("amountLamports")`,
  // Guard atomik pembayaran: amount unik hanya selama pending; signature
  // non-kosong hanya boleh dipakai sekali.
  `CREATE UNIQUE INDEX IF NOT EXISTS "PaymentIntent_pending_amount_uniq"
     ON "PaymentIntent"("address", "amountLamports") WHERE "status" = 'pending'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "PaymentIntent_signature_uniq"
     ON "PaymentIntent"("signature") WHERE "signature" <> ''`,
];

for (const sql of DDL) await c.execute(sql);

// DB lokal yang dibuat sebelum checkpoint episode persisten ditambahkan:
// CREATE TABLE IF NOT EXISTS tidak menambah kolom ke tabel lama.
const episodeColumns = await c.execute(`PRAGMA table_info("PumpEpisode")`);
if (!episodeColumns.rows.some((r) => r.name === "verifiedThroughTs")) {
  await c.execute(`ALTER TABLE "PumpEpisode" ADD COLUMN "verifiedThroughTs" INTEGER`);
}

const tables = await c.execute(
  `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
);
console.log(`OK ${path} — tabel: ${tables.rows.map((r) => r.name).join(", ")}`);
c.close();
