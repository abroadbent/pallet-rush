// Canvas renderer. Reads sim state, never writes it. Visual randomness uses Math.random (never affects the sim).
import { W, H, SLOT_D, BAY, BAYS, SEG, FL, DOOR_W, SKU, forkFrame, remaining, wanted, liftTarget, dockTarget, clamp, cfgOf } from './sim.js';

export const ICONS = {
  star: 'M12 2.2l2.9 6.3 6.9.7-5.2 4.6 1.5 6.8L12 17.1l-6.1 3.5 1.5-6.8-5.2-4.6 6.9-.7z',
  bolt: 'M13.5 1.5L4 13.5h6.5L9 22.5 20 9.5h-6.6z',
  // wrapped gift box (key kept as 'bow' for the SKU map): lid and box split by a ribbon gap, two bow loops on top
  bow: 'M2.5 8.2h8v4.2h-8zM13.5 8.2h8v4.2h-8zM4 13.6h6.5v8.4H4zM13.5 13.6H20v8.4h-6.5zM11.6 7.6C9.4 3.4 5.6 2.6 4.9 4.4c-.7 1.9 2.4 3.4 6.7 3.2zM12.4 7.6c2.2-4.2 6-5 6.7-3.2.7 1.9-2.4 3.4-6.7 3.2z',
  cup: 'M3.5 6h13v6.5A5.5 5.5 0 0 1 11 18H9a5.5 5.5 0 0 1-5.5-5.5zM16.5 8h1.8a3.2 3.2 0 0 1 0 6.4h-2.2v-2h2.2a1.2 1.2 0 0 0 0-2.4h-1.8zM2.5 19.5h15v2h-15zM8 1.5c1 1.2-.8 2 .2 3.2M11.5 1.5c1 1.2-.8 2 .2 3.2',
  tree: 'M12 1.5l5.2 6.3h-2.8l5.1 6.1h-2.9l5 6.1H2.4l5-6.1H4.5l5.1-6.1H6.8zM10.3 20h3.4v3h-3.4z',
  book: 'M5 2.5h12.5a1.5 1.5 0 0 1 1.5 1.5v17.5H7.2A2.7 2.7 0 0 1 4.5 18.8V3a.5.5 0 0 1 .5-.5zM7.5 17.8a1 1 0 0 0 0 2H17v-2zM8 6h8v2.2H8z',
  bulb: 'M12 1.5a7.2 7.2 0 0 1 4.4 12.9V17H7.6v-2.6A7.2 7.2 0 0 1 12 1.5zM8 18.4h8v2H8zM9.5 21.3h5v1.6h-5z',
};
const PATHS = Object.fromEntries(Object.entries(ICONS).map(([k, d]) => [k, new Path2D(d)]));

const VIEW = { x0: -26, y0: -26, x1: W + 26, y1: H + 240 };
VIEW.w = VIEW.x1 - VIEW.x0; VIEW.h = VIEW.y1 - VIEW.y0;
// Trailers are short enough (2 rows of 2 pallets) that the whole rig, trailer plus cab, fits on screen.
const TR_L = 96, CAB_H = 40, RIG_END = H + 13 + TR_L + 4 + CAB_H; // = H + 153
const FIT_H = RIG_END + 9 - VIEW.y0; // the camera always fits the whole rig when it fits the floor
const DOOR_XS = [190, 437, 683, 930];

