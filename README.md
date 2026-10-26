# ⚡ WhaleGlass

Smart-money tracker Binance USDT Perpetuals (PoC ala PumpGlass): posisi whale
vs crowd, deteksi pump 3 lintasan (Pump Catcher · Pump Gate · Pump Rate ⚡),
episode lifecycle anti-duplikat, track record ber−"struk", alert Telegram.
Produksi: https://whaleglass.vercel.app

## Arsitektur singkat

```
Binance Futures REST/WS ──► scanner (tick) ──► store in-memory ──► /api/board, /api/pump, ...
                                │                     │
                                ├──► DB (Turso/libSQL atau file SQLite lokal)
                                └──► Telegram (opsional)
```

- **Scanner** (`src/lib/market/scanner.ts`): ronda 500+ koin, 6–12 koin/tick,
  pacing global anti-ban IP Binance.
- **Dua mode jantung:** proses long-lived (lokal/VPS) = `setInterval` sendiri;
  Vercel serverless = request-driven via `after()` + heartbeat GitHub Actions
  tiap 2 menit ke `/api/cron` (`.github/workflows/cron-sweep.yml`).
- **DB** (`src/lib/db.ts`): Prisma + adapter libSQL. Ada env Turso → cloud;
  tidak ada → file `db/custom.db`. Semua env lain (Telegram, OpenRouter)
  opsional — tanpa itu engine tetap sehat, fitur terkait diam.

## Menjalankan (jalur normal)

Prasyarat: Bun ≥ 1.3 (atau Node ≥ 20 + npm), jaringan bisa menjangkau
`fapi.binance.com` (data live) — tanpa itu UI/API tetap jalan, board kosong.

```bash
cp .env.example .env        # lokal: biarkan default SQLite
bun install                 # postinstall: prisma generate
bun run db:push             # buat tabel di db/custom.db
node scripts/init-local-db.mjs   # PENTING: pasang partial unique index episode
                                 # (tidak bisa diekspresikan schema.prisma)
bun run dev                 # http://localhost:3000
```

Produksi lokal: `bun run build && bun run start` (standalone server, jalan
juga dengan `node`).

## Monetisasi Pro (USDT-TRC20)

Alurnya meniru PumpGlass: tanpa akun, user membuat order, mengirim jumlah
**persis** (harga paket + kode unik acak di bawah $0,10) ke satu alamat
TRC20, lalu server mencocokkan transfer terkonfirmasi via TronGrid. Sekali
cocok, txid dikunci di `PaymentIntent` dan browser menerima cookie
`wg_pro` bertanda tangan HMAC. Paket trial 1 jam tetap gratis.

Default harga ada di `src/lib/market/plans.ts` (1 hari $2, 3 hari $5) dan
bisa dioverride dengan `WG_PRICE_PRO_1D` / `WG_PRICE_PRO_3D`.

### Aktivasi produksi

1. Buat tabel order di Turso produksi:
   `node scripts/turso_create_payment.mjs`
2. Di Vercel (Production), set sebelum deploy versi pembayaran:
   - `WG_PRO_SECRET` — secret acak kuat (menandatangani cookie Pro; jangan
     diganti setelah live atau semua sesi Pro aktif gugur)
   - `WG_PAYMENT_MODE=usdt`
   - `WG_TRC20_ADDRESS` — alamat penerima USDT-TRC20 milikmu
   - `TRONGRID_API_KEY` — opsional, untuk limit TronGrid lebih longgar
3. Deploy seperti biasa. Verifikasi: `GET /api/pro/me` harus menunjukkan
   `payment.mode: "usdt"` dan `payment.configured: true`.

Tanpa alamat, produksi Vercel **fail-closed**: paket berbayar menjawab 503,
bukan jatuh ke mode demo. Di luar Vercel, default-nya `demo` supaya dev
lokal bisa mengaktifkan Pro dengan sekali klik. Paksa mode dengan
`WG_PAYMENT_MODE=demo|usdt`.

Catatan withdraw dari exchange: jumlah yang **diterima alamat** harus sama
persis dengan instruksi order (3 desimal), jadi fee penarikan harus sudah
diperhitungkan pengirim.

## Mode offline / jaringan terbatas

Untuk sandbox yang memblokir `binaries.prisma.sh` & Google Fonts:

- Font sudah system stack — tidak ada fetch font saat build.
- `prisma generate` tanpa download engine:
  `PRISMA_SCHEMA_ENGINE_BINARY=/bin/true PRISMA_QUERY_ENGINE_LIBRARY=/bin/true npx prisma generate`
- Buat tabel tanpa schema-engine: `npm run db:init-local`
- Set `WG_PRISMA_WASM=1` di `.env` → Prisma memakai query engine WASM bawaan
  `@prisma/client` (jalur opt-in di `db.ts`; produksi tidak terpengaruh).

## Environment

Lihat `.env.example`. Ringkas: `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`
(produksi), `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` (kurir alert),
`OPENROUTER_API_KEY` (AI brief). Nilai rahasia boleh disimpan base64 dengan
suffix `_B64` — `db.ts` mendekode otomatis.

## Catatan gotcha (hasil audit)

1. `DATABASE_URL` hanya untuk Prisma CLI; jalur relatif SQLite dihitung dari
   folder `prisma/`, karena itu `file:../db/custom.db`. Runtime mengabaikannya.
2. Partial unique index `PumpEpisode_symbol_source_alive_uniq` (anti episode
   ALIVE dobel lintas instance) **tidak ada di schema.prisma** — selalu
   jalankan `scripts/init-local-db.mjs` setelah `db:push` di DB baru.
3. Di Vercel, sweep hanya bergerak kalau ada request — matikan heartbeat
   GitHub Actions = engine tidur (pelajaran Task 36/37, lihat `worklog.md`).
