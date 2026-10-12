import { createClient } from "@libsql/client";

const url = process.env.TURSO_DATABASE_URL;
const token = process.env.TURSO_AUTH_TOKEN;
console.log("url:", url);
if (!url) { console.error("TURSO_DATABASE_URL missing"); process.exit(1); }

const client = createClient(url.startsWith("libsql://") && token ? { url, authToken: token } : { url });

const r = await client.execute("SELECT COUNT(*) AS n FROM Snapshot");
console.log("snapshot count:", r.rows[0]);

const ins = await client.execute({
  sql: "INSERT INTO TrackEvent (id, name, meta, path, ts, createdAt) VALUES (?, ?, ?, ?, ?, ?)",
  args: ["test-" + Date.now(), "diag", "adapter-test", "/", Math.floor(Date.now() / 1000), new Date().toISOString()],
});
console.log("insert rowsAffected:", ins.rowsAffected);

const r2 = await client.execute("SELECT name FROM TrackEvent ORDER BY ts DESC LIMIT 1");
console.log("last track:", r2.rows[0]);
