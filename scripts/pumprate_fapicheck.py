#!/usr/bin/env/python3
"""
pumprate_fapicheck.py — verifikasi trigger di data FUTURES (vault CDN) (READ-ONLY)
Engine live evaluasi klines FUTURES (/fapi/v1/klines); livecheck sebelumnya SPOT.
Vault: data.binance.vision/data/futures/um/daily/klines/{SYM}/15m/{SYM}-15m-{DATE}.zip
Replikasi PERSIS engine (pumprate.ts config C):
  MFI14 < 30 di i-1 | 2 senyap (i-2,i-1) vol<0.8x MA20 inclusive | bakar: chg>=+1.5% & vol>=2.0x MA20
"""
import io, json, math, sys, time, urllib.request, zipfile
from datetime import datetime, timezone, timedelta

VAULT = "https://data.binance.vision/data/futures/um/daily/klines"
MFI_MAX, QUIET_X, BURN_VOLX, BURN_CHG, MA_WIN = 30.0, 0.8, 2.0, 0.015, 20

def wib(ts):
    return datetime.fromtimestamp(ts, timezone.utc).astimezone(
        timezone(timedelta(hours=8))).strftime("%d %b %H:%M")

def load_day(sym, date):
    url = f"{VAULT}/{sym}/15m/{sym}-15m-{date}.zip"
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "wg-check/1"}), timeout=30) as r:
            buf = r.read()
    except Exception as e:
        return None, str(e)
    try:
        z = zipfile.ZipFile(io.BytesIO(buf))
        name = z.namelist()[0]
        rows = []
        with z.open(name) as f:
            for line in io.TextIOWrapper(f, "utf-8"):
                line = line.strip()
                if not line or line.startswith(("open_time", "====")):
                    continue
                c = line.split(",")
                t = int(c[0])
                if t > 10**14: t //= 1000          # microseconds -> ms
                if t > 10**11: t //= 1000          # ms -> s
                rows.append({"time": t, "high": float(c[2]), "low": float(c[3]),
                             "close": float(c[4]), "volume": float(c[5])})
        return rows, None
    except Exception as e:
        return None, f"zip {e}"

def mfi_at(k, j):
    if j < 14: return None
    pos = neg = 0.0
    for x in range(j - 13, j + 1):
        a, b = k[x - 1], k[x]
        tp0 = (a["high"] + a["low"] + a["close"]) / 3
        tp1 = (b["high"] + b["low"] + b["close"]) / 3
        mf = tp1 * b["volume"]
        if tp1 > tp0: pos += mf
        elif tp1 < tp0: neg += mf
    if neg == 0: return 100.0
    if pos == neg: return 50.0
    return 100.0 - 100.0 / (1.0 + pos / neg)

def ma_vol(k, j):
    if j < MA_WIN - 1: return None
    s = 0.0
    for x in range(j - MA_WIN + 1, j + 1):
        s += k[x]["volume"]
    return s / MA_WIN

def scan(sym, days):
    k = []
    errs = []
    for d in days:
        rows, e = load_day(sym, d)
        if rows is None:
            errs.append(f"{d}: {e}")
        else:
            k.extend(rows)
    # dedup antar hari (overlap boundary jarang, tapi aman)
    seen, uniq = set(), []
    for r in k:
        if r["time"] not in seen:
            seen.add(r["time"]); uniq.append(r)
    k = uniq
    if len(k) < 40:
        return None, errs, k
    trig, n = [], len(k)
    detail = []
    for i in range(20, n):
        mfi = mfi_at(k, i - 1)
        ma0 = ma_vol(k, i)
        if mfi is None or ma0 is None: continue
        ma2, ma1 = ma_vol(k, i - 2), ma_vol(k, i - 1)
        q2 = bool(ma2 and k[i - 2]["volume"] < QUIET_X * ma2)
        q1 = bool(ma1 and k[i - 1]["volume"] < QUIET_X * ma1)
        chg = k[i]["close"] / k[i - 1]["close"] - 1.0
        volx = k[i]["volume"] / ma0
        burn = chg >= BURN_CHG
        ok = (mfi < MFI_MAX) and q2 and q1 and burn and (volx >= BURN_VOLX)
        if burn:
            detail.append((k[i]["time"] + 900, chg * 100, volx, mfi, q2, q1, ok))
        if ok:
            trig.append({"ts": k[i]["time"] + 900, "chg": round(chg * 100, 2),
                         "volx": round(volx, 2), "mfi": round(mfi, 1)})
    return trig, errs, k, detail

def main():
    cases = [
        ("SOLVUSDT", ["2026-10-23", "2026-10-24", "2026-10-25"]),
        ("ATUSDT",   ["2026-10-23", "2026-10-24", "2026-10-25"]),
        ("ERAUSDT",  ["2026-10-24", "2026-10-25"]),
    ]
    for sym, days in cases:
        print(f"\n===== {sym} (futures vault, {'+'.join(days)}) =====", flush=True)
        trig, errs, k, detail = scan(sym, days)
        for e in errs:
            print(f"  [peringatan] {e}")
        if k:
            last = k[-1]
            print(f"  candle terakhir file: {wib(last['time'])} WIB (close {wib(last['time']+900)})")
        if trig is None:
            print("  data kurang — skip")
            continue
        print(f"  TRIGGER PENUH ditemukan: {len(trig)}")
        for t in trig:
            age = (time.time() - t["ts"]) / 3600
            print(f"    close {wib(t['ts'])} WIB | +{t['chg']}% | volx {t['volx']} | MFI {t['mfi']} | umur {age:.1f} jam")
        print("  detail candle bakar chg>=1.5% (futures) — wib | chg | volx | MFI i-1 | senyap i-2/i-1 | trigger:")
        for ts, chg, volx, mfi, q2, q1, ok in detail[-12:]:
            print(f"    {wib(ts)} | +{chg:5.2f}% | {volx:5.2f}x | {mfi:5.1f} | {'YA' if q2 else 'no'}/{'YA' if q1 else 'no'} | {'TRIGGER!' if ok else 'gagal'}")

if __name__ == "__main__":
    main()
