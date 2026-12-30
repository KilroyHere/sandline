// What every map is made of: materials, the brush builders, and the triangles that come out. The maps themselves are in maps/.
// Convex brushes serve both collision and drawing. No rendering code here, so Node can load it.
export const MAT = { sand: 0, tan: 1, cream: 2, rose: 3, stone: 4, pave: 5, crate: 6, metal: 7, wood: 8, trim: 9, cloth: 10, glass: 11, tile: 14 }; // 12 and 13 are layers of the renderer, see textures.js
// s: size of one texture repeat, c: average colour (linear) for bounce light.
// Ballistics: skin = cost of breaking the surface, per = cost per inch of thickness (crates and containers are hollow), ric = ricochet below this grazing sine.
export const MATS = [
  { s: 256, c: [.52, .37, .22], skin: 999, per: 9, ric: .07 }, { s: 256, c: [.55, .39, .24], skin: 8, per: 2.6, ric: .1 }, { s: 256, c: [.66, .56, .42], skin: 8, per: 2.6, ric: .1 }, { s: 256, c: [.52, .25, .16], skin: 8, per: 2.6, ric: .1 },
  { s: 192, c: [.45, .34, .22], skin: 12, per: 5.5, ric: .17 }, { s: 192, c: [.45, .38, .29], skin: 14, per: 6, ric: .17 }, { s: 0, c: [.36, .22, .1], skin: 6, per: .35, ric: .05 }, { s: 128, c: [.06, .22, .24], skin: 14, per: .12, ric: .24 },
  { s: 96, c: [.22, .12, .06], skin: 2, per: 1.2, ric: .05 }, { s: 160, c: [.58, .47, .34], skin: 8, per: 2.8, ric: .13 }, { s: 96, c: [.55, .12, .07], skin: 1, per: .2, ric: 0 }, { s: 64, c: [.05, .08, .1], skin: 1, per: .5, ric: 0 },
  , , { s: 96, c: [.42, .19, .1], skin: 4, per: 2, ric: .1 },
];
// Skins: a brush can look like something else than it is made of. Rules, sounds and sparks go by the material, only the picture and
// the bounce light by the skin. The numbers are layers of textures.js. o.look dresses a whole brush, o.lookTop its top alone.
// o.turn: the grain runs along x instead of upwards. o.coarse: fewer triangles, and less of the light map: for long thin things and open ground.
export const LOOK = { iron: 15, track: 16 }, LOOKS = { 15: { s: 128, c: [.17, .065, .04] }, 16: { s: 128, c: [.33, .24, .16] } };
/** Texture scale and average colour of the side of a brush, as drawn. */
export const skin = b => LOOKS[b.look] ?? MATS[b.side];
export const SUN = (() => { const v = [0.52, 0.72, 0.4], l = Math.hypot(...v); return v.map(x => x / l); })();

