// Pallet Rush: game shell. Owns the clock, screens, HUD, audio and the test API (window.PR).
import { newGame, step, TICK, SHIFTS, SKU, remaining, wanted, actionOutcome, pressOutcome, forkFrame, FL } from './sim.js';
import { createAutopilot } from './autopilot.js';
import { createRenderer, ICONS } from './render.js';
import { createAudio } from './audio.js';
import { createInput } from './input.js';

const $ = id => document.getElementById(id);
const canvas = $('c');
const R = createRenderer(canvas);
const A = createAudio();
const I = createInput({ stickZone: $('tz'), knob: $('sk'), base: $('sb'), actBtn: $('act'), hornBtn: $('hornb') });
const svg = (name, cls = 'i') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="${ICONS[name]}"/></svg>`;
const SPK = on => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9h4l5-4v14l-5-4H3z"/>${on ? '<path d="M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2"/>' : '<path d="M15 9l6 6M21 9l-6 6" stroke="currentColor" stroke-width="2"/>'}</svg>`;

// ---------------------------------------------------------------- URL: ?shift=3&seed=7&auto=1&paused=1&speed=4&debug=1  or  #shift-3-seed-7-auto-paused
// Hash tokens override query params (the hash is what the game itself writes). hashOnly reads just the hash.
function parseURL(hashOnly = false) {
  const q = new URLSearchParams(hashOnly ? '' : location.search), o = {};
  const toks = location.hash.replace(/^#/, '').toLowerCase().split('-').filter(Boolean);
  const after = n => { const i = toks.indexOf(n); return i >= 0 && /^\d+$/.test(toks[i + 1] || '') ? +toks[i + 1] : null; };
  const num = (n, def = null) => { const h = after(n); if (h !== null) return h; const v = q.get(n); return v !== null && /^\d+$/.test(v) ? +v : def; };
  const flag = n => toks.includes(n) || q.get(n) === '1';
  o.shift = Math.min(SHIFTS.length, num('shift') || 0) || null;
  o.seed = num('seed');
  o.auto = flag('auto');
  o.paused = flag('paused');
  o.speed = +(after('speed') || q.get('speed') || 1) || 1;
  o.debug = flag('debug');
  o.mute = flag('mute');
  o.touch = flag('touch');
  return o;
}
const url = parseURL();
// The URL follows the game: #shift-N-seed-S(-auto) while playing, nothing on the title screen.
// Query params that pick a shift are dropped too, so a reload from the menu stays on the menu.
function writeURL(hash) {
  try {
    const q = new URLSearchParams(location.search);
    for (const k of ['shift', 'seed', 'auto', 'paused']) q.delete(k);
    const qs = q.toString();
    history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + (hash ? '#' + hash : ''));
  } catch { }
}
// '-paused' only while the clock is held (test links); resuming drops it so a reload opens the brief.
function writePlayURL() { if (s && !attract) writeURL(`shift-${s.shift}-seed-${s.seed}${auto ? '-auto' : ''}${clockPaused ? '-paused' : ''}`); }
const navType = (() => { try { return performance.getEntriesByType('navigation')[0]?.type || ''; } catch { return ''; } })();

// ---------------------------------------------------------------- persistence
let prog = { best: {} };
try {
  const p = JSON.parse(localStorage.getItem('pr.progress') || 'null');
  if (p && typeof p === 'object' && p.best && typeof p.best === 'object' && !Array.isArray(p.best)) {
    // keep only well-formed records; anything else is ignored rather than trusted
    for (const [k, v] of Object.entries(p.best)) {
      const n = +k;
      if (n >= 1 && n <= SHIFTS.length && v && typeof v === 'object' && Number.isFinite(+v.stars) && Number.isFinite(+v.score))
        prog.best[n] = { stars: Math.max(0, Math.min(3, Math.round(+v.stars))), score: Math.max(0, Math.round(+v.score)) };
    }
  }
} catch { }
const save = () => { try { localStorage.setItem('pr.progress', JSON.stringify(prog)); } catch { } };
const unlocked = n => n === 1 || (prog.best[n - 1]?.stars || 0) > 0;

// ---------------------------------------------------------------- state
let s = null, ap = createAutopilot(), auto = false, screen = 'title', attract = false;
let clockPaused = url.paused, speed = url.speed > 0 ? url.speed : 1, acc = 0, lastNow = performance.now() / 1000;
let resultsShown = false, tutorial = 0, stepping = false;
let lastInput = { throttle: 0, steer: 0 }, scrapeV = 0, missUntil = {}, departed = new Set();
const log = [];
const randomSeed = () => (Date.now() % 100000) | 0;
if (url.mute) A.setMuted(true);

