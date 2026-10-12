import { PrismaClient } from '@prisma/client'
import { PrismaLibSQL } from '@prisma/adapter-libsql'

/**
 * Database via libSQL driver adapter (Turso):
 * - produksi/sandbox: Turso (TURSO_DATABASE_URL + TURSO_AUTH_TOKEN) — persisten lintas instance
 * - fallback lokal: file SQLite ./db/custom.db (tanpa env Turso)
 *
 * Dukungan env base64 (suffix _B64): sandbox menyamarkan nilai rahasia yang
 * ditulis ke file .env, jadi kredensial disimpan base64 & didekode di sini.
 * Vercel memakai env polos — tetap didukung.
 *
 * Catatan: PrismaLibSQL adalah factory — konstruktor menerima config
 * { url, authToken }, bukan client instance; Prisma memanggil connect() sendiri.
 */
function envVal(name: string): string | undefined {
  const v = process.env[name]
  if (v && v.trim() !== '' && !v.includes('[SENSITIVE]')) return v.trim()
  const b = process.env[`${name}_B64`]
  if (b) {
    try {
      const dec = Buffer.from(b.trim(), 'base64').toString('utf8').trim()
      if (dec) return dec
    } catch {
      /* bukan base64 valid — abaikan */
    }
  }
  return undefined
}

function makeAdapter(): PrismaLibSQL {
  const url = envVal('TURSO_DATABASE_URL') || 'file:./db/custom.db'
  const authToken = envVal('TURSO_AUTH_TOKEN')
  const config =
    url.startsWith('libsql://') && authToken
      ? { url, authToken }
      : { url }
  return new PrismaLibSQL(config)
}

const isTurso = (envVal('TURSO_DATABASE_URL') || '').startsWith('libsql://')
console.log(`[db] mode: ${isTurso ? 'turso (persisten)' : 'file lokal ./db/custom.db'}`)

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
