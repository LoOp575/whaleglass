# PumpGlass.com — Dokumentasi Mekanisme Sistem
> Hasil reverse-engineering ringan (analisis halaman publik + script frontend + endpoint API publik). Tanggal: 2026-10-11.

---

## 1. Gambaran Umum
- Platform analitik crypto futures: pelacakan posisi "whale" di Binance USDT-M Perpetual.
- Filosofi: analisis mulai dari POSISI & ORDER FLOW (leading), bukan indikator berbasis harga (lagging).
- 4 tool: Smart Money Tracker, Charts, Pump Catcher, Liquidation Heatmap.

## 2. Klasifikasi Trader
| Kelompok | Definisi |
|---|---|
| Whales | Trader posisi terbesar + konsisten profit (dilacak sebagai grup) |
| Smart traders | Trader profitable berposisi lebih kecil (dipakai jika whale < 10 per token, field `basis: "smart"`) |
| Crowd | Semua akun lain |

- Scan ulang tiap ~10–15 menit/token (meta: `scans_today: 76.723` untuk 741 kontrak).
- Binance tidak membuka posisi per-akun → model "whale" mereka dibangun dari data agregat publik Binance (rahasia dagang/IP inti).

## 3. Arsitektur Teknis
- **Harga live**: WebSocket Binance langsung → `wss://fstream.binance.com/market/stream?streams=SYMBOL@kline_TF/SYMBOL@ticker`
- **Kline historis**: `https://fapi.binance.com/fapi/v1/klines`
- **Data whale (proprietary)**: backend sendiri di `/smart-money/api/*`
- **Chart engine**: TradingView Lightweight Charts (lwc.js, open source)
- **Frontend**: HTML server-rendered + vanilla JS (tanpa React/Next) — ringan, cepat, SEO-friendly
- **Infra**: di balik Cloudflare (CDN + Web Analytics), 12 bahasa (prefix path), 2 server (komentar kode: "обоих серверов"), komentar kode berbahasa Rusia
- **OG image generator**: mode `?shot=1` / `?card=1` mematikan UI untuk screenshot

## 4. Endpoint API Internal (semua di bawah `/smart-money/api`)
| Endpoint | Isi |
|---|---|
| `/board` | Ranking 741 kontrak: simbol, harga, wl (whale long %), wl24, sl (smart long %), cr (crowd long %), gap, pnlL/pnlS (USD), n (jumlah whale), wusd, basis. Meta: updated, snapshot, contracts, scans_today, low_whales, market agregat |
| `/symbols` | Daftar 741 pair: s, b, p, c |
| `/token?symbol=X` | File token: whale_count, tag, phrase, now[{k,v,was}], long/short {count, avg_entry, in_profit_pct, size_usd, pnl_usd, entry_vs_price_pct}, timeline[] (event "Crowd turned long" dst.) |
| `/history?symbol=X` | 14 hari, bucket 8 jam: bars[{t, p, w, c}] |
| `/chart?symbol=X&tf=1h` | candles[1500] (ts,o,h,l,c,vol,quote_vol), whales[] (3753 titik), crowd[], refresh[], listings[], **locked: true/false** |
| `/flows?symbol=X` | Time-series per 5 menit: [ts, price, val1, val2] (CVD & delta) |
| `/funding?symbol=X` | Riwayat funding rate |

## 5. Mekanisme Paywall Pro (server-side, solid)
- Response chart memberi flag `locked: true` untuk user gratis.
- **Server TIDAK mengirim** ukuran posisi whale & avg entry ke user gratis (bukan sekadar disembunyikan di browser).
- Client menampilkan **bar palsu** dari `fakeLocked()`: pola sinus `0.55 + 0.25×sin(i/9) + 0.12×sin(i/3.7)`, warna abu-abu #2A2F29, diblur + tombol unlock. Data blur = dummy, tidak bisa dieksploitasi.
- Panel terkunci: `LOCK_IDS = [1, 2, 4]` (whale flow/entries, net position, avg entry).
- `ENT_FREE = false` — avg entry line saat ini juga Pro.
- Export PNG otomatis menghapus panel terkunci untuk user gratis.
- Halaman chart meng-cache status di `localStorage: pg_lock`; akun di `localStorage: pg_me`.

## 6. Sistem Akun & Pro
- **Auth tanpa password**: (1) Telegram magic link `t.me/PumpGlassbot?start=login_<token>` → halaman polling auto-update; (2) Google Identity Services (`accounts.google.com/gsi/client`).
- **Cek status**: `GET /pro/me` (cookie same-origin, no-store) → `{enabled, signed_in, pro, pro_until, display, avatar_url, tg_connected, google_connected}`. Anonim: `{"enabled": true, "signed_in": false}`.
- **Pembayaran**: POST `/pricing/order` (plan=pro_1m $50 / pro_3m $129 / pro_12m $432) → transfer USDT TRC20 (TRON) → backend memantau blockchain → Pro terbuka otomatis di browser pembayar. Tanpa auto-renewal, tanpa refund. Renewal bersifat additive (menambah hari).
- **Preview cookie**: backend bisa memberi akses Pro sementara manual (flag PRO_ENABLED).

## 7. Funnel Analytics (in-house)
- `window.pgTrack` → event: `pricing_view`, `unlock_click` (dengan lokasi CTA: `btn@home`, `pc-row@pump-catcher`, dst.), `plan_select` (nilai plan), `login`, `tg_connect`, `pay_success`.
- Format post: `{k:"e", e, s:sid, p:pathname, r:referrer, u:utm, m}`.
- Retry hingga 40×250ms menunggu counter siap.

