// Gloved hands and sleeves for first person, and finger poses for both views.
//
// Poses are described in a "wrap frame": the held object is a pillar along +Y through the origin (index
// finger at the top), fingers reach round its front (-Z) and the wrist leaves at the back (+Z). The baked
// hand closes on that pillar joint by joint until the pads touch, so every grip fits its own object.
// The solver works on a right hand; left hands are its mirror image.
import * as THREE from '../vendor/three.module.min.js';
import { HAND_BONES, HAND_MESH } from './soldier.js';
import { MeshBuilder, hexToLinear, ring } from './mesh.js';
import { MATERIAL } from './detail.js';

/** Pillar half sizes: rx sideways, rz front to back. start: knuckle angle in degrees. thumb, index: paths to follow. */
export const POSES = {
  grip: { rx: 0.5, rz: 0.85, index: [[1.05, 1.5, -1.2], [0.62, 1.52, -2.2], [0.1, 1.42, -2.9], [-0.4, 1.3, -3.1]] },
  pull: { rx: 0.5, rz: 0.85, index: [[1.05, 1.5, -1.0], [0.66, 1.5, -1.95], [0.12, 1.42, -2.5], [-0.4, 1.32, -2.55]] }, // grip with the trigger squeezed
  fist: { rx: 0.38, rz: 0.52, start: 12, thumb: [[-0.35, 1.1, 1.0], [-0.95, 1.5, 0.2], [-0.8, 1.6, -0.9]] },
  ball: { rx: 1.2, rz: 1.2, start: 30, heel: 0.6, thumb: [[-0.75, 1.1, 1.7], [-1.6, 1.0, 0.6], [-1.65, 0.8, -0.7]] },
  tube: { rx: 0.85, rz: 0.85, start: 24, heel: 0.5, thumb: [[-0.5, 1.1, 1.4], [-1.28, 1.0, 0.4], [-1.3, 0.8, -0.8]] },
  can: { rx: 1.12, rz: 1.12, start: 28, heel: 0.6, thumb: [[-0.7, 1.1, 1.65], [-1.52, 1.0, 0.55], [-1.55, 0.8, -0.7]] },
  knob: { rx: 0.3, rz: 0.38, start: 0 },
  guard: { rx: 0.88, rz: 0.92, start: 30, heel: 0.6, thumb: [[-0.5, 1.4, 1.55], [-1.3, 1.95, 0.6], [-1.3, 2.3, -0.6]] },
  fore: { rx: 0.5, rz: 0.85, start: 22 },
  mag: { rx: 0.45, rz: 1.25, start: 35 },
  support: { rx: 1.05, rz: 1.35, start: 28, heel: 0.75, thumb: [[-0.2, 1.75, 1.2], [-0.42, 2.05, 0], [-0.25, 2.05, -1.4]] },
  flat: { rx: 2.2, rz: 3.0, start: 34, heel: 0.85, thumb: [[2.0, 2.0, 2.4], [2.1, 2.9, 1.5], [2.2, 3.6, 0.8]] },
  over: { rx: 0.6, rz: 0.75, start: 25 },
  slack: { slack: true },
};
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), X = V(1, 0, 0);
const REST = HAND_BONES.map(b => ({ a: V(b[0], b[1], b[2]), b: V(b[3], b[4], b[5]) })); // finger f (0 thumb..4), phalange k at f * 3 + k
const PAD = [0.42, 0.36, 0.31];

