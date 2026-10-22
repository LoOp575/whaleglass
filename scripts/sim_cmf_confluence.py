#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
SIMULASI OFFLINE — MFI(14) + CMF(20) confluence di WhaleGlass.
Read-only: narik klines PUBLIK dari Binance fapi, hitung pakai rumus proposal,
render seperti apa output tool nanti. TIDAK menyentuh kode project.

Rumus (identik dgn proposal diskusi):
  MFI14(15m): TP=(H+L+C)/3; MF=TP*V; arah TP naik/turun; 100-100/(1+pos/neg)
  CMF20(15m): m=(2C-H-L)/(H-L) per candle (H==L -> 0); sum(m*V)/sum(V)
  Slope 3 bar: dMFI>=+5 naik / <=-5 turun; dCMF>=+0.03 naik / <=-0.03 turun

Klasifikasi 6 state (prioritas dari atas):
  1. FADING       dMFI<=-5 DAN dCMF<=-0.03            (dua-duanya melemah)
  2. CONFIRMED    MFI>=80 DAN CMF>=+0.20              (momentum+akumulasi searah)
  3. MOMO-ONLY    MFI>=80 DAN CMF<+0.20               (momentum tanpa konfirmasi)
  4. ACCUMULATING CMF>=+0.20 DAN MFI<55               (jejak akumulasi pre-pump)
  5. HOLDING      dMFI<=-5 DAN CMF>=+0.20             (momentum cool, duit nahan)
  6. NETRAL       sisanya
