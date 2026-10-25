#!/usr/bin/env/python3
"""
pumprate_livecheck.py — FUNNEL LIVE untuk diskusi Pump Rate (READ-ONLY).
Bukan edit project: cuma numpang data publik Binance buat ngukur seberapa
langka 3 syarat itu di pasar SAAT INI + replay 60 jam kebelakang.

Rumus persis engine src/lib/market/pumprate.ts (config C sim90):
  MFI14 < 30 di candle i-1
  2 candle senyap (i-2,i-1): vol < 0.8x MA20 (MA inclusive diri)
  candle bakar i: chg >= +1.5% DAN vol >= 2.0x MA20
  cooldown 2 jam / koin (8 candle)
"""
import json, math, time, urllib.request, urllib.parse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

ENDPOINTS = ["https://data-api.binance.vision",
              "https://api.binance.com",
              "https://api1.binance.com"]
NCAND = 300          # 300 x 15m = 75 jam data
WARMUP = 60          # sama dgn engine (sim mulai eval index 60)
MFI_MAX, QUIET_X, BURN_VOLX, BURN_CHG = 30.0, 0.8, 2.0, 0.015
COOL_CANDLES = 8     # 2 jam
LIVE_TS = datetime(2026, 10, 25, 2, 58, tzinfo=timezone.utc).timestamp()  # deploy READY

STABLES = {"USDC","FDUSD","TUSD","BUSD","DAI","EURI","EUR","AEUR","USD1","XUSD",
           "USDP","PYUSD","USDS","USDE","BUSD","SUSD","USDT"}

def http_json(path, params=None):
    last = None
    for ep in ENDPOINTS:
        try:
            url = ep + path + (("?" + urllib.parse.urlencode(params)) if params else "")
            req = urllib.request.Request(url, headers={"User-Agent": "wg-livecheck/1"})
            with urllib.request.urlopen(req, timeout=20) as r:
                return json.loads(r.read().decode())
        except Exception as e:
            last = e
    raise last

def get_symbols(n=522):
    t = None
    for ep in ENDPOINTS:  # ambil ticker terlengkap
        try:
            req = urllib.request.Request(ep + "/api/v3/ticker/24hr",
                                         headers={"User-Agent": "wg-livecheck/1"})
            with urllib.request.urlopen(req, timeout=30) as r:
                data = json.loads(r.read().decode())
            if t is None or len(data) > len(t):
                t = data
            if len(t) > 1500:
                break
        except Exception:
            continue
    rows = []
    for d in t:
        s = d["symbol"]
        if not s.endswith("USDT"):
            continue
        base = s[:-4]
        if base in STABLES or base.endswith(("UP", "DOWN", "BULL", "BEAR")):
            continue
        qv = float(d.get("quoteVolume") or 0)
        if qv < 1_000_000:
            continue
        rows.append((s, qv))
    rows.sort(key=lambda x: -x[1])
    return [s for s, _ in rows[:n]]

def mfi_at(k, j):
    if j < 14:
        return None
    pos = neg = 0.0
    for x in range(j - 13, j + 1):
        a, b = k[x - 1], k[x]
        tp0 = (a["high"] + a["low"] + a["close"]) / 3
        tp1 = (b["high"] + b["low"] + b["close"]) / 3
        mf = tp1 * b["volume"]
        if tp1 > tp0:
            pos += mf
        elif tp1 < tp0:
            neg += mf
    if neg == 0:
        return 100.0
    if pos == neg:
        return 50.0
    return 100.0 - 100.0 / (1.0 + pos / neg)

def ma_vol(k, j, w=20):
    if j < w - 1:
        return None
    s = 0.0
    for x in range(j - w + 1, j + 1):
        v = k[x]["volume"]
        if v is None or not math.isfinite(v):
            return None
        s += v
    return s / w

def analyze(sym, now):
    try:
        raw = http_json("/api/v3/klines", {"symbol": sym, "interval": "15m", "limit": NCAND})
        k = [{"time": int(r[0]) / 1000.0, "high": float(r[2]), "low": float(r[3]),
              "close": float(r[4]), "volume": float(r[5])} for r in raw]
    except Exception:
        return None
    n = len(k)
    out = {"sym": sym, "ncand": n, "mfi_ok": 0, "mfi_quiet": 0, "burn_alone": 0,
           "raw_trig": [], "mfi_now": None, "quiet_now": False, "ch_now": None}
    for i in range(WARMUP, n - 1):          # candle closed (elem terakhir = berjalan)
        prev = mfi_at(k, i - 1)
        ma2, ma1, ma0 = ma_vol(k, i - 2), ma_vol(k, i - 1), ma_vol(k, i)
        if prev is None or ma2 is None or ma1 is None or ma0 is None:
            continue
        quiet = (k[i - 2]["volume"] < QUIET_X * ma2) and (k[i - 1]["volume"] < QUIET_X * ma1)
        if prev < MFI_MAX:
            out["mfi_ok"] += 1
            if quiet:
                out["mfi_quiet"] += 1
        chg = k[i]["close"] / k[i - 1]["close"] - 1.0
        burn = (chg >= BURN_CHG) and (k[i]["volume"] >= BURN_VOLX * ma0)
        if burn:
            out["burn_alone"] += 1
            if prev < MFI_MAX and quiet:
                f2 = (k[i + 8]["high"] / k[i]["close"] - 1.0) if (i + 8) < n else None
                out["raw_trig"].append({
                    "ts": k[i]["time"] + 900.0,
                    "mfi": round(prev, 1),
                    "volx": round(k[i]["volume"] / ma0, 1),
                    "chg": round(chg * 100.0, 2),
                    "f2": (round(f2 * 100.0, 2) if f2 is not None else None),
                    "age_h": round((now - (k[i]["time"] + 900.0)) / 3600.0, 1)})
    # snapshot kondisi SAAT INI (candle closed terakhir)
    i = n - 2
    if i - 2 >= 0:
        m = mfi_at(k, i - 1)
        ma2, ma1 = ma_vol(k, i - 2), ma_vol(k, i - 1)
        if m is not None and ma2 is not None and ma1 is not None:
            out["mfi_now"] = round(m, 1)
            out["quiet_now"] = bool(k[i - 2]["volume"] < QUIET_X * ma2 and
                                    k[i - 1]["volume"] < QUIET_X * ma1)
            out["ch_now"] = round((k[i]["close"] / k[i - 1]["close"] - 1.0) * 100.0, 2)
    return out

