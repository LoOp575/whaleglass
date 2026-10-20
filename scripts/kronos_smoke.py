# Smoke test lokal: validasi rantai Kronos (kode vendor + download hub + predict)
# Jalankan: cd /home/z/my-project/kronos-space && .venv/bin/python ../scripts/kronos_smoke.py
import sys
import time

sys.path.insert(0, "/home/z/my-project/kronos-space")

import numpy as np
import pandas as pd

from model import Kronos, KronosTokenizer, KronosPredictor

import os

MODEL_ID = os.environ.get("KRONOS_MODEL_ID", "NeoQuasar/Kronos-mini")          # mini dulu — download kecil, logika sama
TOKENIZER_ID = os.environ.get("KRONOS_TOKENIZER_ID", "NeoQuasar/Kronos-Tokenizer-2k")

t0 = time.time()
print("loading", MODEL_ID, "...")
tok = KronosTokenizer.from_pretrained(TOKENIZER_ID)
model = Kronos.from_pretrained(MODEL_ID)
pred = KronosPredictor(model, tok, max_context=512)
print("load OK dalam %.1f detik (device=%s)" % (time.time() - t0, pred.device))

# candle sintetis: tren naik pelan + noise, 288 candle @ 15m
n, step = 288, 900
now = int(time.time()) // step * step
ts = [now - (n - i) * step for i in range(n)]
rng = np.random.default_rng(7)
base = 0.20 + np.arange(n) * 0.00005
noise = rng.normal(0, 0.002, n)
close = base + noise
open_ = close + np.roll(noise, 1) * 0.5
high = np.maximum(open_, close) + np.abs(rng.normal(0, 0.001, n))
low = np.minimum(open_, close) - np.abs(rng.normal(0, 0.001, n))
vol = np.abs(rng.normal(1000, 200, n))
amt = vol * close
df = pd.DataFrame({"open": open_, "high": high, "low": low, "close": close, "volume": vol, "amount": amt})
x_ts = pd.to_datetime(pd.Series([float(t) for t in ts]), unit="s")
y_ts = pd.to_datetime(pd.Series([float(ts[-1] + step * (i + 1)) for i in range(24)]), unit="s")

t0 = time.time()
pdf = pred.predict(df=df, x_timestamp=x_ts, y_timestamp=y_ts,
                   pred_len=24, T=1.0, top_p=0.9, sample_count=1, verbose=False)
print("predict OK dalam %.2f detik, bentuk=%s" % (time.time() - t0, pdf.shape))

last_close = float(close[-1])
pred_close = float(pdf["close"].iloc[-1])
print("lastClose=%.5f  predClose=%.5f  ret=%.2f%%" % (last_close, pred_close, (pred_close / last_close - 1) * 100))
print(pdf.head(3)[["open", "high", "low", "close"]].round(5))
print("SMOKE TEST PASS")
