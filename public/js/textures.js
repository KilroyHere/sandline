// Procedural surface textures. Everything is painted from a few precomputed tileable noise tables, so all layers
// together cost a few hundred milliseconds. Two texture arrays come out:
//   color  RGBA8 sRGB, alpha = height (plaster damage sits below 0.55, the world shader relies on that)
//   normal RGBA8, tangent-space normal derived from the height; blue = grain, so the detail layer gives relief and speckle in one lookup
import * as THREE from './vendor/three.module.min.js';

export const LAYER = { sand: 0, tan: 1, cream: 2, rose: 3, stone: 4, pave: 5, crate: 6, metal: 7, wood: 8, trim: 9, cloth: 10, glass: 11, detail: 12, barrel: 13, tile: 14, iron: 15, track: 16, bark: 17 };
export const LAYERS = 18;

const N = 512, W = N - 1, PX = N * N;
let color, H, base;                      // output bytes, height of the current layer, byte offset of the current layer

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
function rng(seed) { let s = seed | 0; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function put(i, r, g, b, h) { const o = base + i * 4; color[o] = r; color[o + 1] = g; color[o + 2] = b; H[i] = h; }

// Tileable value-noise fbm with px * py lattice cells in the first octave, stretched to 0..1.
function noise(px, py, octaves, seed, gain = .5) {
  const out = new Float32Array(PX), rnd = rng(seed), xi = new Int32Array(N), xj = new Int32Array(N), xw = new Float32Array(N);
  let amp = 1;
  for (let o = 0; o < octaves && px <= N && py <= N; o++, px *= 2, py *= 2, amp *= gain) {
    const g = new Float32Array(px * py); for (let i = 0; i < g.length; i++) g[i] = rnd() * amp;
    for (let x = 0; x < N; x++) { const u = x * px / N, f = Math.floor(u), t = u - f; xi[x] = f; xj[x] = (f + 1) % px; xw[x] = t * t * (3 - 2 * t); }
    for (let y = 0, k = 0; y < N; y++) {
      const v = y * py / N, f = Math.floor(v), t = v - f, w = t * t * (3 - 2 * t), a = f * px, b = ((f + 1) % py) * px;
      for (let x = 0; x < N; x++, k++) {
        const i = xi[x], j = xj[x], q = xw[x], p = g[a + i] + (g[a + j] - g[a + i]) * q, r = g[b + i] + (g[b + j] - g[b + i]) * q;
        out[k] += p + (r - p) * w;
      }
    }
  }
  let lo = 1e9, hi = -1e9; for (let i = 0; i < PX; i++) { const v = out[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
  const s = 1 / (hi - lo); for (let i = 0; i < PX; i++) out[i] = (out[i] - lo) * s;
  return out;
}
let A, B, C, D, V; // broad, medium, small, grain, vertical streaks
const at = (T, x, y) => T[((y & W) << 9) | (x & W)];

// Courses of blocks with random widths. fills dist (pixels to the nearest joint) and tone (random per block).
function courses(rows, minW, maxW, seed, wobble) {
  const rnd = rng(seed), dist = new Float32Array(PX), tone = new Float32Array(PX), hue = new Float32Array(PX), h = N / rows, lines = [];
  for (let r = 0; r < rows; r++) {
    const e = [Math.floor(rnd() * maxW)]; for (;;) { const n = e[e.length - 1] + minW + rnd() * (maxW - minW); if (n > e[0] + N - minW * .7) break; e.push(n); }
    lines.push(e.map((x, i) => ({ x, end: i + 1 < e.length ? e[i + 1] : e[0] + N, t: rnd(), u: rnd() })));
  }
  const id = lines.map(l => { const m = new Uint8Array(N); l.forEach((b, i) => { for (let x = Math.floor(b.x); x < b.end; x++) m[x & W] = i; }); return m; });
  for (let y = 0, k = 0; y < N; y++) for (let x = 0; x < N; x++, k++) {
    const wx = x + (C[k] - .5) * wobble, wy = y + (at(C, x + 200, y + 90) - .5) * wobble;
    const yy = (wy + N) % N, r = Math.min(rows - 1, Math.floor(yy / h)), b = lines[r][id[r][Math.floor(wx) & W]];
    let q = wx; if (q < b.x - 1) q += N; if (q > b.end + 1) q -= N;
    const fy = yy - r * h;
    dist[k] = Math.max(0, Math.min(q - b.x, b.end - q, fy, h - fy)); tone[k] = b.t; hue[k] = b.u;
  }
  return { dist, tone, hue };
}

function sand() {
  const R = 6.2831853 / N;
  for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
    const a = A[i], b = B[i], c = C[i], d = D[i];
    const s = .5 + .5 * Math.sin((x * 5 + y * 21) * R + (b - .5) * 11 + (a - .5) * 9), crest = s * s * (3 - 2 * s);
    const amp = smooth(.38, .72, at(A, x + 170, y + 60)), rip = (crest - .5) * amp;
    const peb = smooth(.80, .86, at(C, x + 77, y + 301)) * smooth(.45, .6, b);
    const v = 1 + (a - .5) * .16 + (d - .5) * .13 + rip * .13 + (c - .5) * .08 - peb * .2;
    put(i, 193 * v, 162 * v - (b - .5) * 5, 125 * v - (b - .5) * 14 + peb * 10, .45 + rip * .34 + (b - .5) * .25 + (d - .5) * .10 + peb * .22);
  }
}

function plaster(cr, cg, cb, ox, oy, worn) {
  const bw = N / 10, bh = N / 24;
  for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
    const a = at(A, x + ox, y + oy), b = at(B, x + oy, y + ox), c = at(C, x + ox, y), d = D[i], st = at(V, x + ox, y);
    let v = 1 + (a - .5) * .15 + (c - .5) * .09 + (d - .5) * .07 + (st - .5) * .05, h = .86 + (b - .5) * .10 + (c - .5) * .05 + (d - .5) * .02;
    let r = cr * v + (b - .5) * 7, g = cg * v, l = cb * v - (b - .5) * 9;
    // hairline cracks follow a contour of warped noise
    const e = Math.abs(b + (c - .5) * .24 + (d - .5) * .03 - .52), crack = (1 - smooth(.001, .008, e)) * smooth(.54, .72, at(A, x + oy + 90, y + ox)) * smooth(.34, .52, c);
    if (crack > 0) { const k = 1 - crack * .30; r *= k; g *= k; l *= k; h -= crack * .05; }
    // damage: render coat first, then brick
    const m = at(A, x + ox + 256, y + oy + 128) + (c - .5) * .20 + (d - .5) * .035, coat = smooth(worn - .056, worn - .038, m);
    h -= smooth(worn - .085, worn - .05, m) * .13; // flaking edge
    if (coat > 0) {
      const u = .93 + (c - .5) * .25 + (d - .5) * .2; r = mix(r, 172 * u, coat); g = mix(g, 146 * u, coat); l = mix(l, 117 * u, coat); h = mix(h, .5 + (d - .5) * .08, coat);
      const brick = smooth(worn, worn + .018, m);
      if (brick > 0) {
        const row = Math.floor(y / bh), bx = x / bw + (row & 1) * .5, id = Math.floor(bx) % 10, fx = (bx - Math.floor(bx)) * bw, fy = y - row * bh;
        const e2 = Math.min(fx, bw - fx, fy, bh - fy) + (c - .5) * 3, face = smooth(1.2, 3.2, e2), t = ((id * 37 + row * 91) % 17) / 17, q = .82 + t * .3 + (d - .5) * .25;
        r = mix(r, mix(160, 160 * q + t * 12, face), brick); g = mix(g, mix(140, 108 * q + t * 14, face), brick); l = mix(l, mix(116, 84 * q + t * 6, face), brick);
        h = mix(h, .16 + face * .2 + (d - .5) * .08, brick);
      }
    }
    put(i, r, g, l, h);
  }
}

function stone() {
  const { dist, tone, hue } = courses(4, 105, 215, 11, 4);
  for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
    const a = A[i], c = C[i], d = D[i], e = dist[i] + (d - .5) * 2.5 + (c - .5) * 2, face = smooth(1.2, 3.2, e), bev = smooth(1, 10, e);
    const pit = smooth(.30, .22, at(C, x + 131, y + 47)) * .6, chisel = at(V, y + 60, x) - .5;
    const v = (.90 + tone[i] * .2 + (a - .5) * .14 + (c - .5) * .12 + (d - .5) * .12 + chisel * .07 - pit * .2) * (.92 + bev * .08), k = hue[i] - .5;
    put(i, mix(142, 184 * v + k * 9, face), mix(123, 161 * v, face), mix(98, 131 * v - k * 14, face), .14 + face * .26 + bev * .34 + tone[i] * .08 + (c - .5) * .14 + (d - .5) * .06 + chisel * .06 - pit * .2);
  }
}

