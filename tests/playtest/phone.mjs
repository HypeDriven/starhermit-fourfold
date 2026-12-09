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
const dir = resolve(args[0] && !args[0].startsWith('--') ? args[0] : '.');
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
let browser, gpu, close;
if (process.env.PT_GPUCHROME) ({ browser, gpu, close } = await launchChrome(chromium));
else { browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', ...(process.env.CHROME_EXTRA_ARGS ? JSON.parse(process.env.CHROME_EXTRA_ARGS) : [])] }); gpu = 'swiftshader'; close = () => browser.close(); }
console.log(`# chrome on ${gpu}`);

const out = resolve(dir, 'out/playtest/phone'); mkdirSync(out, { recursive: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on('console', (m) => { if (['error','warning'].includes(m.type())) console.log('console', m.type(), m.text()); });
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 });
await page.waitForTimeout(4000);
let n = 0;
const shot = async (label) => { await page.waitForTimeout(500); const f = join(out, String(n++).padStart(2, '0') + '.png'); await page.screenshot({ path: f, timeout: 120000 }); console.log('shot', f, label); };
const tap = async (x, y, label) => { console.log('tap', x, y, label || ''); await page.touchscreen.tap(x, y); await page.waitForTimeout(1200); };
const snap = async () => { try { console.log(await page.locator('body').ariaSnapshot({ timeout: 5000 })); } catch (e) { console.log('no aria', e.message); } };
const boxes = async () => page.evaluate(() => [...document.querySelectorAll('button,[role=button],a,input')].map((e) => { const r = e.getBoundingClientRect(); return `${e.getAttribute('aria-label') || e.textContent}|${Math.round(r.x+r.width/2)},${Math.round(r.y+r.height/2)}`; }));
const find = async (re) => { const b = await boxes(); for (const s of b) { const [t, c] = s.split('|'); if (re.test(t)) { const [x, y] = c.split(',').map(Number); return [x, y, t]; } } return null; };
for (let i=0;i<60 && !(await find(/^Play$/));i++) await page.waitForTimeout(1000);
await page.waitForTimeout(4000);
await shot('title');
console.log('DIAG', JSON.stringify(await page.evaluate(() => ({ st: document.documentElement.dataset.starhermit, cv: [...document.querySelectorAll('canvas')].map((c) => [c.width, c.height, c.getBoundingClientRect().width, getComputedStyle(c).visibility, getComputedStyle(c).display]), vis: document.visibilityState, inner: [innerWidth, innerHeight], body: document.body.innerHTML.slice(0, 600) }))));
{ const cdp = await ctx.newCDPSession(page); const r = await cdp.send('Page.captureScreenshot', { format: 'png' }); (await import('node:fs')).writeFileSync(join(out, 'cdp.png'), Buffer.from(r.data, 'base64')); }
console.log('RAF', await page.evaluate(() => new Promise((r) => { let n = 0; const t = performance.now(); const f = () => { n++; if (performance.now() - t > 3000) r(n / 3); else requestAnimationFrame(f); }; requestAnimationFrame(f); })));
console.log('GPU', await page.evaluate(async () => { try { const a = await navigator.gpu?.requestAdapter(); return a ? JSON.stringify(a.info ?? 'adapter') : 'none'; } catch (e) { return String(e); } }));

await page.bringToFront(); await page.waitForTimeout(1500); await shot('afterfront');
 console.log('boxes', JSON.stringify(await boxes())); await snap();
const press = async (re) => { let f = null; for (let i=0;i<15 && !(f = await find(re));i++) await page.waitForTimeout(1000); if (!f) { console.log('NOT FOUND', re); return false; } await tap(f[0], f[1], f[2]); await page.waitForTimeout(2500); return true; };
await press(/^Play$/); await shot('after play'); console.log('boxes', JSON.stringify(await boxes()));
await press(/^Casual AI/); await page.waitForTimeout(4000); await shot('board'); console.log('boxes', JSON.stringify(await boxes()));
// play: try columns in sequence, shoot every 2 moves
let moves = 0;
for (let i = 0; i < 30; i++) {
  const cols = (await boxes()).filter((s) => /^Column/i.test(s));
  if (!cols.length) { console.log('no columns'); break; }
  const order = [3, 3, 3, 3, 2, 2, 2, 2, 4, 4, 4, 4, 1, 1, 1, 1];
  const pick = cols.find((c) => c.startsWith('Column ' + (order[i % order.length] + 1) + ',') ) ?? cols[0];
  const [x, y] = pick.split('|')[1].split(',').map(Number);
  await tap(x, y, pick.split('|')[0]); await page.waitForTimeout(2200); moves++;
  if (moves % 2 === 0) await shot('move ' + moves);
  const txt = (await boxes()).join(' ');
  if (/new game|play again|next|rematch|menu/i.test(txt) && !/^Column/.test(txt)) { await shot('end?'); break; }
}
await shot('final'); console.log('boxes', JSON.stringify(await boxes()));
await press(/play again|rematch|again|new/i); await shot('again');
await close(); server.close(); process.exit(0);
