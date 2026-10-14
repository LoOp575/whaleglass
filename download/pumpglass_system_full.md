# PUMPG LASS — REKONSTRUKSI SISTEM PENUH (bedah satu-per-satu)

Tanggal: 2026-10-13 · Metode: sitemap (5.964 URL) → 9 halaman inti live scan → forensik JS
(pc.js, pc-log.js, home.js) → intersepsi API (/api/pumps, /api/alert-log)
Legenda: [K] = KONFIRMASI (terbaca dari kode/halaman mereka) · [P] = PREDIKSI (rekonstruksi logika)

## A. ARSITEKTUR DATA (4 pipeline)

1. **Price scanner** [K]: semua pair futures Binance (523 koin + saham/emas/minyak ≈ 743);
   "alert in seconds" — scan interval server tidak diketahui persis [P: 30–60 detik, bukti:
   fast mover tertangkap di +24.6% padahal mulai +2%]
2. **Positioning scanner** [K]: whale/smart/crowd % per token, "re-scanned every few minutes,
   faster on active tokens", stream menampilkan "whales Xm ago" [K]; whale = akun profit
   $100K+/bulan kriteria leaderboard Binance [K — halaman guide mereka]
3. **Kline/OI/funding** [K]: harga live stream; OI, CVD, likuidasi "update continuously";
   funding dibaca tiap menit; rata2 7 hari dari pembacaan per jam [K — halaman funding]
4. **Pre-IPO discovery** [K]: baca daftar kontrak Binance tiap 1 jam, auto-tambah issuer baru

## B. MESIN PUMP CATCHER — RUMUS INTI [K, dari /api/alert-log + pc-log.js]

Model alert: {s, ts, p, rise, dip, in, last, open}
- **rise** = kenaikan % dari rolling 24h-low SAAT alert. Sampel nyata: 1.97, 2.03, 8.88,
  16.04, 23.97, 24.59 → **threshold ≈ 2.00%** [K] (asumsi lama kita 3% — salah)
- **in** = detik dari titik low → momen alert (format "+24.6% in 15m") [K — fmtIn di JS]
  Sampel: 281s s/d 88.254s (24,5 jam — rolling low-nya bergeser) [K]
- **dip** = drawdown terdalam SEJAK alert (dihitung live saat request) [K]
- **last** = % harga sekarang vs harga alert [K — ada di data, tak dirender di log]
- **open** = episode masih TRACKING / CLOSED [K — badge di tabel]
- URL per alert: /signal/{SYMBOL}/{YYYY-MM-DD}?ts={ts} — "two alerts on one token open
  separately" [K] → mereka TIDAK dedupe ketat; 1 gerakan bisa banyak alert = mesin SEO
- **Syarat kualitas list** [K]: volume > $1M/hari + umur koin ≥ 10 hari (dipakai di 3 halaman)
- **Aset lambat (saham/emas/minyak): threshold berbeda, "3–5%/hari sudah besar"** [K]

### Tabel live /api/pumps [K]
{symbol, gain_pct, high_pct, current_price, entry_price, start_price, duration_sec, vol24,
 oi, funding, start_ts, locked}
- entry_price = harga ALERT · start_price = 24h-low saat gerakan mulai
- GAIN% server-render = dari START; gain_pct API = dari ENTRY (inkonsisten di sisi mereka —
  catatan: kita pilih definisi bersih sendiri)
