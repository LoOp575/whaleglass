#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
TAHAP C2 — uji hipotesis "tag di BORN itu prematur".
Tag dihitung ulang di T+15m / T+1h / T+2h SETELAH born (candle pump sudah tutup),
lalu dikorelasikan dgn hasil akhir episode (data yang sama dgn Tahap C).
Jawaban yg dicari: apakah tag CMF MENJADI akurat begitu candle pump closed?
"""
import csv
import json
import math
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import matplotlib.font_manager as fm
for fp in ("/usr/share/fonts/truetype/chinese/NotoSansSC-Regular.ttf",
           "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"):
    try:
        fm.fontManager.addfont(fp)
    except Exception:
        pass
import matplotlib.pyplot as plt
plt.rcParams["font.sans-serif"] = ["Noto Sans SC", "DejaVu Sans"]
plt.rcParams["axes.unicode_minus"] = False

MFI_N, CMF_N, SLOPE_K = 14, 20, 3
THR_MFI_HOT, THR_CMF_STRONG, THR_MFI_WARM = 80.0, 0.20, 55.0
THR_DMFI, THR_DCMF = 5.0, 0.03
DET_DAYS = ["2026-10-16", "2026-10-17", "2026-10-18", "2026-10-19",
            "2026-10-20", "2026-10-21"]
CSV = Path("/home/z/my-project/download/cmf_validasi_events.csv")
PNG = Path("/home/z/my-project/download/cmf_validasi_tag1h.png")
TAG_ORDER = ["CONFIRMED", "HOLDING", "ACCUMULATING", "NETRAL", "MOMO-ONLY", "FADING"]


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


def auc(pos, neg):
    if not pos or not neg:
        return None
    allv = sorted([(v, 1) for v in pos] + [(v, 0) for v in neg])
    ranks = [0.0] * len(allv)
    i = 0
    while i < len(allv):
        j = i
        while j + 1 < len(allv) and allv[j + 1][0] == allv[i][0]:
            j += 1
        r = (i + j) / 2 + 1
        for k in range(i, j + 1):
            ranks[k] = r
        i = j + 1
    rp = sum(r for r, (_, isp) in zip(ranks, allv) if isp)
    np_, nn = len(pos), len(neg)
    return (rp - np_ * (np_ + 1) / 2) / (np_ * nn)


def main():
    # ---- muat candle 15m (cache deteksi 16..21 + rank cache utk 22) ----
    series = defaultdict(list)
    cache15 = json.loads(Path("/home/z/my-project/scripts/sim_val_cache_15m.json").read_text())
    rank = json.loads(Path("/home/z/my-project/scripts/sim_val_cache_rank.json").read_text())

    def to_candles(rows):
        out = []
        for p in rows:
            if not p or not p[0].strip().split(".")[0].isdigit():
                continue
            t = int(p[0])
            if t > 10**14:
                t //= 1000
            t //= 1000
            try:
                out.append({"t": t, "o": float(p[1]), "h": float(p[2]),
                            "l": float(p[3]), "c": float(p[4]), "v": float(p[5])})
            except Exception:
                continue
        return out

    for key, rows in cache15.items():
        if rows:
            s, d = key.split("|")
            series[s].extend(to_candles(rows))
    for key, rows in rank.items():  # Oct 22 (utk tag T+1h event 21 malam)
        if rows:
            series[key].extend(to_candles(rows))
    for s in series:
        series[s].sort(key=lambda c: c["t"])
        # buang duplikat
        ded = []
        for c in series[s]:
            if not ded or c["t"] > ded[-1]["t"]:
                ded.append(c)
        series[s] = ded

    # ---- muat event teradili ----
    rows = list(csv.DictReader(CSV.open()))
    judged = []
    for r in rows:
        if r["state"] not in ("SURVIVED", "ELIMINATED"):
            continue
        judged.append({
            "symbol": r["symbol"], "born_ts": int(r["born_ts"]),
            "state": r["state"], "ttd_min": float(r["ttd_min"]) if r["ttd_min"] else None,
        })

    # ---- tag pada offset waktu ----
    offsets = {"born": 0, "T+15m": 900, "T+1h": 3600, "T+2h": 7200}
    tag_at = {k: [] for k in offsets}  # k -> list of (ev, tag, cmf, mfi)
    for ev in judged:
        kl = series.get(ev["symbol"], [])
        if not kl:
            continue
        for name, off in offsets.items():
            t_eval = ev["born_ts"] + off
            # last CLOSED candle dgn close_time <= t_eval -> pakai t + 900 (15m)
            idx = -1
            for i in range(len(kl) - 1, -1, -1):
                if kl[i]["t"] + 900 <= t_eval:
                    idx = i
                    break
            if idx < CMF_N + SLOPE_K:
                tag_at[name].append((ev, "N/A", None, None))
                continue
            mfi, cmf, dmfi, dcmf = state_at(kl, idx)
            tag_at[name].append((ev, classify(mfi, cmf, dmfi, dcmf), cmf, mfi))

    out = []
    P = out.append
    P("=" * 74)
    P("TAHAP C2 — TAG SETELAH PUMP (hipotesis: born itu prematur, nanti jadi akurat?)")
    P("=" * 74)
    P(f"N event teradili: {len(judged)} | baseline P(SURV) = "
      f"{sum(1 for e in judged if e['state']=='SURVIVED')/len(judged)*100:.1f}%")

    base_p = sum(1 for e in judged if e["state"] == "SURVIVED") / len(judged) * 100
    results = {}
    for name in offsets:
        entries = tag_at[name]
        P(f"\n--- TAG @ {name} ---")
        by_tag = defaultdict(list)
        for ev, tag, cmf, mfi in entries:
            by_tag[tag].append(ev)
        P(f"    {'TAG':<14}{'N':>5}{'P(SURV)':>9}")
        for tag in TAG_ORDER + ["N/A"]:
            es = by_tag.get(tag, [])
            if not es:
                continue
            p = sum(1 for e in es if e["state"] == "SURVIVED") / len(es) * 100
            P(f"    {tag:<14}{len(es):>5}{p:>8.1f}%")
        pos_c = [c for ev, tg, c, m in entries if c is not None and ev["state"] == "SURVIVED"]
        neg_c = [c for ev, tg, c, m in entries if c is not None and ev["state"] == "ELIMINATED"]
        pos_m = [m for ev, tg, c, m in entries if m is not None and ev["state"] == "SURVIVED"]
        neg_m = [m for ev, tg, c, m in entries if m is not None and ev["state"] == "ELIMINATED"]
        a_c, a_m = auc(pos_c, neg_c), auc(pos_m, neg_m)
        results[name] = (a_c, a_m)
        P(f"    AUC CMF={a_c:.3f}  AUC MFI={a_m:.3f}  (0.5=tebak2an)")

    # FADING @1h sbg alarm: di antara yang MASIH HIDUP di T+1h
    P("\n--- FADING @ T+1h sbg PERINGATAN (khusus episode yg masih hidup di 1h) ---")
    alive1h = [(ev, tg, c) for ev, tg, c, m in tag_at["T+1h"]
               if ev["state"] == "SURVIVED" or (ev["ttd_min"] or 0) > 60]
    fade = [(ev) for ev, tg, c in alive1h if tg == "FADING"]
    nfade_surv = sum(1 for ev in fade if ev["state"] == "SURVIVED")
    nfade_elim = len(fade) - nfade_surv
    nrest_surv = sum(1 for ev, tg, c in alive1h if tg != "FADING" and ev["state"] == "SURVIVED")
    nrest_elim = sum(1 for ev, tg, c in alive1h if tg != "FADING" and ev["state"] == "ELIMINATED")
    P(f"    hidup di T+1h: {len(alive1h)} | FADING: {len(fade)} (surv {nfade_surv} / elim {nfade_elim})")
    P(f"    non-FADING: {len(alive1h)-len(fade)} (surv {nrest_surv} / elim {nrest_elim})")
    if fade:
        pf = nfade_elim / len(fade) * 100
        pr = nrest_elim / (len(alive1h) - len(fade)) * 100
        P(f"    P(mati | FADING@1h)   = {pf:.1f}%")
        P(f"    P(mati | non-FADING)  = {pr:.1f}%")
        P(f"    -> FADING@1h {'LAYAK' if pf > pr + 10 else 'TIDAK LAYAK'} jadi peringatan "
          f"(selisih {pf-pr:+.1f}pp)")

    # ---- grafik ----
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(13, 5.4), constrained_layout=True)
    names = list(offsets.keys())
    aucs_c = [results[n][0] for n in names]
    aucs_m = [results[n][1] for n in names]
    x = range(len(names))
    ax1.bar([i - 0.18 for i in x], aucs_c, width=0.36, color="#0ea5e9", label="AUC CMF")
    ax1.bar([i + 0.18 for i in x], aucs_m, width=0.36, color="#f59e0b", label="AUC MFI")
    ax1.axhline(0.5, color="#111827", ls="--", lw=1.3)
    ax1.text(len(names) - 0.55, 0.505, "tebak-tebakan (0.5)", fontsize=9)
    ax1.set_xticks(list(x), names)
    ax1.set_ylim(0.30, 0.75)
    ax1.set_ylabel("AUC (survived vs eliminated)")
    ax1.set_title("Daya prediksi indikator vs WAKTU evaluasi\n(makin jauh dari born, makin banyak candle pump yg closed)",
                  fontsize=11)
    ax1.legend(loc="lower right", fontsize=9)

    by_tag = defaultdict(list)
    for ev, tg, c, m in tag_at["T+1h"]:
        by_tag[tg].append(ev)
    tags = [t for t in TAG_ORDER if by_tag.get(t)]
    vals = [sum(1 for e in by_tag[t] if e["state"] == "SURVIVED") / len(by_tag[t]) * 100
            for t in tags]
    ns = [len(by_tag[t]) for t in tags]
    cols = ["#16a34a", "#0ea5e9", "#8b5cf6", "#9ca3af", "#f59e0b", "#dc2626"][: len(tags)]
    ax2.bar(tags, vals, color=cols, alpha=0.9)
    ax2.axhline(base_p, color="#111827", ls="--", lw=1.3)
    ax2.text(len(tags) - 0.5, base_p + 1.2, f"baseline {base_p:.0f}%", ha="right", fontsize=9)
    for i, (v, n) in enumerate(zip(vals, ns)):
        ax2.text(i, v + 1.5, f"{v:.0f}%\nN={n}", ha="center", fontsize=9)
    ax2.set_ylim(0, 115)
    ax2.set_ylabel("P(SURVIVED 24j) %", labelpad=6)
    ax2.set_title("P(SURVIVED | tag @ T+1h)\n(tag setelah candle pump tutup)", fontsize=11, pad=14)
    fig.suptitle("CMF Confluence: kapan tag mulai berguna? (replay 251 event nyata)", fontsize=13, weight="bold")
    fig.savefig(PNG, dpi=150)
    print("\n".join(out))
    Path("/home/z/my-project/scripts/sim_val_analyze2_output.txt").write_text("\n".join(out))
    print(f"\nGrafik: {PNG}")


if __name__ == "__main__":
    main()
