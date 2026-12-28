// Offline mesh toolkit for the soldier bake: smoothing, subdivision, implicit surfaces, draped panels,
// crease-aware normals, ray casts and simplification. A part is { pos: number[], idx: number[] }.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { MeshoptSimplifier } from 'meshoptimizer';

export const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = a => Math.hypot(a[0], a[1], a[2]);
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const at = (p, i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];

const hash = (x, y, z) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177); h = Math.imul(h ^ (h >>> 13), 1103515245); return ((h ^ (h >>> 16)) >>> 0) / 4294967295 * 2 - 1; };
/** Smooth value noise, -1..1. */
export function noise(x, y, z) {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), f = t => t * t * t * (t * (t * 6 - 15) + 10), u = f(x - X), v = f(y - Y), w = f(z - Z);
  const c = (i, j, k) => hash(X + i, Y + j, Z + k), row = (j, k) => mix(c(0, j, k), c(1, j, k), u);
  return mix(mix(row(0, 0), row(1, 0), v), mix(row(0, 1), row(1, 1), v), w);
}

export function normals({ pos, idx }) {
  const n = new Float64Array(pos.length);
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]], f = cross(sub(at(pos, b), at(pos, a)), sub(at(pos, c), at(pos, a)));
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) n[i * 3 + k] += f[k];
  }
  for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; }
  return n;
}

const link = part => part.links ||= (() => {
  const s = Array.from({ length: part.pos.length / 3 }, () => new Set());
  for (let t = 0; t < part.idx.length; t += 3) for (let k = 0; k < 3; k++) { const a = part.idx[t + k], b = part.idx[t + (k + 1) % 3]; s[a].add(b); s[b].add(a); }
  return s.map(x => [...x]);
})();
/** Taubin smoothing (keeps volume); amount(i) 0..1 per vertex. */
export function relax(part, steps, amount = () => 1, shrink = false) {
  const links = link(part), n = links.length, w = Float64Array.from({ length: n }, (_, i) => amount(i));
  for (let s = 0; s < steps; s++) for (const k of shrink ? [0.5] : [0.5, -0.52]) {
    const src = part.pos.slice();
    for (let i = 0; i < n; i++) {
      if (!w[i] || !links[i].length) continue;
      for (let a = 0; a < 3; a++) { let m = 0; for (const j of links[i]) m += src[j * 3 + a]; part.pos[i * 3 + a] += (m / links[i].length - src[i * 3 + a]) * k * w[i]; }
    }
  }
  return part;
}
/** Averages a per-vertex scalar over the surface. */
export function blurField(part, field, steps) {
  const links = link(part);
  for (let s = 0; s < steps; s++) { const src = field.slice(); for (let i = 0; i < src.length; i++) { let m = src[i] * 2, c = 2; for (const j of links[i]) { m += src[j]; c++; } field[i] = m / c; } }
  return field;
}

/** Splits every triangle in four; extra is an array of per-vertex arrays averaged along edges. */
export function subdivide(part, extra = []) {
  const pos = part.pos.slice(), idx = [], mids = new Map(), out = extra.map(e => e.slice());
  const mid = (a, b) => {
    const key = a < b ? a * 1e6 + b : b * 1e6 + a;
    if (!mids.has(key)) {
      mids.set(key, pos.length / 3);
      for (let k = 0; k < 3; k++) pos.push((part.pos[a * 3 + k] + part.pos[b * 3 + k]) / 2);
      out.forEach((e, i) => e.push(blendExtra(extra[i][a], extra[i][b])));
    }
    return mids.get(key);
  };
  for (let t = 0; t < part.idx.length; t += 3) {
    const [a, b, c] = part.idx.slice(t, t + 3), ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
    idx.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }
  return [{ pos, idx }, ...out];
}
function blendExtra(a, b) {
  if (typeof a === 'number') return (a + b) / 2;
  const m = new Map(); // weight maps
  for (const s of [a, b]) for (const [k, v] of s) m.set(k, (m.get(k) || 0) + v / 2);
  return m;
}

/** Drops unused vertices. Returns { part, from }: from[i] = old index. */
export function compact(pos, idx) {
  const map = new Map(), from = [], out = [];
  const ids = idx.map(i => { if (!map.has(i)) { map.set(i, from.length); from.push(i); out.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); } return map.get(i); });
  return { part: { pos: out, idx: ids }, from };
}

