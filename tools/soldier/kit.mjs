// Dresses the body for the game and writes public/js/models/soldier-data.js. Usage: node tools/soldier/kit.mjs
// The body, rig and first-person hands come from base-data.js (bake.mjs); no outside files are needed. Cloth is
// refolded, and helmet, armour, pouches, pads and boots are draped over it. Look at the result with view.html.
import { writeFileSync } from 'node:fs';
import { HEADER as BASE, DATA } from './base-data.js';
import { MeshBuilder } from '../../public/js/models/mesh.js';
import { unpack } from '../../public/js/models/soldier.js';
import { at, add, sub, dot, len, unit, cross, clamp, mix, smoothstep, noise, normals, relax, blurField, subdivide, compact, caster, drape, nets, crease } from './geo.mjs';
import { levels, encode } from './pack.mjs';

const SLOTS = [...BASE.slots, 'shirt2', 'pants2', 'liner'], S = Object.fromEntries(SLOTS.map((n, i) => [n, i]));
const rig = BASE.bones.map(b => ({ ...b, x: b.m.slice(0, 3), y: b.m.slice(3, 6), z: b.m.slice(6, 9), p: b.m.slice(9) }));
const boneId = Object.fromEntries(rig.map((b, i) => [b.name, i])), joint = n => rig[boneId[n]].p, rigid = name => new Map([[boneId[name], 1]]);
const share = (map, re) => { let s = 0, t = 0; for (const [b, w] of map) { t += w; if (re.test(rig[b].name)) s += w; } return t ? s / t : 0; };
const ARM = /^(upperArm|foreArm|twist|hand)/, LEG = /^(thigh|shin)/, TAU = Math.PI * 2, flip = p => [-p[0], p[1], p[2]];

// ---- The bare body: surfaces of the base mesh, welded ---------------------------------------------------------
const bytes = Buffer.from(DATA, 'base64'), src = unpack(BASE.lods[0], new Uint8Array(bytes));
/** Connected surfaces made of the given slots with at least `least` triangles. */
function surface(slots, least) {
  const want = slots.map(n => S[n]), ids = new Map(), pos = [], idx = [], w = [], slot = [], up = [], find = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  const id = i => { const p = at(src.position, i), k = p.map(v => v.toFixed(3)).join(); if (!ids.has(k)) { ids.set(k, w.length); up.push(w.length); pos.push(...p); slot.push(src.slot[i]); const m = new Map(); for (let j = 0; j < 4; j++) if (src.weights[i * 4 + j]) m.set(src.joints[i * 4 + j], (m.get(src.joints[i * 4 + j]) || 0) + src.weights[i * 4 + j] / 255); w.push(m); } return ids.get(k); };
  for (let t = 0; t < src.index.length; t += 3) { if (!want.includes(src.slot[src.index[t]])) continue; const f = [0, 1, 2].map(k => id(src.index[t + k])); if (new Set(f).size < 3) continue; idx.push(...f); up[find(f[0])] = find(f[1]); up[find(f[2])] = find(f[1]); }
  const size = new Map(); for (let t = 0; t < idx.length; t += 3) { const r = find(idx[t]); size.set(r, (size.get(r) || 0) + 1); }
  const keep = []; for (let t = 0; t < idx.length; t += 3) if (size.get(find(idx[t])) >= least) keep.push(idx[t], idx[t + 1], idx[t + 2]);
  const c = compact(pos, keep); return [c.part, c.from.map(i => w[i]), c.from.map(i => slot[i])];
}
let [cloth, clothW] = surface(['shirt', 'pants'], 1000), [head, headW] = surface(['skin', 'mask'], 300);
const [gloves, gloveW, gloveS] = surface(['glove', 'glovePad'], 300);
const skin = [[cloth, clothW], [head, headW], [gloves, gloveW]].flatMap(([p, w]) => w.map((m, i) => [at(p.pos, i), m]));
function weightAt(p) { let best = null, bd = Infinity; for (const [q, m] of skin) { const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2; if (d < bd) { bd = d; best = m; } } return best; }

/** Armour moves with the rib cage, its lower edge with the belly. */
const torsoW = p => { const t = smoothstep(41, 49, p[1]); return new Map([[boneId.spine, 1 - t], [boneId.chest, t]]); };
const plateW = rigid('chest');

// ---- Vertex pool ----------------------------------------------------------------------------------------------
// far: the last level of detail that shows the part (0 near, 1 middle, 2 far).
const pool = [];
function put(part, slot, weights, { angle = 0.9, tag = 'gear', edge = null, far = 2, face = null } = {}) {
  let c = crease(part, angle); const fixed = weights instanceof Map ? weights : null;
  if (face) { // the slot goes by triangle, so two materials meet in a clean line
    const o = { pos: [], nor: [], idx: [], from: [] }, seen = new Map(), slots = []; slot = null;
    for (let t = 0; t < c.idx.length; t += 3) { const f = c.idx.slice(t, t + 3), m = [0, 1, 2].map(a => (c.pos[f[0] * 3 + a] + c.pos[f[1] * 3 + a] + c.pos[f[2] * 3 + a]) / 3), k = face(m); for (const i of f) { const id = i * 64 + k; if (!seen.has(id)) { seen.set(id, slots.length); slots.push(k); o.from.push(c.from[i]); o.pos.push(...at(c.pos, i)); o.nor.push(...at(c.nor, i)); } o.idx.push(seen.get(id)); } }
    c = o; slot = slots;
  }
  pool.push({ ...c, slot: Array.isArray(slot) ? slot : c.from.map(i => (typeof slot === 'function' ? slot(at(part.pos, i), i) : slot)), w: c.from.map((i, k) => fixed || (typeof weights === 'function' ? weights(at(c.pos, k)) : weights ? weights[i] : weightAt(at(c.pos, k)))), edge: c.from.map(i => (edge ? edge[i] : 1)), tag, far });
}
/** Runs fn with a MeshBuilder; b.slot(name, edge) picks the palette entry and how bright worn edges are. */
function build(weights, fn, { tag = 'gear', far = 2 } = {}) {
  const b = new MeshBuilder(), paint = b.paint.bind(b); b.slot = (name, edge = 1.25) => paint(0x808080, S[name], edge); fn(b);
  const w = Array.from({ length: b.pos.length / 3 }, (_, i) => (typeof weights === 'function' ? weights(at(b.pos, i)) : weights || weightAt(at(b.pos, i))));
  pool.push({ pos: b.pos, nor: b.nor, idx: b.idx, slot: b.gls.slice(), w, edge: b.col.filter((_, i) => i % 3 === 0).map(v => v / 0.21586), tag, far });
}
const swapSide = m => new Map([...m].map(([b, w]) => { const n = rig[b].name, s = n.slice(-1), o = s === 'L' ? boneId[n.slice(0, -1) + 'R'] : s === 'R' ? boneId[n.slice(0, -1) + 'L'] : undefined; return [o ?? b, w]; }));
/** Mirrors everything added by fn to the right side. */
function both(fn) {
  const from = pool.length; fn();
  for (const p of pool.slice(from)) {
    const idx = []; for (let t = 0; t < p.idx.length; t += 3) idx.push(p.idx[t], p.idx[t + 2], p.idx[t + 1]);
    pool.push({ ...p, pos: p.pos.map((v, i) => (i % 3 ? v : -v)), nor: p.nor.map((v, i) => (i % 3 ? v : -v)), idx, slot: p.slot.slice(), w: p.w.map(swapSide), edge: p.edge.slice() });
  }
}
/** Darkens hollows and lifts ridges by the bend of the surface, so folds read at any light. */
function cavity(part, depth, lo = 0.72, hi = 1.12) {
  const n = normals(part), links = Array.from({ length: part.pos.length / 3 }, () => []), out = [];
  for (let t = 0; t < part.idx.length; t += 3) for (let k = 0; k < 3; k++) links[part.idx[t + k]].push(part.idx[t + (k + 1) % 3], part.idx[t + (k + 2) % 3]);
  links.forEach((l, i) => { const p = at(part.pos, i); let h = 0; for (const j of l) h += dot(sub(at(part.pos, j), p), at(n, i)); out.push(l.length ? h / l.length : 0); });
  blurField(part, out, 2); return out.map(h => clamp(1 - h * depth, lo, hi));
}

