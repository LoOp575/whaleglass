// Tambah kolom outcome (cache struk) ke Alert & PumpSignal di Turso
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

for (const t of ["Alert", "PumpSignal"]) {
  try {
    await c.execute(`ALTER TABLE ${t} ADD COLUMN outcome TEXT NOT NULL DEFAULT ''`);
    console.log(`ALTER ${t}: OK (kolom outcome ditambah)`);
  } catch (e) {
    console.log(`ALTER ${t}: ${String(e.message).includes("duplicate") ? "sudah ada" : "ERROR " + e.message}`);
  }
}
const chk = await c.execute("SELECT COUNT(*) n FROM Alert WHERE outcome != ''");
console.log("Alert dgn outcome terisi:", chk.rows[0].n);
