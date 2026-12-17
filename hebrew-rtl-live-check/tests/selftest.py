#!/usr/bin/env python3
"""Self-test for rtl_probe.js: run it on fixture.html and check the facts.

Run after any change to the probe:
    python tests/selftest.py
Set RTL_PROBE_BROWSER to a Chrome/Chromium path if Playwright has no browser of its own.

fixture.html holds known RTL bugs next to look-alikes that are NOT bugs.
The test checks both directions: every planted bug shows up in the facts,
and none of the look-alikes does. Exit code 1 on any failure.
"""
import asyncio
import os
import pathlib
import sys
import tempfile

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "scripts"))
from run_probe import run  # noqa: E402

failures = []


def check(name, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + name + (f"  ({detail})" if detail and not ok else ""))
    if not ok:
        failures.append(name)


def paths(items):
    return " | ".join(i["path"] for i in items)


def main():
    out = tempfile.mkdtemp(prefix="rtl-probe-selftest-")
    r = asyncio.run(run(str(HERE / "fixture.html"), 1280, 900, out, 200, True, None, os.environ.get("RTL_PROBE_BROWSER")))

    d = r["differential"]
    mism = paths(d["mismatches"]["items"])
    for bug in ["#side-bad", "#toast-bad", "#card-child-bad"]:
        check(f"layout bug found: {bug}", bug in mism, mism)
    for ok in ["#side-good", "#toast-good", "#card-good", "#code-island", "#ltr-island", "#card-child-title"]:
        check(f"no layout false alarm: {ok}", ok not in mism, mism)

    deco = paths(d["decorations_not_mirrored"]["items"])
    for bug in ["#card-bad", "#pad-bad", "#radius-bad", "#card-children"]:
        check(f"decoration bug found: {bug}", bug in deco, deco)
    for ok in ["#card-good", "#code-island", "#side-good", "#radius-good", "#radius-even", "#ltr-island"]:
        check(f"no decoration false alarm: {ok}", ok not in deco, deco)

    seq = {s["path"].split("#")[-1]: s for s in r["digit_sequences"]["items"]}
    expected = {
        "seq-range-space": False, "seq-range-endash": False, "seq-range-hyphen": True,
        "seq-phone-space": False, "seq-phone-hyphen": True, "seq-phone-intl": False,
        "seq-date": True,
        # cells with digits only: the box is RTL, so they are reordered like in a sentence
        "cell-phone-space": False, "cell-phone-hyphen": True, "cell-date-range": False,
        # date + time are two values: their order on screen is the RTL reading order
        "cell-datetime": True,
        # wrapped over two lines: each line is compared on its own
        "wrap-phone": False, "wrap-phone-ok": None,
    }
    for key, want in expected.items():
        got = seq.get(key, {}).get("visual_matches_logical")
        check(f"digit order {key}: matches_logical={want}", got is want, f"got {got}")
    check("isolated LTR phone not reported", "seq-phone-isolated" not in seq and not any("span" in s["path"] and "4450" in s["text"] for s in r["digit_sequences"]["items"]))

    check("date + time marked as two values", seq.get("cell-datetime", {}).get("date_and_time") is True, str(seq.get("cell-datetime")))
    check("a date range is not marked as date + time", seq.get("cell-date-range", {}).get("date_and_time") is False, str(seq.get("cell-date-range")))

    check("wrapped phones marked as wrapped", all(seq.get(k, {}).get("wrapped") is True for k in ("wrap-phone", "wrap-phone-ok")), str([seq.get("wrap-phone"), seq.get("wrap-phone-ok")]))
    ds = r["digit_sequences"]
    check("out-of-order count matches the list", ds["out_of_order_total"] == sum(1 for s in ds["items"] if s["visual_matches_logical"] is False), str(ds["out_of_order_total"]))
    order = [s["visual_matches_logical"] is False for s in ds["items"]]
    check("out-of-order sequences come first", order == sorted(order, reverse=True), str(order))

    punct = {p["path"].split("#")[-1]: p for p in r["edge_punctuation"]["items"]}
    want_punct = {"punct-ltd": ("end", "."), "punct-excl": ("end", "!"), "punct-plus": ("end", "+"), "punct-at": ("start", "@"), "punct-env": ("start", "."), "punct-in-hebrew-name": ("end", ".")}
    for key, want in want_punct.items():
        got = punct.get(key)
        check(f"jumped punctuation found: {key}", bool(got) and (got["edge"], got["mark"]) == want, str(got))
    check("no other punctuation reported", set(punct) == set(want_punct), str(sorted(set(punct) - set(want_punct))))
    check("box_first_strong tells a Hebrew line from an English value", punct.get("punct-ltd", {}).get("box_first_strong") == "L" and punct.get("punct-in-hebrew-name", {}).get("box_first_strong") == "R", str(punct))

    tag = [m for m in d["mismatches"]["items"] if "#tag-second" in m["path"]]
    check("element that only changed line is flagged as such", len(tag) == 1 and tag[0]["changed_line"] is True, str(tag))
    check("real layout bugs are not flagged as changed line", all(m["changed_line"] is False for m in d["mismatches"]["items"] if "#side-bad" in m["path"] or "#toast-bad" in m["path"]), mism)

    in_ltr = r["rtl_text_in_ltr"]["items"] if "rtl_text_in_ltr" in r else []
    check("Hebrew in an LTR box found once, with both texts", [i["rtl_texts"] for i in in_ltr if "#ltr-hebrew" in i["path"]] == [2], str(in_ltr))
    check("the period of a Hebrew sentence in an LTR box is on the right", [i["end_punctuation_on_screen"] for i in in_ltr] == ["right-of-text"], str(in_ltr))
    check("no other Hebrew-in-LTR report", len(in_ltr) == 1, str(in_ltr))

    sides = {s["text"]: s["symbol_on_screen"] for s in r["symbol_sides"]["items"]}
    check("50% -> % right of number", sides.get("50%") == "right-of-number", str(sides))
    check("50 % -> % left of number", sides.get("50 %") == "left-of-number", str(sides))

    check("% measured in a cell without Hebrew", sides.get("30 %") == "left-of-number", str(sides))

    ctl = r["controls"]["items"]
    check("RLM in text found", any("p#ctl-text" in c["path"] and "RLM" in c["controls"] for c in ctl), str(ctl))
    check("RLO in title attribute found", any("#ctl-attr" in c["path"] and "RLO" in c["controls"] for c in ctl), str(ctl))

    check("truncated text found", "#trunc" in paths(r["truncation"]["items"]), paths(r["truncation"]["items"]))
    check("text-align:left on Hebrew found", "#align-left" in paths(r["text_align_left"]["items"]), paths(r["text_align_left"]["items"]))
    check("text-align:left found when the text is in a span", "#align-left-span" in paths(r["text_align_left"]["items"]), paths(r["text_align_left"]["items"]))
    check("text-align:left not reported on others", len(r["text_align_left"]["items"]) == 2, paths(r["text_align_left"]["items"]))

    icons = {i["path"].split("#")[-1]: i["flipped_horizontally"] for i in r["icons"]["items"]}
    check("icon next: not flipped", icons.get("icon-next") is False, str(icons))
    check("icon prev: flipped", icons.get("icon-prev") is True, str(icons))
    check("icon play: reported, not flipped", icons.get("icon-play") is False, str(icons))

    more = [i for i in r["icons"]["items"] if "#icon-more" in i["path"]]
    check("icon side and full name reported", len(more) == 1 and more[0]["side_of_text"] == "left-of-text" and "icon-arrow-left" in more[0]["name"], str(more))

    ov = r["overrides"]["items"]
    check("bidi-override with mixed scripts found", any("#override" in o["path"] and o["mixed_scripts"] for o in ov), str(ov))

    check("four fields reported", r["fields"]["total"] == 4, str(r["fields"]))
    todo = {f["path"].split("#")[-1]: f["value_sequences_to_check"] for f in r["fields"]["items"]}
    check("only the spaced range inside a field is pointed out", todo.get("field-seq") == ["10:00 - 12:00"] and not todo.get("field-auto"), str(todo))
    over = r["overlays"]["items"]
    check("window without a role found", [(o["path"], o["found_by"], o["direction"]) for o in over] == [("div#plain-window", "covers-viewport", "rtl")], str(over))
    check("nothing cut from any list", all(r[k]["not_returned"] == 0 for k in ("controls", "digit_sequences", "icons", "fields", "edge_punctuation")))
    check("no separate RTL stylesheet on fixture", r["differential"]["separate_rtl_stylesheet"] is False, str(r["page"]["rtl_stylesheets"]))

    # A page whose base is LTR: nothing to flip, so no layout reports at all.
    r2 = asyncio.run(run(str(HERE / "fixture-ltr.html"), 1280, 900, out + "/ltr", 200, True, None, os.environ.get("RTL_PROBE_BROWSER")))
    check("LTR page: differential not run, with a reason", r2["differential"]["ran"] is False and "nothing" in r2["differential"].get("reason", ""), str(r2["differential"])[:200])
    check("LTR page: Hebrew text reported under html", [i["path"] for i in r2["rtl_text_in_ltr"]["items"]] == ["html"], str(r2["rtl_text_in_ltr"]))
    check("content that appears only on scroll was drawn", [i["rtl_texts"] for i in r2["rtl_text_in_ltr"]["items"]] == [2], str(r2["rtl_text_in_ltr"]))

    print(f"\n{len(failures)} failure(s). Facts saved in {out}/probe.json")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
