// Surface detail for people and weapons: one small tiling texture plus the table that says how each material
// uses it. Channels: R twill cloth, G coarse nylon weave, B grain (leather, skin, cast polymer), A mottling.
import * as THREE from '../vendor/three.module.min.js';

/** Material ids stored per vertex. 0 is plain paint, also what geometry without the attribute gets. */
export const MATERIAL = { plain: 0, cloth: 1, nylon: 2, leather: 3, skin: 4, metal: 5, polymer: 6, wood: 7, glass: 8, knit: 9 };

const SIZE = 256, TAU = Math.PI * 2;
/** Tiling value noise with `cells` lattice cells per tile. */
function lattice(cells, seed) {
  const g = new Float32Array(cells * cells);
  let s = seed >>> 0;
  for (let i = 0; i < g.length; i++) { s = Math.imul(s ^ (s >>> 15), 2246822519) + 1013904223 >>> 0; g[i] = s / 4294967295; }
  return (u, v) => {
    u *= cells; v *= cells;
    const i = Math.floor(u), j = Math.floor(v); let a = u - i, b = v - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b);
    const i0 = i % cells, i1 = (i0 + 1) % cells, j0 = (j % cells) * cells, j1 = (j + 1) % cells * cells;
    return (g[i0 + j0] * (1 - a) + g[i1 + j0] * a) * (1 - b) + (g[i0 + j1] * (1 - a) + g[i1 + j1] * a) * b;
  };
}

let texture = null;
export function detailTexture() {
  if (texture) return texture;
  const px = new Uint8Array(SIZE * SIZE * 4), n8 = lattice(8, 11), n16 = lattice(16, 12), n32 = lattice(32, 13), n64 = lattice(64, 14), n128 = lattice(128, 15), n4 = lattice(4, 16);
  const thread = x => Math.sqrt(Math.abs(Math.sin(Math.PI * x)));
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const u = x / SIZE, v = y / SIZE, o = (y * SIZE + x) * 4, slub = n64(u, v) * 0.25 + 0.75;
    const a = u * 32, b = v * 32, over = ((Math.floor(a) + Math.floor(b)) & 3) < 2;
    px[o] = 255 * slub * (over ? thread(a) * (0.75 + 0.25 * thread(b)) : thread(b) * 0.72);
    const c = u * 16, d = v * 16, up = (Math.floor(c) + Math.floor(d)) & 1;
    px[o + 1] = 255 * (up ? thread(c) * (0.55 + 0.45 * Math.sin(Math.PI * (d % 1))) : thread(d) * (0.55 + 0.45 * Math.sin(Math.PI * (c % 1)))) * (0.85 + 0.15 * n128(u, v));
    const cell = Math.abs(n32(u, v) - 0.5) + Math.abs(n16(u, v) - 0.5) * 0.7;
    px[o + 2] = 255 * Math.min(1, 0.25 + 1.5 * Math.min(0.4, cell) + 0.2 * n128(u, v));
    px[o + 3] = 255 * (n4(u, v) * 0.34 + n8(u, v) * 0.28 + n16(u, v) * 0.18 + n32(u, v) * 0.12 + n64(u, v) * 0.08);
  }
  texture = new THREE.DataTexture(px, SIZE, SIZE, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping; texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true; texture.anisotropy = 4; texture.needsUpdate = true;
  return texture;
}

/** GLSL: per material { channel mask, tiles per inch } and { bump, albedo variation, gloss variation, broad mottling }. */
export const DETAIL_GLSL = /* glsl */`
uniform sampler2D uDetail;
const vec4 D_MASK[10] = vec4[10](vec4(0.), vec4(1.,0.,0.,0.), vec4(0.,1.,0.,0.), vec4(0.,0.,1.,0.), vec4(0.,0.,1.,0.), vec4(0.,0.,.3,.7), vec4(0.,0.,1.,0.), vec4(0.,0.,.25,.75), vec4(0.), vec4(1.,0.,0.,0.));
const float D_TILE[10] = float[10](1., .95, .9, .55, .8, .5, 1.6, .5, 1., .45);
const vec4 D_AMP[10] = vec4[10](vec4(0.,0.,0.,.10), vec4(.009,.20,.2,.26), vec4(.020,.36,.3,.20), vec4(.010,.22,.5,.30), vec4(.010,.10,.4,.12), vec4(.0,.10,.55,.22), vec4(.012,.12,.4,.10), vec4(.006,.75,.5,.55), vec4(0.,0.,0.,0.), vec4(.022,.40,.2,.16));
float dSide = 0.; // which side of the box a fragment uses; no slope is taken where neighbours differ
vec2 side(vec3 v, float s, int m) { return m == 7 ? (s > 1.5 ? v.zx : v.zy) * vec2(.12, 1.) : s < .5 ? v.zy : s > 1.5 ? v.xz : v.xy; } // wood: grain runs along the barrel
/** Box-projected detail. Returns height in x and broad mottling in y. Explicit gradients keep the seams of the box invisible. */
vec2 detail(vec3 p, vec3 n, int m) {
  vec3 a = abs(n), dx = dFdx(p), dy = dFdy(p); dSide = m == 7 ? (a.y > a.x ? 2. : 0.) : a.x > a.y && a.x > a.z ? 0. : a.y > a.z ? 2. : 1.;
  vec2 uv = side(p, dSide, m), gx = side(dx, dSide, m), gy = side(dy, dSide, m), broad = vec2(.030, .055); float k = D_TILE[m];
  return vec2(dot(textureGrad(uDetail, uv * k, gx * k, gy * k), D_MASK[m]), textureGrad(uDetail, uv * broad + .37, gx * broad, gy * broad).a);
}
/** Tilts the normal by a height field using screen derivatives. */
vec3 bump(vec3 N, vec3 p, float h) {
  vec3 dx = dFdx(p), dy = dFdy(p), r1 = cross(dy, N), r2 = cross(N, dx); float det = dot(dx, r1);
  vec2 g = vec2(dFdx(h), dFdy(h)) * step(fwidth(dSide), .1); g *= step(max(abs(g.x), abs(g.y)), 1.3 * max(length(dx), length(dy))); // no spike where the projection axis changes
  return normalize(abs(det) * N - sign(det) * (g.x * r1 + g.y * r2));
}`;
