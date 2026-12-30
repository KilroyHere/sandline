// Precomputes sky light, one bounce of sunlight, lamps and the bot navigation graph of a map, into maps/<id>.baked.js.
// npm run bake <id> after editing maps/<id>.js. Without an id, or after editing map.js: all of them.
// npm run bake <id|all> nav: the navigation graph alone, in a second. The light in the file stays as it is, byte for byte.
import { writeFileSync, readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { Worker, isMainThread, workerData } from 'node:worker_threads';
import { World, MOVE } from '../public/js/physics.js';
import { buildGeometry, ATLAS, skin, SUN } from '../public/js/map.js';
import { MAPS, isMap } from '../public/js/maps/index.js';
import { fileURLToPath } from 'node:url'; import { spawnSync } from 'node:child_process';
const id = isMainThread ? process.argv[2] : workerData.id, navOnly = isMainThread && process.argv[3] === 'nav';
if (!id || id === 'all') { for (const m of MAPS) if (spawnSync(process.execPath, [fileURLToPath(import.meta.url), m.id, ...process.argv.slice(3)], { stdio: 'inherit' }).status) process.exit(1); process.exit(0); }
if (!isMap(id)) { console.error(`No map called ${id}. There are: ${MAPS.map(m => m.id).join(', ')}`); process.exit(1); }
const { default: level } = await import(`../public/js/maps/${id}.js`), { bounds: BOUNDS, lamps, tiers } = level; // not loadMap(): the baked half may not exist yet
const B = level.build(), w = new World(B), FILE = new URL(`../public/js/maps/${id}.baked.js`, import.meta.url);
if (navOnly) { const s = readFileSync(FILE, 'utf8'), i = s.indexOf(NAVHEAD()); if (i < 0) throw new Error('no light yet: bake it whole'); writeFileSync(FILE, s.slice(0, i) + navigation()); process.exit(0); }
const g = buildGeometry(B, w, BOUNDS), N = g.pos.length / 3, t0 = Date.now();
// winding check: triangle normals must agree with vertex normals
let bad = 0; for (let i = 0; i < g.idx.length; i += 3) { const [a, b, c] = [0, 1, 2].map(k => g.idx[i + k] * 3), P = g.pos, u = [0, 1, 2].map(k => P[b + k] - P[a + k]), v = [0, 1, 2].map(k => P[c + k] - P[a + k]); const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; if (n[0] * g.nor[a] + n[1] * g.nor[a + 1] + n[2] * g.nor[a + 2] < -1e-3) bad++; }
const RAYS = 96, SKY = [.42, .58, .86], SC = [3.0, 2.45, 1.75], out = new Float32Array(N * 3), dead = new Uint8Array(N), sum = new Float64Array(3);
const DISC = Array.from({ length: RAYS }, (_, s) => { const u = (s + .5) / RAYS, ph = s * 2.399963, r = Math.sqrt(u); return [r * Math.cos(ph), r * Math.sin(ph), Math.sqrt(1 - u)]; });
// light arriving at a point just off a surface with normal n, left in sum. False when the point is inside a brush of world W
// crevice: a surface a few inches away sits in the same shade, so it has less to give back. Only the light map resolves that
function gather(W, x, y, z, n, crevice = 0) {
  if (W.solidAt(x, y, z)) return false;
  const t = Math.abs(n[1]) > .9 ? [1, 0, 0] : [0, 1, 0], b = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]], bl = Math.hypot(...b); b.forEach((_, k) => b[k] /= bl);
  const c = [n[1] * b[2] - n[2] * b[1], n[2] * b[0] - n[0] * b[2], n[0] * b[1] - n[1] * b[0]]; let R = 0, G = 0, L = 0, shut = 0;
  for (const [p1, p2, q] of DISC) {
    const dx = b[0] * p1 + c[0] * p2 + n[0] * q, dy = b[1] * p1 + c[1] * p2 + n[1] * q, dz = b[2] * p1 + c[2] * p2 + n[2] * q, h = W.trace(x, y, z, x + dx * 2400, y + dy * 2400, z + dz * 2400);
    if (h.f === 1) { const e = dy < 0 ? .25 : .8 + .4 * (1 - dy); R += SKY[0] * e; G += SKY[1] * e; L += SKY[2] * e; continue; }
    if (h.f * 2400 < 7) shut++; if (h.startSolid) continue;
    const m = skin(h.brush).c, hx = x + dx * 2400 * h.f + h.nx, hy = y + dy * 2400 * h.f + h.ny, hz = z + dz * 2400 * h.f + h.nz;
    const nd = Math.max(0, h.nx * SUN[0] + h.ny * SUN[1] + h.nz * SUN[2]), S = nd > 0 && W.trace(hx, hy, hz, hx + SUN[0] * 3000, hy + SUN[1] * 3000, hz + SUN[2] * 3000).f === 1 ? nd : 0;
    const k = 1 - crevice * Math.max(0, 1 - h.f * 2400 / 40); R += m[0] * (SC[0] * S + .16 * k); G += m[1] * (SC[1] * S + .17 * k); L += m[2] * (SC[2] * S + .2 * k);
  }
  if (crevice && shut > RAYS * .72) return false; // a slit between two things: nearly black, and a texel is much wider than the slit
  R /= RAYS; G /= RAYS; L /= RAYS;
  for (const [lx, ly, lz] of lamps) { const dx = lx - x, dy = ly - y, dz = lz - z, d = Math.hypot(dx, dy, dz); if (d > 700) continue; const nd = (dx * n[0] + dy * n[1] + dz * n[2]) / d; if (nd <= 0 || !w.clear(x, y, z, lx, ly, lz)) continue; const a = nd * 9000 / (d * d + 2500); R += a * 1.0; G += a * .62; L += a * .28; }
  sum[0] = R; sum[1] = G; sum[2] = L; return true;
}
if (isMainThread) for (let i = 0; i < N; i++) {
  const n = [...g.nor.subarray(i * 3, i * 3 + 3)];
  if (gather(w, g.pos[i * 3] + n[0] * 1.5, g.pos[i * 3 + 1] + n[1] * 1.5, g.pos[i * 3 + 2] + n[2] * 1.5, n)) out.set(sum, i * 3); else dead[i] = 1;
}
// vertices buried in other brushes borrow from their neighbours
for (let pass = 0; pass < 6; pass++) {
  const acc = new Float32Array(N * 4);
  for (let i = 0; i < g.idx.length; i += 3) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) { const p = g.idx[i + a], q = g.idx[i + b]; if (dead[p] && !dead[q]) { for (let k = 0; k < 3; k++) acc[p * 4 + k] += out[q * 3 + k]; acc[p * 4 + 3]++; } }
  for (let i = 0; i < N; i++) if (dead[i] && acc[i * 4 + 3]) { for (let k = 0; k < 3; k++) out[i * 3 + k] = acc[i * 4 + k] / acc[i * 4 + 3] * .85; dead[i] = 0; }
}
const u8 = Buffer.alloc(N * 3); for (let i = 0; i < N * 3; i++) u8[i] = Math.min(255, Math.round(Math.sqrt(out[i] / 1.6) * 255));