function pave() {
  const { dist, tone, hue } = courses(4, 96, 190, 29, 3);
  for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
    const a = A[i], b = B[i], c = C[i], d = D[i], e = dist[i] + (d - .5) * 2 + (c - .5) * 2, sandy = smooth(.55, .8, b) * .55;
    const face = smooth(.8, 2.8, e) * (1 - sandy * smooth(26, 2, e)), bev = smooth(1, 12, e), v = .92 + tone[i] * .17 + (a - .5) * .12 + (c - .5) * .10 + (d - .5) * .11, k = hue[i] - .5;
    put(i, mix(150 + d * 26, 178 * v + k * 12, face), mix(130 + d * 24, 165 * v, face), mix(104 + d * 20, 145 * v - k * 12, face), .36 + face * .2 + bev * .16 + tone[i] * .06 + (c - .5) * .10 + (d - .5) * .06);
  }
}

// Wood along y (grain runs with v). Returns brightness; cheap enough to share between planks and crates.
const grainAt = (x, y, o) => (at(V, x + o, y) - .5) * .42 + (at(V, x * 2 + o * 3, y + o) - .5) * .22;

function wood() {
  const planks = 6, w = N / planks, rnd = rng(5), off = [...Array(planks)].map(() => [Math.floor(rnd() * 400), rnd()]);
  for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
    const p = Math.min(planks - 1, Math.floor(x / w)), f = x - p * w, e = Math.min(f, w - f), [o, t] = off[p], g = grainAt(x, y, o), gap = smooth(1, 3.5, e);
    const v = (.86 + t * .26 + g + (D[i] - .5) * .08 + (A[i] - .5) * .15) * (.38 + .62 * gap), sun = smooth(.5, .8, at(B, x, y + o)) * .35;
    put(i, mix(134, 168, sun) * v, mix(98, 140, sun) * v, mix(66, 108, sun) * v, .2 + gap * .45 + smooth(2, 12, e) * .08 + g * .32);
  }
}

