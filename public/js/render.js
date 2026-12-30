// Renderer: static world, sky, skyline, palms, actors' material, blob shadows, dynamic resolution.
// All lighting is linear inside the shaders and leaves through finish() (exposure, filmic curve, sRGB).
// three's own colour management is switched off, nothing here uses its built-in materials.
import * as THREE from './vendor/three.module.min.js';
import { Pacer } from './pace.js';
import { MAT, SUN, ATLAS, buildGeometry } from './map.js';
import { LAYER, buildTextures, breathe } from './textures.js';
import { createEffects } from './effects.js';
import { detailTexture, DETAIL_GLSL } from './models/detail.js';
import { growTrees, growWood, CUT } from './trees.js';
import { decorate, decalAtlas } from './decor.js';

THREE.ColorManagement.enabled = false;

const SUN_COLOR = [3.05, 2.42, 1.62];        // matches the sun used by tools/bake.mjs closely enough for the bounce light
// filmic curve: contrast, shoulder, brightest input, and where middle grey goes. B and C follow from those
const TONE = (() => { const a = 1.2, d = .98, hi = 4.4, i = .18, o = .182, p = Math.pow, k = (p(hi, a * d) - p(i, a * d)) * o; return { A: a, D: d, B: (p(hi, a) * o - p(i, a)) / k, C: (p(hi, a * d) * p(i, a) - p(hi, a) * p(i, a * d) * o) / k }; })();
const vec = a => a.map(v => v.toFixed(5)).join(',');

// ------------------------------------------------------------------ shared GLSL
const HEAD = /* glsl */`
precision highp float; precision highp int; precision highp sampler2DArray; precision highp sampler2DShadow;
const vec3 SUN = vec3(${vec(SUN)}), SUNC = vec3(${vec(SUN_COLOR)});
uniform float uTime;
`;
const AIR = HEAD + /* glsl */`
const float ${Object.entries(TONE).map(([k, v]) => `TONE_${k} = ${v.toFixed(6)}`).join(', ')};
// clear sky without clouds, also used for haze and reflections
vec3 skyBase(vec3 d) {
  float h = max(d.y, 0.), s = max(dot(d, SUN), 0.);
  vec3 c = mix(vec3(1.12, 1.03, .86), vec3(.46, .82, 1.0), 1. - exp(-h * 7.));
  c = mix(c, vec3(.11, .37, .66), 1. - exp(-h * 1.55));
  float s5 = s * s; s5 *= s5 * s; float s40 = s5 * s5; s40 *= s40; s40 *= s40; return c + vec3(1., .72, .42) * (.10 * s5 + .16 * s40);
}
vec3 haze(vec3 col, vec3 dir, float dist) {
  float f = 1. - exp(-max(dist - 250., 0.) * .000085);
  return mix(col, skyBase(vec3(dir.x, max(dir.y, .015) * .5, dir.z)) * .92, f);
}
vec3 grade(vec3 c) {
  vec3 e = log2(max(c, vec3(1e-5))) * TONE_A, a = min(exp2(e) / (exp2(e * TONE_D) * TONE_B + TONE_C), vec3(1.)); // Lottes' filmic curve
  a = max(mix(vec3(dot(a, vec3(.2126, .7152, .0722))), a, 1.14), 0.);
  return mix(a * 12.92, 1.055 * pow(max(a, .0031308), vec3(1. / 2.4)) - .055, step(.0031308, a));
}
`, DITHER = /* glsl */`
vec3 dither(vec3 a) { return a + (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5) / 255.; } // against banding
`, COMMON = AIR + DITHER + 'vec3 finish(vec3 c) { return dither(grade(c)); }\n';
const SHADOW = /* glsl */`
uniform sampler2DShadow uShadow; uniform mat4 uShadowM; uniform vec4 uShadowP; // size, 1/size, depth bias, normal offset
float shadowTent(vec3 q, vec2 g) { // g: depth per unit of map, so every tap compares against the surface itself
  if (any(lessThan(q, vec3(0.))) || any(greaterThan(q, vec3(1.)))) return 1.;
  vec2 u = q.xy * uShadowP.x + .5, b = floor(u), f = u - b, c = (b - .5) * uShadowP.y; float z = q.z - uShadowP.z; g *= uShadowP.y; // tap offsets below count in texels
  #define S(ox, oy) texture(uShadow, vec3(c + vec2(ox, oy) * uShadowP.y, z + dot(g, vec2(ox, oy) - f)))
  #if QUALITY > 0 // 5x5 tent out of 9 hardware bilinear taps
    vec2 w0 = 4. - 3. * f, w1 = vec2(7.), w2 = 1. + 3. * f;
    vec2 o0 = (3. - 2. * f) / w0 - 2., o1 = (3. + f) / w1, o2 = f / w2 + 2.;
    float s = w0.x * w0.y * S(o0.x, o0.y) + w1.x * w0.y * S(o1.x, o0.y) + w2.x * w0.y * S(o2.x, o0.y)
            + w0.x * w1.y * S(o0.x, o1.y) + w1.x * w1.y * S(o1.x, o1.y) + w2.x * w1.y * S(o2.x, o1.y)
            + w0.x * w2.y * S(o0.x, o2.y) + w1.x * w2.y * S(o1.x, o2.y) + w2.x * w2.y * S(o2.x, o2.y);
    return s / 144.;
  #else // 3x3 tent out of 4
    vec2 w0 = 3. - 2. * f, w1 = 1. + 2. * f, o0 = (2. - f) / w0 - 1., o1 = f / w1 + 1.;
    return (w0.x * w0.y * S(o0.x, o0.y) + w1.x * w0.y * S(o1.x, o0.y) + w0.x * w1.y * S(o0.x, o1.y) + w1.x * w1.y * S(o1.x, o1.y)) / 16.;
  #endif
}
// curved and moving things: step off the surface
float shadowAt(vec3 p, vec3 n) { return shadowTent((uShadowM * vec4(p + n * uShadowP.w, 1.)).xyz, vec2(0.)); }
// flat faces: follow their plane instead, so shade starts right at the foot of a wall
float shadowOn(vec3 p, vec3 n, vec2 slope) { return shadowTent((uShadowM * vec4(p + n * .3, 1.)).xyz, slope); }
`;
const FLASH = /* glsl */`
uniform vec4 uFlash; uniform vec3 uFlashC; // one short-lived point light for muzzle flashes and explosions; w = 1 / radius^2
vec3 flashAt(vec3 p, vec3 n) {
  if (uFlashC.x <= 0.) return vec3(0.); // nearly always
  vec3 l = uFlash.xyz - p; float d2 = dot(l, l), k = max(1. - d2 * uFlash.w, 0.);
  return uFlashC * (k * k * (.35 + .65 * max(dot(n, l) * inversesqrt(d2 + 1.), 0.)));
}
`;

