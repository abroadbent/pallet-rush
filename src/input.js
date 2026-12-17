// Keyboard, touch and gamepad, all reduced to { throttle, steer, action, horn }.
import { clamp, wrapA } from './sim.js';

export function createInput({ stickZone, knob, base, actBtn, hornBtn }) {
  const keys = new Set();
  let action = false, horn = false;
  const stick = { id: null, ox: 0, oy: 0, x: 0, y: 0, active: false };
  let mode = 0; // touch drive direction: 1 forward, -1 reverse, 0 none
  let lastKind = 'keys';

  const DRIVE = { up: ['ArrowUp', 'KeyW'], down: ['ArrowDown', 'KeyS'], left: ['ArrowLeft', 'KeyA'], right: ['ArrowRight', 'KeyD'] };
  const has = l => l.some(k => keys.has(k));
  addEventListener('keydown', e => {
    if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    if ([...Object.values(DRIVE).flat(), 'Space'].includes(e.code)) e.preventDefault();
    lastKind = 'keys';
    if (e.repeat) return;
    keys.add(e.code);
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
  const end = e => { if (e.pointerId !== stick.id) return; stick.id = null; stick.x = stick.y = 0; stick.active = false; mode = 0; stickZone.classList.remove('on'); };
  stickZone.addEventListener('pointerup', end); stickZone.addEventListener('pointercancel', end);
  const tap = (el, fn) => el.addEventListener('pointerdown', e => { e.preventDefault(); lastKind = 'touch'; el.classList.add('down'); fn(); });
  for (const el of [actBtn, hornBtn]) { const up = () => el.classList.remove('down'); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('pointerleave', up); }
  tap(actBtn, () => { action = true; navigator.vibrate?.(8); });
  tap(hornBtn, () => { horn = true; });

  // point-to-drive: the stick says which way you want to go; forks or tail point there.
  function assist(f, sx, sy) {
    const m = Math.min(1, Math.hypot(sx, sy));
    if (m < 0.18) { mode = 0; return { throttle: 0, steer: 0 }; }
    const want = Math.atan2(sy, sx);
    const err = wrapA(want - f.a), errR = wrapA(want - f.a - Math.PI);
    // hysteresis between driving forks-first and backing up
    if (mode === 0) mode = Math.abs(err) <= 1.92 ? 1 : -1;
    else if (mode === 1 && Math.abs(err) > 2.25) mode = -1;
    else if (mode === -1 && Math.abs(errR) > 2.25) mode = 1;
    const e = mode === 1 ? err : errR;
    const steer = clamp(e * 2.4, -1, 1) * mode;
    const align = Math.max(0, Math.cos(e));
    const thr = m * (0.25 + 0.75 * align * align);
    return { throttle: thr * mode, steer };
  }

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
    read(s) {
      let out;
      const pad = gamepad();
      if (stick.active) out = assist(s.fork, stick.x, stick.y);
      else if (pad) out = pad;
      else {
        const th = (has(DRIVE.up) ? 1 : 0) - (has(DRIVE.down) ? 1 : 0);
        const st = (has(DRIVE.right) ? 1 : 0) - (has(DRIVE.left) ? 1 : 0);
        // reversing steers like a car: right turns the tail right, so the nose swings left
        out = { throttle: th, steer: st };
      }
      out.action = action; out.horn = horn;
      action = false; horn = false;
      return out;
    },
    clear() { keys.clear(); action = horn = false; },
    get kind() { return lastKind; },
  };
}
