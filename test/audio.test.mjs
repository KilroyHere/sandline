import test from 'node:test';
import assert from 'node:assert/strict';
import { SOUNDS, SPRITE, cutSprite, SR, render, synth, reverbIR, rng, stepSound, audibility, cutoff, contact, SOUND_SPEED, farness, voiceRate, createAudio, wetness, hush, reloadCues } from '../public/js/audio.js';
import { readFileSync, statSync, readdirSync } from 'node:fs';
import { MAT } from '../public/js/map.js';
import { GUN_IDS, WEAPONS, W } from '../public/js/weapons.js';

const CONTRACT = 'draw dry magout magin bolt scope hit headshot kill hurt knife knifehit pin bounce explosion impact spawn tick win lose click hover chat respawn shell_stone shell_sand shell_wood shell_metal gundrop magdrop bodyfall prop_wood prop_metal prop_ceramic prop_cardboard glass_break pot_break lamp ricochet flesh impact_stone impact_sand impact_wood impact_metal impact_cloth bullet_crack flashbang ears smoke_pop round_start round_win round_lose voice_hurt voice_death gear far0 far1 far2 far3 far4 rack boltcatch boltpull boltload grip pump shellin beep skull bird'.split(' ');
const t0 = performance.now(), all = [];
for (const name of Object.keys(SOUNDS)) for (let v = 0; v < SOUNDS[name].n; v++) all.push({ name, v, data: render(name, v) });
const total = performance.now() - t0;
const get = (name, v = 0) => all.find(s => s.name === name && s.v === v).data;

/** Energy between two frequencies, via a radix-2 FFT of the whole (zero padded) sound. */
function band(x, lo, hi, sr = SR) {
  const N = 1 << Math.ceil(Math.log2(x.length)), re = new Float64Array(N), im = new Float64Array(N);
  re.set(x);
  for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) [re[i], re[j]] = [re[j], re[i]]; }
  for (let len = 2; len <= N; len <<= 1) for (let k = 0; k < len / 2; k++) {
    const c = Math.cos(-2 * Math.PI * k / len), s = Math.sin(-2 * Math.PI * k / len);
    for (let i = k; i < N; i += len) {
      const j = i + len / 2, a = re[j] * c - im[j] * s, b = re[j] * s + im[j] * c;
      re[j] = re[i] - a; im[j] = im[i] - b; re[i] += a; im[i] += b;
    }
  }
  let e = 0;
  for (let i = Math.max(1, Math.ceil(lo * N / sr)); i < Math.min(N / 2, hi * N / sr); i++) e += re[i] ** 2 + im[i] ** 2;
  return e / N;
}
const share = (x, lo, hi) => band(x, lo, hi) / band(x, 0, SR / 2);

test('every contract name exists', () => { for (const n of CONTRACT) assert.ok(SOUNDS[n], n); });

test('buffers are finite, bounded, centred and click-free', () => {
  for (const { name, v, data } of all) {
    const id = name + '#' + v, sr = SOUNDS[name].sr, sec = data.length / sr;
    let peak = 0, sum = 0;
    for (const x of data) { assert.ok(Number.isFinite(x), id); peak = Math.max(peak, Math.abs(x)); sum += x; }
    assert.ok(peak <= 1 && peak > .4, `${id} peak ${peak}`);
    assert.ok(Math.abs(sum / data.length) < .004, `${id} dc ${sum / data.length}`);
    assert.ok(sec >= .04 && sec <= (name === 'wind' ? 12 : 3), `${id} ${sec}s`);
    if (SOUNDS[name].loop) {
      let step = 0; for (let i = 1; i < data.length; i++) step = Math.max(step, Math.abs(data[i] - data[i - 1]));
      assert.ok(Math.abs(data[0] - data.at(-1)) <= step, `${id} loop seam`);
    } else {
      assert.ok(Math.abs(data[0]) < .01 && Math.abs(data.at(-1)) < .002, `${id} edges`);
      let late = 0; for (let i = Math.floor(data.length * .97); i < data.length; i++) late = Math.max(late, Math.abs(data[i]));
      assert.ok(late < .1, `${id} is cut off (${late})`);
    }
  }
});

