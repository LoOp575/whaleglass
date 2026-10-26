#!/usr/bin/env/python3
"""
pumprate_prodcheck.py — verifikasi trigger lewat DATA PERSIS ENGINE (READ-ONLY)
Sumber: https://whaleglass.vercel.app/api/klines (getKlines = fapi futures, sama
dgn yang dipakai pumprateStep). Replikasi PERSIS detectPumprate config C.
Pertanyaan: adakah TRIGGER PENUH di data futures SETELAH deploy fix (25 Okt
14:02 UTC)? Kalau ADA dan rows=0 → bug pipeline engine. Kalau TIDAK ADA →
rows=0 benar (pump spot ≠ trigger futures).
"""
import json, math, time, urllib.request
from datetime import datetime, timezone, timedelta

DEPLOY_TS = datetime(2026, 10, 25, 14, 2, tzinfo=timezone.utc).timestamp()
MFI_MAX, QUIET_X, BURN_VOLX, BURN_CHG, MA_WIN = 30.0, 0.8, 2.0, 0.015, 20

def wib(ts):
    return datetime.fromtimestamp(ts, timezone.utc).astimezone(
        timezone(timedelta(hours=8))).strftime("%d %b %H:%M")

def fetch(sym, limit=500):
    url = f"https://whaleglass.vercel.app/api/klines?symbol={sym}&interval=15m&limit={limit}"
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "wg-prodcheck/1"}), timeout=60) as r:
        d = json.loads(r.read().decode())
    inner = d.get("klines") or {}
    k = inner.get("klines") if isinstance(inner, dict) else inner
    k = k or []
    return [{"time": x["time"], "high": x["high"], "low": x["low"],
             "close": x["close"], "volume": x["volume"]} for x in k]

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

def scan(sym):
    k = fetch(sym)
    n = len(k)
    now = time.time()
    if n < 61:
        print(f"  [{sym}] data kurang: {n} candle")
        return
    trig, burns = [], []
    for i in range(60, n - 1):
        mfi = mfi_at(k, i - 1)
        ma0 = ma_vol(k, i)
        if mfi is None or ma0 is None: continue
        ma2, ma1 = ma_vol(k, i - 2), ma_vol(k, i - 1)
        q2 = bool(ma2 and k[i - 2]["volume"] < QUIET_X * ma2)
        q1 = bool(ma1 and k[i - 1]["volume"] < QUIET_X * ma1)
        chg = k[i]["close"] / k[i - 1]["close"] - 1.0
        volx = k[i]["volume"] / ma0
        ts = k[i]["time"] + 900
        if chg >= BURN_CHG:
            burns.append((ts, chg * 100, volx, mfi, q2, q1,
                          mfi < MFI_MAX and q2 and q1 and volx >= BURN_VOLX))
        if mfi < MFI_MAX and q2 and q1 and chg >= BURN_CHG and volx >= BURN_VOLX:
            trig.append({"ts": ts, "chg": round(chg * 100, 2), "volx": round(volx, 2),
                         "mfi": round(mfi, 1)})
    print(f"\n===== {sym} (futures via produksi, {n} candle ~{(now - k[0]['time'])/3600:.0f} jam) =====")
    last_close = k[n - 2]["time"] + 900
    print(f"  candle closed terakhir: close {wib(last_close)} WIB")
    print(f"  TRIGGER PENUH (futures): {len(trig)}")
    for t in trig:
        age_h = (now - t["ts"]) / 3600
        post = "  <-- SETELAH DEPLOY FIX (harus ketangkap!)" if t["ts"] >= DEPLOY_TS else ""
        print(f"    close {wib(t['ts'])} WIB | +{t['chg']}% | volx {t['volx']} | MFI {t['mfi']} | umur {age_h:.1f}j{post}")
    print("  candle bakar chg>=1.5% terakhir (wib | chg | volx | MFI i-1 | senyap i-2/i-1 | trigger):")
    for ts, chg, volx, mfi, q2, q1, ok in burns[-10:]:
        print(f"    {wib(ts)} | +{chg:5.2f}% | {volx:5.2f}x | {mfi:5.1f} | {'YA' if q2 else 'no'}/{'YA' if q1 else 'no'} | {'TRIGGER!' if ok else 'gagal'}")

if __name__ == "__main__":
    for s in ("SOLVUSDT", "ATUSDT", "ERAUSDT"):
        try:
            scan(s)
        except Exception as e:
            print(f"[{s}] gagal: {e}")
        time.sleep(1)