function crate() {
  const F = 58, rnd = rng(8), off = [...Array(16)].map(() => [Math.floor(rnd() * 500), rnd()]);
  const nails = []; for (const a of [29, N - 29]) for (const b of [22, 90, 180, 256, 332, 422, N - 22]) nails.push([a, b], [b, a]);
  for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
    const ex = Math.min(x, N - 1 - x), ey = Math.min(y, N - 1 - y), diag = Math.abs(x - y) * .7071;
    let id, e, lift, gx = x, gy = y; // plank id, distance to its edge, layer height, grain coordinates
    if (ey < F) { id = y < N / 2 ? 0 : 1; e = Math.min(ey + 3, F - ey); lift = 2; gx = y; gy = x; }
    else if (ex < F) { id = x < N / 2 ? 2 : 3; e = Math.min(ex + 3, F - ex, ey - F + 2); lift = 2; }
    else if (diag < 34) { id = 4; e = Math.min(34 - diag, ex - F + 2, ey - F + 2); lift = 1.35; gx = x - y; gy = (x + y) >> 1; }
    else { const w = (N - 2 * F) / 6, p = Math.floor((x - F) / w), f = x - F - p * w; id = 5 + p; e = Math.min(f, w - f); lift = 0; }
    const [o, t] = off[id], g = grainAt(gx, gy, o), gap = smooth(0, 4, e);
    let sh = 1; // contact shadow the raised boards drop on the panel behind them
    if (lift < 2) sh = mix(.60, 1, smooth(0, 22, Math.min(ex, ey) - F)); if (!lift) sh *= mix(.66, 1, smooth(34, 50, diag));
    const v = (.84 + t * .2 + lift * .06 + g + (D[i] - .5) * .07 + (A[i] - .5) * .12) * (.42 + .58 * gap) * sh;
    put(i, 172 * v, 140 * v, (101 + t * 12) * v, .1 + lift * .26 + gap * .16 + smooth(0, 14, e) * .05 + g * .16);
  }
  for (const [nx, ny] of nails) for (let y = -6; y <= 6; y++) for (let x = -6; x <= 6; x++) {
    const d = Math.hypot(x, y); if (d > 6) continue; const i = (ny + y) * N + nx + x, k = base + i * 4, s = smooth(6, 4, d);
    color[k] = mix(color[k], 78, s); color[k + 1] = mix(color[k + 1], 68, s); color[k + 2] = mix(color[k + 2], 60, s); H[i] += s * .1;
  }
}

