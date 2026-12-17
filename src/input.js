// Keyboard, touch and gamepad, all reduced to { throttle, steer, action, horn }.
import { clamp, wrapA, forkFrame, FL, H, TICK } from './sim.js';

// Keys only drive the game while <body> has the class "playing" (main.js sets it on the play screen).
// Elsewhere Space/Enter/arrows keep their normal job of pressing and moving between buttons.
const playing = () => typeof document !== 'undefined' && document.body.classList.contains('playing');

export function createInput({ stickZone, knob, base, actBtn, hornBtn }) {
  const keys = new Set();
  let action = false, horn = false;
  const stick = { id: null, ox: 0, oy: 0, x: 0, y: 0, active: false };
  const assist = createAssist();
  let kst = 0; // keyboard steer, ramped
  let lastKind = 'keys';

  const DRIVE = { up: ['ArrowUp', 'KeyW'], down: ['ArrowDown', 'KeyS'], left: ['ArrowLeft', 'KeyA'], right: ['ArrowRight', 'KeyD'] };
  const GAME = new Set([...Object.values(DRIVE).flat(), 'Space']);
  const has = l => l.some(k => keys.has(k));
  addEventListener('keydown', e => {
    if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    lastKind = 'keys';
    const live = playing();
    if (live && GAME.has(e.code)) e.preventDefault();
    if (e.repeat) return;
    keys.add(e.code);
    if (!live) return;
    if (e.code === 'Space' || e.code === 'KeyE' || e.code === 'Enter' || e.code === 'KeyJ') action = true;
    if (e.code === 'KeyH' || e.code === 'KeyQ') horn = true;
  });
  addEventListener('keyup', e => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());

  // touch stick: appears where the thumb lands in the left zone
  const R = 56;
  function place() {
    base.style.transform = `translate(${stick.ox - R}px, ${stick.oy - R}px)`;
    const dx = stick.x, dy = stick.y;
    knob.style.transform = `translate(${stick.ox + dx * R - 26}px, ${stick.oy + dy * R - 26}px)`;
  }
  stickZone.addEventListener('pointerdown', e => {
    if (stick.id !== null) return;
    e.preventDefault(); stickZone.setPointerCapture(e.pointerId);
    stick.id = e.pointerId; stick.ox = e.clientX; stick.oy = e.clientY; stick.x = stick.y = 0; stick.active = true;
    lastKind = 'touch';
    stickZone.classList.add('on'); place();
  });
  stickZone.addEventListener('pointermove', e => {
    if (e.pointerId !== stick.id) return;
    let dx = (e.clientX - stick.ox) / R, dy = (e.clientY - stick.oy) / R;
    const m = Math.hypot(dx, dy);
    if (m > 1) {
      // drag the base along so the thumb never runs out of stick
      const over = m - 1; stick.ox += dx / m * over * R; stick.oy += dy / m * over * R; dx /= m; dy /= m;
    }
    stick.x = dx; stick.y = dy; place();
  });
  const end = e => { if (e.pointerId !== stick.id) return; stick.id = null; stick.x = stick.y = 0; stick.active = false; assist.reset(); stickZone.classList.remove('on'); };
  stickZone.addEventListener('pointerup', end); stickZone.addEventListener('pointercancel', end);
  const tap = (el, fn) => el.addEventListener('pointerdown', e => { e.preventDefault(); lastKind = 'touch'; el.classList.add('down'); fn(); });
  for (const el of [actBtn, hornBtn]) { const up = () => el.classList.remove('down'); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('pointerleave', up); }
  tap(actBtn, () => { if (playing()) { action = true; navigator.vibrate?.(8); } });
  tap(hornBtn, () => { if (playing()) horn = true; });

  function gamepad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p) continue;
      const ax = Math.abs(p.axes[0]) > 0.15 ? p.axes[0] : 0;
      const rt = p.buttons[7]?.value || 0, lt = p.buttons[6]?.value || 0;
      const ly = Math.abs(p.axes[1]) > 0.2 ? p.axes[1] : 0;
      const a = p.buttons[0]?.pressed, b = p.buttons[1]?.pressed;
      if (a && !gp.a) action = true; if (b && !gp.b) horn = true;
      gp.a = a; gp.b = b;
      if (rt || lt || ax || ly) { lastKind = 'pad'; return { throttle: rt - lt || -ly, steer: ax }; }
    }
    return null;
  }
  const gp = { a: false, b: false };

  return {
    // Called once per sim tick with the sim state.
    read(s) {
      let out;
      const pad = gamepad();
      if (stick.active) { out = assist.step(s, stick.x, stick.y); kst = 0; }
      else if (pad) { out = pad; kst = 0; }
      else {
        const th = (has(DRIVE.up) ? 1 : 0) - (has(DRIVE.down) ? 1 : 0);
        const st = (has(DRIVE.right) ? 1 : 0) - (has(DRIVE.left) ? 1 : 0);
        // Keys are on/off, so ramp the steer: about 0.18 s to full lock, back to centre in about 0.05 s.
        // A quick tap at speed nudges instead of snapping 17 degrees.
        if (!st || (kst && Math.sign(kst) !== st)) kst = Math.abs(kst) <= TICK / 0.05 ? 0 : kst - Math.sign(kst) * TICK / 0.05;
        if (st) kst = clamp(kst + st * TICK / 0.18, -1, 1);
        // reversing steers like a car: right turns the tail right, so the nose swings left
        out = { throttle: th, steer: kst };
      }
      out.action = action; out.horn = horn;
      action = false; horn = false;
      return out;
    },
    // Drop held keys, latched presses and the stick state (shift start, pause, resume).
    clear() { keys.clear(); action = horn = false; kst = 0; assist.reset(); },
    get kind() { return lastKind; },
  };
}

