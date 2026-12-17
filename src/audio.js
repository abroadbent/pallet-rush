// Synthesised sound. Nothing is loaded; every sound is built from oscillators and noise.
export function createAudio() {
  let ac = null, master = null, comp = null, noiseBuf = null, muted = false;
  let eng = null, beep = null, beepGain = null, scrape = null, squeal = null;
  try { muted = localStorage.getItem('pr.muted') === '1'; } catch { }

  function init() {
    if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    ac = new AC();
    comp = ac.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 4;
    master = ac.createGain(); master.gain.value = muted ? 0 : 0.8;
    master.connect(comp); comp.connect(ac.destination);
    noiseBuf = ac.createBuffer(1, ac.sampleRate * 1.5, ac.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // engine: LPG idle burble = two detuned saws through a low-pass, amplitude-modulated
    const o1 = ac.createOscillator(), o2 = ac.createOscillator(), lp = ac.createBiquadFilter(), g = ac.createGain();
    const lfo = ac.createOscillator(), lfoG = ac.createGain();
    o1.type = 'sawtooth'; o2.type = 'square'; o1.frequency.value = 42; o2.frequency.value = 21.3;
    lp.type = 'lowpass'; lp.frequency.value = 320; lp.Q.value = 3;
    g.gain.value = 0;
    lfo.frequency.value = 11; lfoG.gain.value = 0.25; lfo.connect(lfoG);
    const amp = ac.createGain(); amp.gain.value = 0.75; lfoG.connect(amp.gain);
    o1.connect(lp); o2.connect(lp); lp.connect(amp); amp.connect(g); g.connect(master);
    o1.start(); o2.start(); lfo.start();
    eng = { o1, o2, lp, g, lfo };
    // reversing alarm
    beep = ac.createOscillator(); beep.type = 'square'; beep.frequency.value = 1040;
    beepGain = ac.createGain(); beepGain.gain.value = 0;
    const bf = ac.createBiquadFilter(); bf.type = 'bandpass'; bf.frequency.value = 1040; bf.Q.value = 4;
    beep.connect(bf); bf.connect(beepGain); beepGain.connect(master); beep.start();
    // scrape loop (noise), used when grinding along a rack
    const sn = ac.createBufferSource(); sn.buffer = noiseBuf; sn.loop = true;
    const sf = ac.createBiquadFilter(); sf.type = 'bandpass'; sf.frequency.value = 2400; sf.Q.value = 1.5;
    const sg = ac.createGain(); sg.gain.value = 0; sn.connect(sf); sf.connect(sg); sg.connect(master); sn.start();
    scrape = sg;
    const qo = ac.createOscillator(), qg = ac.createGain(); qo.type = 'triangle'; qo.frequency.value = 1700; qg.gain.value = 0;
    qo.connect(qg); qg.connect(master); qo.start(); squeal = { o: qo, g: qg };
  }

  const now = () => ac.currentTime;
  function env(g, t, a, peak, dur, end = 0.0001) {
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(end, t + dur);
  }
  function tone(type, f0, f1, dur, vol, t = now(), dest = master) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    env(g, t, 0.005, vol, dur); o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.05);
    return o;
  }
  function noise(dur, vol, type, freq, q = 1, t = now(), a = 0.004) {
    const n = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    n.buffer = noiseBuf; f.type = type; f.frequency.value = freq; f.Q.value = q;
    env(g, t, a, vol, dur); n.connect(f); f.connect(g); g.connect(master);
    n.start(t, Math.random() * 0.8); n.stop(t + dur + 0.05);
    return f;
  }
  function horn(t, dur, vol = 0.22) {
    // air horn: two detuned saws, a fifth-ish apart, through a resonant low-pass
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1500; lp.Q.value = 2;
    const g = ac.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.03);
    g.gain.setValueAtTime(vol, t + dur - 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    lp.connect(g); g.connect(master);
    for (const f of [233, 294, 349]) { const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(f * 0.97, t); o.frequency.linearRampToValueAtTime(f, t + 0.06); o.connect(lp); o.start(t); o.stop(t + dur + 0.05); }
  }

  function diesel(t, dur, vol, f0, f1 = f0) { // chugging diesel: low saw through a low-pass, pulsed by a square LFO
    const o = ac.createOscillator(), lp = ac.createBiquadFilter(), g = ac.createGain(), am = ac.createGain(), lfo = ac.createOscillator(), lg = ac.createGain();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(f0, t); o.frequency.linearRampToValueAtTime(f1, t + dur);
    lp.type = 'lowpass'; lp.frequency.value = 260; lp.Q.value = 2;
    lfo.type = 'square'; lfo.frequency.setValueAtTime(f0 / 3, t); lfo.frequency.linearRampToValueAtTime(f1 / 3, t + dur);
    lg.gain.value = 0.35; am.gain.value = 0.65; lfo.connect(lg); lg.connect(am.gain);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.25);
    g.gain.setValueAtTime(vol, t + dur * 0.6); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(lp); lp.connect(am); am.connect(g); g.connect(master);
    o.start(t); lfo.start(t); o.stop(t + dur + 0.05); lfo.stop(t + dur + 0.05);
    noise(dur, vol * 0.5, 'lowpass', 300, 0.8, t, 0.3);
  }

  const sfx = {
    // pallet landing: low body thump + an audible wood knock (200-400 Hz, so phone speakers carry it) + dust hiss.
    // delay defaults to the renderer's 90 ms set-down so the sound lands when the pallet touches the floor.
    thunk(v = 1, delay = 0.09) {
      const t = now() + delay;
      // level: clearly above a light bump, below a hard crash or a spill, well under the honks
      tone('sine', 120, 42, 0.22, 0.26 * v, t);
      tone('sine', 230, 125, 0.09, 0.21 * v, t);           // knock body
      tone('triangle', 340, 180, 0.06, 0.12 * v, t);
      noise(0.06, 0.26 * v, 'bandpass', 350, 1.5, t);        // knock thud
      noise(0.05, 0.13 * v, 'bandpass', 800, 2.5, t);       // wood click
      noise(0.25, 0.035 * v, 'lowpass', 900, 0.7, t + 0.02, 0.02);
    },
    seat(s = 60) { // empty forks seating against the rack: soft rubber stop, no metal
      const v = Math.min(1, s / 110) * 0.7 + 0.3, t = now();
      tone('sine', 150, 70, 0.1, 0.32 * v, t);
      noise(0.05, 0.22 * v, 'bandpass', 420, 1.2, t);
      tone('sine', 520, 480, 0.03, 0.05 * v, t);
    },
    dockBump(s = 80) { // dock lip with rubber bumpers: padded thud, no clank
      const v = Math.min(1, s / 140) * 0.6 + 0.4, t = now();
      tone('sine', 95, 40, 0.2, 0.6 * v, t);
      tone('sine', 210, 120, 0.08, 0.32 * v, t);
      noise(0.08, 0.4 * v, 'lowpass', 500, 0.8, t);
    },
    arrive() { // truck backing in: reverse beeper while it reverses (about 2.4 s) over a diesel idle
      const t = now();
      for (let i = 0; i < 5; i++) {
        const b = t + 0.15 + i * 0.5, o = ac.createOscillator(), g = ac.createGain(), f = ac.createBiquadFilter();
        o.type = 'square'; o.frequency.value = 1180; f.type = 'bandpass'; f.frequency.value = 1180; f.Q.value = 3;
        g.gain.setValueAtTime(0.0001, b); g.gain.exponentialRampToValueAtTime(0.06, b + 0.01);
        g.gain.setValueAtTime(0.06, b + 0.24); g.gain.exponentialRampToValueAtTime(0.0001, b + 0.26);
        o.connect(f); f.connect(g); g.connect(master); o.start(b); o.stop(b + 0.3);
      }
      diesel(t, 2.6, 0.07, 28);
    },
    depart() { // air brake release + diesel pulling away
      const t = now();
      noise(0.45, 0.2, 'highpass', 2800, 0.6, t, 0.005);   // pssssht
      noise(0.2, 0.12, 'bandpass', 1400, 1.5, t + 0.02);
      diesel(t + 0.3, 2.4, 0.13, 30, 62);
    },
    lift() { // hydraulic whine + chain clatter
      const t = now();
      const o = ac.createOscillator(), g = ac.createGain(), f = ac.createBiquadFilter();
      o.type = 'sawtooth'; o.frequency.setValueAtTime(180, t); o.frequency.exponentialRampToValueAtTime(330, t + 0.32);
      f.type = 'lowpass'; f.frequency.value = 900; env(g, t, 0.03, 0.09, 0.36);
      o.connect(f); f.connect(g); g.connect(master); o.start(t); o.stop(t + 0.4);
      noise(0.3, 0.05, 'bandpass', 3000, 3, t, 0.03);
      tone('sine', 90, 60, 0.12, 0.35, t + 0.02);
      noise(0.05, 0.18, 'bandpass', 1200, 3, t);
    },
    bump(s) { // metal clank sized by impact speed
      const v = Math.min(1, s / 120), t = now();
      for (const [f, d] of [[180, 0.25], [431, 0.18], [977, 0.12], [1490, 0.08]]) tone('sine', f, f * 0.98, d * (0.6 + v), 0.25 * v + 0.05, t);
      noise(0.08, 0.35 * v + 0.05, 'highpass', 1800, 0.8, t);
      tone('sine', 80, 45, 0.18, 0.5 * v, t);
    },
    honk(level) { const t = now(); if (level === 1) horn(t, 0.42); else if (level === 2) { horn(t, 0.22); horn(t + 0.3, 0.3); } else horn(t, 1.1, 0.28); },
    myHorn() { const t = now(); for (const dt of [0, 0.18]) { tone('square', 415, 415, 0.13, 0.12, t + dt); tone('square', 523, 523, 0.13, 0.1, t + dt); } },
    brakes() { const t = now(); noise(0.5, 0.18, 'highpass', 3500, 0.5, t, 0.01); tone('sine', 60, 40, 0.3, 0.15, t); },
    jingle() { // sleigh bells + bright arpeggio
      const t = now();
      for (let i = 0; i < 10; i++) noise(0.09, 0.12, 'bandpass', 7000 + Math.random() * 2500, 8, t + i * 0.055);
      [523, 659, 784, 1047].forEach((f, i) => { tone('triangle', f, f, 0.32, 0.16, t + i * 0.08); tone('sine', f * 2, f * 2, 0.2, 0.05, t + i * 0.08); });
    },
    short() { const t = now(); [392, 370, 349, 294].forEach((f, i) => tone('sawtooth', f, f * (i === 3 ? 0.92 : 1), i === 3 ? 0.6 : 0.22, 0.1, t + i * 0.24)); },
    reject() { const t = now(); tone('square', 140, 120, 0.22, 0.14, t); tone('square', 147, 126, 0.22, 0.1, t); },
    miss() { const t = now(); tone('square', 220, 200, 0.06, 0.06, t); noise(0.05, 0.08, 'bandpass', 2000, 2, t); },
    load() { const t = now(); tone('triangle', 660, 660, 0.12, 0.13, t + 0.05); tone('triangle', 990, 990, 0.18, 0.12, t + 0.12); },
    oops() { const t = now(); tone('square', 600, 300, 0.3, 0.12, t); noise(0.2, 0.15, 'bandpass', 1500, 1, t); },
    click() { const t = now(); tone('square', 1200, 900, 0.03, 0.05, t); },
    spill() { const t = now(); for (let i = 0; i < 6; i++) { tone('sine', 140 + Math.random() * 80, 60, 0.16, 0.3, t + i * 0.06); noise(0.06, 0.2, 'bandpass', 600 + Math.random() * 600, 2, t + i * 0.06); } },
    start() { const t = now(); [392, 523, 659].forEach((f, i) => tone('triangle', f, f, 0.18, 0.12, t + i * 0.1)); },
    fail() { const t = now(); horn(t, 0.5, 0.2); [330, 262, 196].forEach((f, i) => tone('triangle', f, f, 0.4, 0.14, t + 0.5 + i * 0.3)); },
    win() { sfx.jingle(); const t = now() + 0.4; [523, 659, 784, 1047, 1319].forEach((f, i) => tone('triangle', f, f, 0.4, 0.12, t + i * 0.09)); },
  };
  sfx['dock-bump'] = sfx.dockBump; // so main.js can play sim event names directly

  // ------------------------------------------------ music: a small sequencer, scheduled ahead on the audio clock
  // Original ostinato in G minor over Gm - Eb - Cm - D, with bass, hats and sleigh bells. Tempo and density follow the pressure.
  const mus = { on: false, next: 0, step: 0, timer: 0, heat: 0, gain: null, enabled: true };
  try { mus.enabled = localStorage.getItem('pr.music') !== '0'; } catch { }
  const N = n => 440 * Math.pow(2, (n - 69) / 12);
  const BASS = [43, 39, 36, 38];                 // G2 Eb2 C2 D2
  const ARP = [[67, 70, 74, 70], [67, 70, 75, 70], [67, 72, 75, 72], [66, 69, 74, 69]];
  const HOOK = [79, 78, 79, 74, 79, 78, 79, 75, 79, 77, 79, 72, 78, 76, 78, 74];
  function note(type, f, t, dur, vol, dest) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.02);
  }
  function hat(t, vol, dest, f = 8000) {
    const n = ac.createBufferSource(), hp = ac.createBiquadFilter(), g = ac.createGain();
    n.buffer = noiseBuf; hp.type = 'highpass'; hp.frequency.value = f;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
    n.connect(hp); hp.connect(g); g.connect(dest); n.start(t, Math.random()); n.stop(t + 0.06);
  }
  function schedule() {
    if (!mus.on || !ac) return;
    const bpm = 128 + mus.heat * 34, st = 60 / bpm / 2; // eighth notes
    while (mus.next < ac.currentTime + 0.14) {
      const t = mus.next, i = mus.step, bar = (i >> 3) % 4, e = i % 8, D = mus.gain;
      if (e % 2 === 0) note('triangle', N(BASS[bar] + (e === 4 && mus.heat > 0.3 ? 12 : 0)), t, st * 1.7, 0.2, D);
      note('square', N(ARP[bar][e % 4] - 12), t, st * 0.8, 0.028 + mus.heat * 0.02, D);
      if ((i >> 5) % 2 === 1 || mus.heat > 0.5) note('triangle', N(HOOK[i % 16]), t, st * 0.9, 0.05, D);
      hat(t, e % 2 ? 0.05 : 0.025 + mus.heat * 0.03, D);
      if (e === 2 || e === 6 || (mus.heat > 0.6 && e % 2)) hat(t, 0.06, D, 6500);
      if (e === 4) { note('sine', 70, t, 0.12, 0.25, D); }
      mus.next += st; mus.step++;
    }
  }
  function musicStart() {
    if (!ac || mus.on || !mus.enabled) return;
    mus.gain = ac.createGain(); mus.gain.gain.value = 0.0001; mus.gain.connect(master);
    mus.gain.gain.setTargetAtTime(0.55, ac.currentTime, 0.4);
    mus.on = true; mus.next = ac.currentTime + 0.05; mus.step = 0;
    mus.timer = setInterval(schedule, 40);
  }
  function musicStop() {
    if (!mus.on) return; mus.on = false; clearInterval(mus.timer);
    const g = mus.gain; g.gain.setTargetAtTime(0.0001, ac.currentTime, 0.15); setTimeout(() => g.disconnect(), 800);
  }

  return {
    init,
    music(on) { on ? musicStart() : musicStop(); },
    musicHeat(h) { mus.heat += (Math.max(0, Math.min(1, h)) - mus.heat) * 0.05; },
    get musicEnabled() { return mus.enabled; },
    setMusic(v) { mus.enabled = v; try { localStorage.setItem('pr.music', v ? '1' : '0'); } catch { } if (!v) musicStop(); },
    get ready() { return !!ac; },
    get muted() { return muted; },
    setMuted(m) { muted = m; try { localStorage.setItem('pr.muted', m ? '1' : '0'); } catch { } if (master) master.gain.setTargetAtTime(m ? 0 : 0.8, now(), 0.05); },
    play(name, ...a) { if (!ac || muted) return; try { sfx[name] && sfx[name](...a); } catch { } },
    // continuous sounds, called every frame
    update(o) {
      if (!ac) return;
      const t = now();
      const sp = Math.min(1, Math.abs(o.speed) / 150);
      const on = o.active ? 1 : 0;
      // throttle (-1..1, the player's input) revs and opens up the engine even before speed builds (and when pushing a wall)
      const th = Math.min(1, Math.abs(o.throttle || 0));
      eng.o1.frequency.setTargetAtTime(42 + sp * 52 + th * 22, t, 0.08);
      eng.o2.frequency.setTargetAtTime(21.3 + sp * 26 + th * 11, t, 0.08);
      eng.lp.frequency.setTargetAtTime(260 + sp * 700 + th * 520, t, 0.08);
      eng.lp.Q.setTargetAtTime(3 + th * 3, t, 0.1);
      eng.lfo.frequency.setTargetAtTime(10 + sp * 16 + th * 6, t, 0.1);
      eng.g.gain.setTargetAtTime(on * (0.07 + sp * 0.08 + th * 0.07), t, 0.06);
      const rev = on && o.speed < -3 ? 1 : 0;
      const ph = (t % 0.9) < 0.45 ? 1 : 0;
      beepGain.gain.setTargetAtTime(rev * ph * 0.05, t, 0.006);
      // scrape: sliding speed along a wall or rack in px/s (0 = no contact); noise grind plus a metal squeal
      const sc = on * Math.min(1, Math.max(0, o.scrape || 0) / 70);
      scrape.gain.setTargetAtTime(sc * 0.13, t, 0.04);
      squeal.g.gain.setTargetAtTime(sc * sc * 0.035, t, 0.05);
      squeal.o.frequency.setTargetAtTime(1500 + sc * 900 + Math.sin(t * 23) * 60, t, 0.05);
    },
  };
}
