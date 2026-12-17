// Browser smoke test + screenshots. node tools/shots.mjs [outdir]
// Starts the shift paused via URL, steps the clock through the PR API, screenshots desktop and phones.
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const out = process.argv[2] || 'shots';
const base = process.env.BASE || 'http://localhost:8123/index.html';
import fs from 'node:fs'; fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const errors = [];
async function page(ctxOpts, name) {
  const ctx = await browser.newContext(ctxOpts); const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(`${name}: ${e.message}`));
  p.on('console', m => { if (m.type() === 'error') errors.push(`${name}: console ${m.text()}`); });
  return p;
}
const shots = [
  { name: 'desktop', ctx: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 } },
  { name: 'phone-land', ctx: { ...devices['iPhone 13 landscape'] } },
  { name: 'phone-port', ctx: { ...devices['iPhone 13'] } },
];
for (const sh of shots) {
  const p = await page(sh.ctx, sh.name);
  await p.goto(base + '?mute=1');
  await p.waitForTimeout(1200);
  await p.screenshot({ path: `${out}/${sh.name}-title.png` });
  await p.goto(base + '?shift=4&seed=3&auto=1&paused=1&mute=1' + (sh.name.startsWith('phone') ? '&touch=1' : ''));
  await p.waitForFunction(() => window.PR && PR.state);
  for (const n of [60 * 14, 60 * 9]) { await p.evaluate(n => PR.step(n), n); await p.waitForTimeout(250); await p.screenshot({ path: `${out}/${sh.name}-play-${n}.png` }); }
  const sum = await p.evaluate(() => PR.summary());
  console.log(sh.name, JSON.stringify({ t: sum.t, phase: sum.phase, loaded: sum.loaded, fork: sum.fork }));
}
// Dock board fit: shift 6 with four trucks docked and one queued (the widest board), on the smallest phone,
// iPad portrait and a mid-width window. No chip, timer or label may spill out of its tile.
const clipped = [];
for (const [name, o] of [['iPhone SE', devices['iPhone SE']], ['iPad portrait', devices['iPad (gen 7)']], ['w860', { viewport: { width: 860, height: 760 } }]]) {
  const p = await page(o, 'board ' + name);
  await p.goto(base + '?shift=6&seed=4&paused=1&mute=1' + (o.hasTouch ? '&touch=1' : ''));
  await p.waitForFunction(() => window.PR && PR.state);
  const bad = await p.evaluate(() => {
    for (let i = 0; i < 60 * 400; i++) { PR.step(1); const s = PR.state; if (s.trucks.filter(t => t.state === 'docked').length >= 4 && s.queue.length) break; }
    return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => {
      const out = [];
      for (const d of document.querySelectorAll('#board .door')) {
        if (getComputedStyle(d).display === 'none') continue;
        const b = d.getBoundingClientRect();
        for (const c of d.querySelectorAll('.chip, .sec, .n')) { const a = c.getBoundingClientRect(); if (a.width && (a.left < b.left - .5 || a.right > b.right + .5 || a.top < b.top - .5 || a.bottom > b.bottom + .5)) out.push(`${d.id}:${c.className.split(' ')[0]}`); }
      }
      r([...new Set(out)]);
    })));
  });
  if (bad.length) clipped.push(`${name}: ${bad.join(' ')}`);
  await p.screenshot({ path: `${out}/board-${name.replace(/\W+/g, '-')}.png`, clip: { x: 0, y: 0, width: p.viewportSize().width, height: 130 } });
}
console.log(clipped.length ? 'BOARD CLIPPED:\n' + clipped.join('\n') : 'dock board fits');
if (clipped.length) errors.push(...clipped);
console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no page errors');
await browser.close();
