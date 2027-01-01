/*!
 * 조판이 (Jopan-i) v0.2.0 — content script + real-render Korean typesetting & a11y inspection engine.
 * Zero dependencies. Runs only inside the inspected tab; nothing is sent anywhere.
 *
 * Rules (7):
 *  1. word-break      — actual mid-word line breaks via Range per-char rects (+ break-all CSS)
 *  2. forced-br       — excessive / consecutive <br>
 *  3. orphan          — single-character / single-word last lines
 *  4. webfont         — document.fonts load failure, font-display FOIT, missing generic fallback
 *  5. mobile-390      — real 390px-wide render probe (same-origin iframe) overflow / clipping
 *  6. typography      — line length (28–40 chars), letter-spacing, min font size
 *  7. contrast        — KWCAG 2.2 4.5.3 contrast with accessible colour suggestion
 *
 * Colour math is ported from hangul-ui-lint (MIT, zciop).
 */
(() => {
  'use strict';
  if (window.__jopani) return;

  const VERSION = '0.2.0';

  const RULES = [
    { id: 'word-break', no: 1, label: '단어 중간 줄바꿈', hint: '한글이 음절 사이에서 끊긴 곳' },
    { id: 'forced-br', no: 2, label: '불필요한 <br>', hint: '<br>로 만든 강제 줄바꿈·빈 줄' },
    { id: 'orphan', no: 3, label: '외톨이 줄·어절', hint: '마지막 줄에 남은 한 글자·한 어절' },
    { id: 'webfont', no: 4, label: '웹폰트 로딩·폴백', hint: 'document.fonts 로딩 실패와 폴백' },
    { id: 'mobile-390', no: 5, label: '모바일 390px 넘침', hint: '390px 폭에서 넘치거나 잘린 요소' },
    { id: 'typography', no: 6, label: '줄 길이·자간·글자 크기', hint: '한 줄 글자 수, 자간, 최소 글자 크기' },
    { id: 'contrast', no: 7, label: 'KWCAG 명도 대비', hint: '텍스트 명도 대비와 수정 색 제안' },
  ];
  const RULE_IDS = RULES.map((r) => r.id);
  const WEIGHTS = { error: 8, warn: 3, info: 1 };
  const RULE_PENALTY_CAP = 25;

  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'OPTION', 'SELECT', 'TITLE', 'HEAD',
    'META', 'LINK', 'SVG', 'PATH', 'CIRCLE', 'RECT', 'LINE', 'POLYLINE', 'POLYGON', 'G',
    'DEFS', 'USE', 'SYMBOL', 'BR', 'HR', 'IMG', 'VIDEO', 'AUDIO', 'CANVAS', 'IFRAME',
    'OBJECT', 'EMBED', 'SOURCE', 'TRACK', 'MAP', 'AREA', 'WBR', 'PICTURE', 'FIGURE_', 'DATALIST',
  ]);
  const GENERIC_FAMILIES = new Set([
    'sans-serif', 'serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-sans-serif',
    'ui-serif', 'ui-monospace', 'ui-rounded', 'math', 'emoji', 'fangsong',
  ]);

  // ---------------------------------------------------------------- small utils
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const round2 = (n) => Math.round(n * 100) / 100;
  const isHangul = (ch) => ch >= '\uAC00' && ch <= '\uD7A3';
  const HANGUL_ALL = /[\uAC00-\uD7A3\u3131-\u318E]/;
  const countHangul = (s) => (String(s).match(/[\uAC00-\uD7A3]/g) || []).length;
  function clip(s, n) {
    const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    return t.length <= n ? t : t.slice(0, Math.max(0, n - 1)) + '…';
  }

  // ---------------------------------------------------------------- colour math (port of hangul-ui-lint/color.mjs, MIT)
  function parseCssColor(input) {
    if (input == null) return null;
    const s = String(input).trim().toLowerCase();
    if (!s) return null;
    if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    let m = /^rgba?\(([^)]+)\)$/.exec(s);
    if (m) {
      const parts = m[1].replace(/\//g, ' ').split(/[\s,]+/).filter(Boolean);
      if (parts.length < 3) return null;
      const ch = (t) => (t.endsWith('%') ? clamp((parseFloat(t) / 100) * 255, 0, 255) : clamp(parseFloat(t), 0, 255));
      const r = ch(parts[0]);
      const g = ch(parts[1]);
      const b = ch(parts[2]);
      if ([r, g, b].some(Number.isNaN)) return null;
      let a = 1;
      if (parts[3] !== undefined) {
        a = parts[3].endsWith('%') ? clamp(parseFloat(parts[3]) / 100, 0, 1) : clamp(parseFloat(parts[3]), 0, 1);
        if (Number.isNaN(a)) a = 1;
      }
      return { r, g, b, a };
    }
    m = /^#([0-9a-f]+)$/.exec(s);
    if (m) {
      const h = m[1];
      const hex2 = (x) => parseInt(x.length === 1 ? x + x : x, 16);
      if (h.length === 3 || h.length === 4) {
        return { r: hex2(h[0]), g: hex2(h[1]), b: hex2(h[2]), a: h.length === 4 ? hex2(h[3]) / 255 : 1 };
      }
      if (h.length === 6 || h.length === 8) {
        return { r: hex2(h.slice(0, 2)), g: hex2(h.slice(2, 4)), b: hex2(h.slice(4, 6)), a: h.length === 8 ? hex2(h.slice(6, 8)) / 255 : 1 };
      }
    }
    return null;
  }
  function hslToRgb(h, s, l) {
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const hp = (((h % 360) + 360) % 360) / 60;
    const x = c * (1 - Math.abs((hp % 2) - 1));
    let r1 = 0, g1 = 0, b1 = 0;
    if (hp >= 0 && hp < 1) { r1 = c; g1 = x; }
    else if (hp < 2) { r1 = x; g1 = c; }
    else if (hp < 3) { g1 = c; b1 = x; }
    else if (hp < 4) { g1 = x; b1 = c; }
    else if (hp < 5) { r1 = x; b1 = c; }
    else { r1 = c; b1 = x; }
    const m = l - c / 2;
    return { r: Math.round((r1 + m) * 255), g: Math.round((g1 + m) * 255), b: Math.round((b1 + m) * 255) };
  }
  function rgbToHsl({ r, g, b }) {
    const rn = r / 255, gn = g / 255, bn = b / 255;
    const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
    const l = (max + min) / 2;
    const d = max - min;
    let h = 0, s = 0;
    if (d !== 0) {
      s = d / (1 - Math.abs(2 * l - 1));
      if (max === rn) h = ((gn - bn) / d) % 6;
      else if (max === gn) h = (bn - rn) / d + 2;
      else h = (rn - gn) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return { h, s, l };
  }
  function relLum(c) {
    const lin = (v) => {
      const t = v / 255;
      return t <= 0.04045 ? t / 12.92 : Math.pow((t + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  }
  function composite(fg, bg) {
    const a = fg.a == null ? 1 : fg.a;
    const ba = bg.a == null ? 1 : bg.a;
    const outA = a + ba * (1 - a);
    if (outA === 0) return { r: 255, g: 255, b: 255, a: 1 };
    const blend = (f, b) => (f * a + b * ba * (1 - a)) / outA;
    return { r: blend(fg.r, bg.r), g: blend(fg.g, bg.g), b: blend(fg.b, bg.b), a: 1 };
  }
  function contrastRatio(c1, c2) {
    const l1 = relLum(c1), l2 = relLum(c2);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function toHex({ r, g, b }) {
    const h = (v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
    return ('#' + h(r) + h(g) + h(b)).toUpperCase();
  }
  function suggestAccessibleColor(fg, bg, threshold) {
    const bgL = relLum(bg);
    const blackRatio = (bgL + 0.05) / 0.05;
    const whiteRatio = 1.05 / (bgL + 0.05);
    const towardDark = blackRatio >= whiteRatio;
    const { h, s, l } = rgbToHsl(fg);
    if (contrastRatio(fg, bg) >= threshold) return { color: fg, hex: toHex(fg), ratio: contrastRatio(fg, bg) };
    const extreme = towardDark ? hslToRgb(h, s, 0) : hslToRgb(h, s, 1);
    if (contrastRatio(extreme, bg) < threshold) {
      const fb = towardDark ? { r: 0, g: 0, b: 0, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
      const ratio = contrastRatio(fb, bg);
      if (ratio >= threshold) return { color: fb, hex: toHex(fb), ratio };
      return null;
    }
    let lo = towardDark ? 0 : l;
    let hi = towardDark ? l : 1;
    let best = extreme;
    let bestRatio = contrastRatio(extreme, bg);
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      const c = hslToRgb(h, s, clamp(mid, 0, 1));
      const ratio = contrastRatio(c, bg);
      if (ratio >= threshold) {
        best = c;
        bestRatio = ratio;
        if (towardDark) lo = mid; else hi = mid;
      } else if (towardDark) hi = mid; else lo = mid;
    }
    return { color: best, hex: toHex(best), ratio: bestRatio };
  }

  // ---------------------------------------------------------------- DOM helpers
  const INLINE_DISPLAYS = /^(inline|contents|ruby|ruby-base|ruby-text)/;
  const BLOCK_CONTAINER_DISPLAYS = new Set([
    'block', 'flow-root', 'list-item', 'table-cell', 'table-caption', 'inline-block',
    'flex', 'inline-flex', 'grid', 'inline-grid',
  ]);
  const isBlockContainerDisplay = (d) => BLOCK_CONTAINER_DISPLAYS.has(d);
  const isInlineDisplay = (d) => INLINE_DISPLAYS.test(d || '');

  function shortSelector(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el === document.documentElement) return 'html';
    if (el === document.body) return 'body';
    let s = el.tagName.toLowerCase();
    if (el.id) return s + '#' + cssEsc(el.id);
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean) : [];
    if (cls.length) s += '.' + cls.slice(0, 2).map(cssEsc).join('.');
    return s;
  }
  function cssEsc(s) {
    if (typeof CSS !== 'undefined' && CSS.escape) return CSS.escape(s);
    return String(s).replace(/[^a-zA-Z0-9_-]/g, (c) => '\\' + c);
  }
  function selectorPath(el) {
    const parts = [];
    let node = el;
    let guard = 0;
    while (node && node.nodeType === 1 && guard++ < 6) {
      if (node === document.body) { parts.unshift('body'); break; }
      if (node === document.documentElement) { parts.unshift('html'); break; }
      let part = node.tagName.toLowerCase();
      if (node.id) { parts.unshift(part + '#' + cssEsc(node.id)); break; }
      const cls = typeof node.className === 'string' ? node.className.trim().split(/\s+/).filter(Boolean) : [];
      if (cls.length) part += '.' + cls.slice(0, 2).map(cssEsc).join('.');
      const parent = node.parentElement;
      if (parent) {
        const sibs = Array.from(parent.children).filter((c) => c.tagName === node.tagName);
        if (sibs.length > 1) part += ':nth-of-type(' + (sibs.indexOf(node) + 1) + ')';
      }
      parts.unshift(part);
      node = node.parentElement;
    }
    return parts.join(' > ');
  }
  function hasDirectText(el) {
    for (let n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3 && n.nodeValue && n.nodeValue.trim()) return true;
    }
    return false;
  }

  // Collect text nodes owned by `el`'s inline formatting context
  // (text + descendants of inline children, excluding nested block containers).
  function collectInlineTextNodes(el, styleOf) {
    const out = [];
    const walk = (node) => {
      for (let child = node.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === 3) {
          if (child.nodeValue && child.nodeValue.trim()) out.push(child);
        } else if (child.nodeType === 1) {
          if (SKIP_TAGS.has(child.tagName)) continue;
          const ccs = styleOf(child);
          if (ccs.display === 'none') continue;
          if (ccs.display === 'contents' || isInlineDisplay(ccs.display)) walk(child);
        }
      }
    };
    walk(el);
    return out;
  }

  // Measure characters → lines, mid-word breaks, line widths.
  function measureElement(textNodes, cs, budget) {
    const range = document.createRange();
    const chars = [];
    let used = 0;
    let truncated = false;
    for (const tn of textNodes) {
      const s = tn.nodeValue;
      for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (ch === '\n' || ch === '\r' || ch === '\t') continue;
        if (used >= budget) { truncated = true; break; }
        range.setStart(tn, i);
        range.setEnd(tn, i + 1);
        const r = range.getBoundingClientRect();
        chars.push({ ch, node: tn, i, top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width });
        used++;
      }
      if (truncated) break;
    }
    if (!chars.length) return null;
    const fs = parseFloat(cs.fontSize) || 16;
    const tol = Math.max(3, fs * 0.35);
    const lines = [];
    for (const c of chars) {
      const cur = lines[lines.length - 1];
      if (!cur || c.top > cur.refTop + tol) {
        lines.push({ refTop: c.top, chars: [c] });
      } else {
        cur.chars.push(c);
      }
    }
    for (const line of lines) {
      const raw = line.chars.map((c) => c.ch).join('');
      const text = raw.replace(/\s+/g, ' ').trim();
      let minL = Infinity;
      let maxR = -Infinity;
      for (const c of line.chars) {
        if (c.width > 0) {
          if (c.left < minL) minL = c.left;
          if (c.right > maxR) maxR = c.right;
        }
      }
      line.raw = raw;
      line.text = text;
      line.nonSpace = text.replace(/\s/g, '').length;
      line.width = Number.isFinite(minL) ? Math.max(0, maxR - minL) : 0;
    }
    const breaks = [];
    for (let k = 0; k < chars.length - 1; k++) {
      const a = chars[k];
      const b = chars[k + 1];
      if (!isHangul(a.ch) || !isHangul(b.ch)) continue;
      if (a.node !== b.node || a.i + 1 !== b.i) continue;
      if (b.top > a.top + tol) {
        const s = a.node.nodeValue;
        let l = a.i;
        let r = b.i;
        while (l > 0 && isHangul(s[l - 1])) l--;
        while (r < s.length - 1 && isHangul(s[r + 1])) r++;
        const word = s.slice(l, r + 1);
        if (word.length >= 2) breaks.push({ word, index: k });
      }
    }
    return { lines, breaks, chars, truncated };
  }

  // ---------------------------------------------------------------- mobile 390 probe
  function collect390(doc, win) {
    const W = 390;
    const out = { width: W, docScrollWidth: 0, items: [], ok: true };
    const root = doc.documentElement;
    out.docScrollWidth = Math.max(root.scrollWidth, doc.body ? doc.body.scrollWidth : 0);
    const all = doc.body ? doc.body.querySelectorAll('*') : [];
    const flagged = new Set();
    const limit = Math.min(all.length, 2500);
    for (let i = 0; i < limit && out.items.length < 30; i++) {
      const el = all[i];
      if (SKIP_TAGS.has(el.tagName) && !['IMG', 'VIDEO', 'CANVAS', 'IFRAME', 'TABLE'].includes(el.tagName)) continue;
      if (SKIP_TAGS.has(el.tagName) && ['SVG', 'PATH', 'G'].includes(el.tagName)) continue;
      const cs = win.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      let skip = false;
      for (let p = el.parentElement; p && p !== doc.body; p = p.parentElement) {
        if (flagged.has(p)) { skip = true; break; }
      }
      if (skip) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;
      const right = rect.right > W + 1;
      const left = rect.left < -1;
      const clipX = (cs.overflowX === 'hidden' || cs.overflowX === 'clip') && el.scrollWidth > el.clientWidth + 1 && (el.textContent || '').trim().length > 0;
      if (!right && !left && !clipX) continue;
      flagged.add(el);
      out.items.push({
        kind: right ? 'right' : left ? 'left' : 'clip',
        tag: el.tagName.toLowerCase(),
        selector: selectorPath(el),
        short: shortSelector(el),
        text: clip(el.textContent || el.getAttribute('alt') || '', 60),
        rectLeft: Math.round(rect.left),
        rectRight: Math.round(rect.right),
        width: Math.round(rect.width),
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        whiteSpace: cs.whiteSpace,
      });
    }
    return out;
  }

  function probe390() {
    return new Promise((resolve) => {
      let settled = false;
      let iframe = null;
      const finish = (res) => {
        if (settled) return;
        settled = true;
        try { if (iframe && iframe.parentNode) iframe.parentNode.removeChild(iframe); } catch (e) { /* ignore */ }
        resolve(res);
      };
      const measure = () => {
        try {
          const d = iframe.contentDocument;
          const w = iframe.contentWindow;
          if (!d || !d.body) { finish({ ok: false, reason: 'no-document' }); return; }
          const res = collect390(d, w);
          res.method = 'iframe-390';
          finish(res);
        } catch (e) {
          finish({ ok: false, reason: 'cross-origin-or-blocked', error: String(e) });
        }
      };
      try {
        iframe = document.createElement('iframe');
        iframe.setAttribute('aria-hidden', 'true');
        iframe.tabIndex = -1;
        iframe.style.cssText = 'position:fixed;left:-12000px;top:0;width:390px;height:844px;border:0;visibility:hidden;pointer-events:none;';
        iframe.addEventListener('load', () => {
          setTimeout(() => {
            try {
              const w = iframe.contentWindow;
              const ready = w && w.document && w.document.fonts && w.document.fonts.ready;
              if (ready && ready.then) {
                Promise.race([ready, new Promise((r) => setTimeout(r, 500))]).then(() => setTimeout(measure, 90));
              } else {
                setTimeout(measure, 200);
              }
            } catch (e) { measure(); }
          }, 220);
        });
        iframe.src = location.href;
        document.documentElement.appendChild(iframe);
        setTimeout(() => finish({ ok: false, reason: 'timeout' }), 4000);
      } catch (e) {
        finish({ ok: false, reason: 'exception', error: String(e) });
      }
    });
  }

  // ---------------------------------------------------------------- scan
  let anchors = new Map(); // finding id -> { el }
  let findingsById = new Map();

  async function scan() {
    const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    const probePromise = probe390();

    const findings = [];
    anchors = new Map();
    findingsById = new Map();
    let seq = 0;
    const add = (rule, severity, title, message, o = {}) => {
      const id = 'f' + (++seq);
      const f = {
        id, rule, severity, title, message,
        snippet: o.snippet || '',
        selector: o.selector || '',
        detail: o.detail || '',
        fix: o.fix || '',
        meta: o.meta || null,
      };
      findings.push(f);
      findingsById.set(id, f);
      if (o.el && o.el.nodeType === 1) anchors.set(id, { el: o.el });
      return id;
    };

    const body = document.body || document.documentElement;
    const nodes = body.querySelectorAll('*');
    const allElements = [];
    const LIMIT = Math.min(nodes.length, 4000);
    for (let i = 0; i < LIMIT; i++) allElements.push(nodes[i]);

    const styleCache = new Map();
    const styleOf = (el) => {
      let s = styleCache.get(el);
      if (!s) { s = getComputedStyle(el); styleCache.set(el, s); }
      return s;
    };
    const rectCache = new Map();
    const rectOf = (el) => {
      let r = rectCache.get(el);
      if (!r) { r = el.getBoundingClientRect(); rectCache.set(el, r); }
      return r;
    };
    const isVisible = (el, cs) => {
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      const r = rectOf(el);
      return r.width >= 1 && r.height >= 1;
    };

    // ---- Pass A: line-level typography rules (1, 3, 6) ----------------
    let budget = 26000;
    const flaggedLS = new Set();
    const flaggedFS = new Set();
    const hasFlaggedAncestor = (el, set) => {
      for (let p = el.parentElement; p; p = p.parentElement) if (set.has(p)) return true;
      return false;
    };

    for (const el of allElements) {
      if (SKIP_TAGS.has(el.tagName)) continue;
      const cs = styleOf(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      if (!isBlockContainerDisplay(cs.display)) continue;
      const rect = rectOf(el);
      if (rect.width < 2 || rect.height < 2) continue;
      if (el.closest('pre, code, [contenteditable="true"], [contenteditable=""]')) continue;

      const textNodes = collectInlineTextNodes(el, styleOf);
      if (!textNodes.length) continue;
      let totalChars = 0;
      let hangulCount = 0;
      for (const tn of textNodes) {
        totalChars += tn.nodeValue.length;
        hangulCount += countHangul(tn.nodeValue);
      }
      if (!hangulCount) continue;

      const whiteSpace = cs.whiteSpace || 'normal';
      const wraps = whiteSpace === 'normal' || whiteSpace === 'pre-wrap' || whiteSpace === 'break-spaces';
      const sel = shortSelector(el);
      const pathSel = selectorPath(el);
      const fontSize = parseFloat(cs.fontSize) || 16;

      let m = null;
      if (budget > 0 && totalChars >= 2) {
        const b = Math.min(budget, 1400);
        m = measureElement(textNodes, cs, b);
        if (m) budget -= m.chars.length;
      }

      // 6-c. font-size (does not need line measurement)
      if (fontSize < 12) {
        if (!hasFlaggedAncestor(el, flaggedFS)) {
          flaggedFS.add(el);
          add('typography', 'error', '글자 크기 너무 작음',
            `글자 크기 ${round2(fontSize)}px — 12px 미만 한글은 획이 뭉개져요`,
            { el, snippet: clip(textNodes[0].nodeValue, 40), selector: sel, detail: pathSel, fix: 'font-size: 14px;' });
        }
      } else if (fontSize < 14 && hangulCount >= 10) {
        const captionLike = !!el.closest('small, figcaption, caption, time, cite, sub, sup, .caption, .meta, .note, .helper, .badge, .byline, .footnote, .legal, .eyebrow, .hint, [class*="caption"], [class*="meta"], [class*="note"]');
        if (!captionLike && !hasFlaggedAncestor(el, flaggedFS)) {
          flaggedFS.add(el);
          add('typography', 'warn', '본문 글자 크기',
            `글자 크기 ${round2(fontSize)}px — 본문은 14px 이상(모바일 16px)이 읽기 좋아요`,
            { el, snippet: clip(textNodes[0].nodeValue, 40), selector: sel, detail: pathSel, fix: 'font-size: 16px;' });
        }
      }

      // 6-b. letter-spacing
      if (cs.letterSpacing && cs.letterSpacing !== 'normal' && hangulCount >= 8) {
        const lsPx = parseFloat(cs.letterSpacing);
        if (Number.isFinite(lsPx) && fontSize > 0) {
          const em = lsPx / fontSize;
          if (em > 0.03 || em < -0.02) {
            if (!hasFlaggedAncestor(el, flaggedLS)) {
              flaggedLS.add(el);
              add('typography', 'warn', '자간',
                `자간 ${em.toFixed(3)}em — ${em > 0 ? '한글 음절이 흩어져 보여요' : '획이 답답해 보여요'} (권장 −0.02~0.03em)`,
                { el, snippet: clip(textNodes[0].nodeValue, 40), selector: sel, detail: pathSel, fix: 'letter-spacing: -0.01em;' });
            }
          }
        }
      }

      if (!m) continue;
      const totalNonSpace = m.lines.reduce((s, l) => s + l.nonSpace, 0);
      const firstLine = (m.lines[0] && m.lines[0].text) || '';
      const snippet = clip(firstLine, 52);

      // 1. word-break — real mid-word breaks
      if (m.breaks.length) {
        const words = [];
        for (const b of m.breaks) if (!words.includes(b.word)) words.push(b.word);
        const shown = words.slice(0, 2).map((w) => '‘' + w + '’').join(', ');
        add('word-break', 'error', '단어 중간 줄바꿈',
          `${shown}${words.length > 2 ? ' 등' : ''} 단어가 음절 사이에서 끊겼어요`,
          {
            el, snippet, selector: sel,
            detail: `이 블록에서 ${m.breaks.length}곳 · 줄바꿈이 단어 중간에서 일어났어요 (${pathSel})`,
            fix: 'word-break: keep-all; overflow-wrap: break-word;',
            meta: { words: words.slice(0, 3), count: m.breaks.length },
          });
      } else if (cs.wordBreak === 'break-all' && hangulCount >= 4 && !m.truncated) {
        add('word-break', 'warn', 'word-break: break-all',
          'word-break: break-all — 화면 폭이 좁아지면 단어가 음절 단위로 끊겨요',
          {
            el, snippet, selector: sel,
            detail: `계산된 스타일 word-break: ${cs.wordBreak} (${pathSel})`,
            fix: 'word-break: keep-all; overflow-wrap: anywhere;',
          });
      }

      if (!wraps) continue;

      // 3. orphan lines
      if (!m.truncated && m.lines.length >= 2 && totalNonSpace >= 20) {
        const last = m.lines[m.lines.length - 1];
        const maxLineW = Math.max(...m.lines.map((l) => l.width));
        if (last.nonSpace >= 1 && last.nonSpace <= 2 && maxLineW > 0 && last.width <= maxLineW * 0.35) {
          add('orphan', 'warn', '외톨이 글자',
            `마지막 줄에 ‘${last.text}’만 덩그러니 남았어요`,
            {
              el, snippet, selector: sel,
              detail: `전체 ${m.lines.length}줄 · 외톨이 줄 폭 ${Math.round(last.width)}px (${pathSel})`,
              fix: 'text-wrap: pretty; /* 또는 문장을 다듬거나 상자 폭을 조금 조정 */',
            });
        } else if (totalNonSpace >= 28 && !/\s/.test(last.text) && last.text.length <= 10 && maxLineW > 0 && last.width <= maxLineW * 0.22) {
          add('orphan', 'warn', '외톨이 어절',
            `마지막 줄에 ‘${last.text}’ 어절 하나만 남았어요`,
            {
              el, snippet, selector: sel,
              detail: `전체 ${m.lines.length}줄 · 외톨이 줄 폭 ${Math.round(last.width)}px (${pathSel})`,
              fix: 'text-wrap: pretty; /* 또는 문장을 다듬거나 상자 폭을 조금 조정 */',
            });
        }
      }

      // 6-a. line length
      if (!m.truncated && m.lines.length >= 2 && totalNonSpace >= 40) {
        let maxChars = 0;
        for (const l of m.lines) if (l.nonSpace > maxChars) maxChars = l.nonSpace;
        if (maxChars > 40) {
          add('typography', maxChars > 55 ? 'error' : 'warn', '한 줄이 너무 길어요',
            `한 줄에 ${maxChars}자 — 한글은 28~40자가 눈이 편해요`,
            {
              el, snippet, selector: sel,
              detail: `${m.lines.length}줄 · 가장 긴 줄 ${maxChars}자 (${pathSel})`,
              fix: 'max-width: 38em;',
            });
        }
      }
    }

    // ---- Pass B: <br> overuse (rule 2) --------------------------------
    {
      const brs = document.querySelectorAll('br');
      const containers = new Map();
      for (const br of brs) {
        if (br.getClientRects().length === 0) continue;
        if (br.closest('pre, code, textarea, address, [contenteditable="true"]')) continue;
        const container = br.parentElement;
        if (!container) continue;
        let rec = containers.get(container);
        if (!rec) {
          rec = { brs: [], hasDouble: false, text: (container.textContent || '').replace(/\s+/g, ' ').trim() };
          containers.set(container, rec);
        }
        rec.brs.push(br);
        let n = br.nextSibling;
        while (n && n.nodeType === 3 && !n.nodeValue.trim()) n = n.nextSibling;
        if (n && n.nodeType === 1 && n.tagName === 'BR') rec.hasDouble = true;
        let p = br.previousSibling;
        while (p && p.nodeType === 3 && !p.nodeValue.trim()) p = p.previousSibling;
        if (p && p.nodeType === 1 && p.tagName === 'BR') rec.hasDouble = true;
      }
      for (const [container, rec] of containers) {
        const hangul = countHangul(rec.text);
        if (hangul < 2) continue;
        const sel = shortSelector(container);
        const pathSel = selectorPath(container);
        if (rec.hasDouble) {
          add('forced-br', 'error', '연속 <br>로 빈 줄',
            `연속된 <br>로 빈 줄을 만들고 있어요 — 이 블록에 <br>이 ${rec.brs.length}개`,
            {
              el: container, snippet: clip(rec.text, 52), selector: sel,
              detail: `문단 사이 여백은 margin으로, 문단은 <p>로 나누는 게 맞아요 (${pathSel})`,
              fix: 'p + p { margin-top: 16px; } /* <br><br> 대신 */',
            });
        } else if (rec.brs.length >= 2 || (rec.brs.length === 1 && hangul >= 40)) {
          add('forced-br', 'warn', '본문에 <br> 강제 줄바꿈',
            rec.brs.length >= 2
              ? `한 블록에 <br>이 ${rec.brs.length}개 — 화면 폭이 바뀌면 줄이 어색하게 끊겨요`
              : '<br> 하나로 긴 문단을 강제로 줄바꿈했어요 — 모바일에서 어색하게 끊겨요',
            {
              el: container, snippet: clip(rec.text, 52), selector: sel,
              detail: `긴 문단은 자연 줄바꿈에 맡기고, 꼭 나눌 곳은 <p>로 나눠 주세요 (${pathSel})`,
              fix: 'p { max-width: 38em; } /* <br> 대신 자연 줄바꿈 */',
            });
        }
      }
    }

    // ---- Pass C: webfonts (rule 4) ------------------------------------
    {
      const faces = [];
      try {
        document.fonts.forEach((f) => {
          faces.push({
            family: String(f.family || '').replace(/^["']|["']$/g, '').trim(),
            status: f.status,
            weight: f.weight,
            style: f.style,
          });
        });
      } catch (e) { /* ignore */ }
      const byFamily = new Map();
      for (const f of faces) {
        if (!byFamily.has(f.family)) byFamily.set(f.family, []);
        byFamily.get(f.family).push(f);
      }
      const findElUsingFamily = (fam) => {
        const needle = fam.toLowerCase();
        for (const el of allElements) {
          if (SKIP_TAGS.has(el.tagName)) continue;
          const cs = styleOf(el);
          if (!cs.fontFamily || !cs.fontFamily.toLowerCase().includes(needle)) continue;
          if (!isVisible(el, cs)) continue;
          if (hasDirectText(el)) return el;
        }
        for (const el of allElements) {
          if (SKIP_TAGS.has(el.tagName)) continue;
          const cs = styleOf(el);
          if (cs.fontFamily && cs.fontFamily.toLowerCase().includes(needle) && isVisible(el, cs)) return el;
        }
        return null;
      };

      // @font-face rules readable from same-origin stylesheets → font-display
      const faceDisplay = new Map();
      try {
        for (const sheet of Array.from(document.styleSheets)) {
          let rules;
          try { rules = sheet.cssRules; } catch (e) { continue; }
          if (!rules) continue;
          for (const rule of Array.from(rules)) {
            if (rule.type === 5 || (typeof CSSFontFaceRule !== 'undefined' && rule instanceof CSSFontFaceRule)) {
              const fam = String(rule.style.getPropertyValue('font-family') || '').replace(/^["']|["']$/g, '').trim();
              const disp = String(rule.style.getPropertyValue('font-display') || '').trim().toLowerCase();
              if (fam) faceDisplay.set(fam, disp || 'auto');
            }
          }
        }
      } catch (e) { /* ignore */ }

      for (const [family, list] of byFamily) {
        const el = findElUsingFamily(family);
        const hasError = list.some((f) => f.status === 'error');
        const hasLoading = list.some((f) => f.status === 'loading');
        const allUnloaded = list.every((f) => f.status === 'unloaded');
        const disp = faceDisplay.get(family);
        if (hasError) {
          add('webfont', 'error', '웹폰트 로딩 실패',
            `웹폰트 ‘${family}’을(를) 불러오지 못해 폴백 글꼴로 보이고 있어요`,
            {
              el: el || undefined, snippet: el ? clip(el.textContent || '', 44) : '', selector: el ? shortSelector(el) : '',
              detail: `document.fonts 상태: error · 파일 경로·CORS·형식(woff2)을 확인하세요`,
              fix: `font-family: "${family}", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif; font-display: swap;`,
            });
        } else if (hasLoading || document.fonts.status === 'loading') {
          add('webfont', 'warn', '웹폰트 로딩 중',
            `웹폰트 ‘${family}’이(가) 아직 로딩 중이에요 — 잠시 뒤 다시 검사해 보세요`,
            { el: el || undefined, snippet: el ? clip(el.textContent || '', 44) : '', selector: el ? shortSelector(el) : '',
              detail: 'document.fonts.status = loading', fix: 'font-display: swap; /* 먼저 폴백 글꼴로 그리고 교체 */' });
        } else if (allUnloaded && !el) {
          add('webfont', 'info', '쓰이지 않는 웹폰트',
            `@font-face ‘${family}’이(가) 선언만 되고 쓰이지 않아요`,
            { detail: 'document.fonts 상태: unloaded', fix: `/* ${family}를 쓰지 않으면 @font-face를 지워 불필요한 다운로드를 줄이세요 */` });
        }
        if (el && disp !== undefined && !['swap', 'optional', 'fallback'].includes(disp) && !hasError) {
          add('webfont', 'warn', 'FOIT 위험 (font-display)',
            `웹폰트 ‘${family}’에 font-display: swap이 없어 글자가 잠깐 안 보일 수 있어요`,
            { el, snippet: clip(el.textContent || '', 44), selector: shortSelector(el),
              detail: `@font-face font-display: ${disp}`, fix: `@font-face { font-family: "${family}"; font-display: swap; }` });
        }
      }

      // external font stylesheet links without display=swap
      try {
        for (const link of document.querySelectorAll('link[rel~="stylesheet"][href]')) {
          const href = link.href || '';
          if (/fonts\.googleapis\.com|fonts\.bunny\.net/i.test(href) && !/[?&]display=(swap|optional|fallback)/i.test(href)) {
            add('webfont', 'warn', 'FOIT 위험 (font-display)',
              '외부 웹폰트 링크에 &display=swap이 없어 글자가 잠깐 안 보일 수 있어요',
              {
                el: document.body, snippet: clip(href, 48), selector: 'body',
                detail: clip(href, 100),
                fix: href.replace(/(\.css)(\?.*)?$/i, '$1?display=swap'),
              });
          }
        }
      } catch (e) { /* ignore */ }

      // generic fallback stack
      const seenStacks = new Set();
      for (const el of allElements) {
        if (SKIP_TAGS.has(el.tagName)) continue;
        if (!/^(P|LI|DD|TD|BLOCKQUOTE|H1|H2|H3|H4|FIGCAPTION|BODY|DIV|SECTION|ARTICLE)$/.test(el.tagName)) continue;
        if (!hasDirectText(el)) continue;
        const cs = styleOf(el);
        if (!isVisible(el, cs)) continue;
        const ff = cs.fontFamily || '';
        if (!ff || seenStacks.has(ff)) continue;
        seenStacks.add(ff);
        const parts = ff.split(',').map((s) => s.trim()).filter(Boolean);
        const last = (parts[parts.length - 1] || '').toLowerCase().replace(/^["']|["']$/g, '');
        if (GENERIC_FAMILIES.has(last)) continue;
        add('webfont', 'warn', '글꼴 폴백 없음',
          'font-family 끝에 sans-serif 같은 기본 글꼴이 없어요 — 웹폰트가 실패하면 브라우저 기본 글꼴로 떨어져요',
          {
            el, snippet: clip(el.textContent || '', 40), selector: shortSelector(el),
            detail: clip(ff, 90),
            fix: `font-family: ${parts.slice(0, 3).join(', ')}, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif;`,
          });
      }
    }

    // ---- Pass D: contrast (rule 7) ------------------------------------
    {
      const groups = new Map();
      for (const el of allElements) {
        if (SKIP_TAGS.has(el.tagName)) continue;
        let text = '';
        for (let n = el.firstChild; n; n = n.nextSibling) {
          if (n.nodeType === 3 && n.nodeValue && n.nodeValue.trim()) {
            text += n.nodeValue.trim() + ' ';
            if (text.length > 60) break;
          }
        }
        if (!text.trim()) continue;
        const cs = styleOf(el);
        if (!isVisible(el, cs)) continue;
        if (el.closest('sup, sub, [aria-hidden="true"]')) continue;
        const fgRaw = parseCssColor(cs.color);
        if (!fgRaw) continue;
        let op = 1;
        let node = el;
        let stack = [];
        let unknown = false;
        let guard = 0;
        while (node && node.nodeType === 1 && guard++ < 40) {
          const ncs = node === el ? cs : styleOf(node);
          const o = parseFloat(ncs.opacity);
          if (Number.isFinite(o)) op *= o;
          if (stack.length === 0 && ncs.backgroundImage && ncs.backgroundImage !== 'none') { unknown = true; break; }
          const c = parseCssColor(ncs.backgroundColor);
          if (c && c.a > 0) {
            stack.push(c);
            if (c.a >= 0.999) break;
          }
          node = node.parentElement;
        }
        if (unknown || op < 0.99) continue;
        let bg = { r: 255, g: 255, b: 255, a: 1 };
        for (let i = stack.length - 1; i >= 0; i--) bg = composite(stack[i], bg);
        let fg = fgRaw;
        if ((fg.a == null ? 1 : fg.a) < 1) fg = composite(fg, bg);
        const fs = parseFloat(cs.fontSize) || 16;
        const fwNum = parseInt(cs.fontWeight, 10);
        const fw = Number.isFinite(fwNum) ? fwNum : (cs.fontWeight === 'bold' ? 700 : 400);
        const large = fs >= 24 || (fs >= 18.66 && fw >= 700);
        const threshold = large ? 3 : 4.5;
        const ratio = contrastRatio(fg, bg);
        if (ratio + 1e-9 >= threshold) continue;
        const key = toHex(fg) + '|' + toHex(bg) + '|' + threshold;
        let g = groups.get(key);
        if (!g) {
          g = { fg, bg, ratio, threshold, large, els: [], texts: [] };
          groups.set(key, g);
        }
        g.els.push(el);
        g.texts.push(text.trim());
      }
      for (const g of groups.values()) {
        const fgHex = toHex(g.fg);
        const bgHex = toHex(g.bg);
        const fix = suggestAccessibleColor(g.fg, g.bg, g.threshold);
        const anchorEl = g.els[0];
        add('contrast', g.ratio < g.threshold - 0.8 ? 'error' : 'warn', '명도 대비 부족',
          `대비 ${g.ratio.toFixed(2)}:1 — ${fgHex} 글자 / ${bgHex} 배경 (필요 ${g.threshold}:1${g.large ? ' · 큰 글씨' : ''})`,
          {
            el: anchorEl, snippet: clip(g.texts[0], 40), selector: shortSelector(anchorEl),
            detail: (g.els.length > 1 ? `같은 색 조합이 ${g.els.length}곳에서 반복돼요 · ` : '') + `KWCAG 2.2 5.4.3 명도 대비 (${selectorPath(anchorEl)})`,
            fix: fix ? `color: ${fix.hex}; /* 대비 ${fix.ratio.toFixed(2)}:1 */` : '/* 배경색을 밝게 또는 어둡게 바꿔 대비를 확보하세요 */',
            meta: { ratio: round2(g.ratio), threshold: g.threshold, fg: fgHex, bg: bgHex, suggested: fix ? fix.hex : null },
          });
      }
    }

    // ---- Pass E: mobile 390 overflow (rule 5) ------------------------
    {
      const res = await probePromise;
      if (res && res.ok) {
        if (res.docScrollWidth > 391) {
          add('mobile-390', 'error', '390px 가로 스크롤',
            `390px 폭에서 페이지가 ${res.docScrollWidth}px로 넘쳐 가로 스크롤이 생겨요`,
            {
              selector: 'html', snippet: clip(document.title || '', 40),
              detail: `문서 폭 ${res.docScrollWidth}px / 화면 390px · 원인 요소의 폭을 고치세요`,
              fix: 'html, body { overflow-x: clip; } /* 원인: max-width: 100% */',
              meta: { mobile: true },
            });
        }
        let n = 0;
        for (const it of res.items) {
          if (n >= 6) break;
          n++;
          const isImg = it.tag === 'img' || it.tag === 'video' || it.tag === 'canvas' || it.tag === 'iframe';
          let title;
          let message;
          let fix;
          if (it.kind === 'clip') {
            title = '390px에서 가로로 잘림';
            message = `가로로 잘려 있어요 — 내용 ${it.scrollWidth}px이 ${it.clientWidth}px 상자에 갇혀 있어요`;
            fix = 'white-space: normal; overflow-wrap: anywhere; /* 또는 overflow-x: auto */';
          } else if (it.kind === 'left') {
            title = '390px 왼쪽으로 밀림';
            message = `왼쪽으로 ${Math.max(0, -it.rectLeft)}px 밀려나 있어요 (요소 폭 ${it.width}px)`;
            fix = 'max-width: 100%; box-sizing: border-box;';
          } else {
            title = '390px 가로 넘침';
            message = `오른쪽으로 ${Math.max(0, it.rectRight - 390)}px 넘쳐요 — 요소 폭 ${it.width}px`;
            fix = isImg ? 'img, video { max-width: 100%; height: auto; }' : it.tag === 'table' ? 'table { display: block; overflow-x: auto; max-width: 100%; }' : 'max-width: 100%; box-sizing: border-box;';
          }
          const severity = it.kind === 'clip' ? 'warn' : (it.kind === 'right' && it.rectRight - 390 > 24) ? 'error' : 'warn';
          add('mobile-390', severity, title, message,
            {
              selector: it.short, snippet: it.text || `<${it.tag}>`,
              detail: `390px 모바일 미리보기 기준 · ${it.selector} · 실제 페이지는 그대로예요`,
              fix,
              meta: { mobile: true, selector: it.selector },
            });
        }
      } else {
        // fallback: heuristic on current viewport
        const docSw = Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0);
        const vw = window.innerWidth || document.documentElement.clientWidth || 0;
        if (docSw > vw + 1 && vw <= 500) {
          add('mobile-390', 'error', '가로 스크롤', `현재 폭(${vw}px)에서 페이지가 ${docSw}px로 넘쳐 가로 스크롤이 생겨요`,
            { selector: 'html', detail: '390px 미리보기를 열지 못해 현재 창 기준으로 추정했어요', fix: 'html, body { overflow-x: clip; }', meta: { mobile: true, fallback: true } });
        }
        let n = 0;
        for (const el of allElements) {
          if (n >= 4) break;
          if (SKIP_TAGS.has(el.tagName)) continue;
          const cs = styleOf(el);
          if (!isVisible(el, cs)) continue;
          const w = parseFloat(cs.width);
          if (!Number.isFinite(w) || w <= 390) continue;
          if (cs.maxWidth !== 'none' && parseFloat(cs.maxWidth) <= 390) continue;
          if (!hasDirectText(el) || countHangul(el.textContent || '') < 2) continue;
          n++;
          add('mobile-390', 'warn', '390px에서 넘칠 수 있음', `폭이 ${Math.round(w)}px로 고정돼 390px 화면에서 넘칠 수 있어요`,
            { el, snippet: clip(el.textContent || '', 44), selector: shortSelector(el), detail: `390px 미리보기를 열지 못해 고정 폭 기준으로 추정했어요 · ${selectorPath(el)}`, fix: 'max-width: 100%; box-sizing: border-box;', meta: { mobile: true, fallback: true } });
        }
      }
    }

    // ---- scoring ------------------------------------------------------
    const counts = { error: 0, warn: 0, info: 0 };
    const perRule = {};
    for (const id of RULE_IDS) perRule[id] = { error: 0, warn: 0, info: 0, total: 0, penalty: 0 };
    for (const f of findings) {
      counts[f.severity] = (counts[f.severity] || 0) + 1;
      const pr = perRule[f.rule];
      if (pr) {
        pr[f.severity]++;
        pr.total++;
        pr.penalty = Math.min(RULE_PENALTY_CAP, pr.penalty + WEIGHTS[f.severity]);
      }
    }
    for (const id of RULE_IDS) perRule[id].penalty = Math.min(RULE_PENALTY_CAP, perRule[id].penalty);
    let deduction = 0;
    for (const id of RULE_IDS) deduction += perRule[id].penalty;
    // Smooth curve: 0 issues → 100, 1 error (8) → 88, 3 errors + 5 warns → 61, heavy page → ~30.
    const score = Math.max(0, Math.min(100, Math.round((100 * 60) / (60 + deduction))));
    const grade = score >= 90 ? '아주 좋아요' : score >= 75 ? '괜찮아요' : score >= 60 ? '손볼 곳이 있어요' : '납품 전 손봐야 해요';

    // rule order → severity → original order
    const sevRank = { error: 0, warn: 1, info: 2 };
    const ruleRank = {};
    RULE_IDS.forEach((id, i) => { ruleRank[id] = i; });
    findings.sort((a, b) => (ruleRank[a.rule] - ruleRank[b.rule]) || (sevRank[a.severity] - sevRank[b.severity]));

    const elapsed = Math.round(((typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - t0));
    return {
      version: VERSION,
      url: location.href,
      title: document.title || '',
      scannedAt: new Date().toISOString(),
      viewport: { width: window.innerWidth, height: window.innerHeight },
      elapsedMs: elapsed,
      elementsScanned: allElements.length,
      rules: RULES,
      score,
      grade,
      counts,
      perRule,
      findings,
      meta: {
        ruleCount: RULE_IDS.length,
        charsMeasured: 26000 - Math.max(0, budget),
        fontsDeclared: (() => { try { let n = 0; document.fonts.forEach(() => n++); return n; } catch (e) { return 0; } })(),
        mobileProbe: 'iframe-390',
      },
    };
  }

  // ---------------------------------------------------------------- highlight
  let hlBox = null;
  let hlTimer = null;
  function ensureHlStyle() {
    if (document.getElementById('__jopani_hl_style')) return;
    const st = document.createElement('style');
    st.id = '__jopani_hl_style';
    st.textContent = `
      #__jopani_hl_box { position: absolute; pointer-events: none; z-index: 2147483646; box-sizing: border-box;
        border-radius: 10px; background: rgba(226,112,58,.10);
        box-shadow: 0 0 0 3px #E2703A, 0 0 0 10px rgba(226,112,58,.20);
        transition: opacity .35s ease; }
      #__jopani_hl_box .__jopani_tag { position: absolute; left: 0; top: -30px; background: #E2703A; color: #FFF8EE;
        font: 700 12px/1 -apple-system, "Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif;
        letter-spacing: -0.01em; padding: 7px 10px 6px; border-radius: 999px 999px 999px 4px; white-space: nowrap;
        box-shadow: 0 4px 12px rgba(120,50,20,.25); }
      #__jopani_hl_box .__jopani_tag:empty { display: none; }
    `;
    (document.head || document.documentElement).appendChild(st);
  }
  function removeHl() {
    if (hlTimer) { clearTimeout(hlTimer); hlTimer = null; }
    if (hlBox && hlBox.parentNode) hlBox.parentNode.removeChild(hlBox);
    hlBox = null;
  }
  function highlight(id) {
    removeHl();
    let rec = anchors.get(id);
    let el = rec && rec.el;
    if (!el || !el.isConnected) {
      const f = findingsById.get(id);
      if (f && f.selector && f.selector !== 'html' && f.selector !== 'body') {
        try { el = document.querySelector(f.selector); } catch (e) { el = null; }
      }
    }
    if (!el || !el.isConnected) return { ok: false, reason: 'not-found' };
    ensureHlStyle();
    try { el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' }); } catch (e) { el.scrollIntoView(); }
    const f = findingsById.get(id) || {};
    const place = () => {
      if (!el.isConnected) return;
      const r = el.getBoundingClientRect();
      if (!hlBox) {
        hlBox = document.createElement('div');
        hlBox.id = '__jopani_hl_box';
        const tag = document.createElement('div');
        tag.className = '__jopani_tag';
        hlBox.appendChild(tag);
        document.documentElement.appendChild(hlBox);
      }
      hlBox.style.left = (r.left + window.scrollX - 4) + 'px';
      hlBox.style.top = (r.top + window.scrollY - 4) + 'px';
      hlBox.style.width = Math.max(8, r.width + 8) + 'px';
      hlBox.style.height = Math.max(8, r.height + 8) + 'px';
      hlBox.style.opacity = '1';
      hlBox.firstChild.textContent = f.rule && f.title ? '조판이 · ' + f.title : '조판이';
    };
    place();
    setTimeout(place, 380);
    setTimeout(place, 700);
    hlTimer = setTimeout(() => {
      if (hlBox) { hlBox.style.opacity = '0'; setTimeout(removeHl, 420); }
    }, 3200);
    return { ok: true };
  }

  // ---------------------------------------------------------------- public API + messaging
  window.__jopani = { version: VERSION, rules: RULES, scan, highlight };

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg || !msg.type) return;
      if (msg.type === 'JOPANI_SCAN') {
        scan().then((r) => sendResponse(r)).catch((e) => sendResponse({ error: String((e && e.stack) || e) }));
        return true;
      }
      if (msg.type === 'JOPANI_HIGHLIGHT') {
        sendResponse(highlight(msg.id));
        return;
      }
      if (msg.type === 'JOPANI_PING') {
        sendResponse({ ok: true, version: VERSION });
        return;
      }
    });
  }
})();