// ------------------------------------------------------------------ static world
const WORLD_VS = HEAD + /* glsl */`
uniform mat4 viewMatrix, projectionMatrix; uniform mat3 uShadowG; // turns a normal into the slope of its plane in shadow map space
in vec3 position; in vec4 nl; in vec2 uv, lm; in vec4 light, edge; // nl = normal + layer, light = sqrt encoded ambient colour + tint, lm = light map, edge = distance to each sharp edge
out vec3 vP, vN, vL; out vec4 vE, vM; out vec2 vUv; out float vSand; flat out float vLayer; flat out float vTint;
void main() {
  vP = position; vN = nl.xyz / 127.; vec3 c = uShadowG * vN; vM.zw = clamp(-c.xy / (abs(c.z) > 1e-6 ? c.z : 1e-6), -8., 8.); vLayer = nl.w; vUv = uv; vL = light.rgb * light.rgb * 1.6; vM.xy = lm; vE = edge / 16.; vTint = light.a * 2.; vSand = 0.; if (vLayer == 5.) { vSand = light.a * 2. - 1.; vTint = 1.; } // paving carries how much sand has blown onto it instead
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.);
}`;
const WORLD_FS = COMMON + SHADOW + FLASH + /* glsl */`
uniform sampler2DArray uTex, uNrm; uniform sampler2D uLightMap; uniform vec3 cameraPosition;
in vec3 vP, vN, vL; in vec4 vE, vM; in vec2 vUv; in float vSand; flat in float vLayer; flat in float vTint;
out vec4 frag;
const float GLOSS[18] = float[18](0., .02, .03, .02, .06, .12, .04, .45, .05, .08, 0., .9, 0., .4, .05, .22, 0., 0.);
const float RELIEF[18] = float[18](.45, .28, .24, .28, .6, .42, .1, .06, .1, .4, .1, 0., 0., .1, .3, .1, .45, .4); // strength of the fine grain in the normal
// close fit to skyBase away from the sun, for faint mirrors: a fifth of the cost
vec3 skyMirror(float y) { float k = 1. - clamp(y, 0., 1.); k *= k; return mix(vec3(.20, .50, .76), vec3(1.12, 1.03, .86), k * k); }
float fresnel(float c) { float k = 1. - max(c, 0.), q = k * k; return q * q * k; }
const vec3 PAINT[3] = vec3[3](vec3(.125, .205, .185), vec3(.17, .22, .25), vec3(.30, .13, .08)); // old paint on wood: tints of 1.4, 1.6 and 1.8
const vec3 PLASTER[4] = vec3[4](vec3(0), vec3(.55, .39, .235), vec3(.66, .565, .42), vec3(.52, .26, .165));
void main() {
  vec3 toC = cameraPosition - vP; float dist = length(toC); vec3 V = toC / dist, N = normalize(vN);
  int L = int(vLayer + .5); bool flatFace = N.y > .5;
  vec4 t = texture(uTex, vec3(vUv, vLayer)); vec2 nt = texture(uNrm, vec3(vUv, vLayer)).xy * 2. - 1.004;
  vec3 dp1 = dFdx(vP), dp2 = dFdy(vP); float lm = texture(uLightMap, vM.xy).r; vec3 alb = t.rgb, light = vL * (lm * lm);
  // broad variation in world space: x stains, y dirt. Stretched vertically on walls so it reads as weathering
  vec2 mc = abs(N.y) > .5 ? vP.xz / 1150. : vec2(vP.x + vP.z, vP.y * .42 + N.x * 300.) / 760.;
  vec2 macro = texture(uTex, vec3(mc, ${LAYER.detail}.)).gb;
  if (L >= 1 && L <= 3) { // plaster damage only shows where the weathering mask allows it, which hides the tiling
    float clean = 1. - smoothstep(.515, .54, macro.x + (macro.y - .5) * .12), fill = smoothstep(.77, .70, t.a) * clean;
    alb = mix(alb, PLASTER[L] * (.94 + .12 * macro.y), fill); nt *= (1. - fill) * (1. - .6 * clean);
  }
  #if QUALITY > 0 // fine grain up close
    float near = clamp(1.2 - dist / 420., 0., 1.), grain = .5; vec2 fine = vec2(0.); int axis = abs(N.y) > .5 ? 1 : abs(N.x) > .7 ? 0 : 2;
    if (near > 0.) {
      vec3 dc = vec3(axis == 1 ? vP.xz : axis == 0 ? vP.zy : vP.xy, ${LAYER.detail}. * 46.) / 46.; vec2 g1 = (axis == 1 ? dp1.xz : axis == 0 ? dp1.zy : dp1.xy) / 46., g2 = (axis == 1 ? dp2.xz : axis == 0 ? dp2.zy : dp2.xy) / 46.;
      vec3 g = textureGrad(uNrm, dc, g1, g2).xyz; grain = g.z; fine = (g.xy * 2. - 1.004) * near * RELIEF[L];
    }
    if (L < 10 || L > 13) alb *= 1. + (grain - .5) * .42 * near;
  #endif
  if (L < 11 || L > 13) alb *= .84 + .32 * macro.x;
  if (!flatFace && L != 11 && L != 6) { // splashed dust and grime at the foot of walls
    float d = smoothstep(58., 0., vP.y - macro.y * 46.);
    alb = mix(alb, alb * vec3(.76, .69, .60), d * .5);
    alb = mix(alb, vec3(.50, .355, .21), smoothstep(13., 1., vP.y - macro.x * 9.) * .34);
  }
  float tint = vTint;
  if (L == 5) { // blown sand on paving, and drifts of it where paving ends in sand
    alb = mix(alb, vec3(.52, .375, .225) * (.85 + .3 * t.a), smoothstep(.50, .74, macro.y) * .55);
    if (vSand > 0.) { float c = smoothstep(.42, .72, vSand + (macro.y - .5) * .9 + (.5 - t.a) * .5); vec4 s = textureGrad(uTex, vec3(vP.xz / 256., 0.), dp1.xz / 256., dp2.xz / 256.); alb = mix(alb, s.rgb * (.84 + .32 * macro.x), c); nt *= 1. - c * .85; }
  }
  if (L == 8 && tint > 1.3) { // painted wood, worn off along the grain
    float worn = smoothstep(.65, .80, macro.x * .35 + t.a * .72 + (macro.y - .5) * .5); alb = mix(PAINT[clamp(int((tint - 1.3) * 5.), 0, 2)] * (.55 + dot(alb, vec3(1.7))), alb * 1.1, worn); tint = 1.;
  }
  if (L == 15) alb = mix(vec3(dot(alb, vec3(.6, .5, .3))) * vec3(1.02, .95, .86), alb, smoothstep(.55, .95, tint)); // the darker the ironwork, the less red paint is left on it
  alb *= tint;

  // cotangent frame from screen derivatives, no tangents stored
  vec2 du1 = dFdx(vUv), du2 = dFdy(vUv);
  vec3 a = cross(dp2, N), b = cross(N, dp1), T = a * du1.x + b * du2.x, B = a * du1.y + b * du2.y;
  float inv = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
  vec3 Nb = (T * nt.x + B * nt.y) * inv + N * sqrt(max(1. - dot(nt, nt), .05));
  #if QUALITY > 0
    Nb += axis == 1 ? vec3(fine.x, 0., fine.y) : axis == 0 ? vec3(0., fine.y, fine.x) : vec3(fine, 0.);
    // Nothing built has a razor edge: round the last inch towards the neighbouring face, chip it a little and rub it lighter
    float e = min(min(vE.x, vE.y), min(vE.z, vE.w)), ex = dFdx(e), ey = dFdy(e), px = max(abs(ex), abs(ey));
    if (e < 3. && px < 1.6 && L != 0 && (L < 10 || L == 15)) {
      float k = smoothstep(1.5, .15, e - (grain - .4) * 1.3 - (macro.y - .5)) * smoothstep(1.6, .5, px); vec3 o = -(a * ex + b * ey);
      Nb += o * (k * .8 * inversesqrt(max(dot(o, o), 1e-12))); alb *= 1. + k * (L == 7 ? .1 : .34 * grain);
    }
  #endif
  Nb = normalize(Nb);

  float ng = dot(N, SUN), sun = 0., nl = 0.;
  bool under = L == ${LAYER.cloth} && N.y < -.5; // sunlight glows through awnings
  if (under) { sun = shadowAt(vP + vec3(0., 7., 0.), vec3(0.)); nl = .30; }
  else if (ng > 0.) { sun = shadowOn(vP, N, vM.zw) * smoothstep(0., .08, ng); nl = max(dot(Nb, SUN), 0.); }
  vec3 amb = light * (1. + .55 * (Nb.y - N.y) + .25 * dot(Nb - N, V)) * 1.2 + vec3(.040, .038, .040);
  vec3 col = alb * (amb + SUNC * (sun * nl) + flashAt(vP, Nb));

  float gloss = GLOSS[L];
  if (L == 11) { // panes: a dark room behind, the street and sky mirrored in front, each pane set at its own slight angle
    float pane = smoothstep(.62, .45, t.a), id = dot(floor(vUv * vec2(2., 3.)), vec2(1., 2.7)); vec3 R = reflect(-V, normalize(N + .035 * vec3(sin(id * 5.1), sin(id * 3.7 + 1.), cos(id * 4.3)) + (Nb - N) * .15));
    float fr = fresnel(dot(N, V)), open = clamp(dot(light, vec3(1.1)), 0., 1.);
    vec3 town = vec3(.50, .41, .30) * (.55 + .5 * macro.x), mirror = mix(town, skyMirror(R.y), smoothstep(.02, .20, R.y + (macro.y - .5) * .12)) * open;
    col = mix(col, col * .6 + mirror * vec3(.92, .88, .82) * (.075 + .8 * fr), pane);
  } else if (gloss > .1) {
    if (L == 7) gloss *= smoothstep(-.02, .06, alb.b - alb.r * .7); // rust is dull
    vec3 R = reflect(-V, Nb), H = normalize(V + SUN);
    float fr = fresnel(dot(Nb, V)), p = mix(12., 220., gloss);
    float open = clamp(dot(light, vec3(.7)), 0., 1.);
    col += SUNC * (sun * gloss * pow(max(dot(Nb, H), 0.), p) * p * .012);
    col += skyMirror(abs(R.y)) * open * gloss * (.10 + .75 * fr) * t.a;
  }
  if (vTint > 1.96) col = vec3(5.5, 3.1, 1.15); // lantern glass
  frag = vec4(finish(haze(col, -V, dist)), 1.);
}`;

// ------------------------------------------------------------------ sky, drawn last at the far plane
const SKY_VS = HEAD + /* glsl */`
uniform mat4 uInvVP; in vec3 position; out vec3 vD;
void main() { vec4 q = uInvVP * vec4(position.xy, 1., 1.); vD = q.xyz / q.w; gl_Position = vec4(position.xy, 1., 1.); }`;
const SKY_FS = COMMON + /* glsl */`
uniform sampler2DArray uTex; uniform vec3 uEye; in vec3 vD; out vec4 frag;
float cloud(vec2 p) {
  vec2 w = vec2(uTime * .00045, uTime * .0002);
  float a = texture(uTex, vec3(p * .12 + w, ${LAYER.detail}.)).g, b = texture(uTex, vec3(p * .43 + w * 1.7, ${LAYER.detail}.)).b;
  return a * .72 + b * .30;
}
void main() {
  vec3 d = normalize(vD - uEye); float s = max(dot(d, SUN), 0.);
  vec3 c = skyBase(d);
  if (d.y > .02) {
    vec2 p = d.xz / (d.y + .12); float n = cloud(p), m = smoothstep(.49, .74, n);
    float lit = clamp((n - cloud(p + SUN.xz * .22)) * 3.2 + .72, 0., 1.);
    vec3 cc = mix(vec3(.86, .93, 1.0), vec3(2.5, 2.35, 2.1), lit) + vec3(1., .8, .5) * pow(s, 10.) * .35;
    c = mix(c, cc, m * .78 * smoothstep(.03, .24, d.y));
  }
  c += SUNC * (smoothstep(.99955, .99985, s) * 9. + pow(s, 900.) * .9 + pow(s, 120.) * .10);
  frag = vec4(finish(c), 1.);
}`;

// ------------------------------------------------------------------ open water, for maps by the sea
const WATER_VS = HEAD + /* glsl */`
uniform mat4 viewMatrix, projectionMatrix; in vec3 position; out vec3 vP;
void main() { vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }`;
const WATER_FS = COMMON + /* glsl */`
uniform sampler2DArray uTex; uniform vec3 uEye; uniform vec4 uShore; in vec3 vP; out vec4 frag; // uShore: the harbour's edges, x0 z0 x1 z1
float swell(vec2 p) { return texture(uTex, vec3(p * .0011 + uTime * vec2(.0052, .0031), ${LAYER.detail}.)).g * 3.2 + texture(uTex, vec3(p.yx * .0043 - uTime * vec2(.0075, .0101), ${LAYER.detail}.)).b + texture(uTex, vec3(p * .0137 + uTime * vec2(-.021, .017), ${LAYER.detail}.)).g * .45; }
void main() {
  vec3 v = vP - uEye; float dist = length(v), e = 5. + dist * .012; v /= dist; vec2 p = vP.xz;
  float h = swell(p), calm = 1. / (1. + dist * .00055); vec3 N = normalize(vec3((h - swell(p + vec2(e, 0.))) * 1.15 * calm, 1., (h - swell(p + vec2(0., e))) * 1.15 * calm));
  float nv = max(-dot(v, N), 0.), fr = .02 + .98 * pow(1. - nv, 5.); vec3 r = reflect(v, N); r.y = abs(r.y);
  float shallow = exp(-max(p.y - uShore.y, 0.) * .004); vec3 body = mix(vec3(.012, .085, .105), vec3(.045, .20, .19), shallow * .7 + (h - 2.3) * .12) * 1.25;
  vec3 c = mix(body, skyBase(normalize(r)), min(fr, .72)); float s = max(dot(r, SUN), 0.); c += SUNC * (pow(s, 520.) * 1.5 + pow(s, 60.) * .07);
  float quay = p.y - uShore.y; c = mix(c, vec3(.62, .68, .64), smoothstep(9. + h * 4., 2., quay) * .4); c *= mix(.55, 1., smoothstep(0., 70., quay)); // lapping at the wall, in its reflection
  frag = vec4(finish(haze(c, v, dist)), 1.);
}`;

