"""
Kronos Shadow API — untuk WhaleGlass, jalan di Hugging Face Space (CPU gratis).

Peran: PENGAMAT (shadow observer), BUKAN hakim.
- Input : konteks candle OHLCV (diambil dari Binance Futures, atau dikirim langsung)
- Output: prediksi candle ke depan + ringkasan arah (up / flat / down)

WhaleGlass yang mencatat dan menilai akurasi tebakan ini (TrackEvent: kronos_shadow).
API ini tidak pernah memutus apa pun — hasil prediksi hanya informasi.

Model default: Kronos-small (24.7M params, context 512) — ringan untuk CPU.
Ganti model via env: KRONOS_MODEL_ID / KRONOS_TOKENIZER_ID.
"""

import os
import re
import time
import logging
import threading
from typing import List, Optional

import pandas as pd
import requests
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

import torch
from model import Kronos, KronosTokenizer, KronosPredictor

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("kronos-api")

MODEL_ID = os.environ.get("KRONOS_MODEL_ID", "NeoQuasar/Kronos-small")
TOKENIZER_ID = os.environ.get("KRONOS_TOKENIZER_ID", "NeoQuasar/Kronos-Tokenizer-base")
MAX_CONTEXT = int(os.environ.get("KRONOS_MAX_CONTEXT", "512"))
API_KEY = os.environ.get("WG_SPACE_KEY", "").strip()  # opsional: shared secret
BINANCE_FAPI = "https://fapi.binance.com"

SYMBOL_RE = re.compile(r"^[A-Z0-9]{5,20}$")
INTERVALS = {
    "1m": 60, "3m": 180, "5m": 300, "15m": 900,
    "30m": 1800, "1h": 3600, "2h": 7200, "4h": 14400,
}

STARTED_AT = time.time()
_state = {"ready": False}
_predictor = None
_predict_lock = threading.Lock()

app = FastAPI(title="Kronos Shadow API", version="0.1.0")


class PredictIn(BaseModel):
    """Dua mode input: (a) symbol -> API ambil candle Binance Futures,
    atau (b) candles -> daftar candle mentah {t?, open, high, low, close, volume?, amount?}."""
    symbol: Optional[str] = None
    interval: str = "15m"
    lookback: int = Field(default=288, ge=32, le=512)
    horizon: int = Field(default=24, ge=1, le=128)
    candles: Optional[List[dict]] = None
    sampleCount: int = Field(default=1, ge=1, le=8)
    T: float = Field(default=1.0, ge=0.1, le=2.0)
    topP: float = Field(default=0.9, ge=0.1, le=1.0)


@app.on_event("startup")
def load_model():
    global _predictor
    t0 = time.time()
    log.info("memuat tokenizer %s ...", TOKENIZER_ID)
    tokenizer = KronosTokenizer.from_pretrained(TOKENIZER_ID)
    log.info("memuat model %s ...", MODEL_ID)
    model = Kronos.from_pretrained(MODEL_ID)
    _predictor = KronosPredictor(model, tokenizer, max_context=MAX_CONTEXT)
    _state["ready"] = True
    log.info("model siap dalam %.1f detik (device=%s)", time.time() - t0, _predictor.device)


@app.get("/")
def root():
    return {"service": "kronos-shadow", "ok": True, "docs": "/docs"}


@app.get("/health")
def health():
    return {
        "ok": True,
        "ready": _state["ready"],
        "model": MODEL_ID,
        "device": str(getattr(_predictor, "device", "loading...")),
        "uptimeSec": round(time.time() - STARTED_AT),
    }


def check_key(x_wg_key: Optional[str]):
    if API_KEY and x_wg_key != API_KEY:
        raise HTTPException(status_code=401, detail="X-WG-Key salah/kosong")