function metal() { // corrugated sheet, painted teal, rust creeping from the seams
  const R = 6.2831853 / N;
  for (let y = 0, i = 0; y < N; y++) {
    const seam = Math.min(y & 255, 256 - (y & 255));
    for (let x = 0; x < N; x++, i++) {
      const w = .5 + .5 * Math.sin(x * 16 * R), a = A[i], c = C[i], d = D[i], st = at(V, x, y >> 1), lap = smooth(3, 5, seam);
      const rust = smooth(.60, .74, at(B, x + 40, y) * .66 + c * .24 + st * .16 + smooth(46, 0, seam) * .17), fade = (at(A, x + 99, y + 200) - .5) * .25;
      const v = (.86 + w * .18 + (a - .5) * .15 + (d - .5) * .07 + fade) * (.6 + lap * .4), q = .72 + c * .45 + (d - .5) * .3;
      const chip = smooth(.44, .5, rust) * (1 - smooth(.5, .7, rust)) * .5; // bare edge around the rust
      put(i, mix(66 * v, 112 * q, rust) + chip * 30, mix(136 * v, 74 * q, rust) + chip * 14, mix(139 * v, 53 * q, rust), .2 + w * .5 + lap * .12 + rust * (d - .5) * .16 - rust * .03);
    }
  }
}

function barrel() { // steel drum, v runs once over its height
  for (let y = 0, i = 0; y < N; y++) {
    const v = y / N, rib = Math.max(smooth(.035, .012, Math.abs(v - .335)), smooth(.035, .012, Math.abs(v - .665)), smooth(.04, .02, Math.min(v, 1 - v)));
    const band = v > .39 && v < .61 ? 1 : 0;
    for (let x = 0; x < N; x++, i++) {
      const a = A[i], c = C[i], d = D[i], st = at(V, x, y >> 1);
      const rust = smooth(.58, .7, B[i] * .6 + c * .22 + st * .22 + rib * .08 + smooth(.12, 0, Math.min(v, 1 - v)) * .16), s = .86 + (a - .5) * .25 + (d - .5) * .08 + rib * .12 - st * .08, q = .7 + c * .45 + (d - .5) * .3;
      put(i, mix((band ? 205 : 158) * s, 118 * q, rust), mix((band ? 190 : 66) * s, 70 * q, rust), mix((band ? 158 : 48) * s, 44 * q, rust), .35 + rib * .5 + rust * (d - .5) * .16);
    }
  }
}

