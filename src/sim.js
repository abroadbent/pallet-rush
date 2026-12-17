// Pallet Rush: simulation core.
// Pure data in, pure data out. No DOM, no Math.random, no wall clock.
// Same shift + seed + inputs => identical run, in the browser or in Node.

export const TICK = 1 / 60;
export const W = 1120, H = 760;
export const SLOT_D = 26, BAY = 28, BAYS = 5, PAL = 22, AISLE = 108;
export const SEG = [[80, 220], [284, 424]];
export const DOOR_X = [190, 437, 683, 930];
export const DOOR_W = 64;
// Forklift geometry, measured from the front axle along the heading.
export const FL = { front: 4, rear: -26, tip: 26, hold: 15, half: 12, wb: 22 };
const BODY = [[-8, 12], [-14, 12]];
const CARRY = [FL.hold, 11];

export const SKUS = [
  { id: 'toys', name: 'Toys', color: '#e0453a', icon: 'star' },
  { id: 'tech', name: 'Electronics', color: '#2d74da', icon: 'bolt' },
  { id: 'wrap', name: 'Gift wrap', color: '#a447d4', icon: 'bow' },
  { id: 'cocoa', name: 'Cocoa', color: '#7a4a2e', icon: 'cup' },
  { id: 'trees', name: 'Trees', color: '#23925a', icon: 'tree' },
  { id: 'books', name: 'Books', color: '#ec8a17', icon: 'book' },
  { id: 'lights', name: 'Lights', color: '#13a7ad', icon: 'bulb' },
];
export const SKU = Object.fromEntries(SKUS.map(k => [k.id, k]));

// Work is estItem() seconds, which is about what a good player takes per pallet (the autopilot takes ~0.8x).
// pace: arrival gap = pace * work of the previous truck; below 1 the dock fills up faster than a good
// player can empty it, so trucks stack up at the doors. slack: dock timer = base + slack * work.
// Tuned with tools/balance.mjs (autopilot, human proxy at skill 0.8 and 0.6).
export const SHIFTS = [
  { id: 1, name: 'Early Bird', brief: 'Two doors, small orders. Learn the forks before the rush.', doors: [1, 2], trucks: 6, items: [1, 2], skus: 4, slack: 3.0, pace: 1.5, base: 18, workers: 0, ice: 0, restock: 16 },
  { id: 2, name: 'Cyber Monday', brief: 'Three doors open and the orders are getting bigger.', doors: [0, 1, 2], trucks: 8, items: [1, 3], skus: 5, slack: 3.6, pace: 0.7, base: 12, workers: 0, ice: 0, restock: 18 },
  { id: 3, name: 'Peak Week', brief: 'Pickers are on the floor. Slow down near them, or lean on the horn.', doors: [1, 2, 3], trucks: 9, items: [2, 3], skus: 6, slack: 3.4, pace: 0.75, base: 10, workers: 2, ice: 0, restock: 18 },
  { id: 4, name: 'Snow Day', brief: 'Snow is blowing in at the docks. Ice by the doors: ease off the throttle.', doors: [0, 1, 2, 3], trucks: 9, items: [2, 3], skus: 6, slack: 3.8, pace: 0.85, base: 10, workers: 1, ice: 1, restock: 20 },
  { id: 5, name: 'Last Shipping Day', brief: 'Four doors, big orders, a full floor crew. Pick the truck you can save.', doors: [0, 1, 2, 3], trucks: 11, items: [2, 4], skus: 7, slack: 3.9, pace: 0.9, base: 10, workers: 3, ice: 1, restock: 20 },
  { id: 6, name: 'Christmas Eve', brief: 'Everything at once. Every truck that leaves full is a kid who gets a present.', doors: [0, 1, 2, 3], trucks: 12, items: [2, 4], skus: 7, slack: 3.7, pace: 0.8, base: 10, workers: 3, ice: 1, restock: 22 },
];

