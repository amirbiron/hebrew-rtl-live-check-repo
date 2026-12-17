// Run rtl_probe.js on a page with Playwright for Node. Same options and the
// same output as run_probe.py; use whichever Playwright the machine has.
//
//   node run_probe.mjs URL_OR_FILE [--width 1280] [--height 900] [--out DIR]
//                      [--wait-ms 500] [--no-differential]
//                      [--storage-state FILE] [--browser-path FILE]
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const USAGE = 'usage: node run_probe.mjs URL_OR_FILE [--width 1280] [--height 900] [--out DIR] [--wait-ms 500] [--no-differential] [--storage-state FILE] [--browser-path FILE]';
process.on('uncaughtException', (e) => {
  const first = String(e.message || e).trim().split('\n')[0];
  const hint = /Executable doesn't exist/.test(first) ? ' Pass --browser-path with the path of an installed Chrome or Chromium.' : '';
  console.error(`could not finish the check: ${first}${hint}`);
  process.exit(1);
});

function loadPlaywright() {
  // The project's own copy, then NODE_PATH, then the global npm folder.
  const from = [join(process.cwd(), 'x.js'), import.meta.url];
  try { from.push(join(execSync('npm root -g', { encoding: 'utf8' }).trim(), 'x.js')); } catch { /* no npm: the first two still apply */ }
  for (const base of from) {
    const req = createRequire(base);
    for (const name of ['playwright', 'playwright-core', '@playwright/test']) {
      try { return req(name); } catch { /* try the next one */ }
    }
  }
  console.error('Playwright for Node was not found. Use run_probe.py, or install playwright.');
  process.exit(2);
}

const { values: a, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    width: { type: 'string', default: '1280' }, height: { type: 'string', default: '900' },
    out: { type: 'string', default: 'rtl-probe-out' }, 'wait-ms': { type: 'string', default: '500' },
    'no-differential': { type: 'boolean', default: false },
    'storage-state': { type: 'string' }, 'browser-path': { type: 'string' }, help: { type: 'boolean', default: false },
  },
});
const target = positionals[0];
if (a.help) { console.log(USAGE); process.exit(0); }
if (!target) { console.error(USAGE); process.exit(2); }

const probe = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'rtl_probe.js'), 'utf8');
const url = existsSync(target) ? pathToFileURL(resolve(target)).href : target;
mkdirSync(a.out, { recursive: true });

const { chromium } = loadPlaywright();
const browser = await chromium.launch({ executablePath: a['browser-path'] });
const context = await browser.newContext({ viewport: { width: +a.width, height: +a.height }, storageState: a['storage-state'] });
const page = await context.newPage();
const response = await page.goto(url, { waitUntil: 'load' });
try {
  // Pages that poll or stream never go idle; measure them anyway.
  await page.waitForLoadState('networkidle', { timeout: 10000 });
} catch (e) { console.log(`note: network did not go idle, measuring anyway (${e.name})`); }
// Scroll down and back, so content that appears only on scroll is drawn.
await page.evaluate(async () => {
  for (let i = 0; i < 40 && scrollY + innerHeight < document.documentElement.scrollHeight - 2; i++) {
    scrollBy({ top: innerHeight * 0.8, behavior: 'instant' });
    await new Promise((ok) => setTimeout(ok, 120));
  }
  scrollTo({ top: 0, behavior: 'instant' });
});
await page.waitForTimeout(+a['wait-ms']);
await page.screenshot({ path: join(a.out, 'page.png'), fullPage: true }); // before the probe, which flips the page
if (a['no-differential']) await page.evaluate('window.__RTL_PROBE_OPTS = {differential: false}');
const r = await page.evaluate(probe);
r.engine = `chromium ${browser.version()}`;
r.http_status = response ? response.status() : null;
await browser.close();
writeFileSync(join(a.out, 'probe.json'), JSON.stringify(r, null, 2));

const lines = [`${r.probe} | ${r.engine} | viewport ${r.page.viewport} | html dir=${r.page.html_dir} lang=${r.page.html_lang}`];
if ((r.http_status ?? 0) >= 400) lines.push(`  WARNING: the server answered ${r.http_status} ("${r.page.title}"): this is probably an error page, not the site`);
for (const k of ['controls', 'text_align_left', 'rtl_text_in_ltr', 'edge_punctuation', 'digit_sequences', 'symbol_sides', 'truncation', 'icons', 'fields', 'overrides', 'overlays']) {
  lines.push(`  ${k}: ${r[k].total}${r[k].not_returned ? `  WARNING: ${r[k].not_returned} not returned, raise maxPerCheck` : ''}`);
}
const d = r.differential;
if (d.ran) {
  const moved = d.mismatches.items.filter((m) => m.changed_line).length;
  lines.push(`  differential: compared ${d.compared}, mismatches ${d.mismatches.total} (${moved} changed line), decorations not mirrored ${d.decorations_not_mirrored.total}`);
  if (d.separate_rtl_stylesheet) lines.push(`  WARNING: separate RTL stylesheet ${r.page.rtl_stylesheets} - differential results are not valid on this page`);
} else {
  lines.push(`  differential: not run (${d.reason ?? 'turned off'})`);
}
lines.push(`  digit sequences shown out of logical order: ${r.digit_sequences.out_of_order_total} (wrapped: ${r.digit_sequences.wrapped_total})`);
if (r.page.elements_measured < r.page.elements_total) lines.push(`  WARNING: measured ${r.page.elements_measured} of ${r.page.elements_total} elements, raise maxElements`);
console.log(lines.join('\n'));
console.log(`facts: ${join(a.out, 'probe.json')}  screenshot: ${join(a.out, 'page.png')}`);
