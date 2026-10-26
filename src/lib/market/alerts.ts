/**
 * Alert engine helpers — dipakai scanner (REST snapshot) dan wsfeed
 * (WebSocket trade/likuidasi). Dedupe berlapis: cooldown memori per
 * proses + kolom `dedupe` di SQLite (tahan restart).
 */
import { db } from "@/lib/db";
import { isUniqueViolation } from "./payment-db";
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

export interface EmitAlertOptions {
  /**
   * Cooldown global berbasis DB untuk tipe+side yang sama. Scanner memakai
   * 4 jam (sama seperti cooldown memori historis); stream print/likuidasi
   * memakai 0 karena setiap event pasar memang boleh berulang dan hanya
   * dedupe exact yang ditolak.
   */
  cooldownSec?: number;
}

/** Tulis alert ke DB (dengan dedupe) + dorong ke feed memori. */
export async function emitAlert(
  a: Omit<AlertItem, "id">,
  dedupe: string,
  options: EmitAlertOptions = {}
): Promise<void> {
  try {
    const exact = await db.alert.findFirst({
      where: { dedupe },
      select: { id: true },
    });
    if (exact) return;

    const cooldownSec = options.cooldownSec ?? 4 * 3600;
    if (cooldownSec > 0) {
      const recent = await db.alert.findFirst({
        where: {
          symbol: a.symbol,
          type: a.type,
          side: a.side,
          ts: { gt: a.ts - cooldownSec, lt: a.ts + cooldownSec },
        },
        select: { id: true },
      });
      if (recent) return;
    }

    const row = await db.alert.create({ data: { ...a, dedupe } });
    pushAlert({ ...a, id: row.id });
  } catch (error) {
    // Partial unique index menangkap balapan dua instance yang sama-sama
    // lolos pre-check. Itu duplikat sah untuk dibuang, bukan DB down.
    if (isUniqueViolation(error)) return;
    pushAlert({ ...a, id: `${a.symbol}-${a.ts}-${Math.random().toString(36).slice(2, 7)}` });
  }
}
