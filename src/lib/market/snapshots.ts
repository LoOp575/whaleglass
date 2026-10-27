import { db } from "@/lib/db";
import { boardRows, store, type Snap } from "./store";

type SnapshotRow = Pick<Snap, "symbol" | "price" | "ch24" | "wl" | "cr" | "gap" | "oi" | "oiChg" | "ts">;

const SELECT = {
  symbol: true,
  price: true,
  ch24: true,
  wl: true,
  cr: true,
  gap: true,
  oi: true,
  oiChg: true,
  ts: true,
} as const;

function toSnap(row: SnapshotRow): Snap {
  return { ...row };
}

async function dbSnapshotsBetween(fromTs: number, toTs: number, order: "asc" | "desc" = "desc", take = 20_000) {
  return db.snapshot.findMany({
    where: { ts: { gte: fromTs, lte: toTs } },
    orderBy: { ts: order },
    take,
    select: SELECT,
  });
}

/** Latest snapshot per symbol from persistent DB plus warmer in-memory rows. */
export async function getLatestSnapshots(now = Math.floor(Date.now() / 1000), windowSec = 12 * 3600) {
  const bySymbol = new Map<string, Snap>();
  let dbOk = false;
  try {
    const rows = await dbSnapshotsBetween(now - windowSec, now, "desc");
    dbOk = true;
    for (const row of rows) if (!bySymbol.has(row.symbol)) bySymbol.set(row.symbol, toSnap(row));
  } catch {
    dbOk = false;
  }
  for (const row of boardRows()) {
    const current = bySymbol.get(row.symbol);
    if (!current || row.ts >= current.ts) bySymbol.set(row.symbol, row);
  }
  return { bySymbol, dbOk };
}

/** Snapshot closest to a target time per symbol (DB-first, memory fills gaps). */
export async function getSnapshotsNear(targetTs: number, toleranceSec = 3 * 3600) {
  const bySymbol = new Map<string, Snap>();
  const bestDiff = new Map<string, number>();
  let dbOk = false;
  const consider = (row: Snap) => {
    const diff = Math.abs(row.ts - targetTs);
    if (diff <= toleranceSec && diff < (bestDiff.get(row.symbol) ?? Infinity)) {
      bestDiff.set(row.symbol, diff);
      bySymbol.set(row.symbol, row);
    }
  };
  try {
    const rows = await dbSnapshotsBetween(targetTs - toleranceSec, targetTs + toleranceSec, "asc");
    dbOk = true;
    for (const row of rows) consider(toSnap(row));
  } catch {
    dbOk = false;
  }
  const st = store();
  for (const rows of st.hist.values()) for (const row of rows) consider(row);
  for (const row of boardRows()) consider(row);
  return { bySymbol, dbOk };
}

export async function getBoardSnapshots(now = Math.floor(Date.now() / 1000)) {
  const [current, ago24] = await Promise.all([
    getLatestSnapshots(now),
    getSnapshotsNear(now - 24 * 3600, 3 * 3600),
  ]);
  return {
    current: current.bySymbol,
    ago24: ago24.bySymbol,
    dbOk: current.dbOk || ago24.dbOk,
  };
}
