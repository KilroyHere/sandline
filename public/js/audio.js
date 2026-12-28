// All sound in the game: synthesised at load, then upgraded in the background with a few CC0 field recordings
// (public/snd, see CREDITS.txt) layered over the synth. If those cannot be fetched or decoded the synth stands alone.
//   1. pure DSP: every sound is a generator that fills a Float32Array and yields between layers, so it can run in small
//      slices on the main thread and unmodified in Node (see test/audio.test.mjs);
//   2. createAudio(): voices, spatialisation, mix bus and AudioContext lifecycle.
import { MAT } from './map.js';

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
// real: recorded layers [slice, rate, gain, drive]; synth: how much synthetic crack and blast stays under them (most of the thump always does)
const GUNS = [
  { name: 'AK-47', dur: .85, peak: .95, drive: 3.2, crack: [1500, .007, 1.0], bark: [640, .038, 1.15], body: [950, 170, .06, 1.1], thump: [165, 47, .075, 1.25],
    mech: [[.042, .30, .82], [.078, .24, .70]], taps: [[.092, .30, 1500], [.171, .19, 950], [.268, .11, 650]], tail: [1300, 260, .15, .13],
    real: [['powder', .9, 1.6, 5]], synth: .5 },
  { name: 'M4', dur: .75, peak: .9, drive: 2.8, crack: [2700, .006, 1.25], bark: [1080, .026, 1.05], body: [1300, 260, .042, .8], thump: [195, 66, .05, .95],
    mech: [[.034, .26, 1.25], [.062, .22, 1.12]], taps: [[.081, .26, 2100], [.150, .16, 1300], [.235, .09, 850]], tail: [1900, 380, .12, .11],
    real: [['magnum', 1.15, 1.55, 5]], synth: .5 },
  { name: 'AWP', dur: 1.9, peak: .98, drive: 4.2, crack: [1100, .013, 1.2], bark: [390, .075, 1.2], body: [700, 85, .16, 1.5], thump: [115, 31, .2, 2.0],
    mech: [[.12, .10, .6]], taps: [[.118, .40, 1100], [.226, .29, 750], [.372, .20, 520], [.560, .12, 380]], tail: [900, 130, .42, .22],
    real: [['powder', .6, 1.7, 7], ['magnum', .72, 1.2, 5]], synth: .6 },
  { name: 'MP9', dur: .5, peak: .8, drive: 2.2, crack: [3200, .004, .9], bark: [1450, .017, 1.1], body: [1700, 420, .026, .7], thump: [235, 98, .032, .75],
    mech: [[.026, .30, 1.5], [.047, .24, 1.38]], taps: [[.070, .20, 2300], [.128, .11, 1400]], tail: [2200, 500, .075, .08],
    real: [['pistol', 1.12, 1.4, 5]], synth: .5 },
  { name: 'Deagle', dur: 1.05, peak: .96, drive: 3.6, crack: [1900, .009, 1.2], bark: [540, .048, 1.3], body: [900, 140, .08, 1.2], thump: [150, 40, .11, 1.6],
    mech: [[.058, .34, .95], [.104, .28, .84]], taps: [[.100, .33, 1500], [.188, .21, 950], [.300, .12, 600]], tail: [1300, 210, .19, .15],
    real: [['magnum', .76, 1.9, 6]], synth: .55 },
  { name: 'USP', dur: .42, peak: .62, drive: 1.2, crack: null, bark: [1250, .022, .55], body: [2600, 600, .03, .75], thump: [185, 105, .022, .32],
    mech: [[.024, .55, 1.3], [.052, .50, 1.12]], taps: [[.074, .07, 1300]], tail: [1500, 500, .05, .035],
    real: [], synth: 1 },
];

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
      yield* modes(o, [[128, .05, 1], [214, .042, .85], [371, .028, .6], [655, .016, .4]], { t, g: g * .75, pitch: j });
      yield* noise(o, r, { t, d: .006, type: 'bp', f: 1150 * j, q: 1, g: g * .55 });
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
const simple = (sec, peak, fill, drive = 0, name = '') => function* (r, rec, v) {
  const o = buf(sec), take = rec?.[name];
  yield* fill(o, r);
  if (take) {
    let p = 1e-9;
    for (let i = 0; i < o.length; i++) p = Math.max(p, Math.abs(o[i]));
    for (let i = 0; i < o.length; i++) o[i] *= .22 / p;
    yield* sample(o, take[v % take.length], { g: 1, drive: 1.5 });
  }
  if (drive) { saturate(o, drive); yield; }
  finish(o, peak);
  return o;
};
/** Soft mallet note for the musical cues. */
const bell = (o, t, f, g, d = .28) => modes(o, [[f, d, 1], [f * 2, d * .55, .28], [f * 3.01, d * .35, .16], [f * 5.4, d * .12, .07]], { t, g });

