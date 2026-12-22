// Runs inside each design frame. It reports what was clicked and applies hand edits. The frame has no network and
// cannot reach the overlay, so everything goes through postMessage and the overlay checks every message.
(() => {
  const EDIT = __EDIT__, send = (m) => parent.postMessage(m, '*');
  const els = [...document.body.querySelectorAll('*')].filter((e) => !/^(SCRIPT|STYLE|TEMPLATE)$/.test(e.tagName) && !e.closest('svg *'));
  const first = new Map(), kids = new Map();
  let sel = -1, box, editing = null;
  const px = (v) => parseFloat(v) || 0, SIDES = ['Top', 'Right', 'Bottom', 'Left'];

  function keep(e) {
    if (first.has(e)) return first.get(e);
    const c = getComputedStyle(e);
    const o = { css: e.style.cssText, text: e.childElementCount ? null : e.textContent, size: px(c.fontSize), pad: SIDES.map((s) => px(c[`padding${s}`])), gap: px(c.columnGap) || px(c.rowGap), flow: /flex|grid/.test(c.display) };
    first.set(e, o); return o;
  }
  function apply(list) {
    if (editing) return;
    for (const [p, order] of kids) p.append(...order);
    for (const [e, o] of first) { e.style.cssText = o.css; if (o.text != null && e.textContent !== o.text) e.textContent = o.text; }
    for (const { el, prop, value } of list) {
      const e = els[el]; if (!e) continue; const o = keep(e), st = e.style;
      if (prop === 'text' && o.text != null) e.textContent = value;
      if (prop === 'size') st.fontSize = `${Math.round(o.size * value * 10) / 10}px`;
      if (prop === 'space') { SIDES.forEach((s, i) => { st[`padding${s}`] = `${Math.round(o.pad[i] ? o.pad[i] * value : Math.max(0, value - 1) * 8)}px`; }); if (o.flow) st.gap = `${Math.round((o.gap || 8) * value)}px`; }
      if (prop === 'corners') st.borderRadius = `${value}px`;
      if (prop === 'color') st.color = value;
      if (prop === 'background') st.background = value;
      if (prop === 'hidden') st.display = value ? 'none' : '';
      if (prop === 'order') {
        const p = e.parentElement; if (!kids.has(p)) kids.set(p, [...p.childNodes]);
        const to = value < 0 ? e.previousElementSibling : e.nextElementSibling;
        if (to) value < 0 ? to.before(e) : to.after(e);
      }
    }
    mark(); if (els[sel]) send({ t: 'pick', d: describe(els[sel]), again: true });
  }

  const rgb = (s) => (s.match(/[\d.]+/g) || []).map(Number);
  const clear = (c) => c.length > 3 && c[3] === 0;
  const light = (c) => { const [r, g, b] = c.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  function behind(e) { for (let p = e; p; p = p.parentElement) { const c = rgb(getComputedStyle(p).backgroundColor); if (c.length && !clear(c)) return c; } return [255, 255, 255]; }
  function contrast(e) { const a = light(rgb(getComputedStyle(e).color)), b = light(behind(e)); return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 10) / 10; }
  const hasText = (e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
  function path(e) { const out = []; for (let p = e; p && p !== document.body && out.length < 5; p = p.parentElement) { const c = p.id ? `#${p.id}` : p.classList[0] ? `.${p.classList[0]}` : ''; const n = [...p.parentElement.children].filter((x) => x.tagName === p.tagName); out.unshift(p.tagName.toLowerCase() + c + (n.length > 1 && !p.id ? `:nth-of-type(${n.indexOf(p) + 1})` : '')); if (p.id) break; } return out.join(' > '); }
  const NAMES = { H1: 'Heading', H2: 'Heading', H3: 'Heading', H4: 'Heading', P: 'Text', SPAN: 'Text', STRONG: 'Text', B: 'Text', LABEL: 'Label', A: 'Link', BUTTON: 'Button', INPUT: 'Field', TEXTAREA: 'Field', SELECT: 'Menu', IMG: 'Picture', SVG: 'Icon', UL: 'List', OL: 'List', LI: 'List row', TABLE: 'Table', TR: 'Table row', NAV: 'Navigation', HEADER: 'Top area', FOOTER: 'Bottom area', ASIDE: 'Side area', FORM: 'Form' };
  function describe(e) {
    const o = keep(e), c = getComputedStyle(e), words = (e.innerText || e.value || e.placeholder || '').replace(/\s+/g, ' ').trim();
    return { el: els.indexOf(e), name: NAMES[e.tagName.toUpperCase()] || 'Area', words: words.slice(0, 120), text: o.text != null && e.tagName !== 'INPUT' ? e.textContent.slice(0, 2000) : null, path: path(e).slice(0, 400), size: Math.round((px(c.fontSize) / (o.size || 1)) * 100) / 100, corners: Math.min(60, Math.round(px(c.borderTopLeftRadius))), color: c.color, background: c.backgroundColor, contrast: hasText(e) ? contrast(e) : null, up: !!e.previousElementSibling, down: !!e.nextElementSibling, around: e.parentElement !== document.body && els.includes(e.parentElement) };
  }
  function palette() {
    const n = new Map(), add = (s, w) => { const c = rgb(s); if (c.length && !clear(c) && (c.length < 4 || c[3] > 0.6)) { const k = `rgb(${c.slice(0, 3).map(Math.round).join(', ')})`; n.set(k, (n.get(k) || 0) + w); } };
    for (const e of [document.body, ...els]) { const c = getComputedStyle(e), r = e.getBoundingClientRect(); add(c.backgroundColor, Math.sqrt(r.width * r.height) / 40); if (hasText(e)) add(c.color, 2); }
    const out = []; // the main colors, without near-duplicates
    for (const [c] of [...n].sort((a, b) => b[1] - a[1])) if (out.length < 7 && out.every((o) => rgb(o).reduce((d, v, i) => d + Math.abs(v - rgb(c)[i]), 0) > 36)) out.push(c);
    return out;
  }

  function mark() {
    if (!EDIT) return; const e = els[sel];
    if (!box) { box = document.createElement('div'); box.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #ffb547;box-shadow:0 0 0 1px #10242b,0 0 14px #ffb54799;border-radius:4px;display:none'; document.documentElement.append(box); }
    const r = e?.getBoundingClientRect(); box.style.display = r?.width ? 'block' : 'none';
    if (r) Object.assign(box.style, { left: `${r.left - 4}px`, top: `${r.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px` });
  }
  const own = (t) => { let e = t.closest?.('*'); while (e && !els.includes(e)) e = e.parentElement; const word = e?.closest('mark,b,i,em,strong,u'); return word && word === e && /^(P|H\d|LI|Q|BUTTON|A)$/.test(e.parentElement.tagName) ? e.parentElement : e; };
  function choose(e) { sel = els.indexOf(e); mark(); if (sel >= 0) send({ t: 'pick', d: describe(e) }); else send({ t: 'none' }); }

  addEventListener('contextmenu', (e) => e.preventDefault());
  if (EDIT) {
    for (const k of ['click', 'submit', 'mousedown', 'pointerdown']) addEventListener(k, (e) => { if (editing?.contains(e.target)) return; e.preventDefault(); e.stopPropagation(); if (k === 'pointerdown') { editing?.blur(); choose(own(e.target)); } }, true);
    addEventListener('dblclick', (e) => {
      const t = own(e.target), i = els.indexOf(t); if (i < 0 || keep(t).text == null || t.tagName === 'INPUT') return;
      editing = t; t.contentEditable = 'true'; t.focus(); getSelection().selectAllChildren(t); send({ t: 'typing', on: true });
      t.addEventListener('blur', () => { const value = t.innerText.trim().slice(0, 2000); t.removeAttribute('contenteditable'); editing = null; send({ t: 'typing', on: false }); send({ t: 'text', d: describe(t), value }); }, { once: true });
    }, true);
    addEventListener('keydown', (e) => { if (!editing) return; if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); editing.blur(); } if (e.key === 'Escape') { editing.textContent = keep(editing).text; editing.blur(); } }, true);
    addEventListener('scroll', mark, true); addEventListener('resize', mark);
  } else {
    const typing = () => send({ t: 'typing', on: !!document.activeElement?.matches('input,textarea,select,[contenteditable]') });
    addEventListener('focusin', typing); addEventListener('focusout', () => setTimeout(typing));
  }
  addEventListener('message', (e) => {
    if (e.source !== parent) return; const m = e.data;
    if (m?.t === 'apply') apply(m.list);
    if (m?.t === 'around' && els[sel]?.parentElement) choose(els[sel].parentElement);
    if (m?.t === 'clear') { sel = -1; mark(); }
  });
  send({ t: 'ready', palette: palette() });
})();
