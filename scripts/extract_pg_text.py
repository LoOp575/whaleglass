#!/usr/bin/env python3
"""Ekstrak teks visible dari artefak riset PumpGlass (JSON berisi data.html / raw html)."""
import json, re, html
from html.parser import HTMLParser

class TextGrab(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
        self.skip = 0
    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "noscript", "svg"):
            self.skip += 1
    def handle_endtag(self, tag):
        if tag in ("script", "style", "noscript", "svg") and self.skip:
            self.skip -= 1
        if tag in ("p", "div", "li", "tr", "h1", "h2", "h3", "h4", "br", "section"):
            self.parts.append("\n")
    def handle_data(self, d):
        if not self.skip:
            self.parts.append(d)

def strip_html(raw: str) -> str:
    p = TextGrab()
    try:
        p.feed(raw)
    except Exception:
        pass
    txt = "".join(p.parts)
    txt = re.sub(r"[ \t]+", " ", txt)
    txt = re.sub(r"\n\s*\n+", "\n", txt)
    return txt.strip()

SOURCES = [
    ("pumpglass_home.json", "json-html", "HOME"),
    ("pumpglass_about.json", "json-html", "ABOUT"),
    ("pumpglass_pricing.json", "json-html", "PRICING(json)"),
    ("pricing_raw.html", "raw", "PRICING(raw)"),
    ("signin_raw.html", "raw", "SIGNIN"),
    ("btc_page.html", "raw", "BTC TOKEN PAGE"),
]

OUT = "/home/z/my-project/scripts/pg_text_dump.txt"
with open(OUT, "w") as f:
    for path, kind, label in SOURCES:
        try:
            raw = open(path, encoding="utf-8", errors="ignore").read()
            if kind == "json-html":
                d = json.loads(raw)
                raw = d.get("data", {}).get("html", "") or d.get("data", {}).get("content", "")
            txt = strip_html(raw)
            f.write(f"\n{'='*70}\n== {label} ({path}) — {len(txt)} chars\n{'='*70}\n")
            f.write(txt + "\n")
            print(f"{label}: {len(txt)} chars")
        except Exception as e:
            print(f"{label}: ERROR {e}")
print("dump →", OUT)