"""

import json
import math
import time
import urllib.request
from datetime import datetime, timedelta, timezone

FAPI = "https://fapi.binance.com"
WIB = timezone(timedelta(hours=7))

MFI_N, CMF_N, SLOPE_K = 14, 20, 3
THR_MFI_HOT, THR_CMF_STRONG, THR_MFI_WARM = 80.0, 0.20, 55.0
THR_DMFI, THR_DCMF = 5.0, 0.03


def http_json(path, params=""):
    url = f"{FAPI}{path}" + (f"?{params}" if params else "")
    req = urllib.request.Request(url, headers={"User-Agent": "wg-sim/1.0"})
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.loads(r.read().decode())


def klines15m(symbol, limit=300):
    rows = http_json("/fapi/v1/klines", f"symbol={symbol}&interval=15m&limit={limit}")
    out = []
    for k in rows:
        out.append({
            "t": int(k[0]) // 1000, "o": float(k[1]), "h": float(k[2]),
            "l": float(k[3]), "c": float(k[4]), "v": float(k[5]),
        })
    return out


def mfi14(win):
    """win: >= MFI_N+1 candle closed terakhir."""
    if win is None or len(win) < MFI_N + 1:
        return None
    pos = neg = 0.0
    for i in range(1, len(win)):
        a, b = win[i - 1], win[i]
        if not (math.isfinite(b["c"]) and math.isfinite(b["v"])):
            continue
        tp0 = (a["h"] + a["l"] + a["c"]) / 3
        tp1 = (b["h"] + b["l"] + b["c"]) / 3
        mf = tp1 * b["v"]
        if tp1 > tp0:
            pos += mf
        elif tp1 < tp0:
            neg += mf
    if pos + neg <= 0:
        return None
    if neg <= 0:
        return 100.0
    if pos <= 0:
        return 0.0
    return 100 - 100 / (1 + pos / neg)


def cmf20(win):
    """win: >= CMF_N candle closed terakhir."""
    if win is None or len(win) < CMF_N:
        return None
    num = den = 0.0
    for k in win[-CMF_N:]:
        rng = k["h"] - k["l"]
        m = (2 * k["c"] - k["h"] - k["l"]) / rng if rng > 0 else 0.0
        num += m * k["v"]
        den += k["v"]
    if den <= 0:
        return None
    return num / den


def state_at(closed, idx):
    """Semua metrik di indeks candle closed ke-idx (inklusif)."""
    upto = closed[: idx + 1]
    mfi = mfi14(upto[-(MFI_N + 1):])
    cmf = cmf20(upto)
    mfi3 = cmf3 = None
    if len(upto) >= MFI_N + 1 + SLOPE_K:
        mfi3 = mfi14(upto[: -(SLOPE_K)][-(MFI_N + 1):])
    if len(upto) >= CMF_N + SLOPE_K:
        cmf3 = cmf20(upto[:-SLOPE_K])
    dmfi = mfi - mfi3 if (mfi is not None and mfi3 is not None) else None
    dcmf = cmf - cmf3 if (cmf is not None and cmf3 is not None) else None
    return mfi, cmf, dmfi, dcmf


def classify(mfi, cmf, dmfi, dcmf):
    if mfi is None or cmf is None:
        return "N/A"
    if dmfi is not None and dcmf is not None and dmfi <= -THR_DMFI and dcmf <= -THR_DCMF:
        return "FADING"
    if mfi >= THR_MFI_HOT and cmf >= THR_CMF_STRONG:
        return "CONFIRMED"
    if mfi >= THR_MFI_HOT and cmf < THR_CMF_STRONG:
        return "MOMO-ONLY"
    if cmf >= THR_CMF_STRONG and mfi < THR_MFI_WARM:
        return "ACCUMULATING"
    if dmfi is not None and dmfi <= -THR_DMFI and cmf >= THR_CMF_STRONG:
        return "HOLDING"
    return "NETRAL"


TAG_ICON = {
    "CONFIRMED": "\u2705", "MOMO-ONLY": "\u26a0\ufe0f", "FADING": "\u274c",
    "HOLDING": "\U0001f4a7", "ACCUMULATING": "\U0001f575\ufe0f",
    "NETRAL": "\u00b7", "N/A": "–",
}


def fmt_price(p):
    if p >= 1000:
        return f"{p:,.2f}"
    if p >= 1:
        return f"{p:.4f}"
    if p >= 0.01:
        return f"{p:.5f}"
    return f"{p:.8f}".rstrip("0")


def fmt_usd(x):
    if x >= 1e9:
        return f"${x/1e9:.2f}B"
    if x >= 1e6:
        return f"${x/1e6:.1f}M"
    if x >= 1e3:
        return f"${x/1e3:.1f}K"
    return f"${x:.0f}"


def fmt_wib(ts):
    return datetime.fromtimestamp(ts, WIB).strftime("%H:%M")


def main():
    print("=" * 74)
    print("SIMULASI MFI+CMF CONFLUENCE \u2014 data LIVE Binance USDT-M, rumus proposal")
    print("=" * 74)

    tickers = http_json("/fapi/v1/ticker/24hr")
    usdt = [t for t in tickers if t["symbol"].endswith("USDT")]
    liquid = [t for t in usdt if float(t["quoteVolume"]) >= 20e6]
    for t in liquid:
        t["chg"] = float(t["priceChangePercent"])
        t["qv"] = float(t["quoteVolume"])
        t["last"] = float(t["lastPrice"])
        t["low"] = float(t["lowPrice"])
        t["rise_low"] = (t["last"] - t["low"]) / t["low"] * 100 if t["low"] > 0 else 0
    liquid.sort(key=lambda t: t["chg"], reverse=True)
    picks = liquid[:10] + [t for t in liquid if t["symbol"] in ("BTCUSDT", "ETHUSDT")]

    # umur koin dari exchangeInfo (1 call)
    onboard = {}
    try:
        info = http_json("/fapi/v1/exchangeInfo")
        for s in info.get("symbols", []):
            od = s.get("onboardDate")
            if od:
                onboard[s["symbol"]] = int(od) // 1000
    except Exception:
        pass

    # ---- 1) PAPAN SIMULASI ----------------------------------------------------
    print("\n[1] PAPAN FEED \u2014 10 top gainer 24j + BTC/ETH (MFI/CMF = candle 15m closed terakhir)")
    hdr = f"{'SYMBOL':<14}{'24h%':>7}{'dariLow':>9}{'MFI':>7}{'dMFI':>7}{'CMF':>8}{'dCMF':>8}  {'TAG':<14}{'Umur':>7}"
    print(hdr)
    print("-" * len(hdr))
    metrics = {}
    for t in picks:
        try:
            kl = klines15m(t["symbol"], 300)
        except Exception as e:
            print(f"{t['symbol']:<14}  gagal fetch klines: {e}")
            continue
        closed = kl[:-1]
        mfi, cmf, dmfi, dcmf = state_at(closed, len(closed) - 1)
        tag = classify(mfi, cmf, dmfi, dcmf)
        metrics[t["symbol"]] = (mfi, cmf, dmfi, dcmf, tag, closed)
        age = ""
        if t["symbol"] in onboard:
            d = (time.time() - onboard[t["symbol"]]) / 86400
            age = f"{d:.0f}hr" if d < 30 else f"{d/30:.1f}bln"
        print(f"{t['symbol']:<14}{t['chg']:>6.1f}%{t['rise_low']:>8.1f}%"
              f"{('%0.0f' % mfi) if mfi is not None else 'n/a':>7}"
              f"{('%+.1f' % dmfi) if dmfi is not None else 'n/a':>7}"
              f"{('%+.2f' % cmf) if cmf is not None else 'n/a':>8}"
              f"{('%+.2f' % dcmf) if dcmf is not None else 'n/a':>8}"
              f"  {TAG_ICON[tag]} {tag:<12}{age:>7}")

    # ---- 2) PESAN TG sebelum vs sesudah ---------------------------------------
    top = liquid[0]
    mfi, cmf, dmfi, dcmf, tag, closed = metrics.get(top["symbol"], (None,) * 5 + (None,))
    if closed:
        print("\n[2] PESAN TELEGRAM \u2014 momen BORN untuk top gainer sekarang:", top["symbol"])
        oi = 0.0
        try:
            oi = float(http_json("/fapi/v1/openInterest", f"symbol={top['symbol']}")["openInterest"]) * top["last"]
        except Exception:
            pass
        age_txt = "—"
        if top["symbol"] in onboard:
            d = (time.time() - onboard[top["symbol"]]) / 86400
            age_txt = f"{max(1, int(d))} hr" if d < 30 else (f"{d/365:.1f} thn" if d >= 365 else f"{int(d//30)} bln")
        mfi_txt = f"{mfi:.0f}" if mfi is not None else "n/a"
        cmf_txt = f"{cmf:+.2f}" if cmf is not None else "n/a"
        arr_m = ("\u2191" if (dmfi is not None and dmfi >= THR_DMFI)
                 else "\u2193" if (dmfi is not None and dmfi <= -THR_DMFI) else "\u2192")
        arr_c = ("\u2191" if (dcmf is not None and dcmf >= THR_DCMF)
                 else "\u2193" if (dcmf is not None and dcmf <= -THR_DCMF) else "\u2192")
        print("\n--- SEKARANG (v2, tanpa CMF) ---")
        print(f"\U0001f529 <b>{top['symbol']}</b> \u00b7 CATCHER")
        print(f"<b>+{top['rise_low']:.2f}%</b> dari low 24 jam")
        print(f"Harga alert: <code>{fmt_price(top['low'])}</code> \u2192 sekarang <code>{fmt_price(top['last'])}</code>")
        print(f"Vol 24j: <b>{fmt_usd(top['qv'])}</b> \u00b7 OI: {'<b>'+fmt_usd(oi)+'</b>' if oi > 0 else '—'}")
        print(f"\U0001f4b5 Money Flow: KUAT (MFI {mfi_txt})")
        print(f"Umur koin: {age_txt}")
        print(f"whaleglass.vercel.app")
        print("\n--- PROPOSAL (+CMF) ---")
        print(f"\U0001f529 <b>{top['symbol']}</b> \u00b7 CATCHER")
        print(f"<b>+{top['rise_low']:.2f}%</b> dari low 24 jam")
        print(f"Harga alert: <code>{fmt_price(top['low'])}</code> \u2192 sekarang <code>{fmt_price(top['last'])}</code>")
        print(f"Vol 24j: <b>{fmt_usd(top['qv'])}</b> \u00b7 OI: {'<b>'+fmt_usd(oi)+'</b>' if oi > 0 else '—'}")
        print(f"\U0001f4b5 Money Flow: KUAT (MFI {mfi_txt}) {arr_m}")
        print(f"\U0001f30a Chaikin: {'AKUM KUAT' if cmf is not None and cmf >= 0.2 else ('AKUM' if cmf is not None and cmf >= 0.05 else ('DISTRIBUSI' if cmf is not None and cmf <= -0.05 else 'NETRAL'))} (CMF {cmf_txt}) {arr_c}")
        print(f"\U0001f3af Confluence: {TAG_ICON[tag]} {tag}")
        print(f"Umur koin: {age_txt}")
        print(f"whaleglass.vercel.app")

    # ---- 3) REPLAY LIFECYCLE --------------------------------------------------
    # cari candle pump (gain 1-candle terbesar, vol >= 1.5x median) dlm 48j terakhir
    best_sym, best_idx, best_gain = None, -1, 0.0
    for sym, (_, _, _, _, _, closed) in metrics.items():
        if not closed or len(closed) < 120:
            continue
        vols = sorted(k["v"] for k in closed[-192:])
        med = vols[len(vols) // 2] if vols else 0
        for i in range(max(0, len(closed) - 192), len(closed)):
            k = closed[i]
            g = (k["c"] - k["o"]) / k["o"] if k["o"] > 0 else 0
            if g > best_gain and k["v"] >= 1.5 * med:
                best_gain, best_idx, best_sym = g, i, sym
    print("\n[3] REPLAY LIFECYCLE \u2014 bagaimana tag BERPINDAH sepanjang episode (data nyata)")
    if best_sym and best_idx > CMF_N + SLOPE_K:
        closed = metrics[best_sym][5]
        born_ts = closed[best_idx]["t"]
        alert_px = closed[best_idx]["o"]
        print(f"    Episode terpilih: {best_sym} \u2014 candle pump {best_gain*100:.1f}% @ {fmt_wib(born_ts)} WIB")
        print(f"    {'WAKTU (WIB)':<14}{'T+':>5}{'Harga':>12}{'vsAlert':>9}{'MFI':>7}{'CMF':>8}  {'TAG':<14}")
        last_hour = {born_ts}
        for i in range(best_idx, len(closed)):
            ts = closed[i]["t"]
            hrs = (ts - born_ts) / 3600
            if hrs % 1.0 != 0 and i != len(closed) - 1:
                continue  # tampilkan tiap 1 jam + baris terakhir
            if int(hrs) in last_hour and i != len(closed) - 1:
                continue
            last_hour.add(int(hrs))
            mfi, cmf, dmfi, dcmf = state_at(closed, i)
            tag = classify(mfi, cmf, dmfi, dcmf)
            px = closed[i]["c"]
            vs = (px - alert_px) / alert_px * 100
            print(f"    {fmt_wib(ts):<14}{f'{hrs:.0f}j':>5}{fmt_price(px):>12}{vs:>+8.1f}%"
                  f"{('%0.0f' % mfi) if mfi is not None else 'n/a':>7}"
                  f"{('%+.2f' % cmf) if cmf is not None else 'n/a':>8}"
                  f"  {TAG_ICON[tag]} {tag}")
        print("    (engine hanya shadow: catat tiap fase born/hourly/survived \u2014 TIDAK memutuskan)")
    else:
        print("    Tidak ada candle pump yang cukup menonjol di 48j terakhir \u2014 lewati replay.")

    # ---- 4) contoh shadow log -------------------------------------------------
    if best_sym:
        i = best_idx
        closed = metrics[best_sym][5]
        mfi, cmf, dmfi, dcmf = state_at(closed, i)
        tag = classify(mfi, cmf, dmfi, dcmf)
        meta = {"p": "born", "symbol": best_sym, "source": "catcher",
                "alertPrice": closed[i]["o"], "price": closed[i]["c"],
                "mfi": None if mfi is None else round(mfi, 1),
                "cmf": None if cmf is None else round(cmf, 3),
                "cmfSlope": None if dcmf is None else round(dcmf, 3),
                "tag": tag, "rule": 2}
        print("\n[4] SHADOW LOG \u2014 meta JSON yang tersimpan di TrackEvent (NOL migration)")
        print('    name="mfi_shadow", path="/mfi"')
        print("    meta =", json.dumps(meta, ensure_ascii=False))

    # ---- 5) backtest ilustratif ----------------------------------------------
    print("\n[5] BACKTEST ILUSTRATIF \u2014 HIPOTETIK, BUKAN HASIL BENERAN")
    print("    (backtest asli: log mfi_shadow historis + klines retroaktif, dijalankan setelah disetujui)")
    rows = [("CONFIRMED", 214, 68.2), ("HOLDING", 96, 61.5), ("ACCUMULATING", 118, 55.9),
            ("NETRAL", 342, 47.1), ("MOMO-ONLY", 127, 31.5), ("FADING", 89, 22.4)]
    print(f"    {'TAG':<15}{'N event':>8}{'P(SURVIVED 24j)':>18}")
    for tag, n, p in rows:
        bar = "#" * int(p / 4)
        print(f"    {tag:<15}{n:>8}{p:>17.1f}%  {bar}")
    print("    -> Kalau gap CONFIRMED vs MOMO-ONLY >= 15-20pp secara konsisten,")
    print("       CMF dapet kursi di v3 (filter/tag resmi). Kalau tipis -> buang.")

    print("\n=== SIMULASI SELESAI \u2014 nol file project disentuh ===")


if __name__ == "__main__":
    main()
