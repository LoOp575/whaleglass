#!/usr/bin/env/python3
"""
pumprate_whymiss.py — KENAPA pump-pump itu GAK ketangkap Pump Rate? (READ-ONLY)
Bukan edit project: cuma data publik Binance buat bedah setiap candle pump
(>= +1.5%) dalam ~59 jam terakhir, cek 3 syarat engine satu-satu:
  [A] MFI14 < 30 di candle i-1
  [B] 2 candle senyap (i-2,i-1): vol < 0.8x MA20 (MA inclusive diri)
  [C] vol >= 2.0x MA20 di candle bakar (chg >= +1.5% = syarat masuk sampel)
Verdict per pump = syarat yang GAGAL. Trigger penuh = gak ada yang gagal.
"""
import sys, time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta

sys.path.insert(0, "/home/z/my-project/scripts")
from pumprate_livecheck import (http_json, get_symbols, mfi_at, ma_vol,
                                NCAND, MFI_MAX, QUIET_X, BURN_VOLX, BURN_CHG)

LIVE_TS = datetime(2026, 10, 25, 2, 58, tzinfo=timezone.utc).timestamp()

def wib(ts):
    return datetime.fromtimestamp(ts, timezone.utc).astimezone(
        timezone(timedelta(hours=8))).strftime("%d %b %H:%M")

def analyze(sym):
    try:
        raw = http_json("/api/v3/klines", {"symbol": sym, "interval": "15m", "limit": NCAND})
        k = [{"time": int(r[0]) / 1000.0, "high": float(r[2]), "low": float(r[3]),
              "close": float(r[4]), "volume": float(r[5])} for r in raw]
    except Exception:
        return []
    n = len(k)
    out = []
    for i in range(60, n - 1):  # candle closed saja (elem terakhir = berjalan)
        chg = k[i]["close"] / k[i - 1]["close"] - 1.0
        if chg < BURN_CHG:
            continue
        mfi = mfi_at(k, i - 1)
        ma0 = ma_vol(k, i)
        if mfi is None or ma0 is None:
            continue
        ma2, ma1 = ma_vol(k, i - 2), ma_vol(k, i - 1)
        q2 = bool(ma2 and k[i - 2]["volume"] < QUIET_X * ma2)
        q1 = bool(ma1 and k[i - 1]["volume"] < QUIET_X * ma1)
        volx = k[i]["volume"] / ma0
        reasons = []
        if mfi >= MFI_MAX:
            reasons.append("MFI")
        if not (q2 and q1):
            reasons.append("SENYAP")
        if volx < BURN_VOLX:
            reasons.append("VOL")
        out.append({"sym": sym, "ts": k[i]["time"] + 900.0,
                    "chg": round(chg * 100.0, 2), "volx": round(volx, 2),
                    "mfi": round(mfi, 1), "q2": q2, "q1": q1,
                    "why": "+".join(reasons) if reasons else "TRIGGER-PENUH"})
    return out