function setScreen(name) {
  screen = name;
  for (const [id, n] of [['sTitle', 'title'], ['sBrief', 'brief'], ['sPause', 'pause'], ['sRes', 'results']]) $(id).hidden = n !== name;
  $('hud').hidden = !(name === 'play' || name === 'pause' || name === 'results');
  document.body.classList.toggle('playing', name === 'play');
  if (name === 'title') { renderShiftList(); writeURL(''); }
  measureHud();
  const focus = { title: () => document.querySelector('.sh:not([disabled])'), brief: () => $('bGo'), pause: () => $('pResume'), results: () => $('rNext').hidden ? $('rRetry') : $('rNext') }[name];
  if (focus) setTimeout(() => focus()?.focus({ preventScroll: true }), 30);
}

function startShift(n, seed, opts = {}) {
  s = newGame(n, seed ?? randomSeed());
  ap = createAutopilot(); ap.reset();
  auto = !!opts.auto; attract = !!opts.attract; resultsShown = false; acc = 0; log.length = 0;
  missUntil = {}; departed = new Set(); lastInput = { throttle: 0, steer: 0 }; scrapeV = 0;
  tutorial = s.shift === 1 && !attract && !(prog.best[1]?.stars) ? 1 : 0;
  R.prev(s);
  if (!attract) {
    clockPaused = !!opts.paused;
    buildBoard(); updateHud(true);
    setScreen('play'); A.play('start');
    writePlayURL();
  }
  lastNow = performance.now() / 1000;
  I.clear(); // nothing pressed before the shift (the Enter/Space that started it) carries into it
  return s;
}

let briefSeed;
function showBrief(n, seed) {
  briefSeed = seed;
  const c = SHIFTS[n - 1];
  $('bTag').textContent = `SHIFT ${n} OF ${SHIFTS.length}`;
  $('bName').textContent = c.name;
  $('bText').textContent = c.brief;
  $('bFacts').innerHTML = [[c.doors.length, 'dock doors'], [c.trucks, 'trucks'], [`${c.items[0]}–${c.items[1]}`, 'pallets per truck'], [c.workers || 'none', 'pickers on the floor']]
    .map(([v, l]) => `<div><b>${v}</b><small>${l}</small></div>`).join('');
  const b = prog.best[n];
  $('bNote').textContent = b ? `Best: ${'★'.repeat(b.stars)}${'☆'.repeat(3 - b.stars)}  ${b.score.toLocaleString()} points` : 'Three trucks leaving short ends the shift.';
  $('bGo').onclick = () => { A.init(); startShift(n, briefSeed); };
  setScreen('brief');
}

function renderShiftList() {
  $('shiftList').innerHTML = SHIFTS.map(c => {
    const b = prog.best[c.id], st = b?.stars || 0, ok = unlocked(c.id);
    return `<button class="sh" data-n="${c.id}" ${ok ? '' : 'disabled'}><b>SHIFT ${c.id}</b><span>${c.name}</span>
      <small>${ok ? `${c.doors.length} doors · ${c.trucks} trucks` : `Finish shift ${c.id - 1} to unlock`}</small>
      <span class="stars">${[0, 1, 2].map(i => `<span class="${i < st ? 'on' : ''}">★</span>`).join('')}</span></button>`;
  }).join('');
  for (const b of document.querySelectorAll('.sh')) b.onclick = () => { A.init(); A.play('click'); showBrief(+b.dataset.n); };
}