/** Solved pose: matrix takes hand-bone space to the wrap frame; turn[i], at[i] move each phalange in hand-bone space. */
const solved = new Map();
export function handPose(name, scale = 1) {
  const key = name + scale;
  if (!solved.has(key)) solved.set(key, solve(POSES[name], scale));
  return solved.get(key);
}
function solve(pose, scale) {
  const { rx = 1, rz = 1, start = 14, heel = 0.3, thumb, index, slack } = pose, rad = start * Math.PI / 180;
  const matrix = new THREE.Matrix4(), knuckle = REST[6].a;
  if (!slack) {
    const lift = 0.66 * scale, k = V((rx + lift) * Math.cos(rad), 0, -(rz + lift) * Math.sin(rad));
    const y = V(rx * heel + 0.45, -0.55, rz + 3.6).sub(k).normalize(), z = V(Math.cos(rad - 0.45) / rx, 0, -Math.sin(rad - 0.45) / rz).normalize();
    z.addScaledVector(y, -z.dot(y)).normalize();
    const x = V().crossVectors(y, z);
    matrix.makeBasis(x, y, z).scale(V(scale, scale, scale));
    matrix.setPosition(k.sub(knuckle.clone().transformDirection(matrix).multiplyScalar(knuckle.length() * scale)));
  }
  const inverse = matrix.clone().invert(), turn = [], place = [], p = V();
  const gap = q => { p.copy(q).applyMatrix4(matrix); const a = Math.hypot(p.x / rx, p.z / rz), b = Math.hypot(p.x / (rx * rx), p.z / (rz * rz)); return a * (a - 1) / Math.max(b, 1e-6) / scale; };
  for (let f = 0; f < 5; f++) {
    const path = f === 0 ? thumb || (slack ? null : [[-rx * 0.5 - 0.1, 1.2, rz + 0.65], [-rx - 0.42, 1.55, 0], [-rx - 0.25, 1.4, -rz - 0.5]]) : f === 1 ? index : null;
    const track = path && path.map(q => V(...q).applyMatrix4(inverse));
    let from = REST[f * 3].a.clone(), bend = 0; const q = new THREE.Quaternion();
    for (let k = 0; k < 3; k++) {
      const r = REST[f * 3 + k], along = V().subVectors(k < 2 ? REST[f * 3 + k + 1].a : r.b, r.a), tip = V();
      if (track) { // aim at the point of the path one bone length away
        const goal = follow(track, from, along.length());
        q.multiply(new THREE.Quaternion().setFromUnitVectors(along.clone().applyQuaternion(q).normalize(), goal.sub(from).normalize()).premultiply(q.clone().invert()).multiply(q));
      } else if (slack) { bend += f ? 0.28 + k * 0.1 + f * 0.03 : 0.12; q.setFromAxisAngle(X, bend); }
      else {
        const first = k ? 0 : -0.3, last = k === 0 ? 1.55 : 1.75, step = 0.03;
        let turnBy = first;
        for (; turnBy < last; turnBy += step) {
          q.setFromAxisAngle(X, bend + turnBy + step); tip.copy(along).applyQuaternion(q).add(from);
          if (gap(tip) < PAD[k] || gap(p.copy(along).multiplyScalar(0.55).applyQuaternion(q).add(from).clone()) < PAD[k] * 0.92) break;
        }
        bend += turnBy; q.setFromAxisAngle(X, bend);
      }
      turn.push(q.clone()); place.push(from.clone());
      from = along.applyQuaternion(q).add(from);
    }
  }
  return { matrix, turn, place };
}
/** First point on a polyline at distance d from p, extending its last segment. */
function follow(path, p, d) {
  for (let i = 0; i < path.length; i++) {
    if (path[i].distanceTo(p) < d && i < path.length - 1) continue;
    const a = i ? path[i - 1] : p, b = path[i];
    if (!i || a.distanceTo(p) >= d) return b.clone();
    let lo = 0, hi = 4; // beyond b when the path is short
    for (let s = 0; s < 24; s++) { const m = (lo + hi) / 2; if (a.clone().lerp(b, m).distanceTo(p) < d) lo = m; else hi = m; }
    return a.clone().lerp(b, hi);
  }
}

const FP_SCALE = 0.9;
// Baked hand slots in first person: [colour, gloss, material]. A touch lighter than on the soldier, so fingers read against dark guns.
const GLOVE = [0x6b5f4a, 0.14, MATERIAL.leather], PALM = [0x4c4338, 0.24, MATERIAL.leather], GUARD = [0x35332d, 0.34, MATERIAL.polymer], TRIM = [0x3a342a, 0.16, MATERIAL.nylon];
const HAND_SLOTS = { 8: GLOVE, 9: PALM, 11: GUARD };

