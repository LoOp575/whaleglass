# PumpGlass — Katalog Desain Lengkap (hasil misi mata-mata 21 Okt 2026)
> Sumber: live pumpglass.com (desktop 1440px + iPhone 14), CSS asli `/smart-money/static/app.css`, 13 screenshot `download/pgd_01..12_*.png`.
> STATUS: READ-ONLY. Tidak ada kode proyek yang disentuh. Ini catatan untuk misi "edit design saja" berikutnya.

---

## 1. DESIGN TOKENS (dari `:root` CSS asli mereka)

| Token | Nilai | Pakai |
|---|---|---|
| `--bg` | `#070807` | background utama (hampir hitam, sedikit hijau) |
| `--bg2` | `#0D0F0D` | panel/card sekunder |
| `--t1` | `#E2E5E0` | teks utama (putih kehijauan) |
| `--t2` | `#A2A79F` | teks sekunder (abu hijau) — default body text |
| `--t3` | `#8A9188` | teks label/tertiary (th, caption) |
| `--t4` | `--t5` | `#2A2E29` / `#191C18` | garis tabel & pemisah |
| `--long` / `--brand` | `#96E75B` | hijau aksen: long, CTA, highlight |
| `--short` | `#F26D6D` | merah: short, negatif |
| `--mono` | `'JetBrains Mono', ui-monospace, Menlo, monospace` | font UI seluruh app |