// ---------------------------------------------------------------- HUD
const chip = (k, ok) => `<span class="chip${ok ? ' ok' : ''}" style="background:${SKU[k].color}" title="${SKU[k].name}">${svg(SKU[k].icon)}</span>`;
function buildBoard() {
  $('board').innerHTML = s.doors.map(d => `<div class="door idle" id="door${d.i}"><span class="n">${d.i + 1}</span><span class="it"></span><span class="sec"></span><span class="bar"><i></i></span></div>`).join('')
    + '<div class="door next" id="nextTruck" style="display:none"><span class="n">NEXT</span><span class="it"></span><span class="sec"></span></div>';
  $('hShift').textContent = `SHIFT ${s.shift}`;
  $('hName').textContent = SHIFTS[s.shift - 1].name;
  hudCache = {};
}
// What the touch action button says, from the same rules the sim applies to a press (sim.pressOutcome:
// the immediate outcome, or 'held' when the sim will hold the press until the forks reach the slot/door).
// cls: '' yellow, 'go' green (it will load), 'no' red (it will be refused).
function actionLabel(o) {
  switch (o.kind) {
    case 'lift': return { t: 'LIFT', cls: '' };
    case 'held': return { t: o.toward === 'load' ? 'LOAD' : 'LIFT', cls: 'idle' };
    case 'none': return { t: 'LIFT', cls: 'idle' };
    case 'load': return { t: 'LOAD', cls: 'go' };
    case 'floor': return { t: 'DROP', cls: '' };
    case 'wait': return { t: 'WAIT', cls: 'no' };
    case 'lineup': return { t: 'LINE UP', cls: '' };
    case 'reject': return o.sku ? { t: 'WRONG DOOR', cls: 'no' } : o.truck ? { t: 'TOO LATE', cls: 'no' } : { t: 'NO TRUCK', cls: 'no' };
    case 'blocked': return /^Stop/.test(o.text || '') ? { t: 'STOP', cls: 'idle' } : { t: 'NO ROOM', cls: 'idle' };
    default: return { t: s?.fork.carry ? 'DROP' : 'LIFT', cls: '' };
  }
}
let hudCache = {}, actNow = { t: 'LIFT', cls: '' };
function updateHud(force) {
  if (!s) return;
  const set = (k, v, fn) => { if (force || hudCache[k] !== v) { hudCache[k] = v; fn(v); } };
  set('score', s.score, v => $('score').textContent = v.toLocaleString());
  set('strikes', s.strikes, v => [...$('strikes').children].forEach((el, i) => el.classList.toggle('x', i < v)));
  const left = s.trucksTotal - s.trucksDone;
  set('left', left, v => $('hLeft').textContent = `${v} truck${v === 1 ? '' : 's'} to go`);
  const carry = s.fork.carry?.sku, q = s.queue[0];
  for (const d of s.doors) {
    const t = d.truck && s.trucks.find(t => t.id === d.truck);
    const el = $('door' + d.i); if (!el) continue;
    const nextHere = !t && q && q.door === d.i;
    const sig = t ? `${t.id}:${t.state}:${t.loaded.length}` : nextHere ? 'next' : 'none';
    if (force || el.dataset.sig !== sig) {
      el.dataset.sig = sig;
      const it = el.querySelector('.it');
      if (!t || t.state === 'leaving') { it.innerHTML = t ? (t.full ? 'pulling out' : 'left short') : nextHere ? 'next truck' : (s.queue.length ? 'waiting' : 'closed'); }
      else {
        const done = t.loaded.slice(), html = [];
        for (const k of t.manifest) { const i = done.indexOf(k); const ok = i >= 0; if (ok) done.splice(i, 1); html.push(chip(k, ok)); }
        it.innerHTML = html.join('');
      }
      el.classList.toggle('idle', !t || t.state === 'leaving');
    }
    // a truck that left short shows MISSED for 3 s of game time (pausing holds it)
    const miss = s.t < (missUntil[d.i] ?? -1);
    if (el.classList.contains('miss') !== miss) el.classList.toggle('miss', miss);
    const secs = t && t.state === 'docked' ? Math.ceil(t.left) : t && t.state === 'arriving' ? t.limit : '';
    const cls = t && t.state === 'docked' ? (t.left <= 5 ? 'hot' : t.left <= 10 ? 'warn' : '') : '';
    const pct = t ? (t.state === 'docked' ? t.left / t.limit : t.state === 'arriving' ? 1 : 0) : 0;
    const want = !!(t && carry && (t.state === 'docked' || t.state === 'arriving') && remaining(t).includes(carry));
    const k = `${secs}|${cls}|${Math.round(pct * 200)}|${want}`;
    if (force || el.dataset.k !== k) {
      el.dataset.k = k;
      el.querySelector('.sec').textContent = secs;
      el.classList.toggle('warn', cls === 'warn'); el.classList.toggle('hot', cls === 'hot'); el.classList.toggle('want', want);
      el.querySelector('.bar i').style.width = (pct * 100).toFixed(1) + '%';
    }
  }
  // next truck in the queue: its order, its door once one is free, and a countdown to its arrival
  const nx = $('nextTruck');
  if (nx) {
    const eta = q && q.eta != null ? Math.max(0, Math.ceil(q.eta - s.t)) : null;
    set('nextM', q ? `${q.id}:${q.manifest.join(',')}` : '', v => {
      nx.style.display = v ? '' : 'none'; // .door.next sets display, so [hidden] alone would not hide it
      if (q) nx.querySelector('.it').innerHTML = q.manifest.map(k => chip(k, false)).join('');
    });
    set('nextS', q ? `${q.door}|${eta}` : '', () => {
      if (!q) return;
      const sec = nx.querySelector('.sec');
      sec.innerHTML = q.door != null ? `<small>DOOR ${q.door + 1}</small>${eta}s` : '<small>WAITING</small>–';
      nx.title = q.door != null ? `Next truck: door ${q.door + 1} in ${eta} s` : 'Next truck: waits for a free door';
    });
  }
  // context label on the touch action button: exactly what a press would do now
  actNow = actionLabel(pressOutcome(s));
  set('act', actNow.t + '|' + actNow.cls, () => {
    const b = $('act');
    b.innerHTML = actNow.t.replace(' ', '<br>');
    b.classList.toggle('go', actNow.cls === 'go'); b.classList.toggle('no', actNow.cls === 'no'); b.classList.toggle('idle', actNow.cls === 'idle');
    b.classList.toggle('two', actNow.t.includes(' '));
    b.setAttribute('aria-label', actNow.t.toLowerCase());
  });
  set('held', (s.fork.actBuf || 0) > 0, v => $('act').classList.toggle('held', v));
}
// Bottom of the playfield the camera may cover on touch screens: keep the dock door line (world y = H)
// above the LIFT/HORN buttons. When the camera follows, its lowest view shows R.yardBelow world units
// below the door line (render.js clamps camY, H + 186), so the inset only makes up the difference;
// render.js's own avoid logic lifts the camera further when the forklift is at the dock. Away from the dock we
// still keep the trailers' open ends (the first row of loaded pallets, DOCK_KEEP world units below the door
// line) above the buttons, so loads and the TRUCK FULL payoff stay visible. The renderer adds the safe-area
// bottom to the inset itself.
const DOCK_KEEP = 56;
let safe = { t: 0, r: 0, b: 0, l: 0 };
function readSafe() {
  const cs = getComputedStyle(document.documentElement), v = n => parseFloat(cs.getPropertyValue(n)) || 0;
  safe = { t: v('--sat'), r: v('--sar'), b: v('--sab'), l: v('--sal') };
}
function measureHud() {
  const h = $('hud').hidden ? 0 : $('hud').getBoundingClientRect().height;
  document.documentElement.style.setProperty('--hud', h + 'px');
  readSafe();
  const touch = document.body.classList.contains('touch') && !$('hud').hidden;
  const rects = touch ? ['act', 'hornb'].map(id => { const r = $(id).getBoundingClientRect(); return { x0: r.left, x1: r.right, y0: r.top, y1: r.bottom }; }) : [];
  let insetB = 0;
  if (touch) {
    // gutter (CSS px above the safe area) so the trailer ends clear the top of the buttons by 8 px
    const btnTop = Math.min(...rects.map(r => r.y0)), need = innerHeight - safe.b - btnTop + 8;
    const gut = () => Math.max(0, Math.min(140, need - (R.yardBelow - DOCK_KEEP) * R.scale));
    R.resize(h, 0, safe); insetB = gut();
    if (insetB > 0) { R.resize(h, insetB, safe); insetB = gut(); } // the scale can change with the inset
  }
  R.resize(h, insetB, safe);
  R.setAvoid(rects);
}
let toastT = 0;
function toast(text, ms = 1800) {
  const box = $('toast');
  if (box.lastChild && box.lastChild.textContent === text) { box.lastChild.dataset.until = performance.now() + ms; return; }
  const d = document.createElement('div'); d.textContent = text; d.dataset.until = performance.now() + ms;
  box.appendChild(d); while (box.children.length > 2) box.firstChild.remove();
  clearTimeout(toastT); toastT = setTimeout(sweepToasts, ms + 50);
}
function sweepToasts() { const n = performance.now(); for (const d of [...$('toast').children]) if (+d.dataset.until <= n) d.remove(); if ($('toast').children.length) toastT = setTimeout(sweepToasts, 200); }

