#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Screenshot mockup web +CMF -> PNG (2x DPR, full page)."""
from playwright.sync_api import sync_playwright

SRC = "file:///home/z/my-project/download/whaleglass-cmf-web-mockup.html"
OUT = "/home/z/my-project/download/whaleglass-cmf-web-mockup.png"

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={"width": 1360, "height": 1000}, device_scale_factor=2)
    pg.goto(SRC)
    pg.wait_for_timeout(400)
    pg.screenshot(path=OUT, full_page=True)
    b.close()
print("saved:", OUT)