/** Things sewn to the glove, in hand-bone space: moulded knuckles, finger pads and the wrist strap. Returns [{part, joint}], joint -1 is the hand. */
function gloveParts() {
  const out = [], add = (joint, [hex, gloss, material], edge, fn) => { const b = new MeshBuilder().paint(hex, gloss, edge, material); fn(b); out.push({ part: b, joint }); };
  const m = new THREE.Matrix4(), y = V(), z = V(), x = V();
  const onBack = (b, j, t, lift, fn) => { // y along the phalange, z out of the back of the finger
    const r = REST[j]; y.subVectors(r.b, r.a).normalize(); z.set(0, 0, 1).addScaledVector(y, -y.z).normalize(); x.crossVectors(y, z);
    m.makeBasis(x, y, z).setPosition(V().lerpVectors(r.a, r.b, t).addScaledVector(z, lift)); b.with(m, fn);
  };
  for (let f = 1; f < 5; f++) {
    const s = f === 4 ? 0.84 : f === 1 ? 1 : 1.04;
    add(-1, GUARD, 1, b => onBack(b, f * 3, 0, 0.3, () => b.ball(0, 0, 0, 0.44 * s, 0.5 * s, 0.24, 12, 7)));
    add(f * 3, PALM, 1, b => onBack(b, f * 3, 0.58, 0.27 * s, () => b.ball(0, 0, 0, 0.3 * s, 0.34, 0.17, 10, 6)));
    add(f * 3 + 1, PALM, 1, b => onBack(b, f * 3 + 1, 0.5, 0.22 * s, () => b.ball(0, 0, 0, 0.27 * s, 0.27, 0.15, 10, 6)));
  }
  // Knitted cuff that swallows the wrist joint, with a hook-and-loop strap across the back.
  const rings = (b, rows, seg = 24, caps = false) => b.loft(rows.map(([h, w, d, c]) => ring([0.05, h, c], [w, 0, 0], [0, 0, d], seg, 0.12)), { caps });
  add(-1, GLOVE, 1, b => rings(b, [[-1.3, 1.5, 0.98, -0.3], [-1.0, 1.53, 1.08, -0.24], [-0.5, 1.4, 1.04, -0.1], [-0.1, 1.19, 0.94, 0], [0.12, 1.02, 0.85, 0.03], [0.32, 0.86, 0.72, 0.04], [0.4, 0.5, 0.42, 0.04]], 24, true));
  add(-1, TRIM, 1, b => rings(b, [[-0.46, 1.4, 1.05, -0.08], [-0.44, 1.45, 1.1, -0.08], [-0.02, 1.32, 1.03, 0.02], [0, 1.27, 0.98, 0.02]]));
  add(-1, GUARD, 1.5, b => b.at(0.35, -0.24, 1.05, 0.12, 0, 0, () => b.box(0, 0, 0, 1.05, 0.46, 0.12, 0.04)));
  return out;
}
/** Baked hand plus the sewn parts as flat arrays, still in the rest pose. */
function handSource() {
  const mesh = HAND_MESH(), parts = gloveParts(), base = mesh.position.length / 3, n = base + parts.reduce((a, p) => a + p.part.pos.length / 3, 0);
  const position = new Float32Array(n * 3), normal = new Float32Array(n * 3), colour = new Float32Array(n * 3), gloss = new Float32Array(n), surface = new Uint8Array(n), joints = new Uint8Array(n * 4), weights = new Uint8Array(n * 4);
  position.set(mesh.position); joints.set(mesh.joints); weights.set(mesh.weights);
  for (let i = 0; i < base * 3; i++) normal[i] = mesh.normal[i] / 127;
  for (let i = 0; i < base; i++) {
    const [hex, g, m] = HAND_SLOTS[mesh.slot[i]] ?? TRIM, c = hexToLinear(hex), k = mesh.shade[i] / 255 * 1.6;
    for (let a = 0; a < 3; a++) colour[i * 3 + a] = Math.min(1, c[a] * k);
    gloss[i] = g; surface[i] = m;
  }
  const index = []; let o = base; // the baked stub that filled the soldier's sleeve (slot 4) stays out, the sewn cuff takes over at the wrist
  for (let t = 0; t < mesh.index.length; t += 3) if (mesh.slot[mesh.index[t]] !== 4 && mesh.position[mesh.index[t] * 3 + 1] < -0.3) index.push(mesh.index[t], mesh.index[t + 1], mesh.index[t + 2]);
  for (const { part, joint } of parts) {
    position.set(part.pos, o * 3); normal.set(part.nor, o * 3); colour.set(part.col, o * 3); gloss.set(part.gls, o); surface.set(part.mat, o);
    const count = part.pos.length / 3; for (let i = 0; i < count; i++) { joints[(o + i) * 4] = joint + 1; weights[(o + i) * 4] = 255; }
    for (const i of part.idx) index.push(o + i);
    o += count;
  }
  const mirrored = index.map((v, i, a) => a[i - i % 3 + [0, 2, 1][i % 3]]), attribute = (a, size) => new THREE.BufferAttribute(a, size);
  return { mesh: { position, normal, joints, weights }, colour: attribute(colour, 3), gloss: attribute(gloss, 1), surface: attribute(surface, 1), index: attribute(new Uint16Array(index), 1), flipped: attribute(new Uint16Array(mirrored), 1) };
}
let source = null;
const cache = new Map();
/** Cached first-person hand: {geometry, pos, rot}. The mesh turns about its own wrist, which is its origin: the forearm leaves
 *  along +Y, the back of the hand faces +Z. pos and rot put it in the wrap frame. All hands of a side share their vertex order. */