// The light map: brightness only, a texel every 5 to 8 inches, so shade gathers where things meet. The vertices above supply the colour.
// Decoration casts shade here as well. Texels hidden inside something take the light of their neighbours.
const full = new World(B.filter(b => !b.fence).map(b => ({ ...b, solid: true }))), H = g.height, THREADS = 6, shared = isMainThread ? new SharedArrayBuffer(ATLAS * H) : workerData.shared, map8 = new Uint8Array(shared); map8[0] = map8[1] = map8[ATLAS] = map8[ATLAS + 1] = 254;
if (isMainThread) await Promise.all(Array.from({ length: THREADS }, (_, k) => new Promise((ok, no) => new Worker(new URL(import.meta.url), { workerData: { k, shared, id } }).on('error', no).on('exit', ok))));
else for (let e = workerData.k; e < g.charts.length; e += THREADS) {
  const c = g.charts[e], lu = Math.hypot(...c.u), lv = Math.hypot(...c.v), v = new Float32Array(c.w * c.h).fill(-1); let left = 0;
  const place = (k, n, i0, i1, m, l) => Math.max(.6 / l, Math.min(1 - .6 / l, (i0 + (i1 - i0) * k / (n - 1)) / m));
  for (let q = 0; q < c.h; q++) for (let p = 0; p < c.w; p++) {
    const s = place(p, c.w, c.i0, c.i1, c.nu, lu), t = place(q, c.h, c.j0, c.j1, c.nv, lv), at = k => c.a[k] + c.u[k] * s + c.v[k] * t + c.n[k];
    if (gather(full, at(0), at(1), at(2), c.n, .85)) v[q * c.w + p] = .2126 * sum[0] + .7152 * sum[1] + .0722 * sum[2]; else left++;
  }
  if (left === v.length) { v.fill(.1); left = 0; }
  while (left > 0) { const was = v.slice(); for (let q = 0; q < c.h; q++) for (let p = 0; p < c.w; p++) if (was[q * c.w + p] < 0) {
    let a = 0, m = 0; for (let j = Math.max(0, q - 1); j <= Math.min(c.h - 1, q + 1); j++) for (let i = Math.max(0, p - 1); i <= Math.min(c.w - 1, p + 1); i++) { const x = was[j * c.w + i]; if (x >= 0) { a += x; m++; } }
    if (m) { v[q * c.w + p] = a / m; left--; } } }
  for (let q = 0; q < c.h; q++) for (let p = 0; p < c.w; p++) map8[(c.y + q) * ATLAS + c.x + p] = Math.min(254, Math.round(Math.sqrt(v[q * c.w + p] / 1.6) * 127.5) * 2); // 7 bits: the last one is ray noise and doubles the download
}
if (!isMainThread) process.exit(0);
// packed as differences from the plane through the neighbours, which leaves mostly zeros
const res = Buffer.alloc(map8.length); for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < ATLAS; x++, i++) { const l = x ? map8[i - 1] : 0, u = y ? map8[i - ATLAS] : 0, d = x && y ? map8[i - ATLAS - 1] : 0; res[i] = (map8[i] - Math.max(Math.min(l, u), Math.min(Math.max(l, u), l + u - d))) >> 1; }
const packed = deflateRawSync(res, { level: 9 });