Warna tambahan yang terlihat di halaman: biru dashed `whales avg` (heatmap ≈ #5B8DEF), ungu/periwinkle untuk PEAK % di pump catcher, putih `#F2F5F2` untuk H1.

**Tipografi terukur:**
- H1: Space Grotesk 700, 44px, letter-spacing -0.88px (-0.02em), line-height 1.05, warna `#F2F5F2`
- H2 section: JetBrains Mono 700, 16px, `#E2E5E0`
- Body: JetBrains Mono 14px, `#A2A79F`
- `th` tabel: mono 12px `#8A9188`, padding 10px, border-bawah `#2A2E29`
- `td` tabel: mono 13.5px `#E2E5E0`, padding 12px 10px, border-bawah `#191C18`
- Tombol: radius 7–8px, mono
- Font BARU di halaman marketing (pricing): sans-serif lembut (Inter/system-like) untuk headline & harga — app tetap mono-first

**Border:** semua garis hairline 1px, warna `#1E231E` (nav/footer) & `#2A2E29`/`#191C18` (tabel). Tidak ada shadow keras; efek "glow" hijau subtle pada CTA (border hijau + gradient radial transparan).

---

## 2. KOMPONEN GLOBAL

1. **Nav bar** (sticky, 63px, bg `#070807`, border-bawah `#1E231E`)
   - Logo: ikon segitiga dalam lingkaran (hijau) + wordmark `pump` (putih) `glass.com` (abu)
   - Links uppercase mono 12px letterspaced; item aktif = underline hijau 2px
   - Badge `NEW`: pill hijau `#96E75B` bg, teks hitam, 8.5px/800, radius 3px, padding 1px 4px
   - Kanan: globe + "EN ▾" (dropdown bahasa, 12 bahasa), ikon akun lingkaran, **CTA "⚡ GET PRO"** = bg terang `#E2E5E0`, teks hitam, radius 8px, padding 0 14px, 12px/600
2. **Sub-bar statistik** (bawah nav): `ALL TOKENS | Whale positions 95,588 31,744 long / 63,844 short` + pagination "1/4" — angka bold putih, label abu; garis pemisah vertikal tipis
3. **Footer** (border-top `#1E231E`): logo + tagline kiri; 4 kolom heading uppercase mono kecil abu (TOOLS / PRO / ABOUT / COMMUNITY) + link mono abu terang; email `✉ support@...`; ikon X & Telegram
4. **Watermark**: teks raksasa "PUMPGLASS" + URL di tengah konten (opacity sangat rendah) — juga di chart (LWC watermark) dan mode OG `?shot=1`
5. **Search terminal-style**: wrapper border radius ~10px, prefix `>` hijau/abu, placeholder mono besar (20px), tombol **OPEN** hijau-border di dalam kanan
6. **Pattern tooltip**: label dengan **underline dotted** (Whales long, Smart traders, dll.) + info icon ⓘ

---

## 3. KOMPONEN PER-HALAMAN

### 3a. HOME (Whale Tracker) — `/`
- **Hero**: H1 besar + lead mono abu; tanpa ilustrasi
- **Search bar besar** + "Try: DOGOUSDT, IOSTUSDT, ARIAUSDT" (link dotted-underline)
- **Filter pills** (scroll-x di mobile): aktif = bg terang `#E2E5E0` teks hitam full-rounded; nonaktif = teks abu saja. Opsi: Biggest gap / Whales most long / Whales most short / Whales changed most 24h / Most PnL long / Most PnL short
- **Board table** 10 kolom: Token | Whales long | Crowd long | Gap | Smart long | PnL long | PnL short | Whales 24h ago | Price | 24h
  - Bar whale/crowd = **segmented tick bar** (deretan blok kecil berjeda, bukan bar rounded) — filled hijau/abu-terang + sisa dim
  - Gap = angka polos; PnL & 24h = hijau `+` / merah `-`
  - Simbol UPPERCASE putih bold
  - "SHOW 20 MORE" button bordered uppercase di bawah
  - Disclaimer kecil abu di bawah tabel
- **Carousel produk** (`pgx-car`): kartu preview produk (OG-image style) + tombol OPEN → + panah navigasi + dot pagination (aktif = strip hijau)
- **SEO block** (`pgx-seo`): heading uppercase mono + paragraf + baris link internal + "Popular tokens:" link list

### 3b. TOKEN PAGE — `/smart-money/BTCUSDT`
- **Ticker search kecil** kiri; kanan tombol ikon kamera & share (kotak border radius)
- **Head**: H1 simbol + harga mono + "+2.8% 24h" hijau; kalimat naratif "Most whales are short, 11% of them in profit"; tombol **🔔 WHALE ALERTS** (border hijau + glow radial hijau subtle, uppercase mono)
- **"Who is long right now"** + sub "share of open positions… scanned 13:11 UTC"
  - 3 baris (Whales/Smart traders/Crowd): label dotted-underline + **% bold** + segmented tick bar (filled + dim, tick pemisah) + anotasi kanan "7d ago 63%"
- **"Whale positions"**: 2 box border sejajar (long hijau / short merah):
  - Header "239 long whales" / "517 short whales" (angka + label berwarna)
  - Rows label-kiri nilai-kanan: Position size $1.08B / Avg entry / Unrealized PnL (merah) / In profit % / Back to break even "price up 2.5%"
- **"History"** + catatan "candle = 15m, scroll left for more"
  - TF pills: 15M (aktif: bg gelap + border) 1H 4H 1D 1W
  - Toggle style: MONO | HOLLOW | **SOLID** + tombol FULLSCREEN
  - Baris status: "21 OCT 13:00 UTC (latest)" + "STREAM // whales 3m ago" (STREAM hijau)
  - Chart LWC: candle hijau/merah, toolbar gambar vertikal kiri, OHLC readout atas
- **Panel "Whale opens" (LOCKED)**: badge `🔒 PRO` hijau-border; overlay tengah: ikon gembok + "See where whales open new positions, live" + tombol **UNLOCK PRO** (bg gelap, border hijau, glow) — panel tetap terlihat area kosongnya
- **Panel whales-vs-crowd %**: legend "— whales long % / – – crowd long %", garis putih solid vs abu dashed, label % kanan, anotasi "whales 30% long, crowd 57% long"
- **"+ How to read this chart"** (accordion hijau) + kredit "Charts by TradingView"
- **Timeline**: "last 30 days" + baris event mono "18 Oct 06:06 — Whales flipped short."

### 3c. CHARTS — `/charts/BTCUSDT`
- **Sub-header chart penuh**: search ticker + simbol/harga + TF segmented + tombol INDICATORS; kanan: timestamp + STREAM status + style toggle + kamera/share/fullscreen
- Chart multi-pane: candle utama + pane bawah whales% (solid putih) vs crowd% (dashed abu) — sama seperti token page

### 3d. PUMP CATCHER — `/pump-catcher`
- Kicker mono: "Scanning 396 Binance futures pairs now"
- H1 + lead 3 baris mono
- **CTA hijau glow**: "✈ GET ALERTS IN TELEGRAM" + catatan abu di kanan
- **Tab container border**: "ACTIVE NOW 171" (aktif: bg lebih terang + border) | "ALERT LOG 123 · 30D"
- **3 stat tiles** (box border): label uppercase kecil abu + nilai besar putih (BEST GAIN hijau)
- **Filter row**: pill "AT PEAK", segmented ALL|24H|7D|30D (aktif bg terang), "SORT: VOLUME", kanan "updated 5s ago"
- Note: "✔ Tap a token to see where the scanner caught it…"
- **Table alert log**: TOKEN (dengan **ikon coin bulat** + ✓) | GAIN % ⓘ↓ (hijau) | PEAK % ⓘ (**ungu/periwinkle**) | ALERT PRICE | START PRICE | PRICE NOW (putih bold) | DURATION | VOLUME 24H | OI | FUNDING (hijau/merah)

### 3e. HEATMAP — `/heatmap`
- Controls: search + simbol/harga; legend pill "WHALES AVG" (border dashed-biru); TF 12H|**24H**|3D|7D; **slider "contrast"** (track abu, thumb hijau); RESET; kamera
- Tabs: LIQUIDATIONS (aktif, underline hijau) | ORDER BOOK
- Legend: gradient bar intensitas `$9K ▓▓ $73K+` + keterangan garis (biru dashed whales long avg, merah dashed short avg, putih price)
- **Peta likuidasi**: garis-garis horizontal hijau (intensitas = kedalaman likuidasi), garis harga putih, dua garis avg dashed; **rail kanan**: label harga + tag nilai ($57K hijau-bg, 0.003424 merah-bg, 0.003887 biru-bg, $126K/$139K)
- Footer cluster: "Liquidations below price $77K above $53K Biggest clusters: …" mono

### 3f. PRICING — `/pricing`
- Logo besar tengah ("Pump" hijau "Glass" putih) + badge outline "PRO"
- **Checklist ✓ hijau** (bold, font sans marketing): Pump alerts in Telegram / Whale alerts in Telegram / Everything on the site unlocked
- "SWIPE FOR DETAILS →" + carousel panah bulat ‹ › + pagination dash
- **"Choose a plan"** + sub "Access is granted automatically after payment."
- **3 plan cards** (radius ~10px, border 1px):
  - Card aktif/pencolot: **border hijau + glow gradient hijau** di dalam
  - Isi: label uppercase mono (MONTHLY/3 MONTHS/YEARLY) | harga besar sans-bold $50 → "$43 /mo" → "$36 /mo" | sub "$1.43 a day" (hijau) | badge kanan-atas "MOST PICKED"/"BEST VALUE" (hijau mono kecil) | divider | footer "UNLOCK PRO" bold + "$129" abu + panah →
  - Pill outline hijau "Save $21" / "Save $168 a year"
- Baris catatan pembayaran mono abu: "Pay in USDT, TRC20 or BSC · Opens the moment payment confirms · No auto-renewal"
- Section berikutnya: "Free vs Pro"

---

## 4. MOTION (keyframes CSS asli)

| Keyframe | Fungsi (perkiraan dari nama+konteks) |
|---|---|
| `blink` | indikator LIVE/dot berkedip |
| `tape` | marquee whale tape berjalan |
| `in` | fade-in konten |
| `aggfade` | transisi halus segmented bar saat update |
| `smcpulse` | pulse pada elemen smart-money |
| `pgspin` | spinner loading |
| `pgfade` | fade umum |
| `icopulse` | pulse ikon (mis. live dot) |
| `pgRot` | rotasi (spinner/panah) |

Transisi: `opacity .15s`, `color .15s`, `background .15s, transform .1s`, **bar width `.45s cubic-bezier(.65,0,.35,1)`** (bar tumbuh halus), panel expand `opacity .4s, max-height .35s .35s`. Semua cepat & subtle — tidak ada animasi besar.

## 5. MOBILE (iPhone 14)
- Nav menyusut: logo + pill "⚡ PRO" (putih) + EN + ikon akun; **baris nav kedua** (WHALE/CHARTS/PUMP CATCHER/HEATMAP) scrollable horizontal, aktif = underline hijau
- Sub-bar statistik wrap 2 baris; hero turun ke ~34px; search full-width (OPEN di dalam)
- Filter pills & tabel = horizontal scroll; kolom pertama tetap terbaca; pemisah kolom vertikal tipis terlihat
- Semua tetap mono; touch target besar

## 6. POLA TANDA TANGAN (signature) PumpGlass
1. **Terminal aesthetic**: prefix `>`, mono everywhere, UPPERCASE labels, status "// STREAM" hijau
2. **Segmented tick bars** — bukan bar rounded; identitas visual terkuat mereka
3. **Dotted-underline tooltips** + ⓘ untuk istilah
4. **Hairline borders** + box-border panels (bukan shadow cards)
5. **Watermark raksasa** di konten & chart
6. **Glow hijau subtle** pada CTA penting (WHALE ALERTS, GET ALERTS, card plan aktif, UNLOCK PRO)
7. **Badge NEW** hijau mini di nav
8. **Kepemilikan warna terbatas**: hijau = long/positif/CTA, merah = short/negatif, biru dashed = whales-avg, ungu = peak%
9. **Bahasa status**: "updated 5s ago", "scanned 13:11 UTC", "(latest)", "1/4" — terasa hidup
10. Paywall yang rapi: panel locked tetap menampilkan judul + PRO badge + overlay UNLOCK PRO terpusat, tanpa merusak layout

## 7. DELTA vs WhaleGlass (untuk misi "edit design saja")
Sudah mirip: tema `#070807`/`#96E75B`, JetBrains Mono + Space Grotesk, struktur board/tape/bell/paywall.
Kandidat penyelarasan (NANTI, jika diminta): segmented tick bars (kita pakai bar polos), watermark raksasa, badge NEW di nav, glow hijau CTA, kartu carousel produk, stat tiles pump catcher, TF pills style, panel locked bergaya PG, rail label heatmap, footer 4 kolom, filter pill aktif terang (kita belum pasti sama), hover states halus `.15s`.
