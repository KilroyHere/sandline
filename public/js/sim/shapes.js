// Things lying about town: how they look, what they weigh, how they collide and how they break.
// Every shape is built standing up (+Y), in inches, with the origin at its middle.
import * as THREE from '../vendor/three.module.min.js';
import { MeshBuilder } from '../models/mesh.js';
import { M } from './common.js';
import { W } from '../weapons.js';

const PI = Math.PI, TAU = PI * 2;
const upright = (b, fn) => b.at(0, 0, 0, PI / 2, 0, 0, fn);       // MeshBuilder.lathe runs along -Z, turn that up
const jitter = (i, k = 1) => { const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); };

// ---- vessels: [radius, height] going up the outside. Walls have thickness, so the mouth is really open.
const POT = { t: .42, rows: [[3.1, -7], [4.6, -5.4], [5.7, -2.6], [5.9, 0], [5.2, 2.9], [3.7, 4.9], [3.2, 5.7], [3.9, 6.7], [4.1, 7]], hex: 0x94604a, inner: 0x4e3428, split: 4 };
const JAR = { t: .45, rows: [[3.6, -9], [4.4, -7.6], [5.5, -3], [5.9, 1.5], [5.2, 5], [3.6, 7], [3.3, 7.7], [3.9, 8.7], [4.1, 9]], hex: 0xa88d6d, inner: 0x5e4c3a, split: 4 };
const BOTTLE = { t: .16, rows: [[1.38, -4.7], [1.5, -4.5], [1.5, 1.1], [1.36, 1.9], [.75, 3.0], [.55, 3.5], [.52, 4.4], [.62, 4.45], [.62, 4.75]], hex: 0x2f5a35, inner: 0x1c3a22, split: 4 };

function vessel(b, v, seg, gloss, bands) {
  const up = v.rows, top = up[up.length - 1], inside = up.slice().reverse().map(([r, y]) => [Math.max(.05, r - v.t), y]);
  b.paint(v.hex, gloss, 1.15);
  upright(b, () => b.lathe([[0, up[0][1]], ...up], 0, 0, seg, .7));
  b.paint(v.hex, gloss, 1.1); upright(b, () => b.lathe([top, inside[0]], 0, 0, seg));
  b.paint(v.inner, gloss * .5, 1); upright(b, () => b.lathe([...inside.slice(0, -1), [inside.at(-1)[0], up[0][1] + v.t], [0, up[0][1] + v.t]], 0, 0, seg, .8));
  bands?.(b);
}
const ringBand = (b, hex, gloss, pts, seg) => { b.paint(hex, gloss, 1.1); upright(b, () => b.lathe(pts, 0, 0, seg, .7)); };

