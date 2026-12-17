// node tools/trace.mjs shift seed [seconds] : prints autopilot state + events every 0.25s
import { newGame, step } from '../src/sim.js';
import { createAutopilot } from '../src/autopilot.js';
const [sh = 1, sd = 1, secs = 40] = process.argv.slice(2).map(Number);
const s = newGame(sh, sd), ap = createAutopilot();
while (s.t < secs && s.phase === 'play') {
  const inp = ap.update(s); step(s, inp);
  const ev = s.events.splice(0).filter(e => e.type !== 'restock');
  const d = ap.debug(), f = s.fork;
  if (s.tick % 15 === 0 || ev.length) console.log(`${s.t.toFixed(2).padStart(6)} ${d.mode.padEnd(8)} ${String(d.tgt).padEnd(10)} p=(${f.x.toFixed(0)},${f.y.toFixed(0)}) a=${(f.a*180/Math.PI).toFixed(0)} v=${f.fwd.toFixed(0)} thr=${inp.throttle.toFixed(2)} st=${inp.steer.toFixed(2)} ${f.carry ? 'C:' + f.carry.sku : ''} ${ev.map(e => e.type + (e.s ? ':' + e.s.toFixed(0) : '') + (e.text ? '"' + e.text + '"' : '')).join(' ')}`);
}
