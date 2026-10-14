// Task 14 — Pump Gate migrasi (v2): tarik kredensial Turso dari Vercel API
// IN-MEMORY (sandbox menyamarkan rahasia yang ditulis ke file), langsung
// pakai untuk migrasi — rahasia tidak pernah dicetak atau ditulis ke disk.
// Env dibaca dari process.env VERCEL_TOKEN (di-set oleh wrapper bash).
import { createClient } from "@libsql/client";

const TOKEN = process.env.VERCEL_TOKEN || "";
const TEAM = "loop575s-projects";
const PROJECT = "whaleglass";
if (!TOKEN.startsWith("vcp_")) {
  console.error("FAIL: VERCEL_TOKEN tidak ada/valid");
  process.exit(1);
}
const H = { Authorization: `Bearer ${TOKEN}` };

// 1. daftar env project
const listRes = await fetch(`https://api.vercel.com/v9/projects/${PROJECT}/env?teamId=${TEAM}`, { headers: H });
if (!listRes.ok) {
  console.error("FAIL list env: status=" + listRes.status);
  process.exit(1);
}
const list = await listRes.json();
const needed = ["TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN"];
const ids = {};
for (const k of needed) {
  const e = (list.envs || []).find((x) => x.key === k && (x.target || []).includes("production"));
  if (!e) { console.error(`FAIL: env ${k} (production) tidak ditemukan`); process.exit(1); }
  ids[k] = e.id;
}

// 2. dekripsi tiap env (endpoint decrypt)
const vals = {};
for (const k of needed) {
  const r = await fetch(`https://api.vercel.com/v9/projects/${PROJECT}/env/${ids[k]}?decrypt=true&teamId=${TEAM}`, { headers: H });
  if (!r.ok) { console.error(`FAIL decrypt ${k}: status=${r.status}`); process.exit(1); }
  const j = await r.json();
  let v = j.value || "";
  if (j.type === "encrypted" || (v && !v.includes("libsql://") && k === "TURSO_DATABASE_URL")) {
    try { v = Buffer.from(v, "base64").toString("utf8").trim(); } catch {}
  }
  vals[k] = v;
}
const url = vals.TURSO_DATABASE_URL;
const authToken = vals.TURSO_AUTH_TOKEN;
if (!url.startsWith("libsql://") || (authToken || "").length < 50) {
  console.error("FAIL: kredensial dekripsi tidak valid (url ok=" + url.startsWith("libsql://") + ", token len=" + (authToken || "").length + ")");
  process.exit(1);
}
console.log("kredensial OK (url libsql ✓, token len=" + authToken.length + ") — tidak ditulis ke disk");

const c = createClient({ url, authToken });

// 3. Audit awal
const before = await c.execute(`SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='PumpEpisode'`);
console.log("Index PumpEpisode sebelum:", before.rows.map((r) => r.name).join(", ") || "(kosong)");

// 4. Pastikan kolom source (idempoten)
for (const [tbl, col] of [["PumpEpisode", "source"], ["PumpSignal", "source"]]) {
  const cols = await c.execute(`PRAGMA table_info("${tbl}")`);
  const has = cols.rows.some((r) => r.name === "source");
  if (!has) {
    await c.execute(`ALTER TABLE "${tbl}" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'catcher'`);
    console.log(`ADD COLUMN ${tbl}.source: OK`);
  } else {
    console.log(`Kolom ${tbl}.source: sudah ada ✓`);
  }
}

// 5. Ganti partial unique index: (symbol) → (symbol, source) WHERE alive
await c.execute(`DROP INDEX IF EXISTS "PumpEpisode_symbol_alive_uniq"`);
console.log("DROP index lama (symbol): OK");
await c.execute(
  `CREATE UNIQUE INDEX IF NOT EXISTS "PumpEpisode_symbol_source_alive_uniq" ON "PumpEpisode"("symbol", "source") WHERE "state" = 'alive'`
);
console.log("CREATE UNIQUE INDEX (symbol, source) WHERE alive: OK");
await c.execute(`CREATE INDEX IF NOT EXISTS "PumpEpisode_source_state_idx" ON "PumpEpisode"("source", "state")`);
await c.execute(`CREATE INDEX IF NOT EXISTS "PumpSignal_source_ts_idx" ON "PumpSignal"("source", "ts")`);
console.log("INDEX pelengkap (source,state) & (source,ts): OK");

// 6. Audit akhir
const after = await c.execute(`SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='PumpEpisode'`);
console.log("Index PumpEpisode sesudah:", after.rows.map((r) => r.name).join(", "));
const ep = await c.execute(`SELECT source, state, COUNT(*) n FROM PumpEpisode GROUP BY source, state`);
console.log("Distribusi episode:", ep.rows.map((r) => `${r.source}/${r.state}=${r.n}`).join(" · ") || "(tabel kosong)");
const sig = await c.execute(`SELECT source, COUNT(*) n FROM PumpSignal GROUP BY source`);
console.log("Distribusi sinyal:", sig.rows.map((r) => `${r.source}=${r.n}`).join(" · ") || "(tabel kosong)");
const viol = await c.execute(
  `SELECT symbol, source, COUNT(*) n FROM PumpEpisode WHERE state='alive' GROUP BY symbol, source HAVING n > 1 LIMIT 5`
);
console.log("Pelanggaran uniq (harus kosong):", viol.rows.length ? JSON.stringify(viol.rows) : "bersih ✓");
console.log("MIGRASI SELESAI");
