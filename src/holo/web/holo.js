import { fold, UNDOABLE } from './state.js';

const TOKEN = location.hash.slice(1), $ = (s) => document.querySelector(s), body = document.body, stage = $('#stage'), rub = $('#rub'), root = $('#blocks');
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const FEELS = ['Hard to read', 'Too cramped', 'Too busy', 'Too plain', 'Does not stand out', 'I do not get it'];
let log = [], S = fold([]), mode = 'edit', sel = null, pick = null, drag = null, box = null, beat = 0, quit = false, frameTyping = false, palettes = {}, lost = 0;

const api = async (act, data) => { const r = await fetch(`/api/${act}`, { method: 'POST', headers: { 'x-holo': TOKEN }, body: JSON.stringify(data) }); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'no answer'); return r.json(); };
const post = (e) => api('add', e).catch((x) => status('away', `Not saved: ${x.message}`));
const status = (s, text) => { $('#lamp').dataset.s = s; $('#st').textContent = text; };

/* The window only takes clicks where these boxes are. It reads them from the title. */
const area = (n, m) => { const r = n.getBoundingClientRect(); return r.width ? [r.left - m, r.top - m, r.width + 2 * m, r.height + 2 * m].map(Math.round) : null; };
function tell() {
  const typing = frameTyping || !!document.activeElement?.matches('textarea,input:not([type=range])');
  const r = mode === 'draw' || drag ? [[0, 0, innerWidth, innerHeight]] : [...[...document.querySelectorAll('.ui')].map((n) => area(n, 6)), ...(mode === 'off' || body.classList.contains('bare') ? [] : [...document.querySelectorAll('.b')].map((n) => area(n, 14)).concat([...document.querySelectorAll('.tab')].map((n) => area(n, 2))))].filter(Boolean);
  document.title = JSON.stringify({ r, k: mode !== 'off' && (typing || sel) ? 1 : 0, q: quit ? 1 : 0, n: beat });
}
setInterval(() => { beat++; if (lost && Date.now() - lost > 15000) quit = true; tell(); }, 1000);
new ResizeObserver(tell).observe($('#side')); new ResizeObserver(tell).observe($('#dock'));