function iron() { // riveted plate in oxide red, sun-bleached, rust weeping from the seams
  for (let y = 0, i = 0; y < N; y++) {
    const sy = Math.min(y & 255, 256 - (y & 255)), row = Math.min(Math.abs((y & 255) - 14), Math.abs((y & 255) - 242));
    for (let x = 0; x < N; x++, i++) {
      const a = A[i], c = C[i], d = D[i], st = at(V, x, y >> 1), sx = Math.min(x & 255, 256 - (x & 255)), seam = Math.min(sx, sy), lap = smooth(1.5, 4, seam);
      const col = Math.min(Math.abs((x & 255) - 14), Math.abs((x & 255) - 242)), along = col < row ? y : x, off = Math.min(col, row), rv = smooth(5.5, 3.5, Math.hypot(off, ((along + 16) & 31) - 16));
      const rust = smooth(.58, .74, at(B, x + 210, y + 90) * .62 + c * .22 + st * .2 + smooth(40, 0, seam) * .12), sun = smooth(.45, .75, at(A, x + 60, y + 330)) * .4;
      const v = (.88 + (a - .5) * .2 + (d - .5) * .08 + (st - .5) * .1 + rv * .1) * (.55 + lap * .45), q = .7 + c * .45 + (d - .5) * .3;
      put(i, mix(mix(130, 154, sun) * v, 104 * q, rust), mix(mix(76, 108, sun) * v, 68 * q, rust), mix(mix(58, 88, sun) * v, 47 * q, rust), .3 + lap * .18 + rv * .4 + rust * (d - .5) * .2 + (c - .5) * .05);
    }
  }
}

function track() { // ballast with sleepers in it; the bed runs along x, its middle a quarter of the way down, sand from both sides
  const T = N / 5, rnd = rng(17), off = [...Array(5)].map(() => [Math.floor(rnd() * 400), rnd(), (rnd() - .5) * 8]);
  for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
    const w = ((y - 128 + 768) & W) - 256, a = A[i], b = B[i], c = C[i], d = D[i], k = Math.min(4, Math.floor(x / T)), [o, t, sh] = off[k], fx = Math.abs(x - (k + .5) * T);
    const c2 = at(C, x * 2 + 40, y * 2 + 9), c3 = at(C, x * 3 + 7, y * 3 + 300), st = Math.max(c2, c3 * .96), rock = smooth(.36, .66, st), hue = at(C, (x >> 3) * 8 + 31, (y >> 3) * 8 + 77) - .5; // broken stone
    const u = (.70 + rock * .30 + hue * .34 + (d - .5) * .2) * (.92 + (a - .5) * .2); let r = 166 * u, g = 145 * u, l = 119 * u, h = .32 + rock * .26 + (d - .5) * .1;
    const e = Math.min(21 - fx, 158 - Math.abs(w + sh)) + (c - .5) * 5, wood = smooth(0, 3, e); // old timber, half sunk
    if (wood > 0) { const gr = (at(V, y + o, x) - .5) * .5 + (at(V, y * 2 + o * 3, x + o) - .5) * .3, v = .8 + t * .24 + gr + (d - .5) * .12; r = mix(r, 112 * v, wood); g = mix(g, 90 * v, wood); l = mix(l, 68 * v, wood); h = mix(h, .5 + gr * .3 + smooth(0, 10, e) * .06, wood); }
    const oil = smooth(70, 20, Math.abs(w)) * smooth(.4, .7, b) * .3; r *= 1 - oil; g *= 1 - oil; l *= 1 - oil;
    const sand = smooth(178, 246, Math.abs(w) + (b - .5) * 90 + (c - .5) * 60), v = 1 + (a - .5) * .16 + (d - .5) * .13 + (c - .5) * .08; // drifts over the shoulders
    const some = Math.max(sand, smooth(.62, .8, at(B, x + 99, y + 180)) * .55); put(i, mix(r, 193 * v, some), mix(g, 162 * v, some), mix(l, 125 * v, some), mix(h, .45 + (b - .5) * .2 + (d - .5) * .1, some));
  }
}

function bark() { // grey ridges that split and join, dark furrows between them. y runs up the trunk
  for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
    const wx = x + (B[i] - .5) * 34, a = A[i], c = C[i], d = D[i], r1 = at(V, wx | 0, y >> 1), r2 = at(V, (wx * 2 | 0) + 190, y + 77), f = r1 * .62 + r2 * .38 + (c - .5) * .22;
    const ridge = smooth(.36, .56, f), split = smooth(.70, .78, at(C, x + 91, (y >> 1) + 33)) * ridge, moss = smooth(.6, .8, at(B, x + 240, y + 120)) * .3;
    const v = (.62 + ridge * .40 + (r2 - .5) * .24 + (d - .5) * .2 + (a - .5) * .22) * (1 - split * .35);
    put(i, mix(138, 142, moss) * v, mix(121, 134, moss) * v, mix(99, 100, moss) * v, .14 + ridge * .5 + (r2 - .5) * .22 + (d - .5) * .12 - split * .2);
  }
}

