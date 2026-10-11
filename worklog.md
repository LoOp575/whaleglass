---
Task ID: 1 (single-agent build)
Agent: Super Z (main)
Task: Build "WhaleGlass" — PoC uji coba sistem ala PumpGlass (web app Next.js)

Work Log:
- Load skill fullstack-dev, init environment (Next.js 16 + TS + Tailwind 4 + shadcn/ui + Prisma/SQLite)
- Rancang replika mekanisme PumpGlass dari hasil reverse-engineering sebelumnya (lihat download/pumpglass_mekanisme.md)
- prisma/schema.prisma: Snapshot, PumpSignal, TrackEvent → db push
- src/lib/market/binance.ts: klien Binance futures (klines, ticker, topLongShortPositionRatio = whale proxy, globalLongShortAccountRatio = crowd, openInterestHist) + cache TTL + global pacing queue 400ms + ban-aware backoff + fallback klines historis via data.binance.vision (unzip CSV)
- src/lib/market/store.ts: memori global snapshot/histori/pump/event
- src/lib/market/scanner.ts: background scanner 525 perp USDT, 6 token/30 dtk, prioritas seed likuid, deteksi pump (rise ≥3% dari low 24 jam), persist SQLite, prune 48 jam
- API routes: /api/board, /api/token (paywall server-side locked:true + deriveEntries), /api/klines, /api/pump, /api/ticker, /api/pro/me, /api/pro/activate (simulasi USDT → cookie wg_pro), /api/pro/reset, /api/track (pgTrack clone)
- Frontend SPA (satu route /): Board ranking (bar whale vs crowd, gap badge, sort, search, auto-refresh 15 dtk), TokenView (lightweight-charts 3 pane tersinkron: candle 15m + whale/crowd long% + OI; WS Binance live + polling fallback; whale entries marker PRO; fakeLocked blur demo; timeline 48 jam), PumpCatcher (badge PRO untuk sinyal <24 jam), Cara Kerja (7 langkah), ProModal (3 plan, bayar simulasi)
- Layout font JetBrains Mono + Space Grotesk, tema gelap #070807 / aksen #96E75B ala PumpGlass
- INSIDEN & FIX: scanner pertama (8 tok/7 dtk) memicu rate-limit ban Binance → matikan server, tulis global pacing + ban-aware pause, turunkan ke 6 tok/30 dtk, fix bug cookie Pro (value timestamp vs "1"), fix threshold entries (relatif vs median USD delta), fix runtime error `guard is not defined` (scope try-catch di useEffect WS)
- Verifikasi E2E via agent-browser: board live data ✓, token view BTC/ETH chart + WS live ✓, paywall guest→Pro flow lengkap ✓ (entries $19M–$69M tampil), Pump tab ✓, Cara Kerja ✓, mobile iPhone 14 ✓, lint bersih, dev.log tanpa error runtime

Stage Summary:
- App berjalan di port 3000, scanner aktif mengumpulkan data (token bertambah tiap tick)
- Mekanisme terverifikasi berjalan: scan pipeline, gap=|wl-cr|, paywall server-side + fake blur, funnel tracking ke SQLite
- Catatan: klines REST kadang kena cooldown IP sandbox (rotasi egress) → fallback Data Vault otomatis + notice di UI
- Screenshot bukti: download/wg_01..09_*.png

---
Task ID: 2 (resume-after-restart)
Agent: Super Z (main)
Task: Verifikasi ulang app setelah restart sesi + perbaikan resiliensi ban Binance

Work Log:
- Cek server: port 3000 hidup, /api/board 200, board 6 token seed dengan wl/cr/gap valid
- Diagnosa: Binance mengirim ban "banned until +11 jam" ke egress IP sandbox → scanner berhenti (errs:6, cooldownUntil terpasang)
- FIX 1 (binance.ts): refactor paced() → queued(fn, ignoreBan); tambah probeBinance() — ping /fapi/v1/ping (weight 1, throttle 5 menit) yang mem-bypass flag ban; kalau egress IP sudah rotasi, ban flag otomatis dicabut dan scanner lanjut tanpa tunggu expire
- FIX 2 (scanner.ts): tick() saat banned → panggil probeBinance(); jika hidup lanjut sweep
- FIX 3 (api/token/route.ts): fallback riwayat whale/crowd/OI dari tabel Snapshot SQLite (48 jam, downsample ≤400 titik) saat endpoint /futures/data kena rate-limit — riwayat sekarang tahan restart
- Verifikasi browser: board render + notice cooldown jujur ✓, token view ETH chart candle (fallback Data Vault, stale:true) + stat cards + WS live ✓, paywall whale entries locked:true + blur + tombol Pro simulasi ✓, timeline empty-state rapi ✓, lint bersih, tanpa page error
- Screenshot: download/wg_check_board.png, wg_check_token.png, wg_check_token2.png

Stage Summary:
- App siap demo dalam mode degraded yang jujur (ban aktif); pulih otomatis via probe saat egress rotasi / ban expire (~13:07)
- Riwayat whale/crowd menebal seiring waktu dari snapshot DB (98 rows saat ini, bertambah tiap tick)
- Semua mekanisme inti PumpGlass terverifikasi jalan: scan → gap=|wl−cr| → ranking, paywall server-side, funnel tracking

---
Task ID: 3
Agent: Super Z (main)
Task: Fitur ALERT whale (permintaan user: tahu kapan whale flip/entry + nominal volume)

Work Log:
- prisma/schema.prisma: model Alert (symbol, type, text, side, usd, price, dedupe, ts) → db push
- scanner.ts: mesin alert 3 aturan — (1) whale_flip_long/short saat wl lintas 50%, (2) whale_add/cut saat Δwl ≥ 8 poin (dengan info OI), (3) whale_entry = outlier taker-delta candle 15m terakhir (dominance ≥0.25, usd ≥2.5×median 96 candle, floor $500K); cooldown memori 4 jam/jenis + dedupe permanen via kolom dedupe di DB (tahan restart); jalan fire-and-forget tiap scanSymbol
- store.ts: alerts[] in-memory + pushAlert + migrasi defensif (store lama tanpa field baru tetap aman — fix 500 di /api/alerts yang terjadi karena globalThis store versi lama bertahan lewat HMR)
- api/alerts: GET feed (memori → fallback DB 100 terakhir), POST {demo:true} → 3 alert berlabel "DEMO ·" memori-only (tidak masuk DB, terverifikasi)
- AlertsBell.tsx: bel di header + badge unread (localStorage wg_alerts_seen), Sheet panel feed, polling 15 dtk, notifikasi browser opt-in (Notification API, hanya alert baru setelah halaman terbuka), USD whale entry di-blur utk tamu (klik → track unlock_click) / tampil hijau utk Pro, klik simbol → token view, tombol "kirim alert uji (demo)"
- page.tsx: AlertsBell dipasang di header (desktop & mobile via flex ml-auto)
- Verifikasi browser E2E: bell+badge ✓, panel 3 demo alert ✓, tamu lihat USD blur+🔒 ✓, cookie Pro → $12.40M hijau ✓, klik SOLUSDT → token view + marker entries $4.52M-$8.94M ✓, lint bersih, DB Alert=0 (demo tidak persist) ✓

Stage Summary:
- Sistem alert live: flip/add/cut/entry terhitung server-side dari pipeline scan yang sama (tanpa request API tambahan kecuali klines yang sudah ter-cache)
- Selama cooldown Binance berlangsung alert real tak tercipta; tombol demo memberi pratinjau UI; begitu scanner pulih, alert mengalir otomatis
- Paywall konsisten: nominal entry = data Pro, posisi/flip gratis