export function handGeometry(name, left) {
  const key = name + (left ? 'L' : 'R');
  if (cache.has(key)) return cache.get(key);
  source ||= handSource();
  const { mesh } = source, pose = handPose(name, FP_SCALE), n = mesh.position.length / 3, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  const p = V(), q = V(), sum = V(), nsum = V(), side = left ? -1 : 1;
  for (let i = 0; i < n; i++) {
    p.fromArray(mesh.position, i * 3); q.fromArray(mesh.normal, i * 3).normalize(); sum.set(0, 0, 0); nsum.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const w = mesh.weights[i * 4 + k] / 255, j = mesh.joints[i * 4 + k] - 1;
      if (!w) continue;
      if (j < 0) { sum.addScaledVector(p, w); nsum.addScaledVector(q, w); continue; }
      sum.addScaledVector(_a.subVectors(p, REST[j].a).applyQuaternion(pose.turn[j]).add(pose.place[j]), w); nsum.addScaledVector(_a.copy(q).applyQuaternion(pose.turn[j]), w);
    }
    sum.multiplyScalar(FP_SCALE); nsum.normalize();
    pos[i * 3] = sum.x * side; pos[i * 3 + 1] = sum.y; pos[i * 3 + 2] = sum.z; nor[i * 3] = nsum.x * side; nor[i * 3 + 1] = nsum.y; nor[i * 3 + 2] = nsum.z;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('color', source.colour);
  g.setAttribute('gloss', source.gloss); g.setAttribute('surface', source.surface); g.setIndex(left ? source.flipped : source.index);
  const at = V(), rot = new THREE.Quaternion(); pose.matrix.decompose(at, rot, V()); at.x *= side; rot.y *= side; rot.z *= side;
  cache.set(key, { geometry: g, pos: at, rot });
  return cache.get(key);
}
const _a = V();