def wib(ts):
    return datetime.fromtimestamp(ts, timezone.utc).astimezone(
        timezone(__import__("datetime").timedelta(hours=8))).strftime("%d %b %H:%M")

def main():
    now = time.time()
    print(f"[livecheck] start {datetime.now(timezone.utc):%d %b %H:%M UTC} | live-deploy {wib(LIVE_TS)} WIB")
    syms = get_symbols(522)
    print(f"[livecheck] symbols: {len(syms)} (top USDT by quoteVol, min $1M)")
    res = []
    with ThreadPoolExecutor(8) as ex:
        for r in ex.map(lambda s: analyze(s, now), syms):
            if r:
                res.append(r)
    print(f"[livecheck] analyzed: {len(res)}/{len(syms)} (gagal fetch = skip)")

    tot_candles = sum(r["ncand"] - WARMUP - 1 for r in res if r["ncand"] > WARMUP + 1)
    tot_mfi = sum(r["mfi_ok"] for r in res)
    tot_mq = sum(r["mfi_quiet"] for r in res)
    tot_burn = sum(r["burn_alone"] for r in res)

    # cooldown dedup per koin (pola sim: i - last < 8)
    alerts = []
    per_last = {}
    for r in res:
        last = -10**9
        kept = []
        for t in sorted(r["raw_trig"], key=lambda x: x["ts"]):
            if (t["ts"] - last) / 900.0 >= COOL_CANDLES:
                kept.append(t)
                last = t["ts"]
        for t in kept:
            alerts.append({"sym": r["sym"], **t})
    alerts.sort(key=lambda x: -x["ts"])

    hrs = NCAND * 0.25 - WARMUP * 0.25
    print("\n===== FUNNEL 60 JAM TERAKHIR (522 koin x ~59h) =====")
    print(f"total candle dievaluasi        : {tot_candles:,} (symbol-candle)")
    print(f"[A] MFI14<30 di i-1            : {tot_mfi:,} ({100.0*tot_mfi/tot_candles:.1f}%)")
    print(f"[A+B] + 2 candle senyap        : {tot_mq:,} ({100.0*tot_mq/tot_candles:.1f}%)")
    print(f"[C] candle bakar SAJA (>=1.5% & vol>=2x, TANPA syarat MFI): {tot_burn:,} ({100.0*tot_burn/tot_candles:.2f}%)")
    print(f"[A+B+C] TRIGGER penuh (alert)  : {len(alerts)} dalam ~{hrs:.0f} jam = {len(alerts)/hrs*24:.1f}/hari (522 koin)")
    kill = (1 - len(alerts) / tot_burn) * 100 if tot_burn else 0
    print(f"filter MFI+senyap membuang     : {kill:.1f}% dari semua pump biasa")

    print("\n===== DAFTAR TRIGGER 60 JAM (baru -> lama) =====")
    print("waktu (WIB)        | simbol      | MFI i-1 | volx | bakar  | 2h max | umur")
    for a in alerts[:25]:
        f2 = f"{a['f2']:+.1f}%" if a["f2"] is not None else "  n/a "
        live = " <-- SEJAK LIVE" if a["ts"] >= LIVE_TS else ""
        print(f"{wib(a['ts'])} | {a['sym']:<11} | {a['mfi']:>7.1f} | {a['volx']:>4.1f}x | {a['chg']:>5.2f}% | {f2} | {a['age_h']:.1f}j{live}")

    since_live = [a for a in alerts if a["ts"] >= LIVE_TS]
    print(f"\ntrigger SEJAK LIVE 02:58 WIB: {len(since_live)}")
    for a in since_live:
        print(f"  {wib(a['ts'])} | {a['sym']:<11} | MFI {a['mfi']} | volx {a['volx']} | bakar +{a['chg']}%")

    print("\n===== KONDISI PASAR SAAT INI (candle closed terakhir) =====")
    mfi30 = [r for r in res if r["mfi_now"] is not None and r["mfi_now"] < 30]
    armed = [r for r in mfi30 if r["quiet_now"]]
    print(f"koin dengan MFI<30 sekarang            : {len(mfi30)}/{len(res)}")
    print(f"koin MFI<30 + 2 senyap (tinggal nunggu bakar): {len(armed)}")
    for r in sorted(armed, key=lambda x: x["mfi_now"])[:10]:
        print(f"  {r['sym']:<12} MFI {r['mfi_now']:>5.1f} | chg candle ini {r['ch_now']:+.2f}%")
    print("\ncontoh koin MFI paling dalam (belum tentu senyap):")
    for r in sorted([r for r in res if r["mfi_now"] is not None], key=lambda x: x["mfi_now"])[:8]:
        print(f"  {r['sym']:<12} MFI {r['mfi_now']:>5.1f} | senyap: {'YA' if r['quiet_now'] else 'tidak'} | chg {r['ch_now']:+.2f}%")

if __name__ == "__main__":
    main()
