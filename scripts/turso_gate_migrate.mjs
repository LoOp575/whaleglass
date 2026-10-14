// Task 14 — Pump Gate: lintasan episode catcher & gate harus INDEPENDEN.
// Partial unique index lama (symbol) WHERE state='alive' memblok episode
// gate bila catcher sedang alive utk koin sama (dan sebaliknya) — merusak
// eksperimen (kontrol 3% harus tetap bisa lahir walau gate lahir lebih awal).
// Ganti ke (symbol, source) WHERE state='alive' → maks 1 episode alive per
// (koin, lintasan). Mengikuti pola turso_create_episode.mjs.
import { createClient } from "@libsql/client";
import fs from "node:fs";

const env = Object.fromEntries(
  fs
    .readFileSync("/home/z/my-project/.env", "utf8")
    .split("\n")
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()])
);
const dec = (v) => Buffer.from(v, "base64").toString("utf8").trim();
const url = dec(env.TURSO_DATABASE_URL_B64);
const authToken = dec(env.TURSO_AUTH_TOKEN_B64);
if (!url.startsWith("libsql://") || authToken.length < 50) {
  console.error("FAIL: kredensial tidak valid");
  process.exit(1);
}
console.log("connect: turso (url ok, token len=" + authToken.length + ")");
const c = createClient({ url, authToken });

// 1. Audit kondisi awal
const before = await c.execute(
  `SELECT name, sql FROM sqlite_master WHERE type='index' AND tbl_name='PumpEpisode'`
);
console.log("Index sebelum:", before.rows.map((r) => r.name).join(", "));

// 2. Pastikan kolom source sudah ada (db push Prisma seharusnya sudah)
try {
  await c.execute(`ALTER TABLE "PumpEpisode" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'catcher'`);
  console.log("ADD COLUMN source: OK (db push belum menambahkan)");
} catch (e) {
  console.log("ADD COLUMN source: " + (String(e.message).includes("duplicate") ? "sudah ada" : "SKIP: " + e.message));
}

// 3. Hapus index lama, buat index baru (symbol, source) WHERE alive
await c.execute(`DROP INDEX IF EXISTS "PumpEpisode_symbol_alive_uniq"`);
console.log("DROP index lama: OK");
await c.execute(
  `CREATE UNIQUE INDEX IF NOT EXISTS "PumpEpisode_symbol_source_alive_uniq" ON "PumpEpisode"("symbol", "source") WHERE "state" = 'alive'`
);
console.log("CREATE UNIQUE INDEX (symbol, source) WHERE alive: OK");

// 4. Index pelengkap utk query per-sumber
await c.execute(
  `CREATE INDEX IF NOT EXISTS "PumpEpisode_source_state_idx" ON "PumpEpisode"("source", "state")`
);
console.log("INDEX (source, state): OK");

// 5. Kolom source di PumpSignal (idem)
try {
  await c.execute(`ALTER TABLE "PumpSignal" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'catcher'`);
  console.log("PumpSignal ADD COLUMN source: OK");
} catch (e) {
  console.log("PumpSignal ADD COLUMN source: " + (String(e.message).includes("duplicate") ? "sudah ada" : "SKIP: " + e.message));
}
await c.execute(`CREATE INDEX IF NOT EXISTS "PumpSignal_source_ts_idx" ON "PumpSignal"("source", "ts")`);
console.log("INDEX PumpSignal (source, ts): OK");

// 6. Audit akhir + uji konsistensi: boleh ada 2 episode alive utk koin sama beda sumber
const after = await c.execute(
  `SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='PumpEpisode'`
);
console.log("Index sesudah:", after.rows.map((r) => r.name).join(", "));
const chk = await c.execute(`SELECT COUNT(*) n FROM PumpEpisode`);
console.log("Jumlah baris PumpEpisode:", chk.rows[0].n);
const dupAlive = await c.execute(
  `SELECT symbol, source, COUNT(*) n FROM PumpEpisode WHERE state='alive' GROUP BY symbol, source HAVING n > 1 LIMIT 5`
);
console.log("Pelanggaran uniq (harus kosong):", dupAlive.rows.length ? dupAlive.rows : "bersih ✓");
