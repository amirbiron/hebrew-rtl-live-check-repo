---
name: hebrew-rtl-live-check
description: >-
  Checks how a live web page really displays Hebrew and RTL in a real browser.
  A bundled script measures facts on the page (reversed phone numbers and ranges,
  punctuation that jumps in English names, Hebrew inside LTR boxes, styles that do
  not mirror, hidden control characters), and the agent judges them with
  screenshots and returns a report with suggested fixes. Use when the user
  explicitly asks to check, test or audit RTL or Hebrew display on a page or site,
  "bdikat RTL", "livdok et ha'ivrit ba'atar", "תבדוק RTL", "בדיקת RTL לאתר", or
  "check RTL on this page". Works on local and public pages at desktop and mobile
  widths, and fixes only after approval. Do NOT use for writing RTL code, logical
  properties or Hebrew fonts (use hebrew-rtl-best-practices), for native mobile
  apps, or on its own initiative after a UI change.
license: MIT
compatibility: >-
  Needs a terminal agent that can view images, plus Playwright for Python or for
  Node with Chromium or Chrome. Network access only to the page being checked.
  Not for upload platforms (Claude.ai, ChatGPT), which cannot run the browser.
---

# Hebrew RTL Live Check

## Instructions

An RTL bug exists only after the browser has drawn the page, so reading the code does not reveal it. The work is split: `scripts/rtl_probe.js` measures the live page and returns facts without judging, the agent judges each fact with a screenshot, and the user approves before anything changes.

Two kinds of bugs need different fixes, so keep them apart in the report:
- **Text layer:** the bidi algorithm orders characters wrongly. A range flips, the groups of a phone number (mispar telefon) swap, a hidden character reverses a word.
- **Layout layer:** CSS written with physical sides (`margin-left`, `left: 16px`, `border-left`) does not mirror.

### Step 1: Prepare the page

- **Real Hebrew content.** Filler text in English checks almost nothing. Numbers are the exception: what flips them is the direction of the box, so a table cell that holds only a spaced phone number is drawn reversed.
- **Two widths:** 1280 and 390. Some bugs appear only when text wraps or the menu collapses.
- **Open states.** The probe sees only what is in the DOM now. Open every modal, dropdown, tooltip and toast and run again. Compare with a run of the same page and width without the window, to see what the window added.
- **Fields with text.** Type a Hebrew sentence that ends with a question mark into search and free-text fields. Typing only: do not submit or save.
- **Many pages of one template.** Check all or a sample and say which. A finding that repeats at the same `path` is one finding with a page count.
- **Public sites.** Load public pages and read them, nothing more. Do not submit forms or run dozens of pages in a row on someone else's site.

### Step 2: Run the probe and take screenshots

Use the runner that matches the Playwright already installed. Both take the same options and give the same output:

```bash
python3 scripts/run_probe.py http://localhost:3000/page --out rtl-out
python3 scripts/run_probe.py http://localhost:3000/page --width 390 --height 844 --out rtl-out-mobile
node scripts/run_probe.mjs http://localhost:3000/page --out rtl-out
```

Add `--browser-path /usr/bin/google-chrome` when Playwright has no browser of its own. The runner scrolls the page so that content revealed on scroll is drawn, saves `page.png` before measuring, then saves `probe.json`.

- **Read the printed summary.** A `WARNING` line means something was not measured: an error page, a cut list, or elements left out. Handle it or write it in the report.
- **Page behind a login.** Log in once in a short Playwright script, save the session with `context.storage_state(path="state.json")`, and pass `--storage-state state.json` to every run. Whoever holds that file is logged in, so keep it out of git and delete it at the end.
- **Open window.** Write a short Playwright script that opens it, then run `page.evaluate(source)` with the content of `rtl_probe.js`. The whole file is one expression that returns an object.
- **Do not take screenshots while the probe runs.** It flips the page direction for a moment and restores it.

**When the screenshot is not sharp, measure.** A full-page screenshot is too small to show which side a period is on. For any finding that depends on one character, screenshot the single element at 2x to 4x on a fresh page. If doubt remains, measure the characters with `document.createRange()` and `getBoundingClientRect()`. The measurement decides.

### Step 3: Classify every fact

Read the sections of `references/field-guide.md` for the fields that came back non-empty. Give each fact one of three verdicts, with evidence:

| Verdict | Meaning |
|---|---|
| Bug | The fact and the screenshot together show something broken. Say where: in Hebrew now, or only if the page is shown in LTR. An element written with a physical side that looks right in Hebrew is debt, not a visible fault |
| Not a bug | Checked and ruled out, with the reason. Example: a play icon that was not mirrored |
| Cannot decide | Intent is missing, or the check is not valid on this page. A legitimate verdict, better than a guess |

Then go over the screenshots for what leaves no trace in the output. The list is in section 5 of the field guide.

### Step 4: Write the report

In the user's language, short and easy to scan:

1. **What was checked:** address, engine, widths, opened states, and whether the differential check was valid.
2. **Bugs visible in Hebrew now:** where, the evidence (the number from the output and what the screenshot shows), and a suggested fix. For fixes, use the matching step in `hebrew-rtl-best-practices`.
3. **Broken only in LTR:** a short list, relevant only if the site has or will have an LTR version.
4. **Cannot decide:** what is missing.
5. **Checked and ruled out:** one line each, so nobody checks it again.
6. **Closing line:** "No further findings of the types checked, in [engine] at [widths]. Not checked: [states, engines]." Never "the page is fine".