// ---- Clothing -------------------------------------------------------------------------------------------------
const segment = (p, a, b) => { const d = sub(b, a), t = clamp(dot(sub(p, a), d) / dot(d, d), -0.2, 1.2), q = add(a, d, t); return { t, dist: len(sub(p, q)), l: len(d), out: unit(sub(p, q)) }; };
const ridge = (s, width) => ((Math.sin(s / width * TAU) + 1) / 2) ** 1.7 * 2 - 0.75; // broad valleys, rounded ridges
const patchy = (p, seed) => smoothstep(-0.35, 0.5, noise(p[0] * 0.21 + seed, p[1] * 0.21, p[2] * 0.21 - seed)); // folds come and go
/** How far the cloth stands off its old surface, inches: slack where it hangs, folds where the joints gather it. */
function hang(p, w) {
  const s = p[0] < 0 ? 'L' : 'R', y = p[1], arm = share(w, ARM), leg = share(w, LEG), n = noise(p[0] * 0.24, y * 0.24, p[2] * 0.24 + 5) * 2.4;
  let f = 0.05;
  if (arm > 0.3) {
    const sh = joint('upperArm' + s), el = joint('foreArm' + s), wr = joint('hand' + s), u = segment(p, sh, el), v = segment(p, el, wr), up = u.dist < v.dist, along = up ? (u.t - 1) * u.l : v.t * v.l, o = up ? u.out : v.out;
    const elbow = Math.exp(-((along / 3) ** 2)), ends = smoothstep(9.8, 7.6, along), under = clamp(-o[1], 0, 1), around = Math.atan2(o[1], o[2]);
    f += arm * ends * (0.12 + 0.3 * under * smoothstep(-8, -3, along) // sleeve sags below the arm
      + elbow * 0.24 * ridge(along + o[2] * 0.5 + n * 0.6, 1.9) + (1 - elbow) * 0.17 * patchy(p, 3) * ridge(along + around * 0.9 + n, 3.3) + smoothstep(4.5, 7, along) * 0.13 * ridge(along + n * 0.5, 1.5));
  }
  if (leg > 0.3) {
    const kn = joint('shin' + s), hip = joint('thigh' + s), an = joint('foot' + s), up = y > kn[1], o = (up ? segment(p, hip, kn) : segment(p, kn, an)).out, along = y - kn[1], side = o[0] * Math.sign(p[0]), back = clamp(o[2], 0, 1), around = Math.atan2(o[0] * Math.sign(p[0]), -o[2]);
    const knee = Math.exp(-((along / 3.4) ** 2)), blouse = smoothstep(17, 11.5, y) * smoothstep(8.4, 10.2, y), low = smoothstep(18.5, 13, y);
    f += leg * (0.1 + 0.16 * smoothstep(34, 28, y) + blouse * 0.42 - 0.3 * smoothstep(9.6, 8.2, y) // full over the calf, gathered into the boot
      + knee * (0.03 + 0.28 * back) * ridge(along + n * 0.5, 2.1) - 0.42 * Math.exp(-(((along + 0.4) / 3.2) ** 4)) * clamp(-o[2], 0, 1) + (1 - knee) * (1 - low) * 0.2 * patchy(p, 11) * ridge(along * 0.75 + around * 1.5 + n * 1.2, 4.3) + low * 0.26 * ridge(y + side * 0.6 + n * 0.8, 2.5)
      + Math.exp(-(((y - 35) / 2.6) ** 2)) * clamp(-o[2], 0, 1) * 0.2 * ridge(y - Math.abs(p[0]) * 0.9 + n * 0.4, 2.2)); // creases from the hip joint
  }
  const torso = 1 - Math.max(arm, leg);
  if (torso > 0.3) {
    const flank = smoothstep(4, 7, Math.abs(p[0]));
    f += torso * (0.08 + 0.3 * smoothstep(43.5, 41, y) * smoothstep(39.6, 40.6, y) + flank * (0.16 + 0.15 * ridge(y + n * 0.9, 2.7)) * smoothstep(57, 53, y) + (1 - flank) * 0.12 * patchy(p, 7) * ridge(y * 0.8 + Math.abs(p[0]) * 0.7 + n, 3.4));
  }
  const pit = Math.hypot(Math.abs(p[0]) - 7.6, y - 53.2); // tension running to the armpit
  return f + Math.exp(-((pit / 3.4) ** 2)) * 0.2 * ridge(Math.atan2(y - 53.2, Math.abs(p[0]) - 7.6) * 3 + n * 0.3, 1.5);
}
/** Closes the gaps the bake left under its own equipment with a stretched skin; returns which vertices are new. */
function patch(part, w, keepOpen) {
  const next = new Map(), edge = new Set(), fresh = new Uint8Array(part.pos.length / 3 + 400), E = (a, b) => a * 1e6 + b;
  for (let t = 0; t < part.idx.length; t += 3) for (let k = 0; k < 3; k++) edge.add(E(part.idx[t + k], part.idx[t + (k + 1) % 3]));
  for (const e of edge) { const a = Math.floor(e / 1e6), b = e % 1e6; if (!edge.has(E(b, a))) next.set(b, a); }
  while (next.size) {
    const loop = []; let i = next.keys().next().value; while (next.has(i)) { loop.push(i); const j = next.get(i); next.delete(i); i = j; }
    const m = [0, 1, 2].map(a => loop.reduce((s, v) => s + part.pos[v * 3 + a], 0) / loop.length); if (loop.length < 3 || keepOpen(m)) continue;
    let ring = loop; // rings shrinking to the middle
    for (const k of [0.7, 0.35]) { const inner = ring.map((v, n) => { const o = loop[n], id = part.pos.length / 3; for (let a = 0; a < 3; a++) part.pos.push(mix(m[a], part.pos[o * 3 + a], k)); w.push(w[o]); fresh[id] = 1; return id; }); ring.forEach((v, n) => { const q = (n + 1) % ring.length; part.idx.push(v, ring[q], inner[q], v, inner[q], inner[n]); }); ring = inner; }
    const c = part.pos.length / 3; part.pos.push(...m); w.push(w[loop[0]]); fresh[c] = 1; ring.forEach((v, n) => part.idx.push(v, ring[(n + 1) % ring.length], c));
  }
  part.links = null; return fresh;
}
{ const fresh = patch(cloth, clothW, m => Math.abs(m[0]) > 17 || m[1] < 10 || m[1] > 58.4); relax(cloth, 60, i => fresh[i], true); }
relax(cloth, 2); [cloth, clothW] = subdivide(cloth, [clothW]); relax(cloth, 6);
{
  const n = normals(cloth), f = clothW.map((w, i) => hang(at(cloth.pos, i), w)); blurField(cloth, f, 1);
  for (let i = 0; i < f.length; i++) for (let k = 0; k < 3; k++) cloth.pos[i * 3 + k] += n[i * 3 + k] * f[i];
  relax(cloth, 1);
}
const waist = 39.6, blotch = (p, k) => noise(p[0] * 0.3 + k, p[1] * 0.2, p[2] * 0.3 - k) + 0.5 * noise(p[0] * 0.75, p[1] * 0.55 + k, p[2] * 0.75);
const isPants = p => p[1] < waist && Math.abs(p[0]) < 12.5;
/** Printed cloth: two close tones in broad patches. */
const print = p => (isPants(p) ? (blotch(p, 4) > 0.12 ? S.pants2 : S.pants) : blotch(p, 9) > 0.12 ? S.shirt2 : S.shirt);
/** Use: dusty knees and shins, sweat under the arms and down the spine, sun-bleached shoulders. */
const worn = p => 1 + 0.1 * smoothstep(55, 59, p[1]) - 0.16 * Math.exp(-((Math.hypot(Math.abs(p[0]) - 7.8, p[1] - 51.5) / 2.6) ** 2)) + 0.12 * Math.exp(-(((p[1] - 19.5) / 3.2) ** 2)) * smoothstep(0, -3, p[2]) * (isPants(p) ? 1 : 0);
{ const c = cavity(cloth, 1.5); put(cloth, print, clothW, { angle: 4, tag: 'cloth', edge: c.map((v, i) => v * worn(at(cloth.pos, i))) }); }
const cutOut = keep => compact(cloth.pos, cloth.idx.filter((_, i, a) => { const t = i - i % 3; return [0, 1, 2].every(k => keep(at(cloth.pos, a[t + k]), a[t + k])); })).part, sub3 = keep => caster(cutOut(keep));
const torsoPart = cutOut((p, i) => share(clothW[i], ARM) < 0.5), torsoOnly = caster(torsoPart);

