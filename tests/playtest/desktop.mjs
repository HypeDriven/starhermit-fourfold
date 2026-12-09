import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { homedir } from 'node:os';
const dir = resolve('.');
const out = resolve('out/playtest/desktop'); mkdirSync(out, { recursive: true });
function findPW() { for (const r of [dir, resolve(dir,'..'), ...readdirSync(resolve(dir,'..')).map(d=>resolve(dir,'..',d))]) { const p = join(r,'node_modules','playwright-core'); if (existsSync(p)) return createRequire(join(r,'package.json'))('playwright-core'); } throw new Error('no pw'); }
const { chromium } = findPW();
const types = { '.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml','.ogg':'audio/ogg','.opus':'audio/ogg','.wav':'audio/wav','.ttf':'font/ttf' };
const server = createServer((req,res)=>{ const path = normalize(decodeURIComponent(new URL(req.url,'http://x').pathname)).replace(/^\/+/,'')||'index.html';
 if (path==='api/v1/time'){res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({serverTime:Date.now(),serverTimeIso:new Date().toISOString()}));return;}
 const parts=path.split('/'); if(parts.some(p=>p.startsWith('.')||p==='..')||['tests','tools','node_modules'].includes(parts[0])){res.writeHead(404).end();return;}
 const f=join(dir,path); if(!existsSync(f)||!statSync(f).isFile()){res.writeHead(404).end();return;}
 res.writeHead(200,{'content-type':types[extname(f)]??'application/octet-stream'}).end(readFileSync(f)); });
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url=`http://127.0.0.1:${server.address().port}/`;
const { launchChrome } = await import(join(homedir(),'games/tools/gpu-chrome.mjs'));
const { browser, gpu, close } = await launchChrome(chromium);
console.log('# chrome on', gpu);
const ctx = await browser.newContext({ viewport:{width:1440,height:900} });
const page = await ctx.newPage();
page.on('console', m=>{ if(['error','warning'].includes(m.type())) console.log('CONSOLE', m.type(), m.text().slice(0,200)); });
page.on('pageerror', e=>console.log('PAGEERROR', e.message));
let n=0; const shot = async(l)=>{ await page.waitForTimeout(2500); const f=String(++n).padStart(2,'0');
 let data=null; try { data = await page.evaluate(()=>new Promise(res=>requestAnimationFrame(()=>{ const c=document.querySelector('canvas'); const o=document.createElement('canvas'); o.width=c.width;o.height=c.height; const x=o.getContext('2d'); x.drawImage(c,0,0); res(o.toDataURL('image/png')); }))); } catch(e){ console.log('grab fail',e.message); }
 if (data) { writeFileSync(join(out,`${f}.png`), Buffer.from(data.split(',')[1],'base64')); } else await page.screenshot({path:join(out,`${f}.png`),timeout:120000});
 console.log('shot',f,l, data?data.length:'pw'); };
