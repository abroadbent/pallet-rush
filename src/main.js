// Pallet Rush: game shell. Owns the clock, screens, HUD, audio and the test API (window.PR).
import { newGame, step, TICK, SHIFTS, SKU, remaining, wanted } from './sim.js';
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
function parseURL() {
  const q = new URLSearchParams(location.search), o = {};
  const toks = location.hash.replace(/^#/, '').toLowerCase().split('-').filter(Boolean);
  const after = n => { const i = toks.indexOf(n); return i >= 0 && /^\d+$/.test(toks[i + 1] || '') ? +toks[i + 1] : null; };
  o.shift = +(q.get('shift') || after('shift') || 0) || null;
  o.seed = q.has('seed') ? +q.get('seed') : after('seed');
  o.auto = q.get('auto') === '1' || toks.includes('auto');
  o.paused = q.get('paused') === '1' || toks.includes('paused');
  o.speed = +(q.get('speed') || after('speed') || 1);
  o.debug = q.get('debug') === '1' || toks.includes('debug');
  o.mute = q.get('mute') === '1' || toks.includes('mute');
  o.touch = q.get('touch') === '1' || toks.includes('touch');
  return o;
}
const url = parseURL();

// ---------------------------------------------------------------- persistence
let prog = { best: {} };
try { prog = JSON.parse(localStorage.getItem('pr.progress') || '') || prog; } catch { }
const save = () => { try { localStorage.setItem('pr.progress', JSON.stringify(prog)); } catch { } };
const unlocked = n => n === 1 || (prog.best[n - 1]?.stars || 0) > 0;

// ---------------------------------------------------------------- state
let s = null, ap = createAutopilot(), auto = false, screen = 'title', attract = false;
let clockPaused = url.paused, speed = url.speed > 0 ? url.speed : 1, acc = 0, lastNow = performance.now() / 1000;
let resultsShown = false, tutorial = 0, stepping = false;
const log = [];
if (url.mute) A.setMuted(true);

function setScreen(name) {
  screen = name;
  for (const [id, n] of [['sTitle', 'title'], ['sBrief', 'brief'], ['sPause', 'pause'], ['sRes', 'results']]) $(id).hidden = n !== name;
  $('hud').hidden = !(name === 'play' || name === 'pause' || name === 'results');
  document.body.classList.toggle('playing', name === 'play');
  if (name === 'title') renderShiftList();
  measureHud();
  const focus = { title: () => document.querySelector('.sh:not([disabled])'), brief: () => $('bGo'), pause: () => $('pResume'), results: () => $('rNext').hidden ? $('rRetry') : $('rNext') }[name];
  if (focus) setTimeout(() => focus()?.focus({ preventScroll: true }), 30);
}

function startShift(n, seed, opts = {}) {
  s = newGame(n, seed ?? ((Date.now() % 100000) | 0));
  ap = createAutopilot(); ap.reset(); I.clear();
  auto = !!opts.auto; attract = !!opts.attract; resultsShown = false; acc = 0; log.length = 0;
  tutorial = s.shift === 1 && !attract && !(prog.best[1]?.stars) ? 1 : 0;
  R.prev(s);
  buildBoard(); updateHud(true);
  if (!attract) { setScreen('play'); A.play('start'); try { history.replaceState(null, '', location.pathname + location.search + `#shift-${n}`); } catch { } }
  return s;
}

function showBrief(n) {
  const c = SHIFTS[n - 1];
  $('bTag').textContent = `SHIFT ${n} OF ${SHIFTS.length}`;
  $('bName').textContent = c.name;
  $('bText').textContent = c.brief;
  $('bFacts').innerHTML = [[c.doors.length, 'dock doors'], [c.trucks, 'trucks'], [`${c.items[0]}–${c.items[1]}`, 'pallets per truck'], [c.workers || 'none', 'pickers on the floor']]
    .map(([v, l]) => `<div><b>${v}</b><small>${l}</small></div>`).join('');
  const b = prog.best[n];
  $('bNote').textContent = b ? `Best: ${'★'.repeat(b.stars)}${'☆'.repeat(3 - b.stars)}  ${b.score.toLocaleString()} points` : 'Three trucks leaving short ends the shift.';
  $('bGo').onclick = () => { A.init(); startShift(n); };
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
let boardSig = '';
function buildBoard() {
  boardSig = '';
  $('board').innerHTML = s.doors.map(d => `<div class="door idle" id="door${d.i}"><span class="n">${d.i + 1}</span><span class="it"></span><span class="sec"></span><span class="bar"><i></i></span></div>`).join('');
  $('hShift').textContent = `SHIFT ${s.shift}`;
  $('hName').textContent = SHIFTS[s.shift - 1].name;
}
let hudCache = {};
function updateHud(force) {
  if (!s) return;
  const set = (k, v, fn) => { if (force || hudCache[k] !== v) { hudCache[k] = v; fn(v); } };
  set('score', s.score, v => $('score').textContent = v.toLocaleString());
  set('strikes', s.strikes, v => [...$('strikes').children].forEach((el, i) => el.classList.toggle('x', i < v)));
  const left = s.trucksTotal - s.trucksDone;
  set('left', left, v => $('hLeft').textContent = `${v} truck${v === 1 ? '' : 's'} to go`);
  const carry = s.fork.carry?.sku;
  for (const d of s.doors) {
    const t = d.truck && s.trucks.find(t => t.id === d.truck);
    const el = $('door' + d.i); if (!el) continue;
    const sig = t ? `${t.id}:${t.state}:${t.loaded.length}` : 'none';
    if (force || el.dataset.sig !== sig) {
      el.dataset.sig = sig;
      const it = el.querySelector('.it');
      if (!t || t.state === 'leaving') { it.innerHTML = t ? (t.full ? 'pulling out' : 'left short') : (s.queue.length ? 'waiting' : 'closed'); }
      else {
        const done = t.loaded.slice(), html = [];
        for (const k of t.manifest) { const i = done.indexOf(k); const ok = i >= 0; if (ok) done.splice(i, 1); html.push(`<span class="chip${ok ? ' ok' : ''}" style="background:${SKU[k].color}" title="${SKU[k].name}">${svg(SKU[k].icon)}</span>`); }
        it.innerHTML = html.join('');
      }
      el.classList.toggle('idle', !t || t.state === 'leaving');
    }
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
  // context label on the touch action button
  const lbl = s.fork.carry ? (wantDoorHere() ? 'LOAD' : 'DROP') : 'LIFT';
  set('act', lbl, v => { $('act').textContent = v; $('act').classList.toggle('go', v === 'LOAD'); });
}
function wantDoorHere() {
  const f = s.fork; if (!f.carry) return false;
  const x = f.x + Math.cos(f.a) * 15, y = f.y + Math.sin(f.a) * 15;
  return y > 700 && s.doors.some(d => Math.abs(d.x - x) < 40 && d.truck);
}
function measureHud() {
  const h = $('hud').hidden ? 0 : $('hud').getBoundingClientRect().height;
  document.documentElement.style.setProperty('--hud', h + 'px');
  const touch = document.body.classList.contains('touch') && !$('hud').hidden;
  R.resize(h, touch ? Math.min(130, innerHeight * 0.18) : 0);
  R.setAvoid(touch ? ['act', 'hornb'].map(id => { const r = $(id).getBoundingClientRect(); return { x0: r.left, x1: r.right, y0: r.top, y1: r.bottom }; }) : []);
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
  const touch = document.body.classList.contains('touch');
  const act = touch ? '<kbd>LIFT</kbd>' : '<kbd>Space</kbd>';
  const docked = s.trucks.some(t => t.state === 'docked' || t.state === 'arriving');
  let html;
  if (!docked) html = 'A truck is backing in. Watch the dock board up top.';
  else if (!s.fork.carry) html = `Drive the forks straight into a <b>glowing</b> pallet, then press ${act}.`;
  else html = `Take it to the <b>green</b> dock door, nose first, and press ${act} to load the truck.`;
  if (s.loaded >= 2) { tutorial = 0; tip.hidden = true; return; }
  if (tip.dataset.h !== html) { tip.dataset.h = html; tip.innerHTML = html; }
  tip.hidden = false;
}

// ---------------------------------------------------------------- events -> sound, fx, toasts
const vib = ms => { try { navigator.vibrate?.(ms); } catch { } };
function onEvent(e) {
  log.push(e); if (log.length > 400) log.shift();
  R.fx(e, s);
  const quiet = attract || stepping || speed > 2;
  if (e.type === 'load') R.loadAnim(s, e);
  if (quiet) return;
  switch (e.type) {
    case 'lift': A.play('lift'); vib(10); break;
    case 'drop': A.play('thunk', 1); vib(22); break;
    case 'load': A.play('thunk', 0.9); A.play('load'); vib(25); break;
    case 'full': A.play('jingle'); setTimeout(() => A.play('depart'), 500); toast(`Door ${e.door + 1} loaded! +${e.bonus} time bonus`); break;
    case 'short': A.play('short'); setTimeout(() => A.play('depart'), 300); toast(`Door ${e.door + 1} left ${e.missing} pallet${e.missing > 1 ? 's' : ''} short. Strike ${e.strikes} of 3.`, 2600); vib(80); break;
    case 'honk': A.play('honk', e.level); if (e.level === 1) toast(`Door ${e.door + 1}: 10 seconds!`); break;
    case 'docked': A.play('brakes'); break;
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
  $('rRetry').onclick = () => startShift(s.shift, undefined, { auto });
  setScreen('results');
}

// ---------------------------------------------------------------- clock
function tick(inp) {
  R.prev(s);
  const input = inp || (auto || attract ? ap.update(s) : I.read(s));
  step(s, input);
  for (const e of s.events.splice(0)) onEvent(e);
  if (s.phase !== 'play' && !resultsShown && !attract && s.t - s.endT > 2.0) showResults();
  if (attract && s.phase !== 'play' && s.t - s.endT > 3) startAttract();
}

function frame(nowMs) {
  const now = nowMs / 1000;
  const dt = Math.min(0.1, now - lastNow); lastNow = now;
  if (s && !clockPaused && (screen === 'play' || screen === 'results' || attract)) {
    acc += dt * speed;
    let n = 0;
    while (acc >= TICK && n < 12 * Math.max(1, speed)) { tick(); acc -= TICK; n++; }
    if (acc > TICK) acc = 0;
  }
  if (s) {
    R.draw(s, { now, alpha: clockPaused ? 1 : Math.min(1, acc / TICK), debug: url.debug, path: url.debug ? ap.debug().path : null, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches });
    if (!attract) updateHud();
    const live = screen === 'play' && !clockPaused && !attract && s.phase === 'play';
    A.update({ speed: s.fork.fwd, throttle: 0, active: live, scrape: 0 });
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
$('pRestart').onclick = () => startShift(s.shift, s.seed, { auto });
$('pAuto').onclick = () => { auto = !auto; $('pAuto').textContent = auto ? 'Take the wheel back' : 'Let autopilot drive'; resume(); toast(auto ? 'Autopilot is driving. Press ` or pause to take over.' : 'You have the wheel.'); };
$('pMenu').onclick = () => { setScreen('title'); startAttract(); };
$('rMenu').onclick = () => { setScreen('title'); startAttract(); };

function pause() { if (screen !== 'play') return; setScreen('pause'); $('pAuto').textContent = auto ? 'Take the wheel back' : 'Let autopilot drive'; I.clear(); }
function resume() { if (screen !== 'pause') return; setScreen('play'); lastNow = performance.now() / 1000; acc = 0; }

addEventListener('keydown', e => {
  A.init();
  if (e.code === 'Escape' || e.code === 'KeyP') { screen === 'play' ? pause() : screen === 'pause' ? resume() : null; }
  if (e.code === 'Backquote') { auto = !auto; toast(auto ? 'Autopilot on' : 'Autopilot off'); }
  if (e.code === 'KeyM') { A.setMuted(!A.muted); $('bMute').innerHTML = SPK(!A.muted); }
  if (e.code === 'KeyN') { A.setMusic(!A.musicEnabled); toast(A.musicEnabled ? 'Music on' : 'Music off'); }
  if (e.code === 'KeyR' && (screen === 'play' || screen === 'results') && s && !attract) startShift(s.shift, undefined, { auto });
  if ((e.code === 'Enter' || e.code === 'Space') && screen === 'brief') { e.preventDefault(); $('bGo').click(); }
  if (e.code === 'Enter' && screen === 'results') { e.preventDefault(); (!$('rNext').hidden ? $('rNext') : $('rRetry')).click(); }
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
addEventListener('hashchange', () => { const u = parseURL(); if (u.shift) startShift(u.shift, u.seed ?? undefined, { auto: u.auto }); });

// ---------------------------------------------------------------- test API
window.PR = {
  get state() { return s; },
  get screen() { return screen; },
  get paused() { return clockPaused; },
  get auto() { return auto; },
  get events() { return log.slice(); },
  get autopilot() { return ap.debug(); },
  start(shift = 1, seed = 1, o = {}) { startShift(shift, seed, { auto: !!o.auto }); if (o.paused !== undefined) clockPaused = !!o.paused; return this.summary(); },
  step(n = 1, input) { if (!s) return null; stepping = true; for (let i = 0; i < n; i++) tick(input ? { ...input, action: input.action && i === 0, horn: input.horn && i === 0 } : undefined); stepping = false; return this.summary(); },
  until(pred, max = 60 * 600) { let i = 0; stepping = true; while (i++ < max && !pred(s)) tick(); stepping = false; return this.summary(); },
  pause() { clockPaused = true; }, resume() { clockPaused = false; lastNow = performance.now() / 1000; },
  setAuto(v = true) { auto = !!v; }, setSpeed(x) { speed = x; },
  summary() {
    if (!s) return null;
    const f = s.fork;
    return { shift: s.shift, seed: s.seed, t: +s.t.toFixed(3), tick: s.tick, phase: s.phase, score: s.score, strikes: s.strikes, full: s.trucksFull, done: s.trucksDone, total: s.trucksTotal, loaded: s.loaded,
      fork: { x: +f.x.toFixed(2), y: +f.y.toFixed(2), a: +f.a.toFixed(3), v: +f.fwd.toFixed(2), carry: f.carry?.sku || null },
      trucks: s.trucks.map(t => ({ id: t.id, door: t.door + 1, state: t.state, left: +t.left.toFixed(1), need: remaining(t) })), wanted: wanted(s), screen };
  },
};

// claude.hot: keep the shift going across a republish
const hot = window.claude?.hot;
hot?.snapshot?.(() => (s && !attract && screen !== 'title' ? { shift: s.shift } : {}));

// ---------------------------------------------------------------- boot
function boot(data) {
  if (url.shift) {
    startShift(url.shift, url.seed ?? 1, { auto: url.auto });
    if (url.paused) clockPaused = true;
  } else if (data && data.shift) {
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
