import asyncio
import os
from playwright.async_api import async_playwright

HTML = '/home/z/my-project/download/cmf_design_sim.html'
OUT = '/home/z/my-project/download/cmf_design_sim.png'


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        page = await browser.new_page(
            viewport={'width': 1300, 'height': 900},
            device_scale_factor=2,
        )
        await page.goto(f'file://{HTML}', wait_until='networkidle')
        await page.wait_for_timeout(600)

        el = page.locator('#root')
        bbox = await el.bounding_box()
        if bbox:
            fit_w = max(1300, int(bbox['width'] + 60))
            fit_h = int(bbox['height'] + 60)
            await page.set_viewport_size({'width': fit_w, 'height': fit_h})
            await page.wait_for_timeout(300)
            print(f"root bbox: {bbox['width']:.0f}x{bbox['height']:.0f} -> viewport {fit_w}x{fit_h}")

        await el.screenshot(path=OUT)
        await browser.close()
        print(f'OK {OUT} ({os.path.getsize(OUT)/1024:.0f}KB)')


if __name__ == '__main__':
    asyncio.run(main())