function pot() {
  const b = new MeshBuilder();
  vessel(b, POT, 18, .12, b => { ringBand(b, 0xc8b697, .1, [[5.84, -1.1], [5.96, -.9], [5.97, .1], [5.86, .3]], 18); ringBand(b, 0x6b4132, .1, [[5.55, 1.4], [5.62, 1.6], [5.4, 2.3], [5.28, 2.5]], 18); });
  return b.occlude(.45, .6, 5).build();
}
function jar() {
  const b = new MeshBuilder();
  vessel(b, JAR, 18, .1, b => ringBand(b, 0x7c644a, .1, [[5.62, 3.4], [5.7, 3.6], [5.45, 4.3], [5.3, 4.5]], 18));
  for (const s of [-1, 1]) { b.paint(JAR.hex, .1); b.tube([[s * 3.4, 7.4, 0, .5], [s * 5.4, 7.6, 0, .55], [s * 6.3, 5.9, 0, .55], [s * 5.6, 3.6, 0, .5]], 7); }
  return b.occlude(.45, .6, 5).build();
}
function bottle() {
  const b = new MeshBuilder();
  vessel(b, BOTTLE, 14, .92, b => {
    ringBand(b, 0xbdb596, .15, [[1.5, -3.1], [1.54, -3.0], [1.54, .1], [1.5, .2]], 14);            // paper label
    ringBand(b, 0x86483a, .15, [[1.545, -2.0], [1.56, -1.95], [1.56, -1.0], [1.545, -.95]], 14);
  });
  return b.build();
}
function can() {
  const b = new MeshBuilder();
  b.paint(0xb9bcc0, .8, 1.3); upright(b, () => b.lathe([[0, -1.95], [1.2, -1.95], [1.25, -2.1], [1.38, -2.1], [1.45, -1.95], [1.4, -1.85]], 0, 0, 16));
  b.paint(0xd8d2c2, .45, 1.1); upright(b, () => b.lathe([[1.4, -1.85], [1.4, 1.85]], 0, 0, 16));
  b.paint(0xc9c4b4, .45, 1); upright(b, () => b.lathe([[1.412, -.9], [1.415, -.88], [1.415, .88], [1.412, .9]], 0, 0, 16));
  b.paint(0xb9bcc0, .8, 1.3); upright(b, () => b.lathe([[1.4, 1.85], [1.45, 1.95], [1.38, 2.1], [1.25, 2.1], [1.2, 1.95], [0, 1.95]], 0, 0, 16));
  return b.build();
}
function bucket() {
  const b = new MeshBuilder(), zinc = 0x9aa3a6;
  b.paint(zinc, .5, 1.25);
  upright(b, () => b.lathe([[0, -5.2], [3.9, -5.2], [4.0, -5.5], [4.2, -5.5], [4.45, -3.2], [4.6, -3.0], [4.5, -2.8], [5.05, 2.4], [5.2, 2.6], [5.1, 2.8], [5.4, 5.2], [5.7, 5.35], [5.7, 5.6], [5.4, 5.65], [5.25, 5.3]], 0, 0, 18, .5));
  b.paint(0x6d7476, .35, 1); upright(b, () => b.lathe([[5.25, 5.3], [4.0, -5.0], [0, -5.0]], 0, 0, 18, .5));
  b.paint(0x5f6668, .5);
  for (const s of [-1, 1]) b.box(s * 5.55, 4.3, 0, .35, 1.5, 1.6, .1);
  const arc = []; for (let i = 0; i <= 10; i++) { const a = i / 10 * PI; arc.push([Math.cos(a) * 5.7, 4.4 + Math.sin(a) * 1.2, Math.sin(a) * 5.5, .17]); } b.tube(arc, 6); // bail, resting on the rim
  return b.occlude(.5, .6, 5).build();
}
function carton() {
  const b = new MeshBuilder(), k = 0x9d8262;
  b.paint(k, .06, 1.12); b.box(0, 0, 0, 17, 12, 13, .3);
  b.paint(0x8b7152, .06, 1.1); b.box(0, 5.99, 0, 16.6, .12, .28, .02);                              // flap gap
  b.paint(0xb9a27f, .4, 1.05); b.box(0, 6.03, 0, 17.05, .06, 2.1, .02); for (const s of [-1, 1]) b.box(s * 8.5, 4.2, 0, .08, 3.7, 2.1, .02);
  b.paint(0x665038, .05, 1); for (const s of [-1, 1]) { b.box(-4.6, -2.4, s * 6.5, 4.2, 2.6, .06, .02); b.box(5.2, -3.2, s * 6.5, 2.4, .5, .06, .02); b.box(5.2, -2.2, s * 6.5, 2.4, .5, .06, .02); }
  return b.build();
}
function plank() {
  const b = new MeshBuilder();
  b.paint(0x857059, .08, 1.35); b.box(0, 0, 0, 50, 1.2, 6, .14);
  b.paint(0x69553f, .06, 1); for (const [z, x, l] of [[-1.7, -4, 36], [.4, 6, 34], [1.8, -8, 26]]) for (const s of [-1, 1]) b.box(x, s * .6, z, l, .03, .13, .01);
  b.paint(0x57595c, .5); for (const x of [-22.5, 22.5]) for (const z of [-1.6, 1.6]) b.box(x, .61, z, .45, .06, .45, .02);
  return b.build();
}
function stool() {
  const b = new MeshBuilder();
  b.paint(0x73593f, .16, 1.35); b.extrude([[-6.6, -4.6], [-4.6, -6.6], [4.6, -6.6], [6.6, -4.6], [6.6, 4.6], [4.6, 6.6], [-4.6, 6.6], [-6.6, 4.6]], 7.1, 8.7, .22, 'y');
  b.paint(0x604a35, .12, 1.3);
  for (const x of [-1, 1]) for (const z of [-1, 1]) b.tube([[x * 5.9, -8.6, z * 5.9, .72], [x * 4.6, 7.4, z * 4.6, .9]], 7, { round: false });
  for (const s of [-1, 1]) { b.tube([[-5.4, -2.6, s * 5.4, .5], [5.4, -2.6, s * 5.4, .5]], 6); b.tube([[s * 5.2, .2, -5.2, .5], [s * 5.2, .2, 5.2, .5]], 6); }
  return b.occlude(.45, .6, 5).build();
}
function crate() { // solid little box of boards
  const b = new MeshBuilder(), S = 9;
  b.paint(0x5a4632, .06, 1); b.box(0, 0, 0, 17, 17, 17, .1);
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) {
    b.paint([0x877055, 0x7b654b, 0x8f785a, 0x816c51][i], .08, 1.3); const y = -6.63 + i * 4.42;
    b.box(0, y, s * 8.6, 17.6, 4.2, .8, .12); b.box(s * 8.6, y, 0, .8, 4.2, 16.4, .12); b.box(y, s * 8.6, 0, 4.2, .8, 17.6, .12);
  }
  b.paint(0x6f5a42, .08, 1.3); for (const x of [-1, 1]) for (const z of [-1, 1]) { b.box(x * 7.7, 0, z * (S + .3), 2.4, 17.8, .8, .12); b.box(x * (S + .3), 0, z * 7.7, .8, 17.8, 2.4, .12); }
  return b.occlude(.4, .6, 4).build();
}
const TRAY = { w: 19, d: 12.5, h: 6.4 };
function tray() { // open fruit crate of thin slats
  const b = new MeshBuilder(), { w, d, h } = TRAY;
  b.paint(0xa5906e, .06, 1.25); for (let i = 0; i < 4; i++) b.box(0, -h / 2 + .25, (i - 1.5) * 3.1, w, .5, 2.7, .08);
  for (const s of [-1, 1]) for (const y of [-1.75, 1.35]) { b.box(0, y, s * (d / 2 - .25), w, 2.5, .5, .08); b.box(s * (w / 2 - .3), y, 0, .6, 2.5, d - 1, .08); }
  b.paint(0x8c7657, .06, 1.25); for (const x of [-1, 1]) for (const z of [-1, 1]) b.box(x * (w / 2 - 1.3), .1, z * (d / 2 - 1), 1.5, h + .2, 1.1, .1);
  return b.occlude(.4, .5, 5).build();
}
function fruit() {
  const b = new MeshBuilder(); b.paint(0xd88432, .35, 1); b.ball(0, 0, 0, 1.62, 1.5, 1.62, 14, 9);
  b.paint(0x4a5a24, .1); b.tube([[0, 1.35, 0, .16], [.06, 1.72, 0, .13]], 5); return b.build();
}
function melon() {
  const b = new MeshBuilder(); b.paint(0x4a6a38, .4, 1); b.ball(0, 0, 0, 4.7, 4.1, 4.1, 20, 12);
  const c = b.col, p = b.pos; for (let i = 0; i < p.length; i += 3) { const a = Math.atan2(p[i + 2], p[i + 1]), k = Math.sin(a * 9 + Math.sin(p[i] * 1.7) * .5) > .1 ? .42 : 1; c[i] *= k; c[i + 1] *= .35 + k * .65; c[i + 2] *= k; }
  return b.build();
}
const TYRE = { r: 12.2, hole: 7.2, w: 7.4 };
function tyre() {
  const b = new MeshBuilder(), { r, hole, w } = TYRE, y = w / 2; b.paint(0x232323, .22, 1.3);
  upright(b, () => b.lathe([[hole, -y + 1.1], [hole + .4, -y + .4], [hole + 1.6, -y], [r - 1.9, -y + .15], [r - .55, -y + .9], [r - .05, -y + 2.1], [r, 0], [r - .05, y - 2.1], [r - .55, y - .9], [r - 1.9, y - .15], [hole + 1.6, y], [hole + .4, y - .4], [hole, y - 1.1], [hole + .5, y - 1.5], [r - 1.6, y - 1.7], [r - 1.2, 0], [r - 1.6, -y + 1.7], [hole + .5, -y + 1.5], [hole, -y + 1.1]], 0, 0, 20, .7));
  b.paint(0x1b1b1b, .15, 1.2); for (let i = 0; i < 20; i++) { const a = (i + .5) / 20 * TAU; b.at(Math.cos(a) * r, 0, Math.sin(a) * r, 0, -a, 0, () => b.box(0, 0, 0, .5, 4.6, 2.1)); }
  return b.occlude(.4, .6, 4).build();
}