function trim() { // dressed limestone
  const { dist, tone } = courses(2, 200, 312, 43, 4);
  for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
    const a = A[i], c = C[i], d = D[i], e = dist[i] + (d - .5) * 1.5, face = smooth(.8, 3, e), chip = smooth(.76, .84, at(C, x + 311, y + 20)) * smooth(.4, .6, B[i]);
    const v = .95 + tone[i] * .07 + (a - .5) * .13 + (c - .5) * .07 + (d - .5) * .07 - chip * .14;
    put(i, mix(150, 201 * v, face), mix(134, 183 * v, face), mix(110, 157 * v, face), .3 + face * .26 + (a - .5) * .12 + (d - .5) * .05 + (c - .5) * .06 - chip * .22);
  }
}

function cloth() {
  const R = 6.2831853 / N;
  for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
    const f = (x + (B[i] - .5) * 5) / N * 4, s = Math.abs(((f % 1) + 1) % 1 - .5), red = smooth(.262, .238, s), pin = smooth(.012, .006, Math.abs(s - .31));
    const weave = ((x >> 1) + (y >> 1) & 1) * .05, fold = Math.sin(y * 3 * R + (A[i] - .5) * 7) * .5 + .5, v = .87 + weave + fold * .08 + (A[i] - .5) * .14 + (D[i] - .5) * .08, t = Math.max(red, pin);
    put(i, mix(226, 188, t) * v, mix(208, 58, t) * v, mix(176, 44, t) * v, .4 + fold * .3 + weave * 1.2);
  }
}

function glass() { // a whole window: 2 x 3 panes behind a painted frame
  for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
    const px = x / N * 2, py = y / N * 3, fx = Math.min(px % 1, 1 - px % 1) * 256, fy = Math.min(py % 1, 1 - py % 1) * 170, e = Math.min(fx, fy), bar = smooth(13, 10, e), lip = smooth(26, 12, e);
    const id = Math.floor(px) + Math.floor(py) * 2, t = ((id * 47 + 13) % 11) / 11, d = D[i], curtain = (at(V, x >> 1, 7) - .3) * 26 * smooth(.05, .3, Math.abs(x / N - .5)), g = (1 - lip * .5) * (.8 + t * .4);
    const v = .8 + grainAt(x, y, 50) * .6 + d * .2, dust = smooth(.4, 0, py % 1) * 22 * B[i];
    put(i, mix((36 + curtain + dust) * g, 98 * v, bar), mix((48 + curtain + dust) * g, 128 * v, bar), mix((57 + curtain * .8 + dust * .8) * g, 122 * v, bar), .3 + bar * .5 + t * .001);
  }
}

function tile() { // roof tiles: half pipes in rows. x runs down the slope, y across it
  const rnd = rng(61), tone = Array.from({ length: 64 }, () => [rnd(), rnd(), rnd()]);
  for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
    const col = Math.floor(y / 64), v = (y % 64) / 64, pipe = Math.sin(v * Math.PI), [t, h, slip] = tone[col * 8 + ((x + 512 - (tone[col][2] * 9 | 0)) >> 6 & 7)], u = ((x + 512 - (tone[col][2] * 9 | 0)) % 64) / 64;
    const lap = smooth(.0, .09, u) * smooth(1, .97, u), dip = smooth(.0, .34, pipe), a = A[i], c = C[i], d = D[i], lichen = smooth(.62, .8, at(B, x + 33, y + 71) + (c - .5) * .3) * .5;
    const k = (.78 + t * .34 + (a - .5) * .2 + (c - .5) * .14 + (d - .5) * .1) * (.45 + .55 * dip) * (.55 + .45 * lap) * (.96 + slip * .08);
    put(i, mix(186 + h * 22, 168, lichen) * k, mix(112 + h * 26, 150, lichen) * k, mix(80 + h * 16, 112, lichen) * k, .1 + pipe * .55 + lap * .14 + u * .1 + (d - .5) * .05);
  }
}

