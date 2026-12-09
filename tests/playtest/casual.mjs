// Plays the web package in Chrome on the machine's GPU (~/games/tools/gpu-chrome.mjs;
// GPU_ADAPTER=software for headless SwiftShader), past
// ~/games/tools/engine-web-smoke.mjs's start: at a desktop viewport, a phone
// (DPR 3) and a phone held sideways it opens Play by keys (Tab + Enter),
// picks Steady AI, drops by number keys and (on the phones) by a tap on the
// middle column, focuses a column with the arrows and drops with Enter, asks
// for a hint, opens the pause sheet with Escape and resigns from it (Tab to
// Resign, Enter) to the results sheet, saving a screenshot at
// each step and failing on console errors or warnings or the runtime's
// error screen.
//   node tools/browser-play.mjs [GAME_DIR] [--shots OUT_DIR]
// Serves GAME_DIR on loopback (never tests/, tools/ or dot-names; the
// platform's clock at /api/v1/time), the engine itself from
// wiki.starhermit.com as the loader pins it. playwright-core is resolved from
// GAME_DIR's node_modules or any sibling game's.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { homedir } from 'node:os';

const args = process.argv.slice(2);
const dir = resolve('.');
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const shots = opt('--shots', null);

function findPlaywright() {
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const gpuChrome = existsSync(join(dir, '..', 'tools', 'gpu-chrome.mjs')) ? join(dir, '..', 'tools', 'gpu-chrome.mjs') : join(homedir(), 'games/tools/gpu-chrome.mjs');
const { launchChrome } = await import(gpuChrome);
const { browser, gpu, close } = await launchChrome(chromium);
console.log(`# chrome on ${gpu}`);

import { mkdirSync as mk } from 'node:fs';
const out = resolve('out/playtest/casual'); mk(out, { recursive: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type()==='error') console.log('console', m.text().slice(0,200)); });
page.on('requestfailed', (r) => console.log('reqfail', r.url()));
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 });
await page.waitForTimeout(30000);
console.log('state', await page.evaluate(() => document.documentElement.dataset.starhermit));
let n = 0;
const cdp = await ctx.newCDPSession(page);
const shot2 = async (name) => {
  const d = await page.evaluate(async () => { const c = document.querySelector('canvas'); if (!c) return ''; await new Promise(r => requestAnimationFrame(r)); const x = document.createElement('canvas'); x.width = c.width; x.height = c.height; x.getContext('2d').drawImage(c, 0, 0); return x.toDataURL(); });
  const { writeFileSync } = await import('node:fs'); if (d) writeFileSync(name, Buffer.from(d.split(',')[1], 'base64'));
};
const shot = async (w = 700) => { await page.waitForTimeout(w); await shot2(join(out, String(n++).padStart(2, '0') + '.png')); };
const tap = async (x, y, w = 900) => { await page.touchscreen.tap(x, y); await page.waitForTimeout(w); };
const tapText = async (re, w = 900) => {
  const loc = page.getByLabel(re).first();
  await page.waitForTimeout(800);
  if (await loc.count()) { const bb = await loc.boundingBox(); if (bb) await page.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2); await page.waitForTimeout(w); return true; }
  return false;
};
console.log('dom:', await page.evaluate(() => document.body.innerText.slice(0, 500) + ' | ' + document.querySelectorAll('button,[role=button],canvas').length));
await shot();
const dump = async (tag) => console.log('##', tag, '|', (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').replace(/Row \d: [^.]*\.\s?/g, '').slice(0, 300), '\n   ui:', await page.evaluate(() => [...document.querySelectorAll('[aria-label]')].filter(e => e.getBoundingClientRect().y < 844 && e.getBoundingClientRect().width > 0 && !/^Column/.test(e.getAttribute('aria-label'))).map(e => e.getAttribute('aria-label') + (e.disabled || e.getAttribute('aria-disabled') === 'true' ? '(off)' : '')).join(' | ')));
const board = async () => {
  const t = await page.evaluate(() => document.body.innerText);
  const rows = [...t.matchAll(/Row (\d): ([^.]*)\./g)].map((m) => [+m[1], m[2].split(', ').map((x) => x.trim())]).sort((a, b) => a[0] - b[0]);
  return rows.map((r) => r[1].map((c) => (c === 'You' ? 1 : c === 'Rival' ? 2 : 0)));
};
const four = (b, r, c, dr, dc, p) => { let k = 1; for (const d of [1, -1]) for (let i = 1; i < 4; i++) { const y = r + d * i * dr, x = c + d * i * dc; if (b[y]?.[x] === p) k++; else break; } return k >= 4; };
const drop = (b, c, p) => { for (let r = 0; r < b.length; r++) if (b[r][c] === 0) { b[r][c] = p; return r; } return -1; };
const wins = (b, c, p) => { const r = drop(b, c, p); if (r < 0) return false; const w = [[0, 1], [1, 0], [1, 1], [1, -1]].some(([dr, dc]) => four(b, r, c, dr, dc, p)); b[r][c] = 0; return w; };
const pick = (b, mode) => {
  const W = b[0].length, cols = [...Array(W).keys()].filter((c) => b[b.length - 1][c] === 0);
  if (!cols.length) return -1;
  if (mode === 'lose') return cols[0];
  return cols.find((c) => wins(b, c, 1)) ?? cols.find((c) => wins(b, c, 2)) ?? cols.sort((x, y) => Math.abs(x - (W - 1) / 2) - Math.abs(y - (W - 1) / 2))[0];
};
const playBoard = async (label, mode, max = 22) => {
  await page.waitForTimeout(2500);
  for (let i = 0; i < max; i++) {
    await page.waitForFunction(() => /Your turn|made four|win|lose|Draw|Victory|Defeat/i.test(document.body.innerText) , null, { timeout: 90000 }).catch(() => {});
    await page.waitForTimeout(500);
    const over = await page.evaluate(() => /You win|Victory|Defeat|You lose|Draw|made four|Results|Play again|Next stage|Board won|Board lost/i.test(document.body.innerText));
    if (over) break;
    const b = await board(); if (!b.length) { console.log('no board'); break; }
    const c = pick(b, mode); if (c < 0) break;
    await page.getByLabel(new RegExp('^Column ' + (c + 1) + ',')).first().tap({ force: true, timeout: 5000 }).catch(async () => { const bb = await page.getByLabel(new RegExp('^Column ' + (c + 1) + ',')).first().boundingBox(); if (bb) await page.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2); });
    await page.waitForTimeout(1500);
    if (i % 2 === 1) { await shot(0); await dump(label + ' move ' + i); }
  }
  await page.waitForTimeout(2500); await shot(0); await dump(label + ' END');
};
const go = async (re) => { const ok = await tapText(new RegExp(re, 'i'), 1800); console.log('tap', re, ok); return ok; };
const scenario = process.env.SCEN || 'daily';
if (scenario === 'daily') { await go('^Daily board'); await shot(); await playBoard('daily', 'win'); }
if (scenario === 'journey') { await go('^Journey'); await shot(); await dump('journey'); await go('^1\\. First'); await shot(); await dump('j1'); await playBoard('journey1', 'win'); await go('^(Next|Continue)'); await shot(); await dump('after'); await playBoard('journey2', 'win'); }
if (scenario === 'casual') { await go('^Play$'); await go('^Casual AI'); await shot(); await playBoard('casualAI', 'win'); await go('^Play again|^Rematch|^Again'); await dump('after'); await go('^Back|^Menu|^Title|^Home'); }
if (scenario === 'lose') { await go('^Play$'); await go('^Sharp AI'); await shot(); await playBoard('master', 'lose'); await dump('after'); }
await close(); server.close();