// ---- brass, by calibre: length, body radius, neck radius, all a touch over life size so they can be seen
const CASES = [{ l: 1.95, r: .27, n: .19 }, { l: 3.0, r: .36, n: .24 }, { l: .95, r: .24, n: .24 }, { l: 2.3, r: .4, n: .4, hull: .32 }]; // hull: how much of it is brass, the rest is red plastic
function casing({ l, r, n, hull }) {
  const b = new MeshBuilder(), h = l / 2, neck = n < r; b.paint(0xc9993f, .85, 1.2);
  const p = [[0, -h], [r * 1.02, -h], [r * 1.02, -h + .07], [r * .84, -h + .1], [r * .84, -h + .16], [r, -h + .2]];
  if (hull) { const k = -h + l * hull; upright(b, () => b.lathe([...p, [r, k]], 0, 0, 10, .5)); b.paint(0x9c2f25, .3, 1.2); upright(b, () => b.lathe([[r * .97, k], [r * .97, h]], 0, 0, 10)); }
  else upright(b, () => b.lathe(neck ? [...p, [r * .96, l * .2], [n, l * .3], [n, h]] : [...p, [r, h]], 0, 0, 9, .5));
  b.paint(0x2a2118, .3); upright(b, () => b.lathe([[n, h], [n * .72, h], [n * .6, h - .3], [0, h - .3]], 0, 0, 9));
  return b.build();
}

