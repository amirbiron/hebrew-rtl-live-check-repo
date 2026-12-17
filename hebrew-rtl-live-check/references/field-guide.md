# Field Guide: How to Judge Each Field in probe.json

The probe reports facts, not verdicts. Read the sections for the fields that came back non-empty.

## Contents

1. Page declarations: `page`
2. Layout fields: `differential`, `text_align_left`, `overlays`, `icons`
3. Text fields: `rtl_text_in_ltr`, `edge_punctuation`, `digit_sequences`, `symbol_sides`, `controls`, `overrides`, `truncation`
4. Form fields: `fields`
5. What only the screenshot shows
6. What not to check

## 1. Page declarations

**`page`**
- Bug: `html_dir` is missing or `ltr` on a Hebrew page. `html_lang` is missing, so screen readers do not know the page is Hebrew.
- Minor: `title_first_strong: L` on a Hebrew title. An RLM at the start of `<title>` is the workaround W3C documents, not a bug.

## 2. Layout fields

**`differential.mismatches`**: an element whose distance from the start edge of its parent differs between the RTL and the LTR rendering, so its position was written with a physical side.
- Bug: in the screenshot it sits on the opposite side from similar elements or from the reading direction, for example a toast (hodaa koptzet) stuck to the left while everything else opens from the right. If the similar element is closed right now, open it and compare.
- LTR-only debt: it looks right in Hebrew.
- Cannot decide: `separate_rtl_stylesheet` is true, or the component comes from a library that sets direction in JavaScript (an MUI theme, Radix DirectionProvider) and does not re-render when `dir` flips.
- `changed_line: true`: the element only moved to another line because a neighbor changed by a fraction of a pixel. Usually not a bug.
- `own_direction: ltr`: an intentional LTR island such as a code block.

**`differential.decorations_not_mirrored`**: a border, padding or rounded corner (`kind`) that stayed on the same physical side.
- Bug: in the screenshot the accent stripe, gap or rounding is on the wrong side of the Hebrew text.
- LTR-only debt: it looks right in Hebrew.
- Elements without Hebrew text are not checked, for example a currency box attached to an input. Look at those in the screenshot.

**`text_align_left`**: a block with Hebrew text whose computed `text-align` is `left`. Computed style keeps `start` and `end` as written, so `left` means someone wrote `left`.
- Bug: almost always. The text sticks to the left with a ragged right edge.
- Cannot decide: a table column that may have been left-aligned on purpose. Ask.

**`overlays`**: windows, menus and tooltips that are open now.
- Bug: `direction: ltr` in a window on a Hebrew page, or a window that opened on the wrong side of its button.
- `found_by: covers-viewport` is a window built from plain divs, found because it covers the screen. It can also be the application shell.
- A small menu built from divs without a `role` is not found, so an empty list does not prove that nothing is open.

**`icons`**: small icons whose name, class or label hints at a direction.
- Bug: an arrow for next, send or back that points against the reading direction. In Hebrew, "next" (haba) points left.
- `name` says which icon it is and `side_of_text` on which side of the label it sits. Where it points is visible only in the screenshot. Do not judge by `flipped_horizontally` alone: some icon sets ship an RTL version.
- If "next" and "previous" use exactly the same icon, at least one of them is wrong.
- Not a bug: play, clock, checkmark, X, logos and external-link icons are not mirrored.

## 3. Text fields

**`rtl_text_in_ltr`**: Hebrew text inside a box whose direction is LTR. `path` is the outermost element of the LTR area and `rtl_texts` counts the Hebrew texts in it, so one wrong declaration is one item.
- Bug: almost always. The text sticks to the left and the closing period or question mark jumps to the right end.
- `end_punctuation_on_screen`: `right-of-text` means it jumped, `left-of-text` is correct.
- `path` is `html`: the whole page is declared LTR. A bug only if the site is meant to be Hebrew.
- Not a bug: a Hebrew comment in a code block. A one or two word label without punctuation looks the same in both directions.
- `unicode_bidi: plaintext` sets direction per paragraph, so check the screenshot.

