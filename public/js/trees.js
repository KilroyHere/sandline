// Olives and cypresses for the maps that list them as `trees`: ['olive' | 'cypress', x, y, z, size], and plain shapes for the far view:
// 'bush', 'spire', 'grove' and ['ridge', x, y, z, radius, height]. Leaves go into the mesh that sways (see foliage() in render.js), wood into
// the still one, where it gets bark and shade. The trunk that stops people and bullets is a round() brush in the map.
function rng(s) { return () => { s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9E3779B9 | 0; const t = Math.imul(s ^ (s >>> 13), 3266489917); return ((t ^ (t >>> 16)) >>> 0) / 4294967296; }; }

// The balls of leaves an olive's crown is made of, [x, y, z, radius], and the point where its boughs part. The same for leaves and wood
function crown(x, y, z, s) {
  const r = rng(Math.round(x * 7 + z * 13) | 1), turn = r() * 6.28, lumps = [[x + (r() - .5) * 14, y + 122 * s, z + (r() - .5) * 14, 40 * s]];
  for (let i = 0; i < 5; i++) { const a = turn + i * 1.2566 + r() * .5, d = (32 + r() * 16) * s; lumps.push([x + Math.cos(a) * d, y + (96 + r() * 26) * s, z + Math.sin(a) * d, (27 + r() * 8) * s]); }
  return { r, lumps, top: [x, y + 58 * s, z] };
}
// Trunks and boughs, into a Builder of render.js. light(x, y, z) gives the light there as [r, g, b]
export function growWood(trees, m, bark, light) {
  // a bent tube through points [x, y, z, radius], u round it, v along. knots: how uneven it is
  const tube = (pts, sides, L, knots, tint) => { let v = 0, base = 0; const turns = Math.max(1, Math.round(pts[0][3] / 9)); // the same all the way up, or the bark twists
    pts.forEach((p, k) => {
      const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)], dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], l = Math.hypot(dx, dy, dz), h = Math.hypot(dx, dz), ux = h > .1 ? -dz / h : 1, uz = h > .1 ? dx / h : 0, vx = dy * uz / l, vy = (dz * ux - dx * uz) / l, vz = -dy * ux / l;
      if (k) v += Math.hypot(p[0] - pts[k - 1][0], p[1] - pts[k - 1][1], p[2] - pts[k - 1][2]); const row = m.pos.length / 3;
      for (let i = 0; i <= sides; i++) { const t = i / sides * 6.28318, c = Math.cos(t), q = Math.sin(t), R = p[3] * (1 + knots * (Math.sin(t * 2 + k * 1.3) * .6 + Math.sin(t * 3 - k * 2.1) * .4)), n = [ux * c + vx * q, vy * q, uz * c + vz * q]; m.vert(p[0] + n[0] * R, p[1] + n[1] * R, p[2] + n[2] * R, ...n, i / sides * turns, v / 62, bark, L, tint); }
      if (k) for (let i = 0; i < sides; i++) { const A = base + i, B = row + i; m.idx.push(A, A + 1, B, B, A + 1, B + 1); } base = row;
    }); };
  for (const [kind, x, y, z, s = 1] of trees) {
    if (kind === 'cypress') { tube([[x, y - 1, z, 12.5], [x, y + 9, z, 10.4], [x, y + 40, z, 10]], 8, light(x + 14, y + 20, z + 12), .05, .8); continue; } const near = kind === 'olive'; if (!near && kind !== 'bush') continue;
    const { r, lumps, top } = crown(x, y, z, s), L = near ? light(x + 14, y + 40, z + 12) : [.62, .56, .46], D = L.map(c => c * .72); // it grows darker up in the leaves
    tube([[x, y - 2, z, 17.5], [x, y + 6, z, 13.6], [x, y + 20, z, 11.4], [x, y + 40, z, 10.8], [x, y + 62, z, 11.2], [x, y + 74, z, 8]], near ? 9 : 5, L, .1, .95); // round the brush, which has a radius of 8
    for (const [cx, cy, cz, R] of near ? lumps : lumps.slice(0, 3)) { const by = cy - R * .2, mx = (r() - .5) * 9, mz = (r() - .5) * 9; tube([[top[0], top[1] - 4, top[2], 5.8 * s], [top[0] + (cx - top[0]) * .5 + mx, top[1] + (by - top[1]) * .42, top[2] + (cz - top[2]) * .5 + mz, 4.1 * s], [cx, by, cz, 1.7 * s]], 6, D, .06, .9); }
  }
}