// ---- lantern: hangs from the origin. Same design as the static one it replaces.
export function lampGeometry(rod) {
  const b = new MeshBuilder(), y = -rod, iron = 0x2c2a27;
  b.paint(iron, .4); upright(b, () => b.lathe([[.5, y + 11], [.5, 0]], 0, 0, 6)); upright(b, () => b.lathe([[1.1, y + 11], [1.1, y + 12.5]], 0, 0, 6));
  b.paint(0x25504f, .45, 1.4); upright(b, () => b.lathe([[7.2, y + 6], [8.5, y + 6], [3, y + 11], [0, y + 12]], 0, 0, 6, .3)); upright(b, () => b.lathe([[0, y - 9], [5, y - 8], [7, y - 6], [7, y - 5], [0, y - 5]], 0, 0, 6, .3));
  for (let i = 0; i < 6; i++) { const a = i / 6 * TAU, x = Math.cos(a), z = Math.sin(a); b.tube([[x * 6.4, y - 5.5, z * 6.4, .5], [x * 7, y + 6.5, z * 7, .5]], 5); }
  const from = b.pos.length; b.paint(0xffffff, 0); upright(b, () => b.lathe([[5.6, y - 5], [6.6, y + 6]], 0, 0, 6, .3));
  const g = b.build(), c = g.attributes.color.array; for (let i = from; i < c.length; i += 3) { c[i] = 15; c[i + 1] = 8.6; c[i + 2] = 3.2; } return g; // glass glows: far above any real albedo
}

