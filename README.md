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
  tidak ada → file `db/custom.db`. Board/alert kini menggabungkan DB global
  dengan memory instance, jadi jawaban tidak bergantung pada satu function
  serverless yang kebetulan hangat. Semua env lain (Telegram, OpenRouter)
  opsional — tanpa itu engine tetap sehat, fitur terkait diam.
- **Health** (`GET /api/health`): observasional murni (tidak memicu scanner),
  membaca snapshot/heartbeat global dari DB untuk membedakan cron hidup dari
  sekadar halaman yang sedang dibuka.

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

## Monetisasi Pro (SOL / Solana) + akses admin

Alurnya meniru PumpGlass: tanpa akun, user membuat order, harga USD
dikonversi ke **SOL native** pada rate SOL/USD saat itu, lalu ditambah kode
unik acak 1–99.999 lamports (< 0,0001 SOL). User mengirim jumlah SOL
**persis** tersebut ke satu alamat Solana. Server memverifikasi signature
dan delta saldo penerima via Solana RPC; sekali cocok, signature dikunci di
`PaymentIntent` dan browser menerima cookie `wg_pro` bertanda tangan HMAC.
Paket trial 1 jam tetap gratis. Trial ditambatkan ke cookie penanda bertanda
tangan yang terpisah: memanggil aktivasi berulang atau menekan reset Pro
tidak memperpanjangnya. Order juga diikat ke cookie kepemilikan browser
pembuatnya; mengetahui `orderId` saja tidak cukup untuk mengklaim Pro.
Transfer yang baru ditemukan setelah deadline dicatat `paid_late` untuk
penanganan admin, bukan otomatis mengaktifkan Pro. User dapat menempel
signature Solana di modal bila polling biasa belum menemukannya.

Default harga ada di `src/lib/market/plans.ts` (1 hari $2, 3 hari $5) dan
bisa dioverride dengan `WG_PRICE_PRO_1D` / `WG_PRICE_PRO_3D`. Rate normal
diambil dari ticker live `SOLUSDT`; `WG_SOL_USD_RATE` hanya override
dev/darurat.

Admin/pemilik situs **tidak membayar**: set `WG_ADMIN_CODE`, buka modal Pro,
pilih “Admin? Masuk dengan kode”, lalu cookie plan `admin` diterbitkan
(default 365 hari; override `WG_ADMIN_DAYS`). Header akan menampilkan badge
`ADMIN` di browser tersebut.

### Aktivasi produksi

1. Buat tabel order di Turso produksi:
   `node scripts/turso_create_payment.mjs`
2. Pasang guard integritas lintas instance (amount pending unik, signature
   sekali pakai, dedupe alert, dan shadow MFI per jam):
   `node scripts/turso_hardening_2026_10.mjs`
   Script ini berhenti aman bila menemukan duplikat lama. Tinjau laporannya;
   hanya gunakan `--expire-duplicate-orders`, `--dedupe-alerts`, atau
   `--dedupe-mfi-hourly` bila pembersihan itu memang disetujui. Duplikat
   signature pembayaran selalu wajib diaudit manual.
3. Di Vercel (Production), set sebelum deploy versi pembayaran:
   - `WG_PRO_SECRET` — secret acak kuat (menandatangani cookie Pro; jangan
     diganti setelah live atau semua sesi Pro aktif gugur)
   - `WG_PAYMENT_MODE=sol`
   - `WG_SOL_ADDRESS` — alamat Solana penerima SOL milikmu
   - `WG_ADMIN_CODE` — kode rahasia admin, minimum 12 karakter
   - `SOLANA_RPC_URL` — opsional tetapi disarankan (RPC khusus); defaultnya
     RPC publik Solana mainnet
4. Deploy seperti biasa. Verifikasi: `GET /api/pro/me` harus menunjukkan
   `payment.mode: "sol"`, `payment.configured: true`, dan
   `payment.adminConfigured: true`.

Tanpa alamat, produksi Vercel **fail-closed**: paket berbayar menjawab 503,
bukan jatuh ke mode demo. Di luar Vercel, default-nya `demo` supaya dev
lokal bisa mengaktifkan Pro dengan sekali klik. Paksa mode dengan
`WG_PAYMENT_MODE=demo|sol`.

Catatan withdraw dari exchange: jumlah SOL yang **diterima alamat** harus
sama persis dengan instruksi order, jadi fee penarikan harus sudah
diperhitungkan pengirim. Hanya SOL native di Solana mainnet yang diterima.

## Verifikasi sebelum rilis

```bash
npm run test:unit
npm run typecheck
npm run lint -- --max-warnings=0
npm run build
```

Di lingkungan offline tanpa Prisma engine native, jalankan test/build dengan
`WG_PRISMA_WASM=1` setelah `npm run db:init-local` (lihat mode offline di
bawah). Unit test membuktikan aritmetika dan keamanan cookie/order; klaim
probabilitas sinyal tetap harus membaca Track Record/backtest terpisah,
bukan disimpulkan dari unit test.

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
