// Balance sweep: pass rate per shift for the autopilot and the human proxy at two skill levels,
// plus how busy the dock gets (mean and peak trucks docked at once) and shift length.
// node tools/balance.mjs [--seeds 1-12] [--shifts 1-6] [--drivers auto,0.8,0.6] [--root <dir with src/ and tools/>]
import path from 'node:path'; import { pathToFileURL } from 'node:url';
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, arr) => (v.startsWith('--') && a.push([v.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]), a), []));
const root = args.root ? pathToFileURL(path.resolve(args.root) + '/') : new URL('../', import.meta.url);
const { newGame, step, SHIFTS } = await import(new URL('src/sim.js', root));
const { createAutopilot } = await import(new URL('src/autopilot.js', root));
const { humanDriver } = await import(new URL('tools/run.mjs', root));
const range = (r, d) => { const [a, b] = String(r || d).split('-').map(Number); return Array.from({ length: (b || a) - a + 1 }, (_, i) => a + i); };
const seeds = range(args.seeds, '1-12'), shifts = range(args.shifts, `1-${SHIFTS.length}`);
const drivers = String(args.drivers || 'auto,0.8,0.6').split(',');

export function play(shift, seed, driver, maxT = 1200) {
  const s = newGame(shift, seed), ap = createAutopilot();
  const drive = driver === 'auto' ? s2 => ap.update(s2) : humanDriver(ap, +driver, seed);
  let dockSum = 0, n = 0, peak = 0, honk1 = 0;
  while (s.phase === 'play' && s.t < maxT) {
    step(s, drive(s));
    for (const e of s.events) if (e.type === 'honk' && e.level === 1) honk1++;
    s.events.length = 0;
    const docked = s.trucks.filter(t => t.state === 'docked').length;
    dockSum += docked; n++; if (docked > peak) peak = docked;
  }
  return { pass: s.phase === 'done', t: s.t, full: s.trucksFull, total: s.trucksTotal, strikes: s.strikes, meanDocked: dockSum / Math.max(1, n), peak, honk1, bumps: s.stats.hardBumps, spills: s.stats.spills };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const t0 = Date.now();
  console.log(`seeds ${seeds[0]}-${seeds.at(-1)}${args.root ? '  root ' + args.root : ''}`);
  console.log('shift  ' + drivers.map(d => (d === 'auto' ? 'autopilot' : 'skill ' + d).padEnd(34)).join(''));
  for (const sh of shifts) {
    const cols = [];
    for (const d of drivers) {
      const rs = seeds.map(sd => play(sh, sd, d));
      const pass = rs.filter(r => r.pass).length, m = k => rs.reduce((a, r) => a + r[k], 0) / rs.length;
      cols.push(`${String(Math.round(100 * pass / rs.length)).padStart(3)}% ${(m('meanDocked')).toFixed(1)}/${Math.max(...rs.map(r => r.peak))} ${String(Math.round(m('t'))).padStart(4)}s st${m('strikes').toFixed(1)}`.padEnd(34));
    }
    console.log(`  ${sh}    ${cols.join('')}`);
  }
  console.log('(pass%  meanDocked/peakDocked  mean shift length  mean strikes)  ' + ((Date.now() - t0) / 1000).toFixed(0) + 's');
}
