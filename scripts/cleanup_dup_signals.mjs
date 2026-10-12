// Task 10 — Bersihkan duplikat pra-lifecycle di PumpSignal (Turso).
// Epidemi lama: tiap cold start re-deteksi → sinyal dobel (AVAX 59 row!).
// Strategi: simulasi dedupe 4 jam yang seharusnya — per simbol urut ASC,
// simpan baris pertama, lalu hanya yang ≥4 jam dari baris tersimpan
// terakhir. Sisanya dihapus (struk milik baris tersimpan di-backfill ulang).
// Aman: tabel PumpEpisode masih kosong (tak ada signalId yang tergap).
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
const c = createClient({ url, authToken });
console.log("connect: turso OK");

const DRY = !process.argv.includes("--apply");
const since = Math.floor(Date.now() / 1000) - 7 * 24 * 3600;

const res = await c.execute({
  sql: "SELECT id, symbol, ts FROM PumpSignal WHERE ts >= ? ORDER BY symbol ASC, ts ASC",
  args: [since],
});
console.log("Baris PumpSignal 7 hari:", res.rows.length);

const GAP = 4 * 3600;
const keep = [];
const del = [];
let lastSym = "";
let lastKeptTs = 0;
for (const r of res.rows) {
  const sym = String(r.symbol);
  const ts = Number(r.ts);
  if (sym !== lastSym) {
    lastSym = sym;
    lastKeptTs = ts;
    keep.push(r);
    continue;
  }
  if (ts - lastKeptTs >= GAP) {
    lastKeptTs = ts;
    keep.push(r);
  } else {
    del.push(r);
  }
}
console.log(`Simulasi: simpan ${keep.length}, hapus ${del.length} duplikat`);
const bySym = {};
for (const r of del) bySym[String(r.symbol)] = (bySym[String(r.symbol)] ?? 0) + 1;
const top = Object.entries(bySym).sort((a, b) => b[1] - a[1]).slice(0, 5);
console.log("Terbanyak:", top.map(([s, n]) => `${s}:${n}`).join(" · "));

if (DRY) {
  console.log("DRY RUN — jalankan ulang dengan --apply untuk eksekusi");
  process.exit(0);
}

// hapus bertahap (batch IN) supaya aman
const ids = del.map((r) => String(r.id));
let done = 0;
for (let i = 0; i < ids.length; i += 50) {
  const batch = ids.slice(i, i + 50);
  const ph = batch.map(() => "?").join(",");
  await c.execute({ sql: `DELETE FROM PumpSignal WHERE id IN (${ph})`, args: batch });
  done += batch.length;
  process.stdout.write(`\rDeleted ${done}/${ids.length}`);
}
console.log("");

const chk = await c.execute(
  `SELECT COUNT(*) n FROM PumpSignal WHERE ts >= ${since}`
);
console.log("Sisa PumpSignal 7 hari:", chk.rows[0].n);
