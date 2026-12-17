/*
 * rtl_probe.js - collects RTL / bidi FACTS from a live page.
 *
 * It never decides what is a bug. It returns measurements and the agent judges
 * them with the rules in SKILL.md and a screenshot.
 *
 * The whole file is ONE expression. Evaluate it as-is inside the page:
 *   Playwright:        result = page.evaluate(source)
 *   Claude in Chrome:  pass the file content to javascript_tool
 * It returns a JSON-serialisable object (wrap in JSON.stringify if a tool
 * only shows strings).
 *
 * Options: set window.__RTL_PROBE_OPTS = {...} before evaluating (see OPTS).
 *
 * Side effects, all undone before returning: for the differential check it
 * disables transitions/animations, flips every dir="rtl" to "ltr", forces
 * direction:ltr on elements that are still RTL through CSS, measures, then
 * restores attributes, inline styles and scroll position. Do not take a
 * screenshot while it runs.
 */
(() => {
  const OPTS = Object.assign({
    differential: true,   // render-flip comparison (the main layout check)
    maxElements: 4000,    // cap on elements measured
    maxPerCheck: 200,     // cap on items returned per list (`total` and `not_returned` say what was cut)
    tolerancePx: 2,       // differential mismatch threshold
    minBoxPx: 4,          // ignore boxes smaller than this in both axes
    reflowPx: 4,          // ignore elements whose width changes more than this
  }, window.__RTL_PROBE_OPTS || {});

  const RTL_RE = /[֐-׿؀-ۿݐ-ݿיִ-﷿ﹰ-﻿]/;
  const LTR_RE = /[A-Za-zÀ-ɏͰ-ϿЀ-ӿ]/;
  const CONTROLS = {
    '‎': 'LRM', '‏': 'RLM', '؜': 'ALM',
    '‪': 'LRE', '‫': 'RLE', '‬': 'PDF', '‭': 'LRO', '‮': 'RLO',
    '⁦': 'LRI', '⁧': 'RLI', '⁨': 'FSI', '⁩': 'PDI',
  };
  const CONTROL_RE = /[‎‏؜‪-‮⁦-⁩]/g;
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'BR', 'WBR']);

  const cs = (el) => getComputedStyle(el);
  const round = (n) => Math.round(n * 10) / 10;

  function capped(list) {
    return { total: list.length, not_returned: Math.max(0, list.length - OPTS.maxPerCheck), items: list.slice(0, OPTS.maxPerCheck) };
  }

  function path(el) {
    if (!el || el.nodeType !== 1) return null;
    const parts = [];
    let node = el;
    for (let depth = 0; node && node.nodeType === 1 && depth < 5; depth++) {
      let part = node.tagName.toLowerCase();
      if (node.id) { parts.unshift(part + '#' + node.id); break; }
      const cls = (typeof node.className === 'string' ? node.className : '')
        .trim().split(/\s+/).filter(Boolean).slice(0, 2);
      if (cls.length) part += '.' + cls.join('.');
      const parent = node.parentElement;
      if (parent) {
        const same = [...parent.children].filter((c) => c.tagName === node.tagName);
        if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(node) + 1) + ')';
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(' > ');
  }

  function snippet(text, max = 80) {
    const t = (text || '').replace(/\s+/g, ' ').trim();
    return t.length > max ? t.slice(0, max) + '…' : t;
  }

  function showControls(text) {
    return text.replace(CONTROL_RE, (c) => '[' + CONTROLS[c] + ']');
  }

  // First strong direction of a string, the way dir="auto" resolves it
  // (bidi control marks count as strong characters).
  function firstStrong(text) {
    for (const ch of text || '') {
      if (ch === '‎' || ch === '‪' || ch === '‭' || ch === '⁦') return 'L';
      if (ch === '‏' || ch === '؜' || ch === '‫' || ch === '‮' || ch === '⁧') return 'R';
      if (RTL_RE.test(ch)) return 'R';
      if (LTR_RE.test(ch)) return 'L';
    }
    return null;
  }

  function visible(el) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    const s = cs(el);
    return s.display !== 'none' && s.visibility !== 'hidden';
  }

  function blockAncestor(node) {
    let el = node.nodeType === 1 ? node : node.parentElement;
    while (el && el !== document.body) {
      const d = cs(el).display;
      if (d !== 'inline' && d !== 'contents') return el;
      el = el.parentElement;
    }
    return document.body;
  }

  function textNodes() {
    const out = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement && !SKIP_TAGS.has(n.parentElement.tagName) && n.data.trim()
        ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
    });
    while (walker.nextNode()) out.push(walker.currentNode);
    return out;
  }

  function rangeRect(node, start, end) {
    const r = document.createRange();
    r.setStart(node, start);
    r.setEnd(node, end);
    const rects = [...r.getClientRects()].filter((x) => x.width > 0);
    if (!rects.length) return null;
    return rects[0];
  }

  // Which side of the neighbouring letter a punctuation mark really landed on.
  // null when it cannot be compared (not drawn, or on another line).
  function sideOf(node, punctIndex, letterIndex) {
    const p = rangeRect(node, punctIndex, punctIndex + 1);
    const l = rangeRect(node, letterIndex, letterIndex + 1);
    if (!p || !l || Math.abs(p.top - l.top) > l.height / 2) return null;
    return p.left + p.width / 2 < l.left + l.width / 2 ? 'left-of-text' : 'right-of-text';
  }

  const html = document.documentElement;
  const elements = [...document.body.querySelectorAll('*')]
    .filter((el) => !SKIP_TAGS.has(el.tagName) && !(el instanceof SVGElement && el.tagName.toLowerCase() !== 'svg'));
  const measured = elements.slice(0, OPTS.maxElements);
  const texts = textNodes();

  // ---------- page declarations ----------
  const page = {
    url: location.href,
    html_dir: html.getAttribute('dir'),
    html_lang: html.getAttribute('lang'),
    html_direction: cs(html).direction,
    body_direction: cs(document.body).direction,
    title: showControls(document.title),
    title_first_strong: firstStrong(document.title),
    viewport: [innerWidth, innerHeight],
    user_agent: navigator.userAgent,
    elements_total: elements.length,
    elements_measured: measured.length,
    // A separate RTL stylesheet (rtlcss output, bootstrap.rtl.css, style-rtl.css)
    // writes mirrored PHYSICAL properties. Flipping dir in the page cannot swap
    // the stylesheet, so the differential check is not valid on such pages.
    rtl_stylesheets: [...new Set([...document.querySelectorAll('link[rel~="stylesheet"][href]')].map((l) => l.href)
      .concat([...document.styleSheets].map((s) => s.href).filter(Boolean)))]
      .filter((h) => /(^|[^a-z])rtl([^a-z]|$)/i.test(h)),
  };

  // ---------- 1. bidi control characters (text + attributes) ----------
  const controls = [];
  for (const n of texts) {
    const found = n.data.match(CONTROL_RE);
    if (found) {
      controls.push({ where: 'text', path: path(n.parentElement), controls: [...new Set(found.map((c) => CONTROLS[c]))], text: snippet(showControls(n.data), 100) });
    }
  }
  for (const el of elements) {
    for (const attr of ['title', 'alt', 'placeholder', 'aria-label', 'value']) {
      const v = el.getAttribute && el.getAttribute(attr);
      const found = v && v.match(CONTROL_RE);
      if (found) controls.push({ where: 'attr:' + attr, path: path(el), controls: [...new Set(found.map((c) => CONTROLS[c]))], text: snippet(showControls(v), 100) });
    }
    if ((el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && el.value) {
      const found = el.value.match(CONTROL_RE);
      if (found) controls.push({ where: 'value', path: path(el), controls: [...new Set(found.map((c) => CONTROLS[c]))], text: snippet(showControls(el.value), 100) });
    }
  }
  const titleControls = document.title.match(CONTROL_RE);
  if (titleControls) controls.push({ where: 'document.title', path: 'title', controls: [...new Set(titleControls.map((c) => CONTROLS[c]))], text: showControls(document.title) });

  // ---------- 2. text-align:left on RTL running text ----------
  // Computed text-align keeps start/end as written, so a computed "left" means
  // left was written (or inherited from a rule that wrote it).
  // Alignment belongs to the block that holds the line, so an inline span inside
  // an LTR code block is not reported, and a paragraph is found also when its
  // text sits in a span.
  const textAlignLeft = [];
  const alignedBlocks = new Set();
  for (const n of texts) {
    if (!RTL_RE.test(n.data)) continue;
    const block = blockAncestor(n);
    if (alignedBlocks.has(block)) continue;
    const s = cs(block);
    if (s.direction !== 'rtl' || (s.textAlign !== 'left' && s.textAlign !== '-webkit-left') || !visible(block)) continue;
    alignedBlocks.add(block);
    textAlignLeft.push({ path: path(block), text_align: s.textAlign, text: snippet(block.textContent) });
  }

  // ---------- 2b. Hebrew/Arabic text laid out in an LTR box ----------
  // Punctuation jumps to the wrong end and the text sticks to the left. Grouped
  // by the outermost element of the LTR area, so one wrong declaration gives one
  // item and not one per paragraph.
  const ltrRoots = new Map();
  for (const n of texts) {
    if (!RTL_RE.test(n.data)) continue;
    const parent = n.parentElement;
    if (cs(parent).direction !== 'ltr' || !visible(parent)) continue;
    let root = parent;
    while (root.parentElement && cs(root.parentElement).direction === 'ltr') root = root.parentElement;
    if (!ltrRoots.has(root)) {
      ltrRoots.set(root, { path: path(root), dir_attr: root.getAttribute('dir'), rtl_texts: 0, first_text_path: path(parent), text_align: cs(parent).textAlign, unicode_bidi: cs(parent).unicodeBidi, text: snippet(n.data), end_punctuation_on_screen: null });
    }
    const item = ltrRoots.get(root);
    item.rtl_texts++;
    // Sentence-ending mark: left-of-text is right for Hebrew, right-of-text means it jumped.
    const ending = n.data.match(/[\u05D0-\u05EA\u0621-\u064A]([.!?…]+)\s*$/);
    if (ending && item.end_punctuation_on_screen === null) item.end_punctuation_on_screen = sideOf(n, ending.index + 1, ending.index);
  }
  const rtlTextInLtr = [...ltrRoots.values()];

  // ---------- 2c. punctuation that jumped to the wrong end of an English text ----------
  // "Acme Ltd." alone in an RTL box is drawn as ".Acme Ltd". Reported only when the
  // measured position is wrong, and only for texts with no Hebrew of their own.
  // Marks that lead on to the next item (: , ; -) are left out: in an RTL line
  // their place on the left is the correct one.
  const END_MARKS = /[.!?…)\]}"'+#]/;
  const START_MARKS = /[.@#$/([{"'+~]/;
  const ALNUM = /[\p{L}\p{N}]/u;
  const edgePunctuation = [];
  for (const n of texts) {
    const parent = n.parentElement;
    const t = n.data;
    if (parent.tagName === 'TEXTAREA' || cs(parent).direction !== 'rtl') continue;
    if (RTL_RE.test(t) || !LTR_RE.test(t) || !visible(parent)) continue;
    let first = 0;
    while (first < t.length && !ALNUM.test(t[first])) first++;
    let last = t.length - 1;
    while (last >= 0 && !ALNUM.test(t[last])) last--;
    if (first > last) continue;
    // "(Acme)" or a quoted "Acme": the two marks swap sides and the brackets are
    // mirrored, so it looks right. Only a mark without its partner is a jump.
    const PAIRS = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'" };
    if (first > 0 && t[last + 1] && PAIRS[t[first - 1]] === t[last + 1]) continue;
    const common = { path: path(parent), text: snippet(showControls(t)), box_first_strong: firstStrong(blockAncestor(n).textContent) };
    if (t[last + 1] && END_MARKS.test(t[last + 1]) && sideOf(n, last + 1, last) === 'left-of-text') {
      edgePunctuation.push({ ...common, edge: 'end', mark: t[last + 1], on_screen: 'left-of-text' });
    }
    if (first > 0 && START_MARKS.test(t[first - 1]) && sideOf(n, first - 1, first) === 'right-of-text') {
      edgePunctuation.push({ ...common, edge: 'start', mark: t[first - 1], on_screen: 'right-of-text' });
    }
  }

  // ---------- 3. digit sequences: does the visual order match the logical order? ----------
  // Ranges, phone numbers and dates: tokens of digits joined by spaces or separators.
  // What flips them is the direction of the box, not Hebrew next to them: a table
  // cell that holds only a phone number is reordered too.
  const SEQ_RE = /\+?\d+(?:[.,]\d+)*(?:(?:\s*[-\u2010\u2011\u2012\u2013\u2014\u2212/:]\s*|\s+)\d+(?:[.,]\d+)*)+/g;
  // A date next to a time is two values. In RTL the date sits on the right and the
  // time on its left, which is the reading order, so each value is checked alone.
  const DATE = '\\d{1,4}[./-]\\d{1,2}[./-]\\d{1,4}';
  const TIME = '\\d{1,2}:\\d{2}(?::\\d{2})?';
  const DATE_TIME_RE = new RegExp('^(?:(' + DATE + ')\\s+' + TIME + '|(' + TIME + ')\\s+' + DATE + ')$');
  const sequences = [];
  for (const n of texts) {
    const parent = n.parentElement;
    if (cs(parent).direction !== 'rtl') continue;
    const block = blockAncestor(n);
    SEQ_RE.lastIndex = 0;
    let m;
    while ((m = SEQ_RE.exec(n.data))) {
      const tokens = [];
      const tokRe = /\+?\d+(?:[.,]\d+)*/g;
      let t;
      while ((t = tokRe.exec(m[0]))) tokens.push({ text: t[0], start: m.index + t.index, end: m.index + t.index + t[0].length });
      const rects = tokens.map((tk) => rangeRect(n, tk.start, tk.end));
      if (rects.some((r) => !r)) continue;
      const dateTime = m[0].match(DATE_TIME_RE);
      const firstValueEnd = dateTime ? m.index + (dateTime[1] || dateTime[2]).length : 0;
      // A sequence that wraps is compared line by line: the order between lines says
      // nothing, but groups that share a line must still read left to right.
      const lines = [];
      tokens.forEach((tk, i) => {
        const r = rects[i];
        let line = lines.find((l) => Math.abs(l.top - r.top) < r.height / 2);
        if (!line) { line = { top: r.top, items: [] }; lines.push(line); }
        line.items.push({ text: tk.text, left: r.left, value: dateTime && tk.start >= firstValueEnd ? 2 : 1 });
      });
      const inOrder = (list) => list.every((x, i) => i === 0 || x.left > list[i - 1].left);
      const sameLine = lines.length === 1;
      const broken = lines.some((l) => [1, 2].some((v) => !inOrder(l.items.filter((x) => x.value === v))));
      const visualLeftToRight = lines.map((l) => [...l.items].sort((a, b) => a.left - b.left).map((x) => x.text).join(' '));
      const separators = m[0].replace(/\+?\d+(?:[.,]\d+)*/g, '|').split('|').filter((x) => x !== '');
      sequences.push({
        path: path(parent),
        text: m[0],
        separators: separators.map((s) => JSON.stringify(s)).join(' '),
        logical: tokens.map((tk) => tk.text).join(' '),
        visual_left_to_right: visualLeftToRight.join(' / '),
        visual_matches_logical: broken ? false : (sameLine ? true : null),
        date_and_time: !!dateTime,
        wrapped: !sameLine,
        sentence: snippet(block.textContent, 120),
      });
    }
  }

  // Out-of-order sequences go first, so a cap on the list can never hide one.
  sequences.sort((a, b) => (a.visual_matches_logical === false ? 0 : 1) - (b.visual_matches_logical === false ? 0 : 1));

  // ---------- 4. which side of the number % and ₪ land on ----------
  const SYM_RE = /(\d+(?:[.,]\d+)*)(\s*)([%₪])|([%₪])(\s*)(\d+(?:[.,]\d+)*)/g;
  const symbolSides = [];
  for (const n of texts) {
    if (cs(n.parentElement).direction !== 'rtl') continue;
    SYM_RE.lastIndex = 0;
    let m;
    while ((m = SYM_RE.exec(n.data))) {
      const numFirst = m[1] !== undefined;
      const num = numFirst ? m[1] : m[6];
      const sym = numFirst ? m[3] : m[4];
      const space = numFirst ? m[2] : m[5];
      const numStart = numFirst ? m.index : m.index + m[4].length + m[5].length;
      const symStart = numFirst ? m.index + m[1].length + m[2].length : m.index;
      const rn = rangeRect(n, numStart, numStart + num.length);
      const rs = rangeRect(n, symStart, symStart + 1);
      if (!rn || !rs) continue;
      symbolSides.push({ path: path(n.parentElement), text: m[0], symbol: sym, written: numFirst ? 'number-then-symbol' : 'symbol-then-number', space_between: space.length > 0, symbol_on_screen: rs.left < rn.left ? 'left-of-number' : 'right-of-number' });
    }
  }

  // ---------- 5. clipped / ellipsis text ----------
  const truncation = [];
  for (const el of measured) {
    const s = cs(el);
    const clipsX = ['hidden', 'clip', 'auto', 'scroll'].includes(s.overflowX) || s.textOverflow === 'ellipsis';
    if (!clipsX || !el.textContent.trim()) continue;
    if (el.scrollWidth <= el.clientWidth + 1 || !visible(el)) continue;
    const text = el.textContent.replace(/\s+/g, ' ').trim();
    truncation.push({
      path: path(el), direction: s.direction, text_overflow: s.textOverflow, overflow_x: s.overflowX, white_space: s.whiteSpace,
      editable: el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA',
      text_first_strong: firstStrong(text), text_start: text.slice(0, 40), text_end: text.slice(-40),
      scroll_width: el.scrollWidth, client_width: el.clientWidth,
    });
  }

  // ---------- 6. icons that may encode direction ----------
  const ICON_HINT = /arrow|chevron|caret|angle|next|prev|previous|back|forward|send|reply|undo|redo|left|right|play|הבא|הקודם|חזור|שלח/i;
  const iconCandidates = [...document.body.querySelectorAll('svg, img, i, [class*="icon"], [data-icon], [aria-hidden="true"]')];
  const icons = [];
  const seenIcons = new Set();
  // Which side of the control's own visible text the icon sits on.
  function sideOfText(icon, control) {
    if (!control) return null;
    const ir = icon.getBoundingClientRect();
    const walker = document.createTreeWalker(control, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const n = walker.currentNode;
      if (!n.data.trim() || icon.contains(n)) continue;
      const tr = rangeRect(n, n.data.search(/\S/), n.data.trimEnd().length);
      if (!tr || tr.width < 3) continue;
      if (ir.right <= tr.left + 2) return 'left-of-text';
      if (ir.left >= tr.right - 2) return 'right-of-text';
      return null;
    }
    return null;
  }
  for (const el of iconCandidates) {
    if (seenIcons.has(el) || !visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 64 || r.height > 64) continue; // icons are small
    const control = el.closest('button, a, [role="button"], [role="link"]');
    const useHref = el.querySelector && el.querySelector('use') ? (el.querySelector('use').getAttribute('href') || el.querySelector('use').getAttribute('xlink:href') || '') : '';
    const hintSource = [typeof el.className === 'string' ? el.className : (el.className && el.className.baseVal) || '', el.getAttribute('data-icon') || '', el.getAttribute('src') || '', useHref, el.getAttribute('aria-label') || '', control ? (control.getAttribute('aria-label') || control.textContent || '') : ''].join(' ');
    const hint = hintSource.match(ICON_HINT);
    if (!hint) continue;
    let flipped = false;
    for (let a = el; a && a !== document.body; a = a.parentElement) {
      const t = cs(a).transform;
      if (t && t.startsWith('matrix(')) {
        const v = t.slice(7, -1).split(',').map(Number);
        if (v[0] < 0) { flipped = !flipped; }
      }
      if (a === control) break;
    }
    seenIcons.add(el);
    const ownClass = typeof el.className === 'string' ? el.className : (el.className && el.className.baseVal) || '';
    icons.push({ path: path(el), name: snippet([ownClass, el.getAttribute('data-icon') || '', useHref].filter(Boolean).join(' '), 60), hint: hint[0], side_of_text: sideOfText(el, control), flipped_horizontally: flipped, control_text: control ? snippet(control.getAttribute('aria-label') || control.textContent, 40) : null, direction: cs(el).direction });
  }

  // ---------- 7. form fields ----------
  const fields = [];
  // The browser gives no character positions inside a field, so these cannot be
  // measured. They are only pointed out, to be checked in the screenshot.
  const reorders = (seq) => !DATE_TIME_RE.test(seq) && (/^\+/.test(seq) || /\d\s+\d|\s[-\u2010\u2011\u2012\u2013\u2014\u2212/:]|[-\u2010\u2011\u2012\u2013\u2014\u2212/:]\s|[\u2010\u2011\u2012\u2013\u2014\u2212]/.test(seq));
  for (const el of document.body.querySelectorAll('input, textarea, select, [contenteditable="true"], [contenteditable=""]')) {
    if (el.type === 'hidden' || !visible(el)) continue;
    fields.push({ path: path(el), type: el.type || el.tagName.toLowerCase(), dir_attr: el.getAttribute('dir'), direction: cs(el).direction, unicode_bidi: cs(el).unicodeBidi, value_first_strong: firstStrong(el.value || el.textContent || ''), placeholder_first_strong: firstStrong(el.getAttribute('placeholder') || ''), value: snippet(el.value || '', 40), value_sequences_to_check: cs(el).direction === 'rtl' ? ((el.value || '').match(SEQ_RE) || []).filter(reorders) : [] });
  }

  // ---------- 8. bidi overrides ----------
  const overrides = [];
  for (const el of measured) {
    const ub = cs(el).unicodeBidi;
    if (el.tagName !== 'BDO' && ub !== 'bidi-override' && ub !== 'isolate-override') continue;
    const t = el.textContent;
    overrides.push({ path: path(el), tag: el.tagName.toLowerCase(), unicode_bidi: ub, direction: cs(el).direction, mixed_scripts: RTL_RE.test(t) && LTR_RE.test(t), text: snippet(t, 60) });
  }

  // ---------- 9. overlays (portalled UI) currently in the DOM ----------
  const overlays = [];
  for (const el of document.body.querySelectorAll('[role="dialog"], [role="menu"], [role="listbox"], [role="tooltip"], [popover], dialog[open]')) {
    if (!visible(el)) continue;
    overlays.push({ path: path(el), found_by: 'role', role: el.getAttribute('role') || el.tagName.toLowerCase(), direction: cs(el).direction, dir_attr: el.getAttribute('dir'), parent_is_body: el.parentElement === document.body });
  }
  // Windows built from plain divs: a fixed layer that covers the viewport and has text in it.
  for (const el of measured) {
    const s = cs(el);
    if (s.position !== 'fixed' || !visible(el) || parseFloat(s.opacity) === 0 || s.pointerEvents === 'none' || !el.textContent.trim()) continue;
    const r = el.getBoundingClientRect();
    if (r.width < innerWidth * 0.8 || r.height < innerHeight * 0.8) continue;
    if (el.querySelector('[role="dialog"], dialog[open]') || el.closest('[role="dialog"], dialog[open]')) continue;
    const inner = el.firstElementChild;
    overlays.push({ path: path(el), found_by: 'covers-viewport', role: null, direction: cs(inner || el).direction, dir_attr: el.getAttribute('dir'), parent_is_body: el.parentElement === document.body });
  }

  // ---------- 10. differential: RTL render vs LTR render of the same DOM ----------
  const differential = { ran: false };
  if (OPTS.differential) {
    const noMotion = document.createElement('style');
    noMotion.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}';
    document.head.appendChild(noMotion);
    const scroll = [scrollX, scrollY];

    const candidates = measured.filter((el) => {
      const s = cs(el);
      if (s.display === 'inline' || s.display === 'contents' || !visible(el)) return false;
      // Deep inside an LTR area nothing flips; only the area itself is compared.
      return !(s.direction === 'ltr' && el.parentElement && cs(el.parentElement).direction === 'ltr');
    });

    // Offsets are measured from the start side of the box the element sits in, by
    // that box's OWN direction at this moment. An LTR area (or a whole LTR page)
    // is LTR in both passes, so it gives the same number twice and stays quiet.
    const reference = (el, s) => {
      if (s.position === 'fixed') return { box: { left: 0, right: innerWidth, top: 0 }, rtl: cs(el.parentElement).direction === 'rtl', ref: null, inset: 0 };
      const ref = s.position === 'absolute' ? (el.offsetParent || html) : el.parentElement;
      const rs = cs(ref);
      const rtl = rs.direction === 'rtl';
      const inset = parseFloat(rtl ? rs.borderRightWidth : rs.borderLeftWidth) + (s.position === 'absolute' ? 0 : parseFloat(rtl ? rs.paddingRight : rs.paddingLeft));
      return { box: ref.getBoundingClientRect(), rtl, ref, inset };
    };
    const snap = () => candidates.map((el) => {
      const s = cs(el);
      const r = el.getBoundingClientRect();
      const { box: ref, rtl: refRtl, ref: refEl, inset } = reference(el, s);
      const ownRtl = s.direction === 'rtl';
      return {
        start: refRtl ? ref.right - r.right : r.left - ref.left,
        refEl, inset, // border and padding of the reference box on its start side
        top: r.top - ref.top,
        width: r.width, height: r.height, position: s.position,
        // decoration sides as (start side, end side) of this pass
        border: ownRtl ? [parseFloat(s.borderRightWidth), parseFloat(s.borderLeftWidth)] : [parseFloat(s.borderLeftWidth), parseFloat(s.borderRightWidth)],
        padding: ownRtl ? [parseFloat(s.paddingRight), parseFloat(s.paddingLeft)] : [parseFloat(s.paddingLeft), parseFloat(s.paddingRight)],
        radius: ownRtl ? [parseFloat(s.borderTopRightRadius) + parseFloat(s.borderBottomRightRadius), parseFloat(s.borderTopLeftRadius) + parseFloat(s.borderBottomLeftRadius)]
          : [parseFloat(s.borderTopLeftRadius) + parseFloat(s.borderBottomLeftRadius), parseFloat(s.borderTopRightRadius) + parseFloat(s.borderBottomRightRadius)],
      };
    });

    const rtlSnap = snap();

    const undo = [];
    for (const el of [html, ...document.querySelectorAll('[dir]')]) {
      const v = (el.getAttribute('dir') || '').toLowerCase();
      if (v === 'rtl') { undo.push(() => el.setAttribute('dir', 'rtl')); el.setAttribute('dir', 'ltr'); }
    }
    for (const el of [html, document.body, ...measured]) {
      if (cs(el).direction === 'rtl') {
        const prevVal = el.style.getPropertyValue('direction');
        const prevPri = el.style.getPropertyPriority('direction');
        undo.push(() => { if (prevVal) el.style.setProperty('direction', prevVal, prevPri); else el.style.removeProperty('direction'); });
        el.style.setProperty('direction', 'ltr', 'important');
      }
    }

    const flippedBoxes = undo.length;
    const ltrSnap = snap();

    for (let i = undo.length - 1; i >= 0; i--) undo[i]();
    noMotion.remove();
    scrollTo(scroll[0], scroll[1]);

    const mismatches = [];
    const decorations = [];
    const decorated = new Set();
    let explainedByParent = 0;
    let compared = 0;
    let skippedSmall = 0;
    let skippedReflow = 0;
    candidates.forEach((el, i) => {
      const a = rtlSnap[i];
      const b = ltrSnap[i];
      // One-sided border or padding that stays on the same physical side in
      // both renders was written as a physical property. Only reported for
      // elements holding Hebrew/Arabic text, so LTR islands (code) stay quiet.
      if (RTL_RE.test(el.textContent)) {
        for (const kind of ['border', 'padding', 'radius']) {
          const [aStart, aEnd] = a[kind];
          const [bStart, bEnd] = b[kind];
          if (Math.abs(aStart - aEnd) > OPTS.tolerancePx && (Math.abs(aStart - bStart) > OPTS.tolerancePx || Math.abs(aEnd - bEnd) > OPTS.tolerancePx)) {
            decorated.add(el);
            decorations.push({ path: path(el), kind, start_end_rtl: [round(aStart), round(aEnd)], start_end_ltr: [round(bStart), round(bEnd)], own_direction: cs(el).direction, text: snippet(el.textContent, 50) });
          }
        }
      }
      if (a.width < OPTS.minBoxPx && a.height < OPTS.minBoxPx) { skippedSmall++; return; }
      if (Math.abs(a.width - b.width) > OPTS.reflowPx) { skippedReflow++; return; }
      compared++;
      const delta = Math.abs(a.start - b.start);
      // Moved only because the box around it has a physical border or padding. That
      // box is already in the decorations list, so its children are not repeated.
      if (delta > OPTS.tolerancePx && decorated.has(a.refEl) && Math.abs((a.start - a.inset) - (b.start - b.inset)) <= OPTS.tolerancePx) { explainedByParent++; return; }
      if (delta > OPTS.tolerancePx) {
        mismatches.push({
          path: path(el), delta_px: round(delta),
          start_offset_rtl: round(a.start), start_offset_ltr: round(b.start), width: round(a.width),
          position: a.position, changed_line: Math.abs(a.top - b.top) > OPTS.minBoxPx, own_direction: cs(el).direction,
          has_rtl_text: RTL_RE.test(el.textContent), text: snippet(el.textContent, 50),
        });
      }
    });
    mismatches.sort((x, y) => (x.changed_line - y.changed_line) || (y.delta_px - x.delta_px));
    // A child that moved because its parent moved is not reported twice:
    // offsets are measured from the parent, so only the element that broke shows up.
    Object.assign(differential, flippedBoxes === 0 ? { reason: 'nothing on this page is RTL, so there is nothing to flip' } : { ran: true, flipped_boxes: flippedBoxes, separate_rtl_stylesheet: page.rtl_stylesheets.length > 0, compared, skipped_small: skippedSmall, skipped_reflow: skippedReflow, explained_by_parent: explainedByParent, mismatches: capped(mismatches), decorations_not_mirrored: capped(decorations) });
  }

  return {
    probe: 'rtl_probe.js 1.2',
    page,
    controls: capped(controls),
    text_align_left: capped(textAlignLeft),
    rtl_text_in_ltr: capped(rtlTextInLtr),
    edge_punctuation: capped(edgePunctuation),
    digit_sequences: {
      ...capped(sequences),
      out_of_order_total: sequences.filter((s) => s.visual_matches_logical === false).length,
      wrapped_total: sequences.filter((s) => s.wrapped).length,
    },
    symbol_sides: capped(symbolSides),
    truncation: capped(truncation),
    icons: capped(icons),
    fields: capped(fields),
    overrides: capped(overrides),
    overlays: capped(overlays),
    differential,
  };
})()