// ---- pieces of a broken vessel, cut from the very same surface, so that they fit together until they part
const WALL = 6, ARC = 5;
function shard(v, y0, y1, arc, seed, gloss) {
  // samples the profile between two heights and sweeps it through `arc`, with ragged edges that match the neighbour's
  const at = y => { const p = v.rows; for (let i = 0; i + 1 < p.length; i++) if (y <= p[i + 1][1]) { const f = (y - p[i][1]) / (p[i + 1][1] - p[i][1]); return p[i][0] + (p[i + 1][0] - p[i][0]) * f; } return p.at(-1)[0]; };
  const b = new MeshBuilder(), side = k => (k === 0 || k === WALL ? 0 : (jitter(k, seed) - .5) * arc * .42), rag = a => (jitter(Math.round(a * 97) + 5, seed + 3) - .5);
  const P = []; for (let k = 0; k <= WALL; k++) { const row = []; for (let j = 0; j <= ARC; j++) { const edge = j / ARC, a = edge * arc + side(k), y = y0 + (y1 - y0) * k / WALL, r = at(y); row.push([Math.cos(a) * r, y, Math.sin(a) * r, Math.cos(a), Math.sin(a), r]); } P.push(row); }
  const ends = [y0 > v.rows[0][1] + .01 ? 0 : -1, y1 < v.rows.at(-1)[1] - .01 ? WALL : -1]; // broken rims are ragged, whole ones are not
  for (const k of ends) if (k >= 0) for (let j = 1; j < ARC; j++) { const p = P[k][j], d = rag(j) * (y1 - y0) * .22, y = p[1] + d, r = at(y); P[k][j] = [p[3] * r, y, p[4] * r, p[3], p[4], r]; }
  const c = [0, 0, 0]; let n = 0; for (const row of P) for (const p of row) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; n++; } for (let i = 0; i < 3; i++) c[i] /= n;
  const V = (p, s) => { const r = (p[5] - (s ? v.t : 0)) / p[5]; return b.vertex(p[0] * r - c[0], p[1] - c[1], p[2] * r - c[2], s ? -p[3] : p[3], 0, s ? -p[4] : p[4]); };
  for (const s of [0, 1]) { b.paint(s ? v.inner : v.hex, gloss * (s ? .6 : 1)); const id = P.map(row => row.map(p => V(p, s))); for (let k = 0; k < WALL; k++) for (let j = 0; j < ARC; j++) b.quad(id[k][j], id[k][j + 1], id[k + 1][j + 1], id[k + 1][j]); }
  b.paint(v.hex, gloss * .5); const rim = []; for (let j = 0; j <= ARC; j++) rim.push(P[0][j]); for (let k = 1; k <= WALL; k++) rim.push(P[k][ARC]); for (let j = ARC - 1; j >= 0; j--) rim.push(P[WALL][j]); for (let k = WALL - 1; k > 0; k--) rim.push(P[k][0]);
  for (let i = 0; i < rim.length; i++) { // the fresh break
    const p = rim[i], q = rim[(i + 1) % rim.length], dx = p[0] + q[0] - 2 * c[0], dy = p[1] + q[1] - 2 * c[1], dz = p[2] + q[2] - 2 * c[2];
    const f = (p, s) => { const r = (p[5] - s * v.t) / p[5]; return b.vertex(p[0] * r - c[0], p[1] - c[1], p[2] * r - c[2], dx, dy, dz); }; b.quad(f(p, 0), f(q, 0), f(q, 1), f(p, 1));
  }
  const hull = []; for (const k of [0, WALL >> 1, WALL]) for (const j of [0, ARC >> 1, ARC]) for (const s of [0, 1]) { const p = P[k][j], r = (p[5] - s * v.t) / p[5]; hull.push((p[0] * r - c[0]) * M, (p[1] - c[1]) * M, (p[2] * r - c[2]) * M); }
  return { geo: b.build(), hull: new Float32Array(hull), centre: c };
}
function neckPiece(v, y0) { // bottles keep their neck in one piece
  const rows = [[v.rows.find(r => r[1] > y0)[0] * 1.35, y0], ...v.rows.filter(r => r[1] > y0)], mid = (y0 + rows.at(-1)[1]) / 2, b = new MeshBuilder(); b.paint(v.hex, .92);
  upright(b, () => b.lathe(rows.map(([r, y]) => [r, y - mid]), 0, 0, 12, .7)); b.paint(v.inner, .5); upright(b, () => b.lathe(rows.slice().reverse().map(([r, y]) => [Math.max(.1, r - v.t), y - mid]), 0, 0, 12, .7));
  const hull = []; for (const [r, y] of [rows[0], rows[2], rows.at(-1)]) for (let i = 0; i < 6; i++) hull.push(Math.cos(i / 6 * TAU) * r * M, (y - mid) * M, Math.sin(i / 6 * TAU) * r * M);
  return { geo: b.build(), hull: new Float32Array(hull), centre: [0, mid, 0] };
}
function basePiece(v, gloss) {
  const [r0, y0] = v.rows[0], b = new MeshBuilder(), h = v.t * 1.5; b.paint(v.hex, gloss); upright(b, () => b.lathe([[0, -h / 2], [r0, -h / 2], [r0 * 1.03, h / 2], [0, h / 2]], 0, 0, 11));
  const hull = []; for (const y of [-h / 2, h / 2]) for (let i = 0; i < 7; i++) hull.push(Math.cos(i / 7 * TAU) * r0 * M, y * M, Math.sin(i / 7 * TAU) * r0 * M); return { geo: b.build(), hull: new Float32Array(hull), centre: [0, y0 + h / 2, 0] };
}
/** Pieces of each breakable: {geo, hull, centre, turns: how many copies round the axis, mass}. */
export function buildShards() {
  const clay = (v, mass) => { const n = v.split, y0 = v.rows[0][1], y1 = v.rows.at(-1)[1], mid = y0 + (y1 - y0) * .5; return [{ ...shard(v, y0, mid, TAU / n, 11, .12), turns: n, mass: mass * .13 }, { ...shard(v, mid, y1, TAU / n, 23, .12), turns: n, mass: mass * .1 }, { ...basePiece(v, .12), turns: 1, mass: mass * .1 }]; };
  return {
    pot: clay(POT, 2.4), jar: clay(JAR, 3.2),
    bottle: [{ ...shard(BOTTLE, -4.5, 1.7, TAU / 4, 31, .92), turns: 4, mass: .06 }, { ...neckPiece(BOTTLE, 1.7), turns: 1, mass: .1 }, { ...basePiece(BOTTLE, .92), turns: 1, mass: .09 }],
  };
}

