// Autopilot: plays through the same input interface a person uses ({throttle, steer, action, horn}).
// Deterministic: reads only sim state. Used for demos, playtesting and balance runs.
import { W, H, FL, clamp, wrapA, forkFrame, remaining, actionOutcome, dsin, dcos, datan, datan2, dhypot } from './sim.js';

const CELL = 8, COLS = Math.ceil(W / CELL), ROWS = Math.ceil(H / CELL);
const CLEAR = 15;

function boxDist(x, y, b) {
  const dx = Math.max(b.x - x, 0, x - (b.x + b.w)), dy = Math.max(b.y - y, 0, y - (b.y + b.h));
  return dhypot(dx, dy);
}

function buildGrid(s) {
  const dist = new Float32Array(COLS * ROWS);
  for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) {
    const x = (i + 0.5) * CELL, y = (j + 0.5) * CELL;
    let d = 1e9;
    for (const b of s.obs) { const q = boxDist(x, y, b); if (q < d) d = q; }
    dist[j * COLS + i] = d;
  }
  return { dist };
}

class Heap {
  constructor() { this.a = []; }
  push(n, p) { const a = this.a; a.push([p, n]); let i = a.length - 1; while (i > 0) { const k = (i - 1) >> 1; if (a[k][0] <= a[i][0]) break; [a[k], a[i]] = [a[i], a[k]]; i = k; } }
  pop() { const a = this.a, top = a[0], last = a.pop(); if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return top[1]; }
  get size() { return this.a.length; }
}

