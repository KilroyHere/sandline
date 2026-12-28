// Sculpts the body and writes tools/soldier/base-data.js; kit.mjs then dresses it for the game. Usage:
//   node tools/soldier/bake.mjs <path to makehuman/data>      (github.com/makehumancommunity/makehuman, assets CC0)
// Only needed to change the anatomy, the rig or the first-person hands: base-data.js is in the repository.
// The base mesh gives real anatomy and skin weights; clothing is that body loosened and folded, equipment is
// draped over it. Everything ends up in one vertex pool with a palette slot, baked occlusion and four weights.
import { writeFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { loadBody } from './body.mjs';
import { buildRig, owner } from './rig.mjs';
import { MeshBuilder } from '../../public/js/models/mesh.js';
import { at, add, sub, dot, len, unit, cross, clamp, mix, smoothstep, noise, normals, relax, blurField, subdivide, compact, caster, drape, nets, crease, simplify } from './geo.mjs';

export const SLOTS = ['shirt', 'pants', 'vest', 'pouch', 'webbing', 'boot', 'sole', 'skin', 'glove', 'glovePad', 'helmet', 'pad', 'lens', 'accent', 'metal', 'mask', 'polymer', 'lace'];
const S = Object.fromEntries(SLOTS.map((n, i) => [n, i]));

const body = loadBody(process.argv[2]), rig = buildRig(body), boneId = Object.fromEntries(rig.map((b, i) => [b.name, i]));
const joint = n => rig[boneId[n]].p, count = body.pos.length / 3;

// ---- Body weights in game bones ------------------------------------------------------------------------------
const raw = Array.from({ length: count }, () => new Map());
for (const [name, b] of Object.entries(body.bones)) for (const [i, w] of b.weights) { const o = boneId[owner(name)]; raw[i].set(o, (raw[i].get(o) || 0) + w); }
const share = (map, re) => { let s = 0, t = 0; for (const [b, w] of map) { t += w; if (re.test(rig[b].name)) s += w; } return t ? s / t : 0; };
const tris = body.faces.flatMap(f => [f[0], f[1], f[2], f[0], f[2], f[3]]);
const cut = keep => { const idx = []; for (let t = 0; t < tris.length; t += 3) if (keep(tris[t]) && keep(tris[t + 1]) && keep(tris[t + 2])) idx.push(tris[t], tris[t + 1], tris[t + 2]); const c = compact(body.pos, idx); return { part: c.part, w: c.from.map(i => raw[i]), from: c.from }; };

const bodyIds = [...new Set(tris)];
function weightAt(p) { let best = 0, bd = Infinity; for (const i of bodyIds) { const d = (body.pos[i * 3] - p[0]) ** 2 + (body.pos[i * 3 + 1] - p[1]) ** 2 + (body.pos[i * 3 + 2] - p[2]) ** 2; if (d < bd) { bd = d; best = i; } } return raw[best]; }

// ---- Vertex pool -----------------------------------------------------------------------------------------------
const pool = []; // { pos, nor, idx, slot[], w[], edge[], tag }
function put(part, slot, weights, { angle = 0.9, tag = 'gear', keep = false } = {}) {
  const c = crease(part, angle), n = c.from.length, fixed = weights instanceof Map ? weights : null;
  pool.push({ ...c, slot: c.from.map(i => (typeof slot === 'function' ? slot(at(part.pos, i), i) : slot)), w: c.from.map((i, k) => fixed || (weights ? weights[i] : weightAt(at(c.pos, k)))), edge: new Array(n).fill(1), tag, keep });
}
const rigid = name => new Map([[boneId[name], 1]]);
/** Runs fn with a MeshBuilder; paint(slot) selects palette slots. */
function build(weights, fn, tag = 'gear') {
  const b = new MeshBuilder(), paint = b.paint.bind(b);
  b.slot = (name, edge = 1.25) => paint(0x808080, S[name], edge);
  fn(b);
  const n = b.pos.length / 3, w = Array.from({ length: n }, (_, i) => (typeof weights === 'function' ? weights(at(b.pos, i)) : weights || weightAt(at(b.pos, i))));
  pool.push({ pos: b.pos, nor: b.nor, idx: b.idx, slot: b.gls.slice(), w, edge: b.col.filter((_, i) => i % 3 === 0).map(v => v / 0.21586), tag });
}
const flip = p => [-p[0], p[1], p[2]];
const swapSide = m => new Map([...m].map(([b, w]) => { const n = rig[b].name, s = n.slice(-1), base = n.slice(0, -1), o = s === 'L' ? boneId[base + 'R'] : s === 'R' ? boneId[base + 'L'] : undefined; return [o ?? b, w]; }));
/** Mirrors everything added by fn to the right side. */
function both(fn) {
  const from = pool.length; fn();
  for (const p of pool.slice(from)) {
    const idx = []; for (let t = 0; t < p.idx.length; t += 3) idx.push(p.idx[t], p.idx[t + 2], p.idx[t + 1]);
    pool.push({ ...p, pos: p.pos.map((v, i) => (i % 3 ? v : -v)), nor: p.nor.map((v, i) => (i % 3 ? v : -v)), idx, slot: p.slot.slice(), w: p.w.map(swapSide), edge: p.edge.slice() });
  }
}

// ---- Clothing ---------------------------------------------------------------------------------------------------
const NOT_CLOTH = /^(head|neck|foot|index|grip|thumb)/;
let { part: cloth, w: clothW } = cut(i => share(raw[i], NOT_CLOTH) < 0.5 && share(raw[i], /^hand/) < 0.75 && body.pos[i * 3 + 1] > 5.5);
relax(cloth, 34); relax(cloth, 5, i => smoothstep(44, 36, cloth.pos[i * 3 + 1]) * (Math.abs(cloth.pos[i * 3]) < 11 ? 1 : 0), true); // cloth ignores muscles
[cloth, clothW] = subdivide(cloth, [clothW]);
relax(cloth, 3);

const segment = (p, a, b) => { const d = sub(b, a), t = clamp(dot(sub(p, a), d) / dot(d, d), -0.2, 1.2), q = add(a, d, t); return { t, dist: len(sub(p, q)), l: len(d), out: unit(sub(p, q)) }; };
const crumple = (s, phase, width) => { const a = Math.abs(Math.sin(Math.PI * s / width + phase)); return 1 - 2 * Math.pow(a, 0.7); }; // sharp valleys, round ridges
function fold(p, w) {
  const s = p[0] < 0 ? 'L' : 'R', y = p[1], n1 = noise(p[0] * 0.33, y * 0.33, p[2] * 0.33), n2 = noise(p[0] * 0.8 + 9, y * 0.8, p[2] * 0.8), arm = share(w, /^(upperArm|foreArm|twist|hand)/), leg = share(w, /^(thigh|shin)/);
  let f = 0.05 * n2 + 0.08 * n1;
  if (arm > 0.4) {
    const sh = joint('upperArm' + s), el = joint('foreArm' + s), wr = joint('hand' + s), u = segment(p, sh, el), v = segment(p, el, wr), up = u.dist < v.dist;
    const along = up ? (u.t - 1) * u.l : v.t * v.l, o = up ? u.out : v.out, inner = clamp(dot(o, unit(sub(add(sh, sub(wr, sh), 0.5), el))), -1, 1);
    const bend = Math.exp(-((along / 3.4) ** 2));
    f += arm * (bend * (0.13 + 0.12 * inner) * crumple(along + o[1] * 0.7, n1 * 2.2, 1.25) + 0.09 * crumple(along + o[1] * 1.6 + o[2], n1 * 3 + 1, 2.3) + Math.exp(-(((v.t - 0.9) * v.l / 1.6) ** 2)) * (up ? 0 : 0.14) * crumple(along, n1 * 2, 0.95));
  }
  if (leg > 0.4) {
    const hip = joint('thigh' + s), kn = joint('shin' + s), an = joint('foot' + s), u = segment(p, hip, kn), v = segment(p, kn, an), up = y > kn[1], along = y - kn[1], o = up ? u.out : v.out;
    const knee = Math.exp(-((along / 4.2) ** 2)), stack = smoothstep(17, 9.5, y), crotch = Math.exp(-(((y - 35.5) / 3) ** 2)) * smoothstep(0.3, -0.4, o[2]);
    f += leg * (knee * (0.12 + 0.12 * o[2]) * crumple(along + o[0] * 0.8, n1 * 2.4, 1.6) + 0.11 * crumple(along * 0.8 + o[0] * 2.4 * Math.sign(p[0]) + o[2] * 1.4, n1 * 3, 3.1) + stack * 0.2 * crumple(y + o[2] * 0.6 + o[0] * 0.5, n1 * 2.4, 1.45) + crotch * 0.16 * crumple(y - Math.abs(p[0]) * 0.8, n1 * 2, 1.7));
  }
  const torso = 1 - Math.max(arm, leg);
  if (torso > 0.3) f += torso * (Math.exp(-(((y - 40.8) / 2.6) ** 2)) * 0.2 * crumple(y + n1, n1 * 2, 1.35) + 0.08 * crumple(y * 0.7 + Math.abs(p[0]) * 0.8, n1 * 3, 2.7));
  f *= 1.75;
  const pit = Math.hypot(Math.abs(p[0]) - 7.4, y - 53.5); // tension lines towards the armpit
  return f + Math.exp(-((pit / 3.2) ** 2)) * 0.24 * crumple(Math.atan2(y - 53.5, Math.abs(p[0]) - 7.4) * 2.6, n1, 1);
}
{
  const n = normals(cloth), loose = [];
  for (let i = 0; i < clothW.length; i++) {
    const p = at(cloth.pos, i), w = clothW[i], arm = share(w, /^(upperArm|foreArm|twist|hand)/), leg = share(w, /^(thigh|shin)/), s = p[0] < 0 ? 'L' : 'R';
    const wrist = len(sub(p, joint('hand' + s)));
    let l = 0.34 + 0.38 * arm + 0.5 * leg;
    if (leg > 0.4) l += 0.62 * smoothstep(24, 13, p[1]) * smoothstep(7.6, 9.6, p[1]) - 0.45 * smoothstep(9.4, 7.4, p[1]);
    if (arm > 0.4) l += 0.12 * smoothstep(6, 3.2, wrist) - 0.4 * smoothstep(2.9, 1.3, wrist);
    loose.push(l);
  }
  blurField(cloth, loose, 6);
  const src = cloth.pos.slice();
  for (let i = 0; i < clothW.length; i++) { const p = at(src, i), l = loose[i] + fold(p, clothW[i]) * smoothstep(0.05, 0.4, loose[i]); for (let k = 0; k < 3; k++) cloth.pos[i * 3 + k] = src[i * 3 + k] + n[i * 3 + k] * l; }
  relax(cloth, 1);
}
const seamY = 39.6;
put(cloth, p => (p[1] < seamY && Math.abs(p[0]) < 12.5 ? S.pants : S.shirt), clothW, { angle: 4, tag: 'cloth' });
const clothHit = caster(cloth);

// ---- Head: skin round the eyes, knitted balaclava over everything else -----------------------------------------
let { part: head, w: headW, from: headFrom } = cut(i => share(raw[i], /^(head|neck)/) > 0.25 && body.pos[i * 3 + 1] > 57.5);
const eyeY = body.bones['eye.L'].head[1];
const face = p => smoothstep(1.25, 0.75, Math.hypot(Math.max(0, Math.abs(p[0]) - 1.6) * 0.9, p[1] - eyeY - 0.35)) * smoothstep(-2.4, -3.6, p[2]) * smoothstep(eyeY - 0.75, eyeY - 0.45, p[1]); // 1 = bare skin
{
  const orig = head.pos.slice();
  relax(head, 26, i => 1 - face(at(orig, i))); relax(head, 5, i => 1 - face(at(orig, i)), true);
  const n = normals(head);
  for (let i = 0; i < headW.length; i++) { const p = at(orig, i), k = 1 - face(p), neck = smoothstep(63, 60.5, p[1]); const l = k * (0.17 + neck * (0.35 + 0.16 * crumple(p[1] + noise(p[0] * 0.5, 0, p[2] * 0.5), 0, 1.1)) + 0.035 * noise(p[0] * 1.2, p[1] * 1.2, p[2] * 1.2)); for (let a = 0; a < 3; a++) head.pos[i * 3 + a] += n[i * 3 + a] * l; }
}
put(head, p => (face(p) > 0.35 ? S.skin : S.mask), headW, { angle: 4, tag: 'head' });
const headHit = caster(head);

// ---- Gloves ---------------------------------------------------------------------------------------------------
{
  const g = cut(i => share(raw[i], /^(hand|index|grip|thumb)/) > 0.35 && body.pos[i * 3] < 0), n = normals(g.part);
  relax(g.part, 2);
  for (let i = 0; i < g.part.pos.length; i++) g.part.pos[i] += n[i] * 0.07;
  const back = rig[boneId.handL].z, h = joint('handL');
  both(() => put(g.part, (p, i) => { const r = sub(p, h), f = share(g.w[i], /^(index2|grip2|thumb2)/); return f > 0.75 || dot(n.slice(i * 3, i * 3 + 3), back) < -0.35 ? S.glovePad : S.glove; }, g.w, { angle: 4, tag: 'hand' }));
  both(() => { // moulded knuckle guard and cuff strap
    const y = rig[boneId.handL].y, x = rig[boneId.handL].x, t = caster(g.part), hand = rigid('handL');
    put(drape(t, 9, 5, (u, v) => { const o = add(add(add(h, y, -mix(2.5, 3.9, v)), x, mix(-1.35, 1.35, u)), back, 3); return { o, d: back.map(c => -c) }; }, { offset: (u, v) => 0.2 + 0.08 * Math.abs(Math.cos(u * Math.PI * 4)) * Math.sin(Math.PI * v), thick: 0.2, blur: 1 }), S.pad, hand);
    const a = add(h, y, 0.35);
    put(drape(t, 14, 4, (u, v) => { const an = u * Math.PI * 2, d = add(add([0, 0, 0], x, Math.cos(an)), back, Math.sin(an)), o = add(add(a, y, mix(-0.35, 0.45, v)), d, 4); return { o, d: d.map(c => -c) }; }, { offset: 0.13, thick: 0.14, closed: true, blur: 2 }), S.webbing, hand);
  });
}

// ---- Boots: implicit surface, then sole, laces ------------------------------------------------------------------
both(() => {
  const a = joint('footL'), X = a[0], Z = a[2];
  const cap = (p, a, b, ra, rb) => { const d = sub(b, a), t = clamp(dot(sub(p, a), d) / dot(d, d), 0, 1); return len(sub(p, add(a, d, t))) - mix(ra, rb, t); };
  const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k / 4; };
  const upper = (x, y, z) => {
    const f = Z - z, q = [(x - X), y, f];
    let d = cap(q, [0, 1.5, -1.3], [0, 2.4, -0.4], 1.62, 1.75);
    d = smin(d, cap(q, [0, 3.0, 0.5], [0.05, 1.25, 4.9], 1.7, 1.3), 1.2);
    d = smin(d, cap(q, [-0.72, 0.95, 4.9], [0.62, 1.0, 5.4], 1.2, 1.25), 0.9);
    d = smin(d, cap(q, [-0.25, 0.9, 6.3], [0.4, 0.95, 6.5], 1.25, 1.3), 1.0);
    d = smin(d, cap([q[0] * 1.05, q[1], q[2]], [0, 3, -0.1], [0, 10.4, -0.1], 1.72, 2.35), 1.3);
    d -= 0.05 * Math.exp(-(((f - 5.2) / 0.12) ** 2)) * -1; // toe cap seam
    d += 0.09 * crumple(q[1] + f * 0.6, 0, 1.3) * Math.exp(-(((q[1] - 4.4) / 1.4) ** 2)) * 0.6; // ankle creases
    return Math.max(d, -y - 0.1, y - 10.2);
  };
  const boot = nets(upper, [X - 3.4, -0.6, Z - 8.4], [X + 3.4, 10.8, Z + 3.6], 0.3);
  const w = (p) => { const k = smoothstep(2.6, 5.2, p[1]); return new Map([[boneId.footL, 1 - k], [boneId.shinL, k]]); };
  put(boot, S.boot, Array.from({ length: boot.pos.length / 3 }, (_, i) => w(at(boot.pos, i))), { angle: 4, tag: 'boot' });
  const hit = caster(boot), foot = rigid('footL');
  build(foot, b => b.at(X, 0, Z, 0, 0, 0, () => {
    b.slot('sole', 1.5);
    const outline = [[-1.5, -2.95], [-1.85, -1.6], [-1.75, 0.6], [-1.95, 3], [-2.15, 5], [-1.85, 6.8], [-0.9, 7.85], [0.6, 7.95], [1.6, 7.0], [2.0, 5], [1.75, 3], [1.65, 0.6], [1.85, -1.6], [1.5, -2.95], [0, -3.3]];
    b.extrude(outline, -0.45, 0.28, 0.1, 'y', 0.8);
    b.extrude(outline.filter(p => p[1] < 1).map(([x, f]) => [x * 0.94, f]), -0.85, -0.4, 0.06, 'y');
    b.extrude(outline.filter(p => p[1] > 2.9).map(([x, f]) => [x * 0.94, f]), -0.85, -0.4, 0.06, 'y');
  }), 'boot');
  build(w, b => {
    const front = y0 => { const d = y0 > 4.6 ? [0, 0, 1] : unit([0, -0.75, 0.66]), o = y0 > 4.6 ? [X, y0, Z - 9] : [X, y0 + 6, Z - 2.0 - (4.6 - y0) * 1.5 - 5.3], h = hit.hit(o, d) ?? 9; return add(o, d, h - 0.05); };
    b.slot('boot', 1);
    const line = [8.6, 7.4, 6.2, 5.1, 4.2, 3.4, 2.7].map(front);
    for (const s of [-1, 1]) b.tube(line.map(p => [p[0] + s * 0.72, p[1], p[2] + 0.12, 0.2]), 5);
    b.slot('lace', 1);
    line.forEach((p, i) => { if (i < line.length - 1) for (const s of [-1, 1]) b.tube([[p[0] - s * 0.72, p[1], p[2], 0.09], [p[0] + s * 0.72, line[i + 1][1], line[i + 1][2], 0.09]], 4, { round: false }); });
  }, 'lace');
});

