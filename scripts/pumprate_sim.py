#!/usr/bin/env python3
# PUMP RATE - simulasi rumus di data Binance 15m (standalone, read-only, public data)
# Rumus user: MFI14 < 30 -> 2 candle volume kecil -> candle bakar (vol besar + harga naik) -> alert
import json, time, statistics
from urllib import request as urlreq
from datetime import datetime, timezone, timedelta

WIB = timezone(timedelta(hours=7))
HOSTS = ["https://data-api.binance.vision", "https://api.binance.com", "https://api1.binance.com"]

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
                time.sleep(0.7)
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

def get_klines(s, pages=2):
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
    return datetime.fromtimestamp(ms / 1000, WIB).strftime("%m-%d %H:%M")

# q = batas "volume kecil" (fraksi MA20), iv = kelipatan volume candle bakar, cg = minimal kenaikan harga candle bakar
CONFIGS = [
    ("A default   (quiet<0.8x, bakar>=2.0x, chg>=1.0%)", 0.8, 2.0, 0.010),
    ("B vol ketat (quiet<0.7x, bakar>=2.5x, chg>=1.0%)", 0.7, 2.5, 0.010),
    ("C hrg ketat (quiet<0.8x, bakar>=2.0x, chg>=1.5%)", 0.8, 2.0, 0.015),
    ("D longgar   (quiet<0.9x, bakar>=1.5x, chg>=0.5%)", 0.9, 1.5, 0.005),
]

def main():
    t0 = time.time()
    syms = top_symbols(50)
    print(f"sample: {len(syms)} pair USDT terliquid, ~2000 candle 15m/symbol (~20 hari)")
    res = [{"trig": 0, "p3": 0, "p5": 0, "m2": [], "r2": [], "sym": {}} for _ in CONFIGS]
    ex = []
    b_n = b_p3 = b_p5 = 0
    b_m2 = []
    mfi_lo = mfi_all = 0
    done = 0
    for s in syms:
        try:
            k = get_klines(s, pages=2)
        except Exception as e:
            print(f"  skip {s}: {e}")
            continue
        n = len(k)
        if n < 80:
            continue
        done += 1
        h = [float(x[2]) for x in k]
        l = [float(x[3]) for x in k]
        c = [float(x[4]) for x in k]
        v = [float(x[5]) for x in k]
        t = [int(x[0]) for x in k]
        m = mfi_series(h, l, c, v)
        ma = rolling(v, 20)
        for i in range(60, n - 16):
            mfi_all += 1
            if m[i] is not None and m[i] < 30:
                mfi_lo += 1
            e = c[i]
            mx2 = max(h[i + 1:i + 9]) / e - 1
            b_n += 1
            if mx2 >= 0.03:
                b_p3 += 1
            if mx2 >= 0.05:
                b_p5 += 1
            b_m2.append(mx2)
        for ci, (name, q, iv, cg) in enumerate(CONFIGS):
            last = -99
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
                r = res[ci]
                r["trig"] += 1
                if mx2 >= 0.03:
                    r["p3"] += 1
                if mx2 >= 0.05:
                    r["p5"] += 1
                r["m2"].append(mx2)
                r["r2"].append(ret2)
                r["sym"][s] = r["sym"].get(s, 0) + 1
                if ci == 0:
                    ex.append((mx2, mx4, ts(t[i]), s, m[i - 1], v[i] / ma[i], chg * 100, ret2))
        time.sleep(0.08)
    bp3 = b_p3 / b_n * 100 if b_n else 0
    bp5 = b_p5 / b_n * 100 if b_n else 0
    print(f"\nsymbol ok: {done} | candle baseline: {b_n}")
    print(f"regime MFI14<30      : {mfi_lo / mfi_all * 100:.1f}% dari semua candle 15m")
    print(f"BASELINE semua candle: P(2h max>=3%)={bp3:.1f}%  P(>=5%)={bp5:.1f}%  median max2h={statistics.median(b_m2) * 100:.2f}%")
    print()
    hdr = f"{'config':50s} {'trig':>5s} {'P>=3%@2h':>9s} {'lift':>6s} {'P>=5%@2h':>9s} {'med mx2h':>9s} {'med ret2h':>10s}"
    print(hdr)
    for ci, (name, q, iv, cg) in enumerate(CONFIGS):
        r = res[ci]
        if r["trig"] == 0:
            print(f"{name:50s} {0:5d}      -")
            continue
        p3 = r["p3"] / r["trig"] * 100
        p5 = r["p5"] / r["trig"] * 100
        med = statistics.median(r["m2"]) * 100
        medr = statistics.median(r["r2"]) * 100
        lift = f"{p3 / bp3:5.2f}x" if bp3 > 0 else "  inf"
        print(f"{name:50s} {r['trig']:5d} {p3:8.1f}% {lift:>6s} {p5:8.1f}% {med:8.2f}% {medr:9.2f}%")
    print("\nsebaran symbol terbanyak (config A):")
    for s2, cnt in sorted(res[0]["sym"].items(), key=lambda x: -x[1])[:8]:
        print(f"  {s2:14s} {cnt}x")
    print("\nCONTOH ALERT (config A, 6 terbaik):")
    for mx2, mx4, tt, s2, mf, vx, ch, r2 in sorted(ex, key=lambda x: -x[0])[:6]:
        print(f"  {tt} WIB | {s2:12s} | MFI {mf:4.1f} | vol {vx:4.1f}x | bakar +{ch:4.1f}% | 2h max {mx2 * 100:+6.1f}% | 4h max {mx4 * 100:+6.1f}% | close+2h {r2 * 100:+5.1f}%")
    print("CONTOH YANG GAGAL (config A, 4 terburuk):")
    for mx2, mx4, tt, s2, mf, vx, ch, r2 in sorted(ex, key=lambda x: x[0])[:4]:
        print(f"  {tt} WIB | {s2:12s} | MFI {mf:4.1f} | vol {vx:4.1f}x | bakar +{ch:4.1f}% | 2h max {mx2 * 100:+6.1f}% | 4h max {mx4 * 100:+6.1f}% | close+2h {r2 * 100:+5.1f}%")
    print(f"\n(selesai {time.time() - t0:.1f}s)")

main()
