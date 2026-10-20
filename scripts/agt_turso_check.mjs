// Forensik read-only: episode & signal AGT di Turso
import { createClient } from "@libsql/client";
import fs from "node:fs";
const env = Object.fromEntries(
  fs.readFileSync("/home/z/my-project/.env", "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")])
);
const c = createClient({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN });

const eps = await c.execute(`SELECT id, source, alertPrice, base, risePct, state, bornTs, endTs FROM PumpEpisode WHERE symbol='AGTUSDT' ORDER BY bornTs DESC LIMIT 10`);
console.log("=== EPISODE AGT ===");
for (const r of eps.rows) {
  const born = new Date(Number(r.bornTs)*1000).toISOString().slice(5,16).replace("T"," ");
  const end = r.endTs ? new Date(Number(r.endTs)*1000).toISOString().slice(5,16).replace("T"," ") : "-";
  console.log(`${r.source} state=${r.state} alert=${r.alertPrice} base=${r.base} rise@lahir=${r.risePct}% born=${born}UTC end=${end}UTC umur=${Math.round((Number(r.endTs||0)-Number(r.bornTs))/60)}m`);
}
const sig = await c.execute(`SELECT source, risePct, price, low24, ts FROM PumpSignal WHERE symbol='AGTUSDT' ORDER BY ts DESC LIMIT 10`);
console.log("=== SIGNAL AGT ===");
for (const r of sig.rows) {
  const t = new Date(Number(r.ts)*1000).toISOString().slice(5,16).replace("T"," ");
  console.log(`${r.source} rise=${r.risePct}% price=${r.price} low24=${r.low24} @ ${t}UTC`);
}