const probe = async()=>{ console.log('PROBE', JSON.stringify(await page.evaluate(()=>({c:[...document.querySelectorAll('canvas')].map(c=>[c.width,c.height,getComputedStyle(c).visibility,c.getBoundingClientRect().width]),bg:getComputedStyle(document.body).backgroundColor,vis:document.visibilityState,ds:document.documentElement.dataset.starhermit,html:document.documentElement.outerHTML.slice(0,600)})))); };
await page.goto(url,{waitUntil:'load',timeout:120000});
await page.waitForFunction(()=>['running','error'].includes(document.documentElement.dataset.starhermit),null,{timeout:90000});
await page.waitForTimeout(15000);
const T = async()=> (await page.evaluate(()=>document.body.innerText)).replace(/\n+/g,' / ');
const B = async()=> (await page.evaluate(()=>[...document.querySelectorAll('button,[role=button]')].filter(e=>e.getBoundingClientRect().width>0).map(e=>(e.getAttribute('aria-label')||e.textContent||'').trim()))).filter(x=>!/^(Help and rules|Settings)$/.test(x));
const state = async(l)=>{ const t=await T(); console.log('TXT',l,t.replace(/Row 6:.*Row 1:[^/]*/,'[board]').slice(0,500)); console.log('BTN',l,(await B()).filter(x=>!/^Column/.test(x)).join(' | ')); };
const grid = async()=>{ const t=await T(); const rows=[...t.matchAll(/Row (\d): ([a-zA-Z, ]*)/g)].map(m=>[+m[1],m[2].split(', ').map(x=>x.trim())]); if(rows.length<6) return null; rows.sort((a,b)=>a[0]-b[0]); return rows.map(r=>r[1].map(x=>x==='empty'?0:x==='You'?1:2)); }; // [row1..]
const win=(g,c,pl)=>{ const h=g.findIndex(r=>r[c]===0); if(h<0) return false; const R=g.length,C=g[0].length; const at=(r,cc)=>r<0||r>=R||cc<0||cc>=C?0:(r===h&&cc===c?pl:g[r][cc]); for(const [dr,dc] of [[0,1],[1,0],[1,1],[1,-1]]){ let k=1; for(const sg of [1,-1]) for(let d=1;d<4;d++){ if(at(h+dr*d*sg,c+dc*d*sg)===pl) k++; else break; } if(k>=4) return true;} return false; };
const pick = (g)=>{ const C=g[0].length; const open=[...Array(C).keys()].filter(c=>g[g.length-1][c]===0); for(const c of open) if(win(g,c,1)) return c; for(const c of open) if(win(g,c,2)) return c; return open.sort((a,b)=>Math.abs(a-(C-1)/2)-Math.abs(b-(C-1)/2))[0]; };
const waitTurn = async(ms=120000)=>{ const t0=Date.now(); while(Date.now()-t0<ms){ const t=await T(); if(/Your turn|Level cleared|You won|You lost|Victory|Defeat|Draw|Results|Play again|Next|Rematch/i.test(t) && !/thinking/.test(t)) return t; await page.waitForTimeout(1500);} return 'timeout'; };
const playGame = async(label, maxMoves, smart=true, shotEvery=3)=>{
  for(let m=0;m<maxMoves;m++){
    let t=await T(); if(m>0) t=await waitTurn(25000); let bs=await B(); for(let q=0;q<30&&!bs.some(x=>/^Column/.test(x));q++){ await page.waitForTimeout(2000); bs=await B(); t=await T(); }
    if(!bs.some(x=>/^Column/.test(x))) { console.log('game over/no columns',label,m); break; }
    const g=await grid(); if(!g) { console.log('no grid'); break; }
    const c=smart?pick(g):[3,2,4,1,5,0,6][m%7];
    console.log(label,'move',m,'col',c+1,'status:',t.slice(0,60));
    await page.getByRole('button',{name:new RegExp('^Column '+(c+1)+',')}).first().click({timeout:10000}).catch(e=>console.log('colclick fail'));
    const dropsOf=(x)=>+((x.match(/Drops \/ (\d+)/)||[])[1]??-1);
    const d0=dropsOf(t);
    for(let q=0;q<60;q++){ await page.waitForTimeout(2000); const x=await T(); if(dropsOf(x)>d0 && /Your turn/.test(x)) break; if(dropsOf(x)<=d0 && q==20) { await page.getByRole('button',{name:new RegExp('^Column '+(c+1)+',')}).first().click({timeout:10000}).catch(()=>{}); } if(!/Column/.test((await B()).join())&&q>3) { console.log('no columns -> result screen'); await shot(label+'-result'); await state(label+'-result'); return; } }
    if(m%shotEvery===0) await shot(label+m);
  }
  await page.waitForTimeout(8000); await shot(label+'-end'); await state(label+'-end');
};
const click = async(label)=>{ try { await page.getByRole('button',{name:label}).first().click({timeout:5000}); console.log('click',label); await page.waitForTimeout(3000); return true;} catch(e){ console.log('MISSING',label); return false; } };
await shot('title'); await state('title');
// 1: casual AI, try to win
await click('Play'); await state('play'); await shot('play');
await click('Casual AI'); await page.waitForTimeout(8000); await shot('board-casual'); await state('casual');
await playGame('casual',5,true,2);
await page.keyboard.press('Escape'); await page.waitForTimeout(8000); await shot('pause'); await state('pause');
const leave=async()=>{ for (const x of ['Resign','Give up','Quit','Menu','Main menu','Title']) { if((await B()).includes(x)) { await click(x); await page.waitForTimeout(5000); await state('after-'+x); } } for (const x of ['Back to menu','Leave to menu','Back','Close']) { if((await B()).includes(x)) { await click(x); await page.waitForTimeout(4000); } } };
await leave(); await shot('left'); await state('left');
for (const nme of ['Puzzles','Journey','Daily board','Challenges','Online play','Learn']) { if(!(await B()).includes(nme)) await leave(); if (await click(nme)) { await page.waitForTimeout(6000); await shot(nme); await state(nme); const b=await B(); for (const x of ['Back','Close']) if (b.includes(x)) { await click(x); break; } } }
await close(); server.close();
