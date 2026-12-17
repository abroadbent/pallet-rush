// Cross-engine determinism: the same shift + seed + autopilot must give the identical run in Node and
// in the browser (stepped through the window.PR test API). Compares a per-tick state hash.
// BASE=http://localhost:8124/index.html node tools/xcheck.mjs [--cases 3:7,5:1,6:2] [--secs 240]
import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url';
import { newGame, step } from '../src/sim.js';
import { createAutopilot } from '../src/autopilot.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, arr) => (v.startsWith('--') && a.push([v.slice(2), arr[i + 1]]), a), []));
const base = process.env.BASE || 'http://localhost:8124/index.html';
const cases = String(args.cases || '2:3,3:7,4:4,5:1,6:2').split(',').map(c => c.split(':').map(Number));
const ticks = Math.round(+(args.secs || 240) * 60);

// Same expression on both sides: a fixed string from this file, evaluated in Node and in the page.
const HASH = 's => { const f = s.fork; return s.tick + "|" + s.score + "|" + s.loaded + "|" + s.strikes + "|" + f.x + "|" + f.y + "|" + f.a + "|" + f.vx + "|" + f.vy + "|" + s.rng; }';
const hash = eval(HASH);

export async function xcheck(log = console.log) {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(base + (base.includes('?') ? '&' : '?') + 'mute=1');
  await page.waitForFunction(() => window.PR);
  let bad = 0;
  for (const [sh, seed] of cases) {
    const br = await page.evaluate(([sh, seed, n, H]) => {
      const hash = eval(H); PR.start(sh, seed, { auto: true, paused: true }); const out = [];
      for (let i = 0; i < n && PR.state.phase === 'play'; i++) { PR.step(1); out.push(hash(PR.state)); }
      return out;
    }, [sh, seed, ticks, HASH]);
    const s = newGame(sh, seed), ap = createAutopilot(); ap.reset(); const nd = [];
    for (let i = 0; i < ticks && s.phase === 'play'; i++) { step(s, ap.update(s)); s.events.length = 0; nd.push(hash(s)); }
    let first = -1;
    for (let i = 0; i < Math.max(nd.length, br.length); i++) if (nd[i] !== br[i]) { first = i; break; }
    if (first >= 0) bad++;
    log(`shift ${sh} seed ${seed}: ${first < 0 ? `identical for ${nd.length} ticks` : `DIVERGES at tick ${first + 1}\n  node    ${nd[first]}\n  browser ${br[first]}`}`);
  }
  await browser.close();
  return bad;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await xcheck() ? 1 : 0);