// ---- Equipment on the torso ---------------------------------------------------------------------------------------
const round = (cy, a0, a1, y0, y1, cz = -0.9) => (u, v) => { const a = mix(a0, a1, u), y = mix(y0, y1, v) + cy(u), d = [Math.sin(a), 0, -Math.cos(a)]; return { o: [d[0] * 20, y, cz + d[2] * 20], d: [-d[0], 0, -d[2]] }; };
const flat = () => 0, TAU = Math.PI * 2;
const torsoOnly = caster((() => { const c = compact(cloth.pos, cloth.idx.filter((_, i, a) => { const t = i - i % 3; return [0, 1, 2].every(k => share(clothW[a[t + k]], /^(upperArm|foreArm|twist|hand)/) < 0.5); })); return c.part; })());
const wear = opts => ({ thick: 0.3, blur: 8, ...opts });

put(drape(torsoOnly, 30, 6, round(flat, 0, TAU, 41.6, 47.6), wear({ closed: true, offset: 0.55, blur: 16 })), S.vest, null);                     // cummerbund
const plate = (side, w0, y0, y1, cutTop) => (u, v) => { const y = mix(y0, y1, v), half = mix(w0, w0 * 0.62, smoothstep(cutTop, 1, v)) * mix(0.92, 1, smoothstep(0, 0.12, v)); return { o: [mix(-half, half, u), y, side * 20], d: [0, 0, -side] }; };
put(drape(torsoOnly, 11, 12, plate(-1, 5.7, 42.2, 55.2, 0.62), wear({ offset: 1.0, thick: 1.0, blur: 40, bevel: 0.45 })), S.vest, null);             // front plate bag
put(drape(torsoOnly, 11, 12, plate(1, 5.7, 42.4, 56.4, 0.66), wear({ offset: 1.0, thick: 1.0, blur: 40, bevel: 0.45 })), S.vest, null);              // back plate bag
const vestHit = caster(torsoPart(), ...pool.filter(p => p.tag === 'gear' && p.slot[0] === S.vest));
function torsoPart() { return pool.find(p => p.tag === 'cloth'); }
both(() => put(drape(torsoOnly, 5, 12, (u, v) => { const a = mix(-1.25, 1.35, v), x = -mix(3.0, 5.2, u), c = [x, 52.4, -0.9], d = [0, Math.cos(a), Math.sin(a)]; return { o: add(c, d, 20), d: d.map(q => -q) }; }, wear({ offset: 0.55, thick: 0.4 })), S.webbing, null)); // shoulder straps
const strip = (map, slot, opts = {}) => put(drape(vestHit, opts.nu || 7, opts.nv || 3, map, { thick: 0.12, offset: 0.1, blur: 3, bevel: 0.5, ...opts }), S[slot], null, { tag: slot === 'accent' ? 'mark' : 'gear' });
for (const y of [51.0, 52.3]) strip((u, v) => ({ o: [mix(-4.1, 4.1, u), y + v * 0.75, -20], d: [0, 0, 1] }), 'webbing');
for (const y of [43.8, 45.3, 46.8, 48.3, 49.8, 51.3]) strip((u, v) => ({ o: [mix(-4.9, 4.9, u), y + v * 0.75, 20], d: [0, 0, -1] }), 'webbing');
strip((u, v) => ({ o: [mix(-2.9, 2.9, u), mix(52.7, 54.6, v), 20], d: [0, 0, -1] }), 'accent', { nv: 4, offset: 0.16 });
strip((u, v) => ({ o: [mix(-1.9, 1.7, u), mix(53.3, 54.7, v), -20], d: [0, 0, 1] }), 'accent', { nv: 4, offset: 0.16 });

