import { db } from "@/lib/db";

/**
 * Guard integritas PaymentIntent yang tidak dapat diekspresikan penuh di
 * Prisma schema untuk SQLite/libSQL:
 * - satu jumlah lamports hanya boleh dimiliki satu order PENDING per alamat;
 * - satu signature Solana hanya boleh dipakai satu order.
 *
 * Index dibuat idempoten dari route pembayaran. Jika data lama sudah
 * memiliki duplikat, pembuatan index gagal secara sengaja dan dicatat;
 * aplikasi tetap memakai pre-check aplikasi sampai migrasi manual
 * (scripts/turso_hardening_2026_10.mjs) membersihkannya. Kegagalan dicoba
 * lagi setelah jeda, bukan pada setiap polling.
 */
const g = globalThis as unknown as {
  __wg_paymentGuards?: { ready: boolean; attemptedAt: number; promise?: Promise<boolean> };
};

const RETRY_MS = 10 * 60_000;

export function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: unknown; message?: unknown } | null;
  return (
    e?.code === "P2002" ||
    (typeof e?.message === "string" &&
      /unique constraint|UNIQUE constraint failed/i.test(e.message))
  );
}

export async function ensurePaymentGuards(): Promise<boolean> {
  const state = (g.__wg_paymentGuards ??= { ready: false, attemptedAt: 0 });
  if (state.ready) return true;
  if (state.promise) return state.promise;
  if (state.attemptedAt && Date.now() - state.attemptedAt < RETRY_MS) return false;

  state.attemptedAt = Date.now();
  state.promise = (async () => {
    try {
      await db.$executeRawUnsafe(
        `CREATE UNIQUE INDEX IF NOT EXISTS "PaymentIntent_pending_amount_uniq"
           ON "PaymentIntent"("address", "amountLamports")
           WHERE "status" = 'pending'`
      );
      await db.$executeRawUnsafe(
        `CREATE UNIQUE INDEX IF NOT EXISTS "PaymentIntent_signature_uniq"
           ON "PaymentIntent"("signature")
           WHERE "signature" <> ''`
      );
      state.ready = true;
      return true;
    } catch (error) {
      console.warn(
        "[payment] guard index belum dapat dipasang:",
        error instanceof Error ? error.message : error
      );
      return false;
    } finally {
      state.promise = undefined;
    }
  })();

  return state.promise;
}
