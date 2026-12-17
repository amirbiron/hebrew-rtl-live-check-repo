# Probe Internals: Thresholds, Limits and Changing the Script

Not needed for checking a site. Read it before changing `rtl_probe.js`, or when a result looks impossible.

## Contents

1. How the differential check works
2. Thresholds and where they come from
3. Known limits
4. Running the tests after a change

## 1. How the differential check works

The probe measures every block-level element twice on the same live page: as is, and after flipping each `dir="rtl"` to `ltr` and forcing `direction: ltr` on boxes that are RTL through CSS. An offset measured from the start edge should be the same in both passes. When it is not, the position was written with a physical side.

- Each offset is measured by the direction of the box the element sits in, so an LTR area inside a Hebrew page gives the same number twice and stays quiet.
- A child that moved only because its parent has a physical border or padding is counted in `explained_by_parent` and not repeated, because the parent is already listed in `decorations_not_mirrored`.
- The probe turns animations off while measuring and restores everything afterwards, including the scroll position.

## 2. Thresholds and where they come from

| Setting | Value | Source |
|---|---|---|
| Offset tolerance | 2px | arXiv 2610.32934 |
| Smallest box measured | 4x4px | arXiv 2610.32934 |
| Width change treated as reflow and skipped | more than 4px | arXiv 2610.32934 |
| `display: inline` skipped in the differential | yes | arXiv 2610.32934 |
| Elements measured | 4000 | Chosen for speed. `window.__RTL_PROBE_OPTS = {maxElements: N}` |
| Items returned per list | 200 | Chosen for output size. `window.__RTL_PROBE_OPTS = {maxPerCheck: N}` |

The checks for decorations, digit order, punctuation, icons, overlays and separate RTL stylesheets are additions of this skill and do not come from the paper.

## 3. Known limits

- Tested in Chromium only (version 158, December 2026): on the bundled fixtures, on Bootstrap 5.3.9, on an admin panel with 14 planted bugs, and on a few live sites. A clean result says nothing about Safari or Firefox.
- A separate RTL stylesheet breaks the differential check, because flipping `dir` cannot swap the file. On Bootstrap 5.3.9, the correct page (RTL sheet) and the broken page (LTR sheet) both returned 8 mismatches. Files with "rtl" in their name are detected and `separate_rtl_stylesheet` is set. Files with other names are not.
- Computed style hides intent: `border-inline-end` in RTL computes to `border-left`. This is why decorations are judged by what happens in the flip, never from one rendering.
- Icons are found by name, class or label. An icon with no hint of direction is not listed.

## 4. Running the tests after a change

`tests/fixture.html` holds known bugs next to look-alikes that must stay unreported. `tests/fixture-ltr.html` is a page whose base direction is LTR. `tests/selftest.py` checks both: every bug is found, and no healthy element is flagged.

```bash
python3 tests/selftest.py
RTL_PROBE_BROWSER=/usr/bin/google-chrome python3 tests/selftest.py
```

Use the second form when Playwright has no browser of its own. A passing test proves little until it can fail, so after a meaningful change break the new check on purpose and confirm that the test catches it.