### Step 5: Stop for approval, fix, measure again

Stop after the report and let the user choose what to fix. After approval, fix, run the same page at the same width again, and confirm two things by comparing numbers: the finding is gone, and no new finding appeared. On a site without code access, the report is the deliverable.

## Examples

### Example 1: Check a customer table in an admin panel
User says: "Check RTL on the customers page, some phones look wrong" ("tivdok RTL ba'amud lakochot")
Actions:
1. Save a login session, run the probe at 1280 and 390, open the note window and run again
2. `digit_sequences` returns 050 321 4450 with `visual_matches_logical: false`, and `edge_punctuation` returns "Acme Ltd." with the mark on the left
3. Confirm both on an enlarged screenshot of the cell
4. Report two text-layer bugs: isolate the phone with `<span dir="ltr">` and the name with `<bdi>`, and wait for approval
Result: After the fix, both fields come back empty for those cells and no new finding appears.

### Example 2: Audit a public landing page
User says: "Is the Hebrew on this site displayed correctly?" ("ha'im ha'ivrit ba'atar takina?")
Actions:
1. Run the probe on the public URL at 1280 and 390, without logging in or submitting anything
2. Find that an accent stripe stayed on the left (`decorations_not_mirrored`, kind border) and that the "next" arrow points right
3. Rule out a phone with plain hyphens, which came back with `visual_matches_logical: true`
Result: A report with two layout bugs, one item ruled out, and a closing line that names what was not checked.

### Example 3: A mostly English site with Hebrew sections
User says: "Run an RTL check on my portfolio"
Actions:
1. The summary says the differential check did not run because nothing on the page is RTL, or compares only the RTL areas
2. `rtl_text_in_ltr` points at `html`
3. Ask whether the site is meant to be Hebrew. If it is English by design, check only that the Hebrew paragraphs themselves are RTL
Result: No false alarm about the whole page, and a short list of Hebrew paragraphs that need `dir="rtl"`.

## Bundled Resources

### Scripts
- `scripts/rtl_probe.js` -- The measuring script that runs inside the page and returns one object of facts. The runners load it.
- `scripts/run_probe.py` -- Runner for Playwright for Python. Run: `python3 scripts/run_probe.py --help`
- `scripts/run_probe.mjs` -- Runner for Playwright for Node, with the same options and output. Run: `node scripts/run_probe.mjs --help`

### References
- `references/field-guide.md` -- What every field in the output means, when it is a bug and when it is not, and what only a screenshot shows. Consult when classifying findings in Step 3.
- `references/probe-internals.md` -- Thresholds, limits and how to run the bundled tests. Consult when a result looks impossible, or before changing the probe.

## Gotchas

- Agents trust a full-page screenshot for tiny details and misread which side a period or a label is on. Enlarge the element or measure it.
- Agents write "the page is displayed correctly" when the output is empty. An empty output covers only the checks that ran, in one engine and at those widths.
- Agents rule on the "correct" side of the percent sign. It is a convention. Report only inconsistency within one page.
- Agents read `border-left` in computed style as proof that someone wrote a physical side. In RTL, `border-inline-end` computes to exactly the same value.
- Agents report each reversed range or each card of one template as a separate bug. Group them by cause.
- On a site with a separate RTL stylesheet (rtlcss output, `bootstrap.rtl.css`), healthy elements come back as mismatches. When `separate_rtl_stylesheet` is true, judge the layout by screenshot only.
- A date on the right of a time is the correct Hebrew order, not a reversed sequence.

## Reference Links

| Source | URL | What to Check |
|--------|-----|---------------|
| Unicode Bidirectional Algorithm (UAX #9) | https://www.unicode.org/reports/tr9/ | Why spaced ranges split and hyphenated ones do not (rules W4 to W7), bracket mirroring (N0, L4) |
| W3C, Inline markup and bidirectional text | https://www.w3.org/International/articles/inline-bidi-markup/ | Isolating names, phones and other inserted values |
| W3C, Unicode controls vs. markup | https://www.w3.org/International/questions/qa-bidi-controls | Control characters and why markup is preferred |
| MDN, the bdi element | https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/bdi | Isolation of user-entered text |
| Runtime BiDi structural verification (arXiv 2610.32934) | https://arxiv.org/abs/2610.32934 | The differential method and its thresholds |
| Playwright, Authentication | https://playwright.dev/docs/auth | Saving and reusing a login session |

## Troubleshooting

### Error: "Executable doesn't exist"
Cause: Playwright is installed without its own browser
Solution: Pass `--browser-path` with an installed Chrome or Chromium, or run `playwright install chromium`.

### Error: "WARNING: the server answered 403" (or 429)
Cause: The site refused the automated browser or limited the request rate, so the result describes an error page
Solution: Do not work around the block. Tell the user, and check a local or staging copy instead.

### Error: "differential: not run (nothing on this page is RTL...)"
Cause: No box on the page has an RTL direction. Either the page is English by design, or a Hebrew page is missing `dir="rtl"` on `html`
Solution: Look at `rtl_text_in_ltr`. Hebrew text there means the declaration is missing.

### Error: "Almost every element comes back as a mismatch"
Cause: Usually a separate RTL stylesheet whose file name does not contain "rtl", so it was not detected. Confirm by looking at the loaded CSS files
Solution: Judge the layout by screenshot, or load the LTR version of the app (an English locale) and compare the two by hand.
