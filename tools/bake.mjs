// Precomputes sky light, one bounce of sunlight, lamps and the bot navigation graph. Run after editing map.js.
import { writeFileSync } from 'node:fs';
import { World, MOVE } from '../public/js/physics.js';
import { buildMap, buildGeometry, MATS, SUN, BOUNDS, lamps } from '../public/js/map.js';
const B = buildMap(), w = new World(B), g = buildGeometry(B, w), N = g.pos.length / 3, t0 = Date.now();
// winding check: triangle normals must agree with vertex normals
let bad = 0; for (let i = 0; i < g.idx.length; i += 3) { const [a, b, c] = [0, 1, 2].map(k => g.idx[i + k] * 3), P = g.pos, u = [0, 1, 2].map(k => P[b + k] - P[a + k]), v = [0, 1, 2].map(k => P[c + k] - P[a + k]); const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; if (n[0] * g.nor[a] + n[1] * g.nor[a + 1] + n[2] * g.nor[a + 2] < -1e-3) bad++; }
const RAYS = 96, SKY = [.42, .58, .86], SC = [3.0, 2.45, 1.75], out = new Float32Array(N * 3), dead = new Uint8Array(N);
const sunny = (x, y, z) => w.trace(x, y, z, x + SUN[0] * 3000, y + SUN[1] * 3000, z + SUN[2] * 3000).f === 1;
for (let i = 0; i < N; i++) {
  const n = [...g.nor.subarray(i * 3, i * 3 + 3)], x = g.pos[i * 3] + n[0] * 1.5, y = g.pos[i * 3 + 1] + n[1] * 1.5, z = g.pos[i * 3 + 2] + n[2] * 1.5;
  if (w.solidAt(x, y, z)) { dead[i] = 1; continue; }
  const t = Math.abs(n[1]) > .9 ? [1, 0, 0] : [0, 1, 0], b = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]], bl = Math.hypot(...b); b.forEach((_, k) => b[k] /= bl);
  const c = [n[1] * b[2] - n[2] * b[1], n[2] * b[0] - n[0] * b[2], n[0] * b[1] - n[1] * b[0]]; let R = 0, G = 0, L = 0;
  for (let s = 0; s < RAYS; s++) {
    const u = (s + .5) / RAYS, ph = s * 2.399963, r = Math.sqrt(u), q = Math.sqrt(1 - u), p1 = r * Math.cos(ph), p2 = r * Math.sin(ph);
    const d = [0, 1, 2].map(k => b[k] * p1 + c[k] * p2 + n[k] * q), h = w.trace(x, y, z, x + d[0] * 2400, y + d[1] * 2400, z + d[2] * 2400);
    if (h.f === 1) { const e = d[1] < 0 ? .25 : .8 + .4 * (1 - d[1]); R += SKY[0] * e; G += SKY[1] * e; L += SKY[2] * e; continue; }
    if (h.startSolid) continue;
    const m = MATS[h.brush.side].c, hn = [h.nx, h.ny, h.nz], hx = x + d[0] * 2400 * h.f + hn[0], hy = y + d[1] * 2400 * h.f + hn[1], hz = z + d[2] * 2400 * h.f + hn[2];
    const nd = Math.max(0, hn[0] * SUN[0] + hn[1] * SUN[1] + hn[2] * SUN[2]), S = nd > 0 && sunny(hx, hy, hz) ? nd : 0;
    R += m[0] * (SC[0] * S + .16); G += m[1] * (SC[1] * S + .17); L += m[2] * (SC[2] * S + .2);
  }
  R /= RAYS; G /= RAYS; L /= RAYS;
  for (const [lx, ly, lz] of lamps) { const dx = lx - x, dy = ly - y, dz = lz - z, d = Math.hypot(dx, dy, dz); if (d > 700) continue; const nd = (dx * n[0] + dy * n[1] + dz * n[2]) / d; if (nd <= 0 || !w.clear(x, y, z, lx, ly, lz)) continue; const a = nd * 9000 / (d * d + 2500); R += a * 1.0; G += a * .62; L += a * .28; }
  out[i * 3] = R; out[i * 3 + 1] = G; out[i * 3 + 2] = L;
}
// vertices buried in other brushes borrow from their neighbours
for (let pass = 0; pass < 6; pass++) {
  const acc = new Float32Array(N * 4);
  for (let i = 0; i < g.idx.length; i += 3) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) { const p = g.idx[i + a], q = g.idx[i + b]; if (dead[p] && !dead[q]) { for (let k = 0; k < 3; k++) acc[p * 4 + k] += out[q * 3 + k]; acc[p * 4 + 3]++; } }
  for (let i = 0; i < N; i++) if (dead[i] && acc[i * 4 + 3]) { for (let k = 0; k < 3; k++) out[i * 3 + k] = acc[i * 4 + k] / acc[i * 4 + 3] * .85; dead[i] = 0; }
}
const u8 = Buffer.alloc(N * 3); for (let i = 0; i < N * 3; i++) u8[i] = Math.min(255, Math.round(Math.sqrt(out[i] / 1.6) * 255));