// ---- Head: balaclava rolled down off the face ----------------------------------------------------------------
const HC = [0, 66.1, -1.95], headBone = rigid('head'), eyeY = 66.1;
const headHit = caster(head), chest = joint('chest');
[head, headW] = subdivide(head, [headW]); relax(head, 3); [head, headW] = subdivide(head, [headW]); relax(head, 2);
const maskLine = p => 63.5 + 1.0 * smoothstep(1.2, 3.4, Math.abs(p[0])); // over the nose tip, up to the ears
for (let i = 0; i < headW.length; i++) { const p = at(head.pos, i), d = maskLine(p) - p[1]; if (Math.abs(d) < 0.1 && p[2] < -1.5) head.pos[i * 3 + 1] += d; } // the edge of the knit
put(head, null, headW, { face: p => (p[1] > maskLine(p) && p[2] < -1.5 ? S.skin : S.mask), angle: 4, tag: 'head', edge: cavity(head, 1.2, 0.8, 1.08) });

// ---- Gloves and cuffs ------------------------------------------------------------------------------------------
put(gloves, (_, i) => gloveS[i], gloveW, { angle: 4, tag: 'hand', edge: cavity(gloves, 2.2, 0.7, 1.15) });
both(() => {
  const h = joint('handL'), { x, y, z } = rig[boneId.foreArmL], ring = (a, b) => (u, v) => { const t = u * TAU, d = add(add([0, 0, 0], x, Math.cos(t)), z, Math.sin(t)); return { o: add(add(h, y, mix(a, b, v)), d, 4.5), d: d.map(c => -c) }; };
  put(drape(caster(cutOut(p => p[0] < -12)), 16, 5, ring(0.55, 2.3), { closed: true, offset: (u, v) => 0.18 + 0.06 * Math.sin(v * 7), thick: 0.3, blur: 1 }), S.shirt, null); // buttoned cuff over the ragged end of the sleeve
  const hb = rig[boneId.handL], hr = (u, v) => { const t = u * TAU, d = add(add([0, 0, 0], hb.x, Math.cos(t)), hb.z, Math.sin(t)); return { o: add(add(h, hb.y, mix(-1.15, -0.15, v)), d, 4), d: d.map(c => -c) }; };
  put(drape(caster(gloves), 14, 4, hr, { closed: true, offset: 0.12, thick: 0.15, blur: 3 }), S.webbing, rigid('handL'), { far: 1 });
  const guard = (u, v) => { const o = add(add(add(h, hb.y, -mix(2.4, 3.9, v)), hb.x, mix(-1.35, 1.35, u)), hb.z, 3); return { o, d: hb.z.map(c => -c) }; };
  put(drape(caster(gloves), 9, 5, guard, { offset: (u, v) => 0.18 + 0.1 * Math.abs(Math.cos(u * Math.PI * 4)) * Math.sin(Math.PI * v), thick: 0.2, blur: 1 }), S.pad, rigid('handL'), { far: 0 });
});