/** Ray caster over one or more parts. */
export function caster(...parts) {
  const pos = [], idx = [];
  for (const p of parts) { const base = pos.length / 3; for (const v of p.pos) pos.push(v); for (const i of p.idx) idx.push(base + i); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  const bvh = new MeshBVH(g), ray = new THREE.Ray(), target = {};
  return {
    /** Distance to the first hit, or null. */
    hit(o, d, far = Infinity) { ray.origin.set(...o); ray.direction.set(...d).normalize(); const h = bvh.raycastFirst(ray, THREE.DoubleSide, 0, far); return h ? h.distance : null; },
    nearest(p) { return bvh.closestPointToPoint(new THREE.Vector3(...p), target).distance; },
  };
}

/**
 * Panel draped over a surface. map(u, v) gives { o, d }: a ray from outside towards the body. The hit depths
 * are smoothed so the panel spans hollows the way stiff fabric does, then lifted by offset(u, v).
 */
export function drape(target, nu, nv, map, { offset = 0.3, thick = 0.3, blur = 6, closed = false, bevel = 0.35, hug = false } = {}) {
  const us = grid(nu, closed), vs = grid(nv, false), rays = [], depth = [];
  for (const v of vs) for (const u of us) { const r = map(u, v); r.d = unit(r.d); rays.push(r); depth.push(target.hit(r.o, r.d)); }
  const W = us.length, H = vs.length, id = (i, j) => (closed ? (i + W) % W : clamp(i, 0, W - 1)) + clamp(j, 0, H - 1) * W;
  const known = depth.filter(d => d !== null), mean = known.reduce((a, b) => a + b, 0) / known.length;
  let d = depth.map(x => x ?? mean);
  const floor = d.slice();
  for (let s = 0; s < blur; s++) { const q = d.slice(); for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const m = (q[id(i, j)] * 2 + q[id(i - 1, j)] + q[id(i + 1, j)] + q[id(i, j - 1)] + q[id(i, j + 1)]) / 6; d[id(i, j)] = hug ? m : Math.min(m, floor[id(i, j)]); } }
  const pos = [], idx = [], put = (k, lift) => { const r = rays[k], p = add(r.o, r.d, d[k] - lift); pos.push(...p); return pos.length / 3 - 1; };
  const lift = (i, j) => (typeof offset === 'function' ? offset(us[i], vs[j]) : offset), edge = (i, j) => (!closed && (i === 0 || i === W - 1)) || j === 0 || j === H - 1;
  const top = [], low = [];
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const k = id(i, j), l = lift(i, j); top[k] = put(k, edge(i, j) ? l - thick * bevel : l); low[k] = edge(i, j) ? put(k, l - thick) : -1; }
  const quad = (a, b, c, e) => idx.push(a, b, c, a, c, e);
  const nx = closed ? W : W - 1;
  for (let j = 0; j < H - 1; j++) for (let i = 0; i < nx; i++) quad(top[id(i, j)], top[id(i + 1, j)], top[id(i + 1, j + 1)], top[id(i, j + 1)]);
  for (let i = 0; i < nx; i++) { quad(low[id(i, 0)], low[id(i + 1, 0)], top[id(i + 1, 0)], top[id(i, 0)]); quad(top[id(i, H - 1)], top[id(i + 1, H - 1)], low[id(i + 1, H - 1)], low[id(i, H - 1)]); }
  if (!closed) for (let j = 0; j < H - 1; j++) { quad(top[id(0, j)], top[id(0, j + 1)], low[id(0, j + 1)], low[id(0, j)]); quad(low[id(W - 1, j)], low[id(W - 1, j + 1)], top[id(W - 1, j + 1)], top[id(W - 1, j)]); }
  // Wind outward: the surface must face back along the rays.
  const k = top[id(W >> 1, H >> 1)], n = normals({ pos, idx });
  if (n[k * 3] * rays[id(W >> 1, H >> 1)].d[0] + n[k * 3 + 1] * rays[id(W >> 1, H >> 1)].d[1] + n[k * 3 + 2] * rays[id(W >> 1, H >> 1)].d[2] > 0) for (let t = 0; t < idx.length; t += 3) [idx[t], idx[t + 1]] = [idx[t + 1], idx[t]];
  return { pos, idx };
}
function grid(n, closed) { // open grids get a narrow border row for the rounded edge
  if (closed) return Array.from({ length: n }, (_, i) => i / n);
  const b = Math.min(0.06, 0.3 / n);
  return [0, ...Array.from({ length: n - 1 }, (_, i) => b + (1 - 2 * b) * i / (n - 2)), 1];
}

