// Headless runs: autopilot (or a seeded random driver) over shifts x seeds, with invariant checks.
// node tools/run.mjs [--shifts 1-6] [--seeds 1-5] [--mode auto|human|fuzz] [--skill 0.7] [--json]
import { pathToFileURL } from 'node:url';
import { newGame, step, SHIFTS, W, H, forkFrame } from '../src/sim.js';
import { createAutopilot } from '../src/autopilot.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, arr) => (v.startsWith('--') && a.push([v.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]), a), []));
const range = (r, d) => { const [a, b] = String(r || d).split('-').map(Number); return Array.from({ length: (b || a) - a + 1 }, (_, i) => a + i); };
const shifts = range(args.shifts, `1-${SHIFTS.length}`), seeds = range(args.seeds, '1-5');
const mode = args.mode || 'auto';

function fuzzDriver(seed) {
  let a = seed * 9301 + 49297, cur = { throttle: 0, steer: 0 }, hold = 0;
  const r = () => ((a = (a * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  return () => {
    if (hold-- <= 0) { hold = 10 + r() * 80 | 0; cur = { throttle: r() * 2.4 - 1.2, steer: r() * 2.4 - 1.2 }; }
    return { ...cur, action: r() < 0.03, horn: r() < 0.005 };
  };
}

// A rough human stand-in: the autopilot with slower hands. Throttle capped, a reaction lag on every
// control, a pause to read the board after each lift or load, and fumbled alignments now and then.
export function humanDriver(ap, skill = 0.7, seed = 1) {
  let a = seed * 7919 + 13;
  const r = () => ((a = (a * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const lagT = Math.round((1 - skill) * 30), queue = [];
  let think = 0;
  return s => {
    let inp = ap.update(s);
    if (think > 0) { think--; inp = { throttle: 0, steer: 0, action: false, horn: false }; }
    else if (inp.action) { if (r() < (1 - skill) * 0.5) inp = { ...inp, action: false }; else think = Math.round(60 * (1 - skill) * 1.6); }
    queue.push({ throttle: inp.throttle * (0.55 + 0.45 * skill), steer: inp.steer, action: inp.action, horn: inp.horn });
    return queue.length > lagT ? queue.shift() : { throttle: 0, steer: 0 };
  };
}

export function runOne(shift, seed, mode = 'auto', maxT = 900, skill = 0.7) {
  const s = newGame(shift, seed);
  const ap = createAutopilot();
  const fz = fuzzDriver(seed), hu = humanDriver(ap, skill, seed);
  const ev = {}; const problems = [];
  let lastPhase = s.phase;
  while (s.phase === 'play' && s.t < maxT) {
    const inp = mode === 'auto' ? ap.update(s) : mode === 'human' ? hu(s) : fz();
    step(s, inp);
    for (const e of s.events.splice(0)) ev[e.type] = (ev[e.type] || 0) + 1;
    const f = s.fork;
    if (![f.x, f.y, f.a, f.vx, f.vy].every(Number.isFinite)) { problems.push(`NaN at t=${s.t}`); break; }
    const fr = forkFrame(f), rear = fr.at(-26);
    if (f.x < 0 || f.x > W || f.y < 0 || f.y > H || rear.x < -4 || rear.x > W + 4 || rear.y < -4 || rear.y > H + 4) { problems.push(`out of bounds t=${s.t.toFixed(1)} (${f.x.toFixed(0)},${f.y.toFixed(0)})`); if (problems.length > 3) break; }
    lastPhase = s.phase;
  }
  if (s.phase === 'play') problems.push(`timeout at t=${s.t.toFixed(0)}`);
  const d = ap.debug();
  return {
    shift, seed, phase: s.phase, t: Math.round(s.t), score: s.score, full: s.trucksFull, total: s.trucksTotal, strikes: s.strikes,
    loaded: s.loaded, bumps: s.stats.bumps, hard: s.stats.hardBumps, spills: s.stats.spills, viol: s.stats.violations, rejects: s.stats.rejects,
    misses: s.stats.misses, maxPen: +s.stats.maxPen.toFixed(1), stuck: d.stuck, giveups: d.giveups, ev, problems,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const t0 = Date.now();
  const rows = [];
  for (const sh of shifts) for (const sd of seeds) rows.push(runOne(sh, sd, mode, 900, +(args.skill || 0.7)));
  if (args.json) { console.log(JSON.stringify(rows, null, 1)); }
  else {
    console.log('shift seed phase   t   score full/tot strk load bump hard spill viol rej miss pen stuck give problems');
    for (const r of rows) console.log([r.shift, r.seed, r.phase.padEnd(6), String(r.t).padStart(4), String(r.score).padStart(6), `${r.full}/${r.total}`.padStart(7), r.strikes, String(r.loaded).padStart(3), String(r.bumps).padStart(4), String(r.hard).padStart(3), r.spills, r.viol, r.rejects, r.misses, r.maxPen, r.stuck, r.giveups, r.problems.slice(0, 2).join('; ')].join(' '));
    const by = {};
    for (const r of rows) { const b = by[r.shift] ||= { n: 0, pass: 0, full: 0, tot: 0, strikes: 0 }; b.n++; b.pass += r.phase === 'done'; b.full += r.full; b.tot += r.total; b.strikes += r.strikes; }
    console.log('\nper shift: pass rate, full-truck rate, mean strikes');
    for (const [k, b] of Object.entries(by)) console.log(`  shift ${k}: pass ${b.pass}/${b.n}  full ${(100 * b.full / b.tot).toFixed(0)}%  strikes ${(b.strikes / b.n).toFixed(2)}`);
    console.log(`(${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  }
}