- **PEAK% = dari ALERT** [K — tooltip mereka: "Highest price after the alert, measured
  from the alert price. Not a trade result."]
- **Formula JS mereka [K]**:
  retrace = (high − gain)/high × 100
  offPeak = (high − gain)/(100 + high) × 100  ← % harga turun dari puncak (math rasio benar)
- **Filter "AT PEAK" [K — persis dari pc.js]**: tampilkan hanya token dengan
  high ≥ +50% DAN retrace antara 0–10% → "yang masih nempel di puncak"
- Tab waktu: dur ≤ 24j / 7d / 30d [K]
- **Locked row (Pro tease) [K — komentar di kode mereka]**: baris fresh catch untuk tamu =
  "made up numbers from the server under a blur, only the duration is real" — ANGKA PALSU
  di-blur + tombol UNLOCK; hanya durasi yang asli
- Funding diwarnai bila |rate| > 0.01% [K]; funding×100 dari fraksi [K]

## C. MESIN WHALE [K spesifikasi, [P] engine]

- Whale = profit ≥ $100K/bln (kriteria exchange) [K] · <10 whale di token → tampilkan
  smart traders [K]
- Entry Strength = size ÷ rata2 entry whale 7 hari di token itu; kanal utama ≥30x [K]
- OI Share = size ÷ total OI [K] · agregasi entry berulang <1 jam [K]
- Alert 40–50/hari [K] · personal filter: arah, strength, min size, token, estimasi/hari [K]
- Halaman token [K — BTCUSDT live]: whales% (+7d ago), smart traders%, crowd% (+7d ago),
  jumlah whale long (438), total size ($1.82B), rata2 entry (82,448.4), unrealized PnL
  (+$22.23M), % whale dalam profit (69%), **"Longs go negative: price down 1.2%"** = jarak
  turun agar rata2 entry long whale defisit [P: avg_entry×(1−x) vs harga]
- **Timeline event [K]**: "Crowd turned long/short" 30 hari (deteksi crossing share %)
- Chart [K]: embed TradingView + panel "Whale opens" (PRO) + overlay whales%/crowd%
- [P] Engine deteksi entry per candle & closure-excluded = pipeline proprietary mereka;
  kita ganti dengan proxy: Δtoptrader-position z-score per interval

## D. HEATMAP LIKUIDASI — PARAMETER [K]

- Bin harga **0.25%**; jendela **±15%** dari harga (BTC: $646.6M di bawah / $876.5M di atas)
- Likuidasi = estimasi dari ΔOI + "leverage umum" (param tak disebut) [P: asumsi leverage
  10–25x per tier size]
- Level HILANG begitu candle wick menembusnya [K] · refresh 1 menit [K]
- **Order book tab (PRO): limit order asli di-sum per bin 0.25% [K]; WALL = size ÷ buku
  sekitarnya — contoh live: "3.6x" dan "7.1x the book around it" [K] → [P] threshold ≥3x**
- Garis putus: rata2 entry whale long (biru) / short (merah) [K]
- Tag terbesar di skala harga + garis titik-titik [K]

## E. HALAMAN DATA LAIN [K]

- **Long/Short Ratio**: rasio AKUN long/short (Binance global L/S account ratio) per pair,
  scatter crowd-median 62% vs whales-median 59%; kolom: ratio, 24h Δ, whales long, GAP;
  filter $1M + 10 hari
- **Funding Rates**: rate + interval (8h/4h/1h) + APR (rate×settlement/tahun, verifikasi
  BLUR −0.4964% 4h = −1.087% APR ✓) + 24h Δ + 7d avg (pembacaan per jam) + crowd long;
  countdown settlement per kelompok interval
- **Pre-IPO**: OPENAIUSDT $1,650, ANTHROPICUSDT $1,991, MOONSHOT, OURA, SPCX (sudah IPO →
  ikut harga saham); auto-discovery 1 jam
- **Binance Delisting**: monitoring tag (34 koin), delisting 90 hari + performa 30 hari
  pra-delist (PUMPBTC +206% sebelum delist!)
- **Calculator**: rumus liq price/PnL/ROE/sizing (sudah dicatat di intel v1)

## F. MESIN SEO [K]

- 5.964 URL: 15 halaman inti × 12 bahasa + **5.736 halaman token** (/smart-money/XXXUSDT,
  auto terbit per pair baru) + halaman /signal/{token}/{tanggal} per alert + learn artikel
- FAQ live tiap halaman (judul SEO memuat data: "whales are 67% long while crowd is 56%")
- Semua list punya disclaimer + "not a forecast" — posisi edukatif = aman regulasi

## G. BISNIS [K]

- Free: SMT, chart dasar, heatmap likuidasi, alert >24j (+ jumlah fresh yang DILOCK)
- Pro $50/mo · $129/3mo · $432/yr · USDT TRC20 · no account · no auto-renew ·
  login Telegram/Google · 3 kanal Telegram (whale entry / pump / personal+filter)
- Event analytics: pgTrack("unlock_click", lokasi) [K] — funnel tracking

## H. YANG MASIH HIDDEN + PREDIKSI [P]

1. Kondisi CLOSED episode pump → [P] harga balik ke start_price atau retrace >30–50%
   dari puncak; bisa diverifikasi dengan mengamati 1 episode beberapa hari
2. Scan interval persis → [P] 30–60 dtk (jejak: fast mover keburu +24%)
3. Re-arm antar alert → [P] dip lalu naik lagi ≥2% dari low baru = alert baru
   (bukti: 2 alert 1 token dibuka terpisah)
4. Berat leverage estimasi likuidasi → [P] 10–25x berdasarkan tier size
5. Threshold walls → [P] ≥3x buku sekitar (sampel live 3.6x & 7.1x)

## I. IMPLIKASI BUAT WHALEGLASS (update backlog)

1. Threshold pump mereka 2% — kita 3%. Pilihan: ikut 2% (lebih sensitif, lebih banyak
   noise & beban struk) ATAU tetap 3% (lebih bersih, beda posisi). KEPUTUSAN USER.
2. Format "+X% in Ym" + kolom DIP + status TRACKING/CLOSED di alert log → gampang
   diadopsi, kita sudah punya episode lifecycle (kita bahkan lebih tegas)
3. Filter "AT PEAK" (high≥50% & retrace≤10%) → satu tombol, formula persis ada
4. Pro tease mereka = angka PALSU di-blur. Kita lebih jujur (PRO·BARU + angka asli
   tertutup). PERTAHANKAN posisi jujur kita, jangan tiru palsunya.
5. START PRICE + DURATION + kolom volume/OI/funding di feed → tetap jadi backlog #1-2
6. Mesin SEO (halaman token + halaman per-alert) → peluang trafik besar, tahap lanjut
7. Walls "Nx buku sekitar" & heatmap 0.25% bin → bisa dibangun nanti tanpa Pro