/** Surface-nets polygoniser: sdf < 0 is inside. */
export function nets(sdf, lo, hi, cell) {
  const n = [0, 1, 2].map(a => Math.ceil((hi[a] - lo[a]) / cell) + 1), at3 = (i, j, k) => i + n[0] * (j + n[1] * k), val = new Float64Array(n[0] * n[1] * n[2]);
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) val[at3(i, j, k)] = sdf(lo[0] + i * cell, lo[1] + j * cell, lo[2] + k * cell);
  const pos = [], idx = [], cellV = new Map();
  for (let k = 0; k < n[2] - 1; k++) for (let j = 0; j < n[1] - 1; j++) for (let i = 0; i < n[0] - 1; i++) {
    let c = 0; const p = [0, 0, 0];
    for (let e = 0; e < 12; e++) {
      const ax = e >> 2, u = e & 1, v = e >> 1 & 1, a = [0, 0, 0]; a[(ax + 1) % 3] = u; a[(ax + 2) % 3] = v; const b = a.slice(); b[ax] = 1;
      const va = val[at3(i + a[0], j + a[1], k + a[2])], vb = val[at3(i + b[0], j + b[1], k + b[2])];
      if ((va < 0) === (vb < 0)) continue;
      const t = va / (va - vb); for (let q = 0; q < 3; q++) p[q] += a[q] + (b[q] - a[q]) * t; c++;
    }
    if (c) { cellV.set(at3(i, j, k), pos.length / 3); pos.push(lo[0] + (i + p[0] / c) * cell, lo[1] + (j + p[1] / c) * cell, lo[2] + (k + p[2] / c) * cell); }
  }
  for (let k = 1; k < n[2] - 1; k++) for (let j = 1; j < n[1] - 1; j++) for (let i = 1; i < n[0] - 1; i++) for (let ax = 0; ax < 3; ax++) {
    const s = [0, 0, 0]; s[ax] = 1; const a = val[at3(i, j, k)] < 0, b = val[at3(i + s[0], j + s[1], k + s[2])] < 0;
    if (a === b) continue;
    const u = [0, 0, 0], v = [0, 0, 0]; u[(ax + 1) % 3] = 1; v[(ax + 2) % 3] = 1;
    const q = [cellV.get(at3(i, j, k)), cellV.get(at3(i - u[0], j - u[1], k - u[2])), cellV.get(at3(i - u[0] - v[0], j - u[1] - v[1], k - u[2] - v[2])), cellV.get(at3(i - v[0], j - v[1], k - v[2]))];
    if (!a) q.reverse();
    idx.push(q[0], q[1], q[2], q[0], q[2], q[3]);
  }
  return { pos, idx };
}

/** Splits vertices whose faces meet at more than angle radians. Returns { pos, nor, idx, from }. */
export function crease(part, angle) {
  const { pos, idx } = part, cos = Math.cos(angle), faces = idx.length / 3, fn = [], around = new Map(), key = i => `${pos[i * 3].toFixed(4)},${pos[i * 3 + 1].toFixed(4)},${pos[i * 3 + 2].toFixed(4)}`, keys = idx.map(key);
  for (let f = 0; f < faces; f++) { const a = at(pos, idx[f * 3]); fn.push(cross(sub(at(pos, idx[f * 3 + 1]), a), sub(at(pos, idx[f * 3 + 2]), a))); for (let k = 0; k < 3; k++) { const s = keys[f * 3 + k]; around.get(s)?.push(f) ?? around.set(s, [f]); } }
  const un = fn.map(unit), out = { pos: [], nor: [], idx: [], from: [] }, seen = new Map();
  for (let c = 0; c < idx.length; c++) {
    const f = c / 3 | 0; let n = [0, 0, 0];
    for (const g of around.get(keys[c])) if (dot(un[f], un[g]) > cos) n = add(n, fn[g]);
    n = unit(n);
    const id = `${keys[c]}|${n.map(v => v.toFixed(2))}`;
    if (!seen.has(id)) { seen.set(id, out.from.length); out.from.push(idx[c]); out.pos.push(...at(pos, idx[c])); out.nor.push(...n); }
    out.idx.push(seen.get(id));
  }
  return out;
}

/** Simplifies towards `target` triangles, preserving the shading normals. Returns new indices. */
export async function simplify(pos, nor, idx, target, { error = 0.02, normalWeight = 0.5, lock = null, border = false } = {}) {
  await MeshoptSimplifier.ready;
  const [out] = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(idx), Float32Array.from(pos), 3, Float32Array.from(nor), 3, [normalWeight, normalWeight, normalWeight], lock, Math.floor(target) * 3, error, border ? ['LockBorder'] : []);
  return Array.from(out);
}