function updateTip() {
  const tip = $('tip');
  if (!tutorial || !s || attract || screen !== 'play') { tip.hidden = true; return; }
  if (s.loaded >= 2) { tutorial = 0; tip.hidden = true; return; }
  const touch = document.body.classList.contains('touch');
  // name the key, or the label the touch button shows when the press will work
  const key = lbl => touch ? `<kbd>${lbl}</kbd>` : '<kbd>Space</kbd>';
  const docked = s.trucks.some(t => t.state === 'docked' || t.state === 'arriving');
  let html;
  if (!docked) html = 'A truck is backing in. Watch the dock board up top.';
  else if (!s.fork.carry) html = actNow.t === 'LIFT' && actNow.cls === '' ? `Now press ${key('LIFT')} to pick it up.` : `Drive the forks straight into a <b>glowing</b> pallet, then press ${key('LIFT')}.`;
  else if (actNow.cls === 'go') html = `Lined up. Press ${key('LOAD')} to load the truck.`;
  else if (actNow.t === 'LINE UP') html = `Straighten up and drive square into door ${(actionOutcome(s).door ?? 0) + 1}.`;
  else if (actNow.cls === 'no') html = touch ? `<kbd>${actNow.t}</kbd>: take it to the <b>green</b> door instead.` : 'Wrong door. Take it to the <b>green</b> one.';
  else html = touch ? 'Take it to the <b>green</b> dock door, nose first. The button turns <b>green</b> when it will load.' : `Take it to the <b>green</b> dock door, nose first, and press ${key()} to load the truck.`;
  if (tip.dataset.h !== html) { tip.dataset.h = html; tip.innerHTML = html; }
  tip.hidden = false;
  // fade the tip while the forklift drives under it
  const r = tip.getBoundingClientRect(), p = R.worldToScreen(s.fork.x, s.fork.y), m = 34;
  tip.classList.toggle('ghost', p.x > r.left - m && p.x < r.right + m && p.y > r.top - m && p.y < r.bottom + m);
}