// ---- Boots: implicit surface round the leg, sole cut to its footprint -------------------------------------------
both(() => {
  const a = joint('footL'), k = joint('shinL'), X = a[0], Z = a[2], shaftX = y => X + (k[0] - X) * clamp((y - 2.9) / (k[1] - 2.9), 0, 1), shaftZ = y => Z + (k[2] - Z) * clamp((y - 2.9) / (k[1] - 2.9), 0, 1);
  const cap = (p, a, b, ra, rb) => { const d = sub(b, a), t = clamp(dot(sub(p, a), d) / dot(d, d), 0, 1); return len(sub(p, add(a, d, t))) - mix(ra, rb, t); };
  const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k / 4; };
  const upper = (x, y, z) => {
    const f = Z - z, q = [x - X, y, f];
    let d = cap(q, [0, 1.6, -1.5], [0, 2.6, -0.7], 1.72, 1.8); // heel counter
    d = smin(d, cap(q, [0, 3.4, 0.6], [0.05, 1.6, 4.4], 1.85, 1.5), 1.3); // instep
    d = smin(d, cap(q, [-0.72, 1.05, 4.4], [0.68, 1.05, 5.0], 1.24, 1.27), 1.1); // ball
    d = smin(d, cap(q, [-0.28, 1.0, 5.9], [0.42, 1.0, 6.1], 1.24, 1.26), 1.0); // toe cap
    d = smin(d, cap([(x - shaftX(y)) * 1.06, y, z - shaftZ(y)], [0, 3.2, 0.3], [0, 11.5, 0.2], 1.95, 2.55), 1.4); // shaft
    d += 0.1 * smoothstep(0.35, 0, Math.abs(f - 4.9 - 0.25 * Math.abs(q[0]))) * smoothstep(1.2, 1.8, y); // seam behind the toe cap
    d -= 0.07 * ridge(y + f * 0.7, 1.35) * Math.exp(-(((y - 4.7) / 1.5) ** 2)); // creases where the ankle bends
    d -= 0.14 * smoothstep(9.3, 9.6, y); // padded collar
    return Math.max(d, 0.05 - y, y - 10.6);
  };
  const boot = nets(upper, [X - 3.4, -0.6, Z - 8.6], [X + 4.2, 11.2, Z + 4], 0.3), n = boot.pos.length / 3;
  const w = p => { const t = smoothstep(2.6, 5.4, p[1]); return new Map([[boneId.footL, 1 - t], [boneId.shinL, t]]); };
  const scuff = cavity(boot, 1.6, 0.75, 1.1), foot = rigid('footL');
  put(boot, S.boot, Array.from({ length: n }, (_, i) => w(at(boot.pos, i))), { angle: 4, tag: 'boot', edge: scuff.map((v, i) => { const p = at(boot.pos, i); return v * (1 + 0.3 * smoothstep(Z - 5.4, Z - 7.2, p[2]) * smoothstep(2.6, 1, p[1])); }) }); // toes scuffed pale
  // Sole: half widths measured on the boot itself.
  const stations = [-3.05, -2.4, -1, 0.8, 2.6, 4.2, 5.6, 6.6, 7.25], width = (f, s) => { let m = 0; for (let y = 0.5; y < 1.9; y += 0.2) for (let x = 0; x < 3; x += 0.04) if (upper(X + s * x, y, Z - f) < 0) m = Math.max(m, x); return Math.max(m, 0.55) + 0.12; };
  const line = [...stations.map(f => [-width(f, -1), f]), ...stations.toReversed().map(f => [width(f, 1), f])];
  build(foot, b => b.at(X, 0, Z, 0, 0, 0, () => {
    b.slot('sole', 1.35); b.extrude(line, -0.42, 0.62, 0.12, 'y', 0.9);
  }), { tag: 'sole' });
  build(foot, b => b.at(X, 0, Z, 0, 0, 0, () => { // heel and tread
    b.slot('sole', 1.35); b.extrude(line.filter(p => p[1] < 0.9).map(([x, f]) => [x * 0.95, f]), -0.85, -0.38, 0.06, 'y'); b.extrude(line.filter(p => p[1] > 2.5).map(([x, f]) => [x * 0.95, f]), -0.8, -0.38, 0.06, 'y');
  }), { tag: 'sole', far: 0 });
  const hit = caster(boot), on = y0 => { const d = y0 > 4.8 ? [0, 0, 1] : unit([0, -0.75, 0.66]), o = y0 > 4.8 ? [shaftX(y0), y0, Z - 9] : [X, y0 + 6, Z - 2.0 - (4.8 - y0) * 1.45 - 5.3]; return add(o, d, (hit.hit(o, d) ?? 9) - 0.03); };
  const eyelets = [9.7, 8.5, 7.4, 6.3, 5.3, 4.3, 3.4].map(on);
  build(w, b => {
    b.slot('boot', 0.8); for (const s of [-1, 1]) b.tube(eyelets.map(p => [p[0] + s * 0.75, p[1], p[2] + 0.13, 0.2]), 5, { flat: 0.7 });
    b.slot('lace', 1); eyelets.forEach((p, i) => { if (i < eyelets.length - 1) for (const s of [-1, 1]) b.tube([[p[0] - s * 0.75, p[1], p[2], 0.1], [p[0] + s * 0.75, eyelets[i + 1][1], eyelets[i + 1][2], 0.1]], 3, { round: false }); });
  }, { tag: 'lace', far: 0 });
});

