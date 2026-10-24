#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
SIMULASI DESIGN VALIDATION — Tahap C: analisis akurasi dari replay (CSV).
Pertanyaan yang dijawab DENGAN DATA BENERAN (bukan ilustratif):
  1. P(SURVIVED | tag) per tag 6-state di momen BORN
  2. Gap CONFIRMED vs MOMO-ONLY  -> kriteria kursi v3 (>= 15-20pp)
  3. FADING: precision/recall sbg peringatan eliminasi
  4. CMF kontinu: bucket + AUC(Mann-Whitney) dibanding MFI
  5. Kasus nyata: momo-trap yang kebaca, false alarm
Output: laporan teks + grafik PNG.
"""
import csv
import math
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

import matplotlib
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

CSV = Path("/home/z/my-project/download/cmf_validasi_events.csv")
PNG = Path("/home/z/my-project/download/cmf_validasi_survival.png")
WIB = timezone(timedelta(hours=7))

TAG_ORDER = ["CONFIRMED", "HOLDING", "ACCUMULATING", "NETRAL", "MOMO-ONLY", "FADING", "N/A"]
TAG_COLOR = {"CONFIRMED": "#16a34a", "HOLDING": "#0ea5e9", "ACCUMULATING": "#8b5cf6",
             "NETRAL": "#9ca3af", "MOMO-ONLY": "#f59e0b", "FADING": "#dc2626",
             "N/A": "#d1d5db"}


def auc(pos, neg):
    """Mann-Whitney AUC: P(skor pos > skor neg) + 0.5*ties. pos=survived."""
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
    rp = sum(r for r, (_, ispos) in zip(ranks, allv) if ispos)
    np_, nn = len(pos), len(neg)
    u = rp - np_ * (np_ + 1) / 2
    return u / (np_ * nn)


def main():
    rows = list(csv.DictReader(CSV.open()))
    f = lambda x: float(x) if x not in ("", None) else None
    for r in rows:
        r["alert"] = float(r["alert"]); r["cmf"] = f(r["cmf"])
        r["mfi"] = f(r["mfi"]); r["ttd_min"] = f(r["ttd_min"])
        r["max_rise"] = f(r["max_rise"]); r["end_ret"] = f(r["end_ret"])

    judged = [r for r in rows if r["state"] in ("SURVIVED", "ELIMINATED")]
    pend = [r for r in rows if r["state"] == "PENDING"]
    fail = [r for r in rows if r["state"] == "FETCH_FAIL"]
    ts_all = [int(r["born_ts"]) for r in rows]
    d0 = datetime.fromtimestamp(min(ts_all), WIB)
    d1 = datetime.fromtimestamp(max(ts_all), WIB)

    out = []
    P = out.append
    P("=" * 74)
    P("TAHAP C — UJI AKURASI CMF CONFLUENCE (replay nyata, aturan v2 asli)")
    P("=" * 74)
    P(f"Periode event : {d0.strftime('%d %b %H:%M')} - {d1.strftime('%d %b %H:%M')} WIB")
    P(f"Event diadili : {len(judged)}   (pending {len(pend)}, fetch-gagal {len(fail)} dibuang)")
    P("Aturan adil   : SURVIVED = 24jam tanpa close-1m < alert*0.95 | ELIMINATED = kena")
    P("Tag           : dihitung di momen BORN dari candle 15m CLOSED (spt live)")

    # ---- 1. tabel per tag ----
    by_tag = defaultdict(list)
    for r in judged:
        by_tag[r["tag"]].append(r)
    n_tot = len(judged)
    base_p = sum(1 for r in judged if r["state"] == "SURVIVED") / n_tot * 100
    P("\n[1] P(SURVIVED 24j | TAG di momen born)  -- angka NYATA, bukan ilustratif")
    P(f"    {'TAG':<14}{'N':>5}{'SURV':>6}{'ELIM':>6}{'P(SURV)':>10}{'medMaxRise':>12}{'medTTD':>9}")
    P("    " + "-" * 62)
    res = {}
    for tag in TAG_ORDER:
        rs = by_tag.get(tag, [])
        if not rs:
            continue
        sv = [r for r in rs if r["state"] == "SURVIVED"]
        el = [r for r in rs if r["state"] == "ELIMINATED"]
        p = len(sv) / len(rs) * 100
        res[tag] = (len(rs), len(sv), len(el), p)
        medmr = sorted(r["max_rise"] or 0 for r in el)[len(el) // 2] if el else 0
        medttd = sorted(r["ttd_min"] for r in el if r["ttd_min"] is not None)
        medttd = medttd[len(medttd) // 2] if medttd else 0
        bar = "#" * int(p / 4)
        P(f"    {tag:<14}{len(rs):>5}{len(sv):>6}{len(el):>6}{p:>9.1f}%{medmr:>11.1f}%{medttd:>8.0f}m  {bar}")
    P(f"    {'BASELINE (semua)':<14}{n_tot:>5}"
      f"{sum(1 for r in judged if r['state']=='SURVIVED'):>6}"
      f"{sum(1 for r in judged if r['state']=='ELIMINATED'):>6}{base_p:>9.1f}%")

    # ---- 2. keputusan utama ----
    P("\n[2] KRITERIA KURSI v3: gap CONFIRMED vs MOMO-ONLY (sama momo MFI>=80, beda CMF)")
    c = res.get("CONFIRMED"); m = res.get("MOMO-ONLY")
    if c and m:
        gap = c[3] - m[3]
        P(f"    P(SURV|CONFIRMED) = {c[3]:.1f}%  (N={c[0]})")
        P(f"    P(SURV|MOMO-ONLY) = {m[3]:.1f}%  (N={m[0]})")
        P(f"    GAP = {gap:+.1f}pp   -> ambang kesepakatan 15-20pp: "
          f"{'LOLOS - CMF layak naik' if gap >= 15 else ('KURANG - perlu data lebih/buang' if gap < 20 else 'BORDERLINE')}")
    else:
        P("    N CONFIRMED/MOMO-ONLY belum cukup utk diputuskan.")
    fad = res.get("FADING")
    if fad:
        P(f"    P(SURV|FADING) = {fad[3]:.1f}% vs baseline {base_p:.1f}% "
          f"({fad[3]-base_p:+.1f}pp) -- FADING = lencana bahaya? "
          f"{'YA' if fad[3] < base_p - 10 else 'LEMAH'}")

    # ---- 3. FADING sbg filter eliminasi ----
    P("\n[3] FADING sebagai ALARM ELIMINASI (confusion)")
    el_all = [r for r in judged if r["state"] == "ELIMINATED"]
    sv_all = [r for r in judged if r["state"] == "SURVIVED"]
    tp = len([r for r in el_all if r["tag"] == "FADING"])
    fp = len([r for r in sv_all if r["tag"] == "FADING"])
    fn = len([r for r in el_all if r["tag"] != "FADING"])
    prec = tp / (tp + fp) * 100 if tp + fp else 0
    rec = tp / (tp + fn) * 100 if tp + fn else 0
    P(f"    FADING & eliminated (bener bahaya) : {tp}")
    P(f"    FADING & survived  (false alarm)   : {fp}")
    P(f"    bukan FADING & eliminated (lolos)  : {fn}")
    P(f"    precision={prec:.1f}%  recall={rec:.1f}%  (semakin tinggi semakin layak jadi veto v3)")

    # ---- 4. CMF kontinu ----
    P("\n[4] CMF KONTINU vs HASIL (bukan cuma tag)")
    buckets = [("< -0.10", lambda x: x < -0.10), ("-0.10..0", lambda x: -0.10 <= x < 0),
               ("0..+0.10", lambda x: 0 <= x < 0.10), ("+0.10..+0.20", lambda x: 0.10 <= x < 0.20),
               (">= +0.20", lambda x: x >= 0.20)]
    buck_res = []
    for name, cond in buckets:
        rs = [r for r in judged if r["cmf"] is not None and cond(r["cmf"])]
        if not rs:
            continue
        p = sum(1 for r in rs if r["state"] == "SURVIVED") / len(rs) * 100
        buck_res.append((name, len(rs), p))
    for name, n, p in buck_res:
        P(f"    CMF {name:>12}: N={n:>3}  P(SURV)={p:5.1f}%  {'#'*int(p/4)}")
    P("    -> pola naik-monotonik = indikator bawa informasi nyata")
    pos_c = [r["cmf"] for r in sv_all if r["cmf"] is not None]
    neg_c = [r["cmf"] for r in el_all if r["cmf"] is not None]
    pos_m = [r["mfi"] for r in sv_all if r["mfi"] is not None]
    neg_m = [r["mfi"] for r in el_all if r["mfi"] is not None]
    a_c, a_m = auc(pos_c, neg_c), auc(pos_m, neg_m)
    P(f"    AUC CMF  (survived vs eliminated): {a_c:.3f}" if a_c else "    AUC CMF: n/a")
    P(f"    AUC MFI  (survived vs eliminated): {a_m:.3f}" if a_m else "    AUC MFI: n/a")
    P("    -> AUC 0.5 = tebak2an; >0.55 terpakai; >0.60 bagus. CMF > MFI = CMF nambah info")

    # ---- 5. kasus ----
    P("\n[5] KASUS NYATA (bukti visual)")
    traps = sorted([r for r in el_all if r["tag"] == "FADING"],
                   key=lambda r: r["max_rise"] or 0, reverse=True)[:4]
    P("    MOMO-TRAP yang kebaca FADING (pump gede lalu eliminasi):")
    for r in traps:
        P(f"      {r['symbol']:<14} {r['born_wib']}  alert={r['alert']:.6g}  "
          f"CMF={r['cmf']:+.2f} MFI={r['mfi']:.0f}  naik sementara {r['max_rise']:.0f}% "
          f"lalu MATI {r['ttd_min']:.0f} menit")
    false_a = sorted([r for r in sv_all if r["tag"] == "FADING"],
                     key=lambda r: r["max_rise"] or 0, reverse=True)[:3]
    if false_a:
        P("    FALSE ALARM (FADING tapi lolos 24j) — jujur, ini biayanya:")
        for r in false_a:
            P(f"      {r['symbol']:<14} {r['born_wib']}  CMF={r['cmf']:+.2f}  "
              f"naik {r['max_rise']:.0f}% dan SURVIVED (end {r['end_ret']:+.0f}%)")
    wins = sorted([r for r in sv_all if r["tag"] == "CONFIRMED"],
                  key=lambda r: r["max_rise"] or 0, reverse=True)[:3]
    if wins:
        P("    CONFIRMED winners:")
        for r in wins:
            P(f"      {r['symbol']:<14} {r['born_wib']}  CMF={r['cmf']:+.2f} MFI={r['mfi']:.0f}  "
              f"naik {r['max_rise']:.0f}% (end {r['end_ret']:+.0f}%)")

    P("\n=== ANALISIS SELESAI ===")
    report = "\n".join(out)
    print(report)
    Path("/home/z/my-project/scripts/sim_val_analyze_output.txt").write_text(report)

    # ---- grafik ----
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(13.5, 5.6), constrained_layout=True)
    tags = [t for t in TAG_ORDER if t in res]
    vals = [res[t][3] for t in tags]
    ns = [res[t][0] for t in tags]
    cols = [TAG_COLOR[t] for t in tags]
    y = range(len(tags))
    ax1.barh(y, vals, color=cols, alpha=0.88)
    ax1.axvline(base_p, color="#111827", ls="--", lw=1.4)
    ax1.text(base_p + 1, len(tags) - 0.45, f"baseline {base_p:.0f}%", fontsize=10, color="#111827")
    for i, (v, n) in enumerate(zip(vals, ns)):
        ax1.text(v + 1, i, f"{v:.0f}%  (N={n})", va="center", fontsize=10)
    ax1.set_yticks(list(y), tags)
    ax1.invert_yaxis()
    ax1.set_xlim(0, 100)
    ax1.set_xlabel("P(SURVIVED 24 jam) %")
    ax1.set_title("Akurasi tag confluence di momen BORN\n(replay aturan v2 asli, event nyata)", fontsize=12)

    if buck_res:
        names = [b[0] for b in buck_res]
        pv = [b[2] for b in buck_res]
        nn = [b[1] for b in buck_res]
        shade = ["#dc2626", "#f87171", "#d1d5db", "#86efac", "#16a34a"]
        ax2.bar(names, pv, color=shade[: len(names)], alpha=0.9)
        ax2.axhline(base_p, color="#111827", ls="--", lw=1.4)
        ax2.text(len(names) - 0.5, base_p + 1.5, f"baseline {base_p:.0f}%",
                 ha="right", fontsize=10, color="#111827")
        for i, (v, n) in enumerate(zip(pv, nn)):
            ax2.text(i, v + 1.5, f"{v:.0f}%\nN={n}", ha="center", fontsize=10)
        ax2.set_ylim(0, 100)
        ax2.set_xlabel("Chaikin Money Flow (20) saat pump lahir")
        ax2.set_ylabel("P(SURVIVED 24 jam) %")
        ax2.set_title("CMF kontinu sebagai prediktor\n(makin tinggi CMF = makin tahan)", fontsize=12)

    fig.suptitle("Validasi Akurasi CMF Confluence - WhaleGlass (data Binance nyata)", fontsize=13, weight="bold")
    fig.savefig(PNG, dpi=150)
    print(f"\nGrafik: {PNG}")


if __name__ == "__main__":
    main()