// ---------------------------------------------------------------- deterministic math
// Math.sin/cos/tan/atan/atan2 are NOT the same across JS engines or even V8 versions (Node 22's V8
// and current Chromium differ in the last bit for ~3% of inputs, which made browser and Node runs
// diverge within seconds). Everything the sim and autopilot compute goes through these instead:
// only + - * / and Math.sqrt, which IEEE 754 requires to be correctly rounded everywhere.
// Kernels are the fdlibm ones (|x| <= pi/4), evaluated in a fixed order.
const PIO2_1 = 1.57079632673412561417e+00, PIO2_1T = 6.07710050650619224932e-11, INV_PIO2 = 6.36619772367581382433e-01;
function kSin(x) {
  const z = x * x, v = z * x;
  const r = 8.33333333332248946124e-03 + z * (-1.98412698298579493134e-04 + z * (2.75573137070700676789e-06 + z * (-2.50507602534068634195e-08 + z * 1.58969099521155010221e-10)));
  return x + v * (-1.66666666666666324348e-01 + z * r);
}
function kCos(x) {
  const z = x * x;
  const r = z * (4.16666666666666019037e-02 + z * (-1.38888888888741095749e-03 + z * (2.48015872894767294178e-05 + z * (-2.75573143513906633035e-07 + z * (2.08757232129817482790e-09 + z * -1.13596475577881948265e-11)))));
  const hz = 0.5 * z, w = 1 - hz;
  return w + (((1 - w) - hz) + z * r);
}
function reduce(x) { const k = Math.round(x * INV_PIO2); return [x - k * PIO2_1 - k * PIO2_1T, k & 3]; }
export function dsin(x) { const [r, q] = reduce(x); return q === 0 ? kSin(r) : q === 1 ? kCos(r) : q === 2 ? -kSin(r) : -kCos(r); }
export function dcos(x) { const [r, q] = reduce(x); return q === 0 ? kCos(r) : q === 1 ? -kSin(r) : q === 2 ? -kCos(r) : kSin(r); }
export function dtan(x) { const [r, q] = reduce(x); return (q & 1) ? -kCos(r) / kSin(r) : kSin(r) / kCos(r); }
const ATANHI = [4.63647609000806093515e-01, 7.85398163397448278999e-01, 9.82793723247329054082e-01, 1.57079632679489655800e+00];
const ATANLO = [2.26987774529616870924e-17, 3.06161699786838301793e-17, 1.39033110312309984516e-17, 6.12323399573676603587e-17];
export function datan(x) {
  if (x !== x) return x;
  const neg = x < 0; let ax = neg ? -x : x, id = -1;
  if (ax >= 7.378697629483821e19) return neg ? -1.5707963267948966 : 1.5707963267948966;
  if (ax < 0.4375) { if (ax < 7.450580596923828e-9) return x; }
  else if (ax < 1.1875) { if (ax < 0.6875) { id = 0; ax = (2 * ax - 1) / (2 + ax); } else { id = 1; ax = (ax - 1) / (ax + 1); } }
  else if (ax < 2.4375) { id = 2; ax = (ax - 1.5) / (1 + 1.5 * ax); }
  else { id = 3; ax = -1 / ax; }
  const z = ax * ax, w = z * z;
  const s1 = z * (3.33333333333329318027e-01 + w * (1.42857142725034663711e-01 + w * (9.09088713343650656196e-02 + w * (6.66107313738753120669e-02 + w * (4.97687799461593236017e-02 + w * 1.62858201153657823623e-02)))));
  const s2 = w * (-1.99999999998764832476e-01 + w * (-1.11111104054623557880e-01 + w * (-7.69187620504482999495e-02 + w * (-5.83357013379057348645e-02 + w * -3.65315727442169155270e-02))));
  if (id < 0) return neg ? -(ax - ax * (s1 + s2)) : ax - ax * (s1 + s2);
  const r = ATANHI[id] - ((ax * (s1 + s2) - ATANLO[id]) - ax);
  return neg ? -r : r;
}
export function datan2(y, x) {
  if (x !== x || y !== y) return NaN;
  if (x === 0) return y > 0 ? Math.PI / 2 : y < 0 ? -Math.PI / 2 : 0;
  if (y === 0) return x > 0 ? 0 : Math.PI;
  // keep the ratio small so the quotient is accurate, then fold into the right quadrant
  if (Math.abs(y) <= Math.abs(x)) {
    const t = datan(y / x);
    return x > 0 ? t : y > 0 ? t + Math.PI : t - Math.PI;
  }
  const t = datan(x / y);
  return y > 0 ? Math.PI / 2 - t : -Math.PI / 2 - t;
}
export const dhypot = (x, y) => Math.sqrt(x * x + y * y);
// exp(-grip * TICK) for the two grip values (ice 1.4, normal 20), as literals so no libm is involved.
const LAT_KEEP_ICE = 0.9769367838983476, LAT_KEEP = 0.7165313105737893;

export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const wrapA = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

