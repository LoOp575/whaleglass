#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Ambil ticker 24j utk 8 simbol mockup web (1 call publik, read-only)."""
import json
import urllib.request

PICKS = ["IRYSUSDT", "ALTUSDT", "PHAUSDT", "MAGMAUSDT",
         "BULLAUSDT", "PROMUSDT", "AVAUSDT", "BMTUSDT"]

req = urllib.request.Request(
    "https://fapi.binance.com/fapi/v1/ticker/24hr",
    headers={"User-Agent": "wg-sim/1.0"})
with urllib.request.urlopen(req, timeout=15) as r:
    rows = json.loads(r.read().decode())

out = {}
for t in rows:
    if t["symbol"] in PICKS:
        out[t["symbol"]] = {
            "last": float(t["lastPrice"]),
            "low": float(t["lowPrice"]),
            "chg": float(t["priceChangePercent"]),
            "qv": float(t["quoteVolume"]),
        }

with open("/home/z/my-project/scripts/mock_tickers.json", "w") as f:
    json.dump(out, f, indent=1)
print(json.dumps(out, indent=1))
