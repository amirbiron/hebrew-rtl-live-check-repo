#!/usr/bin/env python3
"""Run rtl_probe.js on a page with Playwright and save the facts plus a screenshot.

For environments with Python + Playwright. If only Playwright for Node is
installed, use run_probe.mjs: same options, same output. In Claude in Chrome,
skip both and pass rtl_probe.js to javascript_tool instead.

Usage:
    python run_probe.py URL_OR_FILE [--width 1280] [--height 900] [--out DIR]
                        [--wait-ms 500] [--no-differential]
                        [--storage-state FILE] [--browser-path FILE]

--storage-state  a Playwright storage state file, for pages behind a login
--browser-path   use this Chrome/Chromium instead of the one Playwright installs

Writes DIR/probe.json and DIR/page.png (full page), and prints a short summary.
The screenshot is taken BEFORE the probe runs, because the probe flips the
page direction for a moment while it measures.
"""
import argparse
import asyncio
import json
import pathlib
import sys

try:
    from playwright.async_api import Error as PlaywrightError
    from playwright.async_api import async_playwright
except ImportError:
    sys.exit("Playwright for Python is not installed. If the machine has Playwright for Node, use run_probe.mjs; otherwise install it: pip install playwright && playwright install chromium")

PROBE = pathlib.Path(__file__).with_name("rtl_probe.js").read_text(encoding="utf-8")


def to_url(target: str) -> str:
    p = pathlib.Path(target)
    if p.exists():
        return p.resolve().as_uri()
    return target


async def scroll_through(page):
    """Scroll down and back, so content that appears only on scroll is drawn."""
    await page.evaluate("""async () => {
      for (let i = 0; i < 40 && scrollY + innerHeight < document.documentElement.scrollHeight - 2; i++) {
        scrollBy({ top: innerHeight * 0.8, behavior: 'instant' });
        await new Promise((r) => setTimeout(r, 120));
      }
      scrollTo({ top: 0, behavior: 'instant' });
    }""")


async def run(target, width, height, out_dir, wait_ms, differential, storage_state=None, browser_path=None):
    out = pathlib.Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(executable_path=browser_path)
        context = await browser.new_context(viewport={"width": width, "height": height}, storage_state=storage_state)
        page = await context.new_page()
        response = await page.goto(to_url(target), wait_until="load")
        try:
            # Pages that poll or stream never go idle; measure them anyway.
            await page.wait_for_load_state("networkidle", timeout=10000)
        except Exception as e:  # noqa: BLE001
            print(f"note: network did not go idle, measuring anyway ({type(e).__name__})")
        await scroll_through(page)
        await page.wait_for_timeout(wait_ms)
        await page.screenshot(path=str(out / "page.png"), full_page=True)
        if not differential:
            await page.evaluate("window.__RTL_PROBE_OPTS = {differential: false}")
        result = await page.evaluate(PROBE)
        result["engine"] = f"chromium {browser.version}"
        result["http_status"] = response.status if response else None
        await browser.close()
    (out / "probe.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return result


def summary(r):
    keys = ["controls", "text_align_left", "rtl_text_in_ltr", "edge_punctuation", "digit_sequences", "symbol_sides", "truncation", "icons", "fields", "overrides", "overlays"]
    lines = [f"{r['probe']} | {r.get('engine')} | viewport {r['page']['viewport']} | html dir={r['page']['html_dir']} lang={r['page']['html_lang']}"]
    if (r.get("http_status") or 0) >= 400:
        lines.append(f"  WARNING: the server answered {r['http_status']} (\"{r['page']['title']}\"): this is probably an error page, not the site")
    for k in keys:
        cut = r[k]["not_returned"]
        lines.append(f"  {k}: {r[k]['total']}" + (f"  WARNING: {cut} not returned, raise maxPerCheck" if cut else ""))
    d = r["differential"]
    if d.get("ran"):
        moved = sum(1 for m in d["mismatches"]["items"] if m["changed_line"])
        lines.append(f"  differential: compared {d['compared']}, mismatches {d['mismatches']['total']} ({moved} changed line), decorations not mirrored {d['decorations_not_mirrored']['total']}")
        if d.get("separate_rtl_stylesheet"):
            lines.append(f"  WARNING: separate RTL stylesheet {r['page']['rtl_stylesheets']} - differential results are not valid on this page")
    else:
        lines.append(f"  differential: not run ({d.get('reason', 'turned off')})")
    seq = r["digit_sequences"]
    lines.append(f"  digit sequences shown out of logical order: {seq['out_of_order_total']} (wrapped: {seq['wrapped_total']})")
    if r["page"]["elements_measured"] < r["page"]["elements_total"]:
        lines.append(f"  WARNING: measured {r['page']['elements_measured']} of {r['page']['elements_total']} elements, raise maxElements")
    return "\n".join(lines)


def main():
    ap = argparse.ArgumentParser(description="Measure how a live page really displays Hebrew and RTL: saves probe.json and page.png.")
    ap.add_argument("target", help="URL or local HTML file")
    ap.add_argument("--width", type=int, default=1280)
    ap.add_argument("--height", type=int, default=900)
    ap.add_argument("--out", default="rtl-probe-out")
    ap.add_argument("--wait-ms", type=int, default=500)
    ap.add_argument("--no-differential", action="store_true")
    ap.add_argument("--storage-state", help="Playwright storage state file, for pages behind a login")
    ap.add_argument("--browser-path", help="Chrome or Chromium executable to use instead of Playwright's own")
    a = ap.parse_args()
    try:
        r = asyncio.run(run(a.target, a.width, a.height, a.out, a.wait_ms, not a.no_differential, a.storage_state, a.browser_path))
    except PlaywrightError as e:
        hint = " Pass --browser-path with the path of an installed Chrome or Chromium." if "Executable doesn't exist" in str(e) else ""
        sys.exit(f"could not check {a.target}: {str(e).strip().splitlines()[0]}{hint}")
    print(summary(r))
    print(f"facts: {pathlib.Path(a.out) / 'probe.json'}  screenshot: {pathlib.Path(a.out) / 'page.png'}")


if __name__ == "__main__":
    main()
