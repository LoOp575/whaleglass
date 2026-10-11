#!/usr/bin/env python3
"""Diagnose the 3 FAILs: funding timestamps, flows semantics, gap definition, PnL sign."""
import json
import math
import time
import urllib.request
import urllib.error

PG = "https://pumpglass.com/smart-money/api"
FAPI = "https://fapi.binance.com/fapi/v1"
HDR = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
    "Accept": "application/json",
}


def get(url, tries=4):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers=HDR)
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.loads(r.read().decode())
        except urllib.error.HTTPError as e:
            if e.code in (418, 429) and i < tries - 1:
                time.sleep(3 * (i + 1))
                continue
            raise


# ---------- A6 REDO: funding with timestamp matching ----------
print("=" * 66)
print("A6 REDO: Funding — match exact settlement timestamps")
pg_fund = get(f"{PG}/funding?symbol=BTCUSDT")
bn_frate = get(f"{FAPI}/fundingRate?symbol=BTCUSDT&limit=10")
bn_map = {int(x["fundingTime"] // 1000): float(x["fundingRate"]) for x in bn_frate}
pg_rows = pg_fund["rows"]
both, ok, diffs = 0, 0, []
for t, rate in pg_rows[-10:]:
    if t in bn_map:
        both += 1
        d = abs(rate - bn_map[t])
        diffs.append((t, rate * 100, bn_map[t] * 100, d * 100))
        if d < 1e-6:
            ok += 1
for t, pr, br, d in diffs:
    print(f"  ts={t}  PG={pr:+.4f}%  BN={br:+.4f}%  diff={d:.5f}pp")
print(f"  -> timestamp-matched: {ok}/{both} identik (<0.0001pp)")

# ---------- A7 REDO: flows semantics with lag tests ----------
print("=" * 66)
print("A7 REDO: Flows — lag-shift correlation + column semantics")
pg_flows = get(f"{PG}/flows?symbol=BTCUSDT")
bn_k5m = get(f"{FAPI}/klines?symbol=BTCUSDT&interval=5m&limit=200")
# Binance: open_time -> (delta_base, delta_quote)
bn = {int(k[0] // 1000): (2 * float(k[9]) - float(k[5]),
                          2 * float(k[10]) - float(k[7])) for k in bn_k5m}


def corr(xs, ys):
    n = len(xs)
    if n < 10:
        return 0
    mx, my = sum(xs) / n, sum(ys) / n
    cov = sum((a - mx) * (b - my) for a, b in zip(xs, ys)) / n
    sx = math.sqrt(sum((a - mx) ** 2 for a in xs) / n)
    sy = math.sqrt(sum((b - my) ** 2 for b in ys) / n)
    return cov / (sx * sy) if sx * sy > 0 else 0


for col, ci in [("val1", 2), ("val2", 3)]:
    best = (0, 0)
    for lag in (-600, -300, 0, 300, 600):
        xs, ys = [], []
        for r in pg_flows["rows"]:
            t = r[0] + lag
            if t in bn:
                xs.append(r[ci])
                ys.append(bn[t][0])  # base delta
        c = corr(xs, ys)
        if abs(c) > abs(best[0]):
            best = (c, lag)
    # also try quote delta at lag 0
    xs, ys = [], []
    for r in pg_flows["rows"]:
        if r[0] in bn:
            xs.append(r[ci])
            ys.append(bn[r[0]][1])
    cq = corr(xs, ys)
    # inter-column correlation
    print(f"  {col}: best base-delta corr {best[0]:+.3f} @lag {best[1]:+d}s | "
          f"quote-delta corr {cq:+.3f}")

v1 = [r[2] for r in pg_flows["rows"]]
v2 = [r[3] for r in pg_flows["rows"]]
print(f"  val1 range: [{min(v1):.1f}, {max(v1):.1f}] median |v| {sorted(abs(x) for x in v1)[len(v1)//2]:.1f}")
print(f"  val2 range: [{min(v2):.1f}, {max(v2):.1f}] median |v| {sorted(abs(x) for x in v2)[len(v2)//2]:.1f}")
print(f"  corr(val1, val2) = {corr(v1, v2):+.3f}")

# ---------- B1 DIAGNOSE: gap definition ----------
print("=" * 66)
print("B1 DIAGNOSE: gap vs wl-cr — snapshot-drift hypothesis")
board = get(f"{PG}/board")
rows = board["rows"]
devs = [(abs(r["gap"] - (r["wl"] - r["cr"])), r) for r in rows]
devs.sort(key=lambda x: -x[0])
exact = sum(1 for d, _ in devs if d < 0.15)
small = sum(1 for d, _ in devs if d < 1.5)
print(f"  |gap-(wl-cr)| < 0.15 : {exact}/741")
print(f"  |gap-(wl-cr)| < 1.5  : {small}/741")
print(f"  worst offenders:")
for d, r in devs[:6]:
    print(f"    {r['s']:16} gap={r['gap']:6}  wl-cr={r['wl']-r['cr']:6.1f}  "
          f"dev={d:5.1f}  wl24={r['wl24']:5.1f}  chg24h_wl={r['wl']-r['wl24']:+.1f}  basis={r['basis']}")
# correlation: big deviation vs big 24h whale move?
import statistics
xs = [r["wl"] - r["wl24"] for _, r in devs]
ys = [d for d, _ in devs]
xs = [r["wl"] - r["wl24"] for _, r in devs]
mx, my = statistics.mean(xs), statistics.mean(ys)
cov = sum((a - mx) * (b - my) for a, b in zip(xs, ys)) / len(xs)
sx = statistics.pstdev(xs)
sy = statistics.pstdev(ys)
print(f"  corr(|gap deviation|, |whale 24h move|) = {cov/(sx*sy):+.3f}")

# hypothesis: for basis=smart rows, gap = sl - cr?
sm = [r for r in rows if r["basis"] == "smart"]
if sm:
    oksm = sum(1 for r in sm if abs(r["gap"] - (r["sl"] - r["cr"])) < 0.15)
    print(f"  basis=smart rows: {len(sm)} | gap==sl-cr: {oksm}")
wh = [r for r in rows if r["basis"] == "whales"]
okwh = sum(1 for r in wh if abs(r["gap"] - (r["wl"] - r["cr"])) < 0.15)
print(f"  basis=whales rows: {len(wh)} | gap==wl-cr: {okwh}")

# ---------- B3 REDO: PnL with correct short sign ----------
print("=" * 66)
print("B3 REDO: PnL with short-side sign flip")
tok = get(f"{PG}/token?symbol=BTCUSDT")
price = tok["price"]
for side, d in [("long", tok["long"]), ("short", tok["short"])]:
    sign = 1 if side == "long" else -1
    calc = sign * (price - d["avg_entry"]) / d["avg_entry"] * d["size_usd"]
    rel = abs(calc - d["pnl_usd"]) / max(abs(d["pnl_usd"]), 1)
    print(f"  {side:5}: calc ${calc/1e6:+.2f}M vs reported ${d['pnl_usd']/1e6:+.2f}M  ({rel*100:.1f}%)")