function* wind(r) {
  const n = Math.round(7 * WIND_SR), fade = Math.round(.8 * WIND_SR), x = new Float32Array(n + fade), o = new Float32Array(n);
  const sr = WIND_SR, S = (n + fade) / sr;
  yield* noise(x, r, { a: .001, h: S, d: 1, type: 'lp', f: 260, g: .55, sr });
  yield* noise(x, r, { a: .001, h: S, d: 1, type: 'bp', f: 620, q: 1.6, g: .16, sr });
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
//           v0 contact speed (in/s) at which it sounds as recorded, slower is quieter and duller, send reverb amount, ui: bypasses the compressor so feedback stays crisp under gunfire, flat: cheap panner }
const D = {
  // handling
  draw: { g: .4, recs: 1, make: simple(.32, .8, function* (o, r) { yield* noise(o, r, { a: .05, d: .05, type: 'bp', f: 900, f1: 2200, q: .7, g: .4 }); yield* clack(o, r, .13, .8, .95); yield* clack(o, r, .185, .5, 1.2); }, 0, 'draw') },
  dry: { g: .4, make: simple(.1, .7, function* (o, r) { yield* clack(o, r, .001, .8, 1.35, .3); yield* clack(o, r, .028, .3, 1.6, 0); }) },
  magout: { g: .5, recs: 1, make: simple(.3, .8, function* (o, r) { yield* clack(o, r, .001, .7, 1.1); yield* slide(o, r, .03, .12, .35, 2400, 1500); yield* clack(o, r, .15, .4, .7, 1); }, 0, 'magout') },
  magin: { g: .55, recs: 2, make: simple(.32, .85, function* (o, r) { yield* slide(o, r, .0, .1, .3, 1500, 2600); yield* clack(o, r, .1, 1, .8, 1.3); yield* clack(o, r, .128, .55, 1.25); }, 0, 'magin') },
  bolt: { g: .55, recs: 1, make: simple(.5, .85, function* (o, r) { yield* clack(o, r, .001, .6, 1.05); yield* slide(o, r, .02, .11, .4); yield* clack(o, r, .13, .6, .9); yield* slide(o, r, .17, .07, .35, 3600, 2400); yield* clack(o, r, .235, 1.1, .78, 1.2); }, 0, 'bolt') },
  scope: { g: .32, make: simple(.18, .7, function* (o, r) { yield* clack(o, r, .001, .5, 1.5, .2); yield* slide(o, r, .01, .07, .16, 1800, 3200); yield* clack(o, r, .062, .35, 1.8, 0); }) },
  pin: { g: .5, make: simple(.5, .8, function* (o, r) { yield* clack(o, r, .001, .6, 1.3, .2); yield* modes(o, [[3120, .09, .5], [4770, .13, .45], [6890, .08, .3]], { t: .035, g: .6 }); yield* slide(o, r, .03, .08, .2, 3000, 5200); }) },
  throw: { g: .45, make: simple(.32, .7, function* (o, r) { yield* noise(o, r, { a: .08, d: .05, type: 'bp', f: 420, f1: 1300, fd: .1, q: 1.3, g: .8 }); yield* noise(o, r, { a: .03, d: .03, type: 'hp', f: 2500, g: .12 }); }) },
  knife: { g: .5, n: 3, jit: .05, make: simple(.26, .75, function* (o, r) { yield* noise(o, r, { a: .05, d: .032, type: 'bp', f: vary(r, 700, .1), f1: 2700, fd: .06, q: 1.7, g: .9 }); yield* noise(o, r, { a: .045, d: .025, type: 'hp', f: 4500, g: .16 }); }) },
  knifehit: { g: .7, n: 2, jit: .05, prio: 3, make: simple(.26, .85, function* (o, r) { yield* noise(o, r, { d: .012, type: 'bp', f: 2300, q: .8, g: .8 }); yield* noise(o, r, { a: .002, d: .035, type: 'lp', f: 420, f1: 150, g: 1 }); yield* noise(o, r, { t: .012, a: .01, d: .03, type: 'bp', f: 1300, q: 1, grain: .1, g: .4 }); }, 1.6) },
  // feedback
  hit: { g: .3, ui: 1, prio: 5, max: 4, jit: .04, make: simple(.09, .7, function* (o, r) { yield* tone(o, { a: .0008, d: .011, f: 1500, f1: 900, g: .7 }); yield* noise(o, r, { d: .005, type: 'bp', f: 3300, q: 1, g: .5 }); }) },
  headshot: { g: .62, ui: 1, prio: 6, max: 3, n: 2, jit: .02, send: .25, ref: 500, roll: 1, cut: 0, make: simple(.6, .85, function* (o, r) {
    yield* modes(o, [[1874, .035, .45], [2968, .085, .9], [4412, .12, 1], [4467, .11, .55], [6230, .07, .55], [8390, .035, .35]], { g: .5, pitch: vary(r, 1, .012) });
    yield* noise(o, r, { a: .0002, d: .0035, type: 'hp', f: 3200, g: .9 });
    yield* noise(o, r, { d: .016, type: 'bp', f: 520, q: 1, g: .5 }); }, 1.3) },
  kill: { g: .42, ui: 1, prio: 6, max: 2, make: simple(.5, .8, function* (o, r) { yield* tone(o, { a: .001, d: .05, f: 210, f1: 85, g: .9 }); yield* bell(o, .012, 784, .45, .09); yield* bell(o, .075, 1175, .5, .13); }) },
  hurt: { g: .7, prio: 6, n: 2, jit: .06, max: 3, make: simple(.24, .85, function* (o, r) { yield* tone(o, { a: .001, d: .04, f: 175, f1: 70, g: 1 }); yield* noise(o, r, { a: .001, d: .028, type: 'lp', f: 800, f1: 220, g: .8 }); yield* noise(o, r, { a: .004, d: .02, type: 'bp', f: 1700, q: .8, g: .25 }); }, 1.6) },
  // world
  impact: { g: .42, n: 4, jit: .12, prio: 1, max: 6, flat: 1, ref: 160, roll: 1.2, cut: 2200, air: 1800, make: simple(.26, .85, function* (o, r) {
    yield* noise(o, r, { d: .006, type: 'bp', f: vary(r, 2700, .2), q: .7, g: 1 });
    yield* noise(o, r, { d: .024, type: 'lp', f: vary(r, 520, .15), g: .7 });
    yield* noise(o, r, { t: .02, a: .015, d: .05, type: 'hp', f: 2600, grain: .012, g: .45 }); }, 1.4) },
  bounce: { g: .55, n: 2, jit: .08, prio: 3, max: 4, ref: 200, roll: 1.2, cut: 2000, make: simple(.32, .85, function* (o, r) { yield* modes(o, [[742, .03, .8], [1385, .045, .8], [2470, .04, .6], [3890, .025, .4]], { g: .4, pitch: vary(r, 1, .05) }); yield* noise(o, r, { d: .018, type: 'lp', f: 330, g: .9 }); yield* noise(o, r, { d: .004, type: 'hp', f: 2500, g: .4 }); }) },
  explosion: { g: 1.1, n: 2, jit: .05, prio: 9, max: 3, ref: 750, roll: .8, cut: 0, air: 3800, send: .7, make: simple(2.6, .98, function* (o, r) {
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
  flesh: { g: .55, n: 3, jit: .08, prio: 4, max: 4, ref: 150, roll: 1.2, cut: 1500, make: simple(.2, .85, function* (o, r) {
    yield* noise(o, r, { a: .0008, d: .02, type: 'lp', f: vary(r, 520, .1), f1: 130, g: 1 });
    yield* noise(o, r, { t: .003, a: .003, d: .016, type: 'bp', f: 1150, f1: 500, q: 1.4, g: .5 });
    yield* noise(o, r, { t: .012, a: .004, d: .018, type: 'bp', f: 1700, q: 1, grain: .06, g: .25 }); }, 1.7) },
  ricochet: { g: .4, n: 4, jit: .12, prio: 3, max: 3, ref: 260, roll: 1, cut: 3200, air: 2400, send: .3, make: simple(.75, .8, function* (o, r) {
    const f = vary(r, 3300, .2), f1 = f * vary(r, .33, .2), d = vary(r, .13, .2);
    yield* modes(o, [[f * 1.3, .02, .6], [f * 2.1, .015, .4]], { g: .6 });
    yield* noise(o, r, { a: .0002, d: .003, type: 'hp', f: 2500, g: .7 });
    yield* tone(o, { t: .004, a: .02, d, f, f1, fd: .2, g: .42 });                  // tumbling slug: falling whine with a rough edge
    yield* tone(o, { t: .004, a: .03, d: d * .8, f: f * 1.037, f1: f1 * 1.05, fd: .19, g: .3 });
    yield* noise(o, r, { t: .004, a: .02, d: d * .7, type: 'bp', f, f1, fd: .2, q: 7, g: .35 }); }) },
  bullet_crack: { g: .85, n: 4, jit: .08, prio: 7, max: 5, ref: 220, roll: 1.2, cut: 1600, air: 2600, send: .35, make: simple(.16, .95, function* (o, r) {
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
  land: { g: .6, n: 2, jit: .06, prio: 4, make: simple(.3, .85, function* (o, r) { yield* tone(o, { a: .002, d: .035, f: 135, f1: 58, g: .9 }); yield* noise(o, r, { a: .001, d: .03, type: 'lp', f: 480, f1: 200, g: .9 }); yield* noise(o, r, { t: .008, a: .01, d: .04, type: 'bp', f: 2300, q: .7, grain: .2, g: .3 }); }) },
  jump: { g: .4, n: 2, jit: .07, prio: 2, make: simple(.22, .75, function* (o, r) { yield* noise(o, r, { a: .012, d: .03, type: 'bp', f: 700, f1: 1500, q: .8, g: .7 }); yield* noise(o, r, { a: .002, d: .02, type: 'lp', f: 260, g: .6 }); }) },
  flashbang: { g: 1, n: 2, jit: .04, prio: 9, max: 3, ref: 600, roll: .9, cut: 0, air: 3200, send: .7, make: simple(.8, .97, function* (o, r) {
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
  // cues and interface
  round_start: { g: .38, ui: 1, prio: 9, send: .3, make: simple(.7, .75, function* (o, r) { yield* noise(o, r, { a: .001, d: .03, type: 'lp', f: 300, g: .6 }); yield* bell(o, 0, 293.7, .6, .12); yield* bell(o, .13, 440, .5, .13); }) },
  round_win: { g: .42, ui: 1, prio: 9, send: .4, make: simple(1.2, .78, function* (o) { yield* bell(o, 0, 293.7, .5, .2); yield* bell(o, .12, 370, .45, .2); yield* bell(o, .24, 440, .55, .21); yield* bell(o, .24, 146.8, .35, .2); }) },
  round_lose: { g: .42, ui: 1, prio: 9, send: .4, make: simple(1.2, .78, function* (o) { yield* bell(o, 0, 293.7, .5, .2); yield* bell(o, .17, 233.1, .5, .21); yield* bell(o, .17, 116.5, .4, .21); }) },
  spawn: { g: .32, ui: 1, make: simple(.6, .7, function* (o, r) { yield* noise(o, r, { a: .12, d: .07, type: 'bp', f: 500, f1: 2100, fd: .15, q: 1.2, g: .3 }); yield* bell(o, .08, 392, .4, .12); yield* bell(o, .16, 587.3, .5, .13); }) },
  respawn: { g: .32, ui: 1, make: simple(.55, .7, function* (o) { yield* bell(o, 0, 440, .4, .1); yield* bell(o, .08, 659.3, .5, .13); }) },
  tick: { g: .3, ui: 1, make: simple(.09, .7, function* (o) { yield* tone(o, { a: .001, d: .014, f: 1046.5, g: 1 }); yield* tone(o, { a: .001, d: .006, f: 2790, g: .3 }); }) },
  win: { g: .5, ui: 1, prio: 9, send: .5, make: simple(1.9, .8, function* (o) { let i = 0; for (const f of [392, 493.9, 587.3, 784]) { yield* bell(o, i++ * .11, f, .5, .3); } for (const f of [196, 392, 493.9, 784, 987.8]) { yield* bell(o, .46, f, .3, .32); } }) },
  lose: { g: .5, ui: 1, prio: 9, send: .5, make: simple(1.7, .8, function* (o) { let i = 0; for (const f of [440, 392, 329.6]) { yield* bell(o, i++ * .16, f, .5, .28); } for (const f of [110, 220, 261.6, 329.6]) { yield* bell(o, .48, f, .3, .26); } }) },
  click: { g: .35, ui: 1, make: simple(.07, .7, function* (o, r) { yield* tone(o, { a: .0006, d: .008, f: 1250, f1: 700, g: .8 }); yield* noise(o, r, { d: .0025, type: 'bp', f: 3800, q: 1, g: .4 }); }) },
  hover: { g: .12, ui: 1, prio: 1, max: 2, make: simple(.045, .6, function* (o) { yield* tone(o, { a: .001, d: .006, f: 1700, f1: 1500, g: 1 }); }) },
  chat: { g: .25, ui: 1, make: simple(.2, .7, function* (o) { yield* tone(o, { a: .002, d: .022, f: 880, g: .7 }); yield* tone(o, { t: .05, a: .002, d: .025, f: 1318.5, g: .7 }); }) },
};
const SHOT_GAIN = [.92, .84, 1.12, .7, 1.0, .5];
GUNS.forEach((G, w) => {
  D['shot' + w] = w === 5
    ? { g: SHOT_GAIN[w], n: 3, jit: .025, prio: 7, max: 5, ref: 200, roll: 1.1, cut: 1900, air: 1500, send: .12, recs: 3, make: (r, rec, v) => gun(w, r, rec, v) }
    : { g: SHOT_GAIN[w], n: 3, jit: .025, prio: 8, max: 5, ref: w === 2 ? 750 : 520, roll: .85, cut: 0, air: w === 2 ? 2600 : 1900, send: w === 2 ? .8 : .45, recs: 3, make: (r, rec, v) => gun(w, r, rec, v) };
});
for (const s of ['sand', 'stone', 'wood', 'metal'])
  D['step_' + s] = { g: { sand: .6, stone: .58, wood: .62, metal: .55 }[s], n: 4, jit: .06, prio: 4, max: 10, recs: s === 'sand' || s === 'stone' ? 6 : 0, make: (r, rec, v) => step(s, r, rec, v) };
D.wind = { g: 1, loop: true, sr: WIND_SR, make: wind };
for (const k in D) D[k] = Object.freeze({ n: 1, jit: 0, prio: 3, max: 6, ref: 130, roll: 1.25, cut: 1150, air: 1700, send: .1, v0: 250, ui: 0, flat: 0, sr: SR, loop: false, recs: 0, ...D[k] });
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
const edge = (s, d) => s.cut === 0 || !(d > s.cut * .75) ? 1 : Math.max(0, 1 - (d - s.cut * .75) / (s.cut * .25));

export const SOUND_SPEED = 13500;          // in/s
/** Low-pass cutoff after `d` inches of air, an obstacle (occ 0..1) and a soft contact (bright 0..1). */
export const cutoff = (s, d, occ = 0, bright = 1) => Math.min(20000, Math.max(320, 19000 * bright * Math.exp(-d / s.air - 3.3 * occ)));
/** What a contact at `speed` in/s does to a sound: louder and brighter with energy. Returns gain; brightness is its square root, at most 1. */
export const contact = (s, speed) => Math.min(1.35, Math.pow(Math.max(0, speed) / s.v0, .8));

// ---------------------------------------------------------------- engine

const VOICES = 32, SLICE_MS = 2;
const ORDER = ['click', 'hover', 'shot0', 'shot1', 'shot5', 'shot2', 'shot4', 'shot3', 'step_sand', 'step_stone', 'step_wood', 'step_metal',
  'hit', 'headshot', 'hurt', 'kill', 'draw', 'magout', 'magin', 'bolt', 'land', 'jump', 'impact', 'bullet_crack', 'impact_stone', 'impact_sand', 'impact_wood', 'impact_metal', 'flesh', 'shell_stone', 'shell_sand'];

export function createAudio() {
  const root = globalThis, Ctx = root.AudioContext || root.webkitAudioContext, doc = root.document;
  const clock = () => performance.now();
  const bank = new Map();           // name -> { data: Float32Array[], buf: AudioBuffer[], last }
  const voices = Array.from({ length: VOICES }, () => ({ src: null, key: '', prio: 0, t: 0, own: false, x: 0, y: 0, z: 0, gain: null, filter: null, panner: null, send: null }));
  const L = { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0, dirty: true };
  const stats = { voices: 0, ready: 0, total: 0, maxSliceMs: 0, synthMs: 0, stolen: 0, recorded: 0 };
  let ctx = null, bus, uiBus, revBus, openBus, hallBus, muffle, hallOn = false, hallIdle = 0, space = 0, master, windBus = null, volume = .8, windOn = false, unlockedAt = -1e9, spatial = 0;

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
    comp.threshold.value = -14; comp.knee.value = 8; comp.ratio.value = 8; comp.attack.value = .003; comp.release.value = .14;
    const post = mk(.9 / 4), clip = ctx.createWaveShaper(), N = 4097, curve = new Float32Array(N);
    for (let i = 0; i < N; i++) {            // unity up to 0.6, then a smooth knee that can never exceed 0.98
      const x = (i / (N - 1) * 2 - 1) * 4, a = Math.abs(x);
      curve[i] = Math.sign(x) * (a < .6 ? a : .6 + .38 * Math.tanh((a - .6) / .38));
    }
    clip.curve = curve;
    const uiIn = mk(1 / 4);
    muffle = ctx.createBiquadFilter(); muffle.type = 'lowpass'; muffle.Q.value = 0; muffle.frequency.value = 20000;
    bus.connect(muffle); muffle.connect(comp); comp.connect(post); post.connect(clip); uiBus.connect(uiIn); uiIn.connect(clip);
    clip.connect(master); master.connect(ctx.destination);
    // Convolvers need a buffer at the context's own rate, so their responses can only be made now.
    openBus = mk(1); hallBus = mk(0); revBus.connect(openBus);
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
    const f = muffle.frequency, t = ctx.currentTime, low = 18000 * Math.pow(.14, k), from = f.value;
    if (low > from) return;                                   // already duller than this
    f.cancelScheduledValues(t); f.setValueAtTime(from, t); f.exponentialRampToValueAtTime(low, t + .03);
    f.setValueAtTime(low, t + .03 + .6 * k); f.exponentialRampToValueAtTime(20000, t + .1 + 2.4 * k);
    const g = bus.gain, full = .8;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(full * (1 - .35 * k), t + .03);
    g.setValueAtTime(full * (1 - .35 * k), t + .03 + .6 * k); g.linearRampToValueAtTime(full, t + .1 + 2.4 * k);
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

  function start(name, own, x, y, z, gain, occ = 0, speed = -1) {
    if (!live() || !(gain > 0)) return;
    const s = SOUNDS[name];
    let dist = 0, bright = 1;
    occ = occ > 0 ? Math.min(1, occ) : 0;
    if (speed >= 0) { const k = contact(s, speed); gain *= k; bright = Math.min(1, Math.sqrt(k)); }
    gain *= 1 - .6 * occ;
    if (!own) {
      dist = Math.hypot(x - L.x, y - L.y, z - L.z);
      if (!(dist < 1e6)) return;             // also rejects NaN
      gain *= edge(s, dist);
    }
    if (!(gain >= .004)) return;
    const buffer = pick(name);
    if (!buffer) return;
    const v = claim(name, s, own, x, y, z);
    if (!v) return;
    const at = ctx.currentTime + dist / SOUND_SPEED, src = ctx.createBufferSource(), g = ctx.createGain();
    const n = { gain: g, filter: null, panner: null, send: null };
    src.buffer = buffer;
    if (s.jit) src.playbackRate.value = 1 + (Math.random() * 2 - 1) * s.jit;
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
    tail.connect(s.ui && own ? uiBus : bus);
    if (s.send) { const e = n.send = ctx.createGain(); e.gain.value = s.send * Math.min(2.5, 1 + dist / 2500); tail.connect(e); e.connect(revBus); }
    v.src = src; v.key = name; v.prio = s.prio + (own ? 1 : 0); v.t = at; v.own = own; v.x = x; v.y = y; v.z = z;
    stats.voices++;
    src._voice = v; src._nodes = n; src.onended = ended;
    src.start(at);              // flash first, then the report: 1000 in = 74 ms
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
    shot(w, x, y, z, own, occ) { start(w < 6 ? 'shot' + w : w === 6 ? 'knife' : 'throw', !!own, x, y, z, 1, occ); },
    /** loud: false = walking or crouched, true/undefined = running, or a 0..1 gain. */
    step(mat, x, y, z, own, loud = true, occ = 0) { start(stepSound(mat), !!own, x, y, z, (loud === true ? 1 : loud === false ? .3 : loud) * (own ? .45 : 1.5), occ); },
    land(x, y, z, own, speed = 250, occ = 0) { start('land', !!own, x, y, z, Math.min(1.25, .3 + speed / 600) * (own ? .7 : 1.3), occ); },
    jump(x, y, z, own, occ) { start('jump', !!own, x, y, z, own ? .6 : 1.1, occ); },
    /** 'ears' takes gain = blindness 0..1 and also muffles the world for a moment.
     *  o: {x, y, z} world position (omit for the listener's own), gain, occ, speed of the contact in in/s. */
    play(name, o) {
      if (!Object.hasOwn(SOUNDS, name) || name === 'wind') return;
      if (name === 'ears') {
        const k = Math.min(1, o?.gain ?? 1);
        if (k > 0 && live()) { deafen(k); start(name, true, 0, 0, 0, k); }
        return;
      }
      start(name, !o || o.x === undefined, o?.x, o?.y, o?.z, o?.gain ?? 1, o?.occ, o?.speed);
    },
    /** 0 = open air .. 1 = inside the covered hall. Cheap to call every frame. */
    setSpace(v) {
      v = v > 0 ? Math.min(1, v) : 0;
      if (v === space || (Math.abs(v - space) < .02 && v > 0 && v < 1)) return;
      space = v;
      if (ctx) applySpace(.12);
    },
    ambient(on) {
      windOn = !!on;
      if (windBus) windBus.gain.setTargetAtTime(on ? windLevel() : 0, ctx.currentTime, .6); else startWind();
    },
  };
}
