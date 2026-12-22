// Serves the overlay page and relays one event log between the person and the agent. Loopback only.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { fold, htmlOf, PROPS } from './web/state.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), WEB = path.join(HERE, 'web');
const FILES = { '/': ['index.html', 'text/html; charset=utf-8'], '/holo.css': ['holo.css', 'text/css'], '/holo.js': ['holo.js', 'text/javascript'], '/state.js': ['state.js', 'text/javascript'] };
const MAX_BODY = 4e6, MAX_LOG = 5000, MAX_FRAMES = 200;
const PAGE_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const frameCsp = (script) => `sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; script-src ${script}; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`;

class Bad extends Error {}
const str = (v, max, name) => { if (typeof v !== 'string' || v.length > max) throw new Bad(`${name} must be text of at most ${max} characters`); return v; };
const num = (v, name) => { if (!Number.isFinite(v) || Math.abs(v) > 20000) throw new Bad(`${name} must be a number`); return v; };
const opt = (v, f) => (v == null ? undefined : f(v));
const rect = (r) => ({ x: num(r?.x, 'x'), y: num(r?.y, 'y'), w: Math.max(1, num(r?.w, 'w')), h: Math.max(1, num(r?.h, 'h')) });
const list = (v, max, name) => { if (!Array.isArray(v) || v.length > max) throw new Bad(`${name} must be a list of at most ${max}`); return v; };
const on = (o) => opt(o, () => ({ name: str(o.name ?? '', 60, 'name'), words: str(o.words ?? '', 200, 'words'), path: str(o.path ?? '', 400, 'path') }));

/** Only known events with known fields enter the log. */
export function clean(e) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) throw new Bad('an event must be an object');
  const block = () => str(e.block, 80, 'block'), what = opt(e.what, (v) => str(v, 300, 'what'));
  switch (e?.kind) {
    case 'size': return { kind: 'size', w: num(e.w, 'w'), h: num(e.h, 'h') };
    case 'chat': return { kind: 'chat', text: str(e.text, 8000, 'text'), feel: opt(e.feel, (v) => str(v, 60, 'feel')), block: opt(e.block, block), on: on(e.on), brief: opt(e.brief, (b) => ({ making: str(b.making ?? '', 200, 'making'), who: str(b.who ?? '', 200, 'who'), job: str(b.job ?? '', 500, 'job') })) };
    case 'approve': return { kind: 'approve', target: str(e.target, 200, 'target') };
    case 'undo': return { kind: 'undo', of: num(e.of, 'of') };
    case 'draw': return { kind: 'draw', rect: rect(e.rect), label: str(e.label, 200, 'label'), what };
    case 'edit': return { kind: 'edit', block: block(), rect: rect(e.rect), what };
    case 'delete': return { kind: 'delete', block: block(), what };
    case 'pick': return { kind: 'pick', block: block(), option: num(e.option, 'option'), what };
    case 'tweak': {
      if (!PROPS.includes(e.prop)) throw new Bad(`unknown change "${String(e.prop).slice(0, 40)}"`);
      const value = typeof e.value === 'string' ? str(e.value, 2000, 'value') : typeof e.value === 'boolean' ? e.value : num(e.value, 'value');
      return { kind: 'tweak', block: block(), el: num(e.el, 'el'), prop: e.prop, value, on: on(e.on), what };
    }
    case 'agent': return {
      kind: 'agent', say: opt(e.say, (v) => str(v, 8000, 'say')), target: opt(e.target, (v) => str(v, 200, 'target')),
      remove: opt(e.remove, (v) => list(v, 100, 'remove').map((x) => str(x, 80, 'id'))),
      blocks: opt(e.blocks, (v) => list(v, 60, 'blocks').map((n) => JSON.parse(JSON.stringify({
        id: str(n.id, 80, 'id'), name: opt(n.name, (x) => str(x, 80, 'name')), html: opt(n.html, (x) => str(x, MAX_BODY, 'html')),
        options: opt(n.options, (o) => list(o, 6, 'options').map((x) => ({ name: str(x.name, 60, 'option name'), html: str(x.html, MAX_BODY, 'html') }))),
        ...Object.fromEntries(['x', 'y', 'w', 'h'].filter((k) => n[k] != null).map((k) => [k, num(n[k], k)])),
      })))),
    };
    default: throw new Bad('unknown event');
  }
}

