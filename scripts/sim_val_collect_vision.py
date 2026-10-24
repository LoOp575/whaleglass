#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
SIMULASI DESIGN VALIDATION — Tahap B via BINANCE VISION (arsip resmi, no rate-limit).
Fapi sedang labil (418/429 dari IP bersama) -> semua data dari data.binance.vision:
  15m daily klines: deteksi event BORN (catcher 3%) + metrik tag
  1m  daily klines: adili aturan v2 asli (close < alert*0.95 dalam 24j)
Universe: snapshot exchangeInfo lokal (525 USDT perp) -> ranking vol dari file Oct 22.
Window: file 15m/1m 2026-10-16..22 (7 hari UTC penuh).
Format CSV output = identik dgn sim_val_collect.py (analyze script sama dipakai).
"""
import csv
import io
import json
import math
import time
import urllib.request
import zipfile
from collections import defaultdict, deque
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from pathlib import Path

VIS = "https://data.binance.vision/data/futures/um/daily/klines"
WIB = timezone(timedelta(hours=7))
OUT = Path("/home/z/my-project/download/cmf_validasi_events.csv")

MFI_N, CMF_N, SLOPE_K = 14, 20, 3
THR_MFI_HOT, THR_CMF_STRONG, THR_MFI_WARM = 80.0, 0.20, 55.0
THR_DMFI, THR_DCMF = 5.0, 0.03
PUMP_PCT, EP_ELIM, EP_24H = 3.0, 0.95, 24 * 3600
ROLL, COOL_C = 96, 4
MAX_PER_SYMBOL = 10
MAX_EVENTS = 320
DAYS = ["2026-10-16", "2026-10-17", "2026-10-18", "2026-10-19",
        "2026-10-20", "2026-10-21", "2026-10-22"]
TOP_N = 100


def fetch(url, timeout=25, tries=3):
    last = None
    for a in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "wg-simval/1.0"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:
            last = e
            time.sleep(1 + a * 2)
    raise last


def read_zip_rows(url):
    """Return list of row-lists dari zip klines Vision. None = 404/kosong."""
    try:
        blob = fetch(url)
    except Exception:
        return None
    try:
        with zipfile.ZipFile(io.BytesIO(blob)) as z:
            name = z.namelist()[0]
            text = z.read(name).decode()
        rows = []
        for line in text.splitlines():
            p = line.split(",")
            if len(p) < 7 or not p[0] or not p[0].strip().split(".")[0].isdigit():
                continue  # lewati header / baris rusak
            rows.append(p)
        return rows or None
    except Exception:
        return None


def parse_candles(rows):
    """Vision klines -> list candle (t detik, o,h,l,c,v). Handle timestamp ms/us."""
    out = []
    for p in rows:
        t = int(p[0])
        ct = int(p[6]) if len(p) > 6 else (t + 899000)
        if t > 10**14:  # mikrodetik -> ms
            t //= 1000
            ct //= 1000
        t //= 1000  # ms -> detik
        ct //= 1000
        try:
            out.append({"t": t, "ct": ct, "o": float(p[1]), "h": float(p[2]),
                        "l": float(p[3]), "c": float(p[4]), "v": float(p[5])})
        except Exception:
            continue
    return out


# ---- metrik (identik sim_val_collect.py / proposal) ----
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


def download_all(jobs, workers=12, label=""):
    """jobs: list of (key, url). Return dict key->rows. 404 -> None."""
    res = {}
    with ThreadPoolExecutor(max_workers=workers) as ex:
        futs = {ex.submit(read_zip_rows, url): key for key, url in jobs}
        for n, fu in enumerate(as_completed(futs), 1):
            key = futs[fu]
            try:
                res[key] = fu.result()
            except Exception:
                res[key] = None
            if n % 150 == 0:
                print(f"  {label}: {n}/{len(jobs)} file", flush=True)
    return res


def cached_json(path, producer):
    """Cache hasil download ke JSON biar re-run instan."""
    p = Path(path)
    if p.exists():
        try:
            return json.loads(p.read_text())
        except Exception:
            pass
    data = producer()
    try:
        p.write_text(json.dumps(data))
    except Exception:
        pass
    return data


def main():
    t_start = time.time()
    print("=" * 74, flush=True)
    print("TAHAP B (VISION) — REPLAY BORN catcher 3% + ADILI ATURAN v2 ASLI", flush=True)
    print("=" * 74, flush=True)

    # ---- universe dari snapshot lokal ----
    info = json.load(open("/home/z/my-project/binance_exchange.json"))
    syms_all = info["symbols"] if isinstance(info, dict) else info
    cands = [s["symbol"] for s in syms_all
             if s.get("status") == "TRADING" and s.get("contractType") == "PERPETUAL"
             and s.get("symbol", "").endswith("USDT")]
    print(f"Kandidat: {len(cands)} USDT perpetual TRADING", flush=True)

    # ---- ranking likuiditas dari file 15m Oct 22 (quote_volume sum) ----
    print("Ranking likuiditas dari arsip 15m 2026-10-22 ...", flush=True)
    def do_rank():
        jobs = [(s, f"{VIS}/{s}/15m/{s}-15m-2026-10-22.zip") for s in cands]
        return download_all(jobs, 12, "rank")
    rank_rows = cached_json("/home/z/my-project/scripts/sim_val_cache_rank.json", do_rank)
    qv = {}
    for s, rows in rank_rows.items():
        if not rows:
            continue
        tot = 0.0
        for p in rows:
            try:
                tot += float(p[7])
            except Exception:
                pass
        qv[s] = tot
    ranked = sorted(qv, key=qv.get, reverse=True)[:TOP_N]
    print(f"Top {len(ranked)} likuid (contoh: {', '.join(ranked[:6])} ...)", flush=True)

    # ---- unduh 15m 6 hari utk top-N (deteksi) ----
    det_days = DAYS[:-1]  # 16..21
    print(f"Unduh 15m {det_days[0]}..{det_days[-1]} utk {len(ranked)} simbol ...", flush=True)
    def do_det():
        jobs = [(f"{s}|{d}", f"{VIS}/{s}/15m/{s}-15m-{d}.zip") for s in ranked for d in det_days]
        return download_all(jobs, 12, "15m")
    det_rows = cached_json("/home/z/my-project/scripts/sim_val_cache_15m.json", do_det)

    # ---- deteksi BORN ----
    onboard = {}
    for s in syms_all:
        od = s.get("onboardDate")
        if od:
            onboard[s.get("symbol")] = int(od) // 1000
    events = []
    for s in ranked:
        closed = []
        for d in det_days:
            rows = det_rows.get(f"{s}|{d}")
            if rows:
                closed.extend(parse_candles(rows))
        if len(closed) < 60:
            continue
        lows = [k["l"] for k in closed]
        dq = deque()
        prev_min = None
        last_ev = -10**9
        seg_start = 0
        n_ev_sym = 0
        young = onboard.get(s, 0) >= closed[0]["t"] - 1800
        for i in range(1, len(closed)):
            if closed[i]["t"] - closed[i - 1]["t"] > 1800:  # gap -> segmen baru
                dq.clear(); prev_min = None; last_ev = -10**9
                seg_start = i
            j = i - 1
            while dq and lows[dq[-1]] >= lows[j]:
                dq.pop()
            dq.append(j)
            lo_bound = seg_start if young else max(seg_start, i - ROLL)
            while dq and dq[0] < lo_bound:
                dq.popleft()
            if not dq or i == seg_start:
                continue
            cur_min = lows[dq[0]]
            thr = cur_min * (1 + PUMP_PCT / 100)
            if (n_ev_sym < MAX_PER_SYMBOL and i - last_ev >= COOL_C
                    and i - seg_start >= (24 if young else ROLL + 2)
                    and closed[i]["h"] >= thr
                    and (prev_min is None or closed[i - 1]["h"] < prev_min * (1 + PUMP_PCT / 100))):
                mfi, cmf, dmfi, dcmf = state_at(closed[:i], i - 1)
                events.append({
                    "symbol": s, "born_ts": closed[i]["t"], "alert": thr,
                    "base": cur_min, "tag": classify(mfi, cmf, dmfi, dcmf),
                    "mfi": mfi, "cmf": cmf, "dmfi": dmfi, "dcmf": dcmf,
                })
                last_ev = i
                n_ev_sym += 1
            prev_min = cur_min
    print(f"Total event mentah: {len(events)} ({time.time()-t_start:.0f}s)", flush=True)
    if len(events) > MAX_EVENTS:
        events.sort(key=lambda e: e["born_ts"])
        step = math.ceil(len(events) / MAX_EVENTS)
        events = events[::step][:MAX_EVENTS]
        print(f"Sampling merata -> {len(events)} event", flush=True)

    # ---- adili dgn 1m: unduh hanya (simbol, tanggal) yang dipakai ----
    need = set()
    for ev in events:
        b = datetime.fromtimestamp(ev["born_ts"], timezone.utc)
        e = b + timedelta(hours=24)
        need.add((ev["symbol"], b.strftime("%Y-%m-%d")))
        need.add((ev["symbol"], e.strftime("%Y-%m-%d")))
    print(f"Unduh 1m utk {len(need)} (simbol, tanggal) ...", flush=True)
    def do_1m():
        jobs = [(f"{s}|{d}", f"{VIS}/{s}/1m/{s}-1m-{d}.zip") for s, d in sorted(need)]
        return download_all(jobs, 12, "1m")
    one_rows = cached_json("/home/z/my-project/scripts/sim_val_cache_1m.json", do_1m)

    by_sd = defaultdict(list)
    for key, rows in one_rows.items():
        if rows:
            s, d = key.split("|")
            by_sd[(s, d)].extend(parse_candles(rows))
        # tanpa sort global: per (s,d) sudah urut; sort utk jaga-jaga
    for k in by_sd:
        by_sd[k].sort(key=lambda c: c["t"])

    # ---- resume support ----
    OUT.parent.mkdir(parents=True, exist_ok=True)
    done = set()
    if OUT.exists():
        with OUT.open() as f:
            for row in csv.DictReader(f):
                if row["state"] != "FETCH_FAIL":
                    done.add((row["symbol"], int(row["born_ts"])))
        if done:
            print(f"Resume: {len(done)} event sudah teradili", flush=True)
    new_file = not OUT.exists() or OUT.stat().st_size == 0
    n_done = skipped = 0
    with OUT.open("a", newline="") as f:
        w = csv.writer(f)
        if new_file:
            w.writerow(["symbol", "born_ts", "born_wib", "alert", "base", "tag",
                        "mfi", "cmf", "dmfi", "dcmf", "state", "ttd_min",
                        "max_rise", "end_ret"])
        for ev in events:
            if (ev["symbol"], ev["born_ts"]) in done:
                skipped += 1
                continue
            state, ttd_min, max_rise, end_ret = "PENDING", "", "", ""
            b_dt = datetime.fromtimestamp(ev["born_ts"], timezone.utc)
            d0 = b_dt.strftime("%Y-%m-%d")
            d1 = (b_dt + timedelta(days=1)).strftime("%Y-%m-%d")
            candles = by_sd.get((ev["symbol"], d0), []) + by_sd.get((ev["symbol"], d1), [])
            cutoff = ev["born_ts"] + EP_24H
            mr, elim_t, last_c = 0.0, None, None
            for r in candles:
                if r["t"] < ev["born_ts"] or r["ct"] > cutoff or r["ct"] > time.time():
                    continue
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
            elif last_c is not None and candles and max(c["ct"] for c in candles) >= cutoff - 60:
                state = "SURVIVED"
                max_rise = round(mr * 100, 2)
                end_ret = round((last_c / ev["alert"] - 1) * 100, 2)
            else:
                state = "PENDING"
                max_rise = round(mr * 100, 2)
                end_ret = round((last_c / ev["alert"] - 1) * 100, 2) if last_c else ""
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
            if n_done % 60 == 0:
                print(f"  adili {n_done}/{len(events) - skipped} ... ({time.time()-t_start:.0f}s)", flush=True)

    print(f"\nSelesai: {n_done} baru + {skipped} lanjutan -> {OUT.name} "
          f"({time.time()-t_start:.0f}s total)", flush=True)
    print("=== COLLECT VISION SELESAI — nol file project disentuh ===", flush=True)


if __name__ == "__main__":
    main()