// How a triangle of the leaf mesh is cut out, see LEAF_VS: not at all, a sprig of slim leaves, a feathery spray, a folded blade of palm
export const CUT = { none: 0, sprig: 1, spray: 2, blade: 3 };
export function growTrees(trees, pos, nor, col) {
  let r = rng(31), cut = CUT.none; const put = (p, n, c, w) => { pos.push(p[0], p[1], p[2]); nor.push(n[0] * 127, n[1] * 127, n[2] * 127, cut); for (let k = 0; k < 3; k++) col.push(Math.sqrt(Math.min(1, c[k])) * 255); col.push(w * 255); };
  // a sprig: a triangle from p along d, lit as part of the crown (n), so crowns read as round masses and not as confetti
  const leaf = (p, d, len, wide, n, c, w) => { let sx = d[1] * n[2] - d[2] * n[1], sy = d[2] * n[0] - d[0] * n[2], sz = d[0] * n[1] - d[1] * n[0]; const l = Math.hypot(sx, sy, sz) || 1, k = wide / l; sx *= k; sy *= k; sz *= k;
    const X = n[0] * 127, Y = n[1] * 127, Z = n[2] * 127, a = Math.sqrt(Math.min(1, c[0])) * 255, b = Math.sqrt(Math.min(1, c[1])) * 255, e = Math.sqrt(Math.min(1, c[2])) * 255; w *= 255; // all three corners at once: there are tens of thousands of these
    pos.push(p[0] - sx, p[1] - sy, p[2] - sz, p[0] + sx, p[1] + sy, p[2] + sz, p[0] + d[0] * len, p[1] + d[1] * len, p[2] + d[2] * len); nor.push(X, Y, Z, cut, X, Y, Z, cut, X, Y, Z, cut);
    col.push(a, b, e, w, a, b, e, w, Math.min(255, a * 1.118), Math.min(255, b * 1.118), Math.min(255, e * 1.14), Math.min(255, w + 25.5)); };
  const unit = () => { const y = r() * 2 - 1, a = r() * 6.2832, h = Math.sqrt(1 - y * y); return [Math.cos(a) * h, y, Math.sin(a) * h]; };
  const olive = (x, y, z, s, far = 0) => { // far: fewer and larger sprigs
    const c = crown(x, y, z, s); cut = CUT.sprig;
    for (const [cx, cy, cz, R] of c.lumps) for (let i = 0, n = Math.round(R * (far ? 3.6 : 8.4)); i < n; i++) { // silver green, darker below and inside
      const u = unit(), k = .5 + .5 * Math.sqrt(r()), p = [cx + u[0] * R * k, cy + u[1] * R * k * .72, cz + u[2] * R * k], t = (.62 + .5 * k) * (.84 + .2 * u[1]) * (.85 + r() * .3), v = unit(), d = [u[0] * .75 + v[0], u[1] * .4 + v[1] * .8 + .25, u[2] * .75 + v[2]], l = Math.hypot(...d) || 1, warm = r() * .03;
      leaf(p, [d[0] / l, d[1] / l, d[2] / l], (far ? 20 : 10 + r() * 5) * s, (far ? 8.4 : 5 + r() * 1.5) * s, u, [(.135 + warm) * t, .155 * t, .095 * t], .35 + .2 * k);
    }
    cut = CUT.none;
  };
  const cypress = (x, y, z, s) => { // a tall flame of upright sprays round its trunk
    const H = 236 * s, R = 25 * s; cut = CUT.spray;
    for (let i = 0; i < 620; i++) {
      const t = Math.pow(r(), .85), a = r() * 6.2832, wide = R * Math.min(1, (t + .05) * 7) * Math.pow(1 - t, .62) * (1 + .1 * Math.sin(a * 3 + t * 9)), k = .74 + .26 * r(), c = Math.cos(a), q = Math.sin(a), g = (.55 + .45 * k) * (.75 + r() * .45), up = 1.5 + r();
      cut = k < .79 ? CUT.none : CUT.spray; const l = Math.hypot(.42, up); leaf([x + c * wide * k, y + 8 + t * H, z + q * wide * k], [c * .42 / l, up / l, q * .42 / l], (20 + r() * 13) * s, (5.4 + r() * 2.4) * s, [c * .94, .34, q * .94], [(.046 + r() * .014) * g, .068 * g, .032 * g], .12 + .4 * t);
    }
    cut = CUT.none;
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