// ---- Armour ---------------------------------------------------------------------------------------------------
const round = (a0, a1, y0, y1, cz = -0.9) => (u, v) => { const a = mix(a0, a1, u), d = [Math.sin(a), 0, -Math.cos(a)]; return { o: [d[0] * 20, mix(y0, y1, v), cz + d[2] * 20], d: [-d[0], 0, -d[2]] }; };
const wear = opts => ({ thick: 0.3, blur: 8, ...opts });
// Collar of the shirt, and the balaclava bunched below the jaw.
const neckRing = (y0, y1, back = 0) => (u, v) => { const a = u * TAU, d = [Math.sin(a), 0, -Math.cos(a)], y = mix(y0, y1, v) + back * (1 - Math.cos(a)) / 2, cz = mix(-0.5, -1.7, smoothstep(58, 63, y)); return { o: [d[0] * 9, y, cz + d[2] * 9], d: d.map(c => -c) }; };
const neckW = p => { const t = smoothstep(59, 63, p[1]); return new Map([[boneId.chest, 1 - t], [boneId.neck, t]]); };
{
  const g = drape(headHit, 22, 7, neckRing(59, 61.9, 1.1), { closed: true, offset: (u, v) => 0.28 + 0.16 * Math.sin(v * 9 + Math.sin(u * TAU * 2) * 1.2), thick: 0.3, blur: 4 }); put(g, S.mask, Array.from({ length: g.pos.length / 3 }, (_, i) => neckW(at(g.pos, i))), { tag: 'head', edge: cavity(g, 2, 0.7, 1.1) });
  const c = drape(headHit, 22, 5, neckRing(58.6, 60.6, 0.9), { closed: true, offset: (u, v) => 0.95 - 0.15 * v, thick: 0.35, blur: 10 }); put(c, S.shirt, Array.from({ length: c.pos.length / 3 }, (_, i) => neckW(add(at(c.pos, i), [0, -0.8, 0]))), { tag: 'gear' });
}
put(drape(torsoOnly, 30, 6, round(0, TAU, 41.9, 48.6), wear({ closed: true, offset: 0.55, blur: 16 })), S.vest, torsoW); // cummerbund
const plate = (side, w0, y0, y1) => (u, v) => { const y = mix(y0, y1, v), half = w0 * mix(1, 0.7, smoothstep(0.6, 1, v)) * mix(0.93, 1, smoothstep(0, 0.12, v)); return { o: [mix(-half, half, u), y, side * 20], d: [0, 0, -side] }; };
put(drape(torsoOnly, 12, 13, plate(-1, 6.3, 42.0, 56.0), wear({ offset: 1.0, thick: 1.1, blur: 40, bevel: 0.4 })), S.vest, plateW);
put(drape(torsoOnly, 12, 13, plate(1, 6.3, 42.2, 57.4), wear({ offset: 1.0, thick: 1.1, blur: 40, bevel: 0.4 })), S.vest, plateW);
const vestHit = caster(torsoPart, ...pool.filter(p => p.tag === 'gear' && p.slot[0] === S.vest));
both(() => { // padded shoulder straps, buckled in front
  put(drape(caster(cloth), 6, 13, (u, v) => { const a = mix(-1.2, 1.3, v), c = [-mix(2.7, 5.7, u), 52.4, -0.9], d = [0, Math.cos(a), Math.sin(a)]; return { o: add(c, d, 20), d: d.map(q => -q) }; }, wear({ offset: (u, v) => 0.62 + 0.22 * Math.sin(Math.PI * v) * Math.sin(Math.PI * u), thick: 0.55 })), S.vest, plateW);
});
const strip = (map, slot, opts = {}) => put(drape(vestHit, opts.nu || 7, opts.nv || 3, map, { thick: 0.14, offset: 0.1, blur: 3, bevel: 0.4, ...opts }), S[slot], plateW, { tag: slot === 'accent' ? 'mark' : 'gear', far: opts.far ?? 0 });
const row = (y, half, side) => strip((u, v) => ({ o: [mix(-half, half, u), y + v * 0.8, side * 20], d: [0, 0, -side] }), 'webbing');
for (const y of [49.6, 51.0]) row(y, 5.3, -1);
for (const y of [43.4, 45.0, 46.6, 48.2, 49.8, 51.4]) row(y, 5.6, 1);
both(() => { for (const y of [42.9, 44.6, 46.3]) strip(round(-2.35, -0.95, y, y + 0.8), 'webbing', { nu: 8, far: 0 }); });
strip((u, v) => ({ o: [mix(-3, 3, u), mix(54.9, 56.6, v), 20], d: [0, 0, -1] }), 'accent', { nv: 4, offset: 0.16, far: 2 });
strip((u, v) => ({ o: [mix(-1.7, 1.9, u), mix(53.9, 55.2, v), -20], d: [0, 0, 1] }), 'accent', { nv: 4, offset: 0.16, far: 2 });

/** Frame at the vest surface: x right, y up, z outward. */
const mount = (angle, y, fn, { bone = null, tilt = 0, roll = 0, far = 2 } = {}) => {
  const d = [Math.sin(angle), 0, -Math.cos(angle)], o = [d[0] * 20, y, -0.9 + d[2] * 20], h = vestHit.hit(o, d.map(v => -v)), p = add(o, d, -h);
  build(bone ? rigid(bone) : plateW, b => b.at(p[0], p[1], p[2], tilt, Math.PI - angle, roll, () => fn(b)), { far });
};
const front = (x, y, fn, roll = 0, far = 2) => { const o = [x, y, -20], h = vestHit.hit(o, [0, 0, 1]); build(plateW, b => b.at(x, y, -20 + h, 0, Math.PI, roll, () => fn(b)), { far }); };
/** Sewn pouch: bulging body, flap with a lip, binding and pull tab. */
const pouch = (b, w, h, d, flap = 0.34) => {
  b.slot('pouch', 1.12);
  b.trunk([[-h / 2, w / 2 - 0.22, d / 2 - 0.16, d / 2], [-h / 2 + 0.2, w / 2 - 0.03, d / 2, d / 2], [-h * 0.12, w / 2 + 0.08, d / 2 + 0.12, d / 2 + 0.08], [h * 0.25, w / 2 + 0.03, d / 2 + 0.05, d / 2 + 0.03], [h / 2, w / 2 - 0.1, d / 2 - 0.06, d / 2]], 14, 0.72);
  if (!flap) return;
  const y = h / 2 - h * flap;
  b.trunk([[y, w / 2 + 0.12, d / 2 + 0.16, d / 2 + 0.09], [y + 0.1, w / 2 + 0.17, d / 2 + 0.2, d / 2 + 0.09], [h / 2 - 0.05, w / 2 + 0.12, d / 2 + 0.13, d / 2 + 0.04], [h / 2 + 0.14, w / 2 - 0.12, d / 2 - 0.12, d / 2 - 0.04]], 14, 0.72);
  b.slot('webbing', 1.05); b.box(0, y + h * flap * 0.2, d + 0.24, Math.min(0.9, w * 0.3), h * flap * 1.3, 0.1, 0.03);
};
[[-3.65, 45.4, 0.02, 0.1], [0, 45.5, -0.015, -0.12], [3.65, 45.35, -0.03, 0.05]].forEach(([x, y, roll, up]) => front(x, y, b => { // open magazine pouches with bungee pulls
  pouch(b, 3.1, 5.0, 1.3, 0);
  b.slot('polymer', 1.5); b.at(0.02, up, 0, 0, 0, roll, () => { b.box(0, 2.95, 0.64, 2.45, 1.5, 0.85, 0.14); b.box(0, 3.65, 0.64, 2.6, 0.2, 0.98, 0.08); });
  b.slot('webbing', 1.05); b.box(0, 1.35, 1.46, 0.6, 3.4, 0.09, 0.03); b.box(0, 3.0, 1.2, 0.6, 0.12, 0.6, 0.03);
  b.slot('vest', 1); b.box(0, -0.6, 1.47, 3.0, 0.55, 0.08, 0.03);
}, roll));
front(-2.3, 51.5, b => pouch(b, 4.2, 3.0, 0.75, 0.42)); // admin pouch
front(2.2, 51.6, b => { b.slot('polymer', 1.3); b.at(0, 0, 0.3, 0, 0, 0.12, () => { b.cyl(0, 0, -0.25, 0.25, 0.01, 6); b.box(0, 0, 0.1, 0.75, 3.4, 0.55, 0.22); }); b.slot('accent', 1); b.box(0.02, 1.35, 0.47, 0.8, 0.35, 0.2, 0.05); }, 0, 0); // tourniquet
mount(-0.78, 51.6, b => { // radio with antenna and push-to-talk lead
  pouch(b, 2.2, 3.8, 1.4, 0); b.slot('polymer', 1.5); b.box(0, 2.45, 0.7, 1.8, 1.6, 1.05, 0.14); b.at(0.5, 3.2, 0.7, Math.PI / 2, 0, 0, () => b.cyl(0, 0, 0, 0.5, 0.2, 8));
  b.tube([[-0.45, 3.2, 0.7, 0.14], [-0.5, 5.4, 0.55, 0.1], [-0.8, 8.2, 0.1, 0.07]], 5);
}, { bone: 'chest' });
mount(-1.6, 45.0, b => pouch(b, 3.6, 4.8, 1.5), { roll: 0.03 }); mount(1.6, 45.0, b => pouch(b, 3.2, 4.4, 1.7), { roll: -0.02 });
mount(Math.PI, 49.4, b => { // slim assault pack, half full
  b.slot('pouch', 1.12);
  b.trunk([[-5.7, 3.7, 0.8, 0.9], [-5.3, 4.3, 1.45, 1.4], [-2.4, 4.55, 1.95, 1.75], [-0.3, 4.52, 1.85, 1.7], [0.35, 4.5, 1.8, 1.67], [1.6, 4.45, 1.7, 1.6], [4.4, 4.1, 1.3, 1.3], [5.5, 3.3, 0.8, 0.95]], 18, 0.6);
  b.trunk([[-4.8, 3.0, 0.5, 3.35], [-4.4, 3.5, 0.85, 3.4], [-1.6, 3.55, 0.85, 3.4], [-0.4, 3.45, 0.65, 3.15], [0, 3.1, 0.4, 3.1]], 14, 0.66);
  b.slot('webbing', 1.05); b.box(0, -0.5, 3.75, 6.3, 0.35, 0.7, 0.1);
  for (const x of [-2.7, 2.7]) b.tube([[x, -5.1, 2.4, 0.38], [x, -2, 4.4, 0.38], [x, 0.3, 3.7, 0.38], [x, 3.2, 3.15, 0.38], [x, 5.3, 1.6, 0.38]], 6, { flat: 0.3 });
  b.tube([[-0.9, 5.2, 1.2, 0.2], [-0.6, 6.1, 1.4, 0.2], [0.6, 6.1, 1.4, 0.2], [0.9, 5.2, 1.2, 0.2]], 5, { flat: 0.6 }); // haul loop
}, { bone: 'chest' });