def fetch_binance(symbol: str, interval: str, lookback: int):
    r = requests.get(
        f"{BINANCE_FAPI}/fapi/v1/klines",
        params={"symbol": symbol.upper(), "interval": interval, "limit": lookback},
        timeout=15,
    )
    if r.status_code != 200:
        raise HTTPException(status_code=502, detail=f"Binance {r.status_code}: {r.text[:200]}")
    out = []
    for k in r.json():
        out.append({
            "t": int(k[0] // 1000),
            "open": float(k[1]), "high": float(k[2]),
            "low": float(k[3]), "close": float(k[4]),
            "volume": float(k[5]), "amount": float(k[7]),
        })
    return out


def build_frame(candles: List[dict], interval: str):
    if len(candles) < 32:
        raise HTTPException(status_code=400, detail="Minimal 32 candle dibutuhkan")
    step = INTERVALS.get(interval)
    if not step:
        raise HTTPException(status_code=400, detail=f"interval harus salah dari {list(INTERVALS)}")

    now_s = int(time.time())
    ts = []
    for i, c in enumerate(candles):
        t = c.get("t")
        ts.append(float(t if t is not None else now_s - (len(candles) - i) * step))

    df = pd.DataFrame({
        "open":   [float(c["open"]) for c in candles],
        "high":   [float(c["high"]) for c in candles],
        "low":    [float(c["low"]) for c in candles],
        "close":  [float(c["close"]) for c in candles],
        "volume": [float(c.get("volume") or 0) for c in candles],
        "amount": [float(c.get("amount") or 0) for c in candles],
    })
    if df.isnull().values.any():
        raise HTTPException(status_code=400, detail="Ada NaN di data candle")

    x_ts = pd.to_datetime(pd.Series(ts), unit="s")
    y_ts = pd.to_datetime(pd.Series([ts[-1] + step * (i + 1) for i in range(128)]), unit="s")
    return df, x_ts, step, ts[-1]


def summarize(df, pred_df):
    last_close = float(df["close"].iloc[-1])
    pred_close = float(pred_df["close"].iloc[-1])
    ret_pct = (pred_close / last_close - 1.0) * 100.0
    peak_pct = (float(pred_df["high"].max()) / last_close - 1.0) * 100.0
    trough_pct = (float(pred_df["low"].min()) / last_close - 1.0) * 100.0
    if ret_pct > 0.3:
        direction = "up"
    elif ret_pct < -0.3:
        direction = "down"
    else:
        direction = "flat"
    return {
        "lastClose": round(last_close, 8),
        "predClose": round(pred_close, 8),
        "predReturnPct": round(ret_pct, 2),
        "predPeakReturnPct": round(peak_pct, 2),
        "predTroughReturnPct": round(trough_pct, 2),
        "direction": direction,
    }


@app.post("/predict")
def predict(body: PredictIn, x_wg_key: Optional[str] = Header(default=None)):
    check_key(x_wg_key)
    if not _state["ready"]:
        raise HTTPException(status_code=503, detail="Model masih loading, coba 30-60 detik lagi")

    if body.candles:
        symbol = "custom"
        candles = body.candles
    else:
        if not body.symbol or not SYMBOL_RE.match(body.symbol.strip().upper()):
            raise HTTPException(status_code=400, detail="Isi 'symbol' (mis. MANAUSDT) atau kirim 'candles'")
        symbol = body.symbol.strip().upper()
        candles = fetch_binance(symbol, body.interval, body.lookback)

    df, x_ts, step, last_t = build_frame(candles, body.interval)
    y_ts = pd.to_datetime(
        pd.Series([last_t + step * (i + 1) for i in range(body.horizon)]), unit="s"
    )

    t0 = time.time()
    with _predict_lock:
        pred_df = _predictor.predict(
            df=df, x_timestamp=x_ts, y_timestamp=y_ts,
            pred_len=body.horizon, T=body.T, top_p=body.topP,
            sample_count=body.sampleCount, verbose=False,
        )
    elapsed = round(time.time() - t0, 2)

    pred_candles = [
        {
            "t": int(last_t) + step * (i + 1),
            "open": round(float(r["open"]), 8), "high": round(float(r["high"]), 8),
            "low": round(float(r["low"]), 8), "close": round(float(r["close"]), 8),
        }
        for i, (_, r) in enumerate(pred_df.iterrows())
    ]

    return {
        "ok": True,
        "symbol": symbol,
        "interval": body.interval,
        "model": MODEL_ID,
        "inputCandles": len(df),
        "horizon": body.horizon,
        "elapsedSec": elapsed,
        "summary": summarize(df, pred_df),
        "candles": pred_candles,
    }
