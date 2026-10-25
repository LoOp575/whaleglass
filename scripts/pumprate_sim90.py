#!/usr/bin/env python3
# PUMP RATE - replay panjang ~86 hari (config terpilih user: candle bakar chg >= 1.5%)
import json, time, statistics
from urllib import request as urlreq
from datetime import datetime, timezone, timedelta
from concurrent.futures import ThreadPoolExecutor, as_completed

WIB = timezone(timedelta(hours=7))
HOSTS = ["https://data-api.binance.vision", "https://api.binance.com", "https://api1.binance.com"]
PAGES = 8  # ~8300 candle 15m ~= 86 hari

def http_json(path, params, retries=2):
    qs = "&".join(f"{k}={v}" for k, v in params.items())
    last = None
    for host in HOSTS:
        for a in range(retries + 1):
            try:
                req = urlreq.Request(host + path + "?" + qs, headers={"User-Agent": "sim/1.0"})
                with urlreq.urlopen(req, timeout=15) as r:
                    return json.loads(r.read().decode())
            except Exception as e:
                last = e
                time.sleep(0.6)
    raise RuntimeError(f"all hosts failed: {last}")

def top_symbols(n):
    rows = []
    for t in http_json("/api/v3/ticker/24hr", {}):
        s = t.get("symbol", "")
        if not s.endswith("USDT"):
            continue
        if s.endswith(("UPUSDT", "DOWNUSDT", "BULLUSDT", "BEARUSDT")):
            continue
        base = s[:-4]
        if base in {"USDC","FDUSD","TUSD","BUSD","DAI","EUR","AEUR","USDP","PAXG","USD1","XUSD","EURI"}:
            continue
        try:
            rows.append((s, float(t["quoteVolume"])))
        except Exception:
            pass
    rows.sort(key=lambda x: -x[1])
    return [s for s, _ in rows[:n]]

def get_klines(s, pages):
    all_k, end = [], None
    for _ in range(pages):
        params = {"symbol": s, "interval": "15m", "limit": 1000}
        if end:
            params["endTime"] = end
        k = http_json("/api/v3/klines", params)
        if not k:
            break
        all_k = k + all_k
        end = k[0][0] - 1
        if len(k) < 1000:
            break
    return all_k

def mfi_series(h, l, c, v, period=14):
    n = len(c)
    out = [None] * n
    for i in range(period, n):
        pos = neg = 0.0
        for j in range(i - period + 1, i + 1):
            tp = (h[j] + l[j] + c[j]) / 3.0
            tp0 = (h[j - 1] + l[j - 1] + c[j - 1]) / 3.0
            mf = tp * v[j]
            if tp > tp0:
                pos += mf
            elif tp < tp0:
                neg += mf
        out[i] = 100.0 if neg == 0 else (50.0 if pos == neg else 100.0 - 100.0 / (1.0 + pos / neg))
    return out

def rolling(v, w=20):
    n = len(v)
    out = [None] * n
    s = 0.0
    for i in range(n):
        s += v[i]
        if i >= w:
            s -= v[i - w]
        if i >= w - 1:
            out[i] = s / w
    return out

def ts(ms):
    return datetime.fromtimestamp(ms / 1000, WIB).strftime("%d %b %H:%M")

CONFIGS = [
    ("C TERPILIH  (quiet<0.8x, bakar vol>=2.0x, chg>=1.5%)", 0.8, 2.0, 0.015),
    ("A referensi (quiet<0.8x, bakar vol>=2.0x, chg>=1.0%)", 0.8, 2.0, 0.010),
    ("C vol ketat (quiet<0.8x, bakar vol>=2.5x, chg>=1.5%)", 0.8, 2.5, 0.015),
    ("C quiet ketat(quiet<0.7x, bakar vol>=2.0x, chg>=1.5%)", 0.7, 2.0, 0.015),
]