export function createAutopilot() {
  let grid = null, gridKey = null;
  const st = { mode: 'plan', path: null, pi: 0, tgt: null, timer: 0, retries: 0, progT: 0, px: 0, py: 0, hornCd: 0, steerSign: 1, stuck: 0, plans: 0, giveups: 0, acted: false, carryBefore: false, lastWhy: '' };

  const cellOf = (x, y) => [clamp(Math.floor(x / CELL), 0, COLS - 1), clamp(Math.floor(y / CELL), 0, ROWS - 1)];
  function blockedFn(s) {
    const pals = s.floor;
    return (i, j) => {
      const d = grid.dist[j * COLS + i];
      if (d < CLEAR) return true;
      const x = (i + 0.5) * CELL, y = (j + 0.5) * CELL;
      for (const p of pals) if (Math.abs(p.x - x) < 26 && Math.abs(p.y - y) < 26) return true;
      return false;
    };
  }
  function costAt(i, j) { const d = grid.dist[j * COLS + i]; return 1 + 3.5 * Math.max(0, (46 - d) / 46); }

  function astar(s, sx, sy, gx, gy) {
    const blocked = blockedFn(s);
    let [si, sj] = cellOf(sx, sy); const [gi, gj] = cellOf(gx, gy);
    // nearest free start cell
    if (blocked(si, sj)) {
      let found = false;
      for (let r = 1; r < 8 && !found; r++) for (let dj = -r; dj <= r && !found; dj++) for (let di = -r; di <= r && !found; di++) {
        const i = si + di, j = sj + dj; if (i < 0 || j < 0 || i >= COLS || j >= ROWS) continue;
        if (!blocked(i, j)) { si = i; sj = j; found = true; }
      }
    }
    const N = COLS * ROWS, g = new Float32Array(N).fill(1e9), from = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
    const h = (i, j) => { const dx = Math.abs(i - gi), dy = Math.abs(j - gj); return (dx + dy - 0.586 * Math.min(dx, dy)); };
    const heap = new Heap(); const s0 = sj * COLS + si; g[s0] = 0; heap.push(s0, h(si, sj));
    const goal = gj * COLS + gi;
    let n = 0;
    while (heap.size && n++ < 40000) {
      const c = heap.pop(); if (closed[c]) continue; closed[c] = 1;
      if (c === goal) break;
      const ci = c % COLS, cj = (c / COLS) | 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const i = ci + di, j = cj + dj; if (i < 0 || j < 0 || i >= COLS || j >= ROWS) continue;
        const k = j * COLS + i; if (closed[k]) continue;
        if (k !== goal && blocked(i, j)) continue;
        if (di && dj && (blocked(ci + di, cj) || blocked(ci, cj + dj))) continue;
        const ng = g[c] + (di && dj ? 1.414 : 1) * costAt(i, j);
        if (ng < g[k]) { g[k] = ng; from[k] = c; heap.push(k, ng + h(i, j)); }
      }
    }
    if (from[goal] < 0 && goal !== s0) return null;
    const pts = [];
    for (let c = goal; c >= 0; c = from[c]) { pts.push({ x: (c % COLS + 0.5) * CELL, y: ((c / COLS | 0) + 0.5) * CELL }); if (c === s0) break; }
    pts.reverse();
    pts[pts.length - 1] = { x: gx, y: gy };
    // string-pull with a generous clearance so the tail does not clip corners
    const clear = (a, b) => {
      const L = dhypot(b.x - a.x, b.y - a.y), n = Math.ceil(L / 4);
      for (let k = 1; k < n; k++) { const x = a.x + (b.x - a.x) * k / n, y = a.y + (b.y - a.y) * k / n; const [i, j] = cellOf(x, y); if (grid.dist[j * COLS + i] < 24 || blocked(i, j)) return false; }
      return true;
    };
    const out = [pts[0]];
    let i = 0;
    while (i < pts.length - 1) {
      let j = pts.length - 1;
      while (j > i + 1 && !clear(pts[i], pts[j])) j--;
      out.push(pts[j]); i = j;
    }
    return out;
  }

  // ------------------------------------------------ choosing work
  const man = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  function sources(s, sku) {
    const out = [];
    for (const sl of s.slots) if (sl.has && sl.sku === sku) out.push({ kind: 'slot', id: sl.id, F: { x: sl.fx, y: sl.fy }, n: { x: sl.nx, y: 0 }, pre: 50, final: 4, sku });
    for (const p of s.floor) if (p.sku === sku) {
      // approach from the side with most room
      let best = null;
      for (let k = 0; k < 4; k++) {
        const ea = p.a + k * Math.PI / 2, ex = dcos(ea), ey = dsin(ea);
        const ax = p.x - ex * 60, ay = p.y - ey * 60;
        const [i, j] = cellOf(ax, ay);
        const room = ax > 20 && ax < W - 20 && ay > 20 && ay < H - 20 ? grid.dist[j * COLS + i] : 0;
        if (!best || room > best.room) best = { room, ex, ey };
      }
      out.push({ kind: 'floor', id: p.id, F: { x: p.x - best.ex * 11, y: p.y - best.ey * 11 }, n: { x: -best.ex, y: -best.ey }, pre: 48, final: 4, sku });
    }
    return out;
  }
  const dockPose = (s, door) => { const d = s.doors.find(d => d.i === door); return { kind: 'dock', door, F: { x: d.x, y: H }, n: { x: 0, y: -1 }, pre: 84, final: 26 }; };
  const poseAt = (g, d) => ({ x: g.F.x + g.n.x * d, y: g.F.y + g.n.y * d });

  function choose(s) {
    const f = s.fork;
    const trucks = s.trucks.filter(t => t.state === 'docked' || t.state === 'arriving');
    const leftOf = t => t.state === 'docked' ? t.left : t.limit + (2.6 - t.st);
    if (f.carry) {
      const c = trucks.filter(t => remaining(t).includes(f.carry.sku)).sort((a, b) => leftOf(a) - leftOf(b));
      if (c.length) return dockPose(s, c[0].door);
      return { kind: 'stash' };
    }
    const here = { x: f.x, y: f.y };
    let best = null;
    for (const t of trucks) {
      const door = { x: t.x, y: H - 40 };
      const need = remaining(t);
      let work = 0, firstSrc = null, firstCost = 1e9;
      for (const k of need) {
        const srcs = sources(s, k);
        if (!srcs.length) { work += 30; continue; }
        let bs = null, bc = 1e9;
        for (const src of srcs) { const p = poseAt(src, src.pre); const c = man(here, p) + man(p, door); if (c < bc) { bc = c; bs = src; } }
        work += 2 * man(poseAt(bs, bs.pre), door) / 105 + 4.5;
        if (bc < firstCost) { firstCost = bc; firstSrc = bs; }
      }
      if (!firstSrc) continue;
      const slack = leftOf(t) - work - firstCost / 210;
      // salvageable trucks first, tightest first; hopeless ones last
      const key = slack < -4 ? 1000 - slack : slack;
      if (!best || key < best.key) best = { key, src: firstSrc, truck: t.id };
    }
    return best ? best.src : { kind: 'idle' };
  }

  // ------------------------------------------------ driving
  // pure pursuit: carrot at exactly `ld` along the path from the closest point on it
  function pursue(s, path, from, ld) {
    const f = s.fork;
    let bi = from, bt = 0, bd = 1e9;
    for (let k = Math.max(0, from - 1); k < Math.min(path.length - 1, from + 3); k++) {
      const a = path[k], b = path[k + 1], vx = b.x - a.x, vy = b.y - a.y, L2 = vx * vx + vy * vy || 1;
      const t = clamp(((f.x - a.x) * vx + (f.y - a.y) * vy) / L2, 0, 1);
      const d = dhypot(a.x + vx * t - f.x, a.y + vy * t - f.y);
      if (d < bd) { bd = d; bi = k; bt = t; }
    }
    let rem = ld, k = bi, t = bt, tx = path[path.length - 1].x, ty = path[path.length - 1].y;
    while (k < path.length - 1) {
      const a = path[k], b = path[k + 1], L = dhypot(b.x - a.x, b.y - a.y), left = L * (1 - t);
      if (left >= rem) { const u = t + rem / (L || 1); tx = a.x + (b.x - a.x) * u; ty = a.y + (b.y - a.y) * u; break; }
      rem -= left; k++; t = 0;
    }
    st.seg = bi;
    return steerTo(f, tx, ty);
  }
  function steerTo(f, tx, ty) {
    const c = dcos(f.a), sn = dsin(f.a);
    const dx = tx - f.x, dy = ty - f.y;
    const lx = dx * c + dy * sn, ly = -dx * sn + dy * c;
    const d2 = Math.max(1, lx * lx + ly * ly);
    const sp = Math.abs(f.fwd);
    const dmax = 1.08 - 0.66 * Math.min(1, sp / 150);
    if (lx < 0) return { steer: Math.sign(ly || 1), behind: true, lx, ly };
    const k = 2 * ly / d2;
    if (Math.abs(datan2(ly, lx)) > 1.1) return { steer: Math.sign(ly), behind: false, lx, ly, ang: Math.abs(datan2(ly, lx)) };
    return { steer: clamp(datan(k * FL.wb) / dmax, -1, 1), behind: false, lx, ly, ang: Math.abs(datan2(ly, lx)) };
  }

  function plan(s) {
    st.plans++;
    st.tgt = choose(s); st.retries = st.retries || 0;
    const f = s.fork;
    if (st.tgt.kind === 'idle') { st.mode = 'idle'; st.timer = 0.5; return; }
    if (st.tgt.kind === 'stash') { st.mode = 'stash'; return; }
    const g = st.tgt;
    const goal = poseAt(g, g.pre + 26);
    const p = astar(s, f.x, f.y, goal.x, goal.y);
    if (!p) { st.mode = 'unstick'; st.timer = 0.5; st.steerSign = -st.steerSign; return; }
    p.push(poseAt(g, g.pre), poseAt(g, g.final + 14));
    st.path = p; st.pi = 0; st.mode = g.kind === 'park' ? 'park' : 'go'; st.progT = 0; st.px = f.x; st.py = f.y;
    st.key = tgtKey(g);
  }
  const tgtKey = g => g.kind + ':' + (g.id ?? g.door ?? '');

  function valid(s, g) {
    if (!g) return false;
    if (g.kind === 'slot') return !s.fork.carry && s.slots[g.id].has;
    if (g.kind === 'floor') return !s.fork.carry && s.floor.some(p => p.id === g.id);
    if (g.kind === 'dock') { const d = s.doors.find(d => d.i === g.door); const t = d.truck && s.trucks.find(t => t.id === d.truck); return !!(s.fork.carry && t && (t.state === 'docked' || t.state === 'arriving') && remaining(t).includes(s.fork.carry.sku)); }
    return true;
  }

  function nearWorker(s) {
    const f = s.fork, c = dcos(f.a) * Math.sign(f.fwd || 1), sn = dsin(f.a) * Math.sign(f.fwd || 1);
    for (const w of s.workers) {
      if (w.down > 0) continue;
      const dx = w.x - f.x, dy = w.y - f.y, lx = dx * c + dy * sn, ly = -dx * sn + dy * c;
      if (lx > -10 && lx < 90 && Math.abs(ly) < 34) return true;
    }
    return false;
  }

  function update(s) {
    const f = s.fork, out = { throttle: 0, steer: 0, action: false, horn: false };
    if (s.phase !== 'play') return out;
    if (!grid || gridKey !== s.obs) { grid = buildGrid(s); gridKey = s.obs; st.mode = 'plan'; }
    st.hornCd -= 1 / 60; st.timer -= 1 / 60;
    let g = st.tgt;
    if (st.mode === 'act' && f.actBuf > 0) { out.throttle = 0.12; return out; } // press is held by the sim; keep rolling in
    if (st.mode === 'act') {
      // one tick after pressing: did it work?
      const ok = g.kind === 'dock' ? !f.carry || f.carry.sku !== st.carrySku : !!f.carry;
      if (!ok) { st.retries++; st.backA = null; } else {
        st.retries = 0;
        // decide where we're heading next so we can back out in a J-turn that points the forks that way
        const nx = choose(s), goal = nx && nx.F ? poseAt(nx, nx.pre) : null;
        st.backA = null;
        if (goal) {
          const dx = goal.x - f.x, dy = goal.y - f.y, L = dhypot(dx, dy) || 1;
          const opts = [[-g.n.y, g.n.x], [g.n.y, -g.n.x], [g.n.x, g.n.y]];
          let best = null, bd = -2;
          for (const [ox, oy] of opts) { const d = (ox * dx + oy * dy) / L; if (d > bd) { bd = d; best = [ox, oy]; } }
          st.backA = datan2(best[1], best[0]);
        }
      }
      st.mode = 'backout'; st.timer = 2.4;
    }
    if ((st.mode === 'go' || st.mode === 'approach') && !valid(s, g)) st.mode = 'plan';
    if (st.mode === 'idle') { if (st.timer <= 0) st.mode = 'plan'; return out; }
    if (st.retries > 3) { st.retries = 0; st.giveups++; st.mode = 'backout'; st.timer = 1.2; st.banned = st.key; }
    if (st.mode === 'plan') { plan(s); g = st.tgt; }

    const slow = nearWorker(s);
    if (slow && st.hornCd <= 0) { out.horn = true; st.hornCd = 1.6; }

    if (st.mode === 'stash') {
      // carrying something nobody wants: find an open bit of floor and set it down there
      if (!f.carry) { st.mode = 'plan'; st.stash = null; return out; }
      const anyNeed = s.trucks.some(t => (t.state === 'docked' || t.state === 'arriving') && remaining(t).includes(f.carry.sku));
      if (anyNeed) { st.mode = 'plan'; st.stash = null; return out; }
      const o = actionOutcome(s);
      if (o.kind === 'floor') { if (Math.abs(f.fwd) < 4 && f.actCd <= 0) out.action = true; return out; }
      if (!st.stash || st.timer <= 0) {
        st.stash = null;
        let best = null;
        for (const y of [500, 545, 630]) for (let x = 100; x <= W - 100; x += 46) {
          if (s.floor.some(p => Math.abs(p.x - x) < 44 && Math.abs(p.y - y) < 44)) continue;
          if (s.obs.some(b => b.k === 'pillar' && Math.abs(b.x + 8 - x) < 44 && Math.abs(b.y + 8 - y) < 44)) continue;
          const d = Math.abs(x - f.x) + Math.abs(y - f.y) + (st.stashBad === x * 1000 + y ? 1e6 : 0);
          if (d > 30 && (!best || d < best.d)) best = { x, y, d };
        }
        const p = best && astar(s, f.x, f.y, best.x, best.y);
        if (!p) { st.mode = 'unstick'; st.timer = 0.5; st.steerSign = -st.steerSign; return out; }
        st.stash = { path: p, key: best.x * 1000 + best.y }; st.timer = 8;
      }
      const p = st.stash.path, end = p[p.length - 1];
      const r = pursue(s, p, 0, clamp(22 + Math.abs(f.fwd) * 0.22, 22, 52));
      const dEnd = dhypot(end.x - f.x, end.y - f.y);
      if (dEnd < 10) { out.throttle = 0; if (Math.abs(f.fwd) < 4) { st.stashBad = st.stash.key; st.stash = null; } return out; }
      const vT = r.behind ? 30 : Math.max(22, Math.min(110, Math.sqrt(2 * 300 * dEnd) + 10, 150 - (r.ang || 0) * 150));
      out.steer = r.steer; out.throttle = vT / 135;
      return out;
    }

    if (st.mode === 'unstick') {
      out.throttle = -0.6; out.steer = st.steerSign;
      if (st.timer <= 0) st.mode = 'plan';
      return out;
    }

    if (st.mode === 'backout') {
      const proj = g && g.n ? (f.x - g.F.x) * g.n.x + (f.y - g.F.y) * g.n.y : 99;
      const clearAt = (g && g.final || 4) + 20, far = g && g.kind === 'dock' ? 120 : 74;
      if (st.backA != null && proj > clearAt) {
        // J-turn: keep reversing and swing the tail so the forks end up pointing at the next job
        const err = wrapA(st.backA - f.a);
        out.throttle = -0.8; out.steer = clamp(-err * 2.2, -1, 1) * (Math.abs(err) > 0.12 ? 1 : 0.5);
        if (Math.abs(err) < 0.3 || proj > far || st.timer <= 0) { out.throttle = 0.3; st.mode = 'plan'; st.backA = null; }
        return out;
      }
      const tgtA = g && g.n ? datan2(-g.n.y, -g.n.x) : f.a;
      const err = wrapA(tgtA - f.a);
      out.throttle = -0.8; out.steer = clamp(-err * 3, -1, 1);
      if ((st.backA == null && proj > (g && g.kind === 'dock' ? 70 : 54)) || st.timer <= 0) { out.throttle = 0; st.mode = 'plan'; st.backA = null; }
      return out;
    }

    if (st.mode === 'go') {
      const p = st.path;
      const ld = clamp(22 + Math.abs(f.fwd) * 0.22, 22, 52);
      const r = pursue(s, p, st.pi, ld);
      st.pi = st.seg;
      const end = p[p.length - 1];
      const dEnd = dhypot(end.x - f.x, end.y - f.y);
      // look ahead for the next bend
      let bend = 0;
      if (st.pi < p.length - 1) {
        const a0 = datan2(p[st.pi].y - f.y, p[st.pi].x - f.x), a1 = datan2(p[st.pi + 1].y - p[st.pi].y, p[st.pi + 1].x - p[st.pi].x);
        bend = Math.abs(wrapA(a1 - a0)) * clamp(1 - dhypot(p[st.pi].x - f.x, p[st.pi].y - f.y) / 120, 0, 1);
      }
      let vT = Math.min(150, Math.sqrt(2 * 380 * dEnd) + 18, Math.max(55, 150 - bend * 60), 150 - Math.abs(r.steer) * 80);
      vT = Math.min(vT, Math.sqrt(2 * (s.ice.length ? 200 : 380) * Math.max(0, dEnd - 10)) + 30);
      if (f.ice) vT = Math.min(vT, 75);
      if (r.behind) vT = 34; else vT = Math.min(vT, Math.max(34, 150 - r.ang * 150));
      if (slow) vT = Math.min(vT, 24);
      vT = Math.max(vT, 22);
      out.steer = r.steer; out.throttle = vT / (f.carry ? 135 : 150);
      // progress watchdog: shoving against something, or not getting anywhere
      if (out.throttle > 0.4 && Math.abs(f.fwd) < 12) st.push = (st.push || 0) + 1 / 60; else st.push = 0;
      if (st.push > 0.5) { st.push = 0; st.stuck++; st.mode = 'unstick'; st.timer = 0.5; st.steerSign = -Math.sign(f.steer || 1); return out; }
      st.progT += 1 / 60;
      if (st.progT > 1.1) {
        const moved = dhypot(f.x - st.px, f.y - st.py);
        st.progT = 0; st.px = f.x; st.py = f.y;
        if (moved < 6) { st.stuck++; st.mode = 'unstick'; st.timer = 0.55; st.steerSign = -Math.sign(f.steer || 1); return out; }
      }
      const proj0 = (f.x - g.F.x) * g.n.x + (f.y - g.F.y) * g.n.y, lat0 = (f.x - g.F.x) * -g.n.y + (f.y - g.F.y) * g.n.x;
      if (dEnd < 24 || (proj0 < g.pre - 8 && Math.abs(lat0) < 12)) { st.mode = 'approach'; st.progT = 0; st.px = f.x; st.py = f.y; }
      return out;
    }

    if (st.mode === 'approach') {
      const proj = (f.x - g.F.x) * g.n.x + (f.y - g.F.y) * g.n.y;
      const lat = (f.x - g.F.x) * -g.n.y + (f.y - g.F.y) * g.n.x;
      const herr = wrapA(datan2(-g.n.y, -g.n.x) - f.a);
      const aimD = Math.max(g.final - 6, proj - 22);
      const aim = poseAt(g, aimD);
      const r = steerTo(f, aim.x, aim.y);
      out.steer = r.steer;
      const vT = clamp((proj - g.final) * 2.4, 16, 70);
      out.throttle = r.behind ? 0.2 : vT / 150;
      // press as soon as the sim says it would work (same rules the touch button label uses)
      const o = actionOutcome(s);
      const ready = g.kind === 'dock' ? o.kind === 'load' && o.door === g.door
        : o.kind === 'lift' && o.best.kind === g.kind && o.best.ref.id === g.id && Math.abs(f.fwd) < 40;
      if (ready) { out.throttle = 0; out.action = true; st.carrySku = f.carry && f.carry.sku; st.mode = 'act'; return out; }
      if (proj <= g.final + 3.5 || (Math.abs(f.fwd) < 3 && proj <= g.final + 9 && st.progT > 0.4)) {
        if (Math.abs(lat) > 16 || Math.abs(herr) > 0.6) { st.retries++; st.mode = 'backout'; st.timer = 1.4; return out; }
        out.throttle = 0; out.action = true; st.carrySku = f.carry && f.carry.sku; st.mode = 'act';
        return out;
      }
      st.progT += 1 / 60;
      if (st.progT > 1.6) {
        const moved = dhypot(f.x - st.px, f.y - st.py); st.progT = 0; st.px = f.x; st.py = f.y;
        if (moved < 5) { st.retries++; st.mode = 'backout'; st.timer = 1.0; }
      }
      return out;
    }
    return out;
  }

  return { update, debug: () => ({ mode: st.mode, tgt: st.tgt && tgtKey(st.tgt), stuck: st.stuck, plans: st.plans, giveups: st.giveups, retries: st.retries, path: st.path }), reset() { st.mode = 'plan'; grid = null; } };
}