test('variants differ and synthesis is deterministic', () => {
  for (const { name, v, data } of all) if (v) assert.notDeepEqual(data.slice(0, 2000), get(name, v - 1).slice(0, 2000), name);
  assert.deepEqual(render('shot0', 1), get('shot0', 1));
});

test('spectra match what each sound should be', () => {
  const low = w => band(get('shot' + w), 20, 150);
  assert.ok(low(2) > 10 * low(5), 'AWP much deeper than USP');
  for (const w of [0, 1, 3, 4, 5]) assert.ok(low(2) > low(w), 'AWP deepest vs ' + w);
  assert.ok(share(get('shot0'), 20, 200) > share(get('shot1'), 20, 200), 'AK deeper than M4');
  assert.ok(share(get('shot3'), 1000, 20000) > share(get('shot0'), 1000, 20000), 'MP9 brighter than AK');
  assert.ok(share(get('explosion'), 20, 150) > .4, 'explosion low end');
  assert.ok(share(get('headshot'), 2000, 12000) > .6, 'dink is bright');
  assert.ok(share(get('step_metal'), 250, 4000) > share(get('step_wood'), 250, 4000), 'metal rings above wood');
  assert.ok(share(get('step_sand'), 2500, 20000) > share(get('step_wood'), 2500, 20000), 'sand hisses');
});

test('steps carry about 1100 units, shots carry across the map', () => {
  const step = SOUNDS.step_stone, shot = SOUNDS.shot0;
  assert.ok(audibility(step, 900) > .08); assert.equal(audibility(step, 1200), 0);
  assert.ok(audibility(shot, 4000) > .1); assert.ok(audibility(SOUNDS.shot2, 4000) > audibility(shot, 4000));
  for (const id of Object.values(MAT)) assert.ok(SOUNDS[stepSound(id)]);
  assert.ok(SOUNDS[stepSound(undefined)]);
});

test('reverb response is finite and below unity energy', () => {
  const g = reverbIR(rng(1), 48000); let s; do s = g.next(); while (!s.done);
  const energy = c => { let e = 0; for (const x of c) e += x * x; return e; };
  const h = reverbIR(rng(1), 48000, true); let q; do q = h.next(); while (!q.done);
  for (const c of [...s.value, ...q.value]) assert.ok(energy(c) > .01 && energy(c) < 1, 'energy ' + energy(c));
  assert.ok(energy(q.value[0].slice(9600)) > 2 * energy(s.value[0].slice(9600)), 'the hall rings longer');
});

test('synthesis is fast and sliceable', () => {
  assert.ok(total < 2500, `total ${total.toFixed(0)} ms`);
  let worst = 0, who = '';                              // warm: longest uninterruptible slice; best of 3 to ignore GC and noisy machines
  for (const name of Object.keys(SOUNDS)) {
    const best = [];
    for (let k = 0; k < 3; k++) { const g = synth(name); for (let i = 0; ; i++) { const t = performance.now(), d = g.next().done; best[i] = Math.min(best[i] ?? 1e9, performance.now() - t); if (d) break; } }
    const m = Math.max(...best); if (m > worst) { worst = m; who = name; }
  }
  console.log(`# ${all.length} buffers, ${total.toFixed(0)} ms, worst slice ${worst.toFixed(2)} ms (${who})`);
  assert.ok(worst < 8, `${who} ${worst} ms`);
});

test('every call is safe without an AudioContext', () => {
  const A = createAudio();
  A.unlock(); A.setVolume(.5); A.listener(0, 0, 0, 0, 0); A.shot(0, 0, 0, 0, true); A.shot(7, 1, 2, 3, false);
  A.step(0, 0, 0, 0, false, true); A.land(0, 0, 0, true, 300); A.jump(0, 0, 0, true); A.play('nope'); A.play('hit'); A.play('ears', { gain: .5 }); A.shot(9, 0, 0, 0, true); A.setSpace(1); A.setSpace(NaN); A.setSpace(0); A.play('lamp', { x: 1, y: 2, z: 3, occ: .5, speed: 90 }); A.ambient(true); A.ambient(false);
});