/** Pouch frame at the vest surface: x right, y up, z outward. */
const mount = (angle, y, fn, bone = null, tilt = 0) => {
  const d = [Math.sin(angle), 0, -Math.cos(angle)], o = [d[0] * 20, y, -0.9 + d[2] * 20], h = vestHit.hit(o, d.map(v => -v)), p = add(o, d, -h);
  build(bone ? rigid(bone) : weightAt(add(p, d, -1)), b => b.at(p[0], p[1], p[2], tilt, Math.PI - angle, 0, () => fn(b)));
};
const front = (x, y, fn) => { const o = [x, y, -20], h = vestHit.hit(o, [0, 0, 1]); build(weightAt([x, y, -4]), b => b.at(x, y, -20 + h, 0, Math.PI, 0, () => fn(b))); };
const pouch = (b, w, h, d, flap = 0.32) => { // soft box, lid with a lip, pull tab
  b.slot('pouch', 1.15);
  b.trunk([[-h / 2, w / 2 - 0.12, d / 2 - 0.1, d / 2], [-h / 2 + 0.18, w / 2, d / 2, d / 2], [h * 0.1, w / 2 + 0.04, d / 2 + 0.06, d / 2 + 0.04], [h / 2 - 0.1, w / 2, d / 2, d / 2], [h / 2, w / 2 - 0.12, d / 2 - 0.1, d / 2]], 12, 0.8);
  if (flap) {
    b.trunk([[h / 2 - h * flap, w / 2 + 0.05, d / 2 + 0.05, d / 2 + 0.05], [h / 2 - h * flap + 0.06, w / 2 + 0.12, d / 2 + 0.12, d / 2 + 0.06], [h / 2, w / 2 + 0.12, d / 2 + 0.12, d / 2 + 0.04], [h / 2 + 0.14, w / 2 - 0.05, d / 2 - 0.05, d / 2]], 12, 0.8);
    b.slot('webbing', 1); b.box(0, h / 2 - h * flap * 0.9, d + 0.16, 0.7, h * flap * 1.5, 0.1, 0.03);
  }
};
for (const x of [-3.35, 0, 3.35]) front(x, 45.6, b => { // open-top magazine pouches with the magazines showing
  pouch(b, 2.9, 4.9, 1.25, 0);
  b.slot('polymer', 1.6); b.box(-0.02, 2.75, 0.62, 2.35, 1.3, 0.85, 0.12); b.box(0, 3.35, 0.62, 2.5, 0.22, 0.98, 0.08);
  b.slot('webbing', 1); b.box(0, 1.6, 1.36, 0.55, 3.2, 0.09, 0.03); b.box(0, 2.95, 1.1, 0.55, 0.12, 0.75, 0.03);
});
front(-2.6, 51.4, b => pouch(b, 3.4, 2.6, 0.8, 0.4));
mount(-0.62, 51.4, b => { // radio with antenna and push-to-talk lead
  pouch(b, 2.1, 3.6, 1.35, 0); b.slot('polymer', 1.5); b.box(0, 2.35, 0.68, 1.75, 1.6, 1.05, 0.12); b.cyl(0.5, 0.68, 0, 0, 0.1); b.at(0.5, 3.1, 0.68, Math.PI / 2, 0, 0, () => b.cyl(0, 0, 0, 0.5, 0.2, 8));
  b.tube([[-0.45, 3.1, 0.68, 0.13], [-0.5, 5.5, 0.6, 0.09], [-0.9, 9.0, 0.1, 0.07]], 5);
}, 'chest');
mount(-1.55, 44.8, b => pouch(b, 3.4, 4.6, 1.5)); mount(1.55, 44.8, b => pouch(b, 3.0, 4.2, 1.7));
mount(Math.PI, 49.2, b => { // slim assault pack
  b.slot('pouch', 1.15);
  b.trunk([[-5.6, 3.6, 0.7, 0.9], [-5.3, 4.3, 1.3, 1.3], [-2, 4.5, 1.75, 1.6], [2.5, 4.4, 1.55, 1.5], [4.6, 4.0, 1.15, 1.2], [5.2, 3.2, 0.7, 0.9]], 16, 0.62);
  b.trunk([[-4.7, 3.0, 0.5, 3.2], [-4.4, 3.5, 0.75, 3.2], [-0.6, 3.5, 0.7, 3.15], [-0.2, 3.1, 0.45, 3.1]], 12, 0.7);
  b.slot('webbing', 1.1);
  for (const x of [-2.6, 2.6]) b.tube([[x, -4.9, 2.6, 0.35], [x, -1.5, 4.02, 0.35], [x, 0.4, 3.42, 0.35], [x, 3.2, 3.0, 0.35], [x, 5.1, 1.5, 0.35]], 6, { flat: 0.3 });
}, 'chest');
// Battle belt.
put(drape(torsoOnly, 28, 4, round(flat, 0, TAU, 37.9, 40.0, 0), wear({ closed: true, offset: 0.42, blur: 14, thick: 0.35 })), S.webbing, null);
const beltHit = caster(torsoPart(), ...pool.slice(-1));
const onBelt = (angle, y, fn) => { const d = [Math.sin(angle), 0, -Math.cos(angle)], o = [d[0] * 20, y, d[2] * 20], h = beltHit.hit(o, d.map(v => -v)), p = add(o, d, -h); build(rigid('pelvis'), b => b.at(p[0], p[1], p[2], 0, Math.PI - angle, 0, () => fn(b))); };
onBelt(0, 39, b => { b.slot('metal', 1.4); b.box(0, 0, 0.12, 2.0, 1.5, 0.3, 0.1); });
onBelt(-1.25, 38.2, b => pouch(b, 2.7, 3.4, 1.4)); onBelt(-2.3, 37.9, b => pouch(b, 4.2, 4.0, 1.6)); onBelt(2.5, 38.2, b => pouch(b, 3.2, 3.0, 1.5));
for (const a of [0.55, 0.98]) onBelt(a, 38.6, b => { pouch(b, 1.35, 3.0, 0.9, 0); b.slot('polymer', 1.6); b.box(0, 1.7, 0.45, 1.05, 0.7, 0.62, 0.1); });

