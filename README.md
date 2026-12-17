# Pallet Rush

Drive a forklift around a distribution warehouse during the holiday rush. Pick orders from the racks and load them onto trucks before each one pulls out. Works with keyboard, touch and gamepad.

No build step. Serve the folder and open `index.html`:

    node tools/serve.mjs 8123 .

## Controls

Keyboard: WASD or arrows to drive, Space / E / Enter to lift or load, H or Q to honk, P or Esc to pause, M mute, N music.
Touch: drag anywhere on the left to drive (point-to-drive), LIFT/LOAD and HORN buttons on the right.

## Testing hooks

- URL: `?shift=5&seed=9&auto=1&paused=1&speed=4&touch=1&mute=1&debug=1`, or the hash form `#shift-5-seed-9-auto-paused`.
- `window.PR` in the console: `start`, `step(n)`, `until`, `pause`, `resume`, `state`, `events`, `summary`, `setAuto`, `setSpeed`.
- The sim (`src/sim.js`) is deterministic and DOM-free, with its own trig so Node and browsers match bit for bit.

## Tools

- `node tools/check.mjs` determinism, fuzz invariants, dock/pick regression cases, autopilot clears every shift. Set `BASE=http://localhost:8123/index.html` to add the Node vs browser comparison.
- `node tools/run.mjs --shifts 1-6 --seeds 1-10 --mode auto|human|fuzz [--skill 0.6]` headless sweeps.
- `node tools/balance.mjs` pass rates per shift for the autopilot and human proxies.
- `node tools/xcheck.mjs` Node vs Chromium tick-hash comparison.
- `node tools/shots.mjs <outdir>` Playwright screenshots on desktop and phones, fails on page errors or a clipped dock board.

Difficulty lives in `SHIFTS` in `src/sim.js` (`pace` and `slack` are the main dials).