// Node has no MP3 decoder, so the recorded path runs on a stand-in sprite with the real layout (Chromium decodes the real one).
function fakeSprite(delay) {
  const x = new Float32Array(Math.round(9.2 * SR)), r = rng(5), m = Math.round(.05 * SR) + delay;
  x[m - 1] = x[m + 1] = .5; x[m] = .9;
  for (const list of Object.values(SPRITE)) for (const [t, d] of list) { const i0 = m + Math.round(t * SR), n = Math.round(d * SR); for (let i = 0; i < n; i++) x[i0 + i] = (r() * 2 - 1) * .9 * Math.exp(-i / 900) * Math.min(1, (n - i) / 500); }
  return x;
}

test('sprite is located by its marker, whatever the decoder delay, and bad data is refused', () => {
  const a = cutSprite(fakeSprite(0)), b = cutSprite(fakeSprite(1105));
  assert.deepEqual(a, b);
  for (const k in SPRITE) assert.equal(a[k].length, SPRITE[k].length);
  assert.equal(cutSprite(new Float32Array(SR * 9)), null, 'silence');
  assert.equal(cutSprite(fakeSprite(0).slice(0, SR * 5)), null, 'truncated');
  const spans = Object.values(SPRITE).flat().sort((p, q) => p[0] - q[0]);
  for (let i = 1; i < spans.length; i++) assert.ok(spans[i][0] >= spans[i - 1][0] + spans[i - 1][1], 'slices overlap');
});

test('layered sounds are finite, bounded, click-free and differ from pure synth', () => {
  const rec = cutSprite(fakeSprite(300));
  for (const name in SOUNDS) for (let v = 0; v < SOUNDS[name].recs; v++) {
    const d = render(name, v, rec), id = name + '#' + v; let peak = 0, sum = 0;
    for (const x of d) { assert.ok(Number.isFinite(x), id); peak = Math.max(peak, Math.abs(x)); sum += x; }
    assert.ok(peak > .4 && peak <= 1, id); assert.ok(Math.abs(sum / d.length) < .004, id + ' dc');
    assert.ok(Math.abs(d[0]) < .01 && Math.abs(d.at(-1)) < .002, id + ' edges');
    assert.notDeepEqual(d.slice(0, 3000), render(name, v).slice(0, 3000), id);
  }
  for (const name of ['click', 'step_metal', 'explosion']) assert.deepEqual(render(name, 0, rec), render(name, 0), name + ' stays synth');
});

test('shipped recordings are small, MP3 and credited', () => {
  const dir = new URL('../public/snd/', import.meta.url); let bytes = 0;
  for (const f of readdirSync(dir)) bytes += statSync(new URL(f, dir)).size;
  assert.ok(bytes < 350 * 1024, bytes + ' bytes');
  const h = readFileSync(new URL('real.mp3', dir)); assert.ok(h.toString('latin1', 0, 3) === 'ID3' || h[0] === 0xff);
  assert.match(readFileSync(new URL('CREDITS.txt', dir), 'utf8'), /CC0/);
});

test('materials sound like themselves', () => {
  assert.ok(share(get('shell_stone'), 2500, 20000) > .8, 'brass is bright');
  assert.ok(share(get('glass_break'), 2000, 20000) > .7 && share(get('glass_break'), 2000, 20000) > share(get('pot_break'), 2000, 20000), 'glass above clay');
  assert.ok(share(get('bodyfall'), 20, 600) > .7, 'a body is a thud');
  assert.ok(share(get('prop_metal'), 100, 1200) > .5 && share(get('impact_metal'), 1000, 9000) > .6);
  assert.ok(share(get('impact_sand'), 20, 700) > share(get('impact_stone'), 20, 700), 'sand duller than stone');
  assert.ok(share(get('bullet_crack'), 1000, 20000) > .7, 'crack is a snap');
  assert.ok(share(get('flashbang'), 800, 20000) > share(get('explosion'), 800, 20000), 'flash is sharper than HE');
  assert.ok(share(get('ears'), 5000, 6000) > .95 && share(get('smoke_pop'), 1500, 20000) > .4);
  for (const n of ['shell_stone', 'ricochet', 'flesh', 'prop_wood', 'glass_break']) assert.ok(SOUNDS[n].n >= 2);
});

