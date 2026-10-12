// Task 10 — Uji transisi Episode Lifecycle di DB (Turso):
//   1. Seed episode "bakal eliminated"  : alive, alertPrice = live×1.02, bornTs = now
//   2. Seed episode "bakal survived"    : alive, bornTs = now − 4.1 jam
//   3. Tunggu tick scanner (lifecycleStep mengevaluasi)
//   4. Cek state di DB + /api/pump (mayat hidden, badge survived)
//   5. --clean : hapus episode uji (feed kembali seperti semula)
// Mode: node scripts/test_episode_lifecycle.mjs seed|check|clean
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
const c = createClient({ url: dec(env.TURSO_DATABASE_URL_B64), authToken: dec(env.TURSO_AUTH_TOKEN_B64) });
const mode = process.argv[2] || "seed";
const now = Math.floor(Date.now() / 1000);

if (mode === "seed") {
  // dua sinyal feed terbaru sebagai inang
  const sigs = await c.execute(
    "SELECT id, symbol, price, low24 FROM PumpSignal ORDER BY ts DESC LIMIT 2"
  );
  const host1 = sigs.rows[0]; // eliminasi
  const host2 = sigs.rows[1]; // survived
  const live = JSON.parse(Buffer.from(await (await fetch("https://fapi.binance.com/fapi/v1/ticker/price?symbol=" + host1.symbol)).arrayBuffer()).toString());
  const liveP = Number(live.price);
  const alertFake = Math.round(liveP * 1.02 * 10000) / 10000; // live akan < alert×0.995
  await c.execute({
    sql: `INSERT INTO PumpEpisode (id, symbol, alertPrice, base, risePct, state, bornTs, endTs, signalId, createdAt)
          VALUES (lower(hex(randomblob(16))), ?, ?, ?, 4.2, 'alive', ?, NULL, ?, datetime('now'))`,
    args: [host1.symbol, alertFake, Number(host1.low24), now, String(host1.id)],
  });
  await c.execute({
    sql: `INSERT INTO PumpEpisode (id, symbol, alertPrice, base, risePct, state, bornTs, endTs, signalId, createdAt)
          VALUES (lower(hex(randomblob(16))), ?, ?, ?, 3.5, 'alive', ?, NULL, ?, datetime('now'))`,
    args: [host2.symbol, Number(host2.price), Number(host2.low24), now - 14760, String(host2.id)], // 4.1 jam lalu
  });
  console.log("SEED OK:");
  console.log(`  eliminasi : ${host1.symbol} alertFake=${alertFake} (live=${liveP}) signal=${host1.id}`);
  console.log(`  survived  : ${host2.symbol} bornTs=${now - 14760} (umur 4.1j) signal=${host2.id}`);
} else if (mode === "check") {
  const rows = await c.execute(
    "SELECT symbol, state, alertPrice, bornTs, endTs, signalId FROM PumpEpisode ORDER BY bornTs DESC LIMIT 10"
  );
  console.log("PumpEpisode teratas:");
  for (const r of rows.rows)
    console.log(`  ${r.symbol} ${r.state} alert=${r.alertPrice} born=${r.bornTs} end=${r.endTs}`);
} else if (mode === "clean") {
  const del = await c.execute(
    "DELETE FROM PumpEpisode WHERE risePct IN (4.2, 3.5) AND base IN (SELECT low24 FROM PumpSignal)"
  );
  console.log("CLEAN:", del.rowsAffected, "episode uji dihapus");
}