// ---- Belt, holster, pockets, knee pads ----------------------------------------------------------------------------
put(drape(torsoOnly, 28, 4, round(0, TAU, 37.8, 40.0, 0), wear({ closed: true, offset: 0.42, blur: 14, thick: 0.35 })), S.webbing, null);
const beltHit = caster(cloth, ...pool.slice(-1));
const onBelt = (angle, y, fn, far = 2) => { const d = [Math.sin(angle), 0, -Math.cos(angle)], o = [d[0] * 20, y, d[2] * 20], h = beltHit.hit(o, d.map(v => -v)), p = add(o, d, -h); build(rigid('pelvis'), b => b.at(p[0], p[1], p[2], 0, Math.PI - angle, 0, () => fn(b)), { far }); };
onBelt(0, 38.9, b => { b.slot('polymer', 1.6); b.box(0, 0, 0.12, 2.2, 1.5, 0.35, 0.14); b.slot('metal', 1.2); b.box(0, 0, 0.3, 1.2, 0.5, 0.12, 0.04); }, 1);
onBelt(-1.25, 38.2, b => pouch(b, 2.9, 3.6, 1.4)); onBelt(-2.35, 37.7, b => pouch(b, 4.4, 4.6, 1.5, 0.28)); onBelt(2.5, 38.2, b => pouch(b, 3.4, 3.2, 1.5));
for (const a of [0.6, 1.02]) onBelt(a, 38.6, b => { pouch(b, 1.4, 3.1, 0.9, 0); b.slot('polymer', 1.5); b.box(0, 1.75, 0.45, 1.05, 0.7, 0.62, 0.1); }, 1);
const legs = { L: sub3(p => -p[0] > 0.4 && p[1] < 38 && Math.abs(p[0]) < 12), R: sub3(p => p[0] > 0.4 && p[1] < 38 && Math.abs(p[0]) < 12) };
const axis = (s, y) => { const h = joint('thigh' + s), k = joint('shin' + s), an = joint('foot' + s); return y > k[1] ? add(h, sub(k, h), (h[1] - y) / (h[1] - k[1])) : add(k, sub(an, k), (k[1] - y) / (k[1] - an[1])); };
const ringLeg = (s, y0, y1) => (u, v) => { const y = mix(y0, y1, v), c = axis(s, y), a = u * TAU, d = [Math.sin(a), 0, -Math.cos(a)]; return { o: [c[0] + d[0] * 9, y, c[2] + d[2] * 9], d: d.map(q => -q) }; };
for (const y of [29.4, 32.6]) put(drape(legs.R, 16, 3, ringLeg('R', y, y + 1.0), { closed: true, offset: 0.24, thick: 0.22, blur: 5 }), S.webbing, null, { far: 1 });
{
  const k = add(joint('thighR'), sub(joint('shinR'), joint('thighR')), 0.36), h = legs.R.hit([k[0] + 9, k[1], k[2]], [-1, 0, 0]);
  build(rigid('thighR'), b => b.at(k[0] + 9 - h + 0.2, k[1] + 0.4, k[2] - 0.2, 0, Math.PI / 2, 0.1, () => {
    b.slot('polymer', 1.5); b.extrude([[-1.3, 2.6], [1.7, 2.6], [1.5, 0.6], [0.9, -3.6], [-0.7, -3.6], [-1.2, 0.4]], 0, 1.35, 0.2, 'z');
    b.slot('metal', 1.4); b.box(0.25, 2.9, -0.7, 2.2, 0.9, 0.75, 0.12); b.slot('polymer', 1.5); b.at(-1.3, 3.2, -0.7, 0, 0, -0.35, () => b.box(0, 0.7, 0, 1.2, 2.4, 0.85, 0.2));
  }));
}
both(() => {
  const k = joint('shinL'), kneeW = p => { const t = smoothstep(k[1] + 2.6, k[1] - 2, p[1]); return new Map([[boneId.thighL, 1 - t], [boneId.shinL, t]]); };
  // Knee pad: soft backing, hard cap that narrows downwards.
  const cap = (a0, y0, y1, taper) => (u, v) => { const y = mix(k[1] + y0, k[1] + y1, v), a = mix(-a0, a0, u) * mix(taper, 1, smoothstep(0, 0.5, v)) * mix(0.86, 1, smoothstep(1, 0.8, v)), c = axis('L', y), d = [Math.sin(a), 0, -Math.cos(a)]; return { o: [c[0] + d[0] * 9, y, c[2] + d[2] * 9], d: d.map(q => -q) }; };
  const soft = drape(legs.L, 9, 7, cap(1.12, -3.0, 2.5, 0.72), { offset: 0.5, thick: 0.45, blur: 6, bevel: 0.6 }); put(soft, S.webbing, kneeW, { tag: 'pad' });
  const hard = drape(legs.L, 9, 8, cap(0.92, -2.4, 1.9, 0.62), { offset: (u, v) => 0.85 + 0.34 * Math.sin(Math.PI * u) ** 0.8 * Math.sin(Math.PI * v) ** 0.7, thick: 0.4, blur: 8, bevel: 0.55 }); put(hard, S.pad, new Map([[boneId.thighL, 0.5], [boneId.shinL, 0.5]]), { angle: 0.8, tag: 'pad' }); // one rigid shell halfway between thigh and shin
  for (const y of [k[1] - 2.9, k[1] + 1.9]) put(drape(legs.L, 14, 3, ringLeg('L', y, y + 0.9), { closed: true, offset: 0.24, thick: 0.22, blur: 5 }), S.webbing, null, { tag: 'pad', far: 1 });
  // Bellows cargo pocket with a buttoned flap.
  const c = add(joint('thighL'), sub(joint('shinL'), joint('thighL')), 0.55), pocket = (a0, a1, y0, y1) => (u, v) => { const y = mix(c[1] + y0, c[1] + y1, v), q = axis('L', y), a = mix(a0, a1, u), d = [Math.sin(a), 0, -Math.cos(a)]; return { o: [q[0] + d[0] * 9, y, q[2] + d[2] * 9], d: d.map(e => -e) }; };
  put(drape(legs.L, 7, 7, pocket(-2.35, -0.95, -3.2, 2.6), { offset: (u, v) => 0.3 + 0.32 * Math.sin(Math.PI * clamp(u, 0.02, 0.98)) ** 0.5 * (1 - v * 0.5), thick: 0.45, blur: 4 }), S.pants, null, { far: 1 });
  put(drape(legs.L, 7, 4, pocket(-2.42, -0.88, 1.2, 3.1), { offset: (u, v) => 0.8 - 0.34 * v, thick: 0.32, blur: 4 }), S.pants2, null, { far: 1 });
});
{
  const s = joint('upperArmL'), e = joint('foreArmL'), ax = unit(sub(e, s)), n = unit(cross(ax, [0, 0, 1])), m = cross(ax, n), out = dot(n, [-1, 0.6, 0]) > 0 ? n : n.map(v => -v), armOnly = sub3(p => p[0] < -8.2);
  const polar = (t0, t1, a0, a1) => (u, v) => { const a = mix(a0, a1, u), d = add(add([0, 0, 0], out, Math.cos(a)), m, Math.sin(a)), c = add(s, ax, mix(t0, t1, v)); return { o: add(c, d, 7), d: d.map(q => -q) }; };
  both(() => { // sleeve pocket, team patch and armband
    put(drape(armOnly, 6, 6, polar(1.8, 5.6, -0.8, 0.8), { offset: 0.24, thick: 0.3, blur: 5 }), S.shirt2, null);
    put(drape(armOnly, 6, 5, polar(2.5, 4.5, -0.5, 0.5), { offset: 0.36, thick: 0.1, blur: 8 }), S.accent, null, { tag: 'mark' });
    put(drape(armOnly, 16, 4, polar(6.0, 7.2, 0, TAU), { closed: true, offset: 0.12, thick: 0.14, blur: 5 }), S.accent, null, { tag: 'mark' });
  });
}

