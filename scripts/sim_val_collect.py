#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
SIMULASI DESIGN VALIDATION — Tahap B: replay event BORN + adili dgn aturan v2 ASLI.
Read-only: Binance fapi publik. NOL file project disentuh.

Fidelity ke sistem asli (episode.ts + scanner.ts):
  - BORN    : rise = (price - low24)/low24 >= 3%   (PUMP_THRESHOLD catcher)
              alertPrice = level trigger (aproksimasi harga tick pertama >= 3%)
  - ELIM    : CLOSE candle 1m < alertPrice * 0.95  (EP_ELIM_FACTOR, bukan wick)
  - SURVIVED: umur >= 24 jam tanpa eliminasi        (EP_SURVIVE_SEC)
  - Cooldown re-entry 60 menit per simbol          (EP_COOLDOWN_SEC)
Tag di momen born dihitung dari candle 15m CLOSED saja (sama seperti mfi15m
yang membuang candle berjalan) — rumus 6-state identik dgn sim_cmf_confluence.py.
"""
import csv
import json
import math
import time
import urllib.error
import urllib.request
from collections import deque
from datetime import datetime, timedelta, timezone
from pathlib import Path

FAPI = "https://fapi.binance.com"
WIB = timezone(timedelta(hours=7))
OUT = Path("/home/z/my-project/download/cmf_validasi_events.csv")

# ---- konstanta proposal (identik sim sebelumnya) ----
MFI_N, CMF_N, SLOPE_K = 14, 20, 3
THR_MFI_HOT, THR_CMF_STRONG, THR_MFI_WARM = 80.0, 0.20, 55.0
THR_DMFI, THR_DCMF = 5.0, 0.03

# ---- konstanta sistem v2 (identik episode.ts / scanner.ts) ----
PUMP_PCT = 3.0        # catcher threshold (%)
EP_ELIM = 0.95        # EP_ELIM_FACTOR
EP_24H = 24 * 3600    # EP_SURVIVE_SEC
ROLL = 96             # 24h x candle 15m
COOL_C = 4            # 60 menit = 4 candle 15m
LOOKBACK = 1000       # candle 15m per simbol (~10.4 hari)
MAX_PER_SYMBOL = 10
MAX_EVENTS = 300


def http_json(path, params="", timeout=15):
    url = f"{FAPI}{path}" + (f"?{params}" if params else "")
    req = urllib.request.Request(url, headers={"User-Agent": "wg-simval/1.0"})
    backoffs = (25, 45, 70, 100, 140)  # sopan: ban menit berlapis, jangan memberi makan ban
    for attempt in range(len(backoffs) + 1):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read().decode())
        except urllib.error.HTTPError as e:
            if e.code in (418, 429) and attempt < len(backoffs):
                time.sleep(backoffs[attempt])
                continue
            raise
        except Exception:
            if attempt < 2:
                time.sleep(3)
                continue
            raise


def klines(symbol, interval, limit, start_ms=None):
    p = f"symbol={symbol}&interval={interval}&limit={limit}"
    if start_ms:
        p += f"&startTime={start_ms}"
    rows = http_json("/fapi/v1/klines", p)
    out = []
    for k in rows:
        out.append({
            "t": int(k[0]) // 1000, "ct": int(k[6]) // 1000,
            "o": float(k[1]), "h": float(k[2]), "l": float(k[3]),
            "c": float(k[4]), "v": float(k[5]),
        })
    return out


# ---- metrik proposal (identik sim_cmf_confluence.py) ----
def mfi14(win):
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


def main():
    print("=" * 74, flush=True)
    print("TAHAP B — REPLAY EVENT BORN (catcher 3%) + ADILI DGN ATURAN v2 ASLI", flush=True)
    print("=" * 74, flush=True)

    now = time.time()
    tickers = http_json("/fapi/v1/ticker/24hr")
    usdt = [t for t in tickers if t["symbol"].endswith("USDT")]
    liquid = [t for t in usdt if float(t["quoteVolume"]) >= 20e6]
    liquid.sort(key=lambda t: float(t["quoteVolume"]), reverse=True)
    syms = [t["symbol"] for t in liquid[:120]]
    print(f"Universe: {len(syms)} pair USDT-M liquid (quoteVol >= $20M)", flush=True)

    # onboardDate utk izinkan window parsial pada koin muda (live: low24 = histori apa adanya)
    onboard = {}
    try:
        info = http_json("/fapi/v1/exchangeInfo")
        for s in info.get("symbols", []):
            od = s.get("onboardDate")
            if od:
                onboard[s["symbol"]] = int(od) // 1000
    except Exception as e:
        print(f"exchangeInfo gagal ({e}) -> mode strict window", flush=True)

    # ---- checkpoint deteksi: scan 15m cukup sekali, resume tidak mengulang ----
    CKPT = Path("/home/z/my-project/scripts/sim_val_events_raw.json")
    t0 = time.time()
    if CKPT.exists():
        events = json.loads(CKPT.read_text())
        print(f"Checkpoint: {len(events)} event mentah dari scan sebelumnya", flush=True)
    else:
        events = []
        for si, sym in enumerate(syms):
            try:
                kl = klines(sym, "15m", LOOKBACK)
            except Exception:
                continue
            # buang candle berjalan (live: mfi15m hanya pakai candle closed)
            if kl and kl[-1]["t"] + 900 > now:
                kl = kl[:-1]
            if len(kl) < 40:
                continue
            closed = kl
            data_start = closed[0]["t"]
            young = onboard.get(sym, 0) >= data_start - 60  # histori fetch = hampir semua umur koin
            lows = [k["l"] for k in closed]
            dq = deque()
            prev_min = None
            last_ev = -10**9
            n_ev_sym = 0
            for i in range(24, len(closed)):
                # window low24 utk candle i = [max(0,i-96), i-1]
                j = i - 1
                while dq and lows[dq[-1]] >= lows[j]:
                    dq.pop()
                dq.append(j)
                lo_bound = 0 if young else i - ROLL
                while dq and dq[0] < lo_bound:
                    dq.popleft()
                if not dq:
                    continue
                cur_min = lows[dq[0]]
                thr = cur_min * (1 + PUMP_PCT / 100)
                if (
                    n_ev_sym < MAX_PER_SYMBOL
                    and i - last_ev >= COOL_C
                    and i >= (24 if young else ROLL + 2)
                    and closed[i]["h"] >= thr
                    and (prev_min is None or closed[i - 1]["h"] < prev_min * (1 + PUMP_PCT / 100))
                ):
                    mfi, cmf, dmfi, dcmf = state_at(closed, i - 1)  # closed saja saat born
                    events.append({
                        "symbol": sym, "born_ts": closed[i]["t"], "alert": thr,
                        "base": cur_min, "tag": classify(mfi, cmf, dmfi, dcmf),
                        "mfi": mfi, "cmf": cmf, "dmfi": dmfi, "dcmf": dcmf,
                    })
                    last_ev = i
                    n_ev_sym += 1
                prev_min = cur_min
            if (si + 1) % 10 == 0:
                print(f"  scan {si+1}/{len(syms)} simbol ... {len(events)} event "
                      f"({time.time()-t0:.0f}s)", flush=True)
            time.sleep(0.3)
        CKPT.write_text(json.dumps(events))

    print(f"Total event mentah: {len(events)} ({time.time()-t0:.0f}s)", flush=True)
    if len(events) > MAX_EVENTS:
        events.sort(key=lambda e: e["born_ts"])
        step = math.ceil(len(events) / MAX_EVENTS)
        events = events[::step][:MAX_EVENTS]
        print(f"Sampling merata -> {len(events)} event utk diadili (hemat kuota 1m)", flush=True)

    # ---- adili: aturan eliminasi v2 pakai candle 1m asli (RESUME: skip yang sudah ada) ----
    OUT.parent.mkdir(parents=True, exist_ok=True)
    done = set()
    if OUT.exists():
        with OUT.open() as f:
            for row in csv.DictReader(f):
                if row["state"] != "FETCH_FAIL":  # yang gagal boleh dicoba ulang
                    done.add((row["symbol"], int(row["born_ts"])))
        print(f"Resume: {len(done)} event sudah teradili, sisanya dilanjutkan", flush=True)
    new_file = not OUT.exists() or OUT.stat().st_size == 0
    with OUT.open("a", newline="") as f:
        w = csv.writer(f)
        if new_file:
            w.writerow(["symbol", "born_ts", "born_wib", "alert", "base", "tag",
                        "mfi", "cmf", "dmfi", "dcmf", "state", "ttd_min",
                        "max_rise", "end_ret"])
        f.flush()
        n_done = skipped = 0
        t1 = time.time()
        for ev in events:
            if (ev["symbol"], ev["born_ts"]) in done:
                skipped += 1
                continue
            state, ttd_min, max_rise, end_ret = "PENDING", "", "", ""
            try:
                rows = klines(ev["symbol"], "1m", 1500, start_ms=ev["born_ts"] * 1000)
                cutoff = ev["born_ts"] + EP_24H
                covered = False
                mr = 0.0
                elim_t = None
                last_c = None
                for r in rows:
                    if r["ct"] > cutoff:
                        break
                    if r["ct"] > now:
                        break
                    last_c = r["c"]
                    hi = r["h"] / ev["alert"] - 1
                    if hi > mr:
                        mr = hi
                    if r["c"] < ev["alert"] * EP_ELIM:
                        elim_t = r["ct"]
                        break
                if elim_t:
                    state = "ELIMINATED"
                    ttd_min = round((elim_t - ev["born_ts"]) / 60, 1)
                    max_rise = round(mr * 100, 2)
                elif last_c is not None and rows and rows[-1]["ct"] >= cutoff - 60:
                    state = "SURVIVED"
                    max_rise = round(mr * 100, 2)
                    end_ret = round((last_c / ev["alert"] - 1) * 100, 2)
                else:
                    state = "PENDING"
                    max_rise = round(mr * 100, 2)
                    end_ret = round((last_c / ev["alert"] - 1) * 100, 2) if last_c else ""
            except Exception:
                state = "FETCH_FAIL"
            w.writerow([
                ev["symbol"], ev["born_ts"],
                datetime.fromtimestamp(ev["born_ts"], WIB).strftime("%m-%d %H:%M"),
                f"{ev['alert']:.10g}", f"{ev['base']:.10g}", ev["tag"],
                "" if ev["mfi"] is None else round(ev["mfi"], 1),
                "" if ev["cmf"] is None else round(ev["cmf"], 3),
                "" if ev["dmfi"] is None else round(ev["dmfi"], 1),
                "" if ev["dcmf"] is None else round(ev["dcmf"], 3),
                state, ttd_min, max_rise, end_ret,
            ])
            f.flush()
            n_done += 1
            if n_done % 30 == 0:
                print(f"  adili {n_done}/{len(events) - skipped} ... ({time.time()-t1:.0f}s)", flush=True)
            time.sleep(0.75)

    print(f"\nSelesai: {n_done} baru + {skipped} lanjutan -> {OUT.name} ({time.time()-t1:.0f}s)", flush=True)
    print("=== COLLECT SELESAI — nol file project disentuh ===", flush=True)


if __name__ == "__main__":
    main()
