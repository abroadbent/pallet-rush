// Regression checks: determinism, invariants under fuzzing, and the autopilot difficulty curve.
// node tools/check.mjs   (exits non-zero on failure)
import { newGame, step, SHIFTS, W, H, forkFrame, actionOutcome } from '../src/sim.js';
import fs from 'node:fs';
import { createAutopilot } from '../src/autopilot.js';
import { runOne } from './run.mjs';

let fail = 0;
const ok = (c, msg) => { if (!c) { fail++; console.log('FAIL', msg); } };
const hash = s => { const f = s.fork; return [s.tick, s.score, s.loaded, s.strikes, f.x.toFixed(6), f.y.toFixed(6), f.a.toFixed(6), s.rng].join('|'); };

// 1. determinism: same shift + seed + inputs twice
for (const sh of [1, 4, 6]) {
  const a = newGame(sh, 42), b = newGame(sh, 42), pa = createAutopilot(), pb = createAutopilot();
  for (let i = 0; i < 60 * 120; i++) { step(a, pa.update(a)); step(b, pb.update(b)); a.events.length = b.events.length = 0; }
  ok(hash(a) === hash(b), `determinism shift ${sh}`);
}
// 2. invariants under a random driver that mashes every button
let pen = 0;
for (const sh of [1, 3, 5, 6]) for (let seed = 1; seed <= 6; seed++) {
  const s = newGame(sh, seed); let r = seed * 99991;
  const rand = () => ((r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  let cur = { throttle: 0, steer: 0 }, hold = 0;
  for (let i = 0; i < 60 * 240 && s.phase === 'play'; i++) {
    if (hold-- <= 0) { hold = 5 + rand() * 60 | 0; cur = { throttle: rand() * 2.2 - 1.1, steer: rand() * 2.2 - 1.1 }; }
    step(s, { ...cur, action: rand() < 0.05, horn: rand() < 0.01 }); s.events.length = 0;
    const f = s.fork, rear = forkFrame(f).at(-26);
    if (![f.x, f.y, f.a].every(Number.isFinite)) { ok(false, `NaN shift ${sh} seed ${seed}`); break; }
    if (f.x < 0 || f.x > W || f.y < 0 || f.y > H || rear.x < -3 || rear.x > W + 3 || rear.y < -3 || rear.y > H + 3) { ok(false, `escaped the building shift ${sh} seed ${seed} t=${s.t}`); break; }
    ok(s.score >= 0, 'negative score');
  }
  pen = Math.max(pen, s.stats.maxPen);
}
ok(pen < 6, `max penetration ${pen.toFixed(2)}`);
// 3. cross-engine determinism: sim and autopilot may only use correctly rounded math (+ - * / sqrt).
// Math.sin/cos/tan/atan/atan2/exp/hypot/pow differ between V8 versions (Node vs Chrome).
for (const f of ['src/sim.js', 'src/autopilot.js']) {
  const src = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8').split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
  const m = src.match(/Math\.(sin|cos|tan|asin|acos|atan2?|exp|expm1|log\w*|pow|hypot|cbrt|sinh|cosh|tanh|random)\(|Date\.|performance\./g);
  ok(!m, `${f} uses engine-dependent ${[...new Set(m || [])].join(' ')}`);
}
if (process.env.BASE) { const { xcheck } = await import('./xcheck.mjs'); ok(!(await xcheck(() => { })), 'Node and browser runs are identical (tools/xcheck.mjs)'); }
// 4. feel: docking at full throttle never spills, an early press loads, floor drops need a stop
{
  const dockRun = (k, xoff = 0) => {
    const s = newGame(1, 1); s.queue = []; s.workers = [];
    const d = s.doors[0]; s.trucks.push({ id: 77, door: d.i, x: d.x, manifest: ['toys', 'toys'], loaded: [], state: 'docked', st: 0, limit: 60, left: 60, honk: 0, full: false }); d.truck = 77;
    Object.assign(s.fork, { x: d.x + xoff, y: 620, a: Math.PI / 2, carry: { sku: 'toys', fx: 0, fy: 0, anim: 1, ghost: -1, id: 1 } });
    const ev = [];
    for (let i = 0; i < 150; i++) { step(s, { throttle: 1, action: i === k }); ev.push(...s.events.map(e => e.type)); s.events.length = 0; }
    return ev;
  };
  ok(!dockRun(-1).includes('spill') && !dockRun(-1).includes('bump'), 'full-throttle dock contact is a soft dock-bump');
  for (const k of [5, 20, 40, 60]) ok(dockRun(k).includes('load'), `early press at tick ${k} loads`);
  for (const x of [-22, 22]) ok(dockRun(40, x).includes('load'), `off-centre ${x}px still loads`);
  ok(!dockRun(40, 30).includes('drop'), 'never a floor drop in front of a door');
  const s = newGame(1, 1); s.queue = [{ id: 99, manifest: ['toys'], earliest: 1e9, door: null, eta: null }]; Object.assign(s.fork, { x: 560, y: 600, a: 0, carry: { sku: 'toys', fx: 0, fy: 0, anim: 1, ghost: -1, id: 1 } });
  for (let i = 0; i < 40; i++) step(s, { throttle: 1 });
  ok(actionOutcome(s).kind === 'blocked', 'no floor drop at speed');
  for (let i = 0; i < 40; i++) step(s, { throttle: 0 });
  ok(actionOutcome(s).kind === 'floor', 'floor drop once stopped');
  // a floor drop at a crawl stops the forklift: it never rolls into the pallet it just set down
  for (const thr of [0.2, 0.25]) {
    const s = newGame(1, 1); s.queue = [{ id: 99, manifest: ['toys'], earliest: 1e9, door: null, eta: null }]; s.workers = [];
    Object.assign(s.fork, { x: 560, y: 560, a: 0, carry: { sku: 'toys', fx: 0, fy: 0, anim: 1, ghost: -1, id: 1 } });
    for (let i = 0; i < 60; i++) step(s, { throttle: thr });
    s.events.length = 0; const ev = [];
    for (let i = 0; i < 40; i++) { step(s, { throttle: thr, action: i === 0 }); ev.push(...s.events.map(e => e.type)); s.events.length = 0; }
    ok(ev.includes('drop') && !ev.includes('bump'), `floor drop at ${s.fork.fwd.toFixed(0)}px/s, throttle held: ${ev.join(',')}`);
  }
}
// 4b. a press in front of a door with the forks facing away never drops; angled early presses load
{
  const setup = (a, x, y) => {
    const s = newGame(1, 1); s.queue = [{ id: 99, manifest: ['toys'], earliest: 1e9, door: null, eta: null }]; s.workers = []; s.ice = [];
    const d = s.doors[0]; s.trucks.push({ id: 77, door: d.i, x: d.x, manifest: ['toys', 'toys'], loaded: [], state: 'docked', st: 0, limit: 99, left: 99, honk: 0, full: false }); d.truck = 77;
    Object.assign(s.fork, { x: d.x + x, y, a, carry: { sku: 'toys', fx: 0, fy: 0, anim: 1, ghost: -1, id: 1 } });
    return s;
  };
  for (const a of [-Math.PI / 2, -2.3, 2.5, 0.3]) for (const thr of [0.2, 0.25]) {
    const s = setup(a, -Math.cos(a) * 15, H - 40 - Math.sin(a) * 15), ev = []; let pressed = false;
    for (let i = 0; i < 120; i++) {
      const press = !pressed && s.fork.fwd >= 15 && actionOutcome(s).kind === 'lineup'; pressed ||= press;
      step(s, { throttle: thr, action: press }); ev.push(...s.events.map(e => e.type)); s.events.length = 0;
    }
    ok(pressed && !ev.includes('drop'), `lineup press facing away (a=${a.toFixed(2)}, thr ${thr}) never drops: ${ev.join(',')}`);
  }
  for (const ang of [-0.3, -0.15, 0.15, 0.3]) for (const xo of [-12, 12]) {
    const a = Math.PI / 2 + ang, d0 = setup(a, 0, 0).doors[0];
    const mk = () => setup(a, xo - Math.cos(a) * 150, H - 30 - Math.sin(a) * 150);
    let contact = -1; { const s = mk(); for (let i = 0; i < 160 && contact < 0; i++) { step(s, { throttle: 1 }); if (s.events.some(e => e.type === 'dock-bump' || e.type === 'bump')) contact = i; s.events.length = 0; } }
    const s = mk(), ev = [], k = contact - 36;
    for (let i = 0; i < 160; i++) { step(s, { throttle: 1, action: i === k }); ev.push(...s.events.map(e => e.type)); s.events.length = 0; }
    ok(contact > 40 && ev.includes('load') && !ev.includes('miss'), `angled approach ${ang} x${xo}: press 0.6s before contact loads (${ev.filter(e => e !== 'hint').join(',')})`);
  }
}
// 4c. empty forks stop at rack ends (no slot faces there) and the hint names an empty slot
{
  const s = newGame(1, 1); s.queue = [{ id: 99, manifest: ['toys'], earliest: 1e9, door: null, eta: null }]; s.workers = [];
  const rk = s.racks[3]; Object.assign(s.fork, { x: rk.x + rk.w / 2, y: rk.y + rk.h + 60, a: -Math.PI / 2, carry: null });
  let depth = 0;
  for (let i = 0; i < 90; i++) { step(s, { throttle: 1 }); const t = forkFrame(s.fork).at(26); depth = Math.max(depth, rk.y + rk.h - t.y); }
  ok(depth < 2, `empty forks stop at a rack end (tip ${depth.toFixed(1)}px in)`);
  const s2 = newGame(1, 1); const sl = s2.slots.find(q => q.nx === 1 && q.rack === 2); sl.has = false;
  for (const gap of [10, 30, 45]) {
    Object.assign(s2.fork, { x: sl.fx + 4 + gap, y: sl.fy, a: Math.PI, carry: null });
    ok(/empty/.test(actionOutcome(s2).text), `square to an empty slot ${gap}px away: ${actionOutcome(s2).text}`);
  }
}
// 5. the expert autopilot should clear every shift; the human proxy should find the late shifts hard
for (const sh of SHIFTS.map(c => c.id)) {
  const runs = [1, 2, 3, 4].map(sd => runOne(sh, sd, 'auto'));
  ok(runs.every(r => r.phase === 'done'), `autopilot clears shift ${sh}: ${runs.map(r => r.phase + ' ' + r.full + '/' + r.total).join(', ')}`);
  ok(runs.every(r => r.hard === 0 && r.spills === 0), `autopilot drives clean on shift ${sh}`);
}
// 6. difficulty for the weaker human proxy (skill 0.6) steps down shift by shift: no plateau then cliff
{
  const { play } = await import('./balance.mjs');
  const rate = SHIFTS.map(c => { let p = 0; for (let sd = 1; sd <= 20; sd++) p += play(c.id, sd, '0.6').pass; return p * 5; });
  for (let i = 1; i < rate.length; i++) ok(rate[i - 1] - rate[i] <= 45 && rate[i] - rate[i - 1] <= 10, `skill-0.6 pass rate S${i}->S${i + 1} steps gently: ${rate.join('/')}%`);
}
console.log(fail ? `${fail} check(s) failed` : 'all checks passed');
process.exit(fail ? 1 : 0);