// ------------------------------------------------------------------ palms, trees and bunting: vertex colours, wind, two-sided light
const LEAF_VS = AIR + /* glsl */`
uniform mat4 viewMatrix, projectionMatrix, uShadowM; uniform sampler2DShadow uShadow; uniform vec4 uShadowP; uniform vec3 cameraPosition;
in vec3 position; in vec4 normal; in vec4 color; // a = how much the wind moves it, normal.w = how it is cut, see CUT in trees.js
out vec3 vC; out vec2 vB; flat out int vCut;
void main() {
  vec3 p = position; float w = color.a * color.a * 9., ph = p.x * .011 + p.z * .013;
  p += vec3(sin(uTime * 1.3 + ph) + .4 * sin(uTime * 3.1 + ph * 5.), .7 * sin(uTime * 1.7 + ph * 2.), .8 * cos(uTime * 1.1 + ph)) * w;
  vCut = int(normal.w * 127. + .5);
  int k = gl_VertexID % 3; vB = k == 0 ? vec2(-1., 0.) : k == 1 ? vec2(1., 0.) : vec2(0., 1.); // no index: across the foot of the triangle, and up to its tip
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
  #ifndef DEPTH // lit once per corner, as they are small and lie many deep, and only where it can be seen
    vC = vec3(0.); if (vCut != 0 && vCut != ${CUT.blade} && any(greaterThan(abs(gl_Position.xy), vec2(gl_Position.w + 120.)))) return; // no sprig reaches further than that
    float s = textureLod(uShadow, (uShadowM * vec4(position + SUN * (vCut == 0 ? 3. : 18.), 1.)).xyz - vec3(0., 0., uShadowP.z), 0.); if (vCut != 0) s = s * .8 + .2;
    vec3 alb = color.rgb * color.rgb, N = normalize(normal.xyz), d = p - cameraPosition, sun = SUNC * s; float dist = length(d); d /= dist; if (dot(N, d) > 0.) N = -N;
    float nl = dot(N, SUN), thru = max(-nl, 0.) * .42, sheen = pow(max(dot(reflect(d, N), SUN), 0.), 12.) * .25;
    vC = grade(haze(alb * (mix(vec3(.30, .28, .22), vec3(.42, .55, .74), N.y * .5 + .5) + sun * max(nl, 0.)) + alb * vec3(1.1, 1.12, .55) * sun * thru + sun * sheen * .12, d, dist));
  #endif
}`;
// What is left of a triangle: above zero is leaf. cell.x tells the leaves of one sprig apart
const LEAF_CUT = /* glsl */`
in vec2 vB; flat in int vCut;
float leafCut(out float cell) {
  float x = abs(vB.x), up = 1. - vB.y, q = min(x / max(up, .04), 1.), side = vB.x < 0. ? .5 : 0.; bool olive = vCut == ${CUT.sprig};
  float c = (vB.y - x * (olive ? .66 : .62)) * (olive ? 4.6 : 8.) + side, f = abs(fract(c) - .5); cell = floor(c) + side * 7.;
  return max((olive ? .30 : .47) * pow(max(4. * q * (1. - q), 0.), olive ? .7 : .3) - f, (.05 - x) * 4.); // leaves on both sides of a stem
}`;
const LEAF_FS = open => HEAD + DITHER + LEAF_CUT + /* glsl */`
in vec3 vC; out vec4 frag;
void main() {
  float a = 1., tone = 1.;
  ${open ? `float cell, m = leafCut(cell); a = clamp(m / max(fwidth(m), 1e-4) + .7, 0., 1.); if (a < .1) discard; // the edge is smoothed by the samples of the pixel
  tone = .93 + .14 * fract(sin(cell * 12.9 + float(vCut)) * 43.7);` : `if (vCut == ${CUT.blade}) tone = 1.02 - .08 * smoothstep(.0, .5, abs(vB.x));`}
  frag = vec4(dither(vC * tone), a);
}`;
const LEAF_DEPTH_FS = HEAD + LEAF_CUT + /* glsl */`out vec4 frag; void main() { float c; if ((vCut == ${CUT.sprig} || vCut == ${CUT.spray}) && leafCut(c) < 0.) discard; frag = vec4(1.); }`;

// ------------------------------------------------------------------ marks on walls and ground, and sun in dusty air: see decor.js
const DECAL_VS = HEAD + /* glsl */`
uniform mat4 viewMatrix, projectionMatrix; in vec3 position, mark; out vec3 vM; out float vK;
void main() { vM = mark; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); vK = mark.z * exp(-max(gl_Position.w - 250., 0.) * .0004); }`;
const DECAL_FS = HEAD + /* glsl */`
uniform sampler2D uMarks; in vec3 vM; in float vK; out vec4 frag;
void main() { frag = vec4(mix(vec3(.5), texture(uMarks, vM.xy).rgb, vK), 1.); }`; // drawn as twice the product with what is there: half grey changes nothing
const SHAFT_VS = HEAD + /* glsl */`
uniform mat4 viewMatrix, projectionMatrix; in vec3 position, normal; in vec2 uv; out vec3 vP; out vec2 vUv; flat out vec3 vN;
void main() { vP = position; vN = normal; vUv = uv; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }`;
const SHAFT_FS = HEAD + /* glsl */`
uniform sampler2DArray uTex; uniform vec3 uEye; in vec3 vP; in vec2 vUv; flat in vec3 vN; out vec4 frag;
void main() {
  vec3 d = vP - uEye; float dist = length(d), e = 1. - vUv.x * vUv.x, k = e * e * smoothstep(1., .55, vUv.y) * smoothstep(0., .06, vUv.y) * abs(dot(vN, d)) / dist * smoothstep(20., 150., dist);
  vec2 q = vP.xy * .0022 + vP.zz * vec2(.0017, .0006) + uTime * vec2(.0016, -.0011); float dust = texture(uTex, vec3(q, ${LAYER.detail}.)).b;
  frag = vec4(vec3(1., .80, .52) * (k * (.35 + 1.1 * dust) * .085), 0.);
}`;

// ------------------------------------------------------------------ actors: players, guns, arms, props
// Drawn with ShaderMaterial, not RawShaderMaterial: three then defines USE_SKINNING, USE_INSTANCING and
// USE_INSTANCING_COLOR per object and declares the matching attributes and matrices.
const ACTOR_VS = HEAD + /* glsl */`
uniform mat3 uToWorld;
in vec3 color; in float gloss; in float surface;
out vec3 vP, vN, vC, vW, vB, vBN; out float vG; flat out int vM, vBody; // vBody: 1 on soldiers. three tells only the vertex shader about USE_SKINNING
#ifdef USE_SKINNING
uniform highp sampler2D boneTexture;
mat4 bone(float i) { int s = textureSize(boneTexture, 0).x, j = int(i) * 4, x = j % s, y = j / s; return mat4(texelFetch(boneTexture, ivec2(x, y), 0), texelFetch(boneTexture, ivec2(x + 1, y), 0), texelFetch(boneTexture, ivec2(x + 2, y), 0), texelFetch(boneTexture, ivec2(x + 3, y), 0)); }
#endif
void main() {
  vB = position; vBN = normal; vC = color; vG = gloss; vM = int(surface + .5); vBody = 0;
  #if defined(USE_SKINNING) // bones are already in world space
    vBody = 1; mat4 m = bone(skinIndex.x) * skinWeight.x + bone(skinIndex.y) * skinWeight.y + bone(skinIndex.z) * skinWeight.z + bone(skinIndex.w) * skinWeight.w;
  #elif defined(USE_INSTANCING)
    mat4 m = modelMatrix * instanceMatrix;
  #else
    mat4 m = modelMatrix;
  #endif
  #ifdef USE_INSTANCING_COLOR
    vC *= instanceColor;
  #endif
  vec4 w = m * vec4(position, 1.); vW = w.xyz; vP = uToWorld * w.xyz; vN = uToWorld * (mat3(m) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const ACTOR_FS = COMMON + SHADOW + FLASH + DETAIL_GLSL + /* glsl */`