// ---------------------------------------------------------------- point-to-drive
// The stick says which way you want to go; the forks (or the tail, when backing up) turn to point there.
// Near a stocked slot or, with a pallet on, near a truck's dock door, a magnet takes over the fine work:
// it squares the forks up and centres them, with a short back-and-fill if the approach is too tight,
// so a drag "at the pallet" ends in a pick. Pure: step(s, sx, sy) once per sim tick.
const MAG_COS = Math.cos(50 * Math.PI / 180);
// Faces: stop = front axle distance from the face when the forks are in; ok = what liftTarget/dockTarget accept.
const SLOT = { stop: 4, reach: 50, latMax: 34, ok: { u: 11, v: 7, d: 0.32 } };
const DOOR = { stop: 27, reach: 80, latMax: 44, ok: { u: 12, v: 11, d: 0.45 } };
const OPTS = [];
for (const th of [0.3, 0.7, -0.35]) for (const st of [-1, -0.5, 0, 0.5, 1]) OPTS.push([th, st]);

// Kinematic rollout of drive() in the face frame: u = distance to the stop line, v = lateral offset,
// d = heading off square. Returns a cost; lower is better.
function rollout(p, plan, carry, ok) {
  let { u, v, d, fwd, steer } = p, t = 0;
  const vF = carry ? 135 : 150, vR = carry ? 92 : 105, acc = carry ? 300 : 360;
  for (const [th, st, n] of plan) for (let i = 0; i < n; i++, t++) {
    const tgt = th > 0 ? th * vF : th * vR;
    const rate = Math.abs(fwd) > 2 && Math.sign(fwd) !== Math.sign(th) ? 760 : Math.abs(fwd) > Math.abs(tgt) ? 320 : acc;
    fwd = fwd < tgt ? Math.min(tgt, fwd + rate * TICK) : Math.max(tgt, fwd - rate * TICK);
    const dmax = 1.08 - 0.66 * Math.min(1, Math.abs(fwd) / 150), sw = st * dmax;
    steer = steer < sw ? Math.min(sw, steer + 6.5 * TICK) : Math.max(sw, steer - 6.5 * TICK);
    d += fwd * Math.tan(steer) / FL.wb * TICK;
    u -= Math.cos(d) * fwd * TICK; v -= Math.sin(d) * fwd * TICK;
    if (u <= ok.u && u > -4 && Math.abs(v) <= ok.v && Math.abs(d) <= ok.d) return t * 0.05 + Math.abs(fwd) * 0.02;
    if (u < 0) return 30 + Math.abs(fwd) * 0.2 + Math.abs(v) + 10 * Math.abs(d); // nose on the face, not in
  }
  // still on the way: how far from an easy straight run in
  const R = 18, sg = Math.sign(d) || 1;
  const v1 = v - R * (1 - Math.cos(d)) * sg, u1 = u - R * Math.abs(Math.sin(d));
  const need = Math.sqrt(4 * R * Math.max(0, Math.abs(v1) - ok.v * 0.6)) + 2;
  return 3 + 0.4 * Math.abs(v) + 8 * Math.abs(d) + 0.08 * Math.max(0, u) + 1.2 * Math.max(0, need - u1);
}

