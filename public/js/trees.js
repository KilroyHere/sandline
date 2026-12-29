// Olives and cypresses for the maps that list them as `trees`: ['olive' | 'cypress', x, y, z, size], and plain shapes for the far view:
// 'bush', 'spire', 'grove' and ['ridge', x, y, z, radius, height]. Leaves and boughs only, in the mesh
// that sways (see foliage() in render.js). The trunk that stops people and bullets is a round() brush in the map.
function rng(s) { return () => { s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9E3779B9 | 0; const t = Math.imul(s ^ (s >>> 13), 3266489917); return ((t ^ (t >>> 16)) >>> 0) / 4294967296; }; }

export function growTrees(trees, pos, nor, col) {
  const r = rng(31), put = (p, n, c, w) => { pos.push(p[0], p[1], p[2]); nor.push(n[0] * 127, n[1] * 127, n[2] * 127, 0); for (let k = 0; k < 3; k++) col.push(Math.sqrt(c[k]) * 255); col.push(w * 255); };
  // a leaf: a slim triangle from p along d, lit as part of the crown (n), so crowns read as round masses and not as confetti
  const leaf = (p, d, len, wide, n, c, w) => { let sx = d[1] * n[2] - d[2] * n[1], sy = d[2] * n[0] - d[0] * n[2], sz = d[0] * n[1] - d[1] * n[0]; const l = Math.hypot(sx, sy, sz) || 1, k = wide / l; sx *= k; sy *= k; sz *= k;
    put([p[0] - sx, p[1] - sy, p[2] - sz], n, c, w); put([p[0] + sx, p[1] + sy, p[2] + sz], n, c, w); put([p[0] + d[0] * len, p[1] + d[1] * len, p[2] + d[2] * len], n, [c[0] * 1.25, c[1] * 1.25, c[2] * 1.3], Math.min(1, w + .1)); };
  const bough = (a, b, ra, rb, c, wa, wb) => { const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], h = Math.hypot(dx, dz) || 1, ux = -dz / h, uz = dx / h, l = Math.hypot(dx, dy, dz), vx = -dy * dx / h / l, vy = h / l, vz = -dy * dz / h / l; // five sides
    for (let i = 0; i < 5; i++) { const q = [i, i + 1].map(j => { const t = j / 5 * 6.2832, s = Math.sin(t), k = Math.cos(t); return [ux * k + vx * s, vy * s, uz * k + vz * s]; }), at = (o, n, R) => [o[0] + n[0] * R, o[1] + n[1] * R, o[2] + n[2] * R];
      const A = at(a, q[0], ra), B = at(a, q[1], ra), C = at(b, q[1], rb), D = at(b, q[0], rb); put(A, q[0], c, wa); put(D, q[0], c, wb); put(B, q[1], c, wa); put(B, q[1], c, wa); put(D, q[0], c, wb); put(C, q[1], c, wb); } };
  const unit = () => { const y = r() * 2 - 1, a = r() * 6.2832, h = Math.sqrt(1 - y * y); return [Math.cos(a) * h, y, Math.sin(a) * h]; };
  const olive = (x, y, z, s, far = 0) => { // far: fewer and larger leaves
    const bark = [.115, .097, .078], turn = r() * 6.28, top = [x, y + 58 * s, z], lumps = [[x + (r() - .5) * 14, y + 122 * s, z + (r() - .5) * 14, 40 * s]];
    for (const [a, b, ra, rb] of far ? [[-2, 66, 12, 8]] : [[-2, 14, 15, 10.8], [14, 68, 10.8, 10], [68, 84, 10, 3]]) bough([x, y + a, z], [x + .01, y + b, z], ra, rb, bark, 0, 0); // bark round the brush, which has a radius of 8
    for (let i = 0; i < 5; i++) { const a = turn + i * 1.2566 + r() * .5, d = (32 + r() * 16) * s; lumps.push([x + Math.cos(a) * d, y + (96 + r() * 26) * s, z + Math.sin(a) * d, (27 + r() * 8) * s]); }
    for (const [cx, cy, cz, R] of lumps) {
      bough(top, [cx, cy - R * .2, cz], 5.4 * s, 1.6 * s, bark, 0, .25);
      for (let i = 0, n = Math.round(R * (far ? 3 : 11)); i < n; i++) { // silver green, darker below and inside
        const u = unit(), k = .55 + .45 * Math.sqrt(r()), p = [cx + u[0] * R * k * 1.12, cy + u[1] * R * k * .78, cz + u[2] * R * k * 1.12], t = (.5 + .5 * k) * (.72 + .28 * u[1]) * (.8 + r() * .4), v = unit(), d = [u[0] * .6 + v[0], u[1] * .4 + v[1] + .15, u[2] * .6 + v[2]], l = Math.hypot(...d) || 1;
        leaf(p, [d[0] / l, d[1] / l, d[2] / l], (far ? 17 : 7 + r() * 6) * s, (far ? 5 : 1.8 + r() * 1.1) * s, u, [.12 * t, .15 * t, .085 * t], .35 + .2 * k);
      }
    }
  };
  const cypress = (x, y, z, s) => { // a tall flame of upright sprays round its trunk
    const H = 236 * s, R = 25 * s;
    for (let i = 0; i < 950; i++) {
      const t = Math.pow(r(), .85), a = r() * 6.2832, wide = R * Math.min(1, (t + .05) * 7) * Math.pow(1 - t, .62) * (1 + .1 * Math.sin(a * 3 + t * 9)), k = .74 + .26 * r(), c = Math.cos(a), q = Math.sin(a), g = (.55 + .45 * k) * (.75 + r() * .45), up = 1.5 + r();
      const l = Math.hypot(.42, up); leaf([x + c * wide * k, y + 8 + t * H, z + q * wide * k], [c * .42 / l, up / l, q * .42 / l], (15 + r() * 13) * s, (3.6 + r() * 2) * s, [c * .94, .34, q * .94], [.034 * g, .066 * g, .022 * g], .12 + .4 * t);
    }
  };
  // far trees and hills: a rough solid of revolution each. profile: [radius, height] from the ground up
  const mass = (x, y, z, sides, profile, c, rough) => {
    const at = profile.map(([R, h]) => Array.from({ length: sides }, (_, i) => { const a = i / sides * 6.2832, k = R * (1 - rough / 2 + r() * rough); return [x + Math.cos(a) * k, y + h * (1 - rough / 6 + r() * rough / 3), z + Math.sin(a) * k]; }));
    const top = profile.at(-1)[1], wide = Math.max(...profile.map(p => p[0])), face = (...t) => { for (const p of t) { const n = [(p[0] - x) / wide, (p[1] - y) / top * 1.6 - .5, (p[2] - z) / wide], l = Math.hypot(...n) || 1; put(p, n.map(q => q / l), c, 0); } }; // round shading, no facets
    for (let k = 0; k + 1 < at.length; k++) for (let i = 0; i < sides; i++) { const j = (i + 1) % sides; face(at[k][i], at[k][j], at[k + 1][i]); face(at[k][j], at[k + 1][j], at[k + 1][i]); }
  };
  const KINDS = {
    olive, cypress, bush: (x, y, z, s) => olive(x, y, z, s, 1), spire: (x, y, z, s) => mass(x, y, z, 6, [[12 * s, 0], [30 * s, 50 * s], [24 * s, 170 * s], [2, 290 * s]], [.04, .07, .025], .25),
    grove: (x, y, z, s) => mass(x, y, z, 7, [[8 * s, 0], [10 * s, 38 * s], [58 * s, 62 * s], [50 * s, 108 * s], [6 * s, 136 * s]], [.11, .14, .065], .4), ridge: (x, y, z, w, h) => mass(x, y, z, 26, [[w, 0], [w * .74, h * .42], [w * .4, h * .8], [w * .05, h]], [.13, .16, .1], .22),
  };
  for (const [kind, x, y, z, s = 1, h] of trees) KINDS[kind](x, y, z, s, h);
}
