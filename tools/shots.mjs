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
console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no page errors');
await browser.close();
