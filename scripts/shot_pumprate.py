#!/usr/bin/env python3
# Screenshot mockup Pump Rate -> PNG (skill charts: playwright-css workflow)
import asyncio, os
from playwright.async_api import async_playwright

HTML = "/home/z/my-project/scripts/pumprate_mockup.html"
OUT = "/home/z/my-project/download/pumprate_mockup.png"

async def main():
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        page = await browser.new_page(viewport={"width": 1560, "height": 900}, device_scale_factor=2)
        await page.goto(f"file://{HTML}", wait_until="networkidle")
        await page.wait_for_timeout(400)
        el = page.locator("#root")
        bbox = await el.bounding_box()
        if bbox:
            fit_w = max(1560, int(bbox["width"] + 40))
            fit_h = int(bbox["height"] + 40)
            await page.set_viewport_size({"width": fit_w, "height": fit_h})
            await page.wait_for_timeout(200)
        await el.screenshot(path=OUT)
        await browser.close()
        print(f"OK {OUT} ({os.path.getsize(OUT)/1024:.0f}KB)")

asyncio.run(main())
