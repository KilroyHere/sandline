// All sound in the game: synthesised at load, then upgraded in the background with a few CC0 field recordings
// (public/snd, see CREDITS.txt) layered over the synth. If those cannot be fetched or decoded the synth stands alone.
//   1. pure DSP: every sound is a generator that fills a Float32Array and yields between layers, so it can run in small
//      slices on the main thread and unmodified in Node (see test/audio.test.mjs);
//   2. createAudio(): voices, spatialisation, mix bus and AudioContext lifecycle.
import { MAT } from './map.js';
import { W, WEAPONS, isGun, isNade } from './weapons.js';

export const SR = 44100;          // synthesis rate; the context resamples if it runs at another rate
const WIND_SR = 8000;             // the wind bed has nothing above 2 kHz
const TAU = Math.PI * 2;
const CHUNK = 8191;               // layers pause every 8192 samples, so even un-JITted code stays well inside a frame

// ---------------------------------------------------------------- DSP helpers

/** Small, fast, seedable PRNG (mulberry32): returns 0..1 */
export function rng(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Adds filtered noise with an attack/exponential-decay envelope. Level is compensated for filter bandwidth, so `g` is
 * comparable between a 200 Hz rumble and an 8 kHz hiss.
 * t start s, a attack s, h hold s, d decay constant s, type lp|bp|hp, f -> f1 cutoff glide with time constant fd, q,
 * grain 0..1: probability of an impulse per sample (0 = continuous noise), for grit and debris.
 */
export function* noise(out, r, { t = 0, a = 0.0004, h = 0, d = 0.05, type = 'lp', f = 1000, f1 = f, fd = d, q = 0.7, g = 1, grain = 0, sr = SR }) {
  const i0 = Math.round(t * sr), na = Math.max(1, a * sr), nh = na + h * sr, nyq = sr / 2;
  const kd = Math.exp(-1 / (d * sr)), k = 1 / q, mode = type === 'lp' ? 0 : type === 'bp' ? 1 : 2;
  const bw = mode === 0 ? f : mode === 1 ? (f / q) * 1.57 : nyq - f;
  const level = g * Math.sqrt(nyq / Math.min(nyq, Math.max(40, bw))) * (mode === 1 ? k : 1);
  const impulse = grain ? 0.6 / Math.sqrt(grain) : 0;
  let env = 1, s1 = 0, s2 = 0, a1 = 0, a2 = 0, a3 = 0;
  for (let i = i0, n = 0; i < out.length; i++, n++) {
    if ((n & CHUNK) === CHUNK) yield;
    if ((n & 31) === 0) {         // filter glide at control rate
      const fc = Math.min(nyq * 0.92, f1 === f ? f : f1 + (f - f1) * Math.exp(-n / (fd * sr)));
      const w = Math.tan(Math.PI * fc / sr);
      a1 = 1 / (1 + w * (w + k)); a2 = w * a1; a3 = w * a2;
    }
    const x = grain ? (r() < grain ? (r() * 2 - 1) * impulse * 1.7 : 0) : r() * 2 - 1;
    const v3 = x - s2, v1 = a1 * s1 + a2 * v3, v2 = s2 + a2 * s1 + a3 * v3;
    s1 = 2 * v1 - s1; s2 = 2 * v2 - s2;
    const y = mode === 0 ? v2 : mode === 1 ? v1 : x - k * v1 - v2;
    let e = env;
    if (n < na) e = n / na;
    else if (n > nh) { env *= kd; if (env < 1e-4) break; }
    out[i] += y * e * level;
  }
}

/** Adds a sine gliding f -> f1 (time constant fd). */
export function* tone(out, { t = 0, a = 0.001, h = 0, d = 0.1, f = 440, f1 = f, fd = d, g = 1, sr = SR }) {
  const i0 = Math.round(t * sr), na = Math.max(1, a * sr), nh = na + h * sr;
  const kd = Math.exp(-1 / (d * sr)), kf = Math.exp(-1 / (fd * sr)), w = TAU / sr;
  let env = 1, df = f - f1, ph = 0;
  for (let i = i0, n = 0; i < out.length; i++, n++) {
    if ((n & CHUNK) === CHUNK) yield;
    let e = env;
    if (n < na) e = n / na;
    else if (n > nh) { env *= kd; if (env < 1e-4) break; }
    out[i] += Math.sin(ph) * e * g;
    const fr = f1 + df;
    ph += fr * w; df *= kf;
  }
}

/** Adds struck resonators: list of [Hz, decay s, gain]. Recursive oscillators, so many partials stay cheap. */
export function* modes(out, list, { t = 0, g = 1, pitch = 1, damp = 1, sr = SR } = {}) {
  const i0 = Math.round(t * sr);
  for (const [f, d, amp] of list) {
    const w = TAU * f * pitch / sr;
    if (w >= Math.PI * 0.95) continue;
    const R = Math.exp(-1 / (d * damp * sr)), c = 2 * R * Math.cos(w), R2 = R * R;
    let y1 = 0, y2 = -Math.sin(w) / R * amp * g;    // y[-1] of R^n sin(wn): starts at zero, no click
    const n1 = Math.min(out.length, i0 + Math.ceil(d * damp * sr * 8));
    for (let i = i0; i < n1; i++) { out[i] += y1; const y = c * y1 - R2 * y2; y2 = y1; y1 = y; }
    yield;
  }
}

/** Soft saturation: normalises, drives into tanh. Glues layers and raises density without raising peaks. */
export function saturate(out, drive, n = out.length) {
  let p = 1e-9;
  for (let i = 0; i < n; i++) { const v = Math.abs(out[i]); if (v > p) p = v; }
  const k = drive / p, m = 1 / Math.tanh(drive);
  for (let i = 0; i < n; i++) out[i] = Math.tanh(out[i] * k) * m;
}

/** Adds discrete, progressively darker echoes of the dry signal: walls across a desert street. [delay s, gain, lowpass Hz] */
export function slap(out, taps, dry, sr = SR) {
  const src = out.slice(0, Math.min(out.length, Math.round(dry * sr)));
  for (const [t, g, f] of taps) {
    const i0 = Math.round(t * sr), k = 1 - Math.exp(-TAU * f / sr), n = Math.min(src.length, out.length - i0);
    let l1 = 0, l2 = 0;
    for (let i = 0; i < n; i++) { l1 += k * (src[i] - l1); l2 += k * (l1 - l2); out[i0 + i] += l2 * g; }
  }
}

/** Final conditioning: DC blocker, normalise to peak, click-free edges. */
export function finish(out, peak, sr = SR, fadeOut = 0.02) {
  const R = 1 - TAU * 16 / sr;
  let x1 = 0, y1 = 0, p = 1e-9;
  const n = out.length, fi = Math.max(8, Math.round(0.0003 * sr)), fo = Math.min(n >> 1, Math.round(fadeOut * sr));
  for (let i = 0; i < n; i++) {
    const x = out[i]; let y = x - x1 + R * y1; x1 = x; y1 = y;
    if (i < fi) y *= i / fi;
    const e = n - 1 - i; if (e < fo) y *= e / fo;
    out[i] = y;
    if (y < 0) y = -y;
    if (y > p) p = y;
  }
  const k = peak / p;
  for (let i = 0; i < n; i++) out[i] *= k;
}

// ---------------------------------------------------------------- recordings

/**
 * snd/real.mp3 is one mono sprite: [start, length] in seconds, measured from a marker pulse near its beginning. Browsers
 * disagree on whether to strip MP3 encoder delay, so the marker is located after decoding instead of trusting time zero.
 */
export const SPRITE = {
  powder: [[.1, .32], [.45, .32], [.8, .32], [1.15, .32]], magnum: [[1.5, .32], [1.85, .32], [2.21, .32]],
  pistol: [[2.56, .2], [2.79, .2], [3.02, .2]],
  sand: [[3.25, .3], [3.58, .4], [4.01, .3], [4.34, .3], [4.67, .3], [5, .3]],
  stone: [[5.33, .27], [5.63, .27], [5.93, .27], [6.23, .27], [6.53, .27], [6.83, .27]],
  magout: [[7.13, .27]], magin: [[7.43, .25], [7.71, .25]], bolt: [[7.99, .48]], draw: [[8.5, .22]], slide: [[8.75, .12]],
};

/** Cuts decoded sprite samples (at SR) into { name: Float32Array[] }, or returns null if it is not our sprite. */
export function cutSprite(x) {
  let at = 0, p = 0;
  for (let i = 0; i < Math.min(x.length, 6000); i++) if (x[i] > p) { p = x[i]; at = i; }
  if (p < .4) return null;
  const rec = {};
  for (const k in SPRITE) rec[k] = SPRITE[k].map(([t, d]) => { const i = at + Math.round(t * SR); return x.slice(i, i + Math.round(d * SR)); });
  return rec.slide[0].length === Math.round(SPRITE.slide[0][1] * SR) ? rec : null;     // last slice whole = file complete
}

/** Adds a recording at time t, resampled by `rate`; drive > 0 squashes it first, lifting body and room behind the transient. */
export function* sample(out, x, { t = 0, g = 1, rate = 1, drive = 0 }) {
  const i0 = Math.round(t * SR), n = Math.min(out.length - i0, Math.floor((x.length - 2) / rate)), m = drive ? 1 / Math.tanh(drive) : 1;
  for (let i = 0; i < n; i++) {
    if ((i & CHUNK) === CHUNK) yield;
    const p = i * rate, j = p | 0, v = x[j] + (x[j + 1] - x[j]) * (p - j);
    out[i0 + i] += (drive ? Math.tanh(v * drive) * m : v) * g;
  }
  yield;
}

const buf = (sec, sr = SR) => new Float32Array(Math.round(sec * sr));
const vary = (r, x, amt) => x * (1 + (r() * 2 - 1) * amt);

// ---------------------------------------------------------------- recipes (generators: yield = safe place to pause)

const STEEL = [[1830, .03, .8], [2710, .045, 1], [3960, .035, .7], [5480, .025, .5], [7350, .015, .35]];

/** A small metal part hitting its stop: the building block of all handling sounds. */
function* clack(o, r, t, g, pitch = 1, thud = 0.6) {
  yield* noise(o, r, { t, d: .0035, type: 'hp', f: 2600, g: g * .5 });
  yield* modes(o, STEEL, { t, g: g * .28, pitch: vary(r, pitch, .03), damp: .7 });
  if (thud) yield* noise(o, r, { t, d: .012, type: 'bp', f: 420 * pitch, q: 1.2, g: g * thud });
}
const slide = (o, r, t, dur, g, f = 2600, f1 = 3800) => noise(o, r, { t, a: dur * .5, d: dur * .3, type: 'bp', f, f1, q: 1.4, g });

// crack: supersonic snap; bark: mid-range muzzle blast; body: low blast; thump: pitched chest hit; mech: [time, gain, pitch]
// auto: gets one take more than the others. real: recorded layers [slice, rate, gain, drive]; synth: how much synthetic crack and blast stays under them (most of the thump always does)
const GUNS = [
  { name: 'AK-47', auto: 1, dur: .85, peak: .95, drive: 3.2, crack: [1500, .007, 1.0], bark: [640, .038, 1.3], body: [950, 170, .06, 1.1], thump: [165, 52, .06, .8],
    mech: [[.042, .30, .82], [.078, .24, .70]], taps: [[.092, .30, 1500], [.171, .19, 950], [.268, .11, 650]], tail: [1300, 260, .15, .13],
    real: [['powder', .9, 1.6, 5]], synth: .5 },
  { name: 'M4', auto: 1, dur: .75, peak: .9, drive: 2.8, crack: [2700, .006, 1.25], bark: [1080, .026, 1.05], body: [1300, 260, .042, .8], thump: [195, 72, .042, .55],
    mech: [[.034, .26, 1.25], [.062, .22, 1.12]], taps: [[.081, .26, 2100], [.150, .16, 1300], [.235, .09, 850]], tail: [1900, 380, .12, .11],
    real: [['magnum', 1.15, 1.55, 5]], synth: .5 },
  { name: 'AWP', dur: 1.9, peak: .98, drive: 4.2, crack: [1100, .013, 1.2], bark: [390, .075, 1.2], body: [700, 85, .16, 1.5], thump: [115, 31, .2, 2.0],
    mech: [[.12, .10, .6]], taps: [[.118, .40, 1100], [.226, .29, 750], [.372, .20, 520], [.560, .12, 380]], tail: [900, 130, .42, .22],
    real: [['powder', .6, 1.7, 7], ['magnum', .72, 1.2, 5]], synth: .6 },
  { name: 'MP9', auto: 1, dur: .5, peak: .8, drive: 2.2, crack: [3200, .004, .9], bark: [1450, .017, 1.1], body: [1700, 420, .026, .7], thump: [235, 98, .03, .5],
    mech: [[.026, .30, 1.5], [.047, .24, 1.38]], taps: [[.070, .20, 2300], [.128, .11, 1400]], tail: [2200, 500, .075, .08],
    real: [['pistol', 1.12, 1.4, 5]], synth: .5 },
  { name: 'Deagle', dur: 1.05, peak: .96, drive: 3.6, crack: [1900, .009, 1.2], bark: [540, .048, 1.3], body: [900, 140, .08, 1.2], thump: [150, 46, .085, 1.05],
    mech: [[.058, .34, .95], [.104, .28, .84]], taps: [[.100, .33, 1500], [.188, .21, 950], [.300, .12, 600]], tail: [1300, 210, .19, .15],
    real: [['magnum', .76, 1.9, 6]], synth: .55 },
  { name: 'USP', dur: .42, peak: .62, drive: 1.2, crack: null, bark: [1250, .022, .55], body: [2600, 600, .03, .75], thump: [185, 105, .022, .32],
    mech: [[.024, .55, 1.3], [.052, .50, 1.12]], taps: [[.074, .07, 1300]], tail: [1500, 500, .05, .035],
    real: [], synth: 1 },
];
// A heavy flat boom with the hiss of the shot in it; the pump is a sound of its own.
GUNS[W.NOVA] = { name: 'Nova', dur: 1.2, peak: .96, drive: 3.8, crack: [1250, .012, .9], bark: [470, .06, 1.35], body: [1500, 120, .11, 1.45], thump: [135, 38, .13, 1.7],
  mech: [], taps: [[.105, .34, 1300], [.201, .23, 850], [.325, .13, 560]], tail: [1200, 180, .24, .18], real: [['powder', .72, 1.3, 6], ['magnum', .85, 1.2, 6]], synth: .6 };
// The big one's little brother: a sharper crack, half the thunder.
GUNS[W.SCOUT] = { name: 'Scout', dur: 1.3, peak: .92, drive: 3.2, crack: [1900, .009, 1.3], bark: [760, .04, 1.25], body: [1100, 190, .07, .85], thump: [160, 52, .07, .7],
  mech: [], taps: [[.110, .33, 1500], [.208, .22, 950], [.330, .14, 640]], tail: [1300, 220, .27, .16], real: [['powder', .82, 1.5, 5]], synth: .55 };
GUNS[W.GLOCK] = { name: 'Glock', dur: .6, peak: .82, drive: 2.3, crack: [2900, .005, 1.0], bark: [1050, .024, 1.1], body: [1500, 330, .034, .85], thump: [205, 86, .036, .55],
  mech: [[.03, .32, 1.3], [.058, .26, 1.15]], taps: [[.076, .22, 2100], [.142, .13, 1300]], tail: [1900, 430, .09, .09], real: [['pistol', .96, 1.6, 5]], synth: .5 };
GUNS[W.GALIL] = { name: 'Galil', auto: 1, dur: .8, peak: .92, drive: 3, crack: [2100, .0065, 1.1], bark: [820, .031, 1.1], body: [1100, 210, .05, .95], thump: [180, 62, .05, .62],
  mech: [[.037, .32, 1.02], [.069, .26, .9]], taps: [[.086, .28, 1800], [.160, .18, 1100], [.250, .1, 750]], tail: [1600, 320, .13, .12], real: [['powder', 1.06, 1.55, 5]], synth: .5 };

function* gun(w, r, rec, v) {
  const G = GUNS[w], o = buf(G.dur), j = vary(r, 1, .035), k = rec ? G.synth : 1;
  if (rec) for (const [name, rate, g, drive] of G.real) yield* sample(o, rec[name][v % rec[name].length], { rate: rate * j, g, drive });
  if (G.crack) {
    const [f, d, g] = G.crack;
    yield* noise(o, r, { a: .0002, d, type: 'hp', f: f * j, g: g * k });
    yield* tone(o, { a: .0002, d: d * .35, f: f * 2.1 * j, f1: f * .4, fd: d * .3, g: g * .8 * k });   // shock front
  }
  yield* noise(o, r, { a: .0005, d: G.bark[1], type: 'bp', f: G.bark[0] * j, q: .9, g: G.bark[2] * k });
  yield* noise(o, r, { a: G.crack ? .0006 : .0025, d: G.body[2], type: 'lp', f: G.body[0] * j, f1: G.body[1], g: G.body[3] * k });
  yield* tone(o, { a: .0012, d: G.thump[2], f: G.thump[0] * j, f1: G.thump[1] * j, fd: G.thump[2] * .32, g: G.thump[3] * (rec && G.crack ? .8 : 1) });
  saturate(o, G.drive); yield;
  for (const [t, g, p] of G.mech) { yield* clack(o, r, vary(r, t, .05), g, p, .3); }
  if (rec && w === 5) yield* sample(o, rec.slide[0], { t: .02, g: .4 });       // the suppressed pistol is mostly its slide
  slap(o, G.taps, Math.min(.3, G.dur * .5)); yield;
  yield* noise(o, r, { t: .02, a: .035, d: G.tail[2], type: 'lp', f: G.tail[0], f1: G.tail[1], fd: G.tail[2], g: G.tail[3] });
  finish(o, G.peak, SR, .06);
  return o;
}

/**
 * The same shot from streets away. Air and corners have taken the crack and smeared the start; what is left is the boom, rolling
 * in from several walls. Crossfaded with the near sound by distance in shot().
 */
function* far(w, r) {
  const G = GUNS[w], big = G.body[2] / .06, o = buf(Math.min(2.2, .8 + .4 * big)), j = vary(r, 1, .03);
  yield* noise(o, r, { a: .005, d: G.bark[1] * 1.3, type: 'bp', f: G.bark[0] * .8 * j, q: .8, g: G.bark[2] * .5 });
  yield* noise(o, r, { a: .007, d: .05 + G.body[2], type: 'lp', f: G.body[0] * .55 * j, f1: G.body[1] * .8, fd: .08, g: G.body[3] });
  yield* tone(o, { a: .006, d: G.thump[2] * 1.2, f: G.thump[0] * .8 * j, f1: G.thump[1] * 1.1 * j, fd: G.thump[2] * .4, g: G.thump[3] * .8 });
  saturate(o, 1.8); yield;
  slap(o, G.taps.map(([t, g, f]) => [vary(r, t * 1.35, .1), g * 1.5, f * .7]), Math.min(.3, .1 + G.body[2] * 1.5)); yield;
  yield* noise(o, r, { t: .03, a: .06, d: G.tail[2] * 1.5, type: 'lp', f: G.tail[0] * .55, f1: G.tail[1] * .8, fd: G.tail[2], g: G.tail[3] * 1.3 });
  finish(o, .9, SR, .12);
  return o;
}

function* step(surface, r, rec, v) {
  if (rec?.[surface]) {                                // recorded shoe on sand or stone, over a synthetic heel weight
    const x = rec[surface][v % rec[surface].length], o = buf(x.length / SR * 1.05), j = vary(r, 1, .04);
    yield* sample(o, x, { g: 1, rate: j, drive: surface === 'sand' ? 2.5 : 1.2 });
    yield* noise(o, r, { a: .003, d: .024, type: 'lp', f: (surface === 'sand' ? 170 : 260) * j, g: surface === 'sand' ? .35 : .5 });
    finish(o, .85);
    return o;
  }
  const o = buf(surface === 'metal' ? .42 : .24), j = vary(r, 1, .09), toe = vary(r, .062, .2), e = vary(r, .5, .3);
  for (const [t, g] of [[.0, 1], [toe, e]]) {         // heel, then toe roll
    if (surface === 'sand') {
      yield* noise(o, r, { t, a: .009, d: .03, type: 'bp', f: 750 * j, f1: 1500, q: .7, g: g * .8 });
      yield* noise(o, r, { t: t + .004, a: .012, d: .038, type: 'hp', f: 3000, grain: .06, g: g * .5 });
      yield* noise(o, r, { t, a: .003, d: .022, type: 'lp', f: 190 * j, g: g * .7 });
    } else if (surface === 'stone') {
      yield* noise(o, r, { t, d: .005, type: 'bp', f: 2100 * j, q: .9, g: g * .9 });
      yield* noise(o, r, { t, a: .001, d: .021, type: 'lp', f: 340 * j, g: g * .9 });
      yield* modes(o, [[610, .014, .5], [1130, .010, .4]], { t, g: g * .6, pitch: j });
      yield* noise(o, r, { t: t + .012, a: .008, d: .02, type: 'bp', f: 3600, q: .8, grain: .15, g: g * .25 });
    } else if (surface === 'wood') {
      yield* modes(o, [[128, .04, .55], [214, .038, .8], [371, .028, .8], [655, .018, .7], [1040, .011, .5]], { t, g: g * .75, pitch: j });
      yield* noise(o, r, { t, d: .007, type: 'bp', f: 1700 * j, q: .8, g: g * .8 });
      yield* noise(o, r, { t, a: .002, d: .02, type: 'lp', f: 260, g: g * .4 });
    } else {
      yield* modes(o, [[287, .07, .8], [463, .10, .8], [811, .085, .7], [1370, .07, .6], [2230, .05, .45], [3410, .03, .3]], { t, g: g * .45, pitch: j });
      yield* noise(o, r, { t, d: .005, type: 'bp', f: 2700, q: .8, g: g * .6 });
      yield* noise(o, r, { t, a: .001, d: .02, type: 'lp', f: 240, g: g * .6 });
    }
  }
  finish(o, .85);
  return o;
}

/** One-layer-list sounds. With a recording of the same `name` available, it leads and the synth drops to a supporting layer. */
const simple = (sec, peak, fill, drive = 0, name = '', at = 0) => function* (r, rec, v) {
  const o = buf(sec), take = rec?.[name];
  yield* fill(o, r);
  if (take) {
    let p = 1e-9;
    for (let i = 0; i < o.length; i++) p = Math.max(p, Math.abs(o[i]));
    for (let i = 0; i < o.length; i++) o[i] *= .22 / p;
    yield* sample(o, take[v % take.length], { t: at, g: 1, drive: 1.5 });
  }
  if (drive) { saturate(o, drive); yield; }
  finish(o, peak);
  return o;
};
/** A bolt handle lifted (at once), pulled back, pushed forward and locked, at the given seconds. */
const boltwork = (back, home, lock) => simple(lock + .15, .85, function* (o, r) {
  yield* clack(o, r, .002, .55, 1.2, .5); yield* slide(o, r, back - .09, .1, .32, 1800, 3000); yield* clack(o, r, back, .9, .85, .8);
  yield* slide(o, r, home - .11, .12, .3, 3000, 1900); yield* clack(o, r, home, .8, .95, .9); yield* clack(o, r, lock, 1, 1.1, 1);
});
/** Soft mallet note for the musical cues. */
const bell = (o, t, f, g, d = .28) => modes(o, [[f, d, 1], [f * 2, d * .55, .28], [f * 3.01, d * .35, .16], [f * 5.4, d * .12, .07]], { t, g });

function* wind(r) {
  const n = Math.round(7 * WIND_SR), fade = Math.round(.8 * WIND_SR), x = new Float32Array(n + fade), o = new Float32Array(n);
  const sr = WIND_SR, S = (n + fade) / sr;
  yield* noise(x, r, { a: .001, h: S, d: 1, type: 'lp', f: 260, g: .55, sr });
  yield* noise(x, r, { a: .001, h: S, d: 1, type: 'bp', f: 620, q: 1.6, g: .16, sr });
  yield* noise(x, r, { a: .001, h: S, d: 1, type: 'bp', f: 1500, q: .8, g: .11, sr });      // air round corners and through awnings
  for (let i = 0; i < n; i++) {                        // gusts complete whole cycles, so the loop point is seamless
    if ((i & CHUNK) === CHUNK) yield;
    const p = TAU * i / n, gust = .62 + .24 * Math.sin(p * 2 + 1) + .14 * Math.sin(p * 5);
    const w = i < fade ? i / fade : 1;
    o[i] = (w < 1 ? x[i] * Math.sqrt(w) + x[n + i] * Math.sqrt(1 - w) : x[i]) * gust;
  }
  yield;
  let m = 0, p = 1e-9;
  for (let i = 0; i < n; i++) m += o[i];
  m /= n; yield;
  for (let i = 0; i < n; i++) { o[i] -= m; p = Math.max(p, Math.abs(o[i])); }
  yield;
  for (let i = 0; i < n; i++) o[i] *= .8 / p;
  return o;
}

/**
 * Stereo impulse response of a dry, open town square, or of the covered stone hall (dense early reflections, longer and
 * louder tail); scaled so a send of 1 sits under the direct sound.
 */
export function* reverbIR(r, sr, hall = false) {
  const out = [];
  for (let c = 0; c < 2; c++) {
    const o = buf(hall ? 1.3 : .8, sr);
    if (hall) for (let i = 0; i < 14; i++) yield* noise(o, r, { t: .004 + i * .0055 + r() * .005, a: .0004, d: .002, type: 'lp', f: 6200 - i * 240, g: .5 * Math.pow(.88, i) * (r() < .5 ? -1 : 1), sr });
    else for (let i = 0; i < 9; i++) { yield* noise(o, r, { t: .017 + i * i * .0035 + r() * .012, a: .0004, d: .003, type: 'lp', f: 5200 - i * 420, g: .5 * Math.pow(.78, i) * (r() < .5 ? -1 : 1), sr }); }
    yield* noise(o, r, hall ? { t: .012, a: .02, d: .2, type: 'lp', f: 4600, f1: 900, fd: .3, g: .2, sr } : { t: .02, a: .03, d: .15, type: 'lp', f: 3200, f1: 600, fd: .15, g: .13, sr });
    let e = 1e-9;
    yield;
    finish(o, 1, sr, .1); yield;
    for (let i = 0; i < o.length; i++) e += o[i] * o[i];
    yield;
    const k = (hall ? .85 : .5) / Math.sqrt(e);
    for (let i = 0; i < o.length; i++) o[i] *= k;
    out.push(o); yield;
  }
  return out;
}

// ---- people
const ease = (t, a, h, d) => t < 0 ? 0 : t < a ? .5 - .5 * Math.cos(Math.PI * t / a) : t < a + h ? 1 : Math.exp(-(t - a - h) / d);
/**
 * One short involuntary sound from a throat: glottal pulses and breath through a vocal tract. What keeps it from sounding like a
 * synthesiser is what a clean voice lacks: every period differs (jitter, shimmer, every second one weaker), the breath leads
 * and outlasts the voice, pitch only ever falls after the first instant, and the formants are wide and move as the mouth closes.
 * f0 [Hz at its peak, Hz it falls to, time constant]; v voice and b breath [start, attack, hold, decay, level]; F formants
 * [from, to] over `glide` s; bw bandwidth factor; rough 0..1; hiss air at the teeth, past the tract.
 */
function* throat(o, r, { f0, v, b, F, glide = .12, bw = 1, rough = .5, hiss = .1 }) {
  const N = 5, B = new Float64Array(N), C = new Float64Array(N), y1 = new Float64Array(N), y2 = new Float64Array(N), BW = [110, 130, 190, 280, 360];
  let ph = 0, jit = 1, amp = 1, odd = 0, prev = 0, gv = 0, gb = 0, dph = 0, wob = 0, lp = 0, h1 = 0, tilt = 0;
  for (let i = 0; i < o.length; i++) {
    if ((i & CHUNK) === CHUNK) yield;
    if ((i & 31) === 0) {                              // control rate
      const t = i / SR, u = 1 - Math.exp(-Math.max(0, t - v[0]) / glide), tv = t - v[0];
      wob += .06 * ((r() * 2 - 1) * rough - wob);      // slow drift under the per-period jitter
      dph = (f0[1] + (f0[0] - f0[1]) * (tv < .02 ? .8 + 10 * Math.max(0, tv) : Math.exp(-(tv - .02) / f0[2]))) * (1 + wob * .5) / SR;
      gv = v[4] * ease(tv, v[1], v[2], v[3]); gb = b[4] * ease(t - b[0], b[1], b[2], b[3]);
      for (let k = 0; k < N; k++) {
        const f = F[k][0] + (F[k][1] - F[k][0]) * u, w = BW[k] * bw * (1 + .5 * (1 - gv));      // an open glottis damps the tract
        C[k] = -Math.exp(-TAU * w / SR); B[k] = 2 * Math.exp(-Math.PI * w / SR) * Math.cos(TAU * f / SR);
      }
    }
    ph += dph * jit;
    if (ph >= 1) { ph -= 1; odd ^= 1; jit = 1 + (r() * 2 - 1) * .07 * rough; amp = (1 - rough * .35 * r()) * (odd ? 1 - .4 * rough : 1); }
    const flow = ph < .42 ? .5 - .5 * Math.cos(Math.PI * ph / .42) : ph < .62 ? Math.cos(Math.PI * .5 * (ph - .42) / .2) : 0;
    const n = r() * 2 - 1;
    tilt += .5 * ((flow - prev) / (dph * 8) * amp - tilt); prev = flow;      // folds close softly: no buzz above 4-5 kHz
    let x = tilt * gv + n * gb * (gv > .02 ? .45 + .55 * flow : 1);
    for (let k = 0; k < N; k++) { const y = (1 - B[k] - C[k]) * x + B[k] * y1[k] + C[k] * y2[k]; y2[k] = y1[k]; y1[k] = y; x = y; }
    lp += .38 * (n - lp); h1 += .26 * (lp - h1);
    o[i] += x + (lp - h1) * hiss * (gb + gv * .15);
  }
}
const UH = [[690, 560], [1230, 1080], [2560, 2450], [3450, 3400], [4400, 4300]], AH = [[760, 600], [1330, 1180], [2650, 2500], [3600, 3500], [4500, 4400]],
  MM = [[520, 400], [1420, 1250], [2450, 2300], [3400, 3300], [4300, 4200]], HH = [[560, 480], [1400, 1250], [2550, 2450], [3500, 3400], [4500, 4400]];
// Hurt: winded, through the teeth, breath only, a short open one. Death: the air leaving, with less and less voice in it.
const HURT = [
  { sec: .34, f0: [178, 104, .07], v: [.016, .018, .03, .036, .8], b: [0, .012, .05, .06, .8], F: UH, bw: 1.2, rough: .8, hiss: .25 },
  { sec: .32, f0: [150, 100, .08], v: [.02, .02, .04, .033, .6], b: [0, .015, .06, .05, .7], F: MM, bw: 1.2, rough: .85, hiss: .3 },
  { sec: .36, f0: [140, 95, .05], v: [.02, .015, .01, .02, .25], b: [0, .014, .05, .065, 1], F: HH, bw: 1.4, rough: .8, hiss: .35 },
  { sec: .38, f0: [205, 118, .075], v: [.014, .015, .04, .04, .8], b: [0, .01, .06, .07, .9], F: AH, bw: 1.25, rough: .75, hiss: .25 },
];
const DEATH = [
  { sec: .85, f0: [172, 78, .15], v: [.02, .03, .07, .09, .8], b: [0, .02, .18, .17, .8], F: UH, glide: .25, bw: 1.2, rough: .9, hiss: .25 },
  { sec: .8, f0: [130, 80, .1], v: [.02, .02, .03, .05, .5], b: [0, .025, .16, .17, 1], F: HH, glide: .3, bw: 1.4, rough: .9, hiss: .3 },
  { sec: .75, f0: [195, 84, .13], v: [.016, .02, .05, .08, .8], b: [0, .015, .16, .15, .9], F: AH, glide: .2, bw: 1.25, rough: .85, hiss: .25 },
  { sec: .8, f0: [142, 74, .16], v: [.03, .035, .07, .08, .6], b: [0, .02, .2, .14, .7], F: MM, glide: .3, bw: 1.2, rough: 1, hiss: .3 },
];
const vocal = (list, peak) => function* (r, rec, v) { const p = list[v % list.length], o = buf(p.sec); yield* throat(o, r, p); saturate(o, 1.4); yield; finish(o, peak, SR, .06); return o; };

// ---- physical objects: struck-body modes (Hz, decay s, gain) by material
const BRASS = [[3380, .04, .9], [5240, .065, 1], [7460, .05, .7], [9850, .03, .4]];
const PLATE = [[287, .07, .8], [463, .10, .8], [811, .085, .7], [1370, .07, .6], [2230, .05, .45], [3410, .03, .3]];
const DRUM = [[142, .16, 1], [231, .2, .9], [388, .17, .75], [612, .14, .6], [975, .1, .5], [1490, .07, .35], [2310, .04, .25]];
const CRATE = [[118, .045, 1], [196, .04, .9], [322, .03, .7], [540, .02, .5], [870, .012, .35]];
const CLAY = [[870, .035, 1], [1540, .03, .8], [2460, .022, .6], [3710, .016, .45], [5230, .01, .3]];
const SHADE = [[540, .16, .8], [905, .2, 1], [1480, .15, .7], [2350, .1, .5], [3310, .06, .35]];

/** A spent case touching down, with the tiny second tap that makes it read as brass. */
const shell = surface => simple(.3, .8, function* (o, r) {
  const p = vary(r, 1, .06), damp = { stone: 1, metal: 1.15, wood: .55, sand: .16 }[surface], again = vary(r, .042, .3);
  for (const [t, g] of [[0, 1], [again, .4]]) {
    yield* modes(o, BRASS, { t, g: g * .4, pitch: p, damp });
    yield* noise(o, r, { t, d: .0016, type: 'hp', f: 5000, g: g * (surface === 'sand' ? .1 : .35) });
    if (surface === 'wood') yield* modes(o, CRATE, { t, g: g * .3, pitch: 2.1 });
    if (surface === 'metal') yield* modes(o, PLATE, { t, g: g * .16, pitch: 1.7, damp: .8 });
    if (surface === 'sand') yield* noise(o, r, { t, a: .003, d: .016, type: 'bp', f: 2600, q: .7, grain: .3, g: g * .5 });
  }
});

/** Something brittle letting go: a crack, then fragments that ring, land and thin out. */
const shatter = (sec, lo, hi, pieces, ring, thud) => simple(sec, .9, function* (o, r) {
  yield* noise(o, r, { d: .009, type: 'hp', f: lo, g: 1 });
  yield* noise(o, r, { d: .03, type: 'lp', f: 420, g: thud });
  for (let i = 0; i < pieces; i++) {
    const u = i / pieces, t = u * u * sec * .55 + r() * .02, f = lo * Math.pow(hi / lo, r()), g = .55 * (1 - u * .8) * (.4 + r() * .6);
    yield* modes(o, [[f, ring * (.5 + r()), g], [f * vary(r, 1.62, .1), ring * .6, g * .6]], { t });
  }
  yield* noise(o, r, { t: .01, a: .03, d: sec * .13, type: 'hp', f: lo * 1.3, grain: .02, g: .3 });
}, 1.5);

// name -> { make, n variants, recs variants once recordings are in (0 = always pure synth), g gain, jit playback-rate jitter, prio (higher survives stealing), max simultaneous,
//           ref/roll inverse-distance curve in inches, cut silence distance (0 = carries across the whole map),
//           air distance at which highs drop by 1/e,
//           wall how much of an obstacle in the way counts when the engine has to find out by itself (see setOccluder),
//           v0 contact speed (in/s) at which it sounds as recorded, slower is quieter and duller, send reverb amount, ui: bypasses the compressor so feedback stays crisp under gunfire, info: so does this when somebody else makes it, flat: cheap panner }
const D = {
  // handling
  draw: { g: .4, info: 1, cut: 600, recs: 1, make: simple(.32, .8, function* (o, r) { yield* noise(o, r, { a: .05, d: .05, type: 'bp', f: 900, f1: 2200, q: .7, g: .4 }); yield* clack(o, r, .13, .8, .95); yield* clack(o, r, .185, .5, 1.2); }, 0, 'draw') },
  dry: { g: .36, info: 1, make: simple(.1, .7, function* (o, r) { yield* clack(o, r, .001, .8, 1.35, .3); yield* clack(o, r, .028, .3, 1.6, 0); }) },
  magout: { g: .42, info: 1, recs: 1, make: simple(.3, .8, function* (o, r) { yield* clack(o, r, .001, .7, 1.1); yield* slide(o, r, .03, .12, .35, 2400, 1500); yield* clack(o, r, .15, .4, .7, 1); }, 0, 'magout') },
  magin: { g: .4, info: 1, recs: 2, make: simple(.32, .85, function* (o, r) { yield* slide(o, r, .0, .1, .3, 1500, 2600); yield* clack(o, r, .1, 1, .8, 1.3); yield* clack(o, r, .128, .55, 1.25); }, 0, 'magin') },
  bolt: { g: .4, info: 1, recs: 1, make: simple(.5, .85, function* (o, r) { yield* clack(o, r, .001, .6, 1.05); yield* slide(o, r, .02, .11, .4); yield* clack(o, r, .13, .6, .9); yield* slide(o, r, .17, .07, .35, 3600, 2400); yield* clack(o, r, .235, 1.1, .78, 1.2); }, 0, 'bolt') },
  pump: { g: .8, info: 1, make: simple(.44, .88, function* (o, r) { yield* slide(o, r, .0, .06, .3, 1300, 2100); yield* clack(o, r, .045, 1, .7, 1); yield* slide(o, r, .17, .08, .3, 2100, 1400); yield* clack(o, r, .238, 1.15, .82, 1.1); yield* modes(o, [[340, .05, .4], [610, .035, .4]], { t: .238, g: .3 }); }) },
  // a pistol's or submachine gun's slide pulled back and let go; the carbine's bolt catch slapped; a rifle bolt worked by hand after a shot, and more slowly at the end of a reload
  rack: { g: .42, info: 1, recs: 1, make: simple(.3, .82, function* (o, r) { yield* slide(o, r, 0, .05, .3, 2200, 3400); yield* clack(o, r, .05, .6, 1.25, .4); yield* clack(o, r, .125, 1, 1.08, .8); }, 0, 'slide', .118) },
  boltcatch: { g: .42, info: 1, make: simple(.24, .85, function* (o, r) { yield* noise(o, r, { a: .002, d: .012, type: 'bp', f: 800, q: .8, g: .5 }); yield* clack(o, r, .02, 1, .95, 1); yield* clack(o, r, .044, .4, 1.3, .2); }) },
  boltpull: { g: .5, info: 1, make: boltwork(.15, .34, .45) },
  boltload: { g: .5, info: 1, make: boltwork(.19, .43, .575) },
  grip: { g: .24, max: 1, make: simple(.16, .7, function* (o, r) { yield* noise(o, r, { a: .003, d: .022, type: 'bp', f: 520, q: .8, g: 1 }); yield* noise(o, r, { a: .004, d: .02, type: 'bp', f: 2300, q: .8, g: .25 }); yield* clack(o, r, .012, .25, 1.3, 0); }) },
  shellin: { g: .42, info: 1, n: 2, jit: .05, cut: 900, make: simple(.18, .8, function* (o, r) { yield* slide(o, r, .0, .03, .22, 1500, 2600); yield* clack(o, r, .012, .7, .85, .9); yield* clack(o, r, .045, .45, 1.3, .3); }) },
  scope: { g: .32, info: 1, cut: 500, make: simple(.18, .7, function* (o, r) { yield* clack(o, r, .001, .5, 1.5, .2); yield* slide(o, r, .01, .07, .16, 1800, 3200); yield* clack(o, r, .062, .35, 1.8, 0); }) },
  pin: { g: .2, info: 1, make: simple(.5, .8, function* (o, r) { yield* clack(o, r, .001, .6, 1.3, .2); yield* modes(o, [[3120, .09, .5], [4770, .13, .45], [6890, .08, .3]], { t: .035, g: .6 }); yield* slide(o, r, .03, .08, .2, 3000, 5200); }) },
  throw: { g: .45, make: simple(.32, .7, function* (o, r) { yield* noise(o, r, { a: .08, d: .05, type: 'bp', f: 420, f1: 1300, fd: .1, q: 1.3, g: .8 }); yield* noise(o, r, { a: .03, d: .03, type: 'hp', f: 2500, g: .12 }); }) },
  knife: { g: .5, n: 3, jit: .05, make: simple(.26, .75, function* (o, r) { yield* noise(o, r, { a: .05, d: .032, type: 'bp', f: vary(r, 700, .1), f1: 2700, fd: .06, q: 1.7, g: .9 }); yield* noise(o, r, { a: .045, d: .025, type: 'hp', f: 4500, g: .16 }); }) },
  knifehit: { g: .7, n: 2, jit: .05, prio: 3, make: simple(.26, .85, function* (o, r) { yield* noise(o, r, { d: .012, type: 'bp', f: 2300, q: .8, g: .8 }); yield* noise(o, r, { a: .002, d: .035, type: 'lp', f: 420, f1: 150, g: 1 }); yield* noise(o, r, { t: .012, a: .01, d: .03, type: 'bp', f: 1300, q: 1, grain: .1, g: .4 }); }, 1.6) },
  // feedback
  hit: { g: .3, ui: 1, prio: 5, max: 4, jit: .04, make: simple(.09, .7, function* (o, r) { yield* tone(o, { a: .0008, d: .011, f: 1500, f1: 900, g: .7 }); yield* noise(o, r, { d: .005, type: 'bp', f: 3300, q: 1, g: .5 }); }) },
  headshot: { g: .62, ui: 1, prio: 6, max: 3, n: 2, jit: .02, wall: .5, send: .25, ref: 500, roll: 1, cut: 0, make: simple(.6, .85, function* (o, r) {
    yield* modes(o, [[1874, .035, .45], [2968, .085, .9], [4412, .12, 1], [4467, .11, .55], [6230, .07, .55], [8390, .035, .35]], { g: .5, pitch: vary(r, 1, .012) });
    yield* noise(o, r, { a: .0002, d: .0035, type: 'hp', f: 3200, g: .9 });
    yield* noise(o, r, { d: .016, type: 'bp', f: 520, q: 1, g: .5 }); }, 1.3) },
  // the same without a helmet: a short wet crack, nothing rings
  skull: { g: .75, prio: 6, max: 3, n: 2, jit: .04, ref: 500, roll: 1, cut: 0, make: simple(.2, .88, function* (o, r) {
    yield* noise(o, r, { a: .0002, d: .005, type: 'bp', f: vary(r, 1700, .08), q: .9, g: 1.2 });
    yield* modes(o, [[930, .016, .8], [1490, .012, .6]], { g: .5, pitch: vary(r, 1, .05) });
    yield* noise(o, r, { t: .006, a: .003, d: .024, type: 'bp', f: 1250, f1: 480, q: 1, grain: .12, g: .8 });
    yield* tone(o, { a: .001, d: .02, f: 170, f1: 90, g: .2 }); }, 1.6) },
  // your own round going into cloth and plate: a hard slap with a short body under it, bright enough to be heard over the shot
  thwack: { g: .6, n: 3, jit: .05, prio: 5, max: 3, ref: 500, roll: 1, cut: 0, make: simple(.16, .85, function* (o, r) {
    yield* noise(o, r, { a: .0003, d: .007, type: 'bp', f: vary(r, 2500, .1), q: .8, g: 1 });
    yield* noise(o, r, { a: .0008, d: .02, type: 'bp', f: 900, f1: 420, q: .9, g: .8 });
    yield* tone(o, { a: .001, d: .028, f: 190, f1: 85, g: .7 }); }, 1.5) },
  kill: { g: .42, ui: 1, prio: 6, max: 2, make: simple(.5, .8, function* (o, r) { yield* tone(o, { a: .001, d: .05, f: 210, f1: 85, g: .9 }); yield* bell(o, .012, 784, .45, .09); yield* bell(o, .075, 1175, .5, .13); }) },
  hurt: { g: .7, prio: 6, n: 2, jit: .06, max: 3, make: simple(.24, .85, function* (o, r) { yield* tone(o, { a: .001, d: .04, f: 175, f1: 70, g: 1 }); yield* noise(o, r, { a: .001, d: .028, type: 'lp', f: 800, f1: 220, g: .8 }); yield* noise(o, r, { a: .004, d: .02, type: 'bp', f: 1700, q: .8, g: .25 }); }, 1.6) },
  // world
  impact: { g: .42, n: 4, jit: .12, prio: 1, max: 6, flat: 1, ref: 160, roll: 1.2, cut: 2200, air: 1800, make: simple(.26, .85, function* (o, r) {
    yield* noise(o, r, { d: .006, type: 'bp', f: vary(r, 2700, .2), q: .7, g: 1 });
    yield* noise(o, r, { d: .024, type: 'lp', f: vary(r, 520, .15), g: .7 });
    yield* noise(o, r, { t: .02, a: .015, d: .05, type: 'hp', f: 2600, grain: .012, g: .45 }); }, 1.4) },
  bounce: { g: .55, info: 1, n: 2, jit: .08, prio: 3, max: 4, ref: 200, roll: 1.2, cut: 2000, make: simple(.32, .85, function* (o, r) { yield* modes(o, [[742, .03, .8], [1385, .045, .8], [2470, .04, .6], [3890, .025, .4]], { g: .4, pitch: vary(r, 1, .05) }); yield* noise(o, r, { d: .018, type: 'lp', f: 330, g: .9 }); yield* noise(o, r, { d: .004, type: 'hp', f: 2500, g: .4 }); }) },
  explosion: { g: 1.1, n: 2, jit: .05, prio: 9, max: 3, ref: 750, roll: .8, cut: 0, air: 3800, wall: .5, send: .7, make: simple(2.6, .98, function* (o, r) {
    yield* noise(o, r, { a: .0003, d: .02, type: 'hp', f: 900, g: 1 });
    yield* noise(o, r, { a: .001, d: .19, type: 'lp', f: 1600, f1: 110, fd: .11, g: 1.5 });
    yield* tone(o, { a: .002, d: .33, f: 92, f1: 27, fd: .12, g: 2.1 });
    yield* noise(o, r, { t: .02, a: .02, d: .5, type: 'lp', f: 240, f1: 60, fd: .5, g: .8 });
    saturate(o, 3.6); yield;
    slap(o, [[.13, .32, 900], [.27, .22, 600], [.46, .14, 420]], .5); yield;
    yield* noise(o, r, { t: .09, a: .1, d: .36, type: 'bp', f: 2300, q: .7, grain: .004, g: .1 }); }) },
  // bullets
  impact_stone: { g: .5, n: 3, jit: .1, prio: 1, max: 6, flat: 1, ref: 170, roll: 1.2, cut: 2400, make: simple(.3, .85, function* (o, r) {
    yield* noise(o, r, { a: .0002, d: .005, type: 'bp', f: vary(r, 3100, .15), q: .7, g: 1.1 });
    yield* modes(o, CLAY, { g: .22, pitch: vary(r, 1.5, .1), damp: .4 });
    yield* noise(o, r, { d: .02, type: 'lp', f: 600, g: .6 });
    yield* noise(o, r, { t: .025, a: .02, d: .05, type: 'hp', f: 2400, grain: .01, g: .5 }); }, 1.5) },
  impact_sand: { g: .5, n: 3, jit: .1, prio: 1, max: 6, flat: 1, ref: 150, roll: 1.25, cut: 1900, make: simple(.32, .85, function* (o, r) {
    yield* noise(o, r, { a: .0006, d: .026, type: 'lp', f: vary(r, 430, .12), f1: 140, g: 1 });
    yield* noise(o, r, { a: .004, d: .045, type: 'bp', f: 2300, f1: 4200, q: .6, g: .4 });
    yield* noise(o, r, { t: .03, a: .03, d: .045, type: 'hp', f: 3600, grain: .05, g: .22 }); }, 1.4) },
  impact_wood: { g: .52, n: 3, jit: .1, prio: 1, max: 6, flat: 1, ref: 170, roll: 1.2, cut: 2200, make: simple(.28, .85, function* (o, r) {
    yield* noise(o, r, { a: .0002, d: .004, type: 'bp', f: 2200, q: .7, g: .9 });
    yield* modes(o, CRATE, { g: .6, pitch: vary(r, 1.5, .12), damp: .8 });
    yield* noise(o, r, { t: .006, a: .004, d: .03, type: 'bp', f: 3000, q: 1, grain: .03, g: .5 }); }, 1.6) },
  impact_metal: { g: .5, n: 3, jit: .08, prio: 2, max: 6, flat: 1, ref: 220, roll: 1.1, cut: 3000, air: 2200, send: .2, make: simple(.55, .85, function* (o, r) {
    yield* modes(o, [[1130, .06, .6], [1890, .1, .9], [2940, .09, 1], [4310, .07, .7], [6120, .045, .5], [8240, .02, .3]], { g: .4, pitch: vary(r, 1, .12) });
    yield* noise(o, r, { a: .0002, d: .004, type: 'hp', f: 2600, g: .9 });
    yield* noise(o, r, { d: .018, type: 'lp', f: 480, g: .5 }); }, 1.4) },
  impact_cloth: { g: .42, n: 2, jit: .1, prio: 1, max: 4, flat: 1, ref: 130, cut: 1300, make: simple(.18, .8, function* (o, r) {
    yield* noise(o, r, { a: .0008, d: .02, type: 'lp', f: 750, f1: 260, g: 1 });
    yield* noise(o, r, { a: .003, d: .014, type: 'bp', f: 1900, q: .8, g: .3 }); }) },
  flesh: { g: .55, n: 3, jit: .08, prio: 4, max: 4, ref: 320, roll: 1.2, cut: 3200, make: simple(.2, .85, function* (o, r) {
    yield* noise(o, r, { a: .0008, d: .02, type: 'lp', f: vary(r, 520, .1), f1: 130, g: 1 });
    yield* noise(o, r, { t: .003, a: .003, d: .016, type: 'bp', f: 1150, f1: 500, q: 1.4, g: .5 });
    yield* noise(o, r, { t: .012, a: .004, d: .018, type: 'bp', f: 1700, q: 1, grain: .06, g: .25 }); }, 1.7) },
  ricochet: { g: .22, n: 4, jit: .12, prio: 3, max: 3, ref: 260, roll: 1, cut: 3200, air: 2400, send: .3, make: simple(.75, .8, function* (o, r) {
    const f = vary(r, 3300, .2), f1 = f * vary(r, .33, .2), d = vary(r, .13, .2);
    yield* modes(o, [[f * 1.3, .02, .6], [f * 2.1, .015, .4]], { g: .6 });
    yield* noise(o, r, { a: .0002, d: .003, type: 'hp', f: 2500, g: .7 });
    yield* tone(o, { t: .004, a: .02, d, f, f1, fd: .2, g: .42 });                  // tumbling slug: falling whine with a rough edge
    yield* tone(o, { t: .004, a: .03, d: d * .8, f: f * 1.037, f1: f1 * 1.05, fd: .19, g: .3 });
    yield* noise(o, r, { t: .004, a: .02, d: d * .7, type: 'bp', f, f1, fd: .2, q: 7, g: .35 }); }) },
  bullet_crack: { g: .85, n: 4, jit: .08, prio: 7, max: 5, ref: 220, roll: 1.2, cut: 1600, air: 2600, wall: 0, send: .35, make: simple(.16, .95, function* (o, r) {
    yield* tone(o, { a: .0002, d: .0011, f: vary(r, 2300, .15), f1: 700, fd: .0008, g: 1.3 });     // N-wave
    yield* noise(o, r, { a: .0002, d: .0022, type: 'hp', f: 2200, g: 1.1 });
    yield* noise(o, r, { t: .0015, a: .002, d: .016, type: 'bp', f: 5200, f1: 1900, q: .8, g: .28 }); }, 2.2) },
  // things falling over, landing and breaking
  shell_stone: { g: .3, n: 4, jit: .08, prio: 1, max: 5, flat: 1, ref: 90, cut: 800, v0: 130, make: shell('stone') },
  shell_metal: { g: .3, n: 3, jit: .08, prio: 1, max: 5, flat: 1, ref: 90, cut: 800, v0: 130, make: shell('metal') },
  shell_wood: { g: .27, n: 3, jit: .08, prio: 1, max: 5, flat: 1, ref: 90, cut: 700, v0: 130, make: shell('wood') },
  shell_sand: { g: .2, n: 3, jit: .08, prio: 1, max: 4, flat: 1, ref: 90, cut: 500, v0: 130, make: shell('sand') },
  gundrop: { g: .6, n: 3, jit: .05, prio: 2, max: 3, flat: 1, v0: 190, make: simple(.5, .85, function* (o, r) {
    yield* noise(o, r, { d: .02, type: 'lp', f: 420, g: .8 });
    yield* modes(o, [[410, .03, .7], [760, .03, .6]], { g: .5, pitch: vary(r, 1, .08) });
    yield* clack(o, r, .001, .9, vary(r, .62, .08));
    yield* clack(o, r, vary(r, .085, .2), .55, .8);
    yield* clack(o, r, vary(r, .17, .15), .28, 1.05); }, 1.3) },
  magdrop: { g: .45, n: 3, jit: .07, prio: 2, max: 3, flat: 1, v0: 170, make: simple(.34, .85, function* (o, r) {
    const hollow = [[620, .022, 1], [1150, .025, .8], [1980, .02, .6], [3120, .014, .4]], p = vary(r, 1, .08);
    for (const [t, g] of [[0, 1], [vary(r, .075, .2), .5], [vary(r, .125, .1), .22]]) { yield* modes(o, hollow, { t, g: g * .5, pitch: p }); yield* noise(o, r, { t, d: .004, type: 'bp', f: 2600, q: .8, g: g * .6 }); } }) },
  bodyfall: { g: .75, n: 3, jit: .06, prio: 3, max: 3, ref: 150, v0: 200, make: simple(.55, .88, function* (o, r) {
    yield* tone(o, { a: .003, d: .045, f: vary(r, 105, .1), f1: 48, g: 1 });
    yield* noise(o, r, { a: .002, d: .04, type: 'lp', f: 420, f1: 140, g: .9 });
    for (const [t, g] of [[vary(r, .1, .15), .45], [vary(r, .18, .15), .25]]) yield* noise(o, r, { t, a: .002, d: .025, type: 'lp', f: 520, g });   // limbs
    yield* noise(o, r, { a: .012, d: .06, type: 'bp', f: 1500, q: .6, grain: .25, g: .22 });                                                     // cloth
    yield* modes(o, STEEL, { t: .035, g: .05, pitch: .8 }); }, 1.4) },
  prop_wood: { g: .6, n: 4, jit: .1, prio: 2, max: 4, flat: 1, v0: 180, make: simple(.3, .85, function* (o, r) {
    yield* modes(o, CRATE, { g: .6, pitch: vary(r, 1, .12) });
    yield* noise(o, r, { d: .006, type: 'bp', f: 1300, q: .9, g: .5 });
    yield* noise(o, r, { a: .001, d: .02, type: 'lp', f: 240, g: .5 });
    yield* modes(o, CRATE, { t: vary(r, .055, .3), g: .2, pitch: 1.35 }); }) },
  prop_metal: { g: .5, n: 4, jit: .08, prio: 2, max: 4, flat: 1, send: .2, v0: 180, make: simple(.95, .85, function* (o, r) {
    yield* modes(o, DRUM, { g: .4, pitch: vary(r, 1, .1), damp: .8 });
    yield* noise(o, r, { d: .005, type: 'bp', f: 2400, q: .8, g: .55 });
    yield* noise(o, r, { d: .02, type: 'lp', f: 260, g: .4 }); }) },
  prop_ceramic: { g: .5, n: 3, jit: .1, prio: 2, max: 4, flat: 1, v0: 170, make: simple(.26, .85, function* (o, r) {
    yield* modes(o, CLAY, { g: .5, pitch: vary(r, .9, .1) });
    yield* noise(o, r, { d: .004, type: 'bp', f: 3000, q: .8, g: .4 });
    yield* noise(o, r, { d: .018, type: 'lp', f: 380, g: .4 }); }) },
  prop_cardboard: { g: .5, n: 3, jit: .1, prio: 1, max: 4, flat: 1, v0: 170, make: simple(.24, .8, function* (o, r) {
    yield* noise(o, r, { a: .001, d: .024, type: 'bp', f: vary(r, 260, .12), q: 1.3, g: 1 });
    yield* noise(o, r, { a: .002, d: .02, type: 'bp', f: 1100, q: .7, g: .35 });
    yield* noise(o, r, { t: .015, a: .01, d: .03, type: 'bp', f: 2400, q: .7, grain: .1, g: .15 }); }) },
  glass_break: { g: .7, n: 3, jit: .06, prio: 4, max: 3, ref: 240, roll: 1.1, cut: 2600, send: .25, v0: 260, make: shatter(.95, 2600, 9500, 34, .035, .3) },
  pot_break: { g: .65, n: 3, jit: .07, prio: 4, max: 3, ref: 200, roll: 1.1, cut: 2200, send: .2, v0: 260, make: shatter(.7, 850, 4600, 20, .016, .8) },
  lamp: { g: .45, n: 3, jit: .06, prio: 2, max: 3, flat: 1, send: .2, ref: 180, cut: 1700, v0: 180, make: simple(.95, .82, function* (o, r) {
    yield* modes(o, SHADE, { g: .45, pitch: vary(r, 1, .06), damp: .8 });
    yield* noise(o, r, { d: .003, type: 'hp', f: 2600, g: .5 });
    yield* modes(o, SHADE, { t: vary(r, .09, .2), g: .1, pitch: 1.02, damp: .7 }); }) },
  land: { g: .6, info: 1, n: 2, jit: .06, prio: 4, make: simple(.3, .85, function* (o, r) { yield* tone(o, { a: .002, d: .035, f: 135, f1: 58, g: .9 }); yield* noise(o, r, { a: .001, d: .03, type: 'lp', f: 480, f1: 200, g: .9 }); yield* noise(o, r, { t: .008, a: .01, d: .04, type: 'bp', f: 2300, q: .7, grain: .2, g: .3 }); }) },
  // people: close-range sounds, never audible further than a footstep
  voice_hurt: { info: 1, g: .36, n: 4, jit: .03, prio: 5, max: 3, ref: 130, roll: 1.25, cut: 1000, air: 1500, make: vocal(HURT, .85) },
  voice_death: { info: 1, g: .4, n: 4, jit: .03, prio: 6, max: 3, ref: 140, roll: 1.25, cut: 1150, air: 1500, make: vocal(DEATH, .85) },
  gear: { g: .45, info: 1, n: 4, jit: .1, prio: 1, max: 5, flat: 1, wall: 1, ref: 110, roll: 1.4, cut: 650, air: 1200, send: 0, make: simple(.26, .8, function* (o, r) {
    const t = vary(r, .03, .5);                        // sleeve over vest and back, a strap, a buckle now and then
    yield* noise(o, r, { a: .022, d: .022, type: 'bp', f: vary(r, 1500, .2), f1: 2600, fd: .04, q: .6, g: .7 });
    yield* noise(o, r, { t: .06 + t, a: .02, d: .026, type: 'bp', f: vary(r, 2100, .2), f1: 1300, fd: .05, q: .7, g: .5 });
    yield* noise(o, r, { t: .01, a: .02, d: .05, type: 'hp', f: 3500, grain: .03, g: .22 });
    yield* noise(o, r, { t, a: .004, d: .018, type: 'lp', f: 330, g: .45 });
    yield* modes(o, STEEL, { t: t + .02, g: .02 + .05 * r(), pitch: vary(r, .9, .2), damp: .5 }); }) },
  jump: { g: .4, info: 1, n: 2, jit: .07, prio: 2, make: simple(.22, .75, function* (o, r) { yield* noise(o, r, { a: .012, d: .03, type: 'bp', f: 700, f1: 1500, q: .8, g: .7 }); yield* noise(o, r, { a: .002, d: .02, type: 'lp', f: 260, g: .6 }); }) },
  flashbang: { g: 1, n: 2, jit: .04, prio: 9, max: 3, ref: 600, roll: .9, cut: 0, air: 3200, wall: .5, send: .7, make: simple(.8, .97, function* (o, r) {
    yield* tone(o, { a: .0002, d: .002, f: 2100, f1: 500, fd: .0015, g: 1.2 });
    yield* noise(o, r, { a: .0002, d: .013, type: 'hp', f: 1700, g: 1.3 });
    yield* noise(o, r, { a: .0004, d: .035, type: 'bp', f: 950, q: .8, g: .8 });
    yield* tone(o, { a: .001, d: .045, f: 190, f1: 70, g: .9 });
    saturate(o, 3.5); yield;
    slap(o, [[.095, .3, 1900], [.18, .19, 1200], [.29, .1, 800]], .25); yield;
    yield* noise(o, r, { t: .02, a: .03, d: .13, type: 'lp', f: 2200, f1: 500, g: .1 }); }) },
  smoke_pop: { g: .5, n: 2, jit: .05, prio: 4, max: 3, ref: 200, roll: 1.2, cut: 1800, make: simple(2.5, .85, function* (o, r) {
    yield* noise(o, r, { d: .012, type: 'bp', f: 900, q: .8, g: 1 });
    yield* tone(o, { a: .001, d: .03, f: 160, f1: 75, g: .8 });
    yield* noise(o, r, { t: .02, a: .06, h: .35, d: .42, type: 'bp', f: 5200, f1: 2600, fd: .8, q: .6, g: .32 });
    yield* noise(o, r, { t: .03, a: .1, h: .2, d: .4, type: 'lp', f: 700, f1: 300, fd: .6, g: .16 }); }) },
  ears: { g: .11, ui: 1, prio: 9, max: 1, send: 0, make: simple(2.5, .7, function* (o) {
    yield* tone(o, { a: .03, h: .25, d: .5, f: 5480, g: 1 });
    yield* tone(o, { a: .05, h: .2, d: .42, f: 5507, g: .45 }); }) },             // slow beating: inside the head, not a beep
  // a sparrow streets away, now and then: thin and high, nothing like a step
  bird: { g: .035, n: 4, jit: .06, prio: 0, max: 1, wall: 0, ref: 600, roll: .8, cut: 0, air: 2600, send: 1, make: simple(.7, .6, function* (o, r) {
    const n = 2 + Math.floor(r() * 3), f = vary(r, 3900, .12);
    for (let i = 0; i < n; i++) { const t = i * vary(r, .15, .15), up = r() < .5 ? .8 : 1.22; yield* tone(o, { t, a: .012, h: .012, d: .012, f: f * up, f1: f * vary(r, 1, .05), fd: .018, g: .5 + .5 * r() }); } }) },
  // cues and interface
  round_start: { g: .38, ui: 1, prio: 9, send: .3, make: simple(.7, .75, function* (o, r) { yield* noise(o, r, { a: .001, d: .03, type: 'lp', f: 300, g: .6 }); yield* bell(o, 0, 293.7, .6, .12); yield* bell(o, .13, 440, .5, .13); }) },
  round_win: { g: .42, ui: 1, prio: 9, send: .4, make: simple(1.2, .78, function* (o) { yield* bell(o, 0, 293.7, .5, .2); yield* bell(o, .12, 370, .45, .2); yield* bell(o, .24, 440, .55, .21); yield* bell(o, .24, 146.8, .35, .2); }) },
  round_lose: { g: .42, ui: 1, prio: 9, send: .4, make: simple(1.2, .78, function* (o) { yield* bell(o, 0, 293.7, .5, .2); yield* bell(o, .17, 233.1, .5, .21); yield* bell(o, .17, 116.5, .4, .21); }) },
  spawn: { g: .32, ui: 1, make: simple(.6, .7, function* (o, r) { yield* noise(o, r, { a: .12, d: .07, type: 'bp', f: 500, f1: 2100, fd: .15, q: 1.2, g: .3 }); yield* bell(o, .08, 392, .4, .12); yield* bell(o, .16, 587.3, .5, .13); }) },
  respawn: { g: .32, ui: 1, make: simple(.55, .7, function* (o) { yield* bell(o, 0, 440, .4, .1); yield* bell(o, .08, 659.3, .5, .13); }) },
  // the planted bomb: has to be found by ear from the other end of a site
  beep: { g: .26, info: 1, prio: 6, ref: 260, roll: 1.1, cut: 3200, air: 2600, send: .25, make: simple(.11, .7, function* (o) { yield* tone(o, { a: .002, h: .055, d: .008, f: 2090, g: 1 }); yield* tone(o, { a: .002, h: .055, d: .006, f: 4180, g: .16 }); }) },
  tick: { g: .3, ui: 1, make: simple(.09, .7, function* (o) { yield* tone(o, { a: .001, d: .014, f: 1046.5, g: 1 }); yield* tone(o, { a: .001, d: .006, f: 2790, g: .3 }); }) },
  win: { g: .5, ui: 1, prio: 9, send: .5, make: simple(1.9, .8, function* (o) { let i = 0; for (const f of [392, 493.9, 587.3, 784]) { yield* bell(o, i++ * .11, f, .5, .3); } for (const f of [196, 392, 493.9, 784, 987.8]) { yield* bell(o, .46, f, .3, .32); } }) },
  lose: { g: .5, ui: 1, prio: 9, send: .5, make: simple(1.7, .8, function* (o) { let i = 0; for (const f of [440, 392, 329.6]) { yield* bell(o, i++ * .16, f, .5, .28); } for (const f of [110, 220, 261.6, 329.6]) { yield* bell(o, .48, f, .3, .26); } }) },
  click: { g: .35, ui: 1, make: simple(.07, .7, function* (o, r) { yield* tone(o, { a: .0006, d: .008, f: 1250, f1: 700, g: .8 }); yield* noise(o, r, { d: .0025, type: 'bp', f: 3800, q: 1, g: .4 }); }) },
  hover: { g: .12, ui: 1, prio: 1, max: 2, make: simple(.045, .6, function* (o) { yield* tone(o, { a: .001, d: .006, f: 1700, f1: 1500, g: 1 }); }) },
  chat: { g: .25, ui: 1, make: simple(.2, .7, function* (o) { yield* tone(o, { a: .002, d: .022, f: 880, g: .7 }); yield* tone(o, { t: .05, a: .002, d: .025, f: 1318.5, g: .7 }); }) },
};
const SHOT_GAIN = [.64, .66, 1.3, .6, .78, .44], FAR_GAIN = [.8, .52, 1.2, .34, .85];     // far: measured so that a shot is as loud at any distance as its near sound alone was
SHOT_GAIN[W.NOVA] = .98; SHOT_GAIN[W.SCOUT] = .78; SHOT_GAIN[W.GLOCK] = .6; SHOT_GAIN[W.GALIL] = .66; FAR_GAIN[W.NOVA] = 1.05; FAR_GAIN[W.SCOUT] = .82; FAR_GAIN[W.GLOCK] = .4; FAR_GAIN[W.GALIL] = .66;
GUNS.forEach((G, w) => {
  D['shot' + w] = w === 5
    ? { g: SHOT_GAIN[w], n: 3, jit: .025, prio: 7, max: 5, ref: 200, roll: 1.1, cut: 1900, air: 1500, send: .12, recs: 3, make: (r, rec, v) => gun(w, r, rec, v) }
    : { g: SHOT_GAIN[w], n: 3, jit: .025, prio: 8, max: 5, ref: w === 2 ? 750 : 520, roll: .85, cut: 0, air: w === 2 ? 2600 : 1900, send: w === 2 ? .7 : .45, recs: G.auto ? 4 : 3, make: (r, rec, v) => gun(w, r, rec, v) };
});
// Below footsteps in priority: a rolling boom must never cost anyone the sound of a step.
GUNS.forEach((G, w) => { if (w !== 5) D['far' + w] = { g: FAR_GAIN[w], n: 2, jit: .03, prio: 3, max: 2, ref: D['shot' + w].ref, roll: .85, cut: 0, air: 4000, send: .5, make: r => far(w, r) }; });
for (const s of ['sand', 'stone', 'wood', 'metal'])
  D['step_' + s] = { g: { sand: .6, stone: .58, wood: .62, metal: .55 }[s], n: 4, jit: .06, info: 1, prio: 4, max: 10, ref: 200, roll: 1.1, air: 900, send: .25, recs: s === 'sand' || s === 'stone' ? 6 : 0, make: (r, rec, v) => step(s, r, rec, v) };
D.wind = { g: 1, loop: true, sr: WIND_SR, make: wind };
for (const k in D) D[k] = Object.freeze({ n: 1, jit: 0, info: 0, prio: 3, max: 6, ref: 130, roll: 1.25, cut: 1150, air: 1700, send: .1, wall: D[k].flat ? 0 : 1, v0: 250, ui: 0, flat: 0, sr: SR, loop: false, recs: 0, ...D[k] });
export const SOUNDS = Object.freeze(D);

const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h; };
/** Generator that makes one variant, from cutSprite()'s recordings where it has any; its return value is the finished Float32Array. */
export const synth = (name, variant = 0, rec = null) => SOUNDS[name].make(rng(hash(name) + variant * 7919), rec, variant);
/** Same, in one go. Deterministic. */
export function render(name, variant = 0, rec = null) { const g = synth(name, variant, rec); let s; do s = g.next(); while (!s.done); return s.value; }