const MOVES = ['position', 'normal'];
/** A hand on its way between grips: fingers open and close instead of swapping. */
export class HandMorph {
  constructor(left) {
    const like = handGeometry('grip', left).geometry, g = this.geometry = new THREE.BufferGeometry(), n = like.attributes.position.count;
    for (const name of ['color', 'gloss', 'surface']) g.setAttribute(name, like.attributes[name]);
    for (const name of MOVES) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(like.attributes[name].array), 3).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(like.index); this.n = n * 3;
  }
  /** a to b by u, then towards c by k. */
  mix(a, b, u, c, k) {
    for (const name of MOVES) {
      const out = this.geometry.attributes[name], o = out.array, A = a.geometry.attributes[name].array, B = b.geometry.attributes[name].array, C = c.geometry.attributes[name].array, wc = k, wb = u * (1 - k), wa = 1 - wb - wc;
      for (let i = 0; i < this.n; i++) o[i] = A[i] * wa + B[i] * wb + C[i] * wc;
      out.needsUpdate = true;
    }
    return this.geometry;
  }
}

// First-person shirts, deeper than the soldier's so a sleeve in the sun does not melt into the sand.
const SHIRT = [0x7c7156, 0x47566b, 0x85603c], SKIN = 0xa67d62;
const sleeveCache = new Map();
/** Height of the cloth above the arm in inches: soft rolls with tight valleys between them, bunched at the cuff and the elbow. */
function folds(a, z) {
  const warp = Math.sin(a * 2 + z * 0.7) * 0.35 + Math.sin(a + 1.3 - z * 0.45) * 0.5 + Math.sin(a * 3 - z * 1.1 + 2) * 0.16;
  const roll = t => Math.sqrt(Math.sin(t * Math.PI) ** 2 + 0.02); // creases are narrow, the cloth between them is full
  const cuff = Math.exp(-((z - 3.6) ** 2) / 2.2), mid = Math.exp(-((z - 7.2) ** 2) / 9), around = 0.55 + 0.45 * Math.sin(a * 2 + z * 0.9 + 0.6);
  return roll(z * 0.95 + warp) * 0.2 * cuff + roll(z * 0.42 + warp * 0.9 + a * 0.32) * 0.32 * mid * around + roll(z * 0.3 - a * 0.6 + warp * 0.5) * 0.13
    + roll(z * 1.35 + a * 0.8 + warp * 2.2) * 0.05 * (0.4 + 0.6 * around); // small wrinkles across the big rolls
}
/** Cached first-person forearm: wrist at the origin, elbow towards +Z, back of the arm towards +Y. */
export function sleeveGeometry(team, left) {
  const key = team * 2 + (left ? 1 : 0);
  if (sleeveCache.has(key)) return sleeveCache.get(key);
  const b = new MeshBuilder(), side = left ? -1 : 1, seg = 40;
  // Bare wrist between glove and cuff: wide and flat, with the two tendons and the knob of the ulna.
  b.paint(SKIN, 0.16, 1, MATERIAL.plain); // the skin texture is made for faces across a street, up close it reads as orange peel
  const wrist = [[0.6, 1.0, 0.78], [1.1, 1.04, 0.81], [1.7, 1.07, 0.84], [2.4, 1.13, 0.9], [3.2, 1.25, 1.0]];
  b.loft(wrist.map(([z, w, h], i) => ring([0, 0, z], [w, 0, 0], [0, h, 0], seg, 0.15).map(([x, y, q]) => { const c = x * side; return [x, y + (y < 0 ? -0.05 * Math.exp(-((Math.abs(x - 0.1) - 0.22) ** 2) * 60) : 0.12 * Math.exp(-((c + 0.72) ** 2) * 9 - ((z - 1) ** 2) * 1.6)), q]; })), { caps: false });
  // Glove cuff: bends with the forearm, so the wrist never opens a gap.
  b.paint(GLOVE[0], GLOVE[1], 1, GLOVE[2]);
  b.loft([[-0.95, 0.3, 0.26], [-0.8, 0.68, 0.58], [-0.45, 0.98, 0.8], [0, 1.08, 0.87], [0.5, 1.09, 0.87], [0.9, 1.12, 0.89], [0.93, 1.17, 0.94], [1.12, 1.17, 0.94], [1.15, 1.12, 0.89], [1.13, 1.0, 0.76]].map(([z, w, h]) => ring([0, 0, z], [w, 0, 0], [0, h, 0], 28, 0.15)), { caps: false });
  // Shirt sleeve. Radii widen towards the elbow, the underside hangs a little.
  const profile = [[2.04, 1.12, 0.92], [2.0, 1.32, 1.12], [2.08, 1.4, 1.2], [2.85, 1.44, 1.24], [2.92, 1.38, 1.18], [3.02, 1.4, 1.2]], rows = 52, end = 17;
  for (let i = 1; i <= rows; i++) { const u = i / rows, z = 3.02 + (end - 3.02) * u ** 1.25, k = 1 - Math.exp(-(z - 3) * 0.32); profile.push([z, 1.4 + 0.58 * k, 1.2 + 0.64 * k]); }
  const point = (r, a, out) => { const [z, w, h] = profile[r], f = r < 5 ? 0 : folds(a * side, z) * Math.min(1, (z - 2.9) * 1.4), c = Math.cos(a), s = Math.sin(a); return out.set(c * (w + f), s * (h + f) - (s < 0 ? 0.12 * Math.min(1, (z - 2) * 0.15) : 0) * -s, z); };
  const p = V(), u = V(), v = V(), q = V();
  b.paint(SHIRT[team], 0.05, 1, MATERIAL.cloth);
  const first = b.pos.length / 3, n = profile.length;
  for (let r = 0; r < n; r++) for (let k = 0; k < seg; k++) {
    const a = k / seg * Math.PI * 2, r0 = Math.max(0, r - 1), r1 = Math.min(n - 1, r + 1);
    point(r, a, p); u.subVectors(point(r, a + 0.08, u), point(r, a - 0.08, q)); v.subVectors(point(r1, a, v), point(r0, a, q)); u.cross(v);
    const h = r < 5 ? 0.14 : folds(a * side, profile[r][0]), hollow = r < 5 ? (r === 0 ? 0.25 : r === 4 ? 0.55 : 1.02) : 0.58 + 0.5 * Math.min(1, h / 0.32); // creases hold shadow
    b.vertex(p.x, p.y, p.z, u.x, u.y, u.z, hollow);
  }
  for (let r = 0; r < n - 1; r++) for (let k = 0; k < seg; k++) { const l = (k + 1) % seg, o = first + r * seg; b.quad(o + k, o + l, o + seg + l, o + seg + k); }
  if (left) { // field watch on the bare wrist
    b.paint(0x24221f, 0.3, 1.3, MATERIAL.nylon);
    b.loft([[1.42, 0.02], [1.43, 0.09], [1.83, 0.09], [1.84, 0.02]].map(([z, t]) => ring([0, 0, z], [1.1 + t, 0, 0], [0, 0.86 + t, 0], 24, 0.15)), { caps: false });
    b.at(0, 0.98, 1.64, 0, 0, 0, () => b.at(0, 0, 0, Math.PI / 2, 0, 0, () => {
      b.paint(0x2a2b2c, 0.5, 1.8, MATERIAL.metal).lathe([[0, 0.08], [0.56, 0.08], [0.62, 0.02], [0.62, -0.14], [0.54, -0.2], [0.48, -0.2], [0.47, -0.17]], 0, 0, 24);
      b.paint(0x1a2320, 0.9, 1, MATERIAL.glass).lathe([[0.48, -0.17], [0, -0.17]], 0, 0, 24);
    }));
    b.paint(0xb9b59a, 0.2, 1, MATERIAL.plain); b.box(0.1, 1.155, 1.6, 0.24, 0.006, 0.035, 0); b.box(-0.02, 1.155, 1.52, 0.035, 0.006, 0.28, 0);
  }
  const g = b.build(); g.scale(FP_SCALE, FP_SCALE, FP_SCALE);
  sleeveCache.set(key, g);
  return g;
}
