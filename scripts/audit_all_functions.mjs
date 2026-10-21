// AUDIT READ-ONLY WhaleGlass — semua fungsi dicek via data (SELECT saja, NOL tulis)
// Verifikasi: index unik, cooldown, eliminasi close-based, umur episode alive,
// MFI shadow coverage, liveness scanner, backfill struk.
import { createClient } from "@libsql/client";
import fs from "node:fs";

const env = Object.fromEntries(
  fs.readFileSync("/home/z/my-project/.env", "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")])
);
const c = createClient({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN });
const now = Math.floor(Date.now() / 1000);
const V2 = 1792502639; // RULES_V2_TS
const H = (s) => new Date(s * 1000).toISOString().slice(5, 16).replace("T", " ") + " UTC";

const q = async (sql, args) => (await c.execute({ sql, args })).rows;

// ---------- 1. Index unik anti-duplikat ----------
console.log("=== 1. INDEX PUMP_EPISODE (sqlite_master) ===");
const idx = await q(`SELECT name, sql FROM sqlite_master WHERE type='index' AND tbl_name='PumpEpisode'`);
for (const r of idx) console.log(`- ${r.name}: ${String(r.sql || "").includes("WHERE") ? "PARTIAL " : ""}${r.sql || "(auto)"}`.slice(0, 160));

// ---------- 2. Ringkasan episode ----------
console.log("\n=== 2. EPISODE TOTAL & v2 WINDOW ===");
const byState = await q(`SELECT source, state, COUNT(*) n FROM PumpEpisode GROUP BY source, state ORDER BY source, state`);
for (const r of byState) console.log(`- ${r.source} / ${r.state}: ${r.n}`);
const v2 = await q(`SELECT source, state, COUNT(*) n FROM PumpEpisode WHERE bornTs >= ? GROUP BY source, state ORDER BY source, state`, [V2]);
console.log(`(v2 window, lahir >= ${H(V2)}):`);
for (const r of v2) console.log(`- ${r.source} / ${r.state}: ${r.n}`);

// ---------- 3. Episode ALIVE: umur ----------
console.log("\n=== 3. EPISODE ALIVE — UMUR (red flag: >= 24 jam harusnya survived) ===");
const alive = await q(`SELECT symbol, source, alertPrice, bornTs FROM PumpEpisode WHERE state='alive' ORDER BY bornTs ASC`);
const ages = alive.map((r) => now - Number(r.bornTs));
const old = alive.filter((r) => now - Number(r.bornTs) >= 86400);
console.log(`total alive: ${alive.length} | termuda: ${(Math.min(...ages) / 60).toFixed(0)}m | tertua: ${(Math.max(...ages) / 3600).toFixed(1)}j`);
console.log(`alive >= 24 jam (HARUSNYA 0 — red flag kalau ada): ${old.length}`);
for (const r of old.slice(0, 5)) console.log(`  !! ${r.symbol}/${r.source} lahir ${H(r.bornTs)} umur ${(now - Number(r.bornTs)) / 3600 | 0}j`);

// ---------- 4. Cooldown 60 menit: cek pelanggaran ----------
console.log("\n=== 4. COOLDOWN 60m — PELANGGARAN (episode v2 berurutan (symbol,source) lahir < 60m) ===");
const seq = await q(`SELECT symbol, source, bornTs, state FROM PumpEpisode WHERE bornTs >= ? ORDER BY symbol, source, bornTs`, [V2]);
const seen = new Map();
let viol = 0, pairs = 0;
for (const r of seq) {
  const k = `${r.symbol}|${r.source}`;
  if (seen.has(k)) {
    pairs++;
    const gap = Number(r.bornTs) - seen.get(k);
    if (gap < 3600) { viol++; console.log(`  !! ${k} gap ${gap / 60 | 0}m (${H(seen.get(k))} -> ${H(r.bornTs)})`); }
  }
  seen.set(k, Number(r.bornTs));
}
console.log(`pasangan multi-episode: ${pairs} | pelanggaran cooldown: ${viol} (harus 0)`);

// ---------- 5. Re-entry nyata (bukti tiket balik jalan) ----------
console.log("\n=== 5. RE-ENTRY — pasangan dgn >1 episode v2 ===");
const multi = await q(`SELECT symbol, source, COUNT(*) n, MIN(bornTs) first, MAX(bornTs) last FROM PumpEpisode WHERE bornTs >= ? GROUP BY symbol, source HAVING n > 1 ORDER BY n DESC LIMIT 8`, [V2]);
for (const r of multi) console.log(`- ${r.symbol}/${r.source}: ${r.n}x (${H(r.first)} -> ${H(r.last)})`);