/* ---- pieces ---- */
const place = (n, r) => Object.assign(n.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
const frameOf = (id) => root.querySelector(`[data-id="${CSS.escape(id)}"] iframe`);
const toFrame = (id, m) => frameOf(id)?.contentWindow?.postMessage(m, '*');
const tweaksOf = (id, extra) => toFrame(id, { t: 'apply', list: [...(S.blocks.get(id)?.tweaks || []), ...(extra ? [extra] : [])] });

function draw(b) {
  let n = root.querySelector(`[data-id="${CSS.escape(b.id)}"]`);
  if (!n) {
    n = el('div', { className: 'b' }); n.dataset.id = b.id;
    if (b.label != null && b.html == null && !b.options) { n.classList.add('sketch'); n.append(el('span', { textContent: b.label })); }
    else { const f = el('iframe', { title: b.name || b.id }); f.setAttribute('sandbox', 'allow-scripts'); n.append(f); }
    n.append(el('div', { className: 'tab' }), ...['e', 's', 'c'].map((k) => el('i', { className: `h ${k}` }))); root.append(n);
  }
  let f = n.querySelector('iframe'); const key = `${b.v}/${b.pick}/${mode === 'try'}`;
  if (f?.dataset.key && f.dataset.key !== key) { // a new frame, not a reload: a script can cancel a reload and live on
    const next = f.cloneNode(); next.removeAttribute('src'); delete next.dataset.key; f.replaceWith(next); f = next; if (sel === b.id) frameTyping = false;
  }
  if (f && f.dataset.key !== key) {
    if (f.dataset.v !== String(b.v)) { n.classList.remove('fresh'); void n.offsetWidth; n.classList.add('fresh'); }
    f.dataset.key = key; f.dataset.v = b.v; if (pick && sel === b.id) pick = null;
    api('frame', { block: b.id, live: mode === 'try' }).then(({ src }) => { if (f.dataset.key === key) f.src = src; }).catch(() => status('away', 'That piece could not be drawn.'));
  } else if (f) tweaksOf(b.id);
  const tab = n.querySelector('.tab'); tab.replaceChildren(el('b', { textContent: b.name || b.label || b.id }));
  tab.classList.toggle('in', b.y < 46);
  (b.options || []).forEach((o, i) => { const k = el('button', { type: 'button', textContent: o.name, onclick: () => post({ kind: 'pick', block: b.id, option: i, what: `Switched to “${o.name}”` }) }); k.setAttribute('aria-pressed', i === b.pick); tab.append(k); });
  if (!drag) place(n, b); n.style.opacity = $('#op').value / 100; n.classList.toggle('on', sel === b.id && mode === 'edit');
}

function render() {
  S = fold(log); if (sel && !S.blocks.has(sel)) { sel = null; pick = null; }
  for (const n of [...root.children]) if (!S.blocks.has(n.dataset.id)) n.remove();
  for (const b of S.blocks.values()) draw(b);
  body.className = `${mode}${drag ? ' busy' : ''}${body.classList.contains('bare') ? ' bare' : ''}`;
  $('#undo').disabled = !S.live.some((e) => UNDOABLE.includes(e.kind) && e.kind !== 'agent' || e.blocks || e.remove);
  $('#ok').disabled = $('#orig').disabled = !S.blocks.size; $('#ok').textContent = S.target ? `Build this in ${S.target}` : 'Build this';
  const m = $('#msgs'); m.replaceChildren();
  for (const e of log) {
    const text = e.kind === 'chat' ? e.text : e.kind === 'agent' ? e.say : e.kind === 'approve' ? `Build this in ${e.target}.` : e.what;
    if (text) m.append(el('p', { className: ['chat', 'approve'].includes(e.kind) ? 'me' : e.kind === 'agent' ? '' : 'did', textContent: text + (S.gone.has(e.id) ? ' (undone)' : '') }));
  }
  m.scrollTop = m.scrollHeight; brief(); panel(); tell();
}

/* ---- the panel for whatever was clicked ---- */
const about = () => pick && { name: pick.name, words: pick.words, path: pick.path };
const short = () => `${pick.name.toLowerCase()}${pick.words ? ` “${pick.words.slice(0, 28)}${pick.words.length > 28 ? '…' : ''}”` : ''}`;
const change = (prop, value, what) => post({ kind: 'tweak', block: sel, el: pick.el, prop, value, on: about(), what });
function slider(name, prop, now, [min, max, step], show) {
  const out = el('output', { textContent: show(now) }), i = el('input', { type: 'range', min, max, step, value: now });
  i.setAttribute('aria-label', name); i.dataset.p = prop;
  i.oninput = () => { out.textContent = show(+i.value); tweaksOf(sel, { el: pick.el, prop, value: +i.value }); };
  i.onchange = () => change(prop, +i.value, `${name} of ${short()}: ${show(+i.value)}`);
  return el('label', { className: 'ctl' }, el('span', { textContent: name }), i, out);
}
function swatches(name, prop, now) {
  const w = el('div', { className: 'sw' });
  for (const c of palettes[sel] || []) { const k = el('button', { type: 'button', title: c, onclick: () => change(prop, c, `${name} of ${short()} changed`) }); k.style.background = c; k.setAttribute('aria-pressed', c === now); k.setAttribute('aria-label', `${name} ${c}`); w.append(k); }
  return el('div', { className: 'ctl' }, el('span', { textContent: name }), w);
}
const last = (prop, base) => S.blocks.get(sel)?.tweaks.filter((t) => t.el === pick.el && t.prop === prop).at(-1)?.value ?? base;
function feels() {
  const w = el('div', { className: 'chips' });
  for (const f of FEELS) w.append(el('button', { type: 'button', className: 'key', textContent: f, onclick: () => post({ kind: 'chat', text: pick ? `${f}: the ${short()}` : `${f}: ${S.blocks.get(sel).name || sel}`, feel: f, block: sel, on: about() || undefined }) }));
  return [el('h3', { textContent: 'What feels wrong?' }), w];
}
function panel() {
  const p = $('#adjust'), b = S.blocks.get(sel); p.hidden = !b || mode !== 'edit'; if (p.hidden) return;
  if (p.contains(document.activeElement) && document.activeElement.matches('input') && drag !== 0 && p.dataset.of === `${sel}/${pick?.el}` && document.activeElement.matches(':active')) return;
  const held = p.dataset.of === `${sel}/${pick?.el}` && document.activeElement?.dataset?.p; p.dataset.of = `${sel}/${pick?.el}`;
  const kill = el('button', { type: 'button', className: 'key', textContent: 'Remove', onclick: () => { if (pick) change('hidden', true, `Removed ${short()}`); else post({ kind: 'delete', block: sel, what: `Removed “${b.name || b.label || sel}”` }); pick = null; toFrame(sel, { t: 'clear' }); } });
  if (!pick) { p.replaceChildren(el('div', { className: 'top' }, el('h2', { textContent: b.name || b.label || b.id }), kill), el('p', { className: 'q', textContent: b.label != null && !b.html ? 'Claude will design something for this spot.' : 'Click anything inside to change it. Double-click words to retype them.' }), ...(b.label != null && !b.html ? [] : feels())); return; }
  const kids = [el('div', { className: 'top' }, el('h2', { textContent: `${pick.name}${pick.words ? `: ${pick.words.slice(0, 60)}` : ''}` }), kill)];
  if (pick.text != null) { const i = el('input', { value: pick.text, maxLength: 2000 }); i.setAttribute('aria-label', 'Words'); i.dataset.p = 'text'; i.onchange = () => change('text', i.value, `Retyped ${short()}`); i.onkeydown = (e) => { if (e.key === 'Enter') i.blur(); }; kids.push(i); }
  if (pick.contrast && pick.contrast < 4.5) kids.push(el('p', { className: 'warn', textContent: `Hard to read here: contrast ${pick.contrast}, and it needs 4.5. Pick a color further from the background.` }));
  kids.push(slider('Size', 'size', last('size', 1), [0.6, 2.5, 0.05], (v) => `${Math.round(v * 100)}%`), slider('Space', 'space', last('space', 1), [0, 3, 0.1], (v) => `${Math.round(v * 100)}%`), slider('Corners', 'corners', last('corners', pick.corners), [0, 40, 1], (v) => `${v}`), swatches('Words', 'color', pick.color), swatches('Behind', 'background', pick.background));
  const move = (v, t, ok) => { const k = el('button', { type: 'button', className: 'key', textContent: t, disabled: !ok, onclick: () => change('order', v, `${t}: ${short()}`) }); return k; };
  const around = el('button', { type: 'button', className: 'key', textContent: 'Select what holds it', disabled: !pick.around, onclick: () => toFrame(sel, { t: 'around' }) });
  kids.push(el('h3', { textContent: 'Place' }), el('div', { className: 'chips' }, move(-1, 'Earlier', pick.up), move(1, 'Later', pick.down), around), ...feels());
  p.replaceChildren(...kids); if (held) p.querySelector(`[data-p="${held}"]`)?.focus();
}

addEventListener('message', (e) => { // from a design frame, which is untrusted: check who sent it and every field
  const n = [...root.children].find((x) => x.querySelector('iframe')?.contentWindow === e.source), m = e.data; if (!n || typeof m !== 'object' || !m) return;
  const id = n.dataset.id, s = (v, max) => String(v ?? '').slice(0, max), i = (v) => (Number.isFinite(v) ? v : 0), rgb = (v) => (/^rgba?\([\d., /%]+\)$/.test(v) ? v : 'transparent');
  const read = (d) => ({ el: i(d?.el), name: s(d?.name, 40), words: s(d?.words, 120), text: typeof d?.text === 'string' ? s(d.text, 2000) : null, path: s(d?.path, 400), corners: i(d?.corners), color: rgb(d?.color), background: rgb(d?.background), contrast: i(d?.contrast), up: !!d?.up, down: !!d?.down, around: !!d?.around });
  if (m.t === 'ready') { palettes[id] = (Array.isArray(m.palette) ? m.palette : []).slice(0, 10).map(rgb); tweaksOf(id); if (sel === id) panel(); }
  if (m.t === 'typing') { frameTyping = !!m.on; tell(); }
  if (mode !== 'edit') return;
  if (m.t === 'pick') { if (m.again && (sel !== id || pick?.el !== i(m.d?.el))) return; if (sel && sel !== id) toFrame(sel, { t: 'clear' }); if (!m.again) document.activeElement?.blur?.(); sel = id; pick = read(m.d); m.again ? panel() : render(); }
  if (m.t === 'none') { if (sel && sel !== id) toFrame(sel, { t: 'clear' }); sel = id; pick = null; render(); }
  if (m.t === 'text' && sel === id) { pick = read(m.d); const was = last('text', null); if (s(m.value, 2000) !== was) change('text', s(m.value, 2000), `Retyped ${short()}`); }
});

/* ---- moving, resizing, drawing ---- */
function snap(id, r) {
  const xs = [innerWidth / 2], ys = [innerHeight / 2]; for (const b of S.blocks.values()) if (b.id !== id) { xs.push(b.x, b.x + b.w, b.x + b.w / 2); ys.push(b.y, b.y + b.h, b.y + b.h / 2); }
  const near = (at, list) => { for (const a of at) for (const l of list) if (Math.abs(a - l) <= 7) return { by: l - a, line: l }; return null; };
  const h = near([r.x, r.x + r.w, r.x + r.w / 2], xs), v = near([r.y, r.y + r.h, r.y + r.h / 2], ys);
  Object.assign($('#gx').style, { display: h ? 'block' : 'none', left: `${h?.line}px` }); Object.assign($('#gy').style, { display: v ? 'block' : 'none', top: `${v?.line}px` });
  return { ...r, x: Math.round(r.x + (h?.by || 0)), y: Math.round(r.y + (v?.by || 0)) };
}
const noGuides = () => { $('#gx').style.display = $('#gy').style.display = 'none'; };
stage.onpointerdown = (e) => {
  closeAsk(); if (e.target.closest('.tab button')) return;
  if (mode === 'draw') { drag = { t: 'draw', x: e.clientX, y: e.clientY }; stage.setPointerCapture(e.pointerId); return; }
  const n = e.target.closest('.b'); if (!n || mode !== 'edit') return;
  if (sel && sel !== n.dataset.id) toFrame(sel, { t: 'clear' }); document.activeElement?.blur(); toFrame(n.dataset.id, { t: 'clear' }); sel = n.dataset.id; pick = null;
  const c = e.target.classList, b = S.blocks.get(sel); drag = { n, t: c.contains('h') ? c[1] : 'm', x: e.clientX, y: e.clientY, r: { x: b.x, y: b.y, w: b.w, h: b.h } };
  stage.setPointerCapture(e.pointerId); render();
};
stage.onpointermove = (e) => {
  if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y, r = drag.r;
  if (drag.t === 'draw') { rub.style.display = 'block'; place(rub, { x: Math.min(drag.x, e.clientX), y: Math.min(drag.y, e.clientY), w: Math.abs(dx), h: Math.abs(dy) }); return; }
  if (!drag.to && Math.hypot(dx, dy) < 4) return;
  drag.to = drag.t === 'm' ? snap(sel, { ...r, x: r.x + dx, y: r.y + dy }) : { ...r, w: drag.t === 's' ? r.w : Math.max(40, Math.round(r.w + dx)), h: drag.t === 'e' ? r.h : Math.max(28, Math.round(r.h + dy)) };
  place(drag.n, drag.to);
};
stage.onpointerup = stage.onpointercancel = (e) => {
  const d = drag; drag = null; noGuides(); if (!d) return;
  if (d.t === 'draw') { if (Math.abs(e.clientX - d.x) < 14 || Math.abs(e.clientY - d.y) < 14) { rub.style.display = 'none'; return; } const r = rub.getBoundingClientRect(); box = { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; openAsk('What goes here?', 'Add', box, (label) => { post({ kind: 'draw', rect: box, label, what: `Drew “${label}”` }); setMode('edit'); }); return; }
  if (d.to) { const b = S.blocks.get(sel), nm = b.name || b.label || b.id; post({ kind: 'edit', block: sel, rect: d.to, what: d.t === 'm' ? `Moved “${nm}”` : `Resized “${nm}” to ${d.to.w} × ${d.to.h}` }); }
  body.classList.remove('busy'); tell();
};
let asked = null;
function openAsk(q, go, at, then) { asked = then; const a = $('#ask'); $('#asklab').textContent = q; a.querySelector('button').textContent = go; a.hidden = false; a.style.left = `${Math.max(8, Math.min(at.x, innerWidth - 350))}px`; a.style.top = `${Math.max(8, Math.min(at.y + at.h + 10, innerHeight - 110))}px`; $('#askin').value = ''; $('#askin').focus(); tell(); }
function closeAsk() { $('#ask').hidden = true; rub.style.display = 'none'; asked = null; }
$('#ask').onsubmit = (e) => { e.preventDefault(); const v = $('#askin').value.trim(), f = asked; if (!v) return; $('#askin').blur(); closeAsk(); f(v); };

/* ---- tools ---- */
function setMode(m) { mode = m; frameTyping = false; if (m !== 'edit') { if (sel) toFrame(sel, { t: 'clear' }); sel = pick = null; } document.querySelectorAll('[data-m]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.m === m)); closeAsk(); render(); }
document.querySelectorAll('[data-m]').forEach((b) => { b.onclick = () => setMode(b.dataset.m); });
$('#op').oninput = (e) => root.querySelectorAll('.b').forEach((b) => { b.style.opacity = e.target.value / 100; });
$('#undo').onclick = () => { const e = S.live.filter((x) => UNDOABLE.includes(x.kind) && (x.kind !== 'agent' || x.blocks || x.remove)).at(-1); if (e) post({ kind: 'undo', of: e.id }); };
const bare = (on) => { body.classList.toggle('bare', on); $('#orig').classList.toggle('held', on); tell(); };
$('#orig').onpointerdown = (e) => { $('#orig').setPointerCapture(e.pointerId); bare(true); }; $('#orig').onpointerup = $('#orig').onpointercancel = $('#orig').onblur = () => bare(false);
$('#orig').onkeydown = (e) => { if (e.key === ' ' || e.key === 'Enter') bare(true); }; $('#orig').onkeyup = () => bare(false);
$('#ok').onclick = () => { const r = $('#ok').getBoundingClientRect(), go = (target) => post({ kind: 'approve', target }); if (S.target) go(S.target); else openAsk('Which project should it go into?', 'Build', { x: r.left, y: r.top - 120, h: 0 }, go); };
$('#x').onclick = () => { quit = true; tell(); };
$('#say').onsubmit = (e) => { e.preventDefault(); const t = $('#msg'), text = t.value.trim(); if (!text) return; post({ kind: 'chat', text, block: sel || undefined, on: about() || undefined }); t.value = ''; };
$('#msg').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#say').requestSubmit(); } };
for (const [id, grip] of [['#dock', '#dock'], ['#side', '#lamp']]) {
  const u = $(id); let g = null;
  u.addEventListener('pointerdown', (e) => { if (!e.target.closest(grip) || e.target.closest('button,input,label,.bank')) return; const r = u.getBoundingClientRect(); g = { x: e.clientX - r.left, y: e.clientY - r.top }; u.setPointerCapture(e.pointerId); });
  u.addEventListener('pointermove', (e) => { if (g) Object.assign(u.style, { transform: 'none', right: 'auto', bottom: 'auto', left: `${Math.max(0, Math.min(innerWidth - u.offsetWidth, e.clientX - g.x))}px`, top: `${Math.max(0, Math.min(innerHeight - u.offsetHeight, e.clientY - g.y))}px` }); });
  for (const k of ['pointerup', 'pointercancel']) u.addEventListener(k, () => { if (g) { g = null; tell(); } });
}
addEventListener('contextmenu', (e) => e.preventDefault()); addEventListener('focusin', tell); addEventListener('focusout', () => setTimeout(tell));
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { document.activeElement?.blur(); if (!$('#ask').hidden) closeAsk(); else setMode('off'); return; }
  if (!sel || document.activeElement?.matches('textarea,input,button')) return;
  const b = S.blocks.get(sel), by = e.shiftKey ? 10 : 1, d = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[e.key];
  if (d) { e.preventDefault(); post({ kind: 'edit', block: sel, rect: { x: b.x + d[0], y: b.y + d[1], w: b.w, h: b.h } }); }
  if (e.key === 'Delete') $('#adjust .top button')?.click();
});

/* ---- three plain questions on an empty overlay ---- */
const Q = { making: ['What are we making?', ['A better version of what is on screen', 'A page', 'An app screen', 'A dashboard']], who: ['Who is it for?', ['Just me', 'My team', 'Customers', 'Anyone']] }, A = {};
function brief() {
  const f = $('#brief'); f.hidden = S.blocks.size > 0 || log.some((e) => e.kind === 'chat') || mode === 'draw'; if (f.hidden || f.childElementCount) return;
  for (const [k, [q, list]] of Object.entries(Q)) { const c = el('div', { className: 'chips' }); c.setAttribute('role', 'group'); c.setAttribute('aria-label', q); for (const o of list) { const b = el('button', { type: 'button', className: 'key', textContent: o, onclick: () => { A[k] = o; c.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b)); } }); b.setAttribute('aria-pressed', 'false'); c.append(b); } f.append(el('h3', { textContent: q }), c); }
  const job = el('input', { id: 'job', maxLength: 500, placeholder: 'For example: find a quote fast', autocomplete: 'off' }), lab = el('label', { htmlFor: 'job' }, el('h3', { textContent: 'What must they get done first?' }));
  f.append(lab, job, el('h3'), el('button', { className: 'key lit', textContent: 'Ask Claude for a design' }));
  f.onsubmit = (e) => { e.preventDefault(); const b = { making: A.making || '', who: A.who || '', job: job.value.trim() }; if (!b.job) { job.focus(); return; } post({ kind: 'chat', text: `${b.making || 'Something new'}, for ${(b.who || 'anyone').toLowerCase()}. First job: ${b.job}`, brief: b }); };
}

const size = () => post({ kind: 'size', w: innerWidth, h: innerHeight });
const es = new EventSource(`/api/stream?t=${TOKEN}`);
es.onopen = () => { if (lost || !log.length) size(); lost = 0; }; es.onerror = () => { lost ||= Date.now(); status('away', 'Disconnected. Trying again…'); };
es.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.presence) return status(d.presence, { listening: 'Claude is listening', working: 'Claude is designing…', away: 'Claude is away. Your changes are kept.' }[d.presence]);
  if (d.log) log = d.log; if (d.add) log.push(d.add); render();
};
let wide; addEventListener('resize', () => { clearTimeout(wide); wide = setTimeout(size, 200); }); render();
