'use strict';
// Watches for the trigger (--/ by default) in any field. Once it is typed, the
// following keys go to our own popup and never reach the page, so length limits,
// digits-only filters and the like cannot get in the way of a codeword.
(() => {
  const TEXT_TYPES = new Set(['text', 'search', 'url', 'tel']);
  const VALUE_TYPES = new Set(['email', 'number', 'date', 'month', 'time', 'datetime-local', 'week']);
  const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'NumLock', 'Fn']);
  const OWN_PAGE = location.protocol === 'moz-extension:';

  let trigger = '--/';
  let entries = [];
  let off = false;

  let typed = [];          // recent keystrokes: { ch, selectIndex }
  let typedIn = null;      // the field they went to
  let ui = null;           // the open popup
  let warned = null;       // the last warning shown
  let filling = false;     // true while we edit a field ourselves
  const swallowed = new Set();

  // ---- settings -----------------------------------------------------------
  async function load() {
    const s = await browser.storage.local.get(['trigger', 'entries', 'offSites']);
    trigger = s.trigger || '--/';
    entries = (s.entries || []).filter((e) => e.name && e.value);
    off = (s.offSites || []).some((d) => location.hostname === d || location.hostname.endsWith('.' + d));
    typed = [];
    if (ui) render();
  }
  browser.storage.onChanged.addListener(load);
  load();

  // ---- fields -------------------------------------------------------------
  function focused() {
    let el = document.activeElement;
    for (;;) {
      const root = el && (el.openOrClosedShadowRoot || el.shadowRoot);
      if (!root || !root.activeElement) return el;
      el = root.activeElement;
    }
  }

  // 'text' has a caret we can read, 'value' can only be set whole.
  function kindOf(el) {
    if (!el || (OWN_PAGE && el.id !== 'try')) return null;
    if (el.isContentEditable) return 'rich';
    if (el.disabled || el.readOnly) return null;
    if (el.localName === 'textarea') return 'text';
    if (el.localName === 'select') return el.multiple ? null : 'select';
    if (el.localName !== 'input') return null;
    if (TEXT_TYPES.has(el.type)) return 'text';
    return VALUE_TYPES.has(el.type) ? 'value' : null;   // password etc: never
  }

  function selectionOf(el) {
    const root = el.getRootNode();
    return (root.getSelection && root.getSelection()) || window.getSelection();
  }

  function textBefore(el, kind) {
    if (kind === 'text') return el.value.slice(0, el.selectionStart);
    if (kind === 'value') return el.value;
    if (kind === 'rich') {
      const s = selectionOf(el);
      if (s && s.isCollapsed && s.anchorNode && s.anchorNode.nodeType === 3) {
        return s.anchorNode.data.slice(0, s.anchorOffset);
      }
    }
    return '';
  }

  // How much of the trigger actually landed in the field (sites may drop some).
  function leftover(el, kind) {
    const before = textBefore(el, kind);
    for (let n = trigger.length; n > 0; n--) {
      if (before.endsWith(trigger.slice(0, n))) return n;
    }
    return 0;
  }

  const announce = (el, ...types) =>
    types.forEach((t) => el.dispatchEvent(new Event(t, { bubbles: true, composed: true })));

  // Replace the leftover trigger characters with `text`.
  function insert(el, kind, text) {
    const n = leftover(el, kind);
    if (!n && !text) return;
    const doc = el.ownerDocument;
    const command = text ? ['insertText', false, text] : ['delete'];
    if (kind === 'rich') {
      const s = selectionOf(el);
      for (let i = 0; i < n; i++) s.modify('extend', 'backward', 'character');
      doc.execCommand(...command);
    } else if (kind === 'text') {
      const caret = el.selectionEnd;
      const start = el.selectionStart - n;
      const was = el.value;
      el.setSelectionRange(start, caret);
      doc.execCommand(...command);          // keeps Ctrl+Z working
      if (el.value === was) {
        el.value = was.slice(0, start) + text + was.slice(caret);
        announce(el, 'input', 'change');
      }
    } else {
      el.value = el.value.slice(0, el.value.length - n) + text;
      announce(el, 'input', 'change');
    }
  }

  // ---- values -------------------------------------------------------------
  // Day first, as written in India: 05/09/2001 is 5 September.
  function isoDate(text) {
    const t = text.trim();
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    let y, m, d, r;
    if ((r = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t))) [, y, m, d] = r;
    else if ((r = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})$/.exec(t))) [, d, m, y] = r;
    else if ((r = /^(\d{1,2})(?:st|nd|rd|th)?[-\s]+([a-z]{3})[a-z]*[-,.\s]+(\d{4})$/i.exec(t))) {
      d = r[1]; m = months.indexOf(r[2].toLowerCase()) + 1; y = r[3];
    } else return null;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

  function findOption(el, text) {
    const want = plain(text);
    const options = [...el.options].filter((o) => !o.disabled);
    const exact = options.find((o) => plain(o.text) === want) || options.find((o) => plain(o.value) === want);
    if (exact || !want) return exact;
    // Whole words only, and only if unambiguous: "Male" must never pick "Female".
    const near = options.filter((o) => ` ${plain(o.text)} `.includes(` ${want} `));
    return near.length === 1 ? near[0] : null;
  }

  // Returns a warning to show, or null when all went well.
  function fill(el, kind, value) {
    if (kind === 'select') {
      const option = findOption(el, value);
      if (!option) return `This list has no single option matching "${value}".`;
      el.value = option.value;
      if (el.selectedOptions[0] !== option) option.selected = true;
      announce(el, 'input', 'change');
      return null;
    }
    if (kind === 'value' && el.type !== 'email') {
      let v = value.trim();
      if (el.type === 'date') v = isoDate(v) || v;
      if (el.type === 'month') v = (isoDate(v) || v).slice(0, 7);
      const was = el.value;
      el.value = v;
      if (!el.value) {
        el.value = was;
        return `"${value}" does not fit this ${el.type} field.`;
      }
      announce(el, 'input', 'change');
      return null;
    }
    const oneLine = el.localName === 'input';
    const text = oneLine ? value.trim().replace(/\s*,?\s*\r?\n\s*/g, ', ') : value;
    insert(el, kind, text);
    if (kind !== 'rich' && !plain(el.value).replace(/ /g, '').includes(plain(text).replace(/ /g, ''))) {
      return 'This site shortened or changed the text. Please check it.';
    }
    return null;
  }

  // ---- matching -----------------------------------------------------------
  function search(query) {
    const q = query.toLowerCase();
    const parts = q.split(/[\s_.-]+/).filter(Boolean);
    const scored = [];
    entries.forEach((entry, order) => {
      const name = entry.name.toLowerCase();
      if (!parts.every((p) => name.includes(p))) return;
      const words = name.split(/[_.-]+/);
      const rank = name === q ? 0
        : name.startsWith(q) ? 1
        : parts.every((p) => words.some((w) => w.startsWith(p))) ? 2 : 3;
      scored.push({ entry, rank, order });
    });
    return scored.sort((a, b) => a.rank - b.rank || a.order - b.order).map((s) => s.entry);
  }

  // ---- popup --------------------------------------------------------------
  // Styles are set property by property, because a page's security policy can
  // block <style> elements but not this.
  function make(tag, css, text) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(css)) el.style.setProperty(k, v, 'important');
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function colours() {
    return matchMedia('(prefers-color-scheme: dark)').matches
      ? { bg: '#22272a', fg: '#eef2f1', dim: '#a5b1ae', line: '#3b4447', on: '#1f6f5c', onFg: '#ffffff', onDim: '#d5ebe4' }
      : { bg: '#ffffff', fg: '#1b2422', dim: '#5d6a67', line: '#d3dbd9', on: '#1f6f5c', onFg: '#ffffff', onDim: '#d5ebe4' };
  }

  const FONT = '14px/1.4 system-ui, sans-serif';

  function makeHost(near) {
    const c = colours();
    const host = make('div', {
      all: 'initial', position: 'fixed', inset: 'auto', margin: '0', padding: '0',
      width: '340px', 'max-width': 'calc(100vw - 16px)', 'box-sizing': 'border-box',
      border: `1px solid ${c.line}`, 'border-radius': '8px', overflow: 'hidden',
      background: c.bg, color: c.fg, font: FONT, 'box-shadow': '0 6px 24px rgba(0,0,0,.25)',
      'z-index': '2147483647'
    });
    const root = host.attachShadow({ mode: 'closed' });   // page scripts cannot read it
    (near.closest('dialog') || document.documentElement).append(host);
    try { host.popover = 'manual'; host.showPopover(); } catch { /* z-index is enough */ }
    return { host, root, c };
  }

  function place(host, el, kind) {
    let r = el.getBoundingClientRect();
    if (kind === 'rich') {
      const s = selectionOf(el);
      const at = s && s.rangeCount && s.getRangeAt(0).getBoundingClientRect();
      if (at && at.height) r = at;
    }
    const h = host.offsetHeight, w = host.offsetWidth;
    let top = r.bottom + 4;
    if (top + h > innerHeight - 4) top = r.top - h - 4 >= 4 ? r.top - h - 4 : innerHeight - h - 4;
    host.style.setProperty('top', `${Math.max(4, top)}px`, 'important');
    host.style.setProperty('left', `${Math.max(4, Math.min(r.left, innerWidth - w - 4))}px`, 'important');
  }

  function open(el, kind, selectIndex) {
    ui = { el, kind, query: '', index: 0, matches: [], ...makeHost(el) };
    if (kind === 'select' && el.selectedIndex !== selectIndex) el.selectedIndex = selectIndex;
    typed = [];
    render();
  }

  function render() {
    const { root, c, el, kind, host, query } = ui;
    ui.matches = search(query);
    ui.index = Math.max(0, Math.min(ui.index, ui.matches.length - 1));
    const head = make('div', { padding: '7px 12px', 'border-bottom': `1px solid ${c.line}`, 'font-family': 'monospace' }, trigger + query);
    const list = make('div', { 'max-height': '264px', 'overflow-y': 'auto', padding: '4px' });
    ui.matches.forEach((entry, i) => {
      const on = i === ui.index;
      const row = make('div', {
        padding: '5px 8px', 'border-radius': '5px', cursor: 'pointer',
        background: on ? c.on : 'transparent', color: on ? c.onFg : c.fg
      });
      const clip = { overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' };
      row.append(
        make('div', { ...clip, 'font-weight': '600' }, entry.name),
        make('div', { ...clip, 'font-size': '12px', color: on ? c.onDim : c.dim }, entry.value.replace(/\s*\n\s*/g, ', '))
      );
      row.addEventListener('mousedown', (e) => {
        e.preventDefault();                  // keep focus in the field
        if (e.isTrusted && e.button === 0) choose(entry);
      });
      list.append(row);
    });
    if (!ui.matches.length) {
      list.append(make('div', { padding: '6px 8px', color: c.dim }, entries.length
        ? 'No codeword matches.'
        : 'No details saved yet. Click the Codeword Fill button in the toolbar to add them.'));
    }
    root.replaceChildren(head, list);
    if (list.children[ui.index]) list.children[ui.index].scrollIntoView({ block: 'nearest' });
    place(host, el, kind);
  }

  function close() {
    if (ui) ui.host.remove();
    ui = null;
    typed = [];
  }

  // Close and put `text` where the trigger was ('' just tidies up).
  function finish(text) {
    const { el, kind } = ui;
    close();
    if (kind === 'select' || !el.isConnected) return;
    filling = true;
    try { insert(el, kind, text); } finally { filling = false; }
  }

  function choose(entry) {
    const { el, kind } = ui;
    close();
    if (focused() !== el) return;
    let warning;
    filling = true;
    try { warning = fill(el, kind, entry.value); } finally { filling = false; }
    if (warning) notice(el, kind, warning);
  }

  // Keep a warning beside its field, and hide it while that field is off screen.
  function follow({ host, el, kind }) {
    const r = el.getBoundingClientRect();
    const seen = r.bottom > 0 && r.top < innerHeight;
    host.style.setProperty('visibility', seen ? 'visible' : 'hidden', 'important');
    if (seen) place(host, el, kind);
  }

  function notice(el, kind, text) {
    if (warned) warned.host.remove();
    const { host, root } = makeHost(el);
    root.append(make('div', { padding: '9px 12px' }, text));
    place(host, el, kind);
    warned = { host, el, kind };
    setTimeout(() => host.remove(), 5000);
  }

  // ---- events -------------------------------------------------------------
  // Only real key presses count (isTrusted). Otherwise a page could "type" the
  // trigger itself and read your details out of its own field.
  function swallow(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
    swallowed.add(e.code);
  }

  const printable = (e) => e.key.length === 1 && !e.ctrlKey && !e.metaKey && (!e.altKey || e.getModifierState('AltGraph'));

  function onOpenKey(e) {
    if (focused() !== ui.el) return close();
    const pick = ui.matches[ui.index];
    if (e.key === 'Escape') { swallow(e); return finish(''); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      swallow(e);
      const n = ui.matches.length;
      if (n) ui.index = (ui.index + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
      return render();
    }
    if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
      swallow(e);
      return pick ? choose(pick) : undefined;
    }
    if (e.key === 'Tab') return finish('');
    if (e.key === 'Backspace') {
      swallow(e);
      if (!ui.query) return finish('');
      ui.query = ui.query.slice(0, -1);
      ui.index = 0;
      return render();
    }
    if (printable(e)) {
      swallow(e);
      return addToQuery(e.key);
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return close();
    swallow(e);
  }

  function addToQuery(text) {
    // A space after something that matches nothing: you meant it literally.
    if (text === ' ' && !ui.matches.length) return finish(trigger + ui.query + ' ');
    ui.query += text;
    ui.index = 0;
    render();
  }

  window.addEventListener('keydown', (e) => {
    if (!e.isTrusted || off || MODIFIERS.has(e.key) || e.isComposing || e.key === 'Process') return;
    if (ui) return onOpenKey(e);
    const el = focused();
    const kind = kindOf(el);
    if (!kind) { typed = []; return; }
    if (el !== typedIn) { typed = []; typedIn = el; }
    if (e.key === 'Backspace') { typed.pop(); return; }
    if (!printable(e)) { typed = []; return; }
    typed.push({ ch: e.key, selectIndex: kind === 'select' ? el.selectedIndex : -1 });
    typed = typed.slice(-trigger.length);
    if (typed.map((t) => t.ch).join('') === trigger) {
      swallow(e);
      open(el, kind, typed[0].selectIndex);
    }
  }, true);

  for (const type of ['keypress', 'keyup']) {
    window.addEventListener(type, (e) => {
      if (!swallowed.has(e.code)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (type === 'keyup') swallowed.delete(e.code);
    }, true);
  }

  // Input methods and on-screen keyboards do not send normal key presses.
  window.addEventListener('beforeinput', (e) => {
    if (!ui || filling || !e.isTrusted || e.inputType !== 'insertText' || !e.data) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    addToQuery(e.data);
  }, true);
  window.addEventListener('input', (e) => {
    if (ui || filling || off || !e.isTrusted) return;
    const el = focused();
    const kind = kindOf(el);
    if (kind && kind !== 'select' && textBefore(el, kind).endsWith(trigger)) open(el, kind, -1);
  }, true);

  window.addEventListener('mousedown', (e) => {
    typed = [];
    if (ui && e.target !== ui.host) finish('');
  }, true);
  window.addEventListener('focusout', () => setTimeout(() => {
    if (ui && document.hasFocus() && focused() !== ui.el) finish('');
  }), true);
  for (const type of ['scroll', 'resize']) {
    window.addEventListener(type, (e) => {
      if (ui && e.target !== ui.host) place(ui.host, ui.el, ui.kind);
      if (warned && warned.host.isConnected) follow(warned);
    }, true);
  }
})();