uniform vec4 uLight; uniform vec3 uTint, uEye; uniform float uFade, uFirst; // uFirst = 1 in the first-person scene
in vec3 vP, vN, vC, vW, vB, vBN; in float vG; flat in int vM, vBody; out vec4 frag;
void main() {
  if (uFade < .999 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) >= uFade) discard;
  vec3 N = normalize(vN), G = N, V = uEye - vP; float dist = length(V); V /= max(dist, 1e-4);
  vec3 alb = vC * uTint; float g = clamp(vG, 0., 1.), sun = uLight.w; int mat = clamp(vM, 0, 9);
  #if QUALITY > 0
    if (uFirst < .5) sun = shadowAt(vW, N * 1.6);
    vec2 h = detail(vB, vBN, mat); vec4 amp = D_AMP[mat];
    float grain = 1. - smoothstep(.02, .10, length(fwidth(vB))), soft = mat == 1 || mat == 2 ? .55 : 0.; // weave fades with distance, creases stay
    N = bump(N, vP, h.x * amp.x * grain + abs(h.y - .5) * soft);
    alb *= 1. + (h.x - .5) * amp.y + (h.y - .5) * 2. * amp.w; g = clamp(g * (1. + (h.x - .5) * 2. * amp.z), 0., 1.);
    if (uFirst > .5 && mat == 5) { // a gun that has been carried: hairline scratches along the barrel, bright where polished steel is worn through, and duller where hands have been
      float hair = texture(uDetail, vec2(vB.z * .05 + vB.y * .06, (vB.y * .8 + vB.x * .6) * 1.1)).b, worn = smoothstep(.74, .92, hair) * smoothstep(.48, .68, h.y) * smoothstep(.42, .62, vG);
      alb = mix(alb, vec3(.40, .385, .36), worn * .22); g = clamp(g * mix(.72, 1.18, smoothstep(.3, .7, h.y)) + worn * .05, 0., 1.);
    }
    if (vBody == 1) {
      if (mat == 1) { // uniforms: creases that run round the limb, and blotches of a darker and a lighter shade of the team's own colour
        vec2 uv = side(vB, dSide, 1), gx = side(dFdx(vB), dSide, 1), gy = side(dFdy(vB), dSide, 1);
        float fold = min(abs(textureGrad(uDetail, uv * vec2(.021, .062) + .11, gx * .062, gy * .062).a - .5), .16), q = textureGrad(uDetail, uv * vec2(.036, .038) + .63, gx * .038, gy * .038).a;
        N = bump(N, vP, fold * 2.6 * (1. - smoothstep(.10, .30, length(gx)))); alb *= .92 + fold * 1.;
        alb *= mix(1., .76, smoothstep(.555, .575, q)) * mix(1., 1.15, smoothstep(.475, .455, q));
      }
      alb = mix(alb, vec3(.34, .25, .15), smoothstep(17., 0., vB.y) * smoothstep(.36, .72, h.y) * .55); // dust climbs boots and trouser legs
    }
  #endif
  bool cloth = mat == 1 || mat == 2 || mat == 9, skin = mat == 4, metal = mat == 5;
  float raw = dot(N, SUN), nv = max(dot(N, V), 0.), nl = skin ? max(raw * .8 + .2, 0.) : max(raw, 0.), up = N.y * .5 + .5;
  // baked ambient arrives as one colour; split it into cooler light from above and warmer light from the ground
  vec3 amb = uLight.rgb * mix(vec3(.74, .62, .48), vec3(1.10, 1.14, 1.20), up) + .025;
  vec3 fl = uFirst > .5 ? uFlashC * .3 * (.4 + .6 * max(-dot(N, V) + 1., 0.)) : flashAt(vW, N);
  vec3 lum = amb + SUNC * (sun * nl) + fl, col = alb * (1. - g * .35) * lum;
  if (skin) col += alb * vec3(.55, .10, .04) * SUNC * sun * (nl - max(raw, 0.)); // light bleeding round the terminator
  float edge = 1. - nv, fr = edge * edge; fr *= fr * edge;
  if (cloth) col += alb * lum * edge * edge * edge * .55; // fibres catch grazing light
  vec3 H = normalize(V + SUN), R = reflect(-V, N); float p = exp2(3. + g * 6.5);
  vec3 f0 = mat == 8 ? vec3(.10) : mix(vec3(.035), max(alb, vec3(.05)) + .08, g * (metal ? .95 : mat == 0 ? .75 : .12));
  col += SUNC * (sun * max(raw, 0.)) * (f0 + (1. - f0) * fr * .5) * (pow(max(dot(N, H), 0.), p) * (p + 8.) * .04 * g);
  vec3 env = mix(uLight.rgb * vec3(.55, .47, .38), skyBase(vec3(R.x, max(R.y, .05), R.z)) * clamp(dot(uLight.rgb, vec3(.8)), .05, 1.), smoothstep(-.25, .3, R.y));
  col += env * (f0 + (1. - f0) * fr * (.25 + .5 * g)) * (cloth ? .1 : .2 + .75 * g);
  if (uFirst < .5) { // faint rim so silhouettes stay readable against walls in the shade
    col += alb * uLight.rgb * edge * edge * edge * .6; col = haze(col, -V, dist);
  }
  frag = vec4(finish(col), 1.);
}`;

const BLOB_VS = HEAD + /* glsl */`
uniform mat4 viewMatrix, projectionMatrix; in vec3 position; in vec4 iPos; in float iSun; out vec2 vQ; out float vA; out float vS;
void main() {
  vQ = position.xy * 58. - normalize(SUN.xz) * 26.; vA = iPos.w; vS = iSun;
  gl_Position = projectionMatrix * viewMatrix * vec4(iPos.x + vQ.x, iPos.y + .35, iPos.z + vQ.y, 1.);
}`;
const BLOB_FS = HEAD + /* glsl */`
in vec2 vQ; in float vA; in float vS; out vec4 frag;
void main() { // contact shadow plus a standing figure cast away from the sun: legs, shoulders, head, softer the further it falls
  vec2 d = -normalize(SUN.xz); float t = clamp(dot(vQ, d), 0., 62.), r = length(vQ - d * t);
  float w = 7.5 + 5. * smoothstep(12., 34., t) - 6. * smoothstep(46., 56., t), soft = 2. + t * .075;
  float c = smoothstep(21., 2., length(vQ)) * .55, s = smoothstep(w + soft, w - soft, r) * (1. - t / 260.) * .74 * vS;
  float a = max(c, s) * vA; frag = vec4(mix(vec3(1.), vec3(.30, .32, .38), a), 1.);
}`;
const GLOW_VS = HEAD + /* glsl */`
uniform mat4 viewMatrix, projectionMatrix; in vec3 position; in vec3 iPos; out vec2 vQ;
void main() { vec4 p = viewMatrix * vec4(iPos, 1.); vQ = position.xy; p.xy += position.xy * 30.; p.z += 5.; gl_Position = projectionMatrix * p; }`;
const GLOW_FS = HEAD + /* glsl */`
in vec2 vQ; out vec4 frag; void main() { float r = length(vQ), g = max(1. - r, 0.); frag = vec4(vec3(1., .56, .22) * g * g * g * .42, 0.); }`;
const DEPTH_VS = HEAD + /* glsl */`uniform mat4 viewMatrix, projectionMatrix; in vec3 position; void main() { gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }`;
const DEPTH_FS = HEAD + /* glsl */`out vec4 frag; void main() { frag = vec4(1.); }`;

// ------------------------------------------------------------------ geometry helpers
// Collects triangles in the world vertex format, for everything that is not in the collision map.
class Builder {
  constructor() { this.pos = []; this.nor = []; this.uv = []; this.layer = []; this.light = []; this.idx = []; }
  vert(x, y, z, nx, ny, nz, u, v, layer, light, tint) {
    this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.uv.push(u, v); this.layer.push(layer);
    this.light.push(...light.map(c => Math.min(255, Math.sqrt(c / 1.6) * 255)), tint * 127.5); return this.pos.length / 3 - 1;
  }
  // a surface of revolution about the vertical axis through (x, z); profile = [[radius, y], ...] going up
  lathe(x, z, profile, sides, layer, scale, light, tint = 1, turn = 0) {
    for (let k = 0; k + 1 < profile.length; k++) {
      const [r0, y0] = profile[k], [r1, y1] = profile[k + 1], l = Math.hypot(r1 - r0, y1 - y0) || 1, ny = (r0 - r1) / l, nr = (y1 - y0) / l, b = this.pos.length / 3;
      for (let i = 0; i <= sides; i++) {
        const a = turn + i / sides * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), u = i / sides * Math.max(1, Math.round(6.283 * Math.max(...profile.map(p => p[0])) / scale));
        this.vert(x + c * r0, y0, z + s * r0, c * nr, ny, s * nr, u, y0 / scale, layer, light, tint); this.vert(x + c * r1, y1, z + s * r1, c * nr, ny, s * nr, u, y1 / scale, layer, light, tint);
        if (i < sides) { const p = b + i * 2; this.idx.push(p, p + 1, p + 2, p + 2, p + 1, p + 3); }
      }
    }
  }
  box(x0, z0, x1, z1, y0, y1, layer, scale, light, tint = 1) {
    const face = (p, u, v, n, uvf) => { const b = this.pos.length / 3; for (const [s, t] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { const q = p.map((c, k) => c + u[k] * s + v[k] * t); this.vert(...q, ...n, ...uvf(q, s, t), layer, light, tint); } this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3); };
    const X = x1 - x0, Y = y1 - y0, Z = z1 - z0, fit = !scale, S = scale || 1;
    face([x0, y0, z1], [X, 0, 0], [0, Y, 0], [0, 0, 1], (q, s, t) => fit ? [s, t] : [q[0] / S, q[1] / S]); face([x1, y0, z0], [-X, 0, 0], [0, Y, 0], [0, 0, -1], (q, s, t) => fit ? [s, t] : [q[0] / S, q[1] / S]);
    face([x1, y0, z1], [0, 0, -Z], [0, Y, 0], [1, 0, 0], (q, s, t) => fit ? [s, t] : [q[2] / S, q[1] / S]); face([x0, y0, z0], [0, 0, Z], [0, Y, 0], [-1, 0, 0], (q, s, t) => fit ? [s, t] : [q[2] / S, q[1] / S]);
    face([x0, y1, z1], [X, 0, 0], [0, 0, -Z], [0, 1, 0], (q, s, t) => fit ? [s, t] : [q[0] / S, q[2] / S]); if (y0 > 0) face([x0, y0, z0], [X, 0, 0], [0, 0, Z], [0, -1, 0], (q, s, t) => fit ? [s, t] : [q[0] / S, q[2] / S]);
  }
  parts() { // the arguments of worldGeometry
    const n = this.pos.length / 3, nl = new Int8Array(n * 4);
    for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) nl[i * 4 + k] = Math.round(this.nor[i * 3 + k] * 127); nl[i * 4 + 3] = this.layer[i]; }
    return [new Float32Array(this.pos), nl, new Float32Array(this.uv), new Uint8Array(this.light), new Uint32Array(this.idx), new Uint16Array(n * 2).fill(64), new Uint16Array(n * 4).fill(65535)]; // a white corner of the light map, no edges
  }
  geometry() { return worldGeometry(...this.parts()); }
}
function worldGeometry(pos, nl, uv, light, idx, lm, edge) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('nl', new THREE.BufferAttribute(nl, 4));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('light', new THREE.BufferAttribute(light, 4, true)); g.setAttribute('lm', new THREE.BufferAttribute(lm, 2, true)); g.setAttribute('edge', new THREE.BufferAttribute(edge, 4)); g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

function decodeLight(LIGHT, verts) { // bytes per vertex rgb, or null when the bake does not match the map
  try { const s = atob(LIGHT); if (s.length !== verts * 3) return null; const b = new Uint8Array(s.length); for (let i = 0; i < b.length; i++) b[i] = s.charCodeAt(i); return b; } catch { return null; }
}

// The light map comes packed (see tools/bake.mjs). Null when it cannot be read or belongs to another map: vertex light then does the work alone.
async function unpackLight({ LIGHTMAP, LAYOUT }, height, layout) {
  if (layout !== LAYOUT) return null;
  try {
    const s = atob(LIGHTMAP), b = new Uint8Array(s.length); for (let i = 0; i < b.length; i++) b[i] = s.charCodeAt(i);
    const m = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()), W = ATLAS; if (m.length !== W * height) return null;
    for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < W; x++, i++) { const l = x ? m[i - 1] : 0, u = y ? m[i - W] : 0, d = x && y ? m[i - W - 1] : 0, lo = l < u ? l : u, hi = l < u ? u : l, k = l + u - d; m[i] = m[i] * 2 + (k < lo ? lo : k > hi ? hi : k); }
    return m;
  } catch { return null; }
}
function lightTexture(data, height) {
  const t = new THREE.DataTexture(data ?? new Uint8Array(4).fill(255), data ? ATLAS : 2, data ? height : 2, THREE.RedFormat, THREE.UnsignedByteType);
  t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true; return t;
}

// Turns map geometry into GPU attributes and fixes up texture coordinates the map cannot know about.
async function staticWorld(brushes, world) {
  const { bounds: BOUNDS, baked: bake, id } = world.map, g = buildGeometry(brushes, world, BOUNDS), map = await unpackLight(bake, g.height, g.layout), lm = new Uint16Array(g.lm.length), n = g.pos.length / 3, baked = decodeLight(bake.LIGHT, n), nl = new Int8Array(n * 4), light = new Uint8Array(n * 4), glassV = [], metalV = [];
  if (!baked || !map) console.warn(`${id}.baked.js does not match the map, light is simplified. Run: npm run bake ${id}`);
  for (let i = 0; i < n; i++) {
    const m = g.lay[i * 2]; for (let k = 0; k < 3; k++) { nl[i * 4 + k] = Math.round(g.nor[i * 3 + k] * 127); light[i * 4 + k] = baked ? baked[i * 3 + k] : [128, 135, 145][k] + g.nor[i * 3 + 1] * 25; }
    nl[i * 4 + 3] = m; light[i * 4 + 3] = Math.min(240, g.lay[i * 2 + 1] * 127.5); if (m === MAT.glass) glassV.push(i); else if (m === MAT.metal) metalV.push(i);
  }
  const each = (list, b, fn) => { for (const i of list) { const x = g.pos[i * 3], y = g.pos[i * 3 + 1], z = g.pos[i * 3 + 2]; if (x >= b.min[0] - .1 && x <= b.max[0] + .1 && y >= b.min[1] - .1 && y <= b.max[1] + .1 && z >= b.min[2] - .1 && z <= b.max[2] + .1) fn(i, x, y, z); } };
  for (const b of brushes) {
    if (b.side === MAT.glass) { const wide = b.max[0] - b.min[0] > b.max[2] - b.min[2]; each(glassV, b, (i, x, y, z) => { g.uv[i * 2] = wide ? (x - b.min[0]) / (b.max[0] - b.min[0]) : (z - b.min[2]) / (b.max[2] - b.min[2]); g.uv[i * 2 + 1] = (y - b.min[1]) / (b.max[1] - b.min[1]); }); }
    else if (b.side === MAT.metal && b.smooth && !b.look) each(metalV, b, (i, x, y, z) => { // drums get their own layer
      nl[i * 4 + 3] = LAYER.barrel; const top = g.nor[i * 3 + 1] > .5;
      if (top) { g.uv[i * 2] = x / 120; g.uv[i * 2 + 1] = .12 + (z - b.min[2]) / 200; } else { g.uv[i * 2] *= 128 / 87.4 * 2; g.uv[i * 2 + 1] = (y - b.min[1]) / (b.max[1] - b.min[1]); }
    });
  }
  // With a light map the vertices only carry colour, scaled to unit brightness. Buried corners have none of their own. The untouched copy is kept for lighting actors.
  const tinted = light.slice(); if (map) for (const c of g.charts) for (let i = c.first; i < c.last; i++) { const dark = light[i * 4 + 1] < 12, [R, G, B] = dark ? [1.05, 1, .9] : [0, 1, 2].map(k => light[i * 4 + k] ** 2), l = .2126 * R + .7152 * G + .0722 * B; [R, G, B].forEach((v, k) => { tinted[i * 4 + k] = Math.min(255, Math.sqrt(v / l / 1.6) * 255); }); }
  for (let i = 0; i < n; i++) { lm[i * 2] = g.lm[i * 2] / ATLAS * 65535; lm[i * 2 + 1] = g.lm[i * 2 + 1] / g.height * 65535; }
  // Paving next to sand on the same level: how near the sand is, in the place of the tint (see WORLD_VS)
  const dunes = brushes.filter(b => b.top === MAT.sand && !b.smooth && !b.look && !b.lookTop && !b.unseen && !b.fence && !b.ramp);
  for (let i = 0; i < n; i++) if (nl[i * 4 + 3] === LAYER.pave) { let near = 0; if (g.nor[i * 3 + 1] > .9) { const x = g.pos[i * 3], y = g.pos[i * 3 + 1], z = g.pos[i * 3 + 2]; for (const b of dunes) if (Math.abs(b.y1 - y) < 1) near = Math.max(near, 1 - Math.hypot(Math.max(b.min[0] - x, 0, x - b.max[0]), Math.max(b.min[2] - z, 0, z - b.max[2])) / 130); } tinted[i * 4 + 3] = 127.5 + near * 127; }
  return { parts: [g.pos, nl, g.uv, tinted, g.idx, lm, g.edge], pos: g.pos, nor: g.nor, light, map: lightTexture(map, g.height) };
}
function around(pos, list) { // the box round these corners
  let a = 1e9, b = 1e9, c = 1e9, d = -1e9, e = -1e9, f = -1e9; for (let k = 0; k < list.length; k++) { const i = list[k] * 3, x = pos[i], y = pos[i + 1], z = pos[i + 2]; if (x < a) a = x; if (x > d) d = x; if (y < b) b = y; if (y > e) e = y; if (z < c) c = z; if (z > f) f = z; }
  return new THREE.Box3(new THREE.Vector3(a, b, c), new THREE.Vector3(d, e, f));
}
// The walls and what is fixed to them in one set of buffers, triangles sorted into a coarse grid. The chunks draw front to back, off-screen ones are skipped.
function chunked(parts, extra, BOUNDS) {
  const [pos, nl, uv, light, from, lm, edge] = parts.map((a, i) => { const b = extra[i], out = new a.constructor(a.length + b.length); out.set(a); out.set(b, a.length); if (i === 4) for (let k = a.length, n = parts[0].length / 3; k < out.length; k++) out[k] += n; return out; });
  const NX = 4, NZ = 3, bins = Array.from({ length: NX * NZ }, () => []), cell = (v, half, k) => Math.max(0, Math.min(k - 1, Math.floor((v + half) / (2 * half) * k)));
  for (let t = 0; t < from.length; t += 3) {
    const a = from[t] * 3, b = from[t + 1] * 3, c = from[t + 2] * 3;
    bins[cell((pos[a] + pos[b] + pos[c]) / 3, BOUNDS.x, NX) + NX * cell((pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3, BOUNDS.z, NZ)].push(from[t], from[t + 1], from[t + 2]);
  }
  const idx = new Uint32Array(from.length), all = worldGeometry(pos, nl, uv, light, idx, lm, edge), chunks = []; let o = 0;
  for (const bin of bins) {
    if (!bin.length) continue; idx.set(bin, o);
    const c = new THREE.BufferGeometry(); for (const k in all.attributes) c.setAttribute(k, all.attributes[k]); c.setIndex(all.index); c.setDrawRange(o, bin.length); o += bin.length;
    const box = around(pos, bin); c.boundingBox = box; c.boundingSphere = box.getBoundingSphere(new THREE.Sphere()); chunks.push(c);
  }
  return { all, chunks };
}

// Deterministic random numbers so every client sees the same town.
function rng(s) { return () => { s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9E3779B9 | 0; let t = Math.imul(s ^ (s >>> 13), 3266489917); return ((t ^ (t >>> 16)) >>> 0) / 4294967296; }; }

// Hanging lanterns, on their own because the rigid-body world takes them over and lets them swing.
function lanterns(lamps) {
  const m = new Builder(), warm = [.55, .46, .36];
  for (const [x, y, z] of lamps) {
    m.lathe(x, z, [[1, y + 10], [1, y + 22]], 6, LAYER.trim, 64, [.05, .04, .03], .3); // rod
    m.lathe(x, z, [[8.5, y + 6], [3, y + 11], [0, y + 12]], 6, LAYER.metal, 128, [.3, .25, .2], .5);
    m.lathe(x, z, [[0, y - 9], [5, y - 8], [7, y - 6], [7, y - 5]], 6, LAYER.metal, 128, [.5, .3, .15], .5);
    m.lathe(x, z, [[5.6, y - 5], [6.6, y + 6]], 6, LAYER.trim, 64, warm, 2);
    for (let i = 0; i < 6; i++) { const a = i / 6 * 6.2832; m.lathe(x + Math.cos(a) * 6.6, z + Math.sin(a) * 6.6, [[.6, y - 6], [.6, y + 7]], 4, LAYER.metal, 128, [.2, .15, .1], .4); }
  }
  return m.geometry();
}

// Close-by dressing: drum rims, palm bark. Everything here is out of reach or within a unit or two of the collision shape.
function dressing(brushes, { palms, trees = [] }, light) {
  const m = new Builder();
  for (const b of brushes) if (b.side === MAT.metal && b.smooth && !b.look) {
    const x = (b.min[0] + b.max[0]) / 2, z = (b.min[2] + b.max[2]) / 2, L = [.34, .36, .38];
    m.lathe(x, z, [[13.9, b.y1 - 1.5], [14.8, b.y1 - 1], [14.8, b.y1 + 1], [13.4, b.y1 + 1], [13.2, b.y1]], 14, LAYER.barrel, 60, L, .95);
    for (const y of [14, 28]) m.lathe(x, z, [[13.9, b.y0 + y - 1.3], [14.9, b.y0 + y - .5], [14.9, b.y0 + y + .5], [13.9, b.y0 + y + 1.3]], 14, LAYER.barrel, 60, L, .95);
  }
  growWood(trees, m, LAYER.bark, light);
  for (const [x, z] of palms) for (let i = 0, L = light(x + 14, 90, z + 12), D = light(x + 14, 24, z + 12); i < 15; i++) { // overlapping collars of old bark
    const y = 14 + i * 12.6, r = 7.6 - i * .06; m.lathe(x, z, [[r - .3, y], [r + 1.5, y + 11.6], [r - .3, y + 13]], 9, LAYER.bark, 120, i ? L : D, .92 + (i * 5 % 3) * .09, i * .7);
  }
  return m;
}

// Decorative land beyond the walls. Far enough that haze does most of the work. The map says what stands there, out of these parts.
function skyline(m, map) {
  const L = [.40, .47, .56], mats = [LAYER.tan, LAYER.cream, LAYER.rose, LAYER.cream, LAYER.tan];
  const dome = (x, z, y, rad, mat, tint = 1) => { const p = []; for (let i = 0; i <= 9; i++) { const a = i / 9 * Math.PI / 2; p.push([Math.cos(a) ** .9 * rad * (1 + .06 * Math.sin(a * 2)), y + Math.sin(a) * rad * 1.12]); } m.lathe(x, z, [[rad * 1.05, y - rad * .5], [rad * 1.05, y], ...p], 20, mat, 256, L, tint); m.lathe(x, z, [[rad * .03, y + rad * 1.1], [rad * .07, y + rad * 1.2], [0, y + rad * 1.5]], 6, LAYER.trim, 256, L); };
  const minaret = (x, z, h, w, mat) => {
    m.box(x - w, z - w, x + w, z + w, 0, h * .55, mat, 256, L); m.box(x - w * 1.15, z - w * 1.15, x + w * 1.15, z + w * 1.15, h * .55, h * .57, LAYER.trim, 160, L);
    m.lathe(x, z, [[w * .82, h * .57], [w * .76, h * .82], [w * 1.25, h * .845], [w * 1.25, h * .875], [w * .5, h * .875], [w * .5, h * .955]], 10, mat, 256, L);
    dome(x, z, h * .955, w * .56, LAYER.metal);
    for (const y of [.2, .32, .44]) for (const s of [-1, 1]) { m.box(x - 14, z + s * w - 3, x + 14, z + s * w + 3, h * y, h * y + 70, LAYER.glass, 0, L, .8); m.box(x + s * w - 3, z - 14, x + s * w + 3, z + 14, h * y, h * y + 70, LAYER.glass, 0, L, .8); }
  };
  // stepped houses all around. free(x, z): leave this one out, the view is open there. far: how much further out than round the town
  const ring = ({ free, far = 1, seed = 77 } = {}) => { const r = rng(seed); for (let i = 0; i < 74; i++) {
    const a = (i + r() * .7) / 74 * Math.PI * 2, d = 1 + r() * .55, x = Math.cos(a) * (2350 * far * d), z = Math.sin(a) * (1950 * far * d), w = 130 + r() * 190, q = 120 + r() * 170, h = 330 + r() * 330 * d, mat = mats[Math.floor(r() * 5)], tint = .85 + r() * .2;
    if (free?.(x, z)) continue;
    m.box(x - w, z - q, x + w, z + q, 0, h, mat, 256, L, tint); m.box(x - w - 6, z - q - 6, x + w + 6, z + q + 6, h - 14, h + 12, LAYER.trim, 160, L, tint);
    if (r() < .55) { const s = .35 + r() * .3, ox = (r() - .5) * w * .7, oz = (r() - .5) * q * .7; m.box(x + ox - w * s, z + oz - q * s, x + ox + w * s, z + oz + q * s, h, h + 90 + r() * 130, mats[Math.floor(r() * 5)], 256, L, tint); }
    else if (r() < .35) dome(x, z, h + 40, Math.min(w, q) * .6, r() < .5 ? LAYER.cream : LAYER.metal, tint);
    const out = Math.abs(x) > Math.abs(z) * 1.2; // windows on the side that faces the player
    for (let k = -1; k <= 1; k++) for (const wy of [h - 110, h - 230]) { if (out) { const f = x - Math.sign(x) * w; m.box(f - 3, z + k * q * .55 - 20, f + 3, z + k * q * .55 + 20, wy, wy + 62, LAYER.glass, 0, L, .8); } else { const f = z - Math.sign(z) * q; m.box(x + k * w * .55 - 20, f - 3, x + k * w * .55 + 20, f + 3, wy, wy + 62, LAYER.glass, 0, L, .8); } }
  } };
  const plain = (list, layer = LAYER.sand) => { for (const [x0, z0, x1, z1] of list) m.box(x0, z0, x1, z1, -40, -6, layer, 256, L); }; // the land they stand on
  map.skyline?.({ m, L, LAYER, ring, dome, minaret, plain });
}

// Palm crowns and strings of pennants, all in one mesh that sways in the vertex shader.
const tmpM = new THREE.Matrix4(), tmpF = new THREE.Frustum();
// before leaves are drawn: only from the first strip in view to the last
const inView = strips => function (gl, scene, camera) {
  tmpF.setFromProjectionMatrix(tmpM.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)); let a = 0, b = 0;
  for (let i = 0; i < strips.length; i++) if (tmpF.intersectsBox(strips[i].box)) { if (!b) a = strips[i].from; b = strips[i].to; }
  this.geometry.setDrawRange(a, b - a);
};
function foliage({ palms, bunting = [], trees = [] }, extra) {
  const pos = [], nor = [], col = [], r = rng(9); let cut = CUT.none;
  const tri = (a, b, c, ca, cb, cc) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1; if (n[1] < 0) for (let k = 0; k < 3; k++) n[k] = -n[k];
    for (const [p, q] of [[a, ca], [b, cb], [c, cc]]) { pos.push(p[0], p[1], p[2]); nor.push(n[0] / l * 127, n[1] / l * 127, n[2] / l * 127, cut); for (let k = 0; k < 3; k++) col.push(Math.sqrt(q[k]) * 255); col.push(q[3] * 255); }
  };
  const frond = (x, y, z, a, rise, len, droop, tone, dry) => {
    const c = Math.cos(a), s = Math.sin(a), S = 13, at = t => { const d = len * t * (1 - .16 * t * t); return [x + c * d, y + rise * len * t * 1.5 - droop * len * t * t * 1.5, z + s * d]; };
    const base = dry ? [.30 * tone, .20 * tone, .085 * tone] : [.075 * tone, .105 * tone, .036 * tone], tip = dry ? [.36 * tone, .25 * tone, .12 * tone] : [.155 * tone, .185 * tone, .078 * tone];
    for (let i = 0; i < S; i++) {
      const t = i / S, p = at(t), q = at((i + 1) / S), w = 1.5 * (1 - t) + .25; // stem
      tri([p[0] - s * w, p[1], p[2] + c * w], [p[0] + s * w, p[1], p[2] - c * w], q, [.25, .2, .08, t], [.25, .2, .08, t], [.25, .2, .08, t + .06]);
      if (i < 1) continue;
      cut = CUT.blade; for (const side of [-1, 1]) for (const h of [0, .5]) { // folded leaflets, longest in the middle
        const u = t + h / S, m = at(u), L = len * (.36 * Math.sin(Math.PI * Math.min(1, u * .84 + .13)) + .05) * (.80 + r() * .36), f = .62 + u * .5, e = at(Math.min(1, u + .018));
        const dx = c * f - s * side, dz = s * f + c * side, dl = Math.hypot(dx, dz), tipP = [m[0] + dx / dl * L, m[1] - L * (.42 + droop * .5 + r() * .22), m[2] + dz / dl * L], mid = [(m[0] + e[0]) / 2 + dx / dl * L * .45, m[1] + L * .03, (m[2] + e[2]) / 2 + dz / dl * L * .45];
        tri(m, e, mid, [...base, u], [...base, u], [...tip, u]); tri(m, mid, tipP, [...base, u], [...tip, u], [...tip, Math.min(1, u + .12)]); tri(e, tipP, mid, [...base, u], [...tip, Math.min(1, u + .12)], [...tip, u]);
      }
      cut = CUT.none;
    }
  };
  for (const [x, z] of palms) {
    const y = 203, turn = r() * 6;
    for (let i = 0; i < 9; i++) frond(x, y, z, turn + i / 9 * 6.283 + r() * .3, .62 + r() * .14, 92 + r() * 14, .60, .9 + r() * .3, false);
    for (let i = 0; i < 8; i++) frond(x, y - 2, z, turn + .35 + i / 8 * 6.283 + r() * .3, .30 + r() * .1, 96 + r() * 12, .72, .75 + r() * .25, false);
    for (let i = 0; i < 6; i++) frond(x, y - 6, z, turn + .2 + i / 6 * 6.283 + r() * .5, -.12, 58 + r() * 14, .75, .8 + r() * .3, true);
  }
  growTrees(trees, pos, nor, col);
  // bunting: [from, to, sag], hung well above head height
  const reds = [.50, .085, .05], creams = [.66, .56, .42], teals = [.05, .24, .25], gold = [.60, .33, .07];
  for (const [a, b, sag] of bunting) {
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]), n = Math.round(len / 26), dx = (b[0] - a[0]) / len, dz = (b[2] - a[2]) / len, at = t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t], sway = t => .75 * Math.sqrt(Math.max(0, Math.sin(Math.PI * t)));
    for (let i = 0; i < n; i++) {
      const p = at(i / n), q = at((i + 1) / n), w0 = sway(i / n), w1 = sway((i + 1) / n), k = [.05, .04, .03], P = [p[0], p[1] + .9, p[2]];
      tri(p, q, P, [...k, w0], [...k, w1], [...k, w0]); tri(P, q, [q[0], q[1] + .9, q[2]], [...k, w0], [...k, w1], [...k, w1]);
      const c = [reds, creams, teals, creams, gold][i % 5], m = [(p[0] + q[0]) / 2 - dz * 2, (p[1] + q[1]) / 2 - 19, (p[2] + q[2]) / 2 + dx * 2], e = 3;
      tri([p[0] + dx * e, p[1], p[2] + dz * e], [q[0] - dx * e, q[1], q[2] - dz * e], m, [...c, w0], [...c, w1], [...c, Math.min(1, w0 + .15)]);
    }
  }
  extra(tri);
  // what is cut out goes last and gets a shader of its own: one that can discard makes the chip shade all that lies behind, too
  // Both in strips across the map, so that only those in view need drawing
  const W = 160, bins = [new Map(), new Map()]; for (let i = 0; i < pos.length / 3; i += 3) { const b = bins[+(nor[i * 4 + 3] === CUT.sprig || nor[i * 4 + 3] === CUT.spray)], k = Math.floor(pos[i * 3] / W); if (!b.has(k)) b.set(k, []); b.get(k).push(i, i + 1, i + 2); }
  const n = pos.length / 3, order = new Uint32Array(n); let o = 0;
  const [whole, open] = bins.map(b => { const from = o, strips = [...b.keys()].sort((p, q) => p - q).map(k => { const list = b.get(k), box = around(pos, list), start = o; order.set(list, o); o += list.length; return { from: start, to: o, box: box.expandByScalar(12) }; }); return { from, count: o - from, strips }; }); // 12: the wind
  const pick = (list, c, T) => { const out = new T(n * c); for (let k = 0, q = 0; k < n; k++) for (let p = order[k] * c, e = p + c; p < e; p++) out[q++] = list[p]; return out; };
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pick(pos, 3, Float32Array), 3)); g.setAttribute('normal', new THREE.BufferAttribute(pick(nor, 4, Int8Array), 4, true)); g.setAttribute('color', new THREE.BufferAttribute(pick(col, 4, Uint8Array), 4, true));
  const part = (from, count) => { if (!count) return null; const h = new THREE.BufferGeometry(); for (const k in g.attributes) h.setAttribute(k, g.attributes[k]); h.setDrawRange(from, count); return h; };
  return { all: g, whole: part(whole.from, whole.count), open: part(open.from, open.count), wholeStrips: whole.strips, openStrips: open.strips };
}

// ------------------------------------------------------------------ baked light lookup
function lightSampler(stat, world) {
  const CELL = 64, OX = Math.ceil(world.map.bounds.x / CELL) + 4, OZ = Math.ceil(world.map.bounds.z / CELL) + 4, NX = OX * 2, NZ = OZ * 2, { pos, nor, light } = stat, n = pos.length / 3, cell = new Int32Array(n), start = new Int32Array(NX * NZ + 1);
  for (let i = 0; i < n; i++) { const x = Math.floor(pos[i * 3] / CELL) + OX, z = Math.floor(pos[i * 3 + 2] / CELL) + OZ; cell[i] = x < 0 || z < 0 || x >= NX || z >= NZ || light[i * 4] + light[i * 4 + 1] === 0 ? -1 : z * NX + x; if (cell[i] >= 0) start[cell[i] + 1]++; }
  for (let i = 0; i < NX * NZ; i++) start[i + 1] += start[i];
  const list = new Int32Array(start[NX * NZ]), fill = start.slice(); for (let i = 0; i < n; i++) if (cell[i] >= 0) list[fill[cell[i]]++] = i;
  return (x, y, z, out) => {
    const cx = Math.floor(x / CELL) + OX, cz = Math.floor(z / CELL) + OZ; let r = 0, g = 0, b = 0, w = 0;
    for (let k = Math.max(0, cz - 1); k <= Math.min(NZ - 1, cz + 1); k++) for (let j = Math.max(0, cx - 1); j <= Math.min(NX - 1, cx + 1); j++) for (let q = start[k * NX + j], e = start[k * NX + j + 1]; q < e; q++) {
      const i = list[q], dx = x - pos[i * 3], dy = y - pos[i * 3 + 1], dz = z - pos[i * 3 + 2];
      if (dx * nor[i * 3] + dy * nor[i * 3 + 1] + dz * nor[i * 3 + 2] <= 0) continue; // faces away: the other side of a wall
      const d = dx * dx + dy * dy * .5 + dz * dz + 300, f = 1 / (d * d), R = light[i * 4], G = light[i * 4 + 1], B = light[i * 4 + 2]; r += R * R * f; g += G * G * f; b += B * B * f; w += f;
    }
    const s = w > 0 ? 1.6 / 65025 / w : 0; out.r = s ? r * s : .4; out.g = s ? g * s : .46; out.b = s ? b * s : .52;
    out.sun = world.clear(x, y, z, x + SUN[0] * 4000, y + SUN[1] * 4000, z + SUN[2] * 4000) ? 1 : 0; return out;
  };
}

// ------------------------------------------------------------------ renderer
const QUALITY = { // shader level, pixel ratio limits, shadow map size
  low: { level: 0, min: .85, max: 1, shadow: 2048 }, medium: { level: 1, min: 1.25, max: 1.25, shadow: 4096 },
  high: { level: 1, min: 2, max: 2, shadow: 4096 }, auto: { level: 1, min: .7, max: 2, start: 1.5, shadow: 4096, dynamic: true },
};

export async function createRenderer(canvas, world, onProgress = () => {}, { debug = false } = {}) {
  const t0 = performance.now(), gl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, stencil: false, powerPreference: 'high-performance' });
  gl.outputColorSpace = THREE.LinearSRGBColorSpace; gl.toneMapping = THREE.NoToneMapping; gl.autoClear = false; gl.info.autoReset = false; gl.debug.checkShaderErrors = debug; gl.setClearColor(0xb9c4c4, 1);
  const scene = new THREE.Scene(), viewScene = new THREE.Scene(), shadowScene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(74, 1, 3, 16000), viewCamera = new THREE.PerspectiveCamera(54, 1, .5, 200);
  camera.rotation.order = 'YXZ';
  let quality = QUALITY.auto, qualityName = 'auto';

  // uniforms shared by reference between all materials
  const U = {
    uTime: { value: 0 }, uTex: { value: null }, uNrm: { value: null }, uShadow: { value: null }, uShadowM: { value: new THREE.Matrix4() }, uShadowG: { value: new THREE.Matrix3() }, uShadowP: { value: new THREE.Vector4() },
    uFlash: { value: new THREE.Vector4(0, 0, 0, 1) }, uFlashC: { value: new THREE.Vector3() }, uEye: { value: new THREE.Vector3() }, uInvVP: { value: new THREE.Matrix4() },
  };
  const defines = { QUALITY: quality.level }, scaled = [];
  const material = (vertexShader, fragmentShader, uniforms = {}, o = {}) => { const m = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader, uniforms: { uTime: U.uTime, ...uniforms }, ...o }); if (fragmentShader.includes('QUALITY')) { m.defines = defines; scaled.push(m); } return m; };
  const add = (geometry, mat, order = 0, to = scene) => { const m = new THREE.Mesh(geometry, mat); m.matrixAutoUpdate = false; m.renderOrder = order; to.add(m); return m; };

  // --- textures and geometry
  // Everything that belongs to one map. What is shared (textures, shaders, soldiers, effects) stays when the map changes.
  async function shape() {
    const map = world.map, brushes = map.build(), stat = await staticWorld(brushes, world); await breathe();
    const sample = lightSampler(stat, world), lamp = {}, light = (x, y, z) => { sample(x, y, z, lamp); return [lamp.r, lamp.g, lamp.b]; };
    const near = dressing(brushes, map, light); map.dress?.({ m: near, LAYER }); const far = new Builder(); skyline(far, map);
    const decor = decorate({ map, brushes, world, m: near, light, LAYER }), leaf = foliage(map, decor.sway); // decor: things on walls go into the still mesh, what hangs or grows into the swaying one
    Object.assign(stat, chunked(stat.parts, near.parts(), map.bounds)); stat.parts = null;
    return { map, stat, far: far.geometry(), leaf, lamps: lanterns(map.lamps), sample, decals: decor.decals, shafts: decor.shafts };
  }
  onProgress(.02, `Laying out ${world.map.name.toLowerCase()}`); await breathe();
  let level = await shape(); const t1 = performance.now(); await breathe();
  const tex = await buildTextures(Math.min(8, gl.capabilities.getMaxAnisotropy()), f => onProgress(.1 + f * .6, 'Painting surfaces')), t2 = performance.now();
  U.uTex.value = tex.color; U.uNrm.value = tex.normal;
  for (const t of [tex.color, tex.normal]) { gl.initTexture(t); await breathe(); }

  const lit = { uTex: U.uTex, uNrm: U.uNrm, uLightMap: { value: null }, uShadow: U.uShadow, uShadowM: U.uShadowM, uShadowG: U.uShadowG, uShadowP: U.uShadowP, uFlash: U.uFlash, uFlashC: U.uFlashC };
  const worldMat = material(WORLD_VS, WORLD_FS, lit), [leafMat, sprigMat] = [false, true].map(open => material(LEAF_VS, LEAF_FS(open), { uShadow: U.uShadow, uShadowM: U.uShadowM, uShadowP: U.uShadowP }, { side: THREE.DoubleSide, alphaToCoverage: open }));
  const over = { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending }, decalMat = material(DECAL_VS, DECAL_FS, { uMarks: { value: decalAtlas(gl) } }, { ...over, blendSrc: THREE.DstColorFactor, blendDst: THREE.SrcColorFactor, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const shaftMat = material(SHAFT_VS, SHAFT_FS, { uTex: U.uTex, uEye: U.uEye }, { ...over, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
  const lanternsNow = { mesh: null, glow: null }; let parts = [], waterMat = null; // meshes of this map, in both scenes
  function furnish() {
    const L = level, put = (g, mat, order, to = scene) => { const m = add(g, mat, order, to); m.frustumCulled = false; parts.push(m); return m; }; lit.uLightMap.value = L.stat.map;
    for (const c of L.stat.chunks) put(c, worldMat, 0).frustumCulled = true;
    lanternsNow.mesh = put(L.lamps, worldMat, 1); put(L.far, worldMat, 3); put(L.leaf.whole, leafMat, 2).onBeforeRender = inView(L.leaf.wholeStrips); if (L.leaf.open) put(L.leaf.open, sprigMat, 4).onBeforeRender = inView(L.leaf.openStrips); // what discards goes after all that is whole
     put(L.decals, decalMat, 11); if (L.shafts) put(L.shafts, shaftMat, 24).frustumCulled = true;
    if (L.map.water) { // a flat sheet, finer near the shore only as far as the shader goes
      const { x0, z0, x1, z1, y } = L.map.water, g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([x0, y, z0, x0, y, z1, x1, y, z1, x1, y, z0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
      waterMat ??= material(WATER_VS, WATER_FS, { uTex: U.uTex, uEye: U.uEye, uShore: { value: new THREE.Vector4() } }); waterMat.uniforms.uShore.value.set(x0, z0, x1, z1); put(g, waterMat, 4);
    }
    put(L.stat.all, depthMat, 0, shadowScene); put(L.leaf.all, leafDepthMat, 0, shadowScene);
  }
  function clearOut() { for (const m of parts) { m.removeFromParent(); m.geometry.dispose(); } parts = []; level?.stat.map.dispose(); level = lit.uLightMap.value = null; }
  const tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  add(tri, material(SKY_VS, SKY_FS, { uTex: U.uTex, uInvVP: U.uInvVP, uEye: U.uEye }, { depthWrite: false }), 10).frustumCulled = false;

  // --- sun shadow map: tight orthographic box around the playable space, drawn once
  const depthMat = material(DEPTH_VS, DEPTH_FS, {}, { side: THREE.DoubleSide }), leafDepthMat = material(LEAF_VS, LEAF_DEPTH_FS, {}, { side: THREE.DoubleSide, defines: { DEPTH: 1 } }); furnish();
  let shadowRT = null;
  function drawShadow(size) {
    const BOUNDS = world.map.bounds; size = Math.min(size, gl.capabilities.maxTextureSize); shadowRT?.depthTexture.dispose(); shadowRT?.dispose();
    const depth = new THREE.DepthTexture(size, size, THREE.UnsignedIntType); depth.compareFunction = THREE.LessEqualCompare; depth.minFilter = depth.magFilter = THREE.LinearFilter;
    shadowRT = new THREE.WebGLRenderTarget(size, size, { depthTexture: depth, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
    const cam = new THREE.OrthographicCamera(), dir = new THREE.Vector3(...SUN), v = new THREE.Vector3(); let best = null;
    for (let i = 0; i < 45; i++) { // the roll about the sun axis that wastes the least area
      const a = i / 45 * Math.PI; cam.up.set(Math.cos(a), 0, Math.sin(a)); cam.position.copy(dir).multiplyScalar(4000); cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
      const b = new THREE.Box3(); for (const x of [-1, 1]) for (const z of [-1, 1]) for (const y of [0, 300]) b.expandByPoint(v.set(x * (BOUNDS.x + 8), y, z * (BOUNDS.z + 8)).applyMatrix4(cam.matrixWorldInverse));
      const s = Math.max(b.max.x - b.min.x, b.max.y - b.min.y); if (!best || s < best.s) best = { s, b, up: cam.up.clone() };
    }
    cam.up.copy(best.up); cam.lookAt(0, 0, 0); const { min, max } = best.b; cam.left = min.x; cam.right = max.x; cam.bottom = min.y; cam.top = max.y; cam.near = -max.z - 900; cam.far = -min.z + 50; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    const texel = Math.max(cam.right - cam.left, cam.top - cam.bottom) / size;
    U.uShadowM.value.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    const e = U.uShadowM.value.elements, row = i => { const a = [e[i], e[i + 4], e[i + 8]], l = a[0] * a[0] + a[1] * a[1] + a[2] * a[2]; return a.map(v => v / l); }; U.uShadowG.value.set(...row(0), ...row(1), ...row(2));
    U.uShadowP.value.set(size, 1 / size, (.35 + texel * .5) / (cam.far - cam.near), .5 + texel * 1.6);
    gl.setRenderTarget(shadowRT); gl.clear(); gl.render(shadowScene, cam); gl.setRenderTarget(null); U.uShadow.value = depth;
  }

  // --- actors
  const toWorld = new THREE.Matrix3(), identity = new THREE.Matrix3(), white = [1, 1, 1], day = { sun: 1, r: .4, g: .44, b: .5 };
  const actorMaterial = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: ACTOR_VS, fragmentShader: ACTOR_FS, uniforms: { uTime: U.uTime, ...lit, uDetail: { value: detailTexture() }, uEye: U.uEye, uLight: { value: new THREE.Vector4() }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uFade: { value: 1 }, uFirst: { value: 0 }, uToWorld: { value: identity } } });
  actorMaterial.defines = defines; scaled.push(actorMaterial);
  // Per-object values: three calls this for every mesh that uses the material, right before its uniforms are uploaded.
  actorMaterial.onBeforeRender = (_r, sc, _c, _g, mesh) => {
    const u = actorMaterial.uniforms, d = mesh.userData; let l = d.light; for (let p = mesh.parent; !l && p; p = p.parent) l = p.userData.light; l ??= day;
    const t = d.tint ?? white, first = sc === viewScene;
    u.uLight.value.set(l.r, l.g, l.b, l.sun); if (t.isColor || t.r !== undefined) u.uTint.value.set(t.r, t.g, t.b); else if (typeof t === 'number') u.uTint.value.setScalar(t); else u.uTint.value.set(t[0], t[1], t[2]);
    u.uFade.value = d.fade ?? 1; u.uFirst.value = first ? 1 : 0; u.uToWorld.value = first ? toWorld : identity; actorMaterial.uniformsNeedUpdate = true;
  };

  // --- blob shadows and lantern glow
  const quad = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), instanced = count => { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(quad, 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.instanceCount = count; return g; };
  const BLOBS = 16, blobG = instanced(BLOBS), blobP = new THREE.InstancedBufferAttribute(new Float32Array(BLOBS * 4), 4).setUsage(THREE.DynamicDrawUsage), blobS = new THREE.InstancedBufferAttribute(new Float32Array(BLOBS), 1).setUsage(THREE.DynamicDrawUsage); blobG.setAttribute('iPos', blobP); blobG.setAttribute('iSun', blobS);
  const blobMesh = add(blobG, material(BLOB_VS, BLOB_FS, {}, { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), 20); blobMesh.frustumCulled = false; blobMesh.visible = false;
  const blobs = {
    count: BLOBS, // sun: 0..1, how much of a cast shadow to draw. Left out, a ray towards the sun decides
    set(i, x, y, z, alpha, sun) {
      if (i < 0 || i >= BLOBS) return; const a = blobP.array, o = i * 4; if (a[o + 3] === 0 && !alpha) return;
      if (alpha > 0) { sun ??= world.clear(x, y + 40, z, x + SUN[0] * 4000, y + 40 + SUN[1] * 4000, z + SUN[2] * 4000) ? 1 : 0; blobS.array[i] += (sun - blobS.array[i]) * .2; }
      a[o] = x; a[o + 1] = y; a[o + 2] = z; a[o + 3] = alpha; blobP.needsUpdate = blobS.needsUpdate = true;
    },
  };
  const premultiplied = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };
  const glowMat = material(GLOW_VS, GLOW_FS, {}, premultiplied);
  function glows() { // the last things to belong to a map: drawn after the blob shadows
    const { lamps } = level.map, g = instanced(lamps.length); g.setAttribute('iPos', new THREE.InstancedBufferAttribute(new Float32Array(lamps.flat()), 3)); const m = lanternsNow.glow = add(g, glowMat, 21); m.frustumCulled = false; m.visible = lamps.length > 0; parts.push(m);
  }
  glows();

  const sampleLight = (x, y, z, out) => (level ? level.sample(x, y, z, out) : out), fx = createEffects({ scene, camera, world, sampleLight, U, material, COMMON, HEAD, premultiplied });

  // --- size and dynamic resolution
  let width = 0, height = 0, ratio = 1;
  const limits = () => { const d = window.devicePixelRatio || 1, max = Math.min(quality.max, d); return [Math.min(quality.min, max), max]; };
  function apply(r) { ratio = r; gl.setPixelRatio(r); gl.setSize(width, height, false); stats.scale = r; fx.detail(r / limits()[1] * (quality.level ? 1 : .5)); }
  const stats = { fps: 0, ms: 16.7, scale: 1, calls: 0, tris: 0, load: null };
  function resize() {
    const w = canvas.clientWidth || window.innerWidth, h = canvas.clientHeight || window.innerHeight, [lo, hi] = limits(); if (!w || !h) return;
    const r = quality.dynamic && width ? Math.max(lo, Math.min(hi, ratio)) : Math.min(hi, quality.start ?? hi); if (w === width && h === height && r === ratio) return;
    width = w; height = h; camera.aspect = viewCamera.aspect = w / h; camera.updateProjectionMatrix(); viewCamera.updateProjectionMatrix(); apply(r); pace.scale = r; pace.hold(1.5);
  }
  // Auto quality: see pace.js. Soldiers switching to their lighter mesh closer in is the lever for machines held back by geometry.
  const pace = new Pacer({ limits, apply, lighten: () => { const u = actorMaterial.userData; if ((u.lod ?? 1) <= .25) return false; u.lod = Math.max(.25, (u.lod ?? 1) * .6); return true; }, enrich: () => { actorMaterial.userData.lod = 1; } });

  function setQuality(name) {
    if (!QUALITY[name] || name === qualityName) return; const old = quality; quality = QUALITY[name]; qualityName = name; pace.every = 1; pace.ceiling = 9; pace.hold(1); actorMaterial.userData.lod = name === 'low' ? .5 : 1;
    if (old.level !== quality.level) { defines.QUALITY = quality.level; for (const m of scaled) m.needsUpdate = true; }
    if (old.shadow !== quality.shadow) drawShadow(quality.shadow);
    width = 0; resize();
  }
  const setFov = deg => { if (Math.abs(camera.fov - deg) > 1e-4) { camera.fov = deg; actorMaterial.userData.zoom = .767 / Math.tan(deg * Math.PI / 360); camera.updateProjectionMatrix(); } }; // vertical degrees

  // After world.load(): out with the old map, in with the new one. The old goes first, so the two never lie in memory together. Do not draw meanwhile.
  async function setMap(progress = () => {}) {
    const t = performance.now(); clearOut(); fx.clear(); progress(.1); await breathe(); level = await shape(); progress(.7); await breathe();
    furnish(); glows(); drawShadow(quality.shadow); for (const m of parts) m.frustumCulled = false; await gl.compileAsync(scene, camera); render(0); // uploads all of it
    for (const c of [...level.stat.chunks, level.shafts]) if (c) parts.find(m => m.geometry === c).frustumCulled = true; stats.mapLoad = Math.round(performance.now() - t); pace.hold(1.5); progress(1);
  }

  const m4 = new THREE.Matrix4(); let lastFrame = 0;
  // calm: nobody is fighting on this screen, so a resize would not be noticed
  function render(dt = 0, calm = false, frame = 0) {
    const now = performance.now(), real = (now - lastFrame) / 1000; lastFrame = now;
    if (real < .4) { stats.ms += (real * 1000 - stats.ms) * Math.min(1, real * 3); stats.fps = Math.round(1000 / stats.ms); } if (quality.dynamic && frame) pace.frame(frame, calm);
    fx.frame(dt); camera.updateMatrixWorld(); viewCamera.updateMatrixWorld();
    U.uEye.value.setFromMatrixPosition(camera.matrixWorld); U.uInvVP.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert();
    toWorld.setFromMatrix4(m4.multiplyMatrices(camera.matrixWorld, viewCamera.matrixWorldInverse));
    let any = false; for (let i = 3; i < blobP.array.length; i += 4) if (blobP.array[i] > 0) any = true; blobMesh.visible = any;
    gl.info.reset(); gl.clear();
    // Hands and gun go first, squeezed into the nearest tenth of the depth range: a wall would have to be within 3.4 units of the eye to cut into
    // them, and a body is wider than that. Drawing them last needs a depth clear halfway through the frame: about 0.25 ms more on an M4 at full screen.
    // In that scene positions are relative to its camera, so the eye moves to the origin of its space.
    const e = U.uEye.value, ctx = gl.getContext();
    if (viewScene.children.length) { e.setFromMatrixPosition(viewCamera.matrixWorld).applyMatrix3(toWorld); ctx.depthRange(0, .1); gl.render(viewScene, viewCamera); ctx.depthRange(0, 1); e.setFromMatrixPosition(camera.matrixWorld); }
    gl.render(scene, camera);
    stats.calls = gl.info.render.calls; stats.tris = gl.info.render.triangles;
  }

  // --- first frame: compile everything, including materials that have nothing to draw yet
  onProgress(.75, 'Casting shadows'); await breathe(); drawShadow(quality.shadow);
  const probeG = new THREE.BufferGeometry(); for (const [k, n] of [['position', 3], ['normal', 3], ['color', 3], ['gloss', 1], ['surface', 1], ['skinIndex', 4], ['skinWeight', 4]]) probeG.setAttribute(k, new THREE.BufferAttribute(new Float32Array(3 * n), n));
  // one probe per shader variant: plain in both scenes, skinned, instanced, instanced with colours
  const skinned = new THREE.SkinnedMesh(probeG, actorMaterial), crowd = [0, 1].map(k => { const m = new THREE.InstancedMesh(probeG, actorMaterial, 1); if (k) m.setColorAt(0, new THREE.Color(1, 1, 1)); return m; });
  skinned.bind(new THREE.Skeleton([new THREE.Bone()]), new THREE.Matrix4()); viewScene.add(new THREE.Mesh(probeG, actorMaterial)); scene.add(new THREE.Mesh(probeG, actorMaterial), skinned, ...crowd);
  const probes = [viewScene.children.at(-1), ...scene.children.slice(-4)]; for (const p of probes) p.frustumCulled = false;
  onProgress(.8, 'Compiling shaders'); fx.warm(true); blobMesh.visible = true; resize(); await gl.compileAsync(scene, camera); await gl.compileAsync(viewScene, viewCamera);
  onProgress(.95, 'First light'); await breathe(); blobP.array[3] = 1e-4; const t3 = performance.now(); render(0); blobP.array[3] = 0; fx.warm(false); for (const p of probes) { p.removeFromParent(); p.dispose?.(); } skinned.skeleton.dispose(); probeG.dispose();
  canvas.addEventListener('webglcontextrestored', () => drawShadow(quality.shadow));
  stats.load = { geometry: Math.round(t1 - t0), textures: Math.round(t2 - t1), compile: Math.round(t3 - t2), firstFrame: Math.round(performance.now() - t3), total: Math.round(performance.now() - t0) };
  onProgress(1, 'Ready');
  return { pace, lanterns: lanternsNow, setMap, scene, camera, viewScene, viewCamera, actorMaterial, sampleLight, setFov, setQuality, resize, render, stats, blobs, fx, gl };
}