// ---- Helmet: high-cut shell in a cloth cover --------------------------------------------------------------------
const dome = (az, el, lift = 0) => { const e = 2 / 2.2, c = Math.cos(el), sn = Math.sin(el), sx = Math.sin(az), cz = -Math.cos(az), p = (v, k) => Math.sign(v) * Math.abs(v) ** k, deep = cz < 0 ? 5.0 : 5.5; return [HC[0] + p(sx, e) * p(c, e) * (4.35 + lift), HC[1] + p(sn, e) * (5.3 + lift), HC[2] + p(cz, e) * p(c, e) * (deep + lift)]; };
const rimEl = az => { const c = Math.cos(az), front = smoothstep(0.45, 0.8, c), back = smoothstep(-0.3, -0.8, c); return mix(mix(0.06, 0.2, front), -0.42, back); };
/** Rings from the rim to the crown; the last row closes on the pole. */
function shell(rowsOf, nu) {
  const pos = [], idx = [], rows = rowsOf.map(f => Array.from({ length: nu }, (_, i) => { pos.push(...f(i / nu * TAU)); return pos.length / 3 - 1; }));
  for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < nu; i++) { const k = (i + 1) % nu, [a, b, c, d] = [rows[j][i], rows[j][k], rows[j + 1][k], rows[j + 1][i]]; idx.push(a, b, c, a, c, d); }
  const n = normals({ pos, idx }), t = rows[rows.length >> 1][0]; if (dot(at(n, t), sub(at(pos, t), HC)) < 0) for (let i = 0; i < idx.length; i += 3) [idx[i], idx[i + 1]] = [idx[i + 1], idx[i]];
  return { pos, idx };
}
{
  const nv = 10, rows = [az => dome(az, rimEl(az) + 0.03, -0.45), az => dome(az, rimEl(az) - 0.015, -0.12), az => dome(az, rimEl(az) - 0.005, 0.1), az => dome(az, rimEl(az) + 0.04, 0.14)];
  for (let j = 1; j < nv; j++) rows.push(az => { const el = mix(rimEl(az) + 0.05, Math.PI / 2 - 0.02, j / (nv - 1)), p = dome(az, el); return dome(az, el, 0.05 * noise(p[0] * 0.6, p[1] * 0.6, p[2] * 0.6) + 0.03 * ridge(p[1] + noise(p[0] * 0.4, 1, p[2] * 0.4) * 2, 2.6)); });
  const h = shell(rows, 36); put(h, S.helmet, headBone, { angle: 1.1, tag: 'helmet', edge: cavity(h, 1.5, 0.8, 1.12).map((v, i) => v * (blotch(at(h.pos, i), 2) > 0.2 ? 0.84 : 1.02)) });
  const lining = shell([az => dome(az, rimEl(az) + 0.02, -1.75), az => dome(az, rimEl(az) + 0.02, -0.9), az => dome(az, rimEl(az) + 0.06, -0.4)], 28);
  for (let i = 0; i < lining.idx.length; i += 3) [lining.idx[i], lining.idx[i + 1]] = [lining.idx[i + 1], lining.idx[i]];
  lining.idx.push(...lining.idx.toReversed()); put(lining, S.liner, headBone, { angle: 1.1, tag: 'helmet', far: 1 }); // pads fill the gap to the head
}
build(headBone, b => {
  b.slot('accent', 1.1);
  b.loft([[-0.27, -0.1], [-0.27, 0.12], [0.27, 0.12], [0.27, -0.1]].map(([d, l]) => Array.from({ length: 32 }, (_, i) => dome(i / 32 * TAU, 0.5 + d / 5, l))), { caps: false });
}, { tag: 'mark' });
build(headBone, b => {
  b.slot('polymer', 1.5);
  for (const s of [-1, 1]) { // side rails and headset
    b.tube([-0.62, -0.25, 0.15, 0.5].map(d => { const p = dome(s * (Math.PI / 2 + d * 0.9), 0.19, 0.14); return [p[0], p[1], p[2], 0.3]; }), 6, { flat: 0.5 });
    b.at(s * 3.72, HC[1] - 1.25, HC[2] + 0.6, 0, -s * Math.PI / 2, 0, () => { b.trunk([[-1.65, 0.85, 0.45, 0], [-1.3, 1.25, 0.72, 0], [1.05, 1.25, 0.72, 0], [1.5, 0.9, 0.45, 0]], 14, 0.35); b.trunk([[-1.0, 0.6, 0.12, -0.72], [-0.85, 0.75, 0.2, -0.72], [0.6, 0.75, 0.2, -0.72], [0.8, 0.6, 0.12, -0.72]], 10, 0.4); });
    b.tube([[s * 3.95, HC[1] + 0.1, HC[2] + 0.6, 0.16], [s * 4.35, HC[1] + 1.0, HC[2] + 0.5, 0.16]], 5);
  }
  const nose = dome(0, 0.66, 0.05); b.at(nose[0], nose[1], nose[2], 0.62, 0, 0, () => { b.box(0, 0, -0.1, 1.7, 1.7, 0.3, 0.12); b.box(0, 0.05, -0.32, 1.0, 1.1, 0.25, 0.08); }); // night-vision shroud
}, { tag: 'helmet' });
build(headBone, b => {
  b.slot('pouch', 1.1); const rear = dome(Math.PI, 0.3, 0.1); b.at(rear[0], rear[1], rear[2], -0.25, 0, 0, () => b.trunk([[-0.8, 1.2, 0.25, 0.2], [-0.6, 1.45, 0.4, 0.25], [0.5, 1.45, 0.4, 0.25], [0.75, 1.2, 0.2, 0.2]], 12, 0.6)); // counterweight
  b.slot('polymer', 1.4); b.tube([[-3.9, HC[1] - 2.2, HC[2] - 0.2, 0.1], [-3.5, HC[1] - 3.4, HC[2] - 2.6, 0.09], [-1.5, HC[1] - 3.75, HC[2] - 4.8, 0.09]], 5); b.ball(-1.2, HC[1] - 3.7, HC[2] - 4.9, 0.42, 0.28, 0.3, 8, 5);
}, { tag: 'helmet', far: 1 });
const chin = (a0, a1, y0, y1) => (u, v) => { const a = mix(a0, a1, u), d = [Math.sin(a), 0, -Math.cos(a)]; return { o: [d[0] * 9, mix(y0(u), y1(u), v), HC[2] + d[2] * 9], d: d.map(q => -q) }; };
both(() => put(drape(headHit, 10, 3, chin(-1.45, -0.1, u => mix(65.6, 61.6, u ** 0.85), u => mix(66.2, 62.2, u ** 0.85)), { offset: 0.12, thick: 0.12, blur: 3 }), S.webbing, headBone, { tag: 'head', far: 1 }));
// Ballistic glasses: a dark wrap lens in a slim frame.
const specs = (y0, y1, a = 0.98) => (u, v) => { const t = mix(-a, a, u), d = [Math.sin(t) * 0.82, 0, -Math.cos(t)], drop = 0.5 * Math.exp(-((t / 0.15) ** 2)), side = 0.45 * smoothstep(0.4, 0.98, Math.abs(t)); return { o: [d[0] * 9, mix(eyeY + y0 + (y0 < 0 ? drop + side : 0), eyeY + y1 - side * 0.3, v), HC[2] + d[2] * 9], d: d.map(q => -q) }; };
put(drape(headHit, 18, 6, specs(-1.0, 0.55), { offset: 0.32, thick: 0.12, blur: 26 }), S.lens, headBone, { tag: 'head' });
put(drape(headHit, 18, 3, specs(0.48, 0.76), { offset: 0.42, thick: 0.2, blur: 26 }), S.polymer, headBone, { tag: 'head' });
both(() => put(drape(headHit, 8, 3, (u, v) => { const t = mix(-0.95, -1.7, u), d = [Math.sin(t), 0, -Math.cos(t)]; return { o: [d[0] * 9, eyeY + mix(0.2, 0.55, v), HC[2] + d[2] * 9], d: d.map(q => -q) }; }, { offset: 0.2, thick: 0.15, blur: 3 }), S.polymer, headBone, { tag: 'head', far: 0 }));

