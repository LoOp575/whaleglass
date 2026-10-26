import { PrismaClient } from '@prisma/client'
import { PrismaLibSQL } from '@prisma/adapter-libsql'
import { createRequire } from 'node:module'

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
 *
 * Engine WASM (opt-in `WG_PRISMA_WASM=1`): lingkungan offline/terbatas yang
 * tidak bisa mengunduh binary engine native dari binaries.prisma.sh saat
 * install tetap bisa jalan memakai query engine WASM bawaan @prisma/client.
 * Default (env tidak diset) = engine native seperti biasa — jalur produksi
 * tidak berubah sama sekali.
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

function makeClient(): PrismaClient {
  const adapter = makeAdapter()
  if (process.env.WG_PRISMA_WASM === '1') {
    // Load via createRequire (bukan import statis) supaya bundler tidak ikut
    // memproses entry wasm & import map #wasm-engine-loader di jalur normal.
    const req = createRequire(import.meta.url)
    const { PrismaClient: WasmPrismaClient } = req('@prisma/client/wasm') as {
      PrismaClient: new (opts: unknown) => PrismaClient
    }
    const { wasm } = req(
      '@prisma/client/runtime/query_engine_bg.sqlite.wasm-base64.js'
    ) as { wasm: string }
    console.log('[db] engine: wasm (opt-in WG_PRISMA_WASM=1)')
    return new WasmPrismaClient({
      adapter,
      log: ['error'],
      __internal: {
        configOverride: (config: Record<string, unknown>) => ({
          ...config,
          engineWasm: {
            getRuntime: async () =>
              req('@prisma/client/runtime/query_engine_bg.sqlite.js'),
            getQueryEngineWasmModule: async () =>
              WebAssembly.compile(Buffer.from(wasm, 'base64')),
          },
        }),
      },
    })
  }
  return new PrismaClient({
    adapter,
    log: ['error'],
  })
}

const isTurso = (envVal('TURSO_DATABASE_URL') || '').startsWith('libsql://')
console.log(`[db] mode: ${isTurso ? 'turso (persisten)' : 'file lokal ./db/custom.db'}`)

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const db = globalForPrisma.prisma ?? makeClient()

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
