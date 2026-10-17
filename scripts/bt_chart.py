# Timeline AGT: aturan lama vs usulan user — read-only visual dari bt_events.json
import json
import matplotlib
matplotlib.use("Agg")
import matplotlib.font_manager as fm
for f in [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/chinese/NotoSansSC-Regular.ttf",
]:
    try:
        fm.fontManager.addfont(f)
    except Exception:
        pass
import matplotlib.pyplot as plt
import matplotlib.dates as mdates
from datetime import datetime, timezone

plt.rcParams["font.sans-serif"] = ["DejaVu Sans", "Noto Sans SC"]
plt.rcParams["axes.unicode_minus"] = False

BG, PANEL = "#0A0C0A", "#101410"
GREEN, RED, GOLD, TXT, GRID = "#96E75B", "#F2555A", "#E7C75B", "#D8E4D0", "#243024"

d = json.load(open("/home/z/my-project/scripts/bt_events.json"))
ts = [datetime.fromtimestamp(c["t"], tz=timezone.utc) for c in d["candles"]]
close = [c["c"] for c in d["candles"]]
high = [c["h"] for c in d["candles"]]

# episode span: BORN -> end berikutnya per (src, urutan)
def spans(events):
    out, open_e = [], {}
    for e in events:
        if e["ev"] == "BORN":
            open_e[e["src"]] = e
        elif e["ev"] in ("ELIMINATED", "SURVIVED", "ALIVE-EOD") and e["src"] in open_e:
            b = open_e.pop(e["src"])
            out.append((b["t"], e["t"], e["ev"], e["src"], b["alert"]))
    return out

fig, axes = plt.subplots(2, 1, figsize=(13, 7.6), sharex=True, constrained_layout=True)
fig.patch.set_facecolor(BG)

peak_i = max(range(len(high)), key=lambda i: high[i])
peak_t, peak_v = ts[peak_i], high[peak_i]

for ax, name, sub in (
    (axes[0], "OLD", "aturan lama: elim -0.5% (wick) + re-arm ketat -> 7x lahir, 7x mati, blackout saat pump"),
    (axes[1], "NEW2", "usulan lu: elim -5% (2x konfirmasi) + tanpa re-arm -> episode hidup nyaris tanpa jeda (cover 99%)"),
):
    ax.set_facecolor(PANEL)
    ax.plot(ts, close, color=TXT, lw=0.9, zorder=3)
    for t0, t1, fate, src, alert in spans(d["engines"][name]):
        c = {"ELIMINATED": RED, "SURVIVED": GOLD}.get(fate, GREEN)
        ax.axvspan(datetime.fromtimestamp(t0, tz=timezone.utc), datetime.fromtimestamp(t1, tz=timezone.utc),
                   color=c, alpha=0.22 if fate != "ALIVE-EOD" else 0.3, lw=0, zorder=1)
        ax.axhline(alert, color=c, lw=0.6, ls=":", alpha=0.5, zorder=2)
    for e in d["engines"][name]:
        x = datetime.fromtimestamp(e["t"], tz=timezone.utc)
        if e["ev"] == "BORN":
            ax.scatter([x], [e["alert"]], marker="^", s=52, color=GREEN, zorder=5, edgecolors=BG, linewidths=0.5)
        elif e["ev"] == "ELIMINATED":
            ax.scatter([x], [e["price"]], marker="x", s=58, color=RED, zorder=5, linewidths=1.6)
    ax.scatter([peak_t], [peak_v], marker="*", s=170, color=GOLD, zorder=6, edgecolors=BG, linewidths=0.5)
    ax.annotate(f"puncak {peak_v:.4f}", (peak_t, peak_v), xytext=(-95, 8), textcoords="offset points",
                color=GOLD, fontsize=9, fontweight="bold")
    ax.set_ylabel("Harga (USDT)", color=TXT, fontsize=9)
    ax.tick_params(colors=TXT, labelsize=8.5)
    ax.grid(color=GRID, lw=0.5, alpha=0.6)
    ax.set_yscale("log")
    ax.set_title(f"AGT 15 Okt 2026 — {name}: {sub}", color=TXT, fontsize=10.5, loc="left", pad=8)
    for sp in ax.spines.values():
        sp.set_color(GRID)

axes[1].xaxis.set_major_formatter(mdates.DateFormatter("%H:%M", tz=timezone.utc))
axes[1].set_xlabel("Waktu UTC (15 Okt 2026)", color=TXT, fontsize=9)

from matplotlib.lines import Line2D
leg = [
    Line2D([], [], marker="^", ls="", color=GREEN, label="BORN (alert lahir)"),
    Line2D([], [], marker="x", ls="", color=RED, label="ELIMINATED"),
    Line2D([], [], marker="*", ls="", color=GOLD, label="Puncak hari"),
    Line2D([], [], ls="-", color=RED, alpha=0.45, lw=6, label="Rentang episode mati muda"),
    Line2D([], [], ls="-", color=GREEN, alpha=0.45, lw=6, label="Rentang episode hidup"),
]
leg = fig.legend(handles=leg, loc="outside lower center", ncol=5, facecolor=PANEL, edgecolor=GRID,
                 labelcolor=TXT, fontsize=9)
fig.suptitle("WhaleGlass backtest — kenapa alert AGT 'kembali ke awal': aturan lama membunuh episode lalu mendiamkan pump",
             color=TXT, fontsize=12, fontweight="bold")

out = "/home/z/my-project/download/wg_bt_agt_old_vs_new.png"
fig.savefig(out, dpi=150, facecolor=BG)
print("OK ->", out)