// Drop holster with a pistol, thigh straps, knee pads.
const legHit = s => caster((() => { const c = compact(cloth.pos, cloth.idx.filter((_, i, a) => { const t = i - i % 3; return [0, 1, 2].every(k => cloth.pos[a[t + k] * 3] * s > 0.4 && cloth.pos[a[t + k] * 3 + 1] < 38 && Math.abs(cloth.pos[a[t + k] * 3]) < 12); })); return c.part; })());
const legs = { L: legHit(-1), R: legHit(1) };
const ringLeg = (s, y0, y1) => (u, v) => { const y = mix(y0, y1, v), h = joint('thigh' + s), k = joint('shin' + s), an = joint('foot' + s), c = y > k[1] ? add(h, sub(k, h), (h[1] - y) / (h[1] - k[1])) : add(k, sub(an, k), (k[1] - y) / (k[1] - an[1])), a = u * TAU, d = [Math.sin(a), 0, -Math.cos(a)]; return { o: [c[0] + d[0] * 9, y, c[2] + d[2] * 9], d: d.map(q => -q) }; };
for (const y of [29.2, 32.4]) put(drape(legs.R, 16, 3, ringLeg('R', y, y + 1.0), { closed: true, offset: 0.2, thick: 0.18, blur: 4 }), S.webbing, null);
{
  const k = add(joint('thighR'), sub(joint('shinR'), joint('thighR')), 0.36), h = legs.R.hit([k[0] + 9, k[1], k[2]], [-1, 0, 0]);
  build(rigid('thighR'), b => b.at(k[0] + 9 - h + 0.25, k[1] + 0.4, k[2] - 0.2, 0, Math.PI / 2, 0.1, () => {
    b.slot('polymer', 1.6);
    b.extrude([[-1.3, 2.6], [1.7, 2.6], [1.5, 0.6], [0.9, -3.6], [-0.7, -3.6], [-1.2, 0.4]].map(([f, y]) => [f, y]), 0, 1.35, 0.18, 'z');
    b.slot('metal', 1.5); b.box(0.25, 2.9, -0.7, 2.2, 0.9, 0.75, 0.12);
    b.slot('polymer', 1.6); b.at(-1.3, 3.2, -0.7, 0, 0, -0.35, () => b.box(0, 0.7, 0, 1.2, 2.4, 0.85, 0.2));
  }));
}
both(() => {
  const k = joint('shinL'), kneeW = p => { const t = smoothstep(k[1] + 1.8, k[1] - 0.6, p[1]); return new Map([[boneId.thighL, 1 - t], [boneId.shinL, t]]); };
  const pad = drape(legs.L, 9, 8, (u, v) => { const a = mix(-1.15, 1.15, u) * mix(0.78, 1, Math.sin(Math.PI * clamp(v * 0.9 + 0.1, 0, 1))), y = mix(k[1] - 3.4, k[1] + 2.9, v), d = [Math.sin(a), 0, -Math.cos(a)]; return { o: [k[0] + d[0] * 9, y, k[2] + d[2] * 9], d: d.map(q => -q) }; }, { offset: (u, v) => 0.66 + 0.3 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v), thick: 0.45, blur: 10, bevel: 0.6 });
  put(pad, S.pad, Array.from({ length: pad.pos.length / 3 }, (_, i) => kneeW(at(pad.pos, i))));
  for (const y of [k[1] - 2.9, k[1] + 1.7]) put(drape(legs.L, 14, 3, ringLeg('L', y, y + 0.8), { closed: true, offset: 0.17, thick: 0.15, blur: 3 }), S.webbing, null);
  // Thigh cargo pocket, sleeve pocket with the team patch.
  const t = add(joint('thighL'), sub(joint('shinL'), joint('thighL')), 0.55);
  put(drape(legs.L, 6, 6, (u, v) => { const a = mix(-2.3, -0.95, u), d = [Math.sin(a), 0, -Math.cos(a)]; return { o: [t[0] + d[0] * 9, mix(t[1] - 3, t[1] + 3, v), t[2] + d[2] * 9], d: d.map(q => -q) }; }, { offset: (u, v) => (v > 0.7 ? 0.42 : 0.3), thick: 0.3, blur: 3 }), S.pants, null);
});
{
  const s = joint('upperArmL'), e = joint('foreArmL'), ax = unit(sub(e, s)), n = unit(cross(ax, [0, 0, 1])), m = cross(ax, n), out = dot(n, [-1, 0.6, 0]) > 0 ? n : n.map(v => -v);
  const armOnly = caster(compact(cloth.pos, cloth.idx.filter((_, i, a) => { const t = i - i % 3; return [0, 1, 2].every(k => cloth.pos[a[t + k] * 3] < -8.2); })).part);
  const polar = (t0, t1, a0, a1) => (u, v) => { const a = mix(a0, a1, u), d = add(add([0, 0, 0], out, Math.cos(a)), m, Math.sin(a)), c = add(s, ax, mix(t0, t1, v)); return { o: add(c, d, 7), d: d.map(q => -q) }; };
  both(() => {
    put(drape(armOnly, 6, 6, polar(2.0, 5.6, -0.85, 0.85), { offset: 0.26, thick: 0.24, blur: 3 }), S.shirt, null);
    put(drape(armOnly, 6, 5, polar(2.7, 4.6, -0.55, 0.55), { offset: 0.34, thick: 0.1, blur: 3 }), S.accent, null, { tag: 'mark' });
    put(drape(armOnly, 14, 4, polar(6.0, 7.1, 0, TAU), { closed: true, offset: 0.16, thick: 0.14, blur: 3 }), S.accent, null, { tag: 'mark' });
  });
}

