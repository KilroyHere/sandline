// Gloved hands and sleeves for first person, and finger poses for both views.
//
// Poses are described in a "wrap frame": the held object is a pillar along +Y through the origin (index
// finger at the top), fingers reach round its front (-Z) and the wrist leaves at the back (+Z). The baked
// hand closes on that pillar joint by joint until the pads touch, so every grip fits its own object.
// The solver works on a right hand; left hands are its mirror image.
import * as THREE from '../vendor/three.module.min.js';
import { HAND_BONES, HAND_MESH, SLEEVE_MESH, colours, finishes } from './soldier.js';
import { MeshBuilder } from './mesh.js';
import { MATERIAL } from './detail.js';

/** Pillar half sizes: rx sideways, rz front to back. start: knuckle angle in degrees. thumb, index: paths to follow. */
export const POSES = {
  grip: { rx: 0.5, rz: 0.85, index: [[1.05, 1.5, -1.2], [0.62, 1.52, -2.2], [0.1, 1.42, -2.9], [-0.4, 1.3, -3.1]] },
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
let source = null;
const cache = new Map();
/** Cached first-person hand: {geometry, wrist}. */
export function handGeometry(name, left) {
  const key = name + (left ? 'L' : 'R');
  if (cache.has(key)) return cache.get(key);
  source ||= (() => { const mesh = HAND_MESH(); return { mesh, colour: colours(mesh, 0), index: new THREE.BufferAttribute(mesh.index, 1), flipped: new THREE.BufferAttribute(mesh.index.map((v, i, a) => a[i - i % 3 + [0, 2, 1][i % 3]]), 1), ...finishes(mesh) }; })();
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
    sum.applyMatrix4(pose.matrix); nsum.transformDirection(pose.matrix);
    pos[i * 3] = sum.x * side; pos[i * 3 + 1] = sum.y; pos[i * 3 + 2] = sum.z; nor[i * 3] = nsum.x * side; nor[i * 3 + 1] = nsum.y; nor[i * 3 + 2] = nsum.z;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('color', source.colour);
  g.setAttribute('gloss', source.gloss); g.setAttribute('surface', source.surface); g.setIndex(left ? source.flipped : source.index);
  const wrist = V().setFromMatrixPosition(pose.matrix); wrist.x *= side;
  const back = V(0, 0, 1).transformDirection(pose.matrix); back.x *= side;
  cache.set(key, { geometry: g, wrist, back });
  return cache.get(key);
}
const _a = V();

const sleeveCache = new Map();
let sleeve = null;
/** Cached first-person forearm: wrist at the origin, elbow towards +Z, back of the arm towards +Y. */
export function sleeveGeometry(team, left) {
  const key = team * 2 + (left ? 1 : 0);
  if (sleeveCache.has(key)) return sleeveCache.get(key);
  sleeve ||= SLEEVE_MESH();
  const side = left ? -1 : 1, g = new THREE.BufferGeometry(), f = finishes(sleeve);
  g.setAttribute('position', new THREE.BufferAttribute(sleeve.position.map((v, i) => (i % 3 ? v : v * side) * FP_SCALE), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(sleeve.normal, (v, i) => (i % 3 ? v : v * side) / 127), 3));
  g.setAttribute('color', colours(sleeve, team)); g.setAttribute('gloss', f.gloss); g.setAttribute('surface', f.surface);
  g.setIndex(new THREE.BufferAttribute(left ? sleeve.index.map((v, i, a) => a[i - i % 3 + [0, 2, 1][i % 3]]) : sleeve.index, 1));
  let out = g;
  if (left) { // wristwatch over the cuff
    const b = new MeshBuilder();
    b.append(g).paint(0x1c1d1f, 0.4, 1.4, MATERIAL.leather);
    const r = 1.42;
    b.hull([[-0.9, r - 0.12, r - 0.04], [-0.95, r, r + 0.08], [-1.65, r + 0.04, r + 0.12], [-1.7, r - 0.08, r]], 18, 0.1, { caps: false });
    b.paint(0x202225, 0.5, 1.6, MATERIAL.polymer).at(0, r + 0.16, 1.3, 0, 0, 0, () => { b.cyl(0, 0, 0, 0, 0.1); b.box(0, 0, 0, 1.1, 0.28, 1.15, 0.12); });
    b.paint(0x3d5c55, 0.9, 1, MATERIAL.glass).box(0, r + 0.31, 1.3, 0.78, 0.05, 0.8, 0.02);
    out = b.build();
  }
  sleeveCache.set(key, out);
  return out;
}