const SURFACE = [];
SURFACE[MAT.sand] = SURFACE[MAT.cloth] = 'step_sand';
SURFACE[MAT.crate] = SURFACE[MAT.wood] = 'step_wood';
SURFACE[MAT.metal] = 'step_metal';
/** MAT index -> footstep sound; every masonry-like or unknown material is stone. */
export const stepSound = mat => SURFACE[mat] || 'step_stone';

/** Inverse distance law used by the panners, times a smooth fade to silence at `cut`. */
export function audibility(s, d) {
  const inv = d <= s.ref ? 1 : s.ref / (s.ref + s.roll * (d - s.ref));
  return inv * edge(s, d);
}
/** The direct sound dies away with distance much faster than its echo: how much more of a sound goes to the reverb. */
export const wetness = (s, d) => Math.min(4, 1 + d / (s.ref * 2.5));
const edge = (s, d) => s.cut === 0 || !(d > s.cut * .75) ? 1 : Math.max(0, 1 - (d - s.cut * .75) / (s.cut * .25));

export const SOUND_SPEED = 13500;          // in/s
/** Low-pass cutoff after `d` inches of air, an obstacle (occ 0..1) and a soft contact (bright 0..1). */
export const cutoff = (s, d, occ = 0, bright = 1) => Math.min(20000, Math.max(320, 19000 * bright * Math.exp(-d / s.air - 3.3 * occ)));
/** Someone who walks is heard by those right next to him and by nobody else. */
export const hush = d => Math.max(0, Math.min(1, (320 - d) / 200));
const WALK = .22;
/** Share of the distant report in a shot heard from `d` inches: 0 up close, most of it across the map. */
export const farness = d => { const u = Math.min(1, Math.max(0, (d - 800) / 2200)); return u * u * (3 - 2 * u); };
/** How deep a player's voice is, as a playback rate: the same person always sounds the same, a few semitones apart from others. */
export const voiceRate = id => .9 + .2 * ((hash(String(id)) >>> 8) % 97) / 96;
/** What a contact at `speed` in/s does to a sound: louder and brighter with energy. Returns gain; brightness is its square root, at most 1. */
export const contact = (s, speed) => Math.min(1.35, Math.pow(Math.max(0, speed) / s.v0, .8));

