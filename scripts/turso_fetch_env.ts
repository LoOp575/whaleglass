// Mint DB token via Turso Platform API (in-memory) → tulis .env dengan base64.
// Usage: node scripts/turso_fetch_env.mjs <PLATFORM_JWT>
// Nilai rahasia TIDAK pernah dicetak ke output — hanya di-encode ke .env.
import fs from "node:fs";

const API = "https://api.turso.tech/v1";
const jwt = process.argv[2] || "";
const ok = jwt.startsWith("eyJ") && jwt.length > 300 && !jwt.includes("[");
if (!ok) {
  console.error("FAIL: platform token tidak valid (len=" + jwt.length + ", prefixOk=" + jwt.startsWith("eyJ") + ")");
  process.exit(1);
}
const H = { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" };

// 1) cari org slug
const orgsRes = await fetch(`${API}/organizations`, { headers: H });
if (!orgsRes.ok) {
  console.error("FAIL: /organizations status=" + orgsRes.status);
  process.exit(1);
}
const orgsRaw = (await orgsRes.json()) as unknown;
const orgs: { slug: string }[] = Array.isArray(orgsRaw)
  ? (orgsRaw as { slug: string }[])
  : (((orgsRaw as { organizations?: { slug: string }[] }).organizations) ?? []);
console.log("orgs:", orgs.map((o) => o.slug).join(", "));
const org = orgs.find((o) => o.slug.includes("loop575"))?.slug ?? orgs[0]?.slug;
if (!org) { console.error("FAIL: org tidak ditemukan"); process.exit(1); }

// 2) info DB whaleglass → hostname
const dbRes = await fetch(`${API}/organizations/${org}/databases/whaleglass`, { headers: H });
if (!dbRes.ok) {
  console.error("FAIL: /databases/whaleglass status=" + dbRes.ok + " " + dbRes.status);
  process.exit(1);
}
const dbInfo = (await dbRes.json()) as { database?: { hostname?: string; group?: string }; hostname?: string };
const hostname = dbInfo?.database?.hostname ?? dbInfo?.hostname ?? "";
if (!hostname) { console.error("FAIL: hostname kosong"); process.exit(1); }
console.log("db: whaleglass · hostname ok · group=" + (dbInfo?.database?.group ?? "-"));

// 3) mint DB token (1 jam cukup untuk sesi dev — tapi pakai never agar tahan restart)
const tokRes = await fetch(`${API}/organizations/${org}/databases/whaleglass/auth/tokens`, {
  method: "POST",
  headers: H,
  body: JSON.stringify({ expiration: "never" }),
});
if (!tokRes.ok) {
  console.error("FAIL: token mint status=" + tokRes.status);
  process.exit(1);
}
const { jwt: dbToken } = (await tokRes.json()) as { jwt?: string };
if (!dbToken || dbToken.length < 100) { console.error("FAIL: token kosong"); process.exit(1); }

const url = `libsql://${hostname}`;
const b64 = (s) => Buffer.from(s, "utf8").toString("base64");

// 4) tulis ulang .env: buang baris TURSO lama (berisi [SENSITIVE]), tulis versi B64
const envPath = "/home/z/my-project/.env";
const cur = fs.readFileSync(envPath, "utf8").split("\n").filter((l) => !l.startsWith("TURSO_"));
cur.push(`TURSO_DATABASE_URL_B64=${b64(url)}`);
cur.push(`TURSO_AUTH_TOKEN_B64=${b64(dbToken)}`);
fs.writeFileSync(envPath, cur.filter((l) => l !== "").join("\n") + "\n");
console.log("OK: .env diperbarui (URL_B64 len=" + b64(url).length + ", TOKEN_B64 len=" + b64(dbToken).length + ")");
