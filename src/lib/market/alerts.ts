/**
 * Alert engine helpers — dipakai scanner (REST snapshot) dan wsfeed
 * (WebSocket trade/likuidasi). Dedupe berlapis: cooldown memori per
 * proses + kolom `dedupe` di SQLite (tahan restart).
 */
import { db } from "@/lib/db";
import { pushAlert, type AlertItem } from "./store";

const g = globalThis as unknown as { __wg_alertCool?: Map<string, number> };

function coolMap(): Map<string, number> {
  if (!g.__wg_alertCool) g.__wg_alertCool = new Map();
  return g.__wg_alertCool;
}

/** Cooldown memori: false jika alert sejenis untuk koin ini baru saja keluar. */
export function memCool(key: string, ms = 4 * 3600_000): boolean {
  const m = coolMap();
  const last = m.get(key) ?? 0;
  if (Date.now() - last < ms) return false;
  m.set(key, Date.now());
  return true;
}

/** Tulis alert ke DB (dengan dedupe) + dorong ke feed memori. */
export async function emitAlert(a: Omit<AlertItem, "id">, dedupe: string): Promise<void> {
  try {
    const dup = await db.alert.findFirst({ where: { dedupe } });
    if (dup) return;
    const row = await db.alert.create({ data: { ...a, dedupe } });
    pushAlert({ ...a, id: row.id });
  } catch {
    pushAlert({ ...a, id: `${a.symbol}-${a.ts}-${Math.random().toString(36).slice(2, 7)}` });
  }
}