writeFileSync(FILE, `// Generated by tools/bake.mjs - do not edit.\nexport const LIGHT = "${u8.toString('base64')}";\n// light map: ${ATLAS} x ${H} bytes, predicted from the neighbours, deflated\nexport const LAYOUT = ${g.layout}, LIGHTMAP = "${packed.toString('base64')}";\n${navigation()}`);
console.log({ map: id, brushes: B.length, verts: N, tris: g.idx.length / 3, bad, light: ATLAS + 'x' + H, packed: packed.length, ms: Date.now() - t0 });

function NAVHEAD() { return '// each entry: x, y, z, then the indices of linked nodes'; }
// Navigation: nodes every 64 units on each walkable surface, linked where a player can walk. A column may hold several floors, one over the
// other: what can be walked under a bridge and on it are two nodes. The first of a column is its main floor: under 100, or with `tiers` (their
// heights, lowest first) the lowest with room to stand. The others count wherever stairs or a ramp lead there and back, up to 100 over the highest tier.
function navigation() {
  const nodes = [], G = 64, at = new Map(), h = MOVE.stand / 2, drop = (x, z, y) => { const r = w.trace(x, y + h, z, x, h - 4, z, 16, h, 16); return r.startSolid || r.f === 1 || r.ny < .7 ? null : y + h + (h - 4 - y - h) * r.f - h; };
  const TOP = (tiers ? tiers.at(-1) : 100) + 100;
  for (let x = -BOUNDS.x + 32; x < BOUNDS.x; x += G) for (let z = -BOUNDS.z + 32; z < BOUNDS.z; z += G) {
    const main = tiers ? tiers.reduce((y, t) => y ?? drop(x, z, t + 20), null) : drop(x, z, 120) ?? drop(x, z, 70) ?? drop(x, z, 20), floors = main === null || main > (tiers ? tiers.at(-1) + 1 : 100) ? [] : [main];
    for (let t = TOP; t > 0; t -= 10) { const y = drop(x, z, t); if (y !== null && floors.every(f => Math.abs(f - y) > MOVE.stand)) floors.push(y); }
    if (floors.length) at.set(x + ',' + z, floors.map((y, i) => { nodes.push([x, Math.round(y), z]); nodes.at(-1).extra = i > 0 || y !== main; return nodes.length - 1; }));
  }
  const walk = (a, b) => { let y = a[1] + .1; const S = 8; for (let i = 0; i < S; i++) { const f = i / S, e = (i + 1) / S, x = a[0] + (b[0] - a[0]) * f, z = a[2] + (b[2] - a[2]) * f, X = a[0] + (b[0] - a[0]) * e, Z = a[2] + (b[2] - a[2]) * e; let r = w.trace(x, y + h + 17.5, z, X, y + h + 17.5, Z, 16, h, 16); if (r.startSolid || r.f < 1) return false; r = w.trace(X, y + h + 17.5, Z, X, y + h - 40, Z, 16, h, 16); if (r.f === 1 || r.ny < .7) return false; y = y + 17.5 - 57.5 * r.f; } return Math.abs(y - b[1]) < 12; };
  const links = nodes.map(n => { const l = []; for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) for (const j of at.get((n[0] + dx * G) + ',' + (n[2] + dz * G)) ?? []) if (walk(n, nodes[j])) l.push(j); return l; });
  // keep the largest connected area of main floors, then every other floor with a way up from it and a way back
  const comp = new Int32Array(nodes.length).fill(-1); let best = -1, size = 0; const main = links.map((l, i) => nodes[i].extra ? [] : l.filter(j => !nodes[j].extra));
  for (let i = 0; i < nodes.length; i++) if (comp[i] < 0) { const q = [i]; comp[i] = i; for (const a of q) for (const b of main[a]) if (comp[b] < 0) { comp[b] = i; q.push(b); } if (q.length > size) { size = q.length; best = i; } }
  const back = nodes.map(() => []); links.forEach((l, i) => { for (const j of l) back[j].push(i); });
  const flood = L => { const s = new Set(nodes.keys().filter(i => comp[i] === best)); for (const a of s) for (const b of L[a]) s.add(b); return s; }, there = flood(links), home = flood(back);
  const map = new Map(); nodes.forEach((_, i) => { if (comp[i] === best || there.has(i) && home.has(i)) map.set(i, map.size); });
  const nav = [...map.keys()].map(i => [...nodes[i], ...links[i].filter(j => map.has(j)).map(j => map.get(j))]), over = nav.length - size;
  console.log({ map: id, nodes: nodes.length, nav: nav.length, over });
  // ascii overview, `^`: more than one floor here
  for (let z = -BOUNDS.z + 32; z < BOUNDS.z; z += G) { let s = ''; for (let x = -BOUNDS.x + 32; x < BOUNDS.x; x += G) { const l = (at.get(x + ',' + z) ?? []), k = l.filter(i => map.has(i)), i = k[0]; s += !l.length ? '#' : !k.length ? '?' : k.length > 1 ? '^' : tiers ? '.,-=+*'[Math.min(5, Math.round(nodes[i][1] / tiers.at(-1) * 4))] : (nodes[i][1] > 8 ? '+' : '.'); } console.log(s); }
  return `${NAVHEAD()}\nexport const NAV = ${JSON.stringify(nav)};\n`;
}