def analyze(s):
    k = get_klines(s, PAGES)
    n = len(k)
    if n < 200:
        return None
    h = [float(x[2]) for x in k]
    l = [float(x[3]) for x in k]
    c = [float(x[4]) for x in k]
    v = [float(x[5]) for x in k]
    tt = [int(x[0]) for x in k]
    m = mfi_series(h, l, c, v)
    ma = rolling(v, 20)
    out = {"sym": s, "n": n, "t0": tt[0], "t1": tt[-1],
           "b_n": 0, "b_p3": 0, "b_p5": 0, "b_m2": [], "mlo": 0, "mall": 0,
           "cfg": [{"trig": 0, "p3": 0, "p5": 0, "m2": [], "r2": [],
                    "th_t": [0, 0, 0], "th_p3": [0, 0, 0], "syms": {}} for _ in CONFIGS],
           "ex": []}
    for i in range(60, n - 16):
        out["mall"] += 1
        if m[i] is not None and m[i] < 30:
            out["mlo"] += 1
        e = c[i]
        mx2 = max(h[i + 1:i + 9]) / e - 1
        out["b_n"] += 1
        if mx2 >= 0.03:
            out["b_p3"] += 1
        if mx2 >= 0.05:
            out["b_p5"] += 1
        out["b_m2"].append(mx2)
    for ci, (name, q, iv, cg) in enumerate(CONFIGS):
        last = -99
        r = out["cfg"][ci]
        for i in range(60, n - 16):
            if i - last < 8:
                continue
            if m[i - 1] is None or ma[i - 2] is None or ma[i - 1] is None or ma[i] is None:
                continue
            if not (m[i - 1] < 30):
                continue
            if not (v[i - 2] < q * ma[i - 2] and v[i - 1] < q * ma[i - 1]):
                continue
            if not (v[i] >= iv * ma[i]):
                continue
            chg = c[i] / c[i - 1] - 1
            if chg < cg:
                continue
            last = i
            e = c[i]
            mx2 = max(h[i + 1:i + 9]) / e - 1
            mx4 = max(h[i + 1:i + 17]) / e - 1
            ret2 = c[min(i + 8, n - 1)] / e - 1
            r["trig"] += 1
            if mx2 >= 0.03:
                r["p3"] += 1
            if mx2 >= 0.05:
                r["p5"] += 1
            r["m2"].append(mx2)
            r["r2"].append(ret2)
            r["syms"][s] = r["syms"].get(s, 0) + 1
            th = min(2, i * 3 // n)
            r["th_t"][th] += 1
            if mx2 >= 0.03:
                r["th_p3"][th] += 1
            if ci == 0:
                out["ex"].append((mx2, mx4, ts(tt[i]), s, m[i - 1], v[i] / ma[i], chg * 100, ret2, c[i]))
    return out

def main():
    t0 = time.time()
    syms = top_symbols(50)
    print(f"replay panjang: {len(syms)} pair, ~{PAGES * 1000} candle 15m/symbol (~{PAGES * 1000 / 96:.0f} hari)")
    results = []
    with ThreadPoolExecutor(max_workers=5) as pool:
        futs = {pool.submit(analyze, s): s for s in syms}
        done = 0
        for f in as_completed(futs):
            done += 1
            try:
                r = f.result()
                if r:
                    results.append(r)
            except Exception as e:
                print(f"  skip {futs[f]}: {e}")
            if done % 10 == 0:
                print(f"  ... {done}/{len(syms)} symbol ({time.time() - t0:.0f}s)")
    if not results:
        print("tidak ada data")
        return
    b_n = sum(r["b_n"] for r in results)
    b_p3 = sum(r["b_p3"] for r in results)
    b_p5 = sum(r["b_p5"] for r in results)
    b_m2 = [x for r in results for x in r["b_m2"]]
    mfi_lo = sum(r["mlo"] for r in results)
    mfi_all = sum(r["mall"] for r in results)
    bp3 = b_p3 / b_n * 100
    bp5 = b_p5 / b_n * 100
    spans = sorted((r["t1"] - r["t0"]) / 86400000 for r in results)
    med_days = statistics.median(spans)
    g0 = datetime.fromtimestamp(min(r["t0"] for r in results) / 1000, WIB).strftime("%d %b %Y")
    g1 = datetime.fromtimestamp(max(r["t1"] for r in results) / 1000, WIB).strftime("%d %b %Y")
    print(f"\nsymbol ok: {len(results)} | rentang data: {g0} s/d {g1} WIB | median {med_days:.0f} hari/symbol")
    print(f"candle baseline: {b_n} | regime MFI14<30: {mfi_lo / mfi_all * 100:.1f}%")
    print(f"BASELINE: P(2h max>=3%)={bp3:.1f}%  P(>=5%)={bp5:.1f}%  median max2h={statistics.median(b_m2) * 100:.2f}%")
    print()
    print(f"{'config':52s} {'trig':>5s} {'P>=3%@2h':>9s} {'lift':>6s} {'P>=5%@2h':>9s} {'med mx2h':>9s} {'med ret2h':>10s}")
    for ci, (name, q, iv, cg) in enumerate(CONFIGS):
        trig = sum(r["cfg"][ci]["trig"] for r in results)
        if trig == 0:
            print(f"{name:52s} {0:5d}")
            continue
        p3 = sum(r["cfg"][ci]["p3"] for r in results) / trig * 100
        p5 = sum(r["cfg"][ci]["p5"] for r in results) / trig * 100
        m2 = [x for r in results for x in r["cfg"][ci]["m2"]]
        r2 = [x for r in results for x in r["cfg"][ci]["r2"]]
        lift = f"{p3 / bp3:5.2f}x" if bp3 > 0 else "  inf"
        print(f"{name:52s} {trig:5d} {p3:8.1f}% {lift:>6s} {p5:8.1f}% {statistics.median(m2) * 100:8.2f}% {statistics.median(r2) * 100:9.2f}%")
    # detail config C (terpilih)
    trigC = sum(r["cfg"][0]["trig"] for r in results)
    th_t = [sum(r["cfg"][0]["th_t"][k] for r in results) for k in range(3)]
    th_p3 = [sum(r["cfg"][0]["th_p3"][k] for r in results) for k in range(3)]
    print(f"\nSTABILITAS per sepertiga periode (config C, {trigC} trigger):")
    labels = ["1/3 lama", "1/3 tengah", "1/3 baru"]
    for k in range(3):
        pct = th_p3[k] / th_t[k] * 100 if th_t[k] else 0
        print(f"  {labels[k]:10s}: {th_t[k]:3d} trigger, P(>=3%@2h)={pct:5.1f}%")
    alert_day = trigC / med_days if med_days else 0
    print(f"ritme alert config C: {alert_day:.1f}/hari untuk 50 pair (≈{trigC} alert / {med_days:.0f} hari)")
    print("sebaran symbol terbanyak (C):")
    sc = {}
    for r in results:
        for s2, cnt in r["cfg"][0]["syms"].items():
            sc[s2] = sc.get(s2, 0) + cnt
    for s2, cnt in sorted(sc.items(), key=lambda x: -x[1])[:8]:
        print(f"  {s2:14s} {cnt}x")
    ex = [e for r in results for e in r["ex"]]
    print("\nCONTOH ALERT (C, 8 terbaik):")
    for mx2, mx4, tt, s2, mf, vx, ch, r2, px in sorted(ex, key=lambda x: -x[0])[:8]:
        print(f"  {tt} WIB | {s2:12s} | MFI {mf:4.1f} | vol {vx:4.1f}x | bakar +{ch:4.1f}% | 2h max {mx2 * 100:+6.1f}% | 4h max {mx4 * 100:+6.1f}% | close+2h {r2 * 100:+5.1f}%")
    print("CONTOH YANG GAGAL (C, 4 terburuk):")
    for mx2, mx4, tt, s2, mf, vx, ch, r2, px in sorted(ex, key=lambda x: x[0])[:4]:
        print(f"  {tt} WIB | {s2:12s} | MFI {mf:4.1f} | vol {vx:4.1f}x | bakar +{ch:4.1f}% | 2h max {mx2 * 100:+6.1f}% | 4h max {mx4 * 100:+6.1f}% | close+2h {r2 * 100:+5.1f}%")
    print(f"\n(selesai {time.time() - t0:.0f}s)")

main()
