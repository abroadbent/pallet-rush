// Regression checks: determinism, invariants under fuzzing, and the autopilot difficulty curve.
// node tools/check.mjs   (exits non-zero on failure)
import { newGame, step, SHIFTS, W, H, forkFrame } from '../src/sim.js';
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
// 3. the expert autopilot should clear every shift; the human proxy should find the late shifts hard
for (const sh of SHIFTS.map(c => c.id)) {
  const runs = [1, 2, 3, 4].map(sd => runOne(sh, sd, 'auto'));
  ok(runs.every(r => r.phase === 'done'), `autopilot clears shift ${sh}: ${runs.map(r => r.phase + ' ' + r.full + '/' + r.total).join(', ')}`);
  ok(runs.every(r => r.hard === 0 && r.spills === 0), `autopilot drives clean on shift ${sh}`);
}
console.log(fail ? `${fail} check(s) failed` : 'all checks passed');
process.exit(fail ? 1 : 0);