// ---- colliders. R is the Rapier module
const lathed = (rows, n = 10) => { const p = []; for (const [r, y] of rows) for (let i = 0; i < n; i++) p.push(Math.cos(i / n * TAU) * r * M, y * M, Math.sin(i / n * TAU) * r * M); return new Float32Array(p); };
const box = (R, w, h, d, x = 0, y = 0, z = 0) => R.ColliderDesc.cuboid(w / 2 * M, h / 2 * M, d / 2 * M).setTranslation(x * M, y * M, z * M);
const pick = (rows, ...i) => i.map(k => rows[k]);

// base: middle to underside. cap: fastest a bullet can send it off, m/s. breakAt: sudden change of speed that shatters it, m/s.
// drag: spin damping, standing in for rolling resistance. foot: [half width, height] for the contact shadow.
export const TYPES = {
  bottle: { geo: bottle, look: 'glass', mass: .45, base: 4.7, foot: [1.7, 9.4], friction: .45, bounce: .15, drag: .5, cap: 4, breakAt: 3.4, sound: 'glass_break', knock: 'prop_ceramic', shards: 'bottle', tints: [[1, 1, 1], [2.1, .95, .45], [1.15, 1.25, 1.35]], col: R => [R.ColliderDesc.cylinder(3.3 * M, 1.5 * M).setTranslation(0, -1.4 * M, 0), R.ColliderDesc.cylinder(1.35 * M, .62 * M).setTranslation(0, 3.3 * M, 0)], split: [.85, .15] },
  pot: { geo: pot, look: 'plain', mass: 2.4, base: 7, foot: [6, 14], friction: .6, bounce: .08, drag: .5, cap: 3, breakAt: 3.1, sound: 'pot_break', knock: 'prop_ceramic', shards: 'pot', tints: [[1, 1, 1], [.88, .82, .8], [1.12, 1.05, .95]], col: R => [R.ColliderDesc.convexHull(lathed(pick(POT.rows, 0, 2, 3, 4, 8)))] },
  jar: { geo: jar, look: 'plain', mass: 3.2, base: 9, foot: [6, 18], friction: .6, bounce: .08, drag: .5, cap: 3, breakAt: 3.1, sound: 'pot_break', knock: 'prop_ceramic', shards: 'jar', tints: [[1, 1, 1], [.86, .82, .76]], col: R => [R.ColliderDesc.convexHull(lathed(pick(JAR.rows, 0, 2, 3, 4, 8)))] },
  can: { geo: can, look: 'metal', mass: .09, base: 2.1, foot: [1.6, 4.2], friction: .4, bounce: .3, drag: .7, cap: 6.5, knock: 'prop_metal', tints: [[1.05, .38, .3], [.42, .72, .82], [1.05, .9, .45]], col: R => [R.ColliderDesc.cylinder(2.1 * M, 1.43 * M)] },
  bucket: { geo: bucket, look: 'metal', mass: 1.3, base: 5.5, foot: [5.4, 11], friction: .45, bounce: .22, drag: .6, cap: 4, knock: 'prop_metal', tints: [[1, 1, 1], [.75, .95, 1]], col: R => [R.ColliderDesc.convexHull(lathed([[4.2, -5.5], [5.6, 5.6]], 12))] },
  carton: { geo: carton, look: 'plain', mass: 1.6, base: 6, foot: [8, 12], friction: .55, bounce: .03, drag: .9, cap: 1.3, knock: 'prop_cardboard', tints: [[1, 1, 1], [.9, .88, .84], [1.08, 1.04, .96]], col: R => [box(R, 17, 12, 13)] },
  plank: { geo: plank, look: 'wood', mass: 3.1, base: .6, foot: [3.4, 1.2, 24], friction: .55, bounce: .12, drag: .5, cap: 1.6, knock: 'prop_wood', tints: [[1, 1, 1], [.8, .78, .76], [1.1, 1.02, .9]], col: R => [box(R, 50, 1.2, 6)] },
  stool: { geo: stool, look: 'wood', mass: 2.8, base: 8.7, foot: [6.4, 17], friction: .5, bounce: .12, drag: .5, cap: 2.2, knock: 'prop_wood', tints: [[1, 1, 1], [.8, .85, .9]], col: R => [box(R, 13.2, 1.6, 13.2, 0, 7.9), ...[-1, 1].flatMap(x => [-1, 1].map(z => box(R, 1.6, 15.8, 1.6, x * 5.3, -.8, z * 5.3)))], split: [.6, .1, .1, .1, .1] },
  crate: { geo: crate, look: 'wood', mass: 9, base: 9, foot: [9.4, 18], friction: .6, bounce: .06, drag: .5, cap: .7, knock: 'prop_wood', tints: [[1, 1, 1], [.86, .84, .82]], col: R => [box(R, 18.4, 18, 18.4)] },
  tray: { geo: tray, look: 'wood', mass: 1.5, base: 3.2, foot: [8, 6], friction: .55, bounce: .08, drag: .6, cap: 1.8, knock: 'prop_wood', tints: [[1, 1, 1], [.88, .85, .8]], split: [.36, .2, .2, .12, .12],
    col: R => { const { w, d, h } = TRAY; return [box(R, w, .5, d, 0, -h / 2 + .25), ...[-1, 1].map(s => box(R, w, 5.7, .6, 0, -.2, s * (d / 2 - .3))), ...[-1, 1].map(s => box(R, .8, 5.7, d - 1.2, s * (w / 2 - .4), -.2))]; } },
  fruit: { geo: fruit, look: 'plain', mass: .17, base: 1.55, foot: [1.7, 3], friction: .6, bounce: .22, drag: 1.6, cap: 5, knock: null, tints: [[1, 1, 1], [.85, .28, .3], [1.0, 1.45, 1.1]], col: R => [R.ColliderDesc.ball(1.55 * M)] },
  melon: { geo: melon, look: 'plain', mass: 3.4, base: 4.1, foot: [4.4, 8], friction: .6, bounce: .1, drag: 1.4, cap: 1.6, knock: null, tints: [[1, 1, 1], [1.2, 1.1, .8]], col: R => [R.ColliderDesc.capsule(.55 * M, 4.1 * M).setRotation({ x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 })] },
  tyre: { geo: tyre, look: 'polymer', mass: 8, base: 3.7, foot: [12, 7], friction: .9, bounce: .35, drag: .5, cap: .7, knock: 'prop_cardboard', tints: [[1, 1, 1], [1.25, 1.2, 1.1]], col: R => [R.ColliderDesc.cylinder(TYRE.w / 2 * M, TYRE.r * M)] },
};

