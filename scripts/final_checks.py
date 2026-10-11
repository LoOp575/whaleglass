#!/usr/bin/env python3
"""Final precise checks: funding ratio full precision + flows volume ratio."""
import json
import statistics
import urllib.request

PG = "https://pumpglass.com/smart-money/api"
FAPI = "https://fapi.binance.com/fapi/v1"
HDR = {"User-Agent": "Mozilla/5.0", "Accept": "application/json"}


def get(url):
    req = urllib.request.Request(url, headers=HDR)
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode())


# 1. FUNDING full precision ratio
print("1. FUNDING — rasio unit presisi penuh (harapan: tepat 100 = PG simpan dalam %)")
pg_fund = get(f"{PG}/funding?symbol=BTCUSDT")
bn_frate = get(f"{FAPI}/fundingRate?symbol=BTCUSDT&limit=10")
bn_map = {int(x["fundingTime"] // 1000): float(x["fundingRate"]) for x in bn_frate}
ratios = []
for t, rate in pg_fund["rows"][-10:]:
    if t in bn_map:
        ratios.append(rate / bn_map[t])
        print(f"   ts={t}  PG_stored={rate:+.8f}  BN_raw={bn_map[t]:+.8f}  "
              f"ratio={rate/bn_map[t]:.2f}")
print(f"   median ratio: {statistics.median(ratios):.2f} "
      f"({'SESUAI — PG pakai unit persen' if abs(statistics.median(ratios)-100)<5 else 'ANOMALI'})")

# after unit fix: are values identical?
ok = sum(1 for t, rate in pg_fund["rows"][-10:]
         if t in bn_map and abs(rate - bn_map[t] * 100) / max(abs(bn_map[t] * 100), 1e-12) < 0.02)
print(f"   setelah koreksi unit: {ok} dari {len(ratios)} identik (<2%)")

# 2. FLOWS volume ratio
print()
print("2. FLOWS — rasio (val1+val2) vs volume Binance")
pg_flows = get(f"{PG}/flows?symbol=BTCUSDT")
bn_k5m = get(f"{FAPI}/klines?symbol=BTCUSDT&interval=5m&limit=200")
bn = {int(k[0] // 1000): float(k[5]) for k in bn_k5m}
rs = [(r[2] + r[3]) / bn[r[0]] for r in pg_flows["rows"] if r[0] in bn and bn[r[0]] > 0]
print(f"   n={len(rs)} | median rasio = {statistics.median(rs):.2f} | "
      f"min {min(rs):.2f} | max {max(rs):.2f}")

# 3. ETHUSDT sanity on funding too (different symbol)
print()
print("3. FUNDING ETHUSDT — cek silang simbol kedua")
pg_f2 = get(f"{PG}/funding?symbol=ETHUSDT")
bn_f2 = get(f"{FAPI}/fundingRate?symbol=ETHUSDT&limit=5")
bn2 = {int(x["fundingTime"] // 1000): float(x["fundingRate"]) for x in bn_f2}
r2 = [rate / bn2[t] for t, rate in pg_f2["rows"][-5:] if t in bn2]
if r2:
    print(f"   median ratio ETH: {statistics.median(r2):.2f}")
