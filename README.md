# Hebrew RTL Live Check

An agent skill that checks how a live web page really displays Hebrew, in a real browser.

Most RTL bugs cannot be seen in the code. A phone number typed with spaces is drawn with its groups reversed, "Acme Ltd." turns into ".Acme Ltd", an accent stripe stays on the wrong side. This skill measures the rendered page with a bundled script, lets the agent judge the facts with screenshots, and returns a report with suggested fixes. Nothing is changed without approval.

## What it checks

- **Text:** reversed ranges and phone numbers, jumping punctuation, Hebrew inside LTR boxes, hidden control characters, names that lose their beginning when cut.
- **Layout:** positions, borders, padding and corners that do not mirror, left-aligned Hebrew, arrows that point the wrong way.
- **Widths:** desktop and mobile, with windows and menus open.

## Requirements

- A terminal agent that can view images, such as Claude Code or Cursor.
- Playwright for Python or for Node, with Chromium or Chrome.

## Install

Copy the `hebrew-rtl-live-check/` folder into your agent's skills folder, then ask: "check RTL on this page".

## Try it without an agent

```bash
python3 hebrew-rtl-live-check/scripts/run_probe.py https://example.com --out rtl-out
```

## Tests

```bash
python3 hebrew-rtl-live-check/tests/selftest.py
```

## Scope and limits

Tested in Chromium only. It does not write RTL code. For that, see [hebrew-rtl-best-practices](https://agentskills.co.il/en/skills/localization/hebrew-rtl-best-practices).

## License

MIT