export const SHELLS = CASES.map(c => ({ geo: () => casing(c), half: c.l / 2, radius: c.r }));
const CASE = [0, 0, 1, 2, 2, 2]; CASE[W.NOVA] = 3; CASE[W.SCOUT] = 1; CASE[W.GLOCK] = 2; CASE[W.GALIL] = 0;
export const shellOf = w => CASE[w] ?? 2;

/** Up to five boxes that follow a weapon's outline, from its own vertices. Returns [centre xyz, half xyz] in inches. */
export function gunBoxes(geo, parts = 5) {
  const p = geo.attributes.position, z0 = geo.boundingBox.min.z, z1 = geo.boundingBox.max.z, n = z1 - z0 < 12 ? 2 : parts, out = [];
  for (let k = 0; k < n; k++) {
    const a = z0 + (z1 - z0) * k / n, c = z0 + (z1 - z0) * (k + 1) / n, b = new THREE.Box3(), v = new THREE.Vector3();
    // edges crossing a slice matter as much as the vertices inside it
    const ix = geo.index.array; for (let t = 0; t < ix.length; t += 3) for (let e = 0; e < 3; e++) { const i = ix[t + e], j = ix[t + (e + 1) % 3], zi = p.getZ(i), zj = p.getZ(j); if (Math.max(zi, zj) < a || Math.min(zi, zj) > c) continue;
      for (const z of [Math.max(a, Math.min(c, zi)), Math.max(a, Math.min(c, zj))]) { const f = Math.abs(zj - zi) < 1e-5 ? 0 : (z - zi) / (zj - zi); b.expandByPoint(v.set(p.getX(i) + (p.getX(j) - p.getX(i)) * f, p.getY(i) + (p.getY(j) - p.getY(i)) * f, z)); } }
    if (b.isEmpty()) continue; const m = b.getCenter(new THREE.Vector3()), h = b.getSize(new THREE.Vector3()).multiplyScalar(.5); out.push([m.x, m.y, m.z, Math.max(.3, h.x), Math.max(.3, h.y), Math.max(.3, h.z)]);
  }
  return out;
}
