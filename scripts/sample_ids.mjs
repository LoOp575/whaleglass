// Ambil contoh id (pump & alert) dari Turso utk uji /api/receipt
import { createClient } from "@libsql/client";
import fs from "node:fs";

const env = Object.fromEntries(
  fs
    .readFileSync("/home/z/my-project/.env", "utf8")
    .split("\n")
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()])
);
const c = createClient({
  url: Buffer.from(env.TURSO_DATABASE_URL_B64, "base64").toString("utf8").trim(),
  authToken: Buffer.from(env.TURSO_AUTH_TOKEN_B64, "base64").toString("utf8").trim(),
});
const p = await c.execute("SELECT id, symbol, price, ts FROM PumpSignal ORDER BY ts DESC LIMIT 2");
console.log("PUMP", JSON.stringify(p.rows));
const a = await c.execute("SELECT id, symbol, price, ts, side FROM Alert WHERE price > 0 ORDER BY ts DESC LIMIT 2");
console.log("ALERT", JSON.stringify(a.rows));