export async function serve({ out = path.resolve('omni-out/holo'), target = '', onClose = () => {} } = {}) {
  const token = crypto.randomBytes(24).toString('hex'), log = [], pages = new Set(), waiters = new Set(), frames = new Map();
  const inspector = fs.readFileSync(path.join(WEB, 'inspect.js'), 'utf8');
  let read = 0, busy = false, closing = false, host = '';
  const send = (m) => pages.forEach((r) => r.write(`data: ${JSON.stringify(m)}\n\n`));
  const presence = () => send({ presence: busy ? 'working' : waiters.size ? 'listening' : 'away' });
  const same = (t) => typeof t === 'string' && Buffer.byteLength(t) === token.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(token));
  function flush() {
    const news = log.slice(read);
    if (!waiters.size || !(closing || news.some((e) => e.kind === 'chat' || e.kind === 'approve'))) return;
    const now = [...fold(log).blocks.values()].map(({ html, options, ...b }) => ({ ...b, options: options?.map((o) => o.name) }));
    const body = JSON.stringify({ closed: closing || undefined, news: news.filter((e) => e.kind !== 'agent'), now }, null, 1);
    read = log.length; busy = !closing; waiters.forEach((r) => r.end(body)); waiters.clear(); presence();
  }
  function add(e) {
    if (log.length >= MAX_LOG) throw new Bad('this session is full, start a new one');
    const full = { ...clean(e), id: log.length + 1, at: new Date().toISOString() }; log.push(full);
    if (full.kind === 'agent') busy = false;
    if (full.kind === 'approve') { fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'approved.json'), JSON.stringify({ target: full.target, at: full.at, blocks: [...fold(log).blocks.values()].map((b) => ({ ...b, html: htmlOf(b), options: undefined })) }, null, 1), { mode: 0o600 }); }
    send({ add: full }); presence(); flush(); return full.id;
  }
  if (target) log.push({ kind: 'agent', target, id: 1, at: new Date().toISOString() });
  const json = (r, code, o) => r.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(o));
  const bodyOf = async (q) => { const parts = []; let n = 0; for await (const c of q) if ((n += c.length) <= MAX_BODY) parts.push(c); if (n > MAX_BODY) throw new Bad('too large'); try { return JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'); } catch { throw new Bad('not valid JSON'); } };

  async function handle(q, r) {
    r.setHeader('x-content-type-options', 'nosniff'); r.setHeader('referrer-policy', 'no-referrer');
    if (q.headers.host !== host) return json(r, 403, { error: 'wrong host' });
    const u = new URL(q.url, `http://${host}`), file = FILES[u.pathname];
    if (file && q.method === 'GET') return r.writeHead(200, { 'content-type': file[1], 'cache-control': 'no-store', 'content-security-policy': PAGE_CSP }).end(fs.readFileSync(path.join(WEB, file[0])));
    if (u.pathname.startsWith('/f/') && q.method === 'GET') { // a design frame: random one-time address, no token inside
      const f = frames.get(u.pathname.slice(3)); if (!f) return json(r, 404, { error: 'no such frame' });
      const nonce = crypto.randomBytes(16).toString('base64');
      const tail = `<script nonce="${nonce}">${inspector.replace('__EDIT__', String(!f.live))}</script>`;
      return r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': frameCsp(f.live ? "'unsafe-inline'" : `'nonce-${nonce}'`) }).end(`<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}html,body{margin:0;min-height:100%;font:16px/1.5 system-ui,sans-serif}</style>${f.html}${tail}`);
    }
    if (!u.pathname.startsWith('/api/')) return json(r, 404, { error: 'not found' });
    const act = u.pathname.slice(5);
    if (!same(act === 'stream' ? u.searchParams.get('t') : q.headers['x-holo'])) return json(r, 403, { error: 'bad token' });
    if (act === 'stream') { r.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }); r.write(`data: ${JSON.stringify({ log })}\n\n`); pages.add(r); presence(); q.on('close', () => pages.delete(r)); return; }
    if (act === 'log') return json(r, 200, log);
    if (act === 'wait') { waiters.add(r); busy = false; q.on('close', () => { waiters.delete(r); presence(); }); r.writeHead(200, { 'content-type': 'application/json' }); presence(); flush(); return; }
    if (q.method !== 'POST') return json(r, 405, { error: 'use POST' });
    if (act === 'add') return json(r, 200, { id: add(await bodyOf(q)) });
    if (act === 'stop') { json(r, 200, { stopped: true }); setTimeout(close, 50); return; }
    if (act === 'frame') {
      const { block, live } = await bodyOf(q), b = fold(log).blocks.get(block); if (!b) return json(r, 404, { error: 'no such piece' });
      const id = crypto.randomBytes(18).toString('hex'); frames.set(id, { html: htmlOf(b), live: live === true });
      if (frames.size > MAX_FRAMES) frames.delete(frames.keys().next().value);
      return json(r, 200, { src: `/f/${id}` });
    }
    return json(r, 404, { error: 'not found' });
  }
  const server = http.createServer((q, r) => handle(q, r).catch((e) => { if (r.headersSent) return r.end(); json(r, e instanceof Bad ? 400 : 500, { error: e instanceof Bad ? e.message : 'internal error' }); }));
  function close() { if (closing) return; closing = true; flush(); pages.forEach((r) => r.end()); server.close(); setTimeout(() => server.closeAllConnections?.(), 200).unref(); onClose(); }
  await new Promise((ok, no) => server.once('error', no).listen(0, '127.0.0.1', ok));
  const port = server.address().port; host = `127.0.0.1:${port}`;
  return { port, token, url: `http://${host}/#${token}`, close, add, log };
}

