#!/usr/bin/env python3
"""Final confirmations: gap=abs(wl-cr), flows=buy/sell volumes, funding x100 check."""
import json
import math
import re
import urllib.request

PG = "https://pumpglass.com/smart-money/api"
FAPI = "https://fapi.binance.com/fapi/v1"
HDR = {"User-Agent": "Mozilla/5.0", "Accept": "application/json"}


def get(url):
    req = urllib.request.Request(url, headers=HDR)
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode())


# ---------- 1. GAP = ABS(wl - cr)? ----------
print("=" * 66)
print("1. HIPOTESIS: gap = |whales_long - crowd_long|")
board = get(f"{PG}/board")
rows = board["rows"]
ok = sum(1 for r in rows if abs(r["gap"] - abs(r["wl"] - r["cr"])) < 0.15)
print(f"   gap == |wl-cr|: {ok}/741 rows ({ok/len(rows)*100:.1f}%)")
btw = next(r for r in rows if r["s"] == "BTWUSDT")
print(f"   BTWUSDT fresh: gap={btw['gap']} | |wl-cr|={abs(btw['wl']-btw['cr']):.1f} "
      f"(wl={btw['wl']}, cr={btw['cr']})")

# ---------- 2. FLOWS = buy/sell volumes? ----------
print("=" * 66)
print("2. HIPOTESIS: flows val1/val2 = taker buy / sell volume (BTC)")
pg_flows = get(f"{PG}/flows?symbol=BTCUSDT")
bn_k5m = get(f"{FAPI}/klines?symbol=BTCUSDT&interval=5m&limit=200")
# open_time -> (taker_buy_base, taker_sell_base, total_base)
bn = {int(k[0] // 1000): (float(k[9]), float(k[5]) - float(k[9]), float(k[5]))
      for k in bn_k5m}
pairs = [(r, bn[r[0]]) for r in pg_flows["rows"] if r[0] in bn]


def corr(xs, ys):
    n = len(xs)
    mx, my = sum(xs) / n, sum(ys) / n
    cov = sum((a - mx) * (b - my) for a, b in zip(xs, ys)) / n
    sx = math.sqrt(sum((a - mx) ** 2 for a in xs) / n)
    sy = math.sqrt(sum((b - my) ** 2 for b in ys) / n)
    return cov / (sx * sy) if sx * sy > 0 else 0


v1 = [r[2] for r, _ in pairs]
v2 = [r[3] for r, _ in pairs]
buy = [b[0] for _, b in pairs]
sell = [b[1] for _, b in pairs]
tot = [b[2] for _, b in pairs]
print(f"   n={len(pairs)}")
print(f"   corr(val1, taker_buy)  = {corr(v1, buy):+.3f}")
print(f"   corr(val2, taker_sell) = {corr(v2, sell):+.3f}")
print(f"   corr(val1+val2, total_vol) = {corr([a+b for a, b in zip(v1, v2)], tot):+.3f}")
ratio = [b / (a + b) for a, b in zip(v1, v2) if a + b > 0]
mr = sorted(ratio)[len(ratio) // 2]
print(f"   median val2/(val1+val2) = {mr:.3f} (0.5 = seimbang buy/sell)")

# scale ratio on biggest bar
big = max(pairs, key=lambda pr: pr[0][2] + pr[0][3])
print(f"   bar terbesar: val1+val2={big[0][2]+big[0][3]:.0f} vs BN total={big[1][2]:.0f} "
      f"-> rasio {(big[0][2]+big[0][3])/big[1][2]:.2f}")

# ---------- 3. FUNDING x100: how does the frontend format it? ----------
print("=" * 66)
print("3. FUNDING x100 — cek format di frontend (chart.js)")
with open("/home/z/my-project/pg-chart.js") as f:
    js = f.read()
pats = re.findall(r'.{80}funding.{120}', js, re.I)
shown = 0
for p in pats:
    t = " ".join(p.split())
    if any(k in t for k in ("%", "100", "format", "toFixed", "rate")) and shown < 6:
        print("   >", t[:190])
        shown += 1