function detail() { // utility noise, stored so that the sRGB decode gives the value back. r grain, g broad, b medium
  const enc = new Uint8Array(1024); for (let i = 0; i < 1024; i++) { const v = i / 1023; enc[i] = 255 * (v < .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055); }
  for (let i = 0; i < PX; i++) put(i, enc[(D[i] * .55 + C[i] * .45) * 1023 | 0], enc[A[i] * 1023 | 0], enc[B[i] * 1023 | 0], .5 + (D[i] - .5) * .5 + (C[i] - .5) * .4);
}

// Normal from height, plus a touch of cavity shading painted into the colour.
function finish(layer, normal, strength, cavity) {
  const o = layer * PX * 4;
  for (let y = 0, i = 0; y < N; y++) {
    const u = ((y + 1) & W) << 9, d = ((y - 1) & W) << 9, u4 = ((y + 4) & W) << 9, d4 = ((y - 4) & W) << 9, r = y << 9;
    for (let x = 0; x < N; x++, i++) {
      const nx = (H[r | ((x - 1) & W)] - H[r | ((x + 1) & W)]) * strength, ny = (H[d | x] - H[u | x]) * strength, s = 127 / Math.sqrt(nx * nx + ny * ny + 1), h = H[i];
      normal[o + i * 4] = 128 + nx * s; normal[o + i * 4 + 1] = 128 + ny * s; normal[o + i * 4 + 2] = (D[i] * .55 + C[i] * .45) * 255;
      let c = 1 + (h * 4 - H[r | ((x - 4) & W)] - H[r | ((x + 4) & W)] - H[d4 | x] - H[u4 | x]) * cavity; c = c < .62 ? .62 : c > 1.07 ? 1.07 : c;
      const k = base + i * 4; color[k] *= c; color[k + 1] *= c; color[k + 2] *= c; color[k + 3] = h * 255;
    }
  }
}

const RECIPES = [ // paint, normal strength, cavity
  [sand, 5, .16], [() => plaster(197, 168, 134, 0, 0, .74), 6, .16], [() => plaster(214, 199, 174, 210, 330, .75), 6, .15], [() => plaster(192, 140, 114, 350, 120, .76), 6, .16],
  [stone, 5, .2], [pave, 6, .2], [crate, 9, .12], [metal, 9, .06], [wood, 7, .16], [trim, 6, .16], [cloth, 3, .05], [glass, 6, 0], [detail, 5, 0], [barrel, 9, .06], [tile, 6, .1], [iron, 8, .1], [track, 7, .13], [bark, 9, .16],
];

// Resolves without waiting for timers, so loading is not throttled in a background tab.
export const breathe = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });

export async function buildTextures(anisotropy = 8, onProgress = () => {}) {
  color = new Uint8ClampedArray(PX * 4 * LAYERS); H = new Float32Array(PX);
  const normal = new Uint8Array(PX * 4 * LAYERS), out = color;
  A = noise(3, 3, 6, 101); B = noise(6, 6, 5, 202); await breathe();
  C = noise(24, 24, 4, 303); D = noise(128, 128, 3, 404, .7); V = noise(64, 3, 4, 505, .6); await breathe();
  for (let l = 0; l < LAYERS; l++) {
    base = l * PX * 4; const [paint, strength, cavity] = RECIPES[l];
    paint(); finish(l, normal, strength, cavity);
    onProgress((l + 1) / LAYERS); await breathe();
  }
  A = B = C = D = V = H = color = null;
  const make = (data, format, space, sharp) => {
    const t = new THREE.DataArrayTexture(data, N, N, LAYERS);
    t.format = format; t.type = THREE.UnsignedByteType; t.colorSpace = space;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.anisotropy = sharp; t.needsUpdate = true;
    return t;
  };
  return { color: make(new Uint8Array(out.buffer), THREE.RGBAFormat, THREE.SRGBColorSpace, anisotropy), normal: make(normal, THREE.RGBAFormat, THREE.NoColorSpace, Math.min(4, anisotropy)) };
}
