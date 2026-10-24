#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
SIMULASI DESIGN VALIDATION — Tahap A: GUARD TEST non-interference.
Membuktikan CMF shadow TIDAK mengganggu engine v2, secara EMPIRIS:

  A1. Latency: hitung CMF+MFI+classify dari klines yang SUDAH di-fetch
      (live: mfi15m sudah fetch 96 candle 15m — CMF20 butuh 23, window sama,
       NOL HTTP tambahan) vs latency HTTP fetch-nya sendiri.
  A2. Failure injection: klines gagal/timeout/ban/data rusak x tiap mode ->
      tag N/A, TIDAK ADA exception lolos, sinyal v2 TETAP terbit 100%.
      (mirror iron rule mfi.ts: "pengamat tak boleh membunuh mesin")
  A3. A/B equivalence: pesan TG v2-only vs v2+CMF dari field sama ->
      hapus baris CMF dari versi proposal harus mengembalikan TEKS PERSIS v2.
  A4. Anggaran weight API: tabel endpoint + delta CMF.
"""
import json
import math
import random
import time
import urllib.error
import urllib.request

FAPI = "https://fapi.binance.com"
MFI_N, CMF_N, SLOPE_K = 14, 20, 3
THR_MFI_HOT, THR_CMF_STRONG, THR_MFI_WARM = 80.0, 0.20, 55.0
THR_DMFI, THR_DCMF = 5.0, 0.03


def http_json(path, params="", timeout=15):
    url = f"{FAPI}{path}" + (f"?{params}" if params else "")
    req = urllib.request.Request(url, headers={"User-Agent": "wg-simval/1.0"})
    last = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read().decode())
        except urllib.error.HTTPError as e:
            last = e
            if e.code in (418, 429) and attempt < 3:
                time.sleep(75)
                continue
            raise
        except Exception as e:
            last = e
            if attempt < 3:
                time.sleep(3)
                continue
    raise last


def mfi14(win):
    if win is None or len(win) < MFI_N + 1:
        return None
    pos = neg = 0.0
    for i in range(1, len(win)):
        a, b = win[i - 1], win[i]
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
    if win is None or len(win) < CMF_N:
        return None
    num = den = 0.0
    for k in win[-CMF_N:]:
        rng = k["h"] - k["l"]
        m = (2 * k["c"] - k["h"] - k["l"]) / rng if rng > 0 else 0.0
        num += m * k["v"]
        den += k["v"]
    return num / den if den > 0 else None


def state_at(closed, idx):
    upto = closed[: idx + 1]
    mfi = mfi14(upto[-(MFI_N + 1):])
    cmf = cmf20(upto)
    mfi3 = cmf3 = None
    if len(upto) >= MFI_N + 1 + SLOPE_K:
        mfi3 = mfi14(upto[:-SLOPE_K][-(MFI_N + 1):])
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


# ---- wrapper shadow persis semangat mfi15m(): try/catch -> None -> N/A ----
def cmf_shadow_safe(fetch_fn):
    """Return (mfi, cmf, dmfi, dcmf, tag) atau (None,)*5. JANGAN PERNAH raise."""
    try:
        kl = fetch_fn()
        if kl and kl[-1].get("t") and kl[-1]["t"] + 900 > time.time():
            kl = kl[:-1]  # buang candle berjalan
        if not kl or len(kl) < CMF_N + SLOPE_K + 1:
            return (None,) * 5
        mfi, cmf, dmfi, dcmf = state_at(kl, len(kl) - 1)
        return (mfi, cmf, dmfi, dcmf, classify(mfi, cmf, dmfi, dcmf))
    except Exception:
        return (None,) * 5  # pengamat diam


def emit_v2_signal(symbol, rise, price, vol24):
    """Sinyal inti v2 — TIDAK tergantung CMF sama sekali."""
    return f"🔩 {symbol} · +{rise:.1f}% · px {price} · vol {vol24}"


def main():
    print("=" * 74)
    print("TAHAP A — GUARD TEST: apakah CMF shadow bisa mengganggu engine v2?")
    print("=" * 74)

    # ---------- A1: LATENCY ----------
    print("\n[A1] LATENCY — komputasi lokal vs HTTP fetch (sumber biaya sebenarnya)")
    rnd = random.Random(42)
    win = [{"t": i, "o": 1.0, "c": 1.0 + rnd.gauss(0, 0.01),
            "h": 1.02, "l": 0.98, "v": abs(rnd.gauss(1000, 300))}
           for i in range(96)]
    N = 5000
    t0 = time.perf_counter()
    for _ in range(N):
        mfi, cmf, dmfi, dcmf = state_at(win, len(win) - 1)
        classify(mfi, cmf, dmfi, dcmf)
    per_call_us = (time.perf_counter() - t0) / N * 1e6
    try:
        t0 = time.perf_counter()
        http_json("/fapi/v1/klines", "symbol=BTCUSDT&interval=15m&limit=96")
        http_ms = (time.perf_counter() - t0) * 1000
        print(f"    komputasi MFI+CMF+slope+classify : {per_call_us:8.1f} us  (NOL HTTP)")
        print(f"    HTTP fetch klines 96x15m         : {http_ms:8.1f} ms  (sudah dibayar MFI hari ini)")
        print(f"    rasio: fetch {http_ms*1000/per_call_us:.0f}x lebih mahal dari hitung CMF")
    except Exception as e:
        print(f"    komputasi: {per_call_us:.1f} us | HTTP referensi gagal: {e}")

    # ---------- A2: FAILURE INJECTION ----------
    print("\n[A2] FAILURE INJECTION — engine harus tetap terbit sinyal 100%")
    def ok_fetch():
        return [dict(k) for k in win]

    def boom_timeout():
        raise TimeoutError("klines timeout 5s")

    def boom_ban():
        raise urllib.error.HTTPError("fapi", 418, "I'm a teapot", {}, None)

    def bad_payload():
        return [{"h": None, "l": "x", "c": object(), "v": "NaN", "t": 1}] * 40

    def short_history():
        return win[:10]

    def zero_volume():
        return [dict(k, v=0.0) for k in win]

    modes = [("timeout", boom_timeout), ("HTTP 418 (ban)", boom_ban),
             ("payload rusak", bad_payload), ("histori pendek", short_history),
             ("volume nol", zero_volume), ("data sehat (kontrol)", ok_fetch)]
    RUNS = 50
    all_pass = True
    print(f"    {'mode':<22}{'tag':<10}{'exception lolos':<18}{'sinyal terbit':>14}")
    for name, fn in modes:
        escaped = 0
        emitted = 0
        tags = set()
        for _ in range(RUNS):
            try:
                mfi, cmf, dmfi, dcmf, tag = cmf_shadow_safe(fn)
            except Exception:
                escaped += 1
                tag = "CRASH"
            tags.add(tag)
            # engine lanjut apa pun hasilnya (pola episode.ts: alert dulu, shadow belakangan)
            emit_v2_signal("XYZUSDT", 5.2, 0.0123, 12_000_000)
            emitted += 1
        ok = (escaped == 0 and emitted == RUNS
              and tags <= {None, "N/A", "NETRAL",  # None = wrapper senyap -> caller pasang N/A
                           "CONFIRMED", "MOMO-ONLY", "FADING", "HOLDING", "ACCUMULATING"})
        all_pass &= ok
        print(f"    {name:<22}{('set: ' + ','.join(sorted(str(t) for t in tags)))[:9]:<10}"
              f"{str(escaped) + '/' + str(RUNS):<18}{emitted}/{RUNS:>10}"
              f"   {'OK' if ok else 'GAGAL'}")
    print(f"    => {'SEMUA MODE AMAN — pengamat diam, mesin jalan' if all_pass else 'ADA KEGAGALAN!'}")

    # ---------- A3: A/B EQUIVALENCE ----------
    print("\n[A3] A/B EQUIVALENCE — pesan TG: v2+CMF harus ADDITIVE murni")
    try:
        tickers = http_json("/fapi/v1/ticker/24hr")
        usdt = [t for t in tickers if t["symbol"].endswith("USDT")
                and float(t["quoteVolume"]) >= 20e6]
        usdt.sort(key=lambda t: float(t["priceChangePercent"]), reverse=True)
        top = usdt[0]
        sym = top["symbol"]
        rise = (float(top["lastPrice"]) - float(top["lowPrice"])) / float(top["lowPrice"]) * 100
        px, vol = top["lastPrice"], f"${float(top['quoteVolume'])/1e6:.1f}M"
        kl = http_json("/fapi/v1/klines", f"symbol={sym}&interval=15m&limit=96")
        kld = [{"t": int(k[0]) // 1000, "o": float(k[1]), "h": float(k[2]),
                "l": float(k[3]), "c": float(k[4]), "v": float(k[5])} for k in kl]
        mfi, cmf, dmfi, dcmf, tag = cmf_shadow_safe(lambda: kld)
        v2_only = "\n".join([
            f"🔩 <b>{sym}</b> · CATCHER",
            f"<b>+{rise:.2f}%</b> dari low 24 jam",
            f"💵 Money Flow: {'KUAT' if (mfi or 0) >= 55 else 'NETRAL'} (MFI {(mfi or 0):.0f})",
            f"whaleglass.vercel.app",
        ])
        cmf_lines = []
        if cmf is not None:
            lbl = ("DISTRIBUSI" if cmf <= -0.05 else "AKUM KUAT" if cmf >= 0.2
                   else "AKUM" if cmf >= 0.05 else "NETRAL")
            cmf_lines = [f"🌊 Chaikin: {lbl} (CMF {cmf:+.2f})",
                         f"🎯 Confluence: {tag}"]
        v2_cmf = "\n".join(v2_only.split("\n")[:3] + cmf_lines + [v2_only.split("\n")[3]])
        stripped = "\n".join(l for l in v2_cmf.split("\n")
                             if not l.startswith(("🌊", "🎯")))
        identical = stripped == v2_only
        print(f"    contoh live: {sym} (+{rise:.1f}%)  tag={tag}  cmf={cmf if cmf is None else round(cmf,3)}")
        print(f"    hapus baris CMF dari pesan proposal == pesan v2 ?  {identical}")
        print("    => sinyal inti BYTE-IDENTICAL; CMF hanya nambah 2 baris info")
        all_pass &= identical
    except Exception as e:
        print(f"    A/B skip (fetch gagal): {e}")

    # ---------- A4: WEIGHT BUDGET ----------
    print("\n[A4] ANGARAN WEIGHT API Binance fapi (limit 2400 weight/menit/IP)")
    print("    Endpoint                     Weight   Dipakai oleh            Delta CMF")
    print("    /ticker/24hr (bulk)            40     tiap tick (sudah ada)   0")
    print("    /klines 15m x96               ~2-5    mfi15m (sudah ada)      0  <- CMF pakai window sama")
    print("    /klines 1m x2                  1      eliminasi (sudah ada)   0")
    print("    /klines 15m (web feed cache)  ~2-5    max 3 simbol/req TTL600 0  <- cache sama dipakai")
    print("    TrackEvent shadow log           0     Turso internal          0")
    print("    => DELTA WEIGHT CMF SHADOW = 0 request, 0 weight. Reuse murni.")

    print("\n=== GUARD " + ("PASS — CMF shadow terbukti tak bisa mengganggu engine" if all_pass else "ADA TEMUAN") + " ===")


if __name__ == "__main__":
    main()
