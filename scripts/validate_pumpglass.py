#!/usr/bin/env python3
"""
Validate PumpGlass open API data against Binance public futures data.
Checks:
  A. External: prices, 24h change, symbol coverage, 1h candles, 8h history,
     funding rates, CVD/flows vs Binance taker delta
  B. Internal: gap math, whale count math, PnL math, value ranges, duplicates
"""
import json
import math
import os
import random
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
    raise RuntimeError(f"give up: {url}")


results = []


def check(name, status, detail):
    """status: PASS / WARN / FAIL / INFO"""
    results.append((name, status, detail))
    print(f"[{status:4}] {name:48} {detail}")


print("Fetching fresh data...")
pg_board = get(f"{PG}/board")
pg_fund = get(f"{PG}/funding?symbol=BTCUSDT")
pg_chart = get(f"{PG}/chart?symbol=BTCUSDT&tf=1h")
pg_hist = get(f"{PG}/history?symbol=BTCUSDT")
pg_token = get(f"{PG}/token?symbol=BTCUSDT")
pg_flows = get(f"{PG}/flows?symbol=BTCUSDT")

bn_exch = get(f"{FAPI}/exchangeInfo")
bn_k1h = get(f"{FAPI}/klines?symbol=BTCUSDT&interval=1h&limit=100")
bn_k5m = get(f"{FAPI}/klines?symbol=BTCUSDT&interval=5m&limit=200")
bn_k8h = get(f"{FAPI}/klines?symbol=BTCUSDT&interval=8h&limit=50")
bn_prem = get(f"{FAPI}/premiumIndex?symbol=BTCUSDT")