// Moments of the reload and draw animations (hits and tracks in models/viewmodel.js). A sound starts early by as much as its own knock comes late.
const HANDS = [.47, .47, .59, .37, .37, .31]; HANDS[W.NOVA] = .5; HANDS[W.SCOUT] = .53; HANDS[W.GLOCK] = .31;
const RIFLE = [.17, .59, 'bolt', .855, .238], SNIPER = [.15, .52, 'boltload', .756, 0], PISTOL = [.12, .58, 'rack', .855, .125], CUES = [RIFLE, [.17, .59, 'boltcatch', .815, .02], SNIPER, PISTOL, PISTOL, PISTOL];
CUES[W.SCOUT] = SNIPER; CUES[W.GLOCK] = PISTOL; CUES[W.GALIL] = RIFLE;
/** When the parts of a reload with a magazine are heard: { out, in, bolt } seconds after its start, and the name of the last sound. */
export function reloadCues(w, sec) { const [o, i, name, b, lead] = CUES[w] || RIFLE; return { out: Math.max(0, o * sec - .1), in: i * sec - .082, bolt: b * sec - lead, name }; }
/** Seconds from a shot to the sound of the hand on a rifle's bolt. */
export const BOLT_AT = []; BOLT_AT[W.AWP] = .575; BOLT_AT[W.SCOUT] = .54;

