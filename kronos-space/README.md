---
title: Kronos WhaleGlass Shadow
emoji: 🔮
colorFrom: indigo
colorTo: purple
sdk: docker
app_port: 7860
pinned: false
---

# Kronos Shadow API — WhaleGlass

Pengamat candle (shadow observer, BUKAN pengambil keputusan): menerima konteks
candle OHLCV lalu memprediksi candle-candle berikutnya memakai
[Kronos-small](https://huggingface.co/NeoQuasar/Kronos-small) (24.7M params) di CPU.

## Endpoint

### GET /health
Status model. Contoh balikan:
```json
{"ok": true, "ready": true, "model": "NeoQuasar/Kronos-small", "device": "cpu", "uptimeSec": 340}
```

### POST /predict
Dua mode input:

**Mode 1 — cukup symbol** (API ambil candle sendiri dari Binance Futures):
```json
{"symbol": "MANAUSDT", "interval": "15m", "lookback": 288, "horizon": 24}
```

**Mode 2 — kirim candle mentah** (untuk replay/backtest, tanpa Binance):
```json
{
  "interval": "15m",
  "horizon": 24,
  "candles": [
    {"t": 1760000000, "open": 0.21, "high": 0.22, "low": 0.205, "close": 0.218, "volume": 1000, "amount": 215},
    {"t": 1760000900, "open": 0.218, "high": 0.23, "low": 0.216, "close": 0.227, "volume": 1200, "amount": 266}
  ]
}
```

Parameter opsional: `sampleCount` (1-8, makin besar makin stabil tapi makin lambat),
`T` (default 1.0), `topP` (default 0.9).

Contoh balikan:
```json
{
  "ok": true,
  "symbol": "MANAUSDT",
  "interval": "15m",
  "horizon": 24,
  "elapsedSec": 3.4,
  "summary": {
    "lastClose": 0.218,
    "predClose": 0.231,
    "predReturnPct": 5.96,
    "predPeakReturnPct": 8.1,
    "predTroughReturnPct": -1.2,
    "direction": "up"
  },
  "candles": [{"t": 1760000900, "open": 0.219, "high": 0.222, "low": 0.217, "close": 0.220}]
}
```

## Catatan
- `lookback` maksimal 512 (batas context Kronos-small); default 288 candle = 3 hari @ 15m.
- Kalau env `WG_SPACE_KEY` diisi, semua request `/predict` wajib header `X-WG-Key: <nilai>`.
- Prediksi = probabilitas, bukan kepastian. Akurasi dinilai WhaleGlass via data `kronos_shadow`.
- Kode model di-vendor dari [shiyu-coder/Kronos](https://github.com/shiyu-coder/Kronos) (MIT).