const C = {
  floor: '#a29d93', yard: '#252a33', snow: '#e9eef5', wall: '#5d6168', wallTop: '#7b8088',
  rackBase: '#3b3c41', upright: '#2257b5', beam: '#ef6a1b', line: '#f2c230', fork: '#f5b70f', forkDark: '#c98a00',
  wood: '#c99862', woodDark: '#8d6237', ink: '#14161a',
};
const LIGHTS = ['#ff4a3d', '#3fd16b', '#ffd23f', '#4aa3ff', '#ff8ad8'];

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  let dpr = 1, cw = 0, ch = 0, k = 1, pk = 1, camX = W / 2, camY = H / 2, follow = false, inset = 0, insetB = 0;
  let quality = 2, lastArgs = [0, 0, undefined], sa = { l: 0, r: 0, b: 0, t: 0 };
  let stat = null, statKey = '', marks = null, mctx = null, markFade = 0;
  const sprites = new Map();
  const parts = [], floats = [], snow = [];
  let shake = 0, flash = 0, lastT = 0, gameKey = null;
  const lastWheels = { l: null, r: null };

  const bgSnow = Array.from({ length: 140 }, () => ({ x: Math.random() * 2000, y: Math.random() * 1200, v: 14 + Math.random() * 26, r: 1 + Math.random() * 2, a: 0.25 + Math.random() * 0.45, ph: Math.random() * 6 }));
  for (let i = 0; i < 160; i++) snow.push({ x: Math.random() * (W + 80) - 40, y: H + Math.random() * 200, v: 12 + Math.random() * 22, r: 0.6 + Math.random() * 1.6, ph: Math.random() * 6 });

  function readSafe() { // CSS env(safe-area-inset-*) as resolved by index.html's --sal/--sar/--sab/--sat
    try {
      const cs = getComputedStyle(document.documentElement), v = n => parseFloat(cs.getPropertyValue(n)) || 0;
      return { l: v('--sal'), r: v('--sar'), b: v('--sab'), t: v('--sat') };
    } catch { return { l: 0, r: 0, b: 0, t: 0 }; }
  }
  // resize(insetTop, insetBottom, safe?): safe = {l, r, b} in CSS px (read from --sal/--sar/--sab when omitted).
  function resize(insetTop = 0, insetBottom = 0, safe) {
    lastArgs = [insetTop, insetBottom, safe];
    const sf = safe || readSafe(); sa = { l: sf.l || 0, r: sf.r || 0, b: sf.b || 0, t: sf.t || 0 };
    cw = canvas.clientWidth; ch = canvas.clientHeight; inset = insetTop; insetB = insetBottom + sa.b;
    // cap the backing store: never above 2x (or the quality cap), and past ~5 megapixels a canvas game gets fill-rate bound
    dpr = Math.max(0.5, Math.min(window.devicePixelRatio || 1, 2, quality, Math.sqrt(5.2e6 / Math.max(1, cw * ch))));
    canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
    const avH = Math.max(100, ch - inset - insetB);
    const fit = Math.min(cw / (VIEW.w - 20), avH / FIT_H);
    // short landscape (phones on their side) may zoom out further so more of the floor shows
    const minK = cw > ch && avH < 420 ? 0.6 : cw < 700 || avH < 500 ? 0.74 : 0.72;
    follow = fit < minK;
    k = follow ? minK : fit;
    pk = Math.min(k * dpr, 3.2);
    statKey = '';
  }

  // ------------------------------------------------ helpers
  const glows = new Map();
  function glow(col, r) { // radial glow as a cached sprite; gradients per frame are slow on software canvases
    const key = col + r;
    if (!glows.has(key)) {
      const cv = document.createElement('canvas'), n = Math.ceil(r * 2 * 3); cv.width = cv.height = n;
      const c = cv.getContext('2d'), g = c.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
      g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(0, 0, n, n);
      glows.set(key, cv);
    }
    return glows.get(key);
  }
  function rr(c, x, y, w, h, r) { c.beginPath(); c.roundRect ? c.roundRect(x, y, w, h, r) : c.rect(x, y, w, h); }
  function icon(c, name, x, y, size, color) {
    c.save(); c.translate(x - size / 2, y - size / 2); c.scale(size / 24, size / 24);
    c.fillStyle = color; c.fill(PATHS[name], 'evenodd');
    if (name === 'cup') { c.strokeStyle = color; c.lineWidth = 1.6; c.stroke(new Path2D('M8 1.5c1 1.2-.8 2 .2 3.2M11.5 1.5c1 1.2-.8 2 .2 3.2')); }
    c.restore();
  }
  function palletSprite(sku) {
    const key = sku + '@' + pk.toFixed(2);
    if (sprites.has(key)) return sprites.get(key);
    const S = 30, cv = document.createElement('canvas');
    cv.width = cv.height = Math.ceil(S * pk);
    const c = cv.getContext('2d');
    c.scale(pk, pk); c.translate(S / 2, S / 2);
    // wood deck
    c.fillStyle = C.wood; c.fillRect(-11, -11, 22, 22);
    c.fillStyle = C.woodDark; for (const y of [-11, -1, 9]) c.fillRect(-11, y, 22, 2);
    c.fillStyle = 'rgba(255,240,210,.35)'; for (const x of [-11, -1.5, 8]) c.fillRect(x, -11, 3, 22);
    // boxes
    const col = SKU[sku].color;
    c.fillStyle = col; rr(c, -9.6, -9.6, 19.2, 19.2, 1.6); c.fill();
    c.strokeStyle = 'rgba(0,0,0,.28)'; c.lineWidth = 0.7;
    c.beginPath(); c.moveTo(0, -9.6); c.lineTo(0, 9.6); c.moveTo(-9.6, 0); c.lineTo(9.6, 0); c.stroke();
    c.fillStyle = 'rgba(255,255,255,.18)'; c.fillRect(-9.6, -1.2, 19.2, 2.4);
    // shrink wrap sheen
    const g = c.createLinearGradient(-10, -10, 10, 10);
    g.addColorStop(0, 'rgba(255,255,255,.42)'); g.addColorStop(0.45, 'rgba(255,255,255,.06)'); g.addColorStop(1, 'rgba(255,255,255,.16)');
    c.fillStyle = g; rr(c, -9.6, -9.6, 19.2, 19.2, 1.6); c.fill();
    // label
    c.fillStyle = 'rgba(255,255,255,.95)'; rr(c, -6, -6, 12, 12, 2.2); c.fill();
    icon(c, SKU[sku].icon, 0, 0, 9.5, col);
    sprites.set(key, cv);
    return cv;
  }
  function pallet(c, x, y, a, sku, lift = 0, alpha = 1) {
    // lift 0..1 = height above the floor; lift < 0 = the one-frame squash as it lands
    const sp = palletSprite(sku), sc = lift < 0 ? 1.045 : 1 + lift * 0.09, hl = Math.max(0, lift);
    c.save(); c.translate(x, y); c.rotate(a);
    c.globalAlpha = alpha * 0.32; c.fillStyle = '#000';
    c.fillRect(-11 + 1.2 + hl * 3.5, -11 + 1.8 + hl * 4, 22, 22);
    c.globalAlpha = alpha; c.scale(sc, sc);
    c.drawImage(sp, -15, -15, 30, 30);
    c.restore();
  }

  // ------------------------------------------------ static layer
  function buildStatic(s) {
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(VIEW.w * pk); cv.height = Math.ceil(VIEW.h * pk);
    const c = cv.getContext('2d');
    c.scale(pk, pk); c.translate(-VIEW.x0, -VIEW.y0);
    // yard
    c.fillStyle = C.yard; c.fillRect(VIEW.x0, H, VIEW.w, VIEW.y1 - H);
    for (let i = 0; i < 900; i++) { c.fillStyle = `rgba(255,255,255,${Math.random() * 0.05})`; c.fillRect(VIEW.x0 + Math.random() * VIEW.w, H + Math.random() * (VIEW.y1 - H), 1.5, 1.5); }
    { const g = c.createLinearGradient(0, VIEW.y1 - 50, 0, VIEW.y1); g.addColorStop(0, 'rgba(21,27,39,0)'); g.addColorStop(1, 'rgba(21,27,39,1)'); c.fillStyle = g; c.fillRect(VIEW.x0, VIEW.y1 - 50, VIEW.w, 50); }
    // snow along the wall and in drifts
    for (let i = 0; i < 70; i++) {
      const x = VIEW.x0 + Math.random() * VIEW.w, y = H + 12 + Math.random() * 18 + (Math.random() < 0.3 ? Math.random() * 160 : 0);
      if (s.doors.some(d => Math.abs(d.x - x) < 46) && y < H + 175) continue;
      c.fillStyle = `rgba(235,242,250,${0.25 + Math.random() * 0.45})`;
      c.beginPath(); c.ellipse(x, y, 10 + Math.random() * 26, 4 + Math.random() * 6, 0, 0, Math.PI * 2); c.fill();
    }
    for (const x of DOOR_XS) {
      c.strokeStyle = 'rgba(242,194,48,.55)'; c.lineWidth = 2; c.setLineDash([10, 8]);
      for (const dx of [-44, 44]) { c.beginPath(); c.moveTo(x + dx, H + 16); c.lineTo(x + dx, VIEW.y1 - 30); c.stroke(); }
      c.setLineDash([]);
    }
    // floor
    c.fillStyle = C.floor; c.fillRect(0, 0, W, H);
    for (let i = 0; i < 5000; i++) {
      const v = Math.random();
      c.fillStyle = v < 0.5 ? `rgba(0,0,0,${0.03 + Math.random() * 0.05})` : `rgba(255,255,255,${0.03 + Math.random() * 0.05})`;
      c.fillRect(Math.random() * W, Math.random() * H, 1 + Math.random() * 2, 1 + Math.random() * 2);
    }
    for (let i = 0; i < 26; i++) { // old stains
      c.fillStyle = `rgba(40,30,20,${0.03 + Math.random() * 0.04})`;
      c.beginPath(); c.ellipse(Math.random() * W, Math.random() * H, 8 + Math.random() * 30, 5 + Math.random() * 18, Math.random() * 3, 0, Math.PI * 2); c.fill();
    }
    c.strokeStyle = 'rgba(0,0,0,.13)'; c.lineWidth = 0.8;
    for (let x = 0; x <= W; x += 140) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); }
    for (let y = 0; y <= H; y += 152) { c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); }
    // overhead light pools
    for (let y = 60; y < H; y += 150) for (let x = 80; x < W; x += 160) {
      const g = c.createRadialGradient(x, y, 0, x, y, 110);
      g.addColorStop(0, 'rgba(255,246,220,.22)'); g.addColorStop(1, 'rgba(255,246,220,0)');
      c.fillStyle = g; c.fillRect(x - 110, y - 110, 220, 220);
    }
    // darker corners
    const vg = c.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, W * 0.75);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(10,12,20,.32)');
    c.fillStyle = vg; c.fillRect(0, 0, W, H);
    // painted safety lines in front of rack faces
    c.fillStyle = C.line;
    for (const r of s.racks) {
      const left = r.x > 1, right = r.x + r.w < W - 1;
      if (left) c.fillRect(r.x - 6, r.y - 4, 2.2, r.h + 8);
      if (right) c.fillRect(r.x + r.w + 4, r.y - 4, 2.2, r.h + 8);
    }
    // main floor lane
    c.fillRect(0, 444, W, 2.4);
    c.globalAlpha = 0.5; c.setLineDash([16, 12]); c.strokeStyle = C.line; c.lineWidth = 2;
    c.beginPath(); c.moveTo(0, 600); c.lineTo(W, 600); c.stroke(); c.setLineDash([]); c.globalAlpha = 1;
    // pedestrian walkway: green zebra crossing the open floor between doors 2 and 3 (decal only, no collision)
    {
      const wx = (DOOR_XS[1] + DOOR_XS[2]) / 2, y0 = 452, y1 = H - 112;
      c.fillStyle = 'rgba(46,158,91,.16)'; c.fillRect(wx - 20, y0, 40, y1 - y0);
      c.fillStyle = 'rgba(46,158,91,.75)'; c.fillRect(wx - 21, y0, 2.4, y1 - y0); c.fillRect(wx + 18.6, y0, 2.4, y1 - y0);
      c.fillStyle = 'rgba(240,248,240,.42)'; for (let y = y0 + 6; y < y1 - 8; y += 14) c.fillRect(wx - 15, y, 30, 6);
      c.save(); c.translate(wx, (y0 + y1) / 2); c.rotate(-Math.PI / 2);
      c.font = '700 12px "Barlow Condensed", "Arial Narrow", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillStyle = 'rgba(25,90,50,.7)'; c.fillText('WALKWAY', 0, 0.5); c.restore();
    }
    // staging lanes in front of each active door: a tinted box with a STAGE stencil
    for (const d of s.doors) {
      c.fillStyle = 'rgba(242,194,48,.07)'; c.fillRect(d.x - 40, H - 104, 80, 88);
      c.font = '700 11px "Barlow Condensed", "Arial Narrow", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillStyle = 'rgba(242,194,48,.55)'; c.fillText('STAGE ' + (d.i + 1), d.x, H - 112);
      c.strokeStyle = 'rgba(242,194,48,.5)'; c.lineWidth = 2; c.beginPath(); c.moveTo(d.x - 40, H - 104); c.lineTo(d.x + 40, H - 104); c.stroke();
    }
    // ice (static per shift): hard edge, bright rim, specular streaks, so it reads as slippery
    for (const p of s.ice) {
      c.save(); c.translate(p.x, p.y);
      c.beginPath(); c.ellipse(0, 0, p.rx * 0.86, p.ry * 0.8, 0, 0, 7);
      c.fillStyle = 'rgba(190,230,255,.42)'; c.fill();
      c.lineWidth = 1.4; c.strokeStyle = 'rgba(255,255,255,.75)'; c.stroke();
      c.lineWidth = 3; c.strokeStyle = 'rgba(120,180,230,.25)'; c.beginPath(); c.ellipse(0.8, 1.2, p.rx * 0.86 + 1.5, p.ry * 0.8 + 1.5, 0, 0.3, 2.8); c.stroke();
      c.beginPath(); c.ellipse(0, 0, p.rx * 0.86, p.ry * 0.8, 0, 0, 7); c.clip(); // streaks only inside the patch
      c.strokeStyle = 'rgba(255,255,255,.75)'; c.lineCap = 'round';
      for (let i = 0; i < 3; i++) { const ox = (i - 1) * p.rx * 0.34 - p.rx * 0.08, oy = (i - 1) * 2, l = p.ry * (i === 1 ? 0.42 : 0.3); c.lineWidth = i === 1 ? 3 : 1.8; c.beginPath(); c.moveTo(ox - l, oy + l); c.lineTo(ox + l, oy - l); c.stroke(); }
      c.fillStyle = 'rgba(255,255,255,.85)'; for (const [u, v] of [[0.45, -0.35], [-0.5, 0.3], [0.15, 0.5]]) { c.beginPath(); c.arc(u * p.rx * 0.8, v * p.ry * 0.8, 1.1, 0, 7); c.fill(); }
      c.restore();
    }
    // dock zones: chevrons + door numbers (drawn after the ice so the numbers stay legible)
    for (const d of s.doors) {
      const x0 = d.x - 38, y0 = H - 16;
      c.save(); c.beginPath(); c.rect(x0, y0, 76, 16); c.clip();
      c.fillStyle = '#16171a'; c.fillRect(x0, y0, 76, 16);
      c.fillStyle = C.line;
      for (let i = -2; i < 12; i++) { c.beginPath(); c.moveTo(x0 + i * 10, y0 + 16); c.lineTo(x0 + i * 10 + 5, y0 + 16); c.lineTo(x0 + i * 10 + 21, y0); c.lineTo(x0 + i * 10 + 16, y0); c.fill(); }
      c.restore();
      c.font = '700 54px "Barlow Condensed", "Arial Narrow", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.lineWidth = 3; c.lineJoin = 'round'; c.strokeStyle = 'rgba(40,46,56,.35)'; c.strokeText(String(d.i + 1), d.x, H - 62);
      c.fillStyle = 'rgba(255,255,255,.5)'; c.fillText(String(d.i + 1), d.x, H - 62);
      c.strokeStyle = 'rgba(255,255,255,.28)'; c.lineWidth = 2.2;
      c.beginPath(); c.moveTo(d.x - 40, H - 16); c.lineTo(d.x - 40, H - 104); c.moveTo(d.x + 40, H - 16); c.lineTo(d.x + 40, H - 104); c.stroke();
    }
    // closed doors (not used this shift): hatched no-go apron with a CLOSED stencil
    for (const x of DOOR_XS) if (!s.doors.some(d => d.x === x)) {
      c.save(); c.beginPath(); c.rect(x - 38, H - 22, 76, 22); c.clip();
      c.fillStyle = 'rgba(30,32,36,.28)'; c.fillRect(x - 38, H - 22, 76, 22);
      c.strokeStyle = 'rgba(30,32,36,.3)'; c.lineWidth = 3;
      for (let i = -3; i < 10; i++) { c.beginPath(); c.moveTo(x - 38 + i * 12, H); c.lineTo(x - 38 + i * 12 + 22, H - 22); c.stroke(); }
      c.restore();
      c.font = '800 15px "Barlow Condensed", "Arial Narrow", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.lineWidth = 3; c.strokeStyle = 'rgba(20,22,26,.6)'; c.strokeText('CLOSED', x, H - 11); c.fillStyle = '#f2c230'; c.fillText('CLOSED', x, H - 11);
    }
    // aisle letters
    c.font = '700 22px "Barlow Condensed", "Arial Narrow", sans-serif';
    s.aisles.forEach((x, i) => {
      c.fillStyle = 'rgba(255,255,255,.22)'; c.beginPath(); c.arc(x, 40, 15, 0, Math.PI * 2); c.fill();
      c.fillStyle = 'rgba(20,22,26,.55)'; c.fillText(String.fromCharCode(65 + i), x, 41);
    });
    // racks
    for (const r of s.racks) {
      c.fillStyle = 'rgba(0,0,0,.35)'; c.fillRect(r.x + 2, r.y + 3, r.w, r.h);
      c.fillStyle = C.rackBase; c.fillRect(r.x, r.y, r.w, r.h);
      // wire decking
      c.strokeStyle = 'rgba(255,255,255,.07)'; c.lineWidth = 0.6;
      for (let x = r.x + 3; x < r.x + r.w; x += 4) { c.beginPath(); c.moveTo(x, r.y); c.lineTo(x, r.y + r.h); c.stroke(); }
      // flue gap for back-to-back racks
      if (r.w > SLOT_D + 1) { c.fillStyle = '#1c1d21'; c.fillRect(r.x + r.w / 2 - 1.5, r.y, 3, r.h); }
      // beams along faces
      c.fillStyle = C.beam;
      c.fillRect(r.x, r.y, 2.6, r.h); c.fillRect(r.x + r.w - 2.6, r.y, 2.6, r.h);
      if (r.w > SLOT_D + 1) { c.fillRect(r.x + r.w / 2 - 4, r.y, 2, r.h); c.fillRect(r.x + r.w / 2 + 2, r.y, 2, r.h); }
      // uprights
      c.fillStyle = C.upright;
      for (let b = 0; b <= BAYS; b++) {
        const y = r.y + b * BAY - 2;
        for (const x of r.w > SLOT_D + 1 ? [r.x, r.x + r.w / 2 - 4.5, r.x + r.w / 2 + 0.5, r.x + r.w - 4] : [r.x, r.x + r.w - 4]) c.fillRect(x, y, 4, 4);
      }
      // end-of-aisle guards
      c.fillStyle = C.line;
      c.fillRect(r.x - 1, r.y - 5, r.w + 2, 3); c.fillRect(r.x - 1, r.y + r.h + 2, r.w + 2, 3);
      c.fillStyle = C.ink;
      for (let x = r.x; x < r.x + r.w; x += 6) { c.fillRect(x, r.y - 5, 2.4, 3); c.fillRect(x + 3, r.y + r.h + 2, 2.4, 3); }
    }
    // SKU signs at each end of each face
    const seen = new Set();
    for (const sl of s.slots) {
      if (!sl.end) continue;
      const r = s.racks[sl.rack], top = sl.cy < r.y + r.h / 2;
      const key = sl.group + (top ? 't' : 'b'); if (seen.has(key)) continue; seen.add(key);
      const x = sl.fx - sl.nx * 6.5, y = top ? r.y - 13 : r.y + r.h + 13;
      c.fillStyle = 'rgba(0,0,0,.35)'; rr(c, x - 6.5 + 1, y - 6.5 + 1.5, 13, 13, 2.5); c.fill();
      c.fillStyle = SKU[sl.sku].color; rr(c, x - 6.5, y - 6.5, 13, 13, 2.5); c.fill();
      icon(c, SKU[sl.sku].icon, x, y, 9, '#fff');
    }
    // pillars
    for (const b of s.obs) if (b.k === 'pillar') {
      c.fillStyle = 'rgba(0,0,0,.4)'; c.fillRect(b.x + 2, b.y + 3, b.w, b.h);
      c.save(); c.beginPath(); c.rect(b.x, b.y, b.w, b.h); c.clip();
      c.fillStyle = C.line; c.fillRect(b.x, b.y, b.w, b.h); c.fillStyle = C.ink;
      for (let i = -3; i < 5; i++) { c.beginPath(); c.moveTo(b.x + i * 6, b.y + b.h); c.lineTo(b.x + i * 6 + 3, b.y + b.h); c.lineTo(b.x + i * 6 + 3 + b.h, b.y); c.lineTo(b.x + i * 6 + b.h, b.y); c.fill(); }
      c.restore();
      c.fillStyle = '#6c7178'; c.fillRect(b.x + 4, b.y + 4, b.w - 8, b.h - 8);
    }
    // walls
    c.fillStyle = C.wall;
    c.fillRect(VIEW.x0, VIEW.y0, VIEW.w, -VIEW.y0); c.fillRect(VIEW.x0, 0, -VIEW.x0, H + 12); c.fillRect(W, 0, VIEW.x1 - W, H + 12);
    c.fillRect(VIEW.x0, H, VIEW.w, 12);
    c.fillStyle = C.wallTop;
    c.fillRect(VIEW.x0, -6, VIEW.w, 6); c.fillRect(-6, -6, 6, H + 18); c.fillRect(W, -6, 6, H + 18); c.fillRect(VIEW.x0, H, VIEW.w, 3);
    // dock door frames and bumpers; unused doors get a closed roll-up shutter with a padlock
    for (const x of DOOR_XS) {
      c.fillStyle = '#2a2d33'; c.fillRect(x - DOOR_W / 2, H, DOOR_W, 12);
      c.fillStyle = '#111'; c.fillRect(x - DOOR_W / 2 - 5, H + 9, 6, 9); c.fillRect(x + DOOR_W / 2 - 1, H + 9, 6, 9);
      if (!s.doors.some(d => d.x === x)) {
        c.fillStyle = '#8f979f'; c.fillRect(x - DOOR_W / 2 + 2, H, DOOR_W - 4, 12);
        c.fillStyle = 'rgba(0,0,0,.28)'; for (let yy = H + 2; yy < H + 12; yy += 2.4) c.fillRect(x - DOOR_W / 2 + 2, yy, DOOR_W - 4, 0.8);
        c.fillStyle = '#f2c230'; c.fillRect(x - DOOR_W / 2 + 2, H + 10.4, DOOR_W - 4, 1.6);
        c.strokeStyle = '#2a2c30'; c.lineWidth = 1.2; c.beginPath(); c.arc(x, H + 4.6, 2, Math.PI, 0); c.stroke();
        c.fillStyle = '#2a2c30'; c.fillRect(x - 2.8, H + 4.6, 5.6, 4.4); c.fillStyle = '#f2c230'; c.fillRect(x - 0.5, H + 6, 1, 1.6);
      }
    }
    // holiday banner along the top wall, with a garland
    {
      const bx = W / 2, bw = 520;
      c.fillStyle = 'rgba(0,0,0,.35)'; c.fillRect(bx - bw / 2 + 2, -22, bw, 18);
      c.fillStyle = '#b3202a'; c.fillRect(bx - bw / 2, -24, bw, 18);
      c.fillStyle = '#7e121a'; c.fillRect(bx - bw / 2, -8, bw, 2);
      c.font = '800 13px "Barlow Condensed", "Arial Narrow", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillStyle = '#ffe9a8'; c.fillText('PEAK SEASON  \u2605  EVERY BOX IS SOMEONE\u2019S CHRISTMAS  \u2605  SAFETY FIRST', bx, -14.5);
      for (let x = -20; x <= W + 20; x += 9) { // garland along the wall top
        const yy = -3 - 2.5 * Math.abs(Math.sin(x / 60 * Math.PI));
        c.fillStyle = (x / 9) % 2 ? '#1f7a40' : '#2a9a52'; c.beginPath(); c.arc(x, yy, 3.2, 0, 7); c.fill();
      }
      for (let x = 30; x < W; x += 60) { c.fillStyle = '#d12b2b'; c.beginPath(); c.arc(x, -2.5, 2.2, 0, 7); c.fill(); }
    }
    return cv;
  }

  function ensureMarks() {
    if (marks) return;
    marks = document.createElement('canvas'); marks.width = W * 2; marks.height = H * 2;
    mctx = marks.getContext('2d'); mctx.scale(2, 2);
  }

  // ------------------------------------------------ effects from sim events
  // Render-time bookkeeping (never feeds the sim): horn and payoff flashes per door, delayed landing effects, camera kicks.
  const honkAt = {}, fullAt = {}, shortAt = {}, landing = new WeakMap(), pend = [], kicks = [];
  const LAND = 0.09; // seconds a pallet takes to settle from carry height to the floor
  function kick(dx, dy, dur = 0.14) { kicks.push({ dx, dy, t: 0, dur }); if (kicks.length > 6) kicks.shift(); }
  function later(dt, fn) { pend.push({ at: lastT + dt, fn }); }
  function hornOn(door, now) { // mirrors the horn patterns in audio.js sfx.honk so the lights flash with the sound
    const h = honkAt[door]; if (!h) return 0;
    const dt = now - h.t; if (dt < 0 || dt > 1.3) return 0;
    if (h.level === 1) return dt < 0.42 ? 1 : 0;
    if (h.level === 2) return dt < 0.22 || (dt > 0.3 && dt < 0.6) ? 1 : 0;
    return dt < 1.1 ? 1 : 0;
  }
  function dust(x, y, n, spread = 12, sp = 1) {
    const R = Math.random;
    for (let i = 0; i < n; i++) {
      const a = R() * 6.28, v = (22 + R() * 26) * sp;
      parts.push({ k: 'dust', x: x + Math.cos(a) * spread, y: y + Math.sin(a) * spread, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 2.5 + R() * 3, life: 0.55 + R() * 0.4, t: 0 });
    }
  }
  function clearOfFork(s, x, y) { // nudge floating text off the forklift so it never sits on top of it
    const f = s.fork;
    if (Math.abs(x - f.x) < 70 && Math.abs(y - f.y) < 52) y = f.y - 56;
    return y;
  }
  function fx(e, s) {
    const R = Math.random, f = s.fork;
    switch (e.type) {
      case 'lift': dust(e.x, e.y, 8, 10, 0.8); break;
      case 'drop': {
        // the pallet is lowered over LAND seconds; dust, kick and shake happen when it touches the floor
        let best = null, bd = 9;
        for (const p of s.floor) { const d = Math.hypot(p.x - e.x, p.y - e.y); if (d < bd) { bd = d; best = p; } }
        if (best) landing.set(best, lastT);
        const a = f.a;
        later(LAND, () => { dust(e.x, e.y, 16, 13); kick(Math.cos(a) * 3.2, Math.sin(a) * 3.2); shake = Math.max(shake, 1.2); });
        break;
      }
      case 'load': {
        const t = s.trucks.find(t => t.id === e.truck);
        if (t) (t._anim ||= {})[e.slot] = { t0: lastT, x: e.x, y: e.y };
        later(LAND, () => { dust(e.x, H - 4, 14, 12); kick(0, 3.4); shake = Math.max(shake, 1.2); });
        // the +points float lands on the trailer slot the pallet goes to, never on the forklift
        const col = e.slot % 2, row = e.slot >> 1, px = (t ? t.x : e.x) + (col ? 13 : -13) + (col ? 22 : -22);
        floats.push({ x: px, y: H + 13 + 18 + row * 27, text: '+' + e.pts, col: '#fff', t: 0, life: 1.1, big: false, truck: e.truck });
        break;
      }
      case 'full': {
        const x = s.doors.find(d => d.i === e.door).x;
        fullAt[e.door] = lastT;
        // one combined callout instead of '+100' and 'TRUCK FULL' stacked over each other
        for (let i = floats.length - 1; i >= 0; i--) if (floats[i].truck === e.truck) floats.splice(i, 1);
        floats.push({ x, y: clearOfFork(s, x, H - 120), text: 'TRUCK FULL', sub: e.bonus ? `+${e.bonus} time bonus` : '', col: '#7dff9e', t: 0, life: 2.0, big: true });
        // confetti bursting from the trailer roof
        for (let i = 0; i < 90; i++) {
          const a = R() * 6.28, v = 70 + R() * 190;
          parts.push({ k: 'conf', x: x + (R() - 0.5) * 50, y: H + 13 + 20 + R() * 50, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60, r: 3 + R() * 3, col: LIGHTS[i % LIGHTS.length], rot: R() * 6, vr: (R() - 0.5) * 20, life: 1.5 + R() * 0.7, t: 0 });
        }
        flash = 0.25;
        break;
      }
      case 'short': {
        const x = s.doors.find(d => d.i === e.door).x;
        shortAt[e.door] = lastT;
        for (let i = floats.length - 1; i >= 0; i--) if (floats[i].honk === e.door + 1) floats.splice(i, 1);
        floats.push({ x, y: clearOfFork(s, x, H - 120), text: 'LEFT SHORT', sub: `${e.missing} pallet${e.missing > 1 ? 's' : ''} missing`, col: '#ff6a5c', t: 0, life: 2.2, big: true });
        shake = Math.max(shake, 5);
        break;
      }
      case 'honk': {
        const x = s.doors.find(d => d.i === e.door).x;
        honkAt[e.door] = { t: lastT, level: e.level };
        for (let i = floats.length - 1; i >= 0; i--) if (floats[i].honk === e.door + 1) floats.splice(i, 1);
        floats.push({ x, y: clearOfFork(s, x, H - 34), text: e.level >= 3 ? 'HOOONK!' : e.level === 2 ? 'HONK HONK' : 'HONK', col: e.level >= 2 ? '#ff6a5c' : '#ffd23f', t: 0, life: 1.1, big: true, honk: e.door + 1 });
        break;
      }
      case 'bump': {
        // directional camera kick into the obstacle, sparks from the actual contact point along the normal
        const nx = e.nx ?? -Math.cos(f.a), ny = e.ny ?? -Math.sin(f.a), m = Math.min(7, e.s / 18);
        kick(-nx * m, -ny * m, 0.16);
        shake = Math.max(shake, Math.min(3, e.s / 50));
        if (e.s > 45) {
          const cx = e.cx ?? f.x, cy = e.cy ?? f.y, base = Math.atan2(ny, nx);
          for (let i = 0; i < Math.min(16, e.s / 7); i++) { const a = base + (R() - 0.5) * 2.2, v = 50 + R() * 110; parts.push({ k: 'spark', x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.25 + R() * 0.25, t: 0 }); }
        }
        break;
      }
      case 'dock-bump': { // padded dock bumper: a soft thud, a puff at the lip, no sparks
        kick(0, Math.min(3.5, (e.s || 60) / 40), 0.14);
        dust(e.x, H - 6, 6, 8, 0.6);
        break;
      }
      case 'seat': kick(-(e.nx || 0) * 1.2, -(e.ny || 0) * 1.2, 0.1); break; // forks seat against the rack: rubber stop
      case 'spill': {
        shake = Math.max(shake, 6);
        for (let i = 0; i < 16; i++) { const a = R() * 6.28, v = 30 + R() * 80; parts.push({ k: 'box', x: e.x, y: e.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 3 + R() * 3, col: SKU[e.sku].color, rot: R() * 6, vr: (R() - 0.5) * 14, life: 1.6, t: 0 }); }
        break;
      }
      case 'oops': floats.push({ x: e.x, y: e.y - 20, text: '-100', col: '#ff6a5c', t: 0, life: 1.2 }); shake = Math.max(shake, 4); break;
      case 'reject': case 'miss': shake = Math.max(shake, 0.8); break;
    }
  }

  // ------------------------------------------------ dynamic drawing
  function trailer(c, s, t, now) {
    const d = s.doors.find(d => d.i === t.door);
    let off = 0;
    if (t.state === 'arriving') { const u = clamp(t.st / 2.6, 0, 1); off = (1 - (1 - (1 - u) ** 3)) * 200; }
    if (t.state === 'leaving') { const u = clamp((t.st - 0.9) / 2.3, 0, 1); off = u * u * 240; }
    const horn = hornOn(t.door, now);
    const x = d.x + (horn ? Math.sin(now * 70) * 0.9 : 0), y0 = H + 13 + off, L = TR_L, w = 64;
    const shortLeave = t.state === 'leaving' && !t.full, fullLeave = t.state === 'leaving' && t.full;
    c.save();
    // cab (further out)
    const cy = y0 + L + 4;
    c.fillStyle = 'rgba(0,0,0,.35)'; rr(c, x - 27, cy + 4, 58, CAB_H + 2, 6); c.fill();
    c.fillStyle = '#9aa1a8'; c.fillRect(x - 8, y0 + L - 2, 16, 8);
    const cabCol = ['#c8292b', '#1f5fae', '#2f8a4c', '#e07a12'][t.id % 4];
    c.fillStyle = cabCol; rr(c, x - 29, cy, 58, CAB_H, 7); c.fill();
    c.fillStyle = 'rgba(255,255,255,.18)'; rr(c, x - 26, cy + 2, 52, 9, 4); c.fill();
    c.fillStyle = '#1c2430'; rr(c, x - 24, cy + 27, 48, 9, 3); c.fill(); // windshield
    c.fillStyle = '#d8dde3'; c.fillRect(x - 25, cy + 5, 4, 16); c.fillRect(x + 21, cy + 5, 4, 16); // stacks
    c.fillStyle = '#222'; c.fillRect(x - 33, cy + 25, 5, 7); c.fillRect(x + 28, cy + 25, 5, 7); // mirrors
    const flashOn = horn || (t.state === 'docked' && t.left < 10 && Math.floor(now * (t.left < 5 ? 8 : 4)) % 2 === 0);
    if (flashOn || t.state === 'leaving' || t.state === 'arriving') {
      c.fillStyle = t.state === 'docked' ? 'rgba(255,200,60,.95)' : 'rgba(255,240,200,.9)';
      c.beginPath(); c.arc(x - 20, cy + CAB_H, 3, 0, 7); c.arc(x + 20, cy + CAB_H, 3, 0, 7); c.fill();
      c.drawImage(glow(t.state === 'docked' ? 'rgba(255,190,60,.35)' : 'rgba(255,230,160,.25)', 30), x - 60, cy + CAB_H - 30, 120, 90);
    }
    // trailer shell
    c.fillStyle = 'rgba(0,0,0,.4)'; c.fillRect(x - w / 2 + 3, y0 + 4, w, L);
    c.fillStyle = '#e4e8ec'; c.fillRect(x - w / 2, y0, w, L);
    c.fillStyle = '#c42a2a'; c.fillRect(x - w / 2, y0, 3, L); c.fillRect(x + w / 2 - 3, y0, 3, L);
    // interior floor (tinted red when it pulled out short)
    c.fillStyle = shortLeave ? '#5a1e1e' : '#6a4e34'; c.fillRect(x - w / 2 + 4, y0 + 3, w - 8, L - 7);
    c.strokeStyle = 'rgba(0,0,0,.22)'; c.lineWidth = 0.7;
    for (let xx = x - w / 2 + 8; xx < x + w / 2 - 4; xx += 6) { c.beginPath(); c.moveTo(xx, y0 + 3); c.lineTo(xx, y0 + L - 4); c.stroke(); }
    // manifest: ghost slots, filled as pallets go in
    const n = t.manifest.length, need = remaining(t), loadedN = t.loaded.length;
    const order = t.loaded.concat(need);
    for (let j = 0; j < n; j++) {
      const col = j % 2, row = j >> 1;
      const px = x + (col ? 13 : -13), py = y0 + 18 + row * 27;
      const sku = order[j];
      if (j < loadedN) {
        const ev = t._anim && t._anim[j];
        if (ev && typeof ev === 'object' && now - ev.t0 < LAND + 0.3) {
          // set down at the door (LAND seconds), then pushed into its slot
          const dt = now - ev.t0;
          if (dt < LAND) { const u = dt / LAND; pallet(c, ev.x, ev.y, 0, sku, 1 - u * u); }
          else { const u = clamp((dt - LAND) / 0.3, 0, 1), e = 1 - (1 - u) ** 3; pallet(c, ev.x + (px - ev.x) * e, ev.y + (py - ev.y) * e, 0, sku, dt - LAND < 0.05 ? -1 : 0); }
        } else pallet(c, px, py, 0, sku, 0);
      } else {
        c.setLineDash([3, 3]); c.strokeStyle = 'rgba(255,255,255,.6)'; c.lineWidth = 1.1;
        c.strokeRect(px - 11, py - 11, 22, 22); c.setLineDash([]);
        c.globalAlpha = shortLeave ? 0.35 : 0.55 + 0.25 * Math.sin(now * 4 + j); c.fillStyle = SKU[sku].color; rr(c, px - 8, py - 8, 16, 16, 3); c.fill(); c.globalAlpha = 1;
        icon(c, SKU[sku].icon, px, py, 11, '#fff');
        if (shortLeave) { // red X over every pallet it left without
          const u = clamp(t.st / 0.25, 0, 1), r = 9 * u;
          c.lineCap = 'round'; c.strokeStyle = 'rgba(10,12,18,.8)'; c.lineWidth = 5;
          c.beginPath(); c.moveTo(px - r, py - r); c.lineTo(px + r, py + r); c.moveTo(px + r, py - r); c.lineTo(px - r, py + r); c.stroke();
          c.strokeStyle = '#ff4a3d'; c.lineWidth = 3; c.stroke(); c.lineCap = 'butt';
        }
      }
    }
    if (fullLeave) {
      // roll door comes down over the load, then a green check is stamped on it
      const u = clamp(t.st / 0.4, 0, 1), e = 1 - (1 - u) ** 2, hh = (L - 6) * e;
      c.fillStyle = '#c9d0d7'; c.fillRect(x - w / 2 + 3, y0 + 2, w - 6, hh);
      c.fillStyle = 'rgba(0,0,0,.16)'; for (let yy = y0 + 5; yy < y0 + 2 + hh; yy += 5) c.fillRect(x - w / 2 + 3, yy, w - 6, 1.2);
      c.fillStyle = '#8a929b'; c.fillRect(x - w / 2 + 3, y0 + 2 + hh - 2, w - 6, 2);
      if (t.st > 0.45) {
        const v = clamp((t.st - 0.45) / 0.15, 0, 1), sc = 1.6 - 0.6 * v, ccy = y0 + 2 + (L - 6) / 2;
        c.save(); c.translate(x, ccy); c.scale(sc, sc); c.globalAlpha = v; c.rotate(-0.12);
        c.fillStyle = '#2fbf5c'; c.beginPath(); c.arc(0, 0, 17, 0, 7); c.fill();
        c.strokeStyle = '#fff'; c.lineWidth = 2; c.stroke();
        c.strokeStyle = '#fff'; c.lineWidth = 4.5; c.lineCap = 'round'; c.lineJoin = 'round';
        c.beginPath(); c.moveTo(-8, 0); c.lineTo(-2.5, 6); c.lineTo(9, -6.5); c.stroke();
        c.restore();
      }
    }
    // countdown bar along the side, anchored at the door end so it stays in view as it empties
    if (t.state !== 'arriving') {
      const u = t.state === 'docked' ? t.left / t.limit : t.full ? 1 : 0;
      const col = t.left > 10 ? '#3fd16b' : t.left > 5 ? '#ffb02e' : '#ff4a3d';
      c.fillStyle = 'rgba(0,0,0,.45)'; c.fillRect(x + w / 2 + 5, y0 + 3, 6, L - 8);
      c.fillStyle = t.full ? '#3fd16b' : col; c.fillRect(x + w / 2 + 5, y0 + 3, 6, (L - 8) * u);
    }
    // rear marker lights
    c.fillStyle = '#ff3b30'; c.fillRect(x - w / 2 + 1, y0 + 1, 4, 2); c.fillRect(x + w / 2 - 5, y0 + 1, 4, 2);
    if (t.state === 'docked' && t.left < 10) {
      c.strokeStyle = `rgba(255,74,61,${0.4 + 0.4 * Math.sin(now * (t.left < 5 ? 18 : 10))})`; c.lineWidth = 2.5;
      c.strokeRect(x - w / 2 - 2, y0 - 1, w + 4, L + 2);
    }
    c.restore();
  }

  function doors(c, s, now) {
    for (const d of s.doors) {
      const x = d.x, o = d.open;
      const t = d.truck && s.trucks.find(t => t.id === d.truck);
      const horn = hornOn(d.i, now), hl = honkAt[d.i] ? honkAt[d.i].level : 0;
      const fullF = fullAt[d.i] != null && now - fullAt[d.i] < 1.5, shortF = shortAt[d.i] != null && now - shortAt[d.i] < 1.5;
      // dock stripes light up with the horn (amber, red from the second honk), green on a full truck, red when it left short
      const stripe = horn ? (hl >= 2 ? '255,74,61' : '255,176,46') : fullF ? '63,209,107' : shortF && Math.floor(now * 6) % 2 ? '255,74,61' : null;
      if (stripe) {
        c.fillStyle = `rgba(${stripe},.6)`; c.fillRect(x - 38, H - 16, 76, 16);
        c.drawImage(glow(`rgba(${stripe},.45)`, 40), x - 60, H - 48, 120, 72);
      }
      // leveler plate
      if (o > 0) {
        c.fillStyle = '#757c84'; c.fillRect(x - 28, H - 2, 56, 4 + 12 * o);
        c.fillStyle = 'rgba(255,255,255,.18)';
        for (let i = 0; i < 9; i++) for (let j = 0; j < 3; j++) c.fillRect(x - 25 + i * 6 + (j % 2) * 3, H + 1 + j * 4 * o, 1.4, 1.4);
      }
      // roll-up door panel shrinking into the header
      const ph = 12 * (1 - o);
      if (ph > 0.3) {
        c.fillStyle = '#9aa2ab'; c.fillRect(x - DOOR_W / 2 + 2, H, DOOR_W - 4, ph);
        c.fillStyle = 'rgba(0,0,0,.22)'; for (let yy = H + 2; yy < H + ph; yy += 2.4) c.fillRect(x - DOOR_W / 2 + 2, yy, DOOR_W - 4, 0.7);
      }
      // countdown across the dock leveler, right where the forks go in
      if (t && t.state === 'docked') {
        const u = clamp(t.left / t.limit, 0, 1), bc = t.left > 10 ? '#3fd16b' : t.left > 5 ? '#ffb02e' : '#ff4a3d';
        c.fillStyle = 'rgba(8,10,14,.8)'; c.fillRect(x - 30, H - 7, 60, 5);
        c.fillStyle = bc; c.fillRect(x - 29, H - 6, 58 * u, 3);
      }
      // dock light + countdown on the wall
      let col;
      if (fullF) col = '#3fd16b';
      else if (shortF) col = Math.floor(now * 6) % 2 ? '#ff4a3d' : '#5a1a18';
      else if (horn) col = hl >= 2 ? '#ff4a3d' : '#ffb02e';
      else if (t && t.state === 'docked') col = t.left > 10 ? '#3fd16b' : (Math.floor(now * (t.left < 5 ? 8 : 4)) % 2 ? '#ff4a3d' : '#ffb02e');
      else if (t && t.state === 'arriving') col = Math.floor(now * 3) % 2 ? '#ffb02e' : '#5a3a10';
      else col = '#ff4a3d';
      c.fillStyle = '#111'; rr(c, x - DOOR_W / 2 - 22, H + 1, 16, 10, 2); c.fill();
      c.fillStyle = col; c.beginPath(); c.arc(x - DOOR_W / 2 - 14, H + 6, horn || fullF ? 4 : 3.2, 0, 7); c.fill();
      const big = horn || fullF || shortF;
      c.drawImage(glow(col + (big ? 'aa' : '55'), 26), x - DOOR_W / 2 - 14 - (big ? 38 : 26), H + 6 - (big ? 38 : 30), big ? 76 : 52, big ? 76 : 52);
      if (t && t.state === 'docked') {
        c.fillStyle = '#0b0c0e'; rr(c, x + DOOR_W / 2 + 6, H + 0.5, 24, 11, 2); c.fill();
        c.font = '700 10px "Barlow Condensed", monospace'; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillStyle = t.left > 10 ? '#7dff9e' : '#ff6a5c';
        c.fillText(String(Math.ceil(t.left)), x + DOOR_W / 2 + 18, H + 6.5);
      }
    }
  }

  function stringLights(c, now) {
    const y = H - 3;
    c.strokeStyle = 'rgba(20,20,20,.7)'; c.lineWidth = 0.8;
    c.beginPath();
    for (let x = 0; x <= W; x += 4) c.lineTo(x, y - 3 - 3 * Math.abs(Math.sin(x / 36 * Math.PI)));
    c.stroke();
    for (let x = 18, i = 0; x < W; x += 36, i++) {
      if (DOOR_XS.some(dx => Math.abs(dx - x) < 36)) continue;
      const col = LIGHTS[i % LIGHTS.length], tw = 0.55 + 0.45 * Math.sin(now * 2.2 + i * 1.7);
      const by = y - 3 - 3 * Math.abs(Math.sin(x / 36 * Math.PI)) + 1.5;
      c.globalAlpha = tw; c.drawImage(glow(col + 'aa', 14), x - 14, by - 14, 28, 28);
      c.globalAlpha = 1; c.fillStyle = '#2a2c30'; c.fillRect(x - 1.2, by - 4.2, 2.4, 2);
      c.fillStyle = col; c.beginPath(); c.ellipse(x, by, 2.4, 3, 0, 0, 7); c.fill();
      c.fillStyle = 'rgba(255,255,255,.7)'; c.beginPath(); c.arc(x - 0.8, by - 0.9, 0.8, 0, 7); c.fill();
    }
    // wreath over the middle wall
    const wx = W / 2, wy = H + 6;
    for (let i = 0; i < 14; i++) { const a = i / 14 * 6.28; c.fillStyle = i % 2 ? '#1f7a40' : '#2a9a52'; c.beginPath(); c.arc(wx + Math.cos(a) * 7, wy + Math.sin(a) * 7, 3.4, 0, 7); c.fill(); }
    c.fillStyle = '#d12b2b'; c.beginPath(); c.arc(wx, wy + 7, 2.4, 0, 7); c.fill();
  }

  function worker(c, w, now, s) {
    const down = w.down > 0, f = s.fork, dist = Math.hypot(w.x - f.x, w.y - f.y);
    // always-on ground ring so pickers read at a glance; stronger when the forklift is close
    const near = dist < 140;
    c.strokeStyle = down ? 'rgba(255,74,61,.55)' : near ? 'rgba(255,122,26,.6)' : 'rgba(255,122,26,.28)';
    c.lineWidth = near || down ? 1.6 : 1.2;
    c.beginPath(); c.arc(w.x, w.y, 16 + 1.5 * Math.sin(now * 4 + w.id), 0, 7); c.stroke();
    c.save(); c.translate(w.x, w.y); c.scale(1.35, 1.35);
    c.rotate((w.dir ?? 0) + (down ? Math.PI / 2 : 0));
    c.fillStyle = 'rgba(0,0,0,.3)'; c.beginPath(); c.ellipse(1.5, 2, down ? 10 : 8, 6, 0, 0, 7); c.fill();
    const sw = down ? 0 : Math.sin(w.walk * 0.35) * 3.2;
    if (down) { // laid flat: legs out behind, arms splayed
      c.fillStyle = '#2b3442'; c.beginPath(); c.ellipse(0, -3, 2.6, 1.8, 0, 0, 7); c.ellipse(0, 3, 2.6, 1.8, 0, 0, 7); c.fill();
    } else {
      c.fillStyle = '#2b3442'; // boots
      c.beginPath(); c.ellipse(sw, -3, 2.6, 1.8, 0, 0, 7); c.ellipse(-sw, 3, 2.6, 1.8, 0, 0, 7); c.fill();
    }
    c.fillStyle = '#ff7a1a'; c.beginPath(); c.ellipse(0, 0, 4.2, 7, 0, 0, 7); c.fill(); // hi-vis vest
    c.strokeStyle = '#fff'; c.lineWidth = 0.9; c.stroke(); // white outline so the vest pops off the grey floor
    c.fillStyle = 'rgba(255,255,255,.85)'; c.fillRect(-1, -7, 1.4, 14); c.fillRect(1.4, -7, 1.4, 14);
    c.fillStyle = '#e8c4a0'; c.beginPath();
    if (down) { c.arc(2.5, -9, 1.6, 0, 7); c.arc(2.5, 9, 1.6, 0, 7); } else { c.arc(-sw * 0.4 + 0.5, -7.5, 1.6, 0, 7); c.arc(sw * 0.4 + 0.5, 7.5, 1.6, 0, 7); }
    c.fill(); // hands
    const hats = ['#2e9e5b', '#d12b2b', '#1f5fae'];
    c.fillStyle = '#e8c4a0'; c.beginPath(); c.arc(0.5, 0, 3.4, 0, 7); c.fill();
    c.fillStyle = hats[w.hat]; c.beginPath(); c.moveTo(-3, -3.2); c.lineTo(-3, 3.2); c.lineTo(-8.5, 1.5); c.fill(); // elf hat
    c.fillStyle = '#fff'; c.beginPath(); c.arc(-8.5, 1.5, 1.3, 0, 7); c.fill();
    if (!down) { c.fillStyle = '#7a5230'; c.fillRect(3.2, 2.5, 3.2, 4.4); c.fillStyle = '#f4f1e8'; c.fillRect(3.6, 3, 2.4, 3.4); }
    c.restore();
    if (down) {
      // dropped scanner and the boxes they were carrying, scattered beside them
      const a = w.dir ?? 0, ca = Math.cos(a), sa_ = Math.sin(a);
      const at = (u, v) => [w.x + ca * u - sa_ * v, w.y + sa_ * u + ca * v];
      for (const [u, v, r] of [[12, 9, 0.4], [16, -6, -0.3], [-4, 14, 0.9]]) {
        const [bx, by] = at(u, v); c.save(); c.translate(bx, by); c.rotate(a + r);
        c.fillStyle = '#b07a45'; c.fillRect(-3, -3, 6, 6); c.fillStyle = '#d9a86c'; c.fillRect(-3, -0.6, 6, 1.2); c.restore();
      }
      const [sx, sy] = at(-10, -10); c.fillStyle = '#1b1d22'; c.fillRect(sx - 2.5, sy - 1.5, 5, 3); c.fillStyle = '#ff3b30'; c.fillRect(sx + 1, sy - 0.6, 1.2, 1.2);
      // dizzy stars orbiting the head
      const [hx, hy] = at(0, -1);
      for (let i = 0; i < 3; i++) {
        const ang = now * 5 + i * 2.09, sx2 = hx + Math.cos(ang) * 9, sy2 = hy - 4 + Math.sin(ang) * 4;
        c.save(); c.translate(sx2, sy2); c.rotate(now * 3 + i); c.scale(0.28, 0.28);
        c.fillStyle = '#ffe066'; c.strokeStyle = '#3a2a00'; c.lineWidth = 2; c.translate(-12, -12); c.fill(PATHS.star); c.stroke(PATHS.star); c.restore();
      }
    }
    if (down || w.look > 0 || w.alert > 0) {
      c.fillStyle = down ? '#ff4a3d' : '#ffd23f';
      c.font = '700 13px "Barlow Condensed", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      const by = w.y - 19 - Math.abs(Math.sin(now * 8)) * 2;
      c.beginPath(); c.arc(w.x, by, 6.5, 0, 7); c.fill();
      c.fillStyle = '#111'; c.fillText(down ? '✱' : '!', w.x, by + 0.5);
    }
  }

  function forklift(c, s, now, alpha) {
    const f = s.fork;
    const x = f.px != null ? f.px + (f.x - f.px) * alpha : f.x, y = f.py != null ? f.py + (f.y - f.py) * alpha : f.y;
    let a = f.a; if (f.pa != null) { let da = f.a - f.pa; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI; a = f.pa + da * alpha; }
    const moving = Math.abs(f.fwd) > 4;
    // floor spot light in the direction of travel
    if (moving) {
      const dir = Math.sign(f.fwd), d = dir > 0 ? 62 : -58;
      const sx = x + Math.cos(a) * d, sy = y + Math.sin(a) * d;
      const g = c.createRadialGradient(sx, sy, 0, sx, sy, 15);
      g.addColorStop(0, dir > 0 ? 'rgba(80,160,255,.75)' : 'rgba(255,70,60,.7)'); g.addColorStop(1, 'rgba(80,160,255,0)');
      c.fillStyle = g; c.beginPath(); c.ellipse(sx, sy, 15, 15, 0, 0, 7); c.fill();
    }
    c.save(); c.translate(x, y); c.rotate(a);
    // shadow
    c.fillStyle = 'rgba(0,0,0,.33)'; rr(c, -27 + 2.5, -13 + 3.5, 32, 26, 6); c.fill();
    // wheels
    c.fillStyle = '#16171a';
    c.fillRect(-5, -14.5, 10, 5); c.fillRect(-5, 9.5, 10, 5);
    for (const sy of [-11, 11]) { c.save(); c.translate(-21, sy); c.rotate(-f.steer); c.fillRect(-4, -2.2, 8, 4.4); c.restore(); }
    // forks + mast
    if (!f.carry) {
      c.fillStyle = '#868d95'; c.fillRect(5, -8, FL.tip - 5, 3.4); c.fillRect(5, 4.6, FL.tip - 5, 3.4);
      c.fillStyle = '#b5bcc4'; c.fillRect(5, -8, FL.tip - 5, 1); c.fillRect(5, 4.6, FL.tip - 5, 1);
    }
    c.fillStyle = '#34383e'; c.fillRect(2, -12, 4.5, 24);
    c.fillStyle = '#6a7079'; c.fillRect(3, -10, 1.2, 20);
    // body
    c.fillStyle = C.forkDark; rr(c, -26.5, -12.5, 31, 25, 5); c.fill();
    c.fillStyle = C.fork; rr(c, -25.5, -11.5, 29, 23, 4.5); c.fill();
    // counterweight with chevrons
    c.save(); rr(c, -26, -12, 9, 24, 5); c.clip();
    c.fillStyle = '#2a2c30'; c.fillRect(-26, -12, 9, 24);
    c.fillStyle = C.fork; for (let i = -14; i < 14; i += 6) { c.beginPath(); c.moveTo(-26, i); c.lineTo(-17, i + 4); c.lineTo(-17, i + 6.5); c.lineTo(-26, i + 2.5); c.fill(); }
    c.restore();
    // LPG bottle
    c.fillStyle = '#e8ebee'; rr(c, -21, -8.5, 5, 17, 2.5); c.fill();
    c.fillStyle = '#c9ced3'; c.fillRect(-21, -1, 5, 2);
    // seat + driver
    c.fillStyle = '#25272b'; rr(c, -15, -6.5, 8, 13, 2); c.fill();
    c.fillStyle = '#c72424'; c.beginPath(); c.ellipse(-8.5, 0, 4.6, 5.4, 0, 0, 7); c.fill(); // shoulders/coat
    c.fillStyle = '#f0c9a0'; c.beginPath(); c.arc(-8, 0, 3.1, 0, 7); c.fill();
    c.fillStyle = '#d42a2a'; c.beginPath(); c.moveTo(-10, -3.2); c.lineTo(-10, 3.2); c.lineTo(-15.5, 4.2); c.fill(); // santa hat
    c.fillStyle = '#fff'; c.fillRect(-10.6, -3.4, 1.6, 6.8); c.beginPath(); c.arc(-15.5, 4.2, 1.4, 0, 7); c.fill();
    c.fillStyle = '#2a2c30'; c.beginPath(); c.arc(-3.5, 0, 3, 0, 7); c.fill(); // steering wheel
    c.fillStyle = C.fork; c.beginPath(); c.arc(-3.5, 0, 1.6, 0, 7); c.fill();
    // overhead guard
    c.strokeStyle = '#17181b'; c.lineWidth = 1.8;
    rr(c, -17, -11, 19.5, 22, 2); c.stroke();
    c.lineWidth = 1.1; c.beginPath();
    for (const gy of [-5.5, 0, 5.5]) { c.moveTo(-17, gy); c.lineTo(2.5, gy); }
    c.stroke();
    // beacon
    const on = moving && Math.floor(now * 5) % 2 === 0;
    c.fillStyle = on ? '#ffb000' : '#8a5a00'; c.beginPath(); c.arc(-18, -8.5, 2, 0, 7); c.fill();
    if (on) { const g = c.createRadialGradient(-18, -8.5, 0, -18, -8.5, 14); g.addColorStop(0, 'rgba(255,176,0,.45)'); g.addColorStop(1, 'rgba(255,176,0,0)'); c.fillStyle = g; c.fillRect(-32, -22, 28, 28); }
    // headlights
    c.fillStyle = '#fff6d0'; c.fillRect(2, -11.5, 2, 2.5); c.fillRect(2, 9, 2, 2.5);
    if (f.fwd < -3) { c.fillStyle = '#ff3b30'; c.fillRect(-26.5, -11, 1.6, 3); c.fillRect(-26.5, 8, 1.6, 3); }
    c.restore();
    // carried pallet (in world coords so we can animate it from the rack)
    if (f.carry) {
      const u = f.carry.anim, e = 1 - (1 - u) ** 3;
      const hx = x + Math.cos(a) * FL.hold, hy = y + Math.sin(a) * FL.hold;
      const px = f.carry.fx + (hx - f.carry.fx) * e, py = f.carry.fy + (hy - f.carry.fy) * e;
      pallet(c, px, py, a, f.carry.sku, 0.3 + 0.7 * e);
    }
  }

  // off-screen pointer for doors that want what you're holding, or the most urgent dock
  function pointers(c, s, now, screen) {
    if (!follow) return;
    const f = s.fork, wantD = [];
    for (const t of s.trucks) if (t.state === 'docked' || t.state === 'arriving') {
      const need = remaining(t);
      if (f.carry ? need.includes(f.carry.sku) : need.length) wantD.push(t);
    }
    for (const t of wantD) {
      const wx = t.x, wy = H - 8;
      const sx = (wx - camX) * k + cw / 2, sy = (wy - camY) * k + inset + (ch - inset - insetB) / 2;
      const m = 26, bot = ch - insetB - m, xl = sa.l + m, xr = cw - sa.r - m;
      // on screen = inside the canvas (minus safe areas) and not hidden under a touch button
      const under = avoid.some(r => sx > r.x0 - 6 && sx < r.x1 + 6 && sy > r.y0 - 6 && sy < r.y1 + 6);
      if (sx > xl && sx < xr && sy > inset + m && sy < ch - sa.b - 12 && !under) continue;
      let cx = clamp(sx, xl, xr), cy = clamp(sy, inset + m, bot);
      // keep clear of on-screen touch buttons: slide up above any button it lands on
      for (const r of avoid) if (cx > r.x0 - 20 && cx < r.x1 + 20 && cy > r.y0 - 20 && cy < r.y1 + 20) cy = r.y0 - 24;
      const ang = Math.atan2(sy - cy, sx - cx);
      c.save(); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.translate(cx, cy);
      const col = t.state === 'docked' && t.left < 10 ? '#ff4a3d' : f.carry ? '#3fd16b' : '#ffd23f';
      c.fillStyle = 'rgba(10,14,22,.8)'; c.beginPath(); c.arc(0, 0, 17, 0, 7); c.fill();
      c.strokeStyle = col; c.lineWidth = 2.5; c.stroke();
      c.rotate(ang); c.fillStyle = col; c.beginPath(); c.moveTo(24, 0); c.lineTo(15, -6); c.lineTo(15, 6); c.fill();
      c.rotate(-ang);
      c.font = '700 15px "Barlow Condensed", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#fff';
      c.fillText(String(t.door + 1), 0, 1);
      c.restore();
    }
  }

  function draw(s, o) {
    const now = o.now, dtR = Math.min(0.05, Math.max(0, now - lastT)); lastT = now;
    if (gameKey !== s.obs) {
      gameKey = s.obs; statKey = ''; if (mctx) mctx.clearRect(0, 0, W, H); parts.length = 0; floats.length = 0;
      pend.length = 0; kicks.length = 0; lastWheels.l = lastWheels.r = null;
      for (const o of [honkAt, fullAt, shortAt]) for (const k2 in o) delete o[k2];
    }
    // effects scheduled for when a pallet touches down
    for (let i = pend.length - 1; i >= 0; i--) if (now >= pend[i].at) { const p = pend[i]; pend.splice(i, 1); p.fn(); }
    const key = pk + ':' + s.shift + ':' + s.seed;
    if (statKey !== key) { stat = buildStatic(s); statKey = key; }
    ensureMarks();
    const f = s.fork;
    // camera
    if (follow) {
      const visW = cw / k, visH = (ch - inset - insetB) / k;
      const lx = f.x + f.vx * 0.45 + Math.cos(f.a) * 30, ly = f.y + f.vy * 0.45 + Math.sin(f.a) * 30;
      const tx = visW >= VIEW.w ? W / 2 : clamp(lx, VIEW.x0 + visW / 2, VIEW.x1 - visW / 2);
      let ty = visH >= FIT_H ? (VIEW.y0 + FIT_H / 2) : clamp(ly, VIEW.y0 + visH / 2, VIEW.y0 + FIT_H - visH / 2 + 24);
      // near the dock, keep the door line above the on-screen touch buttons (they sit over the bottom corners)
      if (avoid.length && visH < FIT_H) {
        let top = Infinity; for (const r of avoid) top = Math.min(top, r.y0);
        const midY = inset + (ch - inset - insetB) / 2;
        const needH = H - (top - 14 - midY) / k;            // door line clears the buttons
        const wantRig = RIG_END - (top - 6 - midY) / k;      // better: the whole rig clears them
        const forkMax = f.y - 130 + (midY - inset) / k;       // ...as long as the forklift stays in view
        const need = Math.max(needH, Math.min(wantRig, forkMax));
        const wgt = clamp((f.y - (H - 230)) / 130, 0, 1);
        if (need > ty) ty += (Math.min(need, VIEW.y1 - visH / 2) - ty) * wgt;
      }
      const sm = o.snap ? 1 : 1 - Math.exp(-dtR * 5);
      camX += (tx - camX) * sm; camY += (ty - camY) * sm;
    } else { camX = (VIEW.x0 + VIEW.x1) / 2; camY = VIEW.y0 + FIT_H / 2; }
    shake *= Math.exp(-dtR * 9); flash = Math.max(0, flash - dtR);
    // directional kicks (push out and settle back) plus a small random shake for the big failures
    let kx = 0, ky = 0;
    for (let i = kicks.length - 1; i >= 0; i--) {
      const q = kicks[i]; q.t += dtR; const u = q.t / q.dur;
      if (u >= 1) { kicks.splice(i, 1); continue; }
      const e = Math.sin(Math.PI * Math.min(1, u * 1.6)) * (1 - u);
      kx += q.dx * e; ky += q.dy * e;
    }
    const shx = o.reduced ? 0 : (Math.random() - 0.5) * shake + kx, shy = o.reduced ? 0 : (Math.random() - 0.5) * shake + ky;
    const midY = inset + (ch - inset - insetB) / 2;
    const ox = Math.round((cw / 2 - camX * k + shx) * dpr), oy = Math.round((midY - camY * k + shy) * dpr);
    const kk = k * dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // night lot around the building, with screen-space snowfall so wide screens aren't dead margins
    ctx.fillStyle = '#151b27'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!o.reduced) for (const p of bgSnow) {
      p.y += p.v * dtR; p.x += (Math.sin(now * 0.7 + p.ph) * 8 + 5) * dtR;
      if (p.y > ch + 4) { p.y = -4; p.x = Math.random() * cw; } if (p.x > cw + 4) p.x = -4;
      ctx.fillStyle = `rgba(230,238,250,${p.a})`; ctx.fillRect(p.x * dpr, p.y * dpr, p.r * dpr, p.r * dpr);
    }
    ctx.setTransform(kk, 0, 0, kk, ox, oy);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(stat, VIEW.x0, VIEW.y0, VIEW.w, VIEW.h);

    // tire marks
    const fr = forkFrame(f);
    const wl = fr.at(-21, -11), wr = fr.at(-21, 11);
    const skid = Math.abs(f.slip) > 16 || (f.ice && Math.abs(f.fwd) > 40);
    // skip long segments: several sim ticks in one frame, a respawn or a restart would draw straight chords
    if (skid && lastWheels.l && Math.hypot(wl.x - lastWheels.l.x, wl.y - lastWheels.l.y) < 10) {
      mctx.strokeStyle = f.ice ? 'rgba(255,255,255,.14)' : 'rgba(25,22,20,.16)'; mctx.lineWidth = 3; mctx.lineCap = 'round';
      mctx.beginPath(); mctx.moveTo(lastWheels.l.x, lastWheels.l.y); mctx.lineTo(wl.x, wl.y); mctx.moveTo(lastWheels.r.x, lastWheels.r.y); mctx.lineTo(wr.x, wr.y); mctx.stroke();
    }
    lastWheels.l = wl; lastWheels.r = wr;
    markFade += dtR;
    if (markFade > 1.5) { markFade = 0; mctx.save(); mctx.globalCompositeOperation = 'destination-out'; mctx.fillStyle = 'rgba(0,0,0,.05)'; mctx.fillRect(0, 0, W, H); mctx.restore(); }
    ctx.drawImage(marks, 0, 0, W, H);

    // trucks then door hardware (trucks live outside the wall)
    ctx.save(); ctx.beginPath(); ctx.rect(VIEW.x0, H + 12, VIEW.w, VIEW.y1 - H - 12); ctx.clip();
    for (const t of s.trucks) trailer(ctx, s, t, now);
    // falling snow outside
    for (const p of snow) {
      p.y += p.v * dtR; p.x += Math.sin(now + p.ph) * 6 * dtR + 4 * dtR;
      if (p.y > VIEW.y1 + 4) { p.y = H + 10; p.x = Math.random() * (W + 80) - 40; }
      ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
    }
    ctx.restore();
    doors(ctx, s, now);
    stringLights(ctx, now);

    // what's wanted: pulse pallets of needed SKUs, glow doors that want the load
    const want = wanted(s);
    const pulse = 0.5 + 0.5 * Math.sin(now * 5);
    if (!f.carry) {
      const nearest = {};
      for (const sl of s.slots) if (sl.has && sl.sku in want) {
        const urgent = want[sl.sku] < 12;
        ctx.strokeStyle = urgent ? `rgba(255,90,70,${0.55 + 0.45 * pulse})` : `rgba(255,236,150,${0.45 + 0.5 * pulse})`;
        ctx.lineWidth = 3; ctx.strokeRect(sl.cx - 13.5, sl.cy - 13.5, 27, 27);
        const ax = sl.fx + sl.nx * 40, d = Math.hypot(ax - f.x, sl.fy - f.y);
        if (!nearest[sl.sku] || d < nearest[sl.sku].d) nearest[sl.sku] = { d, sl };
      }
      for (const { sl } of Object.values(nearest)) {
        // bouncing chevron in the aisle, pointing at the closest pallet of each SKU a truck wants
        const bob = Math.sin(now * 7) * 3, x = sl.fx + sl.nx * (20 + bob), y = sl.fy;
        ctx.save(); ctx.translate(x, y); ctx.rotate(sl.nx > 0 ? Math.PI : 0); ctx.scale(1.5, 1.5);
        ctx.fillStyle = want[sl.sku] < 12 ? '#ff5a46' : '#ffe066'; ctx.strokeStyle = 'rgba(10,12,18,.8)'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(-7, -7); ctx.lineTo(1, 0); ctx.lineTo(-7, 7); ctx.lineTo(-7, 3); ctx.lineTo(-3, 0); ctx.lineTo(-7, -3); ctx.closePath();
        ctx.stroke(); ctx.fill(); ctx.restore();
      }
    } else {
      for (const t of s.trucks) if ((t.state === 'docked' || t.state === 'arriving') && remaining(t).includes(f.carry.sku)) {
        const g = ctx.createLinearGradient(0, H, 0, H - 90);
        g.addColorStop(0, `rgba(63,209,107,${0.35 + 0.3 * pulse})`); g.addColorStop(1, 'rgba(63,209,107,0)');
        ctx.fillStyle = g; ctx.fillRect(t.x - 36, H - 90, 72, 90);
        ctx.fillStyle = `rgba(63,209,107,${0.6 + 0.4 * pulse})`;
        for (let i = 0; i < 3; i++) { const yy = H - 70 + i * 16 + (now * 30 % 16); ctx.beginPath(); ctx.moveTo(t.x - 10, yy); ctx.lineTo(t.x, yy + 8); ctx.lineTo(t.x + 10, yy); ctx.lineTo(t.x + 10, yy + 3.5); ctx.lineTo(t.x, yy + 11.5); ctx.lineTo(t.x - 10, yy + 3.5); ctx.fill(); }
      }
    }

    // rack pallets + restock
    const anyWant = !f.carry && Object.keys(want).length > 0;
    for (const sl of s.slots) {
      if (sl.has) pallet(ctx, sl.cx, sl.cy, 0, sl.sku, 0, anyWant && !(sl.sku in want) ? 0.55 : 1);
      else if (sl.restock > 0) {
        const u = 1 - (sl.restock - s.t) / cfgOf(s).restock;
        ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(sl.cx, sl.cy, 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(u, 0, 1)); ctx.stroke();
      }
    }
    for (const p of s.floor) {
      // a freshly dropped pallet settles from carry height over LAND seconds, then squashes for a frame
      const t0 = landing.get(p), dt = t0 == null ? 9 : now - t0;
      pallet(ctx, p.x, p.y, p.a, p.sku, dt < LAND ? 1 - (dt / LAND) ** 2 : dt < LAND + 0.05 ? -1 : 0);
    }

    // fork-target assist: show what Space would grab
    if (s.phase === 'play') {
      if (!f.carry) {
        const lt = liftTarget(s);
        if (lt.best) {
          ctx.strokeStyle = '#3fd16b'; ctx.lineWidth = 2.2;
          ctx.strokeRect(lt.best.x - 13, lt.best.y - 13, 26, 26);
        }
      } else {
        const d = dockTarget(s);
        if (d && d.truck) { ctx.strokeStyle = '#3fd16b'; ctx.lineWidth = 2.2; ctx.strokeRect(d.x - 20, H - 26, 40, 26); }
      }
    }

    for (const w of s.workers) worker(ctx, w, now, s);
    forklift(ctx, s, now, o.alpha ?? 1);

    // particles
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i]; p.t += dtR;
      if (p.t > p.life) { parts.splice(i, 1); continue; }
      const u = p.t / p.life;
      p.x += p.vx * dtR; p.y += p.vy * dtR;
      if (p.k === 'dust') { p.vx *= 0.9; p.vy *= 0.9; ctx.fillStyle = `rgba(232,224,208,${0.62 * (1 - u) ** 1.5})`; ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (1 + u * 2.2), 0, 7); ctx.fill(); }
      else if (p.k === 'spark') { ctx.strokeStyle = `rgba(255,210,90,${1 - u})`; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03); ctx.stroke(); }
      else if (p.k === 'conf' || p.k === 'box') {
        p.vx *= 0.97; p.vy = p.vy * 0.97 + (p.k === 'conf' ? 60 * dtR : 0); p.rot += p.vr * dtR;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.globalAlpha = 1 - u * u;
        ctx.fillStyle = p.col; ctx.fillRect(-p.r / 2, -p.r / 2, p.r, p.r * (p.k === 'conf' ? 0.5 : 1)); ctx.restore();
      }
    }
    // floating text
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let i = floats.length - 1; i >= 0; i--) {
      const fl = floats[i]; fl.t += dtR;
      if (fl.t > fl.life) { floats.splice(i, 1); continue; }
      const u = fl.t / fl.life, pop = Math.min(1, fl.t / 0.12);
      ctx.save(); ctx.translate(fl.x, fl.y - u * (fl.honk ? 8 : 26)); ctx.scale(pop, pop);
      ctx.font = `800 ${fl.big ? 24 : 16}px "Barlow Condensed", sans-serif`;
      ctx.globalAlpha = 1 - Math.max(0, u - 0.7) / 0.3;
      ctx.lineWidth = fl.big ? 5 : 4; ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(10,12,18,.88)'; ctx.strokeText(fl.text, 0, 0);
      ctx.fillStyle = fl.col; ctx.fillText(fl.text, 0, 0);
      if (fl.sub) { ctx.font = '700 13px "Barlow Condensed", sans-serif'; ctx.lineWidth = 4; ctx.strokeText(fl.sub, 0, 17); ctx.fillStyle = '#fff'; ctx.fillText(fl.sub, 0, 17); }
      ctx.restore();
    }

    if (o.debug && o.path) {
      ctx.strokeStyle = 'rgba(0,255,255,.8)'; ctx.lineWidth = 1.5; ctx.beginPath();
      o.path.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.stroke();
    }

    // screen-space overlays
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (flash > 0) { ctx.fillStyle = `rgba(255,240,180,${flash * 0.35})`; ctx.fillRect(0, 0, cw, ch); }
    const urgent = s.trucks.some(t => t.state === 'docked' && t.left < 5);
    if (urgent && !o.reduced) {
      const g = ctx.createRadialGradient(cw / 2, ch / 2, Math.min(cw, ch) * 0.45, cw / 2, ch / 2, Math.max(cw, ch) * 0.75);
      g.addColorStop(0, 'rgba(255,40,30,0)'); g.addColorStop(1, `rgba(255,40,30,${0.12 + 0.1 * Math.sin(now * 12)})`);
      ctx.fillStyle = g; ctx.fillRect(0, 0, cw, ch);
    }
    pointers(ctx, s, now);
  }

  function prev(s) { const f = s.fork; f.px = f.x; f.py = f.y; f.pa = f.a; }

  let avoid = [];
  return {
    resize, draw, fx, prev, setAvoid(rs) { avoid = rs || []; },
    // setQuality(q): cap on the backing-store scale (2 = full, 1.5, 1, ...). main.js can drop it when frames run slow.
    setQuality(q) { const n = clamp(+q || 2, 0.5, 2); if (n !== quality) { quality = n; resize(...lastArgs); } return quality; },
    get quality() { return quality; }, get dpr() { return dpr; },
    get follow() { return follow; }, get scale() { return k; },
    // world units the lowest camera position shows below the door line (the camY clamp in draw: H + 186)
    yardBelow: VIEW.y0 + FIT_H + 24 - H,
    worldToScreen: (x, y) => ({ x: (x - camX) * k + cw / 2, y: (y - camY) * k + inset + (ch - inset - insetB) / 2 }),
    // kept for main.js compatibility: fx('load') already registers the animation
    loadAnim(s, e) { const t = s.trucks.find(t => t.id === e.truck); if (t && !(t._anim && t._anim[e.slot])) (t._anim ||= {})[e.slot] = { t0: lastT, x: e.x, y: e.y }; },
  };
}