// ---- Head gear ---------------------------------------------------------------------------------------------------
const HC = [0, 66.35, -1.75], headBone = rigid('head');
const dome = (az, el, lift = 0) => { const e = 2 / 2.25, c = Math.cos(el), sn = Math.sin(el), sx = Math.sin(az), cz = -Math.cos(az), p = (v, k) => Math.sign(v) * Math.abs(v) ** k; return [HC[0] + p(sx, e) * p(c, e) * (4.5 + lift), HC[1] + p(sn, e) * (5.2 + lift), HC[2] + p(cz, e) * p(c, e) * (5.45 + lift)]; };
const rimEl = az => { const c = Math.cos(az), front = smoothstep(0.55, 0.85, c), back = smoothstep(-0.35, -0.85, c); return mix(mix(0.12, 0.3, front), -0.42, back); }; // high cut over the ears
{
  const nu = 32, nv = 9, pos = [], idx = [], rows = [];
  const row = f => { const r = []; for (let i = 0; i < nu; i++) { const az = i / nu * TAU; r.push(pos.length / 3); pos.push(...f(az)); } rows.push(r); };
  row(az => dome(az, rimEl(az) + 0.02, -0.55)); row(az => dome(az, rimEl(az) - 0.02, -0.1)); row(az => dome(az, rimEl(az) + 0.01, 0.12));
  for (let j = 1; j < nv; j++) row(az => { const el = mix(rimEl(az) + 0.05, Math.PI / 2 - 0.02, j / (nv - 1)), p = dome(az, el); return dome(az, el, 0.05 * noise(p[0] * 0.7, p[1] * 0.7, p[2] * 0.7) + (j === 1 ? 0.03 : 0)); });
  for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < nu; i++) { const k = (i + 1) % nu, [a, b, c, d] = [rows[j][i], rows[j][k], rows[j + 1][k], rows[j + 1][i]]; idx.push(a, b, c, a, c, d); }
  const n = normals({ pos, idx }), t = rows[4][0]; if (dot(n.slice(t * 3, t * 3 + 3), sub(at(pos, t), HC)) < 0) for (let i = 0; i < idx.length; i += 3) [idx[i], idx[i + 1]] = [idx[i + 1], idx[i]];
  put({ pos, idx }, S.helmet, headBone, { angle: 1.1, tag: 'helmet' });
}
build(headBone, b => {
  const band = (el, h, lift, nu = 32) => b.loft([[-h / 2, lift - 0.12], [-h / 2, lift], [h / 2, lift], [h / 2, lift - 0.12]].map(([d, l]) => Array.from({ length: nu }, (_, i) => dome(i / nu * TAU, el + d / 5, l))), { caps: false });
  b.slot('accent', 1.1); band(0.46, 0.62, 0.1);
  b.slot('polymer', 1.6);
  for (const s of [-1, 1]) { // side rails and headset
    b.tube([-0.75, -0.3, 0.2, 0.6].map(d => { const p = dome(s * (Math.PI / 2 + d * 0.9), 0.2, 0.12); return [p[0], p[1], p[2], 0.3]; }), 6, { flat: 0.5 });
    b.at(s * 3.95, HC[1] - 1.1, HC[2] + 0.35, 0, -s * Math.PI / 2, 0, () => { b.trunk([[-1.6, 0.9, 0.5, 0], [-1.3, 1.25, 0.75, 0], [1.1, 1.25, 0.75, 0], [1.5, 0.95, 0.5, 0]], 14, 0.35); b.box(0, -0.1, -0.8, 1.2, 1.5, 0.25, 0.1); });
    b.tube([[s * 4.1, HC[1] + 0.3, HC[2] + 0.4, 0.14], [s * 4.45, HC[1] + 1.3, HC[2] + 0.3, 0.14]], 5);
  }
  const nose = dome(0, 0.62, 0.05); // night-vision shroud, battery pack
  b.at(nose[0], nose[1], nose[2], 0.62, 0, 0, () => { b.box(0, 0, -0.12, 1.7, 1.75, 0.3, 0.12); b.box(0, 0.05, -0.34, 1.05, 1.1, 0.25, 0.08); });
  const rear = dome(Math.PI, 0.35, 0.1); b.at(rear[0], rear[1], rear[2], -0.3, 0, 0, () => b.box(0, 0, 0.35, 2.6, 1.5, 0.8, 0.2));
  b.tube([[-4.2, HC[1] - 1.9, HC[2] - 0.4, 0.09], [-3.6, HC[1] - 3.3, HC[2] - 3.0, 0.08], [-1.5, HC[1] - 3.55, HC[2] - 5.0, 0.08]], 5); b.ball(-1.2, HC[1] - 3.5, HC[2] - 5.05, 0.4, 0.26, 0.28, 8, 5);
}, 'helmet');
const chin = (a0, a1, y0, y1) => (u, v) => { const a = mix(a0, a1, u), d = [Math.sin(a), 0, -Math.cos(a)]; return { o: [d[0] * 9, mix(y0(u), y1(u), v), HC[2] + d[2] * 9], d: d.map(q => -q) }; };
both(() => put(drape(headHit, 10, 3, chin(-1.75, -0.25, u => mix(65.2, 62.3, u ** 0.8), u => mix(65.8, 62.9, u ** 0.8)), { offset: 0.1, thick: 0.1, blur: 2 }), S.webbing, headBone, { tag: 'head' }));
// Ballistic glasses: a dark wrap lens in a slim frame.
const specs = (y0, y1, a = 1.02) => (u, v) => { const t = mix(-a, a, u), d = [Math.sin(t) * 0.82, 0, -Math.cos(t)], drop = 0.35 * Math.exp(-((t / 0.17) ** 2)); const side = 0.42 * smoothstep(0.45, 1.0, Math.abs(t)); return { o: [d[0] * 9, mix(eyeY + y0 + drop + (y0 < 0 ? side : 0), eyeY + y1 - side * 0.25, v), HC[2] + d[2] * 9], d: d.map(q => -q) }; };
put(drape(headHit, 18, 6, specs(-0.86, 0.8), { offset: 0.34, thick: 0.12, blur: 26 }), S.lens, headBone, { tag: 'head' });
put(drape(headHit, 18, 3, specs(0.72, 1.0), { offset: 0.46, thick: 0.2, blur: 26 }), S.polymer, headBone, { tag: 'head' });
both(() => put(drape(headHit, 8, 3, (u, v) => { const t = mix(-1.0, -1.75, u), d = [Math.sin(t), 0, -Math.cos(t)]; return { o: [d[0] * 9, eyeY + mix(0.55, 0.9, v), HC[2] + d[2] * 9], d: d.map(q => -q) }; }, { offset: 0.2, thick: 0.15, blur: 3 }), S.polymer, headBone, { tag: 'head' }));

export { pool, rig, boneId, body, cloth, clothW, S, joint, cut, share, crumple };
if (!process.env.SOLDIER_LIB) { const { finish } = await import('./pack.mjs'); await finish({ pool, rig, boneId, body, S, SLOTS, joint, cut, share, crumple }); }