// ---- Levels of detail and output --------------------------------------------------------------------------------
const clock = performance.now(); if (process.env.KIT_PARTS) for (const t of new Set(pool.map(p => p.tag))) console.log(t, pool.filter(p => p.tag === t).reduce((s, p) => s + p.idx.length / 3, 0));
const TRIS = { cloth: [5900, 2100, 900], head: [1300, 500, 180], hand: [1300, 420, 150], boot: [1400, 500, 280], sole: [999, 999, 999], lace: [800, 0, 0], helmet: [1600, 560, 260], gear: [5600, 2000, 720], mark: [900, 480, 260], pad: [800, 260, 90] };
const lods = await levels(pool, TRIS), chunks = [], header = { slots: SLOTS, bones: BASE.bones, lods: lods.map(l => encode(chunks, l, true)), hand: null, sleeve: null };
// The first-person hand and sleeve are passed on untouched.
const tail = chunks.reduce((s, c) => s + c.length, 0), shift = tail - BASE.hand.offset; chunks.push(bytes.subarray(BASE.hand.offset));
header.hand = { ...BASE.hand, offset: BASE.hand.offset + shift }; header.sleeve = { ...BASE.sleeve, offset: BASE.sleeve.offset + shift };
const out = Buffer.concat(chunks);
writeFileSync(new URL('../../public/js/models/soldier-data.js', import.meta.url), `// Generated by tools/soldier/kit.mjs - do not edit. Anatomy from the MakeHuman base mesh (CC0 1.0), see CREDITS.md.\nexport const HEADER = ${JSON.stringify(header)};\nexport const DATA = '${out.toString('base64')}';\n`);
console.log(Math.round(clock), Math.round(performance.now()), 'levels', lods.map(l => `${l.w.length} vertices, ${l.idx.length / 3} triangles`).join('; '), '| bytes', out.length);
