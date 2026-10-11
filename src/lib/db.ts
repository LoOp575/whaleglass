import { PrismaClient } from '@prisma/client'
import fs from 'fs'
import path from 'path'

/**
 * Serverless (Vercel): /var/task is read-only, so copy the bundled SQLite
 * file to /tmp once per cold instance and point Prisma there. Data written
 * during the warm lifetime of an instance is ephemeral (resets on cold
 * start) — acceptable for the trial build; upgrade path = Turso/Postgres.
 */
if (!process.env.DATABASE_URL) {
  try {
    const src = path.join(process.cwd(), 'db', 'custom.db')
    const dst = '/tmp/wg-custom.db'
    if (fs.existsSync(src) && !fs.existsSync(dst)) fs.copyFileSync(src, dst)
    if (fs.existsSync(dst)) process.env.DATABASE_URL = `file:${dst}`
  } catch {
    /* fallthrough — Prisma will surface a clear error */
  }
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: ['error'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