def main():
    now = time.time()
    print(f"[whymiss] start {datetime.now(timezone.utc):%d %b %H:%M UTC} | "
          f"bedah SEMUA candle pump >=+{BURN_CHG*100:.1f}% dalam ~59 jam", flush=True)
    syms = get_symbols(200)
    print(f"[whymiss] koin: {len(syms)} (top USDT by quoteVol, min $1M)", flush=True)
    pumps = []
    with ThreadPoolExecutor(8) as ex:
        for lst in ex.map(analyze, syms):
            pumps.extend(lst)
    pumps.sort(key=lambda x: -x["ts"])
    hrs = (NCAND - 60 - 1) * 0.25

    print(f"\n===== FUNNEL PUMP ~{hrs:.0f} JAM TERAKHIR ({len(syms)} koin) =====")
    tot = len(pumps)
    big = [p for p in pumps if p["chg"] >= 3.0]
    trig = [p for p in pumps if p["why"] == "TRIGGER-PENUH"]
    big_trig = [p for p in big if p["why"] == "TRIGGER-PENUH"]
    print(f"total candle pump >=+1.5%        : {tot}  ({tot/hrs:.1f}/jam)")
    print(f"  di antaranya pump BESAR >=+3%  : {len(big)}  ({len(big)/hrs:.1f}/jam)")
    print(f"TRIGGER PENUH (lolos 3 syarat)   : {len(trig)}  | versi >=+3%: {len(big_trig)}")
    print(f"-> filter buang {100*(1-len(trig)/tot):.1f}% pump biasa "
          f"(versi >=+3%: {100*(1-len(big_trig)/len(big)) if big else 0:.1f}%)")

    # breakdown alasan gagal (bisa overlap)
    n_mfi = sum(1 for p in pumps if "MFI" in p["why"])
    n_sen = sum(1 for p in pumps if "SENYAP" in p["why"])
    n_vol = sum(1 for p in pumps if "VOL" in p["why"])
    print(f"\nalasan gagal (overlap boleh, dari {tot} pump):")
    print(f"  MFI>=30 di i-1 (udah gak oversold) : {n_mfi} ({100*n_mfi/tot:.0f}%)")
    print(f"  SENYAP gagal (volume udah rame)    : {n_sen} ({100*n_sen/tot:.0f}%)")
    print(f"  VOL gagal (pump tipis <2x MA20)    : {n_vol} ({100*n_vol/tot:.0f}%)")

    # klaim user: "MFI<30 lalu pump" — seberapa sering beneran terjadi?
    mfi_low = [p for p in pumps if p["mfi"] < MFI_MAX]
    mfi_low_trig = [p for p in mfi_low if p["why"] == "TRIGGER-PENUH"]
    print(f"\nklaim 'MFI<30 lalu langsung pump': {len(mfi_low)}/{tot} pump "
          f"({100*len(mfi_low)/tot:.0f}%) beneran MFI<30 di candle sebelum pump")
    print(f"  dari {len(mfi_low)} itu, yang juga 2-senyap + vol>=2x = {len(mfi_low_trig)} "
          f"({100*len(mfi_low_trig)/len(mfi_low) if mfi_low else 0:.0f}%) — SISANYA GAGAL SENYAP/VOL")
    if mfi_low:
        lows = sorted(p["mfi"] for p in mfi_low)
        med = lows[len(lows)//2]
        print(f"  median MFI i-1 dari {len(mfi_low)} pump ini: {med}")

    # trigger penuh: ada yang sejak deploy?
    since = [p for p in trig if p["ts"] >= LIVE_TS]
    print(f"\nTRIGGER PENUH SEJAK DEPLOY 02:58 WIB: {len(since)}")
    for p in since:
        print(f"  {wib(p['ts'])} | {p['sym']:<12} | +{p['chg']}% | volx {p['volx']} | MFI {p['mfi']}")
    if trig:
        last = max(trig, key=lambda p: p["ts"])
        print(f"trigger penuh TERAKHIR: {wib(last['ts'])} {last['sym']} +{last['chg']}% "
              f"(umur {(now-last['ts'])/3600:.1f} jam)")

    print("\n===== 20 PUMP TERBESAR ~59 JAM (baru->lama urut ts; verdict = alasan gagal) =====")
    print("waktu (WIB)      | koin        | bakar  | volx  | MFI i-1 | senyap i-2/i-1 | verdict")
    for p in sorted(pumps, key=lambda x: -x["chg"])[:20]:
        print(f"{wib(p['ts'])} | {p['sym']:<11} | +{p['chg']:>5.2f}% | {p['volx']:>5.2f}x | "
              f"{p['mfi']:>7.1f} | {'YA' if p['q2'] else 'no':>2}/{('YA' if p['q1'] else 'no'):<2}           | {p['why']}")

if __name__ == "__main__":
    main()