// navigation: nodes every 64 units on each walkable surface under 140, linked where a player can walk
const nodes = [], G = 64, at = new Map(), h = MOVE.stand / 2, drop = (x, z, y) => { const r = w.trace(x, y + h, z, x, h - 4, z, 16, h, 16); return r.startSolid || r.f === 1 || r.ny < .7 ? null : y + h + (h - 4 - y - h) * r.f - h; };
for (let x = -BOUNDS.x + 32; x < BOUNDS.x; x += G) for (let z = -BOUNDS.z + 32; z < BOUNDS.z; z += G) {
  const y = drop(x, z, 120) ?? drop(x, z, 70) ?? drop(x, z, 20); if (y === null || y > 100) continue; at.set(x + ',' + z, nodes.length); nodes.push([x, Math.round(y), z]);
}
const walk = (a, b) => { let y = a[1] + .1; const S = 8; for (let i = 0; i < S; i++) { const f = i / S, e = (i + 1) / S, x = a[0] + (b[0] - a[0]) * f, z = a[2] + (b[2] - a[2]) * f, X = a[0] + (b[0] - a[0]) * e, Z = a[2] + (b[2] - a[2]) * e; let r = w.trace(x, y + h + 17.5, z, X, y + h + 17.5, Z, 16, h, 16); if (r.startSolid || r.f < 1) return false; r = w.trace(X, y + h + 17.5, Z, X, y + h - 40, Z, 16, h, 16); if (r.f === 1 || r.ny < .7) return false; y = y + 17.5 - 57.5 * r.f; } return Math.abs(y - b[1]) < 12; };
const links = nodes.map(n => { const l = []; for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) { const j = at.get((n[0] + dx * G) + ',' + (n[2] + dz * G)); if (j !== undefined && walk(n, nodes[j])) l.push(j); } return l; });
// keep the largest connected area
const comp = new Int32Array(nodes.length).fill(-1); let best = -1, size = 0;
for (let i = 0; i < nodes.length; i++) if (comp[i] < 0) { const q = [i]; comp[i] = i; for (const a of q) for (const b of links[a]) if (comp[b] < 0) { comp[b] = i; q.push(b); } if (q.length > size) { size = q.length; best = i; } }
const map = new Map(); nodes.forEach((_, i) => { if (comp[i] === best) map.set(i, map.size); });
const nav = [...map.keys()].map(i => [...nodes[i], ...links[i].filter(j => map.has(j)).map(j => map.get(j))]);
writeFileSync(new URL('../public/js/baked.js', import.meta.url), `// Generated by tools/bake.mjs - do not edit.\nexport const LIGHT = "${u8.toString('base64')}";\n// each entry: x, y, z, then the indices of linked nodes\nexport const NAV = ${JSON.stringify(nav)};\n`);
console.log({ brushes: B.length, verts: N, tris: g.idx.length / 3, bad, nodes: nodes.length, nav: nav.length, ms: Date.now() - t0 });
// ascii overview
for (let z = -BOUNDS.z + 32; z < BOUNDS.z; z += G) { let s = ''; for (let x = -BOUNDS.x + 32; x < BOUNDS.x; x += G) { const i = at.get(x + ',' + z); s += i === undefined ? '#' : map.has(i) ? (nodes[i][1] > 8 ? '+' : '.') : '?'; } console.log(s); }
