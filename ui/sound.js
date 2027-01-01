// Every sound is made here from oscillators and noise, in the voice of an old handheld: soft square beeps over real thuds and glass.
let ac, out, room, noise, on = true;
const last = {};
let level = 1;
// Balances the sounds against each other, in decibels: taps stay small, hits and big digivolutions stand out.
const BOOST = { tap: 16, target: 12, draw: 14, lift: 15, land: 9, hatch: 8, option: 6, digivolve: 5, mega: 2, effect: 7, link: 9, attack: 11, block: 8, hit: 9, shield: 9, erase: 11, memory: 9, yours: 6, bots: 6, start: 3, win: 4, lose: 0 };
export const make = (name, t, o = {}) => { level = 10 ** (BOOST[name] / 20); SOUNDS[name](t, o); };
export function setup(ctx) {                     // also used by the loudness check, with an offline context
  ac = ctx;
  const press = ac.createDynamicsCompressor(); press.threshold.value = -14; press.ratio.value = 5; press.attack.value = .004; press.release.value = .18;
  const master = ac.createGain(); master.gain.value = .8; press.connect(master).connect(ac.destination);
  out = ac.createGain(); out.connect(press);
  noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate); const n = noise.getChannelData(0); for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
  const ir = ac.createBuffer(2, ac.sampleRate * 1.3, ac.sampleRate);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); let y = 0; for (let i = 0; i < d.length; i++) { y += ((Math.random() * 2 - 1) - y) * .45; d[i] = y * Math.pow(1 - i / d.length, 3.2); } }
  const rev = ac.createConvolver(); rev.buffer = ir; const wet = ac.createGain(); wet.gain.value = .5; room = ac.createGain(); room.connect(rev).connect(wet).connect(press);
}
// One voice: a tone that may slide, or filtered noise, with a quick attack and a smooth fade.
function amp(t, a, len, vol, wet, pan) {
  const g = ac.createGain(); g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(vol * level, t + a); g.gain.exponentialRampToValueAtTime(.0001, t + len);
  const p = ac.createStereoPanner(); p.pan.value = pan; g.connect(p); p.connect(out);
  if (wet) { const w = ac.createGain(); w.gain.value = wet; p.connect(w).connect(room); }
  return g;
}
function tone(t, f, len, { to, type = 'sine', vol = .2, a = .005, wet = .25, pan = 0, soft = 3200 } = {}) {
  const o = ac.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + len);
  const g = amp(t, a, len, vol, wet, pan);
  if (type === 'sine') o.connect(g); else { const l = ac.createBiquadFilter(); l.type = 'lowpass'; l.frequency.value = soft; o.connect(l).connect(g); }
  o.start(t); o.stop(t + len + .03);
}
function hiss(t, len, { f = 1200, to, q = .9, type = 'bandpass', vol = .25, a = .005, wet = .15, pan = 0 } = {}) {
  const s = ac.createBufferSource(); s.buffer = noise; const b = ac.createBiquadFilter(); b.type = type; b.Q.value = q; b.frequency.setValueAtTime(f, t); if (to) b.frequency.exponentialRampToValueAtTime(to, t + len);
  s.connect(b).connect(amp(t, a, len, vol, wet, pan)); s.start(t, Math.random()); s.stop(t + len + .03);
}
const N = n => 440 * 2 ** ((n - 69) / 12);          // note number to pitch
const run = (t, notes, gap, len, o) => notes.forEach((n, i) => tone(t + i * gap, N(n), len, o));
export const SOUNDS = {
  tap: t => tone(t, N(84), .06, { type: 'square', vol: .05, wet: 0 }),
  target: t => run(t, [79, 84], .045, .07, { type: 'square', vol: .05, wet: .1 }),
  draw: (t, { i = 0, pan = 0 }) => { hiss(t + i * .09, .13, { f: 1800, to: 5200, vol: .3, a: .03, pan }); tone(t + i * .09 + .09, 950, .03, { to: 420, vol: .07, wet: 0, pan }); },
  lift: t => hiss(t, .18, { f: 700, to: 2600, vol: .16, a: .06 }),
  land: t => { tone(t, 170, .22, { to: 52, vol: .55, wet: .2 }); hiss(t, .07, { f: 2400, vol: .3 }); },
  hatch: t => { run(t, [72, 76, 79, 84], .09, .12, { type: 'square', vol: .1 }); hiss(t, .05, { f: 3200, vol: .2 }); tone(t + .38, N(88), .35, { vol: .14, wet: .6 }); },
  option: t => { tone(t, 220, .35, { to: 1500, type: 'sawtooth', vol: .14, soft: 2600, wet: .5 }); hiss(t + .12, .4, { f: 900, to: 6000, vol: .18, a: .1 }); run(t + .3, [81, 88], .06, .4, { vol: .14, wet: .7 }); },
  digivolve: t => { hiss(t, .5, { f: 300, to: 4200, vol: .2, a: .35, wet: .3 }); run(t, [60, 64, 67, 72, 76, 79], .075, .13, { type: 'square', vol: .1, wet: .3 }); tone(t + .5, 150, .3, { to: 55, vol: .45 }); run(t + .5, [72, 76, 79, 84], 0, .9, { type: 'triangle', vol: .11, wet: .7 }); },
  mega: t => { hiss(t, .85, { f: 180, to: 5200, vol: .26, a: .7, wet: .4 }); tone(t, 55, .85, { to: 220, type: 'sawtooth', vol: .16, a: .5, soft: 900 }); run(t, [48, 55, 60, 64, 67, 72, 76, 79, 84, 88], .08, .15, { type: 'square', vol: .1, wet: .4 });
    const x = t + .85; tone(x, 130, .9, { to: 36, vol: .75, wet: .4 }); hiss(x, .9, { f: 5000, to: 300, type: 'lowpass', vol: .4, wet: .5 }); run(x, [48, 60, 64, 67, 72, 79], 0, 1.7, { type: 'sawtooth', vol: .075, soft: 2400, wet: .8 }); run(x + .1, [84, 88, 91, 96], .09, .5, { vol: .09, wet: .9 }); },
  effect: t => run(t, [83, 90], .07, .42, { vol: .12, wet: .7 }),
  link: t => { hiss(t, .03, { f: 3800, vol: .35 }); tone(t + .05, N(67), .16, { type: 'square', vol: .1 }); tone(t + .12, N(79), .25, { type: 'square', vol: .09, wet: .5 }); },
  attack: t => { hiss(t, .42, { f: 260, to: 2400, vol: .42, a: .24, wet: .25 }); tone(t, 90, .42, { to: 240, type: 'sawtooth', vol: .13, a: .2, soft: 1100 }); },
  block: t => { for (const [f, v] of [[523, .2], [1391, .13], [2217, .09], [3520, .05]]) tone(t, f, .55, { vol: v, wet: .5 }); hiss(t, .05, { f: 4200, vol: .4 }); },
  hit: t => { tone(t, 210, .42, { to: 38, vol: .85, wet: .3 }); hiss(t, .26, { f: 3800, to: 260, type: 'lowpass', vol: .6, wet: .35 }); tone(t, 520, .09, { to: 90, type: 'square', vol: .2, wet: 0 }); },
  shield: t => { tone(t, 300, .2, { to: 70, vol: .4 }); hiss(t, .5, { f: 6200, type: 'highpass', vol: .22, wet: .5 }); for (let i = 0; i < 9; i++) tone(t + i * .027 + Math.random() * .02, 1900 + Math.random() * 3600, .22 + Math.random() * .25, { vol: .06, wet: .7, pan: Math.random() * 1.2 - .6 }); },
  erase: t => { for (let i = 0; i < 12; i++) tone(t + i * .036, N(86 - i * 3 + (i * 7 % 5)), .05, { type: 'square', vol: .08, wet: .35, pan: (i * 5 % 7) / 5 - .6 }); hiss(t, .5, { f: 3000, to: 240, vol: .25, wet: .3 }); },
  memory: (t, { from = 0, to = 0 }) => { const s = Math.sign(to - from), n = Math.min(10, Math.abs(to - from)); for (let i = 0; i < n; i++) tone(t + i * .042, N(72 + from + s * (i + 1)), .06, { type: 'square', vol: .075, wet: .1 }); },
  yours: t => { run(t, [67, 72, 79], .1, .3, { type: 'triangle', vol: .2, wet: .6 }); hiss(t, .5, { f: 500, to: 3000, vol: .14, a: .25 }); },
  bots: t => { run(t, [67, 63, 55], .1, .3, { type: 'triangle', vol: .2, wet: .6 }); hiss(t, .5, { f: 2200, to: 400, vol: .14, a: .2 }); },
  start: t => { run(t, [60, 67, 72, 79, 84], .07, .2, { type: 'square', vol: .1, wet: .4 }); run(t + .36, [60, 67, 76, 84], 0, 1.1, { type: 'triangle', vol: .12, wet: .8 }); },
  win: t => { [[60, 64, 67], [65, 69, 72], [67, 71, 74], [72, 76, 79, 84]].forEach((c, i) => { const x = t + [0, .2, .4, .66][i]; run(x, c, 0, i === 3 ? 2 : .3, { type: 'sawtooth', vol: .09, soft: 2600, wet: .7 }); run(x, [c[0] - 24], 0, i === 3 ? 1.6 : .25, { type: 'triangle', vol: .24 }); }); run(t + .75, [84, 88, 91, 96, 100], .08, .5, { type: 'square', vol: .05, wet: .8 }); },
  lose: t => { run(t, [67, 63, 60, 55], .24, .5, { type: 'triangle', vol: .2, wet: .7 }); tone(t + .96, N(36), 1.5, { vol: .4, wet: .5 }); },
};
function play(name, o) {
  const t = ac.currentTime, gap = name === 'draw' ? 0 : .07;        // hurrying through a turn must not stack one sound on itself
  if (t - (last[name] ?? -1) < gap) return; last[name] = t;
  make(name, t + .005, o);
}
// At most one sound may wait for the context to unlock; a newer call replaces it so nothing piles up and plays late.
let wait = null;
export function sound(name, o = {}) {
  if (!on || !ac || document.hidden) return;
  if (ac.state === 'running') { wait = null; return play(name, o); }
  const token = {}; wait = token;
  const fail = setTimeout(() => { if (wait === token) wait = null; }, 300);
  Promise.resolve(ac.resume()).then(() => {
    if (wait !== token) return;
    clearTimeout(fail); wait = null;
    if (!on || document.hidden || !ac || ac.state !== 'running') return;
    play(name, o);
  }, () => { if (wait === token) { clearTimeout(fail); wait = null; } });
}
// Browsers allow sound only after a tap, so the first one wakes it up.
function wake() { if (!on) return; try { if (!ac) setup(new AudioContext({ latencyHint: 'interactive' })); if (ac.state !== 'running') ac.resume(); } catch { on = false; } }
export function listen() { for (const e of ['pointerdown', 'pointerup', 'keydown']) addEventListener(e, wake, { capture: true, passive: true }); document.addEventListener('visibilitychange', () => { if (ac && on) document.hidden ? (wait = null, ac.suspend()) : ac.resume(); }); }
export function mute(x) { on = !x; if (x) { wait = null; ac?.suspend(); } else wake(); }
