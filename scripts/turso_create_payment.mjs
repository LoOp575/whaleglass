// Buat tabel PaymentIntent di Turso (order pembayaran Pro SOL / Solana).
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
)`);
console.log("CREATE TABLE PaymentIntent: OK");
await c.execute(`CREATE INDEX IF NOT EXISTS "PaymentIntent_status_idx" ON "PaymentIntent"("status")`);
await c.execute(`CREATE INDEX IF NOT EXISTS "PaymentIntent_signature_idx" ON "PaymentIntent"("signature")`);
await c.execute(`CREATE INDEX IF NOT EXISTS "PaymentIntent_amountLamports_idx" ON "PaymentIntent"("amountLamports")`);
await c.execute(`CREATE UNIQUE INDEX IF NOT EXISTS "PaymentIntent_pending_amount_uniq" ON "PaymentIntent"("address", "amountLamports") WHERE "status" = 'pending'`);
await c.execute(`CREATE UNIQUE INDEX IF NOT EXISTS "PaymentIntent_signature_uniq" ON "PaymentIntent"("signature") WHERE "signature" <> ''`);
console.log("INDEX status, signature, amountLamports + guard unik pembayaran: OK");

const chk = await c.execute("SELECT COUNT(*) n FROM PaymentIntent");
console.log("Jumlah baris PaymentIntent:", chk.rows[0].n);
c.close();