// ---------------------------------------------------------------- events -> sound, fx, toasts
const vib = ms => { try { navigator.vibrate?.(ms); } catch { } };
// New sounds (seat, dockBump, arrive) fall back to existing ones until audio.js has them.
const sfx = (name, fb, ...a) => { if (!A.has || A.has(name)) A.play(name, ...a); else if (fb) fb(); };
// "2 Toys, Tea" for a truck's remaining order
function needText(t) {
  const c = {}; for (const k of remaining(t)) c[k] = (c[k] || 0) + 1;
  return Object.entries(c).map(([k, n]) => `${n > 1 ? n + ' ' : ''}${SKU[k].name}`).join(', ');
}
function onEvent(e) {
  log.push(e); if (log.length > 400) log.shift();
  R.fx(e, s);
  if (e.type === 'short') missUntil[e.door] = s.t + 3;
  const quiet = attract || stepping || speed > 2;
  if (e.type === 'load') R.loadAnim(s, e);
  if (quiet) return;
  switch (e.type) {
    case 'lift': A.play('lift'); vib(10); break;
    case 'drop': A.play('thunk', 1); vib(22); break;
    case 'load': A.play('thunk', 0.9); A.play('load'); vib(25); break;
    case 'full': A.play('jingle'); toast(`Door ${e.door + 1} loaded! +${e.bonus} time bonus`); break;
    case 'short': A.play('short'); toast(`Door ${e.door + 1} left ${e.missing} pallet${e.missing > 1 ? 's' : ''} short. Strike ${e.strikes} of 3.`, 2600); vib(80); break;
    case 'honk': {
      A.play('honk', e.level);
      const t = s.trucks.find(t => t.id === e.truck), need = t ? needText(t) : '';
      if (e.level < 3) toast(`Door ${e.door + 1}: ${e.left ?? (e.level === 1 ? 20 : 10)} seconds!${need ? ` Needs ${need}.` : ''}`, 2400);
      break;
    }
    case 'arrive': sfx('arrive', null, e.door); break;
    case 'depart': A.play('depart'); break;
    case 'docked': A.play('brakes'); break;
    case 'seat': sfx('seat', () => A.play('thunk', 0.25), e.s); vib(8); break;
    case 'dock-bump': sfx('dockBump', () => A.play('thunk', 0.35 + 0.35 * Math.min(1, e.s / 135)), e.s); vib(15); break;
    case 'bump': A.play('bump', e.s); if (e.s > 70) vib(30); break;
    case 'spill': A.play('spill'); vib(60); break;
    case 'reject': A.play('reject'); vib(40); break;
    case 'miss': A.play('miss'); break;
    case 'hint': toast(e.text); break;
    case 'horn': A.play('myHorn'); break;
    case 'oops': A.play('oops'); vib(50); break;
    case 'done': A.play('win'); break;
    case 'failed': A.play('fail'); break;
  }
}

// ---------------------------------------------------------------- results
function showResults() {
  resultsShown = true;
  const c = SHIFTS[s.shift - 1];
  const failed = s.phase === 'failed';
  const stars = failed ? 0 : s.strikes === 0 ? 3 : s.strikes === 1 ? 2 : 1;
  const prev = prog.best[s.shift];
  const isBest = !auto && (!prev || stars > prev.stars || (stars === prev.stars && s.score > prev.score));
  if (isBest) { prog.best[s.shift] = { stars, score: s.score }; save(); }
  $('rTag').textContent = `SHIFT ${s.shift} · ${c.name.toUpperCase()}${auto ? ' · AUTOPILOT' : ''}`;
  $('rTitle').textContent = failed ? 'Shift over' : stars === 3 ? 'Perfect shift' : 'Shift complete';
  $('rStars').innerHTML = [0, 1, 2].map(i => `<span class="${i < stars ? 'on' : ''}">★</span>`).join('');
  const rows = [['Trucks loaded full', `${s.trucksFull} / ${s.trucksTotal}`], ['Trucks left short', s.strikes], ['Pallets loaded', s.loaded], ['Safety violations', s.stats.violations], ['Dropped loads', s.stats.spills], ['Score', s.score.toLocaleString()]];
  $('rTbl').innerHTML = rows.map(([a, b]) => `<span>${a}</span><b>${b}</b>`).join('');
  $('rNote').textContent = failed ? 'Three trucks left short. Prioritise the truck you can still save.' : isBest && prev ? 'New best for this shift.' : auto ? 'Autopilot runs don\u2019t count toward your stars.' : '';
  const hasNext = s.shift < SHIFTS.length && !failed;
  $('rNext').hidden = !hasNext;
  $('rNext').onclick = () => showBrief(s.shift + 1);
  $('rRetry').onclick = retry;
  $('rNew').onclick = () => startShift(s.shift, randomSeed(), { auto });
  setScreen('results');
}

