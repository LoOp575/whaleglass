import { PrismaClient } from "@prisma/client";
import { PrismaLibSQL } from "@prisma/adapter-libsql";

const url = process.env.TURSO_DATABASE_URL || "file:./db/custom.db";
const config = url.startsWith("libsql://") && process.env.TURSO_AUTH_TOKEN
  ? { url, authToken: process.env.TURSO_AUTH_TOKEN }
  : { url };
const db = new PrismaClient({ adapter: new PrismaLibSQL(config) });

const alerts = await db.alert.findMany({ orderBy: { ts: "desc" }, take: 3 });
console.log("alerts:", alerts.map((a) => `${a.symbol}:${a.type}:${a.usd ?? "-"}`));
const tr = await db.trackEvent.create({
  data: { name: "prisma_adapter_test", meta: "ok", path: "/", ts: Math.floor(Date.now() / 1000) },
});
console.log("created trackEvent:", tr.id);
console.log("snapshot count:", await db.snapshot.count());
console.log("ALL OK");
