// Buat tabel PaymentIntent di Turso (order pembayaran Pro USDT-TRC20).
// Kredensial: TURSO_DATABASE_URL/TURSO_AUTH_TOKEN (polos atau suffix _B64)
// dari process.env atau file .env di cwd — pola sama seperti db.ts.
// Pakai: node scripts/turso_create_payment.mjs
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
  } catch { /* tanpa .env — murni process.env */ }
  return out;
}
const env = loadEnv();
const val = (n) =>
  env[n]?.trim() ||
  (env[`${n}_B64`] ? Buffer.from(env[`${n}_B64`].trim(), "base64").toString("utf8").trim() : undefined);

const url = val("TURSO_DATABASE_URL");
const authToken = val("TURSO_AUTH_TOKEN");
if (!url?.startsWith("libsql://") || !authToken) {
  console.error("FAIL: TURSO_DATABASE_URL/TURSO_AUTH_TOKEN tidak valid");
  process.exit(1);
}
const c = createClient({ url, authToken });

await c.execute(`CREATE TABLE IF NOT EXISTS "PaymentIntent" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "plan" TEXT NOT NULL,
  "amountUsd" REAL NOT NULL,
  "address" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "txid" TEXT NOT NULL DEFAULT '',
  "expiresTs" INTEGER NOT NULL,
  "paidTs" INTEGER,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`);
console.log("CREATE TABLE PaymentIntent: OK");
await c.execute(`CREATE INDEX IF NOT EXISTS "PaymentIntent_status_idx" ON "PaymentIntent"("status")`);
await c.execute(`CREATE INDEX IF NOT EXISTS "PaymentIntent_txid_idx" ON "PaymentIntent"("txid")`);
console.log("INDEX status, txid: OK");

const chk = await c.execute("SELECT COUNT(*) n FROM PaymentIntent");
console.log("Jumlah baris PaymentIntent:", chk.rows[0].n);
c.close();