// ---------------------------------------------------------------- clock
// How fast the forklift is grinding sideways along walls, racks and pillars (px/s), for the scrape loop.
// Mirrors the body circles in sim.js (BODY = [[-8,12],[-14,12]], the carried pallet at FL.hold r 11).
const SCRAPE_C = [[-8, 12], [-14, 12]];
function scrapeOf(s) {
  const f = s.fork, fr = forkFrame(f), cs = SCRAPE_C.map(([d, r]) => [fr.at(d), r]);
  if (f.carry) cs.push([fr.at(FL.hold), 11]);
  let best = 0;
  for (const [p, r] of cs) for (const b of s.obs) {
    if (f.carry && b.k === 'rack' && f.carry.ghost === b.rack) continue;
    const qx = Math.max(b.x, Math.min(p.x, b.x + b.w)), qy = Math.max(b.y, Math.min(p.y, b.y + b.h));
    const dx = p.x - qx, dy = p.y - qy, d = Math.sqrt(dx * dx + dy * dy);
    if (d > r + 1.5 || d < 1e-6) continue;
    const nx = dx / d, ny = dy / d, vn = f.vx * nx + f.vy * ny;
    best = Math.max(best, Math.hypot(f.vx - vn * nx, f.vy - vn * ny));
  }
  return best;
}
function tick(inp) {
  R.prev(s);
  let input = inp;
  if (!input) {
    const mine = attract ? null : I.read(s);
    // Driving while the autopilot has the wheel takes it back: stick, keys, pad or the action button.
    if (auto && mine && (Math.abs(mine.throttle) > 0.25 || Math.abs(mine.steer) > 0.25 || mine.action)) takeWheel();
    input = auto || attract ? ap.update(s) : mine;
  }
  lastInput = input;
  step(s, input);
  // trucks pull away 0.6 s into leaving, on the sim clock (pauses and fast-forward stay in step)
  for (const t of s.trucks) if (t.state === 'leaving' && t.st >= 0.6 && !departed.has(t.id)) { departed.add(t.id); s.events.push({ type: 'depart', t: s.t, door: t.door, truck: t.id, full: t.full }); }
  scrapeV = scrapeOf(s);
  for (const e of s.events.splice(0)) onEvent(e);
  if (s.phase !== 'play' && !resultsShown && !attract && s.t - s.endT > 2.0) showResults();
  if (attract && s.phase !== 'play' && s.t - s.endT > 3) startAttract();
}

// Adaptive quality: if frames stay slower than ~24 ms for a second, ask the renderer to step down its
// backing-store scale cap (R.setQuality: 2, then 1.5, then 1). One step at a time, then a 2 s settle.
const QUALITY = [1, 1.5, 2];
const perf = { avg: 1 / 60, slow: 0, settle: 0, level: 2, steps: [] };
function watchPerf(raw) {
  if (document.hidden || raw > 0.5 || raw <= 0) return; // tab switches and stalls are not frame cost
  perf.avg += (raw - perf.avg) * 0.1;
  perf.settle = Math.max(0, perf.settle - raw);
  perf.slow = perf.avg > 0.024 ? perf.slow + raw : 0;
  if (perf.slow >= 1 && perf.settle <= 0 && perf.level > 0 && R.setQuality) {
    perf.level--; perf.slow = 0; perf.settle = 2;
    R.setQuality(QUALITY[perf.level]);
    perf.steps.push({ cap: QUALITY[perf.level], dpr: R.dpr, avgMs: +(perf.avg * 1000).toFixed(1) });
  }
}

