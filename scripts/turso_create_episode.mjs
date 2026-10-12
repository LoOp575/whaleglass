// Task 10 — Episode Lifecycle: buat tabel PumpEpisode di Turso.
// Mengikuti pola turso_alter_outcome.mjs: kredensial B64 dari .env.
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

await c.execute(`CREATE TABLE IF NOT EXISTS "PumpEpisode" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "symbol" TEXT NOT NULL,
  "alertPrice" REAL NOT NULL,
  "base" REAL NOT NULL,
  "risePct" REAL NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'alive',
  "bornTs" INTEGER NOT NULL,
  "endTs" INTEGER,
  "signalId" TEXT NOT NULL DEFAULT '',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`);
console.log("CREATE TABLE PumpEpisode: OK");

// partial unique index: maks 1 episode ALIVE per simbol (anti race lintas instance)
try {
  await c.execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS "PumpEpisode_symbol_alive_uniq" ON "PumpEpisode"("symbol") WHERE "state" = 'alive'`
  );
  console.log("UNIQUE INDEX (symbol) WHERE alive: OK");
} catch (e) {
  console.log("UNIQUE INDEX: " + e.message);
}

await c.execute(
  `CREATE INDEX IF NOT EXISTS "PumpEpisode_symbol_bornTs_idx" ON "PumpEpisode"("symbol", "bornTs")`
);
await c.execute(`CREATE INDEX IF NOT EXISTS "PumpEpisode_state_idx" ON "PumpEpisode"("state")`);
console.log("INDEX symbol+bornTs, state: OK");

const chk = await c.execute("SELECT COUNT(*) n FROM PumpEpisode");
console.log("Jumlah baris PumpEpisode:", chk.rows[0].n);

// konteks: seberapa banyak duplikat pra-lifecycle di PumpSignal 48 jam
const dup = await c.execute(
  `SELECT symbol, COUNT(*) n FROM PumpSignal WHERE ts >= (strftime('%s','now') - 172800) GROUP BY symbol HAVING n > 1 ORDER BY n DESC LIMIT 5`
);
console.log("Simbol dgn sinyal ganda pra-lifecycle (48j):", dup.rows.length ? dup.rows : "tidak ada");
