import type { ReceiptData } from "./receipt";

/**
 * Parser struk — sengaja dipisah dari `receipt.ts` supaya modul yang memakainya
 * (mis. audit akurasi) tidak ikut menarik Prisma & DB hanya untuk membaca JSON.
 * Isi cache `outcome` adalah JSON ReceiptData, atau `{ err: 1 }` bila kline
 * gagal diambil pada saat itu.
 */

export interface OutcomeLike {
  err?: number;
  computedAt?: number;
  status?: string;
}

export function parseOutcome(json: string): (ReceiptData & OutcomeLike) | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json) as ReceiptData & OutcomeLike;
    if (v.err) return v; // penanda gagal permanen
    if (!v.series || !v.refPrice || !v.computedAt) return null;
    return v;
  } catch {
    return null;
  }
}

export function isErr(v: OutcomeLike | null): boolean {
  return !!v && !!v.err;
}