function frame(nowMs) {
  const now = nowMs / 1000, raw = now - lastNow;
  const dt = Math.min(0.1, raw); lastNow = now;
  const running = s && !clockPaused && (screen === 'play' || screen === 'results' || attract);
  if (running) {
    watchPerf(raw);
    acc += dt * speed;
    // at most ~4 ticks a frame (more when fast-forwarding): a slow frame must not snowball into more sim work
    const cap = Math.ceil(4 * Math.max(1, speed));
    let n = 0;
    while (acc >= TICK && n < cap) { tick(); acc -= TICK; n++; }
    if (acc > TICK) acc = 0;
  }
  if (s) {
    R.draw(s, { now, alpha: clockPaused ? 1 : Math.min(1, acc / TICK), debug: url.debug, path: url.debug ? ap.debug().path : null, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches });
    if (!attract) updateHud();
    const live = screen === 'play' && !clockPaused && !attract && s.phase === 'play';
    let arriving = 0; for (const t of s.trucks) if (t.state === 'arriving') arriving++;
    A.update({ speed: s.fork.fwd, throttle: live ? +lastInput.throttle || 0 : 0, active: live, scrape: live ? scrapeV : 0, arriving: live ? arriving : 0 });
    A.music(live && !stepping);
    if (live) { let m = 99; for (const t of s.trucks) if (t.state === 'docked') m = Math.min(m, t.left); A.musicHeat(m < 5 ? 1 : m < 10 ? 0.75 : m < 20 ? 0.35 : 0.1 + Math.min(0.3, s.trucks.length * 0.06)); }
  }
  updateTip();
  if (url.debug && s) {
    const d = ap.debug();
    $('dbg').textContent = `t=${s.t.toFixed(2)} tick=${s.tick} ${clockPaused ? 'PAUSED' : 'x' + speed}\nauto=${auto} mode=${d.mode} tgt=${d.tgt}\nstuck=${d.stuck} plans=${d.plans}\nfork ${s.fork.x.toFixed(1)},${s.fork.y.toFixed(1)} v=${s.fork.fwd.toFixed(1)}`;
  }
  requestAnimationFrame(frame);
}

function startAttract() {
  startShift(2 + Math.floor(Math.random() * 3), (Math.random() * 1e6) | 0, { attract: true });
  attract = true;
}

// ---------------------------------------------------------------- wiring
$('bBack').onclick = () => { A.play('click'); setScreen('title'); };
$('bPause').onclick = () => pause();
$('bMute').onclick = () => { A.init(); A.setMuted(!A.muted); $('bMute').innerHTML = SPK(!A.muted); };
$('bMute').innerHTML = SPK(!A.muted);
$('pResume').onclick = () => resume();
// Restart, Retry and R all replay the same orders (same seed) so a shift can be practised; New orders rolls a new seed.
const retry = () => startShift(s.shift, s.seed, { auto });
$('pRestart').onclick = retry;
function takeWheel() { auto = false; ap.reset(); $('pAuto').textContent = 'Let autopilot drive'; writePlayURL(); toast('You have the wheel.'); }
$('pAuto').onclick = () => { if (auto) { takeWheel(); resume(); return; } auto = true; $('pAuto').textContent = 'Take the wheel back'; resume(); toast('Autopilot is driving. Drive or press ` to take over.'); };
$('pMenu').onclick = () => { setScreen('title'); startAttract(); };
$('rMenu').onclick = () => { setScreen('title'); startAttract(); };

function pause() { if (screen !== 'play') return; setScreen('pause'); $('pAuto').textContent = auto ? 'Take the wheel back' : 'Let autopilot drive'; I.clear(); }
function resume() { if (screen !== 'pause') return; setScreen('play'); lastNow = performance.now() / 1000; acc = 0; I.clear(); writePlayURL(); }

// Menus: a focused button keeps its native Enter/Space behaviour (Tab, then Enter on Back does Back).
// With nothing focused, Enter/Space takes the screen's main button. Escape backs out of each screen.
const SCR_EL = { title: 'sTitle', brief: 'sBrief', pause: 'sPause', results: 'sRes' };
const focusedButton = () => { const a = document.activeElement, sc = $(SCR_EL[screen]); return !!(a && a.tagName === 'BUTTON' && !a.disabled && sc && sc.contains(a)); };
addEventListener('keydown', e => {
  A.init();
  if (e.repeat && (e.code === 'Enter' || e.code === 'Space' || e.code === 'Escape')) return;
  const go = e.code === 'Enter' || e.code === 'Space' || e.code === 'NumpadEnter';
  if (e.code === 'Escape' || e.code === 'KeyP') {
    if (screen === 'play') pause();
    else if (screen === 'pause') resume();
    else if (e.code === 'Escape' && screen === 'brief') $('bBack').click();
    else if (e.code === 'Escape' && screen === 'results') $('rMenu').click();
  }
  if (e.code === 'Backquote') { if (auto) takeWheel(); else { auto = true; writePlayURL(); toast('Autopilot on. Drive to take over.'); } }
  if (e.code === 'KeyM') { A.setMuted(!A.muted); $('bMute').innerHTML = SPK(!A.muted); }
  if (e.code === 'KeyN' && screen !== 'results') { A.setMusic(!A.musicEnabled); toast(A.musicEnabled ? 'Music on' : 'Music off'); }
  if (e.code === 'KeyR' && (screen === 'play' || screen === 'results') && s && !attract) retry();
  if (go && screen !== 'play' && !focusedButton()) {
    const main = { title: () => document.querySelector('.sh:not([disabled])'), brief: () => $('bGo'), pause: () => $('pResume'), results: () => !$('rNext').hidden ? $('rNext') : $('rRetry') }[screen]?.();
    if (main) { e.preventDefault(); if (screen === 'title') main.focus(); else main.click(); }
  }
});
addEventListener('pointerdown', e => { A.init(); if (e.pointerType === 'touch') setTouch(true); }, true);
function setTouch(on) {
  if (document.body.classList.contains('touch') === on) return;
  document.body.classList.toggle('touch', on);
  $('keysHelp').hidden = on; $('touchHelp').hidden = !on;
  measureHud();
}
if (url.touch || (matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches)) setTouch(true);
addEventListener('keydown', () => setTouch(false));
addEventListener('resize', measureHud);
new ResizeObserver(measureHud).observe($('hud'));
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
addEventListener('blur', () => { if (!url.paused && !auto) pause(); });
// Editing the hash by hand: #shift-3 opens the brief, #shift-3-seed-7(-auto)(-paused) starts it.
addEventListener('hashchange', () => {
  const u = parseURL(true);
  if (!u.shift) return;
  if (u.seed != null || u.auto || u.paused) startShift(u.shift, u.seed ?? undefined, { auto: u.auto, paused: u.paused });
  else if (unlocked(u.shift)) { showBrief(u.shift); if (!attract) startAttract(); }
  else { setScreen('title'); if (!attract) startAttract(); } // a locked shift is not opened by a bare hash
});