export function createAssist() {
  let mode = 0, st = 0, lock = null, held = null, hold = 0, wx = 0, wy = 0;
  const reset = () => { mode = 0; st = 0; lock = null; held = null; hold = 0; wx = wy = 0; };

  // The face the drag points at: a stocked slot when the forks are empty, a truck's door when carrying.
  function magnet(s, want) {
    const f = s.fork, wx = Math.cos(want), wy = Math.sin(want), K = f.carry ? DOOR : SLOT;
    let best = null, bs = 1e9;
    const consider = (key, fx, fy, nx, ny) => {
      const u = (f.x - fx) * nx + (f.y - fy) * ny - K.stop;
      if (u < -6 || u > K.reach * (lock === key ? 1.5 : 1)) return;
      if (-(wx * nx + wy * ny) < MAG_COS) return;
      const v = (f.y - fy) * nx - (f.x - fx) * ny;
      if (Math.abs(v) > K.latMax * (lock === key ? 1.4 : 1)) return;
      // only the face the drag ray actually points at
      const rx = fx - f.x, ry = fy - f.y, perp = Math.abs(rx * wy - ry * wx);
      if (perp > (lock === key ? 44 : 32)) return;
      const sc = perp + Math.abs(v) * 0.5 - (lock === key ? 10 : 0);
      if (sc < bs) { bs = sc; best = { key, nx, ny, u, v, K }; }
    };
    if (!f.carry) { for (const sl of s.slots) if (sl.has) consider('s' + sl.id, sl.fx, sl.fy, sl.nx, sl.ny); }
    else for (const d of s.doors) if (d.truck) consider('d' + d.i, d.x, H, 0, -1);
    if (!best || best.key !== lock) held = null;
    lock = best ? best.key : null;
    return best;
  }

  function step(s, sx, sy) {
    const f = s.fork;
    const m = Math.min(1, Math.hypot(sx, sy));
    if (m < 0.18) { reset(); return { throttle: 0, steer: 0 }; }
    // smooth the drag direction (about 50 ms) so thumb tremor does not reach the wheel
    if (!wx && !wy) { wx = sx; wy = sy; } else { wx += (sx - wx) * 0.3; wy += (sy - wy) * 0.3; }
    const want = Math.atan2(wy, wx);
    const err0 = wrapA(want - f.a), errR0 = wrapA(want - f.a - Math.PI);
    // hysteresis between driving forks-first and backing up; from a stop, prefer turning the forks
    const slow = Math.abs(f.fwd) < 20;
    if (mode === 0) mode = Math.abs(err0) <= (slow ? 2.4 : 1.92) ? 1 : -1;
    else if (mode === 1 && Math.abs(err0) > (slow ? 2.6 : 2.25)) mode = -1;
    else if (mode === -1 && Math.abs(errR0) > 2.25) mode = 1;
    const g = mode === 1 ? magnet(s, want) : (lock = held = null);
    if (g) {
      // small search over two short steer/throttle segments; re-plan every few ticks
      if (!held || --hold <= 0) {
        const p = { u: g.u, v: g.v, d: wrapA(f.a - Math.atan2(-g.ny, -g.nx)), fwd: f.fwd, steer: f.steer };
        let bc = 1e9;
        for (const a of OPTS) {
          let c1 = 1e9;
          for (const b of OPTS) c1 = Math.min(c1, rollout(p, [[a[0], a[1], 12], [b[0], b[1], 24]], !!f.carry, g.K.ok));
          if (held && a === held) c1 -= 0.4; // a little commitment against dithering
          if (a[0] < 0) c1 += 0.3;
          if (c1 < bc) { bc = c1; held = a; }
        }
        hold = 4;
      }
      st += (held[1] - st) * 0.5;
      return { throttle: held[0] > 0 ? Math.min(held[0], m) : held[0], steer: st };
    }
    const e = mode === 1 ? err0 : errR0;
    const ed = Math.sign(e) * Math.max(0, Math.abs(e) - 0.04); // soft deadband: small errors leave the wheel alone
    st += (clamp(ed * 2.4, -1, 1) * mode - st) * 0.35;
    const align = Math.max(0, Math.cos(e));
    const thr = m * (0.25 + 0.75 * align * align);
    return { throttle: thr * mode, steer: st };
  }
  return { step, reset };
}