test('propagation: air, walls and contact speed', () => {
  const s = SOUNDS.shot0;
  assert.ok(cutoff(s, 100) > cutoff(s, 1500) && cutoff(s, 1500) > cutoff(s, 4000));
  assert.ok(cutoff(s, 500, 1) < 1000 && cutoff(s, 500, 1) >= 320 && cutoff(s, 500, .3) > cutoff(s, 500, 1));
  const w = SOUNDS.prop_wood;
  assert.equal(contact(w, 0), 0); assert.equal(contact(w, w.v0), 1); assert.ok(contact(w, 1e6) <= 1.35);
  assert.ok(cutoff(w, 0, 0, .3) < cutoff(w, 0));
  assert.ok(Math.abs(4000 / SOUND_SPEED - .296) < .001);
});

test('voices: short, breathy, throat-shaped, falling silent; one player keeps one voice', () => {
  for (const name of ['voice_hurt', 'voice_death']) for (let v = 0; v < SOUNDS[name].n; v++) {
    const d = get(name, v), id = name + v; let e = 0, half = 0; for (const x of d) e += x * x; for (const x of d.slice(0, d.length >> 1)) half += x * x;
    assert.ok(half > .85 * e, id + ' dies away'); assert.ok(d.length / SR < (name === 'voice_hurt' ? .45 : .95), id + ' is short');
    assert.ok(share(d, 200, 4000) > .75, id + ' lives in the formants'); assert.ok(share(d, 4000, 16000) > .001 && share(d, 4000, 16000) < .15, id + ' has breath, not hiss');
  }
  const r = new Set(); for (let i = 0; i < 9; i++) { const k = voiceRate('b' + i); assert.equal(k, voiceRate('b' + i)); assert.ok(k >= .9 && k <= 1.1001); r.add(k); } assert.ok(r.size >= 6, 'bots differ');
  assert.ok(Number.isFinite(voiceRate(undefined)));
});

test('distance turns a bark into a boom', () => {
  assert.equal(farness(0), 0); assert.equal(farness(800), 0); assert.equal(farness(5000), 1); assert.ok(farness(2000) > farness(1200));
  for (let w = 0; w < 5; w++) assert.ok(share(get('far' + w), 1000, 20000) < share(get('shot' + w), 1000, 20000), 'far ' + w + ' lost its highs');
  for (let w = 0; w < 5; w++) assert.ok(SOUNDS['far' + w].prio < SOUNDS.step_stone.prio, 'a boom never steals a footstep');
  for (const n of ['voice_hurt', 'voice_death', 'gear', 'draw', 'scope', 'magout']) assert.ok(SOUNDS[n].cut > 0 && SOUNDS[n].cut <= SOUNDS.step_stone.cut, n + ' must not carry further than a footstep');
});