// ---------------------------------------------------------------- test API
window.PR = {
  get state() { return s; },
  get screen() { return screen; },
  get paused() { return clockPaused; },
  get auto() { return auto; },
  get events() { return log.slice(); },
  get autopilot() { return ap.debug(); },
  start(shift = 1, seed = 1, o = {}) { startShift(shift, seed, { auto: !!o.auto, paused: o.paused !== undefined ? !!o.paused : clockPaused }); return this.summary(); },
  step(n = 1, input) { if (!s) return null; stepping = true; for (let i = 0; i < n; i++) tick(input ? { ...input, action: input.action && i === 0, horn: input.horn && i === 0 } : undefined); stepping = false; return this.summary(); },
  until(pred, max = 60 * 600) { let i = 0; stepping = true; while (i++ < max && !pred(s)) tick(); stepping = false; return this.summary(); },
  pause() { clockPaused = true; }, resume() { clockPaused = false; lastNow = performance.now() / 1000; if (screen === 'play') writePlayURL(); },
  setAuto(v = true) { auto = !!v; }, setSpeed(x) { speed = x; },
  summary() {
    if (!s) return null;
    const f = s.fork;
    return { shift: s.shift, seed: s.seed, t: +s.t.toFixed(3), tick: s.tick, phase: s.phase, score: s.score, strikes: s.strikes, full: s.trucksFull, done: s.trucksDone, total: s.trucksTotal, loaded: s.loaded,
      fork: { x: +f.x.toFixed(2), y: +f.y.toFixed(2), a: +f.a.toFixed(3), v: +f.fwd.toFixed(2), carry: f.carry?.sku || null },
      trucks: s.trucks.map(t => ({ id: t.id, door: t.door + 1, state: t.state, left: +t.left.toFixed(1), need: remaining(t) })), wanted: wanted(s), screen,
      action: actionOutcome(s).kind, next: s.queue[0] ? { door: s.queue[0].door == null ? null : s.queue[0].door + 1, eta: s.queue[0].eta == null ? null : +(s.queue[0].eta - s.t).toFixed(1), manifest: s.queue[0].manifest.slice() } : null };
  },
  get quality() { return { cap: QUALITY[perf.level], dpr: R.dpr, avgMs: +(perf.avg * 1000).toFixed(1), steps: perf.steps.slice() }; },
};

// claude.hot: keep the shift going across a republish
const hot = window.claude?.hot;
hot?.snapshot?.(() => (s && !attract && screen !== 'title' ? { shift: s.shift } : {}));

// ---------------------------------------------------------------- boot
function boot(data) {
  // A link with a seed, auto or paused starts straight into play (tests, shared runs). A bare #shift-N, or a
  // reload of a shift the player was in, opens that shift's brief (keeping the seed) rather than dropping
  // them back into a running shift.
  const reload = navType === 'reload' && !url.auto && !url.paused;
  if (url.shift && !reload && (url.seed != null || url.auto || url.paused)) {
    startShift(url.shift, url.seed ?? 1, { auto: url.auto, paused: url.paused });
  } else if (url.shift && unlocked(url.shift)) {
    showBrief(url.shift, url.seed ?? undefined);
    startAttract();
  } else if (data && data.shift && unlocked(data.shift)) {
    showBrief(data.shift);
    startAttract();
  } else { setScreen('title'); startAttract(); }
  R.prev(s);
  requestAnimationFrame(frame);
}
(document.fonts?.ready || Promise.resolve()).then(() => {
  if (hot?.ready) hot.ready(boot); else boot(window.claude?.hot?.data ?? {});
});
if (url.debug) { const d = document.createElement('div'); d.id = 'dbg'; document.body.appendChild(d); }