// ---------------------------------------------------------------- engine

const VOICES = 32, SLICE_MS = 2, CLOSE = 350, INFO = 1.35, BEHIND = .65;       // INFO: as loud as the way through the limiter when nothing else sounds
const ORDER = ['click', 'hover', 'shot0', 'shot1', 'shot5', 'shot2', 'shot4', 'shot3', 'shot16', 'shot17', 'shot14', 'shot15', 'step_sand', 'step_stone', 'step_wood', 'step_metal',
  'hit', 'headshot', 'skull', 'thwack', 'hurt', 'kill', 'draw', 'grip', 'magout', 'magin', 'bolt', 'rack', 'boltcatch', 'boltpull', 'pump', 'land', 'jump', 'voice_hurt', 'voice_death', 'gear', 'impact', 'bullet_crack', 'impact_stone', 'impact_sand', 'impact_wood', 'impact_metal', 'flesh', 'shell_stone', 'shell_sand'];

export function createAudio() {
  const root = globalThis, Ctx = root.AudioContext || root.webkitAudioContext, doc = root.document;
  const clock = () => performance.now();
  const bank = new Map();           // name -> { data: Float32Array[], buf: AudioBuffer[], last }
  const voices = Array.from({ length: VOICES }, () => ({ src: null, key: '', prio: 0, t: 0, own: false, who: 0, x: 0, y: 0, z: 0, gain: null, filter: null, panner: null, send: null }));
  const L = { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0, dirty: true };
  const stats = { voices: 0, ready: 0, total: 0, maxSliceMs: 0, synthMs: 0, stolen: 0, recorded: 0 };
  let ctx = null, bus, uiBus, infoBus, revIn, revBus, openBus, hallBus, muffle, muffleInfo, hallOn = false, hallIdle = 0, space = 0, master, windBus = null, volume = .8, windOn = false, unlockedAt = -1e9, spatial = 0, occluder = null, lastHurt = -9, birds = 0;
  const spoke = new Float64Array(64).fill(-9);      // when each player (by hashed id) last cried out

  // ---- lazy synthesis: a few ms per idle slice, most needed sounds first
  const jobs = [];
  let job = null, pumping = false, rec = null;
  const put = (name, v) => { const e = bank.get(name); return d => { if (!e.data[v] && !e.buf[v]) stats.ready++; e.data[v] = d; e.buf[v] = null; if (name === 'wind') startWind(); }; };
  for (const name of new Set([...ORDER, ...Object.keys(SOUNDS)])) bank.set(name, { data: [], buf: [], last: -1 });
  for (let v = 0; v < 4; v++) for (const name of bank.keys()) if (v < SOUNDS[name].n) jobs.push({ name, v, gen: null, done: put(name, v) });
  stats.total = jobs.length;
  const idle = root.requestIdleCallback ? f => root.requestIdleCallback(f, { timeout: 120 }) : f => setTimeout(f, 6);
  function schedule() { if (!pumping && Ctx) { pumping = true; idle(pump); } }
  function pump() {
    pumping = false;
    const t0 = clock();
    let t = t0;
    do {
      if (!job && !(job = jobs.shift())) break;
      if (!job.gen) { job.real = !!rec && !job.make && job.v < SOUNDS[job.name].recs; job.gen = job.make ? job.make() : synth(job.name, job.v, rec); }
      const s = job.gen.next();
      if (s.done) { job.done(s.value); if (job.real) stats.recorded++; job = null; }
      t = clock();
    } while (t - t0 < SLICE_MS);
    stats.synthMs += t - t0;
    if (t - t0 > stats.maxSliceMs) stats.maxSliceMs = t - t0;
    if (job || jobs.length) schedule(); else rec = null;       // everything made: free the recordings
  }
  schedule();

  // Recordings arrive whenever they arrive: each sound they improve is remade and swapped in, the synth plays until then.
  // Decoding in an offline context works before any click and always yields SR.
  async function loadRecordings() {
    const Off = root.OfflineAudioContext || root.webkitOfflineAudioContext;
    if (!Ctx || !Off) return;
    try {
      const res = await fetch(new URL('../snd/real.mp3', import.meta.url));
      if (!res.ok) return;
      const bytes = await res.arrayBuffer(), off = new Off(1, 1, SR);
      const b = await new Promise((ok, no) => { off.decodeAudioData(bytes, ok, no)?.catch?.(no); });     // callbacks: older Safari has no promise
      rec = b.sampleRate === SR ? cutSprite(b.getChannelData(0)) : null;
    } catch { rec = null; }
    if (!rec) return;
    const seen = new Set(jobs.map(j => j.name + j.v)), redo = [];       // still queued: will use the recordings anyway
    for (let v = 0; v < 6; v++) for (const name of bank.keys()) {
      if (v >= SOUNDS[name].recs || seen.has(name + v)) continue;
      if (v >= SOUNDS[name].n) stats.total++;
      redo.push({ name, v, gen: null, done: put(name, v) });
    }
    jobs.push(...redo);
    schedule();
  }
  loadRecordings();

  /** Next variant (never the same twice in a row), or null when it is not synthesised yet. */
  function pick(name) {
    const e = bank.get(name), n = e.data.length;
    if (!n) return null;
    let i = 0;
    if (n > 1) { i = Math.floor(Math.random() * (n - 1)); if (i >= e.last) i++; if (i >= n) i = 0; }
    if (e.last < 0) i = 0;
    if (!e.data[i] && !e.buf[i]) return null;
    e.last = i;
    if (!e.buf[i]) {
      const d = e.data[i], b = ctx.createBuffer(1, d.length, SOUNDS[name].sr);
      b.getChannelData(0).set(d);
      e.buf[i] = b; e.data[i] = null;       // keep one copy only
    }
    return e.buf[i];
  }

  // ---- context and mix bus
  function build() {
    ctx = new Ctx({ latencyHint: 'interactive' });
    const mk = g => { const n = ctx.createGain(); n.gain.value = g; return n; };
    bus = mk(.8); uiBus = mk(1); revBus = mk(1); master = mk(volume * volume);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -13; comp.knee.value = 10; comp.ratio.value = 4; comp.attack.value = .003; comp.release.value = .1;
    const post = mk(.9 / 4), clip = ctx.createWaveShaper(), N = 4097, curve = new Float32Array(N);
    for (let i = 0; i < N; i++) {            // unity up to 0.6, then a smooth knee that can never exceed 0.98
      const x = (i / (N - 1) * 2 - 1) * 4, a = Math.abs(x);
      curve[i] = Math.sign(x) * (a < .6 ? a : .6 + .38 * Math.tanh((a - .6) / .38));
    }
    clip.curve = curve;
    const uiIn = mk(1 / 4);
    const dull = () => { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 0; f.frequency.value = 20000; return f; };
    muffle = dull(); muffleInfo = dull();
    // What other people give away (steps, reloads) goes past the limiter: your own shots must not push them down.
    infoBus = mk(INFO); infoBus.connect(muffleInfo); muffleInfo.connect(uiBus);
    bus.connect(muffle); muffle.connect(comp); comp.connect(post); post.connect(clip); uiBus.connect(uiIn); uiIn.connect(clip);
    clip.connect(master); master.connect(ctx.destination);
    // Convolvers need a buffer at the context's own rate, so their responses can only be made now.
    openBus = mk(1); hallBus = mk(0);
    const thin = ctx.createBiquadFilter(); thin.type = 'highpass'; thin.Q.value = 0; thin.frequency.value = 170;     // a rumbling echo hides steps and blurs direction
    revIn = mk(1); revIn.connect(thin); thin.connect(revBus); revBus.connect(openBus);
    const reverb = (input, hall) => ({ make: () => reverbIR(rng(hall ? 78 : 77), ctx.sampleRate, hall), done: ([l, r]) => idle(() => {   // own slice: assigning the buffer runs FFTs
      const b = ctx.createBuffer(2, l.length, ctx.sampleRate), conv = ctx.createConvolver();
      b.getChannelData(0).set(l); b.getChannelData(1).set(r);
      conv.normalize = false; conv.buffer = b; input.connect(conv); conv.connect(bus);
    }) });
    jobs.unshift(reverb(openBus, false), reverb(hallBus, true));
    applySpace(0);
    // Browsers load their HRTF tables with the first HRTF panner: do that now, not on the first enemy step.
    const warm = ctx.createPanner(); warm.panningModel = 'HRTF'; warm.connect(bus);
    setTimeout(() => warm.disconnect(), 3000);
    ctx.onstatechange = () => { if (ctx.state !== 'running') wake(); };
    // Safari moves to 'interrupted' on calls, Siri or tab switches, and only comes back when asked, sometimes needing a gesture.
    for (const ev of ['pointerdown', 'keydown', 'touchend', 'focus']) root.addEventListener?.(ev, wake, { capture: true, passive: true });
    doc?.addEventListener('visibilitychange', wake);
    schedule(); startWind();
  }
  /** Cross-fades open square and hall. The hall convolver is only fed, and so only costs CPU, while it can be heard. */
  function applySpace(tc) {
    const t = ctx.currentTime;
    openBus.gain.setTargetAtTime(1 - .75 * space, t, tc || .001);
    hallBus.gain.setTargetAtTime(1.5 * space, t, tc || .001);
    if (windBus && windOn) windBus.gain.setTargetAtTime(windLevel(), t, .3);
    if (space > 0) { clearTimeout(hallIdle); hallIdle = 0; if (!hallOn) { hallOn = true; revBus.connect(hallBus); } }
    else if (hallOn && !hallIdle) hallIdle = setTimeout(() => { hallIdle = 0; hallOn = false; revBus.disconnect(hallBus); }, 1500);
  }
  /** Stunned hearing: the world mix goes dull and quiet at once and clears over up to 2.5 s. Interface sounds are untouched. */
  function deafen(k) {
    const t = ctx.currentTime, low = 18000 * Math.pow(.14, k), from = muffle.frequency.value;
    if (low > from) return;                                   // already duller than this
    dim(muffle.frequency, bus.gain, .8, k, t, low, from); dim(muffleInfo.frequency, infoBus.gain, INFO, k, t, low, from);
  }
  function dim(f, g, full, k, t, low, from) {
    f.cancelScheduledValues(t); f.setValueAtTime(from, t); f.exponentialRampToValueAtTime(low, t + .03);
    f.setValueAtTime(low, t + .03 + .6 * k); f.exponentialRampToValueAtTime(20000, t + .1 + 2.4 * k);
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(full * (1 - .35 * k), t + .03);
    g.setValueAtTime(full * (1 - .35 * k), t + .03 + .6 * k); g.linearRampToValueAtTime(full, t + .1 + 2.4 * k);
  }
  function chirp() {
    clearTimeout(birds); if (!windOn || !ctx) return;
    birds = setTimeout(chirp, 7000 + Math.random() * 16000);
    if (space > .5 || doc?.hidden) return;
    const a = Math.random() * TAU, d = 1400 + Math.random() * 1200;
    start('bird', false, L.x + Math.cos(a) * d, L.y + 250, L.z + Math.sin(a) * d, 1);
  }
  const windLevel = () => .05 * (1 - .65 * space);
  function wake() {
    if (!ctx || ctx.state === 'running' || ctx.state === 'closed' || doc?.hidden) return;
    try { ctx.resume()?.catch?.(() => {}); } catch { /* not allowed yet: the next gesture retries */ }
  }
  // Sounds asked for while frozen would all burst out on resume, so drop them, except right after the unlocking click.
  const live = () => ctx !== null && volume > 0 && (ctx.state === 'running' || clock() - unlockedAt < 300);

  // ---- voices
  function ended() { release(this._voice, this); }
  function release(v, src) {
    const n = src._nodes;
    if (!n) return;
    src._nodes = null; src.onended = null;
    src.disconnect(); n.gain.disconnect(); n.filter?.disconnect(); n.panner?.disconnect(); n.send?.disconnect();
    if (n.panner) spatial--;
    if (v.src === src) { v.src = null; stats.voices--; }
  }
  /** Short fade instead of a cut: stealing is never audible as a click. The nodes free themselves when the source ends. */
  function steal(v) {
    const src = v.src, now = ctx.currentTime, g = src._nodes.gain.gain;
    stats.stolen++;
    if (v.t > now) { src.stop(); release(v, src); return; }     // still travelling: nobody has heard it yet
    g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0, now + .025);
    src.stop(now + .03);
    v.src = null; stats.voices--;
  }
  function claim(key, s, own, x, y, z) {
    let free = null, same = null, count = 0, worst = null;
    for (let i = 0; i < VOICES; i++) {
      const v = voices[i];
      if (!v.src) { free ||= v; continue; }
      // One automatic weapon = one group: our own, or shots coming from about the same place.
      if (v.key === key && v.own === own && (own || s.prio < 7 || Math.abs(v.x - x) + Math.abs(v.y - y) + Math.abs(v.z - z) < 250)) { count++; if (!same || v.t < same.t) same = v; }
      if (!worst || v.prio < worst.prio || (v.prio === worst.prio && v.t < worst.t)) worst = v;
    }
    if (count >= s.max) {
      if (s.prio <= 2 && ctx.currentTime - same.t < .06) return null;      // a pile of debris landing at once: enough is enough
      steal(same); return same;
    }
    if (free) return free;
    if (worst.prio > s.prio) return null;
    steal(worst);
    return worst;
  }

  /** delay s before it starts, rate playback speed. near: the answer to your own shot. It comes at once, from the right side but
   *  never from further than CLOSE, and past the limiter, which your own gun has just pushed down. Returns the voice that plays it, if any. */
  function start(name, own, x, y, z, gain, occ, speed = -1, delay = 0, rate = 1, near = false) {
    if (!live() || !(gain > 0)) return null;
    const s = SOUNDS[name];
    let dist = 0, bright = 1;
    if (speed >= 0) { const k = contact(s, speed); gain *= k; bright = Math.min(1, Math.sqrt(k)); }
    if (!own) {
      dist = Math.hypot(x - L.x, y - L.y, z - L.z);
      if (!(dist < 1e6)) return null;        // also rejects NaN
      if (near) { occ = 0; if (dist > CLOSE) { const k = CLOSE / dist; x = L.x + (x - L.x) * k; y = L.y + (y - L.y) * k; z = L.z + (z - L.z) * k; dist = CLOSE; } }
      gain *= edge(s, dist);
      const c = dist > 1 ? ((x - L.x) * L.fx + (y - L.y) * L.fy + (z - L.z) * L.fz) / dist : 0;
      if (c < 0) bright *= 1 + BEHIND * c;       // the ear's own shadow, a little stronger than the HRTF has it
      if (occ === undefined && occluder && s.wall && gain >= .004) occ = occluder(x, y, z) * s.wall;
    }
    occ = occ > 0 ? Math.min(1, occ) : 0;
    gain *= 1 - .6 * occ;
    if (!(gain >= .004)) return null;
    const buffer = pick(name);
    if (!buffer) return null;
    const v = claim(name, s, own, x, y, z);
    if (!v) return null;
    const at = ctx.currentTime + (near ? 0 : dist / SOUND_SPEED) + delay, src = ctx.createBufferSource(), g = ctx.createGain();
    const n = { gain: g, filter: null, panner: null, send: null };
    src.buffer = buffer;
    if (s.jit || rate !== 1) src.playbackRate.value = rate * (1 + (Math.random() * 2 - 1) * s.jit);
    g.gain.value = Math.min(4, gain * s.g);
    let tail = g;
    src.connect(g);
    if (!own || occ > 0 || bright < 1) {
      const f = n.filter = ctx.createBiquadFilter();
      f.type = 'lowpass'; f.Q.value = 0; f.frequency.value = cutoff(s, dist, occ, bright);
      g.connect(f); tail = f;
    }
    if (!own) {
      const p = n.panner = ctx.createPanner();
      p.panningModel = s.flat ? 'equalpower' : 'HRTF';
      p.distanceModel = 'inverse'; p.refDistance = s.ref; p.rolloffFactor = s.roll; p.maxDistance = 20000;
      if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; } else p.setPosition(x, y, z);
      tail.connect(p); tail = p;
      if (!spatial++ || L.dirty) applyListener();
    }
    tail.connect(near || s.ui && own ? uiBus : s.info && !own ? infoBus : bus);
    if (s.send) { const e = n.send = ctx.createGain(); e.gain.value = s.send * wetness(s, own ? 0 : dist) * (own ? 1 - .1 * space : 1); tail.connect(e); e.connect(revIn); }
    v.src = src; v.key = name; v.prio = s.prio + (own ? 1 : 0); v.t = at; v.own = own; v.who = 0; v.x = x; v.y = y; v.z = z;
    stats.voices++;
    src._voice = v; src._nodes = n; src.onended = ended;
    src.start(at);              // flash first, then the report: 1000 in = 74 ms
    return v;
  }
  /** Cries of one player replace each other; deaths cut off a cry of pain. Reflexes take a moment, so they follow the hit. */
  function cry(name, id, x, y, z, gain, occ) {
    const h = hash(String(id)) || 1, i = h & 63;
    for (const v of voices) if (v.src && v.who === h) steal(v);
    const v = start(name, false, x, y, z, gain, occ, -1, .05 + Math.random() * .03, voiceRate(id));
    if (v) { v.who = h; spoke[i] = ctx.currentTime; }
    return v;
  }
  function pain(id, dmg, x, y, z, occ) {
    if (!live() || !(dmg > 0)) return;
    const now = ctx.currentTime;
    if (now - spoke[hash(String(id)) & 63] < .8 || now - lastHurt < .12) return;       // a burst is one cry, a grenade in a crowd is not a choir
    if (cry('voice_hurt', id, x, y, z, .6 + .4 * Math.min(1, dmg / 50), occ)) lastHurt = now;
  }

  // ---- listener
  function applyListener() {
    const l = ctx.listener, t = ctx.currentTime;
    L.dirty = false;
    if (l.positionX) {
      l.positionX.setValueAtTime(L.x, t); l.positionY.setValueAtTime(L.y, t); l.positionZ.setValueAtTime(L.z, t);
      l.forwardX.setValueAtTime(L.fx, t); l.forwardY.setValueAtTime(L.fy, t); l.forwardZ.setValueAtTime(L.fz, t);
      l.upX.setValueAtTime(L.ux, t); l.upY.setValueAtTime(L.uy, t); l.upZ.setValueAtTime(L.uz, t);
    } else { l.setPosition(L.x, L.y, L.z); l.setOrientation(L.fx, L.fy, L.fz, L.ux, L.uy, L.uz); }
  }

  // ---- wind: one mono loop played twice, detuned and panned apart, so it is wide and does not audibly repeat
  function startWind() {
    if (!ctx || !windOn || windBus || !bank.get('wind').data[0]) return;
    const b = pick('wind');
    windBus = ctx.createGain(); windBus.gain.value = 0; windBus.connect(uiBus);
    for (let i = 0; i < 2; i++) {
      const src = ctx.createBufferSource(); src.buffer = b; src.loop = true; src.playbackRate.value = i ? .87 : 1;
      if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = i ? .7 : -.7; src.connect(p); p.connect(windBus); } else src.connect(windBus);
      src.start(0, i * 4);
    }
    windBus.gain.setTargetAtTime(windLevel(), ctx.currentTime, .8);
  }

  return {
    stats,
    get state() { return ctx ? ctx.state : 'locked'; },
    unlock() {
      if (!Ctx) return;
      if (!ctx) {
        unlockedAt = clock();
        try { build(); } catch { ctx = null; return; }
        const s = ctx.createBufferSource(); s.buffer = ctx.createBuffer(1, 1, 22050); s.connect(ctx.destination); s.start();   // iOS gesture unlock
      } else if (ctx.state !== 'running') unlockedAt = clock();
      wake();
    },
    setVolume(v) {
      volume = Math.min(1, Math.max(0, +v || 0));
      if (ctx) master.gain.setTargetAtTime(volume * volume, ctx.currentTime, .02);    // squared: even steps to the ear
    },
    listener(x, y, z, yaw, pitch) {
      const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch), fx = -sy * cp, fz = -cy * cp;
      if (x === L.x && y === L.y && z === L.z && fx === L.fx && sp === L.fy && fz === L.fz) return;
      if (!Number.isFinite(x + y + z + fx + sp)) return;
      L.x = x; L.y = y; L.z = z; L.fx = fx; L.fy = sp; L.fz = fz; L.ux = sy * sp; L.uy = cp; L.uz = cy * sp;
      L.dirty = true;
      if (spatial > 0) applyListener();      // nothing spatial is sounding: no need to touch the audio graph
    },
    /** occ, here and below: 0 clear line to the listener .. 1 fully behind solid walls. */
    shot(w, x, y, z, own, occ) {
      const g = .93 + Math.random() * .14;                            // with pitch and take: no two shots of a burst alike
      if (own || w === 5 || !isGun(w)) return void start(isGun(w) ? 'shot' + w : w === 6 ? 'knife' : 'throw', !!own, x, y, z, g, occ);
      const k = farness(Math.hypot(x - L.x, y - L.y, z - L.z));       // NaN stays NaN and start() refuses it
      start('shot' + w, false, x, y, z, g * Math.sqrt(1 - .8 * k), occ);
      if (k > .02) start('far' + w, false, x, y, z, g * Math.sqrt(k), occ);
    },
    /** loud: false = walking or crouched, true/undefined = running, or a 0..1 gain. */
    step(mat, x, y, z, own, loud = true, occ) {
      const k = loud === true ? 1 : loud === false ? WALK * (own ? 1 : hush(Math.hypot(x - L.x, y - L.y, z - L.z))) : loud;
      start(stepSound(mat), !!own, x, y, z, k * (own ? .36 : 1), occ);
      if (k > .5) start('gear', !!own, x, y, z, k * (own ? .35 : 1), occ);           // running shakes what you carry, sneaking does not
    },
    land(x, y, z, own, speed = 250, occ, mat) {
      const k = Math.min(1.25, .3 + speed / 600);
      if (mat !== undefined) start(stepSound(mat), !!own, x, y, z, k * (own ? .36 : .9), occ);
      start('land', !!own, x, y, z, k * (own ? .7 : 1.3), occ);
      start('gear', !!own, x, y, z, k * (own ? .4 : 1.5), occ, -1, .02);
    },
    jump(x, y, z, own, occ) { start('jump', !!own, x, y, z, own ? .6 : 1.1, occ); },
    /** Someone else was hit and lives: at most one short cry per player and burst. id: any stable player id, it picks the voice. */
    pain,
    /** Someone died: the fleshy thud, and a last breath unless it was a head shot, which ends without a sound. */
    die(id, head, x, y, z, occ, near) {
      start('hurt', false, x, y, z, near ? .9 : .6, occ, -1, 0, 1, near);
      if (!live()) return;
      if (!head) return void cry('voice_death', id, x, y, z, 1, occ);
      const h = hash(String(id)) || 1; for (const v of voices) if (v.src && v.who === h) steal(v);       // cut off mid-cry
    },
    /** For a player simulated elsewhere: compares e.weapon, e.reloading and e.scoped with their new values and plays the difference. */
    handling(e, weapon, reloading, scoped) {
      if (!e.alive) return;
      const y = e.y + 50;
      if (weapon !== e.weapon) { if (!isNade(weapon)) start('draw', false, e.x, y, e.z, .6); }
      else if (reloading !== e.reloading) { if (WEAPONS[weapon].shells) start(reloading ? 'gear' : 'pump', false, e.x, y, e.z, .7); }      // magazines: the game plays reloadCues()
      else if (scoped && !e.scoped) start('scope', false, e.x, y, e.z, .8);
    },
    /** Your own gun comes up: cloth and sling at once, the pat of the second hand when it gets there. */
    draw(w) { start('draw', true, 0, 0, 0, 1); if (isGun(w)) start('grip', true, 0, 0, 0, 1, 0, -1, HANDS[w] ?? HANDS[0]); },
    /** f(x, y, z) -> 0..1 tells how much stands between the listener and a sound whose caller did not say. */
    setOccluder(f) { occluder = typeof f === 'function' ? f : null; },
    /** 'ears' takes gain = blindness 0..1 and also muffles the world for a moment.
     *  o: {x, y, z} world position (omit for the listener's own), gain, occ, near (see start), speed of the contact in in/s. */
    play(name, o) {
      if (!Object.hasOwn(SOUNDS, name) || name === 'wind') return;
      if (name === 'ears') {
        const k = Math.min(1, o?.gain ?? 1);
        if (k > 0 && live()) { deafen(k); start(name, true, 0, 0, 0, k); }
        return;
      }
      start(name, !o || o.x === undefined, o?.x, o?.y, o?.z, o?.gain ?? 1, o?.occ, o?.speed, 0, 1, !!o?.near);
    },
    /** 0 = open air .. 1 = inside the covered hall. Cheap to call every frame. */
    setSpace(v) {
      v = v > 0 ? Math.min(1, v) : 0;
      if (v === space || (Math.abs(v - space) < .02 && v > 0 && v < 1)) return;
      space = v;
      if (ctx) applySpace(.12);
    },
    ambient(on) {
      windOn = !!on; clearTimeout(birds); if (on && ctx) birds = setTimeout(chirp, 5000);
      if (windBus) windBus.gain.setTargetAtTime(on ? windLevel() : 0, ctx.currentTime, .6); else startWind();
    },
  };
}