export function rnd(s) {
  let a = (s.rng = (s.rng + 0x6D2B79F5) | 0);
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (s, arr) => arr[Math.floor(rnd(s) * arr.length)];

// ---------------------------------------------------------------- layout
export function makeLayout() {
  const racks = [], slots = [], obs = [], aisles = [];
  obs.push({ x: -60, y: -60, w: W + 120, h: 60, k: 'wall' }, { x: -60, y: H, w: W + 120, h: 60, k: 'wall' },
    { x: -60, y: 0, w: 60, h: H, k: 'wall' }, { x: W, y: 0, w: 60, h: H, k: 'wall' });
  const specs = [];
  let x = 0;
  specs.push({ x, w: SLOT_D, faces: ['E'] }); x += SLOT_D + AISLE;
  for (let i = 0; i < 6; i++) { specs.push({ x, w: 2 * SLOT_D, faces: ['W', 'E'] }); x += 2 * SLOT_D + AISLE; }
  specs.push({ x, w: SLOT_D, faces: ['W'] });
  for (let i = 0; i < specs.length - 1; i++) aisles.push(specs[i].x + specs[i].w + AISLE / 2);
  let group = 0;
  for (const sp of specs) for (const [y0, y1] of SEG) {
    const r = { id: racks.length, x: sp.x, y: y0, w: sp.w, h: y1 - y0 };
    racks.push(r);
    obs.push({ x: r.x, y: r.y, w: r.w, h: r.h, k: 'rack', rack: r.id });
    for (const f of sp.faces) {
      const nx = f === 'E' ? 1 : -1, fx = f === 'E' ? sp.x + sp.w : sp.x;
      for (let b = 0; b < BAYS; b++) {
        const cy = y0 + BAY / 2 + b * BAY;
        slots.push({ id: slots.length, group, rack: r.id, fx, fy: cy, nx, ny: 0, cx: fx - nx * SLOT_D / 2, cy, sku: null, has: false, restock: 0, end: b === 0 || b === BAYS - 1 });
      }
      group++;
    }
  }
  const pillars = [[320, 590], [800, 590]];
  for (const [px, py] of pillars) obs.push({ x: px - 8, y: py - 8, w: 16, h: 16, k: 'pillar' });
  return { racks, slots, obs, aisles, groups: group };
}

// Worker walk graph: aisle centres crossed with the corridors.
function workerGraph(aisles) {
  const ys = [40, 252, 478, 660];
  const nodes = [];
  for (let i = 0; i < aisles.length; i++) for (let j = 0; j < ys.length; j++) nodes.push({ x: aisles[i], y: ys[j], i, j, n: [] });
  const id = (i, j) => i * ys.length + j;
  for (let i = 0; i < aisles.length; i++) for (let j = 0; j < ys.length; j++) {
    const me = nodes[id(i, j)];
    if (j + 1 < ys.length) { me.n.push(id(i, j + 1)); nodes[id(i, j + 1)].n.push(id(i, j)); }
    if (i + 1 < aisles.length) { me.n.push(id(i + 1, j)); nodes[id(i + 1, j)].n.push(id(i, j)); }
  }
  return nodes;
}

// ---------------------------------------------------------------- setup
export function newGame(shiftId, seed = 1) {
  const cfg = SHIFTS[clamp(shiftId | 0, 1, SHIFTS.length) - 1];
  const L = makeLayout();
  const s = {
    v: 1, shift: cfg.id, seed: seed >>> 0, rng: (seed * 2654435761) >>> 0, tick: 0, t: 0, phase: 'play', endT: 0,
    racks: L.racks, slots: L.slots, obs: L.obs, aisles: L.aisles, floor: [], trucks: [], queue: [], doors: [], workers: [], ice: [],
    nodes: workerGraph(L.aisles), skus: [],
    score: 0, loaded: 0, strikes: 0, streak: 0, trucksFull: 0, trucksDone: 0, trucksTotal: cfg.trucks,
    events: [], nextId: 1, hint: null,
    fork: { x: W / 2, y: 540, a: -Math.PI / 2, vx: 0, vy: 0, steer: 0, slip: 0, fwd: 0, carry: null, stun: 0, bumpCd: 0, actCd: 0, actBuf: 0, omega: 0, hornCd: 0, odo: 0 },
    stats: { bumps: 0, hardBumps: 0, spills: 0, violations: 0, rejects: 0, misses: 0, drops: 0, honks: 0, maxPen: 0 },
  };
  for (let i = 0; i < 7; i++) rnd(s);
  // Which SKUs this shift stocks, and where.
  const order = SKUS.map(k => k.id);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd(s) * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  s.skus = order.slice(0, cfg.skus);
  const groups = Array.from({ length: L.groups }, (_, i) => i);
  for (let i = groups.length - 1; i > 0; i--) { const j = Math.floor(rnd(s) * (i + 1)); [groups[i], groups[j]] = [groups[j], groups[i]]; }
  const skuOf = {};
  groups.forEach((g, i) => skuOf[g] = s.skus[i % s.skus.length]);
  for (const sl of s.slots) { sl.sku = skuOf[sl.group]; sl.has = rnd(s) < 0.78; }
  for (let g = 0; g < L.groups; g++) {
    const gs = s.slots.filter(x => x.group === g);
    if (gs.filter(x => x.has).length < 2) { gs[1].has = true; gs[3].has = true; }
  }
  s.doors = cfg.doors.map(i => ({ i, x: DOOR_X[i], truck: 0, freeAt: 0, open: 0 }));
  // Truck queue. Arrivals are paced by the work each order needs.
  const avgX = s.doors.reduce((a, d) => a + d.x, 0) / s.doors.length;
  let e = 1.5;
  for (let i = 0; i < cfg.trucks; i++) {
    const n = cfg.items[0] + Math.floor(rnd(s) * (cfg.items[1] - cfg.items[0] + 1));
    const man = [];
    for (let k = 0; k < n; k++) man.push(pick(s, s.skus));
    man.sort();
    s.queue.push({ id: i + 1, manifest: man, earliest: Math.round(e * 10) / 10, door: null, eta: null });
    const work = man.reduce((a, k) => a + estItem(s, k, avgX), 0);
    e += work * cfg.pace;
  }
  // Pickers
  for (let i = 0; i < cfg.workers; i++) {
    const n = 4 + Math.floor(rnd(s) * (s.nodes.length - 8));
    const nd = s.nodes[n];
    s.workers.push({ id: i, x: nd.x, y: nd.y, from: n, to: nd.n[0], wait: 1 + rnd(s) * 2, down: 0, cd: 0, alert: 0, look: 0, walk: 0, hat: i % 3 });
  }
  if (cfg.ice) {
    for (const d of s.doors) s.ice.push({ x: d.x + (rnd(s) - 0.5) * 20, y: H - 46, rx: 54 + rnd(s) * 14, ry: 34 + rnd(s) * 8 });
    for (let i = 0; i < 2; i++) s.ice.push({ x: 160 + rnd(s) * (W - 320), y: 500 + rnd(s) * 80, rx: 30 + rnd(s) * 16, ry: 18 + rnd(s) * 8 });
  }
  return s;
}

export const cfgOf = s => SHIFTS[s.shift - 1];

// Rough seconds to fetch one pallet of sku and bring it to a door at x.
export function estItem(s, sku, doorX) {
  // from slots that actually have stock (fall back to any slot of that SKU if all are empty)
  let best = 1e9;
  for (let pass = 0; pass < 2 && best === 1e9; pass++) for (const sl of s.slots) if (sl.sku === sku && (sl.has || pass)) {
    const ax = sl.fx + sl.nx * 54;
    const d = Math.abs(ax - doorX) + Math.abs(H - 30 - sl.fy) + 30;
    if (d < best) best = d;
  }
  return 2 * best / 100 + 4.5;
}

// ---------------------------------------------------------------- geometry helpers
export function forkFrame(f) {
  const c = dcos(f.a), s = dsin(f.a);
  return { c, s, at: (d, l = 0) => ({ x: f.x + c * d - s * l, y: f.y + s * d + c * l }) };
}
function circleBox(cx, cy, r, b) {
  const qx = clamp(cx, b.x, b.x + b.w), qy = clamp(cy, b.y, b.y + b.h);
  let dx = cx - qx, dy = cy - qy, d2 = dx * dx + dy * dy;
  if (d2 >= r * r) return null;
  if (d2 > 1e-9) { const d = Math.sqrt(d2); return { nx: dx / d, ny: dy / d, depth: r - d }; }
  // centre inside the box: push out along the shallowest axis
  const l = cx - b.x, rr = b.x + b.w - cx, t = cy - b.y, bt = b.y + b.h - cy;
  const m = Math.min(l, rr, t, bt);
  if (m === l) return { nx: -1, ny: 0, depth: l + r };
  if (m === rr) return { nx: 1, ny: 0, depth: rr + r };
  if (m === t) return { nx: 0, ny: -1, depth: t + r };
  return { nx: 0, ny: 1, depth: bt + r };
}
export function onIce(s, x, y) {
  for (const p of s.ice) { const dx = (x - p.x) / p.rx, dy = (y - p.y) / p.ry; if (dx * dx + dy * dy < 1) return true; }
  return false;
}
export function doorAt(s, x) { return s.doors.find(d => Math.abs(d.x - x) < DOOR_W / 2); }
export function truckById(s, id) { return s.trucks.find(t => t.id === id); }
export function remaining(t) {
  const need = t.manifest.slice();
  for (const k of t.loaded) { const i = need.indexOf(k); if (i >= 0) need.splice(i, 1); }
  return need;
}
// skus wanted right now, with the most urgent seconds-left for each
export function wanted(s) {
  const m = {};
  for (const t of s.trucks) if (t.state === 'docked' || t.state === 'arriving') {
    for (const k of remaining(t)) { const l = t.state === 'docked' ? t.left : t.limit; if (!(k in m) || l < m[k]) m[k] = l; }
  }
  return m;
}

function emit(s, type, o = {}) { if (s.events.length < 400) s.events.push({ type, t: s.t, ...o }); }
function hint(s, text) { s.hint = { text, t: s.t }; emit(s, 'hint', { text }); }

// ---------------------------------------------------------------- step
// inp: { throttle -1..1, steer -1..1, action bool (edge), horn bool (edge) }
export function step(s, inp = {}) {
  const dt = TICK;
  s.tick++; s.t = Math.round(s.tick * dt * 1e6) / 1e6;
  const live = s.phase === 'play';
  trucks(s, dt);
  // a press is judged on the state the player saw (the label, actionOutcome) before this tick's motion
  const pressed = live && inp.action && s.fork.actCd <= 0;
  if (pressed) { s.fork.actCd = 0.22; press(s); }
  drive(s, live ? inp : {}, dt);
  if (live && !pressed) pollBuffer(s, dt);
  if (live && inp.horn && s.fork.hornCd <= 0) { s.fork.hornCd = 0.5; emit(s, 'horn'); s.stats.honks++; for (const w of s.workers) if (dhypot(w.x - s.fork.x, w.y - s.fork.y) < 190) w.alert = 1.4; }
  workers(s, dt);
  for (const sl of s.slots) if (!sl.has && sl.restock > 0 && s.t >= sl.restock) { sl.has = true; sl.restock = 0; emit(s, 'restock', { slot: sl.id }); }
  if (s.phase === 'play') {
    if (s.strikes >= 3) { s.phase = 'failed'; s.endT = s.t; emit(s, 'failed'); }
    else if (!s.queue.length && !s.trucks.length) { s.phase = 'done'; s.endT = s.t; emit(s, 'done'); }
  }
}

function drive(s, inp, dt) {
  const f = s.fork;
  f.bumpCd -= dt; f.actCd -= dt; f.hornCd -= dt; f.stun -= dt;
  if (f.carry && f.carry.anim < 1) f.carry.anim = Math.min(1, f.carry.anim + dt / 0.28);
  let c = dcos(f.a), sn = dsin(f.a);
  let fwd = f.vx * c + f.vy * sn, lat = -f.vx * sn + f.vy * c;
  const ice = onIce(s, f.x - 11 * c, f.y - 11 * sn);
  const trac = ice ? 0.4 : 1;
  const thr = f.stun > 0 ? 0 : clamp(+inp.throttle || 0, -1, 1);
  const st = clamp(+inp.steer || 0, -1, 1);
  const loaded = !!f.carry;
  const vF = loaded ? 135 : 150, vR = loaded ? 92 : 105;
  const acc = (loaded ? 300 : 360) * trac, brake = 760 * trac, coast = (ice ? 70 : 320);
  const toward = (v, tgt, rate) => v < tgt ? Math.min(tgt, v + rate * dt) : Math.max(tgt, v - rate * dt);
  if (Math.abs(thr) > 0.02) {
    const tgt = thr > 0 ? thr * vF : thr * vR;
    if (Math.abs(fwd) > 2 && Math.sign(fwd) !== Math.sign(thr)) fwd = toward(fwd, 0, brake);
    else fwd = toward(fwd, tgt, Math.abs(fwd) > Math.abs(tgt) ? coast : acc);
  } else fwd = toward(fwd, 0, coast);
  const sp = Math.abs(fwd);
  const dmax = 1.08 - 0.66 * Math.min(1, sp / 150);
  f.steer = toward(f.steer, st * dmax, 6.5);
  if (Math.abs(f.steer) > dmax) f.steer = Math.sign(f.steer) * dmax;
  f.vx = fwd * c - lat * sn; f.vy = fwd * sn + lat * c;
  const omega = fwd * dtan(f.steer) / FL.wb;
  f.omega = omega;
  f.a = wrapA(f.a + omega * dt);
  c = dcos(f.a); sn = dsin(f.a);
  fwd = f.vx * c + f.vy * sn; lat = (-f.vx * sn + f.vy * c) * (ice ? LAT_KEEP_ICE : LAT_KEEP);
  f.vx = fwd * c - lat * sn; f.vy = fwd * sn + lat * c;
  f.x += f.vx * dt; f.y += f.vy * dt;
  f.odo += dhypot(f.vx, f.vy) * dt;
  f.fwd = fwd; f.slip = lat; f.ice = ice;
  collide(s, dt);
}

// Collision circles. 'tine' circles (empty forks only) collide with walls, pillars and rack ends, never
// a rack's slot faces or pallets, so the forks cannot poke through the building but still slide into a slot.
const TINE = [20, 6];
function circles(s) {
  const f = s.fork, fr = forkFrame(f), out = [];
  for (const [d, r] of BODY) { const p = fr.at(d); out.push({ x: p.x, y: p.y, r, carry: false, tine: false }); }
  if (f.carry) { const p = fr.at(CARRY[0]); out.push({ x: p.x, y: p.y, r: CARRY[1], carry: true, tine: false }); }
  else { const p = fr.at(TINE[0]); out.push({ x: p.x, y: p.y, r: TINE[1], carry: false, tine: true }); }
  return out;
}
function obsHits(s, cc) {
  const f = s.fork, hits = [];
  for (const b of s.obs) {
    if (cc.carry && f.carry.ghost === b.rack && b.k === 'rack') continue;
    if (cc.x + cc.r < b.x || cc.x - cc.r > b.x + b.w || cc.y + cc.r < b.y || cc.y - cc.r > b.y + b.h) continue;
    const h = circleBox(cc.x, cc.y, cc.r, b); if (!h) continue;
    // empty tines slide into slots on a rack's long faces, but stop at its ends like any wall
    // (only from outside the end: tines already inside a slot are never shoved out sideways)
    if (cc.tine && b.k === 'rack' && (Math.abs(h.ny) <= 0.7 || (cc.y >= b.y && cc.y <= b.y + b.h))) continue;
    h.k = b.k; hits.push(h);
  }
  return hits;
}
// The empty forks are square to a slot face and close enough that touching the rack means "seated".
function seatedSlot(s) {
  const f = s.fork; if (f.carry) return null;
  const fr = forkFrame(f), B = fr.at(FL.front);
  for (const sl of s.slots) {
    const dn = (B.x - sl.fx) * sl.nx + (B.y - sl.fy) * sl.ny;
    if (dn < -4 || dn > 6) continue;
    const lat = (f.y - sl.fy) * sl.nx - (f.x - sl.fx) * sl.ny;
    if (Math.abs(lat) > 10) continue;
    if (-(fr.c * sl.nx + fr.s * sl.ny) < dcos(0.5)) continue;
    return sl;
  }
  return null;
}
const isDockLip = (s, h, cx, cy) => h.k === 'wall' && h.ny < -0.5 && cy > H - 3 && !!doorAt(s, cx);

function collide(s) {
  const f = s.fork;
  let maxImp = 0, carryImp = 0, hitK = null, hitC = null, dockImp = 0, seatImp = 0, seat;
  for (let it = 0; it < 4; it++) {
    let any = false;
    for (const cc of circles(s)) {
      const hits = obsHits(s, cc);
      if (!cc.tine) for (const p of s.floor) {
        const dx = cc.x - p.x, dy = cc.y - p.y, d = dhypot(dx, dy), r = cc.r + 11;
        if (d < r && d > 1e-6) hits.push({ nx: dx / d, ny: dy / d, depth: r - d, k: 'pallet' });
      }
      for (const h of hits) {
        any = true;
        if (it === 0) s.stats.maxPen = Math.max(s.stats.maxPen, h.depth);
        // contact point on the obstacle surface, before the push-out
        const cx = cc.x - h.nx * (cc.r - h.depth), cy = cc.y - h.ny * (cc.r - h.depth);
        f.x += h.nx * h.depth; f.y += h.ny * h.depth;
        cc.x += h.nx * h.depth; cc.y += h.ny * h.depth;
        const vn = f.vx * h.nx + f.vy * h.ny;
        if (vn < 0) {
          const imp = -vn;
          // the dock lip inside a door span: the bumper meets the trailer. Never a crash, never a spill.
          const dock = isDockLip(s, h, cx, cy);
          if (seat === undefined && h.k === 'rack' && !cc.carry) seat = seatedSlot(s);
          const soft = dock || (h.k === 'rack' && !cc.carry && seat && imp < 110);
          if (dock) dockImp = Math.max(dockImp, imp);
          else if (soft) seatImp = Math.max(seatImp, imp);
          else {
            if (imp > maxImp) { maxImp = imp; hitK = h.k; hitC = { cx, cy, nx: h.nx, ny: h.ny }; }
            if (cc.carry) carryImp = Math.max(carryImp, imp);
          }
          // soft contacts stop dead instead of bouncing
          const e = soft ? 1 : 1.25;
          f.vx -= e * vn * h.nx; f.vy -= e * vn * h.ny;
          if (!soft) { f.vx *= 0.97; f.vy *= 0.97; }
        }
      }
    }
    if (!any) break;
  }
  // Static geometry wins: one last obstacle-only pass so a floor pallet can never wedge the body into a rack.
  for (const cc of circles(s)) for (const h of obsHits(s, cc)) {
    f.x += h.nx * h.depth; f.y += h.ny * h.depth; cc.x += h.nx * h.depth; cc.y += h.ny * h.depth;
    const vn = f.vx * h.nx + f.vy * h.ny; if (vn < 0) { f.vx -= vn * h.nx; f.vy -= vn * h.ny; }
  }
  if (f.carry && f.carry.ghost >= 0) {
    const fr = forkFrame(f), p = fr.at(CARRY[0]), r = s.racks[f.carry.ghost];
    if (!circleBox(p.x, p.y, CARRY[1] - 0.5, r)) f.carry.ghost = -1;
  }
  if (maxImp > 24 && f.bumpCd <= 0) {
    f.bumpCd = 0.16; s.stats.bumps++;
    if (maxImp > 95) s.stats.hardBumps++;
    emit(s, 'bump', { s: maxImp, k: hitK, x: f.x, y: f.y, ...hitC });
    if (f.carry && Math.max(carryImp, maxImp) > 118 && f.carry.anim >= 1) {
      const fr = forkFrame(f), p = fr.at(FL.hold);
      emit(s, 'spill', { sku: f.carry.sku, x: p.x, y: p.y });
      s.stats.spills++; s.score = Math.max(0, s.score - 50);
      f.carry = null;
      hint(s, 'Too hard! That pallet hit the floor.');
    }
  } else if (dockImp > 24 && f.bumpCd <= 0) {
    f.bumpCd = 0.16;
    const d = doorAt(s, f.x);
    emit(s, 'dock-bump', { s: dockImp, door: d ? d.i : -1, x: f.x, y: f.y });
  } else if (seatImp > 24 && f.bumpCd <= 0 && seat) {
    f.bumpCd = 0.16;
    emit(s, 'seat', { s: seatImp, slot: seat.id, x: seat.fx, y: seat.fy, nx: seat.nx, ny: seat.ny });
  }
}

// ---------------------------------------------------------------- forks
export function liftTarget(s) {
  const f = s.fork, fr = forkFrame(f), B = fr.at(FL.front), hold = fr.at(FL.hold);
  let best = null, near = null, nearD = 1e9, short = null, empty = null;
  const tip = fr.at(FL.tip);
  for (const sl of s.slots) {
    const dn = (B.x - sl.fx) * sl.nx + (B.y - sl.fy) * sl.ny;
    const lat = (f.y - sl.fy) * sl.nx - (f.x - sl.fx) * sl.ny;
    const align = -(fr.c * sl.nx + fr.s * sl.ny);
    const square = Math.abs(lat) <= 10 && align >= dcos(0.5);
    if (!sl.has) { if (square && dn >= -3 && dn < 60 && (!empty || dn < empty.dn)) empty = { ref: sl, dn }; continue; }
    const dTip = dhypot(tip.x - sl.cx, tip.y - sl.cy);
    if (dTip < nearD) { nearD = dTip; near = sl; }
    if (!square) continue;
    if (dn > 20 && dn < 60) { if (!short || dn < short.dn) short = { ref: sl, dn }; continue; }
    if (dn < -3 || dn > 20) continue;
    const score = Math.abs(lat) + dn * 0.3 + (1 - align) * 40;
    if (!best || score < best.score) best = { kind: 'slot', ref: sl, score, x: sl.cx, y: sl.cy, sku: sl.sku };
  }
  for (const p of s.floor) {
    const d = dhypot(hold.x - p.x, hold.y - p.y);
    if (d < nearD + 0.01) { nearD = d; near = p; }
    if (d > 9) continue;
    let ok = false;
    for (let k = 0; k < 4; k++) { const ea = p.a + k * Math.PI / 2; if (dcos(f.a - ea) > dcos(0.5)) ok = true; }
    if (!ok) continue;
    const score = d;
    if (!best || score < best.score) best = { kind: 'floor', ref: p, score, x: p.x, y: p.y, sku: p.sku };
  }
  return { best, near, nearD, short, empty };
}

// The hold point is lined up with an active door and deep enough to load. 24 px either side of the
// door centre (the door is 64 wide), forks within 0.7 rad of straight in.
export const DOCK_TOL = DOOR_W / 2 - 8;
export function dockTarget(s) {
  const f = s.fork, fr = forkFrame(f), p = fr.at(FL.hold);
  if (fr.s < dcos(0.7)) return null;
  if (p.y < H - 30) return null;
  const d = s.doors.find(d => Math.abs(d.x - p.x) <= DOCK_TOL);
  return d || null;
}
// In front of an active door: a press here never sets the pallet on the floor.
const DOOR_ZONE_Y = H - 72;
function doorZone(s, p) { return p.y > DOOR_ZONE_Y ? s.doors.find(d => Math.abs(d.x - p.x) < DOOR_W / 2 + 4) || null : null; }
const FLOOR_MAX_V = 35, RACK_CLEAR = 36;

// What pressing the action button would do right now, by exactly the rules step() applies.
// kind: 'lift' | 'none' (nothing to lift) | 'load' | 'reject' (wrong order / truck leaving / no truck)
//     | 'wait' (truck still backing in) | 'lineup' (at a door but not lined up) | 'floor' (sets it down)
//     | 'blocked' (floor drop refused: moving, no room, too close to a rack)
// door: door index for the door kinds. text: the hint the sim would show.
// Why door z would refuse the pallet on the forks (reject / wait), or null if it takes it.
function doorRefusal(s, z) {
  const f = s.fork, n = z.i + 1, t = z.truck && truckById(s, z.truck);
  if (!t) return { kind: 'reject', door: z.i, text: `No truck at door ${n} yet.` };
  if (t.state === 'arriving') return { kind: 'wait', door: z.i, truck: t.id, text: 'Hold on, the truck is still backing in.' };
  if (t.state !== 'docked') return { kind: 'reject', door: z.i, truck: t.id, text: 'That truck is pulling out.' };
  if (!remaining(t).includes(f.carry.sku)) return { kind: 'reject', door: z.i, truck: t.id, sku: f.carry.sku, text: `Door ${n} has no ${SKU[f.carry.sku].name} on its order.` };
  return null;
}
export function actionOutcome(s) {
  const f = s.fork, fr = forkFrame(f), p = fr.at(FL.hold);
  if (!f.carry) {
    const L = liftTarget(s);
    if (L.best) return { kind: 'lift', best: L.best };
    const text = L.empty && (!L.short || L.empty.dn <= L.short.dn) ? 'That slot is empty. It restocks soon.' : L.short ? 'Drive in a little further.' : L.empty ? 'That slot is empty. It restocks soon.'
      : L.nearD < 46 ? 'Square up: drive the forks straight in.' : 'Nothing on the forks. Drive into a pallet.';
    return { kind: 'none', text };
  }
  const z = doorZone(s, p);
  if (z) {
    const n = z.i + 1, t = z.truck && truckById(s, z.truck);
    const no = doorRefusal(s, z); if (no) return no;
    if (dockTarget(s) === z) return { kind: 'load', door: z.i, truck: t.id };
    const xOk = Math.abs(z.x - p.x) <= DOCK_TOL && fr.s >= dcos(0.7);
    return { kind: 'lineup', door: z.i, truck: t.id, text: xOk ? `Drive up to door ${n}.` : `Line up with door ${n}.` };
  }
  if (Math.abs(f.fwd) > FLOOR_MAX_V) return { kind: 'blocked', text: 'Stop to set it down.' };
  const r = 11;
  let ok = p.x > r && p.x < W - r && p.y > r && p.y < H - r;
  for (const b of s.obs) if (ok && circleBox(p.x, p.y, r - 1.5, b)) ok = false;
  for (const q of s.floor) if (ok && dhypot(q.x - p.x, q.y - p.y) < 21) ok = false;
  if (!ok) return { kind: 'blocked', text: 'No room to set it down here.' };
  for (const rk of s.racks) if (circleBox(p.x, p.y, RACK_CLEAR, rk)) return { kind: 'blocked', text: 'Keep the aisle clear. Set it down away from the racks.' };
  return { kind: 'floor' };
}
export const dropOutcome = s => actionOutcome(s).kind;

// A press that is a little early (rolling forward toward a slot or a door) is held for a moment and
// fires as soon as it would lift or load, instead of missing or dropping on the floor.
const BUFFER_T = 0.35;
// Carrying, forks facing the dock and rolling in: where the hold point will cross the loading line,
// projected along the heading, is inside a door span. Angled approaches count, not only straight ones.
function headingForDoor(s) {
  const f = s.fork, fr = forkFrame(f), p = fr.at(FL.hold);
  if (!f.carry || fr.s <= 0.75 || p.y <= H - 160) return null;
  const k = Math.max(0, (H - 15 - p.y) / fr.s), px = p.x + fr.c * k;
  return s.doors.find(d => Math.abs(d.x - px) <= DOOR_W / 2) || null;
}
function wantsBuffer(s, o) {
  const f = s.fork;
  if (f.fwd < 15) return false;
  if (o.kind === 'none') { const L = liftTarget(s); return !!L.short || L.nearD < 46; }
  if (o.kind === 'lineup' || o.kind === 'blocked' || o.kind === 'floor') return !!headingForDoor(s);
  return false;
}
// What a press made right now will end up doing, for the touch label: the immediate outcome, or
// { kind: 'held', toward: 'load' | 'lift', door?, text? } when the sim would hold the press and wait.
export function pressOutcome(s) {
  const o = actionOutcome(s);
  if (o.kind === 'lift' || o.kind === 'load' || !wantsBuffer(s, o)) return o;
  if (!s.fork.carry) return { kind: 'held', toward: 'lift', from: o.kind };
  const d = headingForDoor(s), no = doorRefusal(s, d);
  // rolling at a door that will refuse it: say so now (the held press ends with the same answer)
  return no || { kind: 'held', toward: 'load', door: d.i, from: o.kind };
}
const outcomeCopy = o => ({ kind: o.kind, door: o.door, truck: o.truck, sku: o.sku, text: o.text });
function press(s) {
  const f = s.fork, o = actionOutcome(s);
  if (o.kind === 'lift' || o.kind === 'load') { f.actBuf = 0; act(s, o); return; }
  if (wantsBuffer(s, o)) {
    f.actBuf = BUFFER_T; f.actBufMax = s.t + BUFFER_MAX;
    // remember what the press meant: a press aimed at a door must never end as a floor drop
    const d = f.carry && headingForDoor(s);
    f.actBufO = o.kind === 'lineup' || o.kind === 'reject' || o.kind === 'wait' ? outcomeCopy(o)
      : d ? { kind: 'lineup', door: d.i, text: `Line up with door ${d.i + 1}.` } : null;
    return;
  }
  f.actBuf = 0; act(s, o);
}
// while the forklift keeps rolling in, the held press stays alive (up to BUFFER_MAX)
const BUFFER_MAX = 1.2;
function pollBuffer(s, dt) {
  const f = s.fork;
  if (!(f.actBuf > 0)) return;
  const o = actionOutcome(s);
  f.actBuf -= dt;
  if (o.kind === 'lift' || o.kind === 'load') { f.actBuf = 0; f.actBufO = null; act(s, o); }
  else if (f.actBuf <= 0) {
    if (s.t < f.actBufMax && wantsBuffer(s, o)) f.actBuf = dt;
    else {
      f.actBuf = 0;
      const orig = f.actBufO; f.actBufO = null;
      // the forklift rolled out of the door zone or stopped short: explain instead of dropping
      act(s, orig && f.carry && (o.kind === 'floor' || o.kind === 'blocked') ? orig : o);
    }
  }
}
function act(s, o) {
  const f = s.fork;
  switch (o.kind) {
    case 'lift': return lift(s, o.best);
    case 'none': s.stats.misses++; emit(s, 'miss'); hint(s, o.text); return;
    case 'blocked': s.stats.misses++; emit(s, 'miss', { reason: 'blocked' }); hint(s, o.text); return;
    case 'wait': s.stats.rejects++; emit(s, 'reject', { door: o.door, reason: 'wait' }); hint(s, o.text); return;
    case 'lineup': emit(s, 'reject', { door: o.door, reason: 'lineup' }); hint(s, o.text); return;
    case 'reject':
      if (o.sku) s.stats.rejects++;
      emit(s, 'reject', { door: o.door, sku: o.sku, reason: o.sku ? 'order' : o.truck ? 'leaving' : 'empty' }); hint(s, o.text); return;
    case 'load': return load(s, o);
    case 'floor': {
      const p = forkFrame(f).at(FL.hold);
      s.floor.push({ id: f.carry.id, sku: f.carry.sku, x: p.x, y: p.y, a: f.a });
      // setting it down stops the forklift: no rolling straight into the pallet just placed
      const c = dcos(f.a), sn = dsin(f.a), v = f.vx * c + f.vy * sn;
      if (v > 0) { f.vx -= v * c; f.vy -= v * sn; f.fwd = 0; }
      s.stats.drops++;
      emit(s, 'drop', { sku: f.carry.sku, x: p.x, y: p.y });
      f.carry = null;
    }
  }
}

function lift(s, best) {
  const f = s.fork;
  if (best.kind === 'slot') {
    const sl = best.ref;
    sl.has = false; sl.restock = s.t + cfgOf(s).restock;
    f.carry = { sku: sl.sku, fx: sl.cx, fy: sl.cy, anim: 0, ghost: sl.rack, id: s.nextId++ };
  } else {
    const p = best.ref;
    s.floor.splice(s.floor.indexOf(p), 1);
    f.carry = { sku: p.sku, fx: p.x, fy: p.y, anim: 0, ghost: -1, id: s.nextId++ };
  }
  emit(s, 'lift', { sku: f.carry.sku, x: best.x, y: best.y });
}

function load(s, o) {
  const f = s.fork, p = forkFrame(f).at(FL.hold);
  const d = s.doors.find(d => d.i === o.door), t = truckById(s, d.truck);
  t.loaded.push(f.carry.sku);
  s.loaded++;
  const pts = 100 + 20 * Math.min(s.streak, 5);
  s.score += pts;
  emit(s, 'load', { door: d.i, truck: t.id, sku: f.carry.sku, x: p.x, y: p.y, pts, slot: t.loaded.length - 1 });
  f.carry = null;
  if (!remaining(t).length) {
    const bonus = Math.round(t.left) * 20;
    s.score += bonus; s.trucksFull++; s.streak++;
    t.state = 'leaving'; t.st = 0; t.full = true;
    emit(s, 'full', { door: d.i, truck: t.id, bonus, streak: s.streak });
  }
}

// ---------------------------------------------------------------- trucks
// Driver warnings: [seconds left, level]. 20s is about one pallet trip, so the first honk is actionable.
export const HONKS = [[20, 1], [10, 2], [4, 3]];
function trucks(s, dt) {
  const cfg = cfgOf(s);
  for (const d of s.doors) {
    const t = d.truck && truckById(s, d.truck);
    const want = t && (t.state === 'docked' || (t.state === 'arriving' && t.st > 1.6) || (t.state === 'leaving' && t.st < 0.5)) ? 1 : 0;
    d.open = clamp(d.open + (want ? 1 : -1) * dt / 0.55, 0, 1);
  }
  // The next truck in the queue is told its door as soon as one has no truck at it, so the HUD can
  // show "Next truck: door N in Xs" with its order. q.door (door index or null) and q.eta (sim seconds).
  if (s.phase === 'play' && s.queue.length) {
    const q = s.queue[0];
    if (q.door == null) {
      const free = s.doors.filter(d => !d.truck);
      if (free.length) { const d = free[Math.floor(rnd(s) * free.length)]; q.door = d.i; }
    }
    if (q.door != null) {
      const d = s.doors.find(d => d.i === q.door);
      q.eta = Math.max(q.earliest, d.freeAt);
      if (!d.truck && s.t >= q.eta) {
        s.queue.shift();
        const work = q.manifest.reduce((a, k) => a + estItem(s, k, d.x), 0);
        const limit = Math.round(cfg.base + cfg.slack * work);
        s.trucks.push({ id: q.id, door: d.i, x: d.x, manifest: q.manifest, loaded: [], state: 'arriving', st: 0, limit, left: limit, honk: 0, full: false });
        d.truck = q.id;
        emit(s, 'arrive', { door: d.i, truck: q.id });
      }
    }
  }
  for (const t of s.trucks.slice()) {
    t.st += dt;
    if (t.state === 'arriving' && t.st >= 2.6) { t.state = 'docked'; t.st = 0; emit(s, 'docked', { door: t.door, truck: t.id }); }
    else if (t.state === 'docked' && s.phase === 'play') {
      const before = t.left;
      t.left = Math.max(0, t.left - dt);
      for (const [mark, lvl] of HONKS) if (before > mark && t.left <= mark) { t.honk = lvl; emit(s, 'honk', { door: t.door, truck: t.id, level: lvl, left: mark }); }
      if (t.left <= 0) {
        t.state = 'leaving'; t.st = 0; t.full = false;
        s.strikes++; s.streak = 0;
        emit(s, 'short', { door: t.door, truck: t.id, missing: remaining(t).length, strikes: s.strikes });
      }
    } else if (t.state === 'leaving' && t.st >= 3.2) {
      s.trucks.splice(s.trucks.indexOf(t), 1);
      s.trucksDone++;
      const d = s.doors.find(d => d.i === t.door);
      d.truck = 0; d.freeAt = s.t + 1.2;
      emit(s, 'gone', { door: t.door, truck: t.id, full: t.full });
    }
  }
}

// ---------------------------------------------------------------- pickers
function workers(s, dt) {
  const f = s.fork;
  const spd = dhypot(f.vx, f.vy);
  const cs = circles(s);
  for (const w of s.workers) {
    w.cd -= dt; w.alert -= dt; w.look -= dt;
    if (w.down > 0) { w.down -= dt; continue; }
    const dx = w.x - f.x, dy = w.y - f.y, dist = dhypot(dx, dy);
    const toward = dist > 1 ? (f.vx * dx + f.vy * dy) / dist : 0;
    let mx = 0, my = 0;
    if (w.alert > 0 || (dist < 62 && toward > 28)) {
      // step out of the forklift's line of travel
      const vx = spd > 5 ? f.vx / spd : dcos(f.a), vy = spd > 5 ? f.vy / spd : dsin(f.a);
      let px = -vy, py = vx;
      if (px * dx + py * dy < 0) { px = -px; py = -py; }
      mx = px * 74; my = py * 74; w.look = 0.6;
    } else if (w.wait > 0) {
      w.wait -= dt;
    } else {
      const to = s.nodes[w.to];
      const ex = to.x - w.x, ey = to.y - w.y, ed = dhypot(ex, ey);
      if (ed < 2) {
        const nb = to.n.filter(n => n !== w.from);
        w.from = w.to; w.to = nb.length ? pick(s, nb) : w.from;
        if (rnd(s) < 0.35) w.wait = 0.6 + rnd(s) * 1.6;
      } else {
        // pause if the forklift is parked right in the path
        const ahead = (f.x - w.x) * ex / ed + (f.y - w.y) * ey / ed;
        const side = Math.abs(-(f.x - w.x) * ey / ed + (f.y - w.y) * ex / ed);
        if (!(ahead > 0 && ahead < 46 && side < 26)) { mx = ex / ed * 36; my = ey / ed * 36; }
      }
    }
    w.walk += dhypot(mx, my) * dt;
    let nx = w.x + mx * dt, ny = w.y + my * dt;
    for (const b of s.obs) { const h = circleBox(nx, ny, 8, b); if (h) { nx += h.nx * h.depth; ny += h.ny * h.depth; } }
    if (mx || my) w.dir = datan2(my, mx);
    w.x = nx; w.y = ny;
    // contact with the forklift
    for (const c of cs) {
      const ddx = w.x - c.x, ddy = w.y - c.y, d = dhypot(ddx, ddy), r = c.r + 8;
      if (d >= r || d < 1e-6) continue;
      // closing speed of this circle's contact point (v + omega x r) toward the picker
      const rx = c.x - f.x, ry = c.y - f.y, pvx = f.vx - f.omega * ry, pvy = f.vy + f.omega * rx;
      const closing = (pvx * ddx + pvy * ddy) / d;
      if (closing > 45 && w.cd <= 0) {
        w.down = 2.4; w.cd = 3.5; w.dir = datan2(ddy, ddx);
        f.vx *= 0.1; f.vy *= 0.1; f.stun = 0.7;
        s.score = Math.max(0, s.score - 100); s.stats.violations++;
        emit(s, 'oops', { x: w.x, y: w.y });
        hint(s, 'Watch the pickers! Safety violation, -100.');
      }
      w.x += ddx / d * (r - d); w.y += ddy / d * (r - d);
    }
  }
}