const M = MAT; export const HAIR = .25; // decoration that shares a plane with a wall stands this proud of it, or the two flicker
function prism(pts, y0, y1, side, o = {}) { // pts counter-clockwise seen from above when x is right and z is down... winding is fixed up
  let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; }
  if (a > 0) pts = pts.slice().reverse();
  const xs = pts.map(p => p[0]), zs = pts.map(p => p[1]);
  const min = [Math.min(...xs), y0, Math.min(...zs)], max = [Math.max(...xs), y1, Math.max(...zs)];
  const planes = [1, 0, 0, max[0], -1, 0, 0, -min[0], 0, 1, 0, y1, 0, -1, 0, -y0, 0, 0, 1, max[2], 0, 0, -1, -min[2]];
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length], dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz);
    const nx = -dz / l, nz = dx / l; if (Math.abs(nx) > .999 || Math.abs(nz) > .999) return;
    planes.push(nx, 0, nz, nx * p[0] + nz * p[1]);
  });
  return { pts, y0, y1, side, top: o.top ?? side, planes: new Float64Array(planes), min, max, solid: o.solid !== false, fit: !o.look && MATS[side].s === 0, smooth: o.smooth, tint: o.tint ?? 1, look: o.look, lookTop: o.lookTop ?? (o.top === undefined ? o.look : undefined), turn: !!o.turn, coarse: !!o.coarse };
}
// What a map is built with. Every call adds brushes to B: solid ones stop people and bullets, deco() only shows, fence() only stops people.
export function builders() {
  const B = []; B.walls = []; // every side of every house, for decor.js: side, w = its plane, from a to b along it, h, sill, wins = middles of its windows
  const box = (x0, z0, x1, z1, y0, y1, side, o) => { const b = prism([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], y0, y1, side, o); B.push(b); return b; };
  const deco = (x0, z0, x1, z1, y0, y1, side, o) => box(x0, z0, x1, z1, y0, y1, side, { ...o, solid: false });
  const crate = (x, z, s, y = 0, a = 0, h = s) => {
    const c = Math.cos(a) * s / 2, q = Math.sin(a) * s / 2;
    B.push(prism([[x - c + q, z - q - c], [x + c + q, z + q - c], [x + c - q, z + q + c], [x - c - q, z - q + c]], y, y + h, M.crate, { tint: .85 + ((x * 7 + z * 13) & 7) / 24 }));
  };
  const round = (x, z, r, y0, y1, side, n = 10, o = {}) => B.push(prism(Array.from({ length: n }, (_, i) => [x + Math.cos(i / n * 6.28318530718) * r, z + Math.sin(i / n * 6.28318530718) * r]), y0, y1, side, { ...o, smooth: true }));
  const barrel = (x, z, y = 0) => { round(x, z, 14, y, y + 42, M.metal, 12); };
  // ramp rising by h along +x (d=1) or -x (d=-1). o: base = height of its foot, axis 'z' = rising along z instead
  const ramp = (x0, z0, x1, z1, h, d, side, { base = 0, axis = 'x', ...o } = {}) => {
    const b = box(x0, z0, x1, z1, base, base + h, side, o), deep = axis === 'z', L = deep ? z1 - z0 : x1 - x0, l = Math.hypot(h, L);
    const n = -d * h / l, ny = L / l, p = deep ? d > 0 ? z0 : z1 : d > 0 ? x0 : x1; b.n = deep ? [0, ny, n] : [n, ny, 0];
    b.planes = new Float64Array([...b.planes, ...b.n, n * p + ny * base]); b.ramp = d; b.axis = axis; return b;
  };
  // Tiled roof over a rectangle, for show: y = where the walls end, h = how high it rises, axis = the way the ridge runs, mat = the gable ends
  const gable = (x0, z0, x1, z1, y, h, axis, mat, e = 14) => {
    x0 -= e; z0 -= e; x1 += e; z1 += e; deco(x0, z0, x1, z1, y, y + 4, M.wood); const o = { base: y + 4, axis: axis === 'x' ? 'z' : 'x', solid: false, top: M.tile }, x = (x0 + x1) / 2, z = (z0 + z1) / 2;
    if (axis === 'x') { ramp(x0, z0, x1, z, h, 1, mat, o); ramp(x0, z, x1, z1, h, -1, mat, o); deco(x0 - 2, z - 5, x1 + 2, z + 5, y + h, y + h + 7, M.tile); }
    else { ramp(x0, z0, x, z1, h, 1, mat, o); ramp(x, z0, x1, z1, h, -1, mat, o); deco(x - 5, z0 - 2, x + 5, z1 + 2, y + h, y + h + 7, M.tile); }
  };
  const stairs = (x0, z0, x1, z1, n, rise, dir, side, base = 0) => {
    for (let i = 0; i < n; i++) {
      const y = base + rise * (i + 1), f = i / n, X = x1 - x0, Z = z1 - z0;
      if (dir === 'x+') box(x0 + X * f, z0, x1, z1, y - rise, y, side); if (dir === 'x-') box(x0, z0, x1 - X * f, z1, y - rise, y, side);
      if (dir === 'z+') box(x0, z0 + Z * f, x1, z1, y - rise, y, side); if (dir === 'z-') box(x0, z0, x1, z1 - Z * f, y - rise, y, side);
    }
  };
  // Building: body, plinth, cornice, windows on the sides asked for. o: win, wy = height of the sills, plinth = top of the stone foot, beam = how far apart the roof beams are.
  // gap: how far apart windows are at least; the beams then keep clear of them
  const house = (x0, z0, x1, z1, h, mat, o = {}) => {
    box(x0, z0, x1, z1, 0, h, mat, { top: M.trim });
    const e = 5; deco(x0 - e, z0 - e, x1 + e, z1 + e, h - 22, h + 8, M.trim);
    deco(x0 - 3, z0 - 3, x1 + 3, z1 + 3, 0, o.plinth ?? 20, M.stone);
    const kind = Math.abs(Math.round((x0 * 3 + z0 * 5 + x1 + h) / 8)), paint = [1, .9, 1.4, 1, 1.6, .96, 1.4][kind % 7]; // a household paints all its shutters alike, or lets them go grey
    for (const s of 'nsew') {
      const ns = s === 'n' || s === 's', a = ns ? x0 : z0, b = ns ? x1 : z1, n = (o.win ?? 'nsew').includes(s) ? Math.floor((b - a) / (o.gap ?? 190)) : 0, wall = { side: s, w: s === 'n' ? z0 : s === 's' ? z1 : s === 'w' ? x0 : x1, a, b, h, mat, sill: o.wy ?? 138, wins: [] }; B.walls.push(wall);
      for (let i = 0; i < n; i++) {
        const c = a + (b - a) * (i + .5) / n, y = o.wy ?? 138, w = 26, H = 62;
        const put = (u0, u1, y0, y1, d, m, q) => { // d: how far it stands out of the wall
          if (s === 'n') deco(u0, z0 - d, u1, z0 + 1, y0, y1, m, q); if (s === 's') deco(u0, z1 - 1, u1, z1 + d, y0, y1, m, q);
          if (s === 'w') deco(x0 - d, u0, x0 + 1, u1, y0, y1, m, q); if (s === 'e') deco(x1 - 1, u0, x1 + d, u1, y0, y1, m, q);
        };
        // shutters: open, open, bare, closed, one leaf shut, bare, one leaf lost
        const way = 'oobcohbol'[(i * 5 + kind + 'nsew'.indexOf(s) * 2) % 9], leaf = (u0, u1) => put(u0, u1, y, y + H, 3.5, M.wood, { tint: paint }); wall.wins.push(c);
        if (way !== 'c') put(c - w, c + w, y, y + H, 1.2, M.glass);
        put(c - w - 6, c - w, y - 6, y + H + 6, 5, M.trim); put(c + w, c + w + 6, y - 6, y + H + 6, 5, M.trim);
        put(c - w - 10, c + w + 10, y - 10, y - 2, 9, M.trim); put(c - w - 6, c + w + 6, y + H, y + H + 7, 5, M.trim);
        if (way === 'c') { leaf(c - w, c - .6); leaf(c + .6, c + w); } else if (way === 'b') { if (i & 1) put(c - 2, c + 2, y, y + H, 3, M.wood); }
        else { if (way === 'h') leaf(c - w, c - .6); else leaf(c - w - 34, c - w - 7); if (way !== 'l') leaf(c + w + 7, c + w + 34); }
      }
      if (!(o.win ?? 'nsew').includes(s)) continue; const beams = o.gap ? n * 2 : Math.floor((b - a) / (o.beam ?? 72)); // protruding roof beams
      for (let i = 0; i < beams; i++) {
        const c = a + (b - a) * (i + .5) / beams, y = h - 48;
        if (!o.gap && y < (o.wy ?? 138) + 72 && Array.from({ length: n }, (_, k) => a + (b - a) * (k + .5) / n).some(w => Math.abs(w - c) < 40)) continue; // on a low house, none across a window
        if (s === 'n') deco(c - 5, z0 - 18, c + 5, z0, y, y + 10, M.wood); if (s === 's') deco(c - 5, z1, c + 5, z1 + 18, y, y + 10, M.wood);
        if (s === 'w') deco(x0 - 18, c - 5, x0, c + 5, y, y + 10, M.wood); if (s === 'e') deco(x1, c - 5, x1 + 18, c + 5, y, y + 10, M.wood);
      }
    }
  };
  const awning = (x0, z0, x1, z1, y) => {
    box(x0, z0, x1, z1, y, y + 4, M.cloth);
    for (const [x, z] of [[x0 + 4, z0 + 4], [x1 - 4, z0 + 4], [x0 + 4, z1 - 4], [x1 - 4, z1 - 4]]) box(x - 3, z - 3, x + 3, z + 3, 0, y, M.wood);
  };
  // wall across a lane (thin in x) with an arched opening
  const gate = (x0, x1, z0, z1, a, b, oh, h, mat) => {
    box(x0, z0, x1, a, 0, h, mat, { top: M.trim }); box(x0, b, x1, z1, 0, h, mat, { top: M.trim });
    box(x0, a, x1, b, oh, h, mat, { top: M.trim });
    box(x0, a, x1, a + 14, oh - 28, oh, mat); box(x0, b - 14, x1, b, oh - 28, oh, mat);
    box(x0, a + 14, x1, a + 34, oh - 13, oh, mat); box(x0, b - 34, x1, b - 14, oh - 13, oh, mat);
    deco(x0 - 5, z0, x1 + 5, z1, h - 18, h + 8, M.trim);
    for (const x of [x0 - 4, x1 - 4]) { deco(x, a - 14, x + 8, a + HAIR, 0, oh, M.stone); deco(x, b - HAIR, x + 8, b + 14, 0, oh, M.stone); deco(x, a - 14, x + 8, b + 14, oh - HAIR, oh + 14, M.stone); }
  };
  // Ground, laid as zones
  const floor = (x0, z0, x1, z1, m) => box(x0, z0, x1, z1, -32, 0, m);
  // Any upright convex shape: pts = its corners from above, in order
  const block = (pts, y0, y1, side, o) => { const b = prism(pts, y0, y1, side, o); B.push(b); return b; };
  // Solid but never drawn, for what lies out of sight: the sea bed
  const unseen = (x0, z0, x1, z1, y0, y1, side) => { box(x0, z0, x1, z1, y0, y1, side).unseen = true; };
  // Keeps people in where a wall would spoil the view: over a quay, above a parapet. Bullets, eyes and grenades pass, nothing is drawn.
  const fence = (x0, z0, x1, z1, y0 = 0, y1 = 400) => { const b = box(x0, z0, x1, z1, y0, y1, M.stone); b.solid = false; b.fence = true; return b; };
  return { B, box, deco, crate, round, barrel, ramp, stairs, house, awning, gate, floor, block, unseen, fence, gable };
}