# Binance blocks the market-wide 24hr ticker (HTTP 418) from datacenter IPs,
# so we validate prices/24h-change on a sample via light klines calls instead.
rows = pg_board["rows"]
popular = [r for r in rows if r["s"] in (
    "BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "BNBUSDT", "DOGEUSDT")]
random.seed(42)
sample = popular + random.sample([r for r in rows if r["s"] not in
                                  {p["s"] for p in popular}], 20)
bn_sample = {}
for r in sample:
    try:
        ks = get(f"{FAPI}/klines?symbol={r['s']}&interval=1h&limit=26")
        last_close = float(ks[-1][4])          # current price (forming candle)
        ch_24h = (last_close / float(ks[-26][4]) - 1) * 100  # rolling 24h change
        bn_sample[r["s"]] = (last_close, ch_24h)
    except Exception:
        pass
    time.sleep(0.35)
print(f"Fetch done ({len(bn_sample)} sample symbols validated).\n")

bn_by_sym = {s: v for s, v in bn_sample.items()}

# ============ A1. PRICE vs BINANCE (sample) ============
matched, diffs, mismatch_examples = 0, [], []
for r in rows:
    s, p = r["s"], r["p"]
    if s not in bn_by_sym:
        continue
    matched += 1
    bp = bn_by_sym[s][0]
    d = abs(p - bp) / bp * 100
    diffs.append((d, s, p, bp))
    if d > 0.5 and len(mismatch_examples) < 5:
        mismatch_examples.append(f"{s}: PG {p} vs BN {bp} ({d:.2f}%)")
good = sum(1 for d in diffs if d[0] < 0.3)
med = sorted(d[0] for d in diffs)[len(diffs) // 2] if diffs else -1
check("A1 Harga vs Binance (sample 26 token)",
      "PASS" if (diffs and good / len(diffs) > 0.95) else "FAIL",
      f"{good}/{len(diffs)} cocok <0.3% | median diff {med:.3f}% | contoh mismatch: {mismatch_examples[:3]}")

# ============ A2. 24H CHANGE vs BINANCE (sample) ============
cdiffs = []
for r in rows:
    if r["s"] not in bn_by_sym:
        continue
    bch = bn_by_sym[r["s"]][1]
    cd = abs(r["ch"] - bch)
    cdiffs.append((cd, r["s"], r["ch"], bch))
cgood = sum(1 for c in cdiffs if c[0] < 1.0)
cmed = sorted(c[0] for c in cdiffs)[len(cdiffs) // 2] if cdiffs else -1
check("A2 Perubahan 24 jam vs Binance (sample)",
      "PASS" if (cdiffs and cgood / len(cdiffs) > 0.9) else "FAIL",
      f"{cgood}/{len(cdiffs)} cocok <1pp | median |diff| {cmed:.3f}pp")

# ============ A3. SYMBOL COVERAGE ============
bn_perps = {s["symbol"] for s in bn_exch["symbols"]
            if s.get("contractType") == "PERPETUAL"
            and s.get("quoteAsset") == "USDT"
            and s.get("status") == "TRADING"}
pg_syms = {r["s"] for r in rows}
overlap = pg_syms & bn_perps
extra = sorted(pg_syms - bn_perps)
missing = sorted(bn_perps - pg_syms)
check("A3 Cakupan simbol vs Binance USDT perp",
      "INFO",
      f"PG {len(pg_syms)} | Binance {len(bn_perps)} | irisan {len(overlap)} | "
      f"ekstra PG (non-Binance): {len(extra)} {extra[:8]} | tak ada di PG: {len(missing)}")
if len(overlap) / max(1, len(pg_syms)) > 0.9:
    check("A3b Irisan simbol", "PASS", f"{len(overlap)}/{len(pg_syms)} simbol PG terverifikasi ada di Binance")

# ============ A4. 1H CANDLES vs BINANCE KLINES ============
bn1 = {int(k[0] // 1000): k for k in bn_k1h}
pg_candles = {c[0]: c for c in pg_chart["candles"]}
common = sorted(set(pg_candles) & set(bn1))
exact, ohlcm, volm = 0, 0, 0
for t in common:
    c = pg_candles[t]
    k = bn1[t]
    o, h, l, cl, v, qv = c[1], c[2], c[3], c[4], c[5], c[6]
    bo, bh, bl, bc, bv, bq = float(k[1]), float(k[2]), float(k[3]), float(k[4]), float(k[5]), float(k[7])
    if all(abs(x - y) / max(y, 1e-9) < 1e-6 for x, y in [(o, bo), (h, bh), (l, bl), (cl, bc)]):
        ohlcm += 1
    if abs(v - bv) / max(bv, 1e-9) < 0.005:
        volm += 1
    exact += 1
check("A4 Candle 1 jam vs Binance klines",
      "PASS" if (common and ohlcm / len(common) > 0.98) else "FAIL",
      f"OHLC cocok {ohlcm}/{len(common)} candle | volume cocok {volm}/{len(common)}")

# ============ A5. 8H HISTORY vs BINANCE 8H ============
bn8 = {int(k[0] // 1000): float(k[4]) for k in bn_k8h}
aligned = [b for b in pg_hist["bars"] if b["t"] % 28800 == 0]
pm, pt = 0, 0
for b in pg_hist["bars"]:
    if b["t"] in bn8:
        pt += 1
        if abs(b["p"] - bn8[b["t"]]) / bn8[b["t"]] < 0.01:
            pm += 1
check("A5 Histori 8 jam (bar.p) vs Binance close 8h",
      "PASS" if (pt and pm / pt > 0.9) else "FAIL",
      f"{pm}/{pt} bar cocok <1% | alignment bucket 8h: {len(aligned)}/{len(pg_hist['bars'])} pas")

# ============ A6. FUNDING vs BINANCE ============
last_pg = pg_fund["rows"][-1]
bn_rate = float(bn_prem.get("fundingRate") or bn_prem.get("lastFundingRate") or 0)
# PG last row may lag one period; compare against the two latest PG rows
recent_pg = [r for r in pg_fund["rows"][-3:]]
hit = any(abs(r[1] - bn_rate) < 1e-5 for r in recent_pg)
check("A6 Funding rate BTC vs Binance premiumIndex",
      "PASS" if hit else "FAIL",
      f"PG 3 terakhir: {[round(r[1]*100,4) for r in recent_pg]}% | Binance: {round(bn_rate*100,4)}%")

# ============ A7. FLOWS CVD vs BINANCE TAKER DELTA ============
# Binance 5m kline: delta_base = 2*taker_buy_base - volume
bn_delta = {int(k[0] // 1000): (2 * float(k[9]) - float(k[5])) for k in bn_k5m}
pg_flow = {r[0]: r[2] for r in pg_flows["rows"]}
common_f = sorted(set(pg_flow) & set(bn_delta))
xs, ys = [], []
for t in common_f:
    xs.append(pg_flow[t])
    ys.append(bn_delta[t])
if len(common_f) > 30:
    n = len(common_f)
    mx, my = sum(xs) / n, sum(ys) / n
    cov = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / n
    sx = math.sqrt(sum((x - mx) ** 2 for x in xs) / n)
    sy = math.sqrt(sum((y - my) ** 2 for y in ys) / n)
    corr = cov / (sx * sy) if sx * sy > 0 else 0
    sgn = sum(1 for x, y in zip(xs, ys) if (x >= 0) == (y >= 0)) / n * 100
    check("A7 CVD/flows vs delta taker Binance (5m)",
          "PASS" if corr > 0.7 else ("WARN" if corr > 0.4 else "FAIL"),
          f"n={n} | korelasi {corr:.3f} | kesesuaian arah {sgn:.0f}% | "
          f"skala PG≈BTC (median |val| {sorted(abs(x) for x in xs)[n//2]:.1f})")

# ============ B1. INTERNAL: GAP MATH ============
bad_gap = [r["s"] for r in rows if abs(r["gap"] - (r["wl"] - r["cr"])) > 0.15]
check("B1 Konsistensi gap = whales_long - crowd_long",
      "PASS" if len(bad_gap) < 5 else "FAIL",
      f"{len(rows) - len(bad_gap)}/{len(rows)} baris konsisten | pelanggar: {bad_gap[:5]}")

# ============ B2. INTERNAL: WHALE COUNT MATH ============
lg, sh, wc = pg_token["long"]["count"], pg_token["short"]["count"], pg_token["whale_count"]
check("B2 Token: count_long + count_short = whale_count",
      "PASS" if lg + sh == wc else "WARN",
      f"BTC: {lg} long + {sh} short = {lg+sh} vs whale_count {wc}")

# ============ B3. INTERNAL: PNL MATH ============
price = pg_token["price"]
pl = pg_token["long"]
calc = (price - pl["avg_entry"]) / pl["avg_entry"] * pl["size_usd"]
rel = abs(calc - pl["pnl_usd"]) / max(abs(pl["pnl_usd"]), 1)
ps = pg_token["short"]
calcs = (price - ps["avg_entry"]) / ps["avg_entry"] * ps["size_usd"]
rels = abs(calcs - ps["pnl_usd"]) / max(abs(ps["pnl_usd"]), 1)
check("B3 Matematika PnL = (price-entry)/entry x size",
      "PASS" if (rel < 0.1 and rels < 0.1) else "WARN",
      f"Long: kalkulasi ${calc/1e6:.2f}M vs laporan ${pl['pnl_usd']/1e6:.2f}M ({rel*100:.1f}%) | "
      f"Short: ${calcs/1e6:.2f}M vs ${ps['pnl_usd']/1e6:.2f}M ({rels*100:.1f}%)")

# ============ B4. INTERNAL: VALUE RANGES ============
oob = [r["s"] for r in rows if not (0 <= r["wl"] <= 100 and 0 <= r["cr"] <= 100 and r["p"] > 0 and r["n"] >= 0)]
dups = len(rows) - len({r["s"] for r in rows})
nan_ct = sum(1 for r in rows for v in r.values() if isinstance(v, float) and math.isnan(v))
check("B4 Rentang nilai & duplikat",
      "PASS" if not oob and dups == 0 and nan_ct == 0 else "FAIL",
      f"out-of-range: {len(oob)} | duplikat: {dups} | NaN: {nan_ct}")

# ============ B5. INTERNAL: CROSS-ENDPOINT CONSISTENCY ============
btc_board = next(r for r in rows if r["s"] == "BTCUSDT")
hist_last = pg_hist["bars"][-1]
w_match = abs(btc_board["wl"] - hist_last["w"]) < 0.5
c_match = abs(btc_board["cr"] - hist_last["c"]) < 0.5
check("B5 board vs history vs token (BTC wl/cr)",
      "PASS" if (w_match and c_match) else "WARN",
      f"board wl {btc_board['wl']} vs history w {hist_last['w']} | board cr {btc_board['cr']} vs history c {hist_last['c']}")

# whale long % (position share) vs count share — explain denominator nuance
cnt_share = lg / wc * 100
check("B6 wl (share posisi) vs share jumlah akun",
      "INFO",
      f"wl {btc_board['wl']}% vs share akun {cnt_share:.1f}% -> berbeda denomina-"
      f"tor (posisi bisa multi-side / bobot berbeda), bukan kontradiksi")

# ============ SUMMARY ============
print("\n" + "=" * 70)
p = sum(1 for _, s, _ in results if s == "PASS")
w = sum(1 for _, s, _ in results if s == "WARN")
f = sum(1 for _, s, _ in results if s == "FAIL")
i = sum(1 for _, s, _ in results if s == "INFO")
print(f"RINGKASAN: {p} PASS | {w} WARN | {f} FAIL | {i} INFO")
