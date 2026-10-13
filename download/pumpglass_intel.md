# INTEL PUMPG LASS — Blueprint Eksekusi WhaleGlass

Tanggal riset: 2026-10-13 · Sumber: artefak repo (home/about/pricing/signin/btc, 10 Okt) + live scan pumpglass.com (learn, smart-money/guide, pump-catcher, calculator, pumping-coins-today)

> Catatan: ini blueprint internal. Implementasi WAJIB pakai kata-kata & desain sendiri —
> jangan copy teks/merek mereka. Mekanisme/formula boleh diadaptasi (fakta bisnis bukan copyright).

## 1. PETA PRODUK MEREKA (7)

1. Smart Money Tracker — whale% vs crowd%, GAP, PnL long/short, ranking, rata2 entry whale, riwayat 7 hari
2. Pump Catcher — tabel: GAIN% · PEAK% · ALERT PRICE · START PRICE · PRICE NOW · DURATION · VOLUME 24H · OI · FUNDING; tab 24H/7D/30D; sort volume; free=delay >24j, Pro=realtime
3. Charts — harga + OI kontrak, CVD, net long/short, whale entries per candle, likuidasi, funding
4. Heatmap Likuidasi — estimasi dari ΔOI + leverage umum; Pro: order book asli + rata2 entry whale di peta
5. Pumping Coins Today — gainer 24j / pumping 1j / falling + LABEL SEBAB per baris
6. Calculator — likuidasi, PnL/ROE, sizing dari risiko
7. Learn — puluhan artikel SEO (emas/perak/minyak/saham heatmap, dll) · 12 bahasa

## 2. RUMUS TERTANGKAP (angka asli)

### Pump Catcher
- START = rolling 24h low · alert nyala saat gain dari START > threshold (angka persis belum divifikasi, asumsi ~3%)
- GAIN% & PEAK% diukur dari START (verifikasi BTW: start 0.021828 → 1.8210 = +8242% ✓)
- DURATION = umur gerakan sejak START (bisa ratusan hari)
- Kualitas list: volume > $1M/hari + umur koin ≥ 10 hari
- Aset lambat (saham/emas/minyak): threshold beda, "3–5%/hari sudah besar"

### Whale Entries (PRO — spesifikasi alert)
- Whale = trader profit $100K+/bulan (kriteria leaderboard exchange)
- Entry Strength = size entry ÷ rata2 entry whale 7 hari di koin itu → kanal utama hanya ≥30x
- OI Share = size entry ÷ total OI (mis. 4.15%)
- Isi alert: arah, koin+size USD, strength Nx, OI share %, harga + Δ1 jam, whale% vs crowd%, panah di chart, bar di panel whale-volume, garis L avg / S avg (dotted)
- Agregasi: whale nambah lagi <1 jam → digabung + total
- Volume kanal: 40–50 alert/hari · Personal filter: long/short only, strength threshold, min size, whitelist/blacklist token, estimasi/hari

### Taksonomi sebab pump (label list harian)
1. NEW MONEY = harga ↑ + OI ↑ ("positions +78% in 24h")
2. SHORTS CLOSING = harga ↑ + OI ↓ → squeeze, tajam tapi sering pendek
3. WHALES ON ONE SIDE = mayoritas posisi whale searah

### Calculator (rumus publik)
- liq price = (margin + maint.amount − side×qty×entry) / (qty×MMR − side×qty); side=1 long / −1 short; qty = margin×leverage/entry
- PnL = side×qty×(exit−entry) · ROE = PnL/margin · fees = (qty×entry+qty×exit)×fee rate
- sizing: position = (balance×risk%) ÷ stop distance%

### Bisnis
- $50/bln · $129/3bln (−14%) · $432/thn (−28%) · USDT TRC20, tanpa akun, tanpa auto-renew
- Free: SMT, chart, heatmap, riwayat sinyal >24j · Pro: realtime + whale entries + OB walls + rata2 entry di peta + 3 kanal Telegram (whale entry, pump, personal+filter)
- Login: Telegram/Google · Disclaimer jujur: "not trading results", "some reverse soon after the alert"

## 3. GAP — APA YANG BELUM KE-TANGKAP & CARA NUTUP

| Gap | Status | Cara nutup |
|---|---|---|
| Angka threshold pump persis | asumsi ~3% | FORENSIK: ambil row gratis mereka (>24j), bandingkan ALERT PRICE/START PRICE vs kline Binance → threshold ketebak. Murah, pasti |
| Pipeline data whale (leaderboard, deteksi entry per candle, closures excluded) | proprietary, mustahil | Bangun proxy sendiri dari endpoint toptrader Binance (sudah jalan) — strength Nx versi z-score |
| Detail UI Pro: OB walls, whale net position, L/S avg history, alert realtime asli | di balik paywall | BUTUH AKSES PRO (user punya?) → screenshot/HTML → dibedah. Kalau tidak: rekonstruksi dari spesifikasi publik |
| Parameter estimasi heatmap likuidasi & deteksi walls | tidak dipublikasi | Rekonstruksi sendiri (ΔOI + tier MMR; walls = depth z-score) |

## 4. BACKLOG EKSEKUSI (urutan disepakati)

1. Kolom sebab + kualitas di Pump Catcher: VOLUME 24j + ΔOI + label NEW MONEY / SQUEEZE / WHALE SIDE (data sudah ada)
2. Kolom START PRICE + DURATION di feed pump (bahan: low24 & ts sudah ada)
3. Halaman "Koin Pumping Hari Ini" (SEO) + label sebab
4. Whale entry strength Nx versi proxy (z-score ÷ rata2 7 hari) + OI share
5. Calculator posisi/likuidasi (frontend murni)
6. (Jauh) heatmap likuidasi, multi-bahasa

## 5. VERIFIKASI YANG BISA DILAKUKAN SEBELUM EKSEKUSI
- Forensik threshold pump (lihat tabel gap)
- Bandingkan feed gratis mereka (24h delay) vs hasil scanner kita → kalibrasi jam & coverage
- Peak% formula mereka = puncak dari START sejak alert (kita: struk punya peak dari alert — bisa diubah ikut gaya mereka atau biarkan)