// Triangle data for the static world. Each face is cut into cells so baked light has something to hang on.
// Every face also gets a rectangle in one shared light map (charts, lm) and its distance to each sharp outer edge (edge, 1/16 inch).
export const ATLAS = 1024; const FAR = 65535, NONE = [FAR, FAR, FAR, FAR];
// bounds: half the size of the map, { x, z }. Faces further than the backs of its outer houses are left out.
export function buildGeometry(B, world, bounds) {
  const LX = bounds.x + 264, LZ = bounds.z + 268, pos = [], nor = [], uv = [], lay = [], idx = [], edge = [], charts = [], STEP = 34;
  const inside = (x, y, z, n) => world.solidAt(x + n[0] * 2, y + n[1] * 2, z + n[2] * 2);
  // quad a,b,c,d (ccw from outside), n normal, projected uv
  const quad = (b, a, u, v, n, mat, uvf, nf) => {
    const U = Math.hypot(...u), V = Math.hypot(...v), small = b.solid && !b.coarse ? 1 : 3;
    const nu = Math.max(1, Math.min(48, Math.round(U / STEP / small))), nv = Math.max(1, Math.min(24, Math.round(V / STEP / small)));
    const at = (i, j, k) => a[k] + u[k] * i / nu + v[k] * j / nv;
    const id = new Map(), use = [], first = pos.length / 3; let i0 = nu, i1 = 0, j0 = nv, j1 = 0;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const pts = [[i + .5, j + .5], [i + .01, j + .01], [i + .99, j + .01], [i + .99, j + .99], [i + .01, j + .99]];
      if (pts.some(([p, q]) => { const x = at(p, q, 0), y = at(p, q, 1), z = at(p, q, 2); return !inside(x, y, z, n) && Math.abs(x) < LX && Math.abs(z) < LZ; })) { use.push([i, j]); i0 = Math.min(i0, i); i1 = Math.max(i1, i + 1); j0 = Math.min(j0, j); j1 = Math.max(j1, j + 1); }
    }
    if (!use.length) return;
    // an edge is sharp when there is only air past it: no wall carrying on in the same plane, no floor or ceiling meeting it
    const sharp = (s, t, d, l) => { let c = 0; for (let k = .1; k < 1; k += .2) { const p = [0, 1, 2].map(q => a[q] + u[q] * (s ?? k) + v[q] * (t ?? k) + d[q] / l * 2); if (!world.solidAt(p[0] - n[0] * 2, p[1] - n[1] * 2, p[2] - n[2] * 2) && !inside(...p, n)) c++; } return c > 2; };
    const neg = w => w.map(c => -c), E = [!nf && sharp(0, null, neg(u), U), !nf && sharp(1, null, u, U), sharp(null, 0, neg(v), V), sharp(null, 1, v, V)];
    const vert = (i, j) => {
      const k = j * 100 + i; let r = id.get(k); if (r !== undefined) return r;
      r = pos.length / 3; id.set(k, r);
      const x = at(i, j, 0), y = at(i, j, 1), z = at(i, j, 2);
      pos.push(x, y, z); nor.push(...(nf ? nf(i / nu) : n)); uv.push(...uvf(x, y, z, i / nu, j / nv)); lay.push(mat, b.tint); const s = i / nu * U, t = j / nv * V; [s, U - s, t, V - t].forEach((d, k) => edge.push(E[k] ? Math.min(FAR, Math.round(d * 16)) : FAR)); return r;
    };
    for (const [i, j] of use) { const p = vert(i, j), q = vert(i + 1, j), r = vert(i + 1, j + 1), s = vert(i, j + 1); (i + j) & 1 ? idx.push(p, q, r, p, r, s) : idx.push(p, q, s, q, r, s); }
    // light map rectangle over the cells in use: fine where contact shadows matter, coarser on walls
    const fine = (n[1] > .5 ? (a[1] > 150 ? 24 : 5) : 8) * (b.coarse ? 1.6 : 1), size = l => Math.max(2, Math.min(ATLAS, Math.ceil(l / fine - .01) + 1)); // the margin keeps every browser's rounding on the same layout
    charts.push({ a, u, v, n, i0, i1, j0, j1, nu, nv, w: size((i1 - i0) / nu * U), h: size((j1 - j0) / nv * V), first, last: pos.length / 3, x: 0, y: 0 });
  };
  for (const b of B) {
    if (b.fence || b.unseen) continue; const { pts, y0, y1 } = b, side = b.look ?? b.side, top = b.lookTop ?? b.top, S = skin(b).s, TS = (LOOKS[top] ?? MATS[top]).s;
    if (b.ramp) {
      const [x0, , z0] = b.min, [x1, , z1] = b.max, up = b.ramp > 0, s = S || 128, xl = up ? x0 : x1, xh = up ? x1 : x0;
      if (b.axis === 'z') { // the same, turned: texture runs across, gable ends face east and west
        const q = TS || 128, zl = up ? z0 : z1, zh = up ? z1 : z0; quad(b, [x0, up ? y0 : y1, z0], [0, (up ? 1 : -1) * (y1 - y0), z1 - z0], [x1 - x0, 0, 0], b.n, top, (x, y, z) => [z / q, x / q]);
        for (const [x, sg] of [[x0, -1], [x1, 1]]) { const base = pos.length / 3, N = 6;
          for (let i = 0; i <= N; i++) { const z = zl + (zh - zl) * i / N; for (const y of [y0, y0 + (y1 - y0) * i / N]) { pos.push(x, y, z); nor.push(sg, 0, 0); uv.push(z / s, y / s); lay.push(side, 1); edge.push(...NONE); } }
          for (let i = 0; i < N; i++) { const p = base + i * 2, f = (sg > 0) !== up; f ? idx.push(p, p + 2, p + 3, p, p + 3, p + 1) : idx.push(p, p + 3, p + 2, p, p + 1, p + 3); }
        }
        continue;
      }
      quad(b, [x0, up ? y0 : y1, z1], [x1 - x0, (up ? 1 : -1) * (y1 - y0), 0], [0, 0, z0 - z1], b.n, top, (x, y, z) => b.top === b.side ? [x / s, z / s] : [x / TS, z / TS]);
      for (const [z, sg] of [[z0, -1], [z1, 1]]) { // side triangles as thin wedges
        const n = [0, 0, sg], base = pos.length / 3, N = 6;
        for (let i = 0; i <= N; i++) { const x = xl + (xh - xl) * i / N; for (const y of [y0, y0 + (y1 - y0) * i / N]) { pos.push(x, y, z); nor.push(...n); uv.push(x / s, y / s); lay.push(side, 1); edge.push(...NONE); } }
        for (let i = 0; i < N; i++) { const p = base + i * 2, f = (sg > 0) === up; f ? idx.push(p, p + 2, p + 3, p, p + 3, p + 1) : idx.push(p, p + 3, p + 2, p, p + 1, p + 3); }
      }
      continue;
    }
    const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cz = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    let run = 0;
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length], dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz), n = [-dz / l, 0, dx / l], r0 = run; run += l;
      const N = v => { const h = Math.hypot(v[0] - cx, v[1] - cz); return [(v[0] - cx) / h, 0, (v[1] - cz) / h]; };
      const na = b.smooth && N(p), nb = b.smooth && N(q), ax = Math.abs(n[0]) > .7;
      quad(b, [p[0], y0, p[1]], [dx, 0, dz], [0, y1 - y0, 0], n, side,
        b.fit ? (x, y, z, s, t) => [s, t] : b.smooth ? (x, y, z, s) => [(r0 + s * l) / S, y / S] : b.turn && !ax ? (x, y) => [y / S, x / S] : (x, y, z) => [(ax ? z : x) / S, y / S], b.smooth ? t => na.map((v, k) => v + (nb[k] - v) * t) : 0);
    });
    if (pts.length === 4) {
      const [a, , c, d] = pts, e = pts[1]; // reversed order seen from above gives an upward face
      const uvt = b.turn ? (x, y, z) => [z / TS, x / TS] : TS ? (x, y, z) => [x / TS, z / TS] : (x, y, z, s, t) => [s, t];
      quad(b, [a[0], y1, a[1]], [e[0] - a[0], 0, e[1] - a[1]], [d[0] - a[0], 0, d[1] - a[1]], [0, 1, 0], top, uvt);
      if (y0 > 0) quad(b, [d[0], y0, d[1]], [c[0] - d[0], 0, c[1] - d[1]], [a[0] - d[0], 0, a[1] - d[1]], [0, -1, 0], side, S ? (x, y, z) => [x / S, z / S] : uvt);
    } else {
      const base = pos.length / 3, s = TS || 64; pos.push(cx, y1, cz); nor.push(0, 1, 0); uv.push(cx / s, cz / s); lay.push(top, b.tint); edge.push(...NONE);
      for (const p of pts) { pos.push(p[0], y1, p[1]); nor.push(0, 1, 0); uv.push(p[0] / s, p[1] / s); lay.push(top, b.tint); edge.push(...NONE); }
      pts.forEach((_, i) => idx.push(base, base + 1 + i, base + 1 + (i + 1) % pts.length));
    }
  }
  // shelf packing, tallest first. The corner texels stay white for faces without a chart: round caps and ramp sides
  const order = charts.slice().sort((a, b) => b.h - a.h || b.w - a.w), n = pos.length / 3, lm = new Float32Array(n * 2).fill(1); let x = 2, y = 0, row = 2;
  for (const c of order) { if (x + c.w > ATLAS) { x = 0; y += row; row = 0; } c.x = x; c.y = y; x += c.w; row = Math.max(row, c.h); }
  for (const c of charts) for (let i = c.first; i < c.last; i++) { // back from a corner's position to its place on the face
    const f = d => (d[0] * (pos[i * 3] - c.a[0]) + d[1] * (pos[i * 3 + 1] - c.a[1]) + d[2] * (pos[i * 3 + 2] - c.a[2])) / (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
    lm[i * 2] = c.x + .5 + (f(c.u) * c.nu - c.i0) / (c.i1 - c.i0) * (c.w - 1); lm[i * 2 + 1] = c.y + .5 + (f(c.v) * c.nv - c.j0) / (c.j1 - c.j0) * (c.h - 1);
  }
  const layout = charts.reduce((h, c) => (Math.imul(h, 31) + c.x * 7 + c.y * 1031 + c.w * 13 + c.h) | 0, 7);
  return { charts, lm, layout, height: y + row, edge: new Uint16Array(edge), pos: new Float32Array(pos), nor: new Float32Array(nor), uv: new Float32Array(uv), lay: new Float32Array(lay), idx: new Uint32Array(idx) };
}