**`edge_punctuation`**: an English text with no Hebrew of its own, in an RTL box, whose punctuation was measured on the wrong side. "Acme Ltd." is drawn as ".Acme Ltd", and "@dana" as "dana@".
- Bug: `box_first_strong: L`. The whole value is English and the mark belongs to it (a name, a tag, a username).
- Depends: `box_first_strong: R`, an English name inside a Hebrew line. If the mark ends the Hebrew sentence, its place is on the left and it is correct. If it is part of the name (Ltd., C++), it is a bug.
- Expected behavior in a raw code or Markdown editor.
- A text node that mixes Hebrew and English is not checked here, only in the screenshot.

**`digit_sequences`**: digits joined by spaces or separators (ranges, phones, dates, times). `visual_matches_logical` says whether the order on screen, left to right, is the order in the text.
- Bug: `false`, also when the cell holds only digits. A Hebrew reader reads a number or a range left to right as one unit, so "10 - 20" drawn with 20 on the left reads as "from 20 to 10", and the phone 050 321 4450 is read with its groups reversed.
- An en dash (U+2013) splits a range exactly like a spaced hyphen. Only a plain hyphen without spaces keeps it in one piece.
- `wrapped: true`: the sequence broke over two lines and each line was compared on its own. `null` means no line holds two reversed groups.
- `date_and_time: true`: a date and a time are two values. The date on the right of the time is the correct Hebrew reading order.
- Not a range: two separate values with a space between them, such as a section number followed by a quantity.
- A site that shows every range this way is one finding, not dozens.

**`symbol_sides`**: the side of the number on which % and the shekel sign land.
- Bug: only inconsistency. The same kind of value appears on one page with the sign on both sides.
- Never rule on the "correct" side of the percent sign. It is a convention, and ruling on it raises a false alarm on every healthy Hebrew site.

**`controls`**: invisible control characters in text or attributes.
- Bug: RLO, LRO, RLE, LRE or PDF in text the user sees. They reverse or leak direction: RLO before "Facebook" shows "koobecaF". Also a control character at the start of a field value, because it decides `dir="auto"`.
- Information only: a single RLM in pasted Hebrew text. It does no visual harm but breaks string comparison.

**`overrides`**: `unicode-bidi: bidi-override` or `<bdo>`.
- Bug: `mixed_scripts: true`. English words are drawn with reversed letters. Confirm in the screenshot.
- Not a bug: an override that deliberately forces the order of a single-script text.

**`truncation`**: text cut by overflow or an ellipsis.
- Bug: an English value (name, URL, path, email) inside an RTL block that lost its meaningful part. An English name cut in an RTL cell loses its beginning, not its end.
- The ellipsis does not exist in the DOM. Only the screenshot shows what survived.

## 4. Form fields

**`fields`**
- Bug: a free-text field without `dir="auto"` whose value starts in English (`value_first_strong: L`) and is drawn on the wrong side or with jumping punctuation.
- Bug: a Hebrew search or free-text field with `direction: ltr` (`placeholder_first_strong: R`). Type a Hebrew sentence to see it.
- Not a bug: `type=tel`, which is LTR by default, and email or URL fields with a deliberate `dir="ltr"`. A placeholder does not trigger `dir="auto"`.
- `value_sequences_to_check`: ranges and phones inside the field that are probably drawn reversed. Characters inside a field cannot be measured, so look at the screenshot. Part of the text in an editable field cannot be isolated, so report this as "cannot decide".

## 5. What only the screenshot shows

- Brackets and quotation marks that look reversed or unpaired inside mixed text.
- The order of Hebrew and English runs in one sentence.
- Chart axes, SVG drawings, the direction a progress bar fills, icons drawn as CSS backgrounds.
- On mobile, tables that turn into cards: content pushed entirely to the left looks like an RTL bug, but the cause is usually different (an empty label holding the right side). Report it separately from the RTL findings.

## 6. What not to check

Browsers disagree here, so one engine proves nothing about another: alignment of a line with no strong character (only 123-456), the side of the scrollbar, and the ellipsis position while scrolling or inside an editable field.