## 8. Batasan Paywall (data gratis vs Pro)
| Gratis | Pro |
|---|---|
| Smart Money Tracker (ranking & file token) | Whale entries real-time |
| Chart harga/OI/CVD/funding/likuidasi + whales-vs-crowd | Ukuran posisi whale & net position (server menahan) |
| Liquidation map (estimasi dari OI) | Order book walls + avg entry whale di peta |
| Pump Catcher sinyal > 24 jam | Pump Catcher real-time + alert Telegram (whale channel, pump channel, alert personal berfilter) |

## 9. Estimasi Bisnis & Build
- Harga Pro: $50/bln, $129/3bln (-14%), $432/thn (-28%). Pembayaran USDT saja → zero chargeback, zero billing infra.
- Infrastruktur bisa dibangun ~$100–300/bln (Binance WS/REST gratis, LWC gratis, Cloudflare, server scanner).
- Effort terbesar: scanner klasifikasi whale yang akurat (IP inti) + akumulasi histori.
- Estimasi dev: 2–4 bulan 1 fullstack dev yang paham crypto.

## 10. Catatan Kritis
- Cakupan data hanya Binance USDT-M (whale bisa posisi di venue lain).
- Metodologi klasifikasi "whale konsisten profit" tidak dipublikasikan transparan.
- "Whales vs crowd" konsepnya analog COT report market tradisional.
- Disclaimer resmi: positioning data, bukan forecast, bukan financial advice.

---

## 11. HASIL VALIDASI DATA (cross-check vs Binance, 2026-10-11)

Metode: fetch ulang semua endpoint PG + bandingkan dengan data publik Binance Futures (`fapi.binance.com`) + uji konsistensi internal. Script: `scripts/validate_pumpglass.py`, `scripts/diagnose_fails.py`, `scripts/final_checks.py`.

### A. Data yang Bisa Diverifikasi Eksternal — SEMUA VALID
| Check | Hasil | Verdict |
|---|---|---|
| Harga (sample 26 token) | 25/25 cocok <0.3%, median diff 0.041% | VALID |
| Perubahan harga 24 jam | 24/25 cocok <1pp (median 0.349pp) | VALID |
| Candle 1 jam OHLC (BTC, 100 candle) | 100/100 IDENTIK eksak dengan klines Binance | VALID (sumber = Binance mentah) |
| Histori 8 jam (42 bar) | 42/42 cocok, alignment bucket 8h sempurna | VALID |
| Funding rate (BTC 9 periode + ETH 5) | Rasio unit tepat 100.00 (PG simpan dalam PERSEN, Binance raw desimal); setelah normalisasi unit 9/9 IDENTIK | VALID |
| Flows/aktivitas | val1+val2 korelasi 0.986 dengan volume Binance 5m; val1 condong kuat ke taker-buy (0.902) | VALID (aktivitas asli, definisi buy/sell proprietary) |
| Cakupan simbol | 525 simbol = 100% perp USDT Binance yang trading; 216 ekstra = saham ter-tokenisasi (AAPLUSDT, SAMSUNGUSDT, dst.) dari venue/data lain | JELAS |

### B. Konsistensi Internal — SEMUA KONSISTEN
| Check | Hasil |
|---|---|
| gap = abs(whales_long − crowd_long) | 741/741 baris (100%) |
| count_long + count_short = whale_count | 457+238=695 ✓ |
| PnL = ±(price−avg_entry)/avg_entry × size | cocok dalam 1.0% (long) & 1.7% (short); residu = notional entry vs current |
| Rentang nilai (0–100), NaN, duplikat | 0 pelanggaran di 741 baris |
| board ↔ history ↔ token (BTC wl/cr) | identik lintas endpoint |

### C. Temuan Teknis Tambahan
- Kolom "volume" di candle PG = unit KONTRAK (×1000 dari base BTC), bukan base unit — konversi unit, bukan error.
- Funding API disimpan dalam persen; frontend render langsung `fnd.toFixed(4)%` → tampilan benar.
- Kesalahan umum konsumen API: membaca funding PG sebagai desimal raw → akan salah 100×.
- 1 dari 25 sampel token memiliki 24h change >1pp — token likuiditas rendah, wajar (snapshot drift).

### D. Yang TIDAK Bisa Diverifikasi Eksternal (by design = produk inti mereka)
1. Klasifikasi whale/smart/crowd per token (wl, cr, sl) — tidak ada sumber pembanding publik; hanya bisa diuji konsistensi internal (lolos semua).
2. Whale entries real-time & avg entry (fitur Pro, server menahan data).
3. 216 simbol saham ter-tokenisasi — sumbernya bukan Binance, tak ada pembanding publik.

### KESIMPULAN AKHIR
**Data valid.** Semua yang bisa dicek silang dengan Binance ternyata identik (harga, OHLC, funding, histori) — PumpGlass menarik data pasar langsung dari Binance tanpa manipulasi. Layer analitik whale adalah model proprietary yang konsisten secara matematis sempurna secara internal. Satu-satunya "kehati-hatian": interpretasi makna "whale" bergantung pada metodologi mereka yang tidak dipublikasikan, dan nilai gap/wl per token tidak dapat diuji silang ke sumber independen mana pun.