// Enough of an AudioContext to see what the engine starts, and with which values.
function fakeContext(log) {
  const param = () => { let v = 0; const p = { get value() { return v; }, set value(x) { assert.ok(Number.isFinite(x)); v = x; } }; for (const m of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime']) p[m] = (x, t) => { assert.ok(Number.isFinite(x) && Number.isFinite(t)); v = x; }; p.cancelScheduledValues = () => {}; return p; };
  const node = () => { const n = { connect(o) { n.to = o; n.first ??= o; }, disconnect() {} }; for (const k of ['gain', 'frequency', 'Q', 'threshold', 'knee', 'ratio', 'attack', 'release', 'pan', 'playbackRate', 'positionX', 'positionY', 'positionZ']) n[k] = param(); return n; };
  return class {
    state = 'running'; currentTime = 0; sampleRate = SR; destination = node(); listener = { setPosition() {}, setOrientation() {} };
    constructor() { log.ctx = this; for (const k of ['Gain', 'BiquadFilter', 'DynamicsCompressor', 'WaveShaper', 'Convolver', 'Panner', 'StereoPanner']) this['create' + k] = () => { const n = node(); n.kind = k; return n; }; }
    createBuffer(c, n) { const d = Array.from({ length: c }, () => new Float32Array(n)); return { length: n, getChannelData: i => d[i] }; }
    createBufferSource() { const n = node(); n.start = t => { assert.ok(!(t < 0)); if (n.buffer.length > 1) log.push(n); }; n.stop = () => { n.stopped = true; }; return n; }
    resume() { return Promise.resolve(); }
  };
}

async function engine(log) {
  const keep = globalThis.AudioContext; globalThis.AudioContext = fakeContext(log); let A;
  try { A = createAudio(); } finally { if (keep) globalThis.AudioContext = keep; else delete globalThis.AudioContext; }
  for (let i = 0; i < 1500 && !(A.stats.ready && A.stats.ready === A.stats.total); i++) await new Promise(r => setTimeout(r, 5));
  A.unlock(); A.listener(0, 64, 0, 0, 0); return A;
}

test('engine: one cry per burst, silent head shots, walls, bad numbers', async () => {
  const log = [], A = await engine(log), go = (t, f) => { log.length = 0; log.ctx.currentTime = t; f(); return log.length; };
  assert.equal(go(1, () => { for (let i = 0; i < 6; i++) A.pain('b1', 30, 100, 60, 0); }), 1, 'a spray is one cry'); const cry = log[0];
  assert.equal(go(1.05, () => A.pain('b2', 30, 100, 60, 0)), 0, 'no choir'); assert.equal(go(1.3, () => A.pain('b2', 30, 100, 60, 0)), 1);
  assert.equal(go(1.4, () => A.die('b1', false, 100, 50, 0)), 2, 'thud and last breath'); assert.ok(cry.stopped, 'death ends the cry of pain');
  assert.equal(go(3, () => A.die('b3', true, 100, 50, 0)), 1, 'head shot: thud only'); assert.equal(go(4, () => A.pain('b4', 30, 1300, 60, 0)), 0, 'out of earshot');
  go(5, () => { for (const bad of [NaN, undefined, Infinity, -1]) { A.pain('x', bad, 0, 0, 0); A.pain('y', 9, NaN, 0, 0); A.die(undefined, false, bad === -1 ? NaN : bad, 0, 0); A.shot(0, NaN, 0, 0, false); A.step(4, NaN, 0, 0, false); A.land(NaN, 0, 0, false, bad); } });      // must not throw or set a parameter to NaN
  assert.equal(go(7, () => A.shot(0, 500, 60, 0, false)), 1); assert.equal(go(8, () => A.shot(0, 2500, 60, 0, false)), 2, 'near and far layer'); assert.equal(go(9, () => A.shot(0, 0, 0, 0, true)), 1);
  const cut = () => log[0].to.to.frequency.value; go(10, () => A.jump(300, 0, 0, false)); const open = cut(); A.setOccluder(() => .75); go(11, () => A.jump(300, 0, 0, false)); assert.ok(cut() < open / 3, 'a wall muffles'); A.setOccluder(() => NaN); go(12, () => A.jump(300, 0, 0, false)); A.setOccluder(null);
  const e = { alive: true, x: 100, y: 0, z: 0, weapon: 0, reloading: false, scoped: false };
  assert.equal(go(13, () => A.handling(e, 0, false, false)), 0); assert.equal(go(14, () => A.handling(e, 0, true, false)), 0, 'the game plays a magazine reload, part by part'); assert.equal(go(14.5, () => A.handling({ ...e, weapon: W.NOVA }, W.NOVA, true, false)), 1); assert.equal(go(15, () => A.handling(e, 2, false, false)), 1); assert.equal(go(16, () => A.handling({ ...e, alive: false }, 2, true, true)), 0);
});

const rms = (x, a = 0, b = x.length) => { let e = 0; for (let i = a; i < b; i++) e += x[i] * x[i]; return Math.sqrt(e / (b - a)); }, dB = x => 20 * Math.log10(x);
test('levels in order: AWP, Nova, the rifles, the pistols, and the USP well below everything', () => {
  const level = w => dB(SOUNDS['shot' + w].g * rms(get('shot' + w), 0, SR * .1)), L = Object.fromEntries(GUN_IDS.map(w => [w, level(w)]));
  for (const w of GUN_IDS) { if (w !== W.AWP) assert.ok(L[W.AWP] > L[w] + 1.5, 'AWP over ' + w); if (w !== W.AWP && w !== W.NOVA) assert.ok(L[W.NOVA] > L[w], 'Nova over ' + w); if (w !== W.USP) assert.ok(L[w] > L[W.USP] + 5, 'USP under ' + w); }
  for (const n of ['magin', 'bolt', 'rack', 'pin', 'draw', 'pump']) assert.ok(dB(SOUNDS[n].g * rms(get(n), 0, SR * .3)) < L[W.AK] - 5, n + ' is no gunshot');
});

const power = (x, lo, hi, sr) => band(x, lo, hi, sr) / x.length / (1 << Math.ceil(Math.log2(x.length)));     // per sample, whatever the length
test('a running enemy at 900 units stands clear of the wind, at the frequencies that tell where he is', () => {
  const wind = get('wind'), W8 = 8000, air = .05 * Math.sqrt(power(wind, 300, 3000, W8));
  for (const n of ['step_sand', 'step_stone', 'step_wood', 'step_metal']) for (let v = 0; v < 4; v++) {
    const x = get(n, v).slice(0, SR * .1), s = SOUNDS[n].g * audibility(SOUNDS[n], 900) * Math.sqrt(power(x, 300, 3000)); assert.ok(dB(s / air) > 12, `${n}#${v} ${dB(s / air).toFixed(1)} dB over the wind`);
  }
  assert.equal(hush(60), 1); assert.equal(hush(400), 0); assert.ok(wetness(SOUNDS.step_stone, 900) > 1.5 * wetness(SOUNDS.step_stone, 100), 'more echo from afar');
});

test('engine: enemy steps go round the limiter, are duller behind you, and no two shots of a burst are alike', async () => {
  const log = [], A = await engine(log), via = n => { const k = []; for (let i = 0; n && i < 12; i++, n = n.first) k.push(n.kind); return k.join(' '); }, limited = n => via(n).includes('DynamicsCompressor');
  const go = (t, f) => { log.length = 0; log.ctx.currentTime = t; f(); return log[0]; };
  assert.ok(limited(go(1, () => A.shot(0, 0, 0, 0, true)))); assert.ok(!limited(go(2, () => A.step(4, 300, 0, 0, false)))); assert.ok(limited(go(3, () => A.step(4, 0, 0, 0, true))));
  assert.ok(!limited(go(3.5, () => A.play('headshot', { x: 300, y: 60, z: 0, near: true }))), 'your own hits stay past it too');
  const cut = z => go(4 - z / 1e3, () => A.step(4, 0, 0, z, false)).to.to.frequency.value; const ahead = cut(-400), behind = cut(400); assert.ok(behind < .6 * ahead && behind > 2000, `${ahead} ${behind}`);
  const loud = n => n.to.gain.value; const run = loud(go(6, () => A.step(4, 150, 0, 0, false, true))), walk = loud(go(7, () => A.step(4, 150, 0, 0, false, false))); assert.ok(walk < .25 * run); assert.equal(go(8, () => A.step(4, 400, 0, 0, false, false)), undefined, 'a walk is silent from 400');
  const shots = []; for (let i = 0; i < 12; i++) { const n = go(10 + i * .1, () => A.shot(0, 0, 0, 0, true)); shots.push([n.buffer, n.playbackRate.value, loud(n)]); }
  for (let i = 1; i < 12; i++) assert.ok(shots[i][0] !== shots[i - 1][0] && shots[i][1] !== shots[i - 1][1] && shots[i][2] !== shots[i - 1][2]); assert.ok(new Set(shots.map(s => s[0])).size >= 3);
  A.ambient(false);
});

test('a reload is heard part by part, and stops when the reload does', async () => {
  for (const w of GUN_IDS) if (!WEAPONS[w].shells) { const s = WEAPONS[w].reload, q = reloadCues(w, s); assert.ok(q.out >= 0 && q.out < q.in && q.in < q.bolt && q.bolt < s && SOUNDS[q.name], WEAPONS[w].name); }
  const { Game } = await import('../public/js/game.js'), heard = [], g = { time: 0, eyes: null, A: { play: n => heard.push(n) }, cues: Game.prototype.cues, cue: Game.prototype.cue }, e = { x: 0, y: 0, z: 0, reloading: true };
  g.cue(e, W.GLOCK, 2.2); for (; g.time < 2.2; g.time += 1 / 60) g.cues(e); assert.deepEqual(heard, ['magout', 'magin', 'rack']);
  heard.length = 0; g.cue(e, W.AK, 2.4); for (; g.time < 6; g.time += 1 / 60) { if (g.time > 3) e.reloading = false; g.cues(e); } assert.deepEqual(heard, ['magout']);
});