// ---------- 6. Eliminated v2: verifikasi harga vs ambang ----------
console.log("\n=== 6. ELIMINATED v2 — verifikasi close < alert*0.95 via kline Binance ===");
const elims = await q(`SELECT symbol, source, alertPrice, bornTs, endTs FROM PumpEpisode WHERE state='eliminated' AND bornTs >= ? ORDER BY endTs DESC LIMIT 5`, [V2]);
for (const r of elims) {
  const thr = Number(r.alertPrice) * 0.95;
  let verdict = "n/a";
  try {
    const res = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${r.symbol}&interval=1m&endTime=${Number(r.endTs) * 1000}&limit=3`);
    if (res.ok) {
      const kl = await res.json();
      const closed = kl.length >= 2 ? kl[kl.length - 2] : null; // candle tutup terakhir sblm endTs
      if (closed) verdict = `close=${closed[4]} vs thr=${thr.toFixed(6)} -> ${Number(closed[4]) < thr ? "SAH (di bawah ambang)" : "DI ATAS AMBANG (fallback dua-tick?)"}`;
    } else verdict = `kline HTTP ${res.status}`;
  } catch (e) { verdict = "kline gagal"; }
  console.log(`- ${r.symbol}/${r.source} elim @ ${H(r.endTs)} (umur ${((Number(r.endTs) - Number(r.bornTs)) / 60) | 0}m): ${verdict}`);
}

// ---------- 7. MFI shadow coverage ----------
console.log("\n=== 7. MFI SHADOW (TrackEvent mfi_shadow) ===");
const phases = await q(`SELECT json_extract(meta,'$.p') fase, COUNT(*) n FROM TrackEvent WHERE name='mfi_shadow' GROUP BY fase`);
for (const r of phases) console.log(`- fase ${r.fase}: ${r.n}`);
const bornNull = await q(`SELECT COUNT(*) n FROM TrackEvent WHERE name='mfi_shadow' AND json_extract(meta,'$.p')='born' AND json_extract(meta,'$.mfi') IS NULL`);
const bornTot = await q(`SELECT COUNT(*) n FROM TrackEvent WHERE name='mfi_shadow' AND json_extract(meta,'$.p')='born'`);
if (Number(bornTot[0].n)) console.log(`- fase born: MFI null ${bornNull[0].n}/${bornTot[0].n} (${(100 * Number(bornNull[0].n) / Number(bornTot[0].n)).toFixed(0)}% gagal hitung)`);
const hourlyDist = await q(`SELECT symbol, COUNT(*) n FROM TrackEvent WHERE name='mfi_shadow' AND json_extract(meta,'$.p')='hourly' GROUP BY symbol ORDER BY n DESC LIMIT 5`);
if (hourlyDist.length) console.log(`- hourly teratas: ${hourlyDist.map((r) => `${r.symbol}=${r.n}`).join(", ")}`);

// ---------- 8. Liveness scanner ----------
console.log("\n=== 8. LIVENESS ===");
const lastSnap = await q(`SELECT MAX(ts) m, COUNT(*) n FROM Snapshot WHERE ts >= ?`, [now - 3600]);
console.log(`- Snapshot 1 jam terakhir: ${lastSnap[0].n} baris | terakhir: ${lastSnap[0].m ? H(Number(lastSnap[0].m)) : "TIDAK ADA"} (${lastSnap[0].m ? ((now - Number(lastSnap[0].m)) / 60).toFixed(1) + "m lalu" : "-"})`);
const lastSig = await q(`SELECT MAX(ts) m, COUNT(*) n FROM PumpSignal WHERE ts >= ?`, [now - 48 * 3600]);
console.log(`- PumpSignal 48 jam: ${lastSig[0].n} | terbaru: ${lastSig[0].m ? H(Number(lastSig[0].m)) : "-"} (${lastSig[0].m ? ((now - Number(lastSig[0].m)) / 60).toFixed(1) + "m lalu" : "-"})`);
const lastShadow = await q(`SELECT MAX(ts) m FROM TrackEvent WHERE name='mfi_shadow'`);
console.log(`- mfi_shadow terakhir: ${lastShadow[0].m ? H(Number(lastShadow[0].m)) : "-"} (${lastShadow[0].m ? ((now - Number(lastShadow[0].m)) / 60).toFixed(1) + "m lalu" : "-"})`);
const lastAlert = await q(`SELECT type, MAX(ts) m, COUNT(*) n FROM Alert WHERE ts >= ? GROUP BY type`, [now - 48 * 3600]);
console.log(`- Alert 48 jam: ${lastAlert.length ? lastAlert.map((r) => `${r.type}=${r.n}`).join(", ") : "TIDAK ADA"}`);

// ---------- 9. Backfill struk (receipt) ----------
console.log("\n=== 9. BACKFILL STRUK PumpSignal.outcome ===");
const rec = await q(`SELECT COUNT(*) n FROM PumpSignal WHERE ts >= ? AND outcome != ''`, [now - 48 * 3600]);
const recT = await q(`SELECT COUNT(*) n FROM PumpSignal WHERE ts >= ?`, [now - 48 * 3600]);
console.log(`- outcome terisi: ${rec[0].n}/${recT[0].n} (${recT[0].n ? (100 * Number(rec[0].n) / Number(recT[0].n)).toFixed(0) : 0}%)`);

// ---------- 10. Sinyal tanpa episode (pra-lifecycle) ----------
console.log("\n=== 10. SINYAL 48j TANPA EPISODE (orphan) ===");
const orph = await q(`SELECT s.source, COUNT(*) n FROM PumpSignal s LEFT JOIN PumpEpisode e ON e.signalId = s.id WHERE s.ts >= ? AND e.id IS NULL GROUP BY s.source`, [now - 48 * 3600]);
for (const r of orph) console.log(`- ${r.source}: ${r.n} sinyal tanpa episode`);

console.log("\n=== AUDIT DB SELESAI (read-only) ===");