/** Where a running overlay keeps its address and token. Private to this user. */
export function runFile() {
  const dir = path.join(process.env.XDG_RUNTIME_DIR || path.join(process.env.HOME, '.cache'), 'ui-max-holo');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.chmodSync(dir, 0o700);
  return path.join(dir, 'run.json');
}
const save = (o) => { const f = runFile(), t = `${f}.${process.pid}`; fs.writeFileSync(t, JSON.stringify(o), { mode: 0o600 }); fs.renameSync(t, f); };

/** The background process: the server, with the overlay window as its child. Either one ending ends both. */
async function main() {
  const { HOLO_OUT, HOLO_TARGET, HOLO_MINUTES = '30' } = process.env; let child, up = false, tail = '';
  const s = await serve({ out: HOLO_OUT || undefined, target: HOLO_TARGET || '', onClose: () => { child?.kill(); fs.rmSync(runFile(), { force: true }); const home = path.dirname(runFile()); for (const d of fs.readdirSync(home)) if (d.startsWith('see-')) fs.rmSync(path.join(home, d), { recursive: true, force: true }); setTimeout(() => process.exit(0), 300); } });
  const root = path.join(process.env.HOME, '.local/share/ui-max/gi'), env = { ...process.env, HOLO_URL: s.url, HOLO_MINUTES, GDK_BACKEND: 'wayland', WEBKIT_DISABLE_DMABUF_RENDERER: '1' };
  if (fs.existsSync(root)) { // optional: libraries unpacked without sudo
    const lib = path.join(root, 'usr/lib', { x64: 'x86_64-linux-gnu', arm64: 'aarch64-linux-gnu' }[process.arch] || '');
    env.LD_LIBRARY_PATH = [lib, env.LD_LIBRARY_PATH].filter(Boolean).join(':'); env.GI_TYPELIB_PATH = [path.join(lib, 'girepository-1.0'), env.GI_TYPELIB_PATH].filter(Boolean).join(':'); env.HOLO_GI_ROOT = root;
  }
  child = spawn('/usr/bin/python3', [path.join(HERE, 'overlay.py')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stderr.on('data', (d) => { tail = (tail + d).slice(-1500); });
  child.stdout.on('data', (d) => { if (!up && String(d).includes('up') && (up = true)) save({ status: 'up', port: s.port, token: s.token, pid: process.pid }); });
  let over = false; const ended = (code) => { if (over) return; over = true; s.close(); if (code && !up) save({ status: 'failed', error: tail.trim().split('\n').at(-1) || `the window stopped with code ${code}` }); };
  child.on('error', (e) => { tail = e.message; ended(1); }); // no python3
  child.on('exit', (code) => setTimeout(ended, 100, code ?? 1)); // not 'close': a stuck browser process can hold the pipes open
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, s.close);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
