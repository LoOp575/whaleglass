// Verifikasi koneksi Turso: hitung rows per tabel + event probe terbaru
import { createClient } from "@libsql/client";
import fs from "node:fs";

const env = Object.fromEntries(
  fs
    .readFileSync("/home/z/my-project/.env", "utf8")
    .split("\n")
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")])
);

const c = createClient({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN });

for (const t of ["Snapshot", "PumpSignal", "Alert", "TrackEvent"]) {
  const r = await c.execute(`SELECT COUNT(*) as n FROM ${t}`);
  console.log(t, r.rows[0].n);
}
const probe = await c.execute(`SELECT name, meta, ts FROM TrackEvent ORDER BY createdAt DESC LIMIT 2`);
console.log("latest:", JSON.stringify(probe.rows));
