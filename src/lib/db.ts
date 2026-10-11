import { PrismaClient } from '@prisma/client'
import { PrismaLibSQL } from '@prisma/adapter-libsql'

/**
 * Database via libSQL driver adapter (Turso):
 * - produksi/sandbox: Turso (TURSO_DATABASE_URL + TURSO_AUTH_TOKEN) — persisten lintas instance
 * - fallback lokal: file SQLite ./db/custom.db (tanpa env Turso)
 *
 * Catatan: PrismaLibSQL adalah factory — konstruktor menerima config
 * { url, authToken }, bukan client instance; Prisma memanggil connect() sendiri.
 */
function makeAdapter(): PrismaLibSQL {
  const url = process.env.TURSO_DATABASE_URL || 'file:./db/custom.db'
  const config =
    url.startsWith('libsql://') && process.env.TURSO_AUTH_TOKEN
      ? { url, authToken: process.env.TURSO_AUTH_TOKEN }
      : { url }
  return new PrismaLibSQL(config)
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    adapter: makeAdapter(),
    log: ['error'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
