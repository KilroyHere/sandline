// Combat effects. Four instanced draws at most: particles, decals, shells, smoke clouds. The first three are ring buffers
// written once at birth; the vertex shader does the motion, so an idle effect costs nothing on the CPU and only new
// entries are uploaded. Smoke clouds are ray-marched inside a sphere, one layer of pixels per cloud.
import * as THREE from './vendor/three.module.min.js';
import { MAT, SUN } from './map.js';
import { LAYER } from './textures.js';

const K = { puff: 0, glow: 1, spark: 2, tracer: 3, flash: 4, chip: 5, drop: 6, fire: 7, splinter: 8 };
const D = { plaster: 0, wood: 1, metal: 2, glass: 3, blood: 4, scorch: 5, stone: 6, sand: 7, cloth: 8 };
const PARTICLES = 1024, DECALS = 160, SHELLS = 40, GRAVITY = 800;
const CLOUDS = 5, CLOUD_R = 146, GROW = 1.1, HOLD = 15, GONE = 18, GRID = 32, CELL = 13; // smoke: radius, seconds, cells and cell size of the room around it

const PARTICLE_VS = /* glsl */`
uniform mat4 viewMatrix, projectionMatrix; uniform vec3 uEye; uniform vec4 uClouds[CLOUDS]; // centre, radius of smoke that hides what is in it
in vec3 position; in vec4 iA, iB, iC, iD; // position + birth, velocity + life, colour + opacity, size from / to, gravity, kind + seed
out vec2 vQ; out vec4 vC; flat out int vK; flat out float vSeed; out float vT; out float vNear;
float unhidden(vec3 p) { // how much of a point is left after the smoke between it and the eye
  float path = 0.;
  for (int i = 0; i < CLOUDS; i++) {
    float R = uClouds[i].w; if (R <= 0.) continue;
    vec3 o = uEye - uClouds[i].xyz, d = p - uEye; float l = max(length(d), 1e-3); d /= l;
    float b = dot(o, d), h = b * b - dot(o, o) + R * R; if (h > 0.) { h = sqrt(h); path += max(min(l, h - b) - max(-b - h, 0.), 0.); }
  }
  return exp(-path * .07);
}
void main() {
  float age = uTime - iA.w, t = age / iB.w; int k = int(iD.w); float seed = fract(iD.w); vQ = position.xy; vC = iC; vK = k; vSeed = seed; vT = t; vNear = 1.;
  if (iB.w <= 0. || age < 0. || t >= 1.) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec3 p; vec4 v;
  if (k == 2 || k == 3 || k == 6) { // drawn as a ribbon along the path, turned to the viewer
    vec3 tail;
    if (k == 3) { float len = iD.x, whole = length(iB.xyz) * iB.w, head = min(age * length(iB.xyz), whole); vec3 dir = normalize(iB.xyz); p = iA.xyz + dir * head; tail = iA.xyz + dir * max(head - len, 0.); }
    else { float b = max(age - iD.x, 0.); p = iA.xyz + iB.xyz * age + vec3(0., iD.z * .5 * age * age, 0.); tail = iA.xyz + iB.xyz * b + vec3(0., iD.z * .5 * b * b, 0.); }
    vec3 mid = mix(tail, p, position.y * .5 + .5), side = normalize(cross(p - tail + vec3(1e-4), mid - uEye)); float w = iD.y * max(1., distance(mid, uEye) * .0011 / iD.y);
    v = viewMatrix * vec4(mid + side * position.x * w, 1.); p = mid;
  } else if (k == 5 || k == 8) { // chips fall, bounce once and lie still. iD.y is the height of the ground below
    float g = -iD.z, t1 = (iB.y + sqrt(max(iB.y * iB.y + 2. * g * (iA.y - iD.y), 0.))) / g, up = abs(iB.y - g * t1) * .28, t2 = 2. * up / g, b = clamp(age - t1, 0., t2), air = min(age, t1);
    p = iA.xyz + vec3(iB.x, 0., iB.z) * (air + b * .4); p.y = age < t1 ? iA.y + iB.y * age - g * .5 * age * age : iD.y + up * b - g * .5 * b * b; p.y += iD.x * .4;
    float a = seed * 6.283 + (air + b) * (seed - .5) * 40., c = cos(a), n = sin(a); v = viewMatrix * vec4(p, 1.); v.xy += mat2(c, n, -n, c) * position.xy * iD.x;
  } else {
    float d = (1. - exp(-age * 3.2)) / 3.2; // slowed by the air
    p = iA.xyz + iB.xyz * d + vec3(0., iD.z * .5 * age * age, 0.); v = viewMatrix * vec4(p, 1.);
    float s = k == 4 || k == 1 ? mix(iD.x, iD.y, t) : mix(iD.x, iD.y, 1. - (1. - t) * (1. - t)), a = seed * 6.283 + (k == 4 ? 0. : (seed - .5) * age * 1.4), c = cos(a), n = sin(a);
    v.xy += mat2(c, n, -n, c) * position.xy * s; if (k == 0 || k == 7) vNear = smoothstep(4., 46., -v.z);
  }
  vC.a *= unhidden(p); gl_Position = projectionMatrix * v;
}`;
const PARTICLE_FS = /* glsl */`
uniform sampler2DArray uTex; in vec2 vQ; in vec4 vC; flat in int vK; flat in float vSeed; in float vT; in float vNear; out vec4 frag;
void main() {
  float r = length(vQ), a = 0., add = 0.; vec3 c = vC.rgb;
  if (vK == 0 || vK == 7) { // smoke and fire: a soft ball eaten away by noise as it ages
    if (r > 1.) discard;
    float n = texture(uTex, vec3(vQ * .34 + vSeed * 7., ${LAYER.detail}.)).b, m = smoothstep(1., .25, r + (n - .4) * 1.1) * smoothstep(-.2, .35, n + .35 - vT * .75);
    a = m * vC.a * smoothstep(0., .06, vT + .02) * (1. - vT * vT) * vNear; c *= .72 + n * .55 - vQ.y * .10;
    if (vK == 7) { float h = clamp(1.25 - vT * 2.6 + (n - .4) * 1.2, 0., 1.); c = mix(c, mix(vec3(1.5, .28, .04), vec3(5., 2.9, 1.1), h * h), smoothstep(.0, .35, h)); add = h * .6; }
  } else if (vK == 1) { float g = max(1. - r, 0.); a = g * g * vC.a * (1. - vT); add = 1.; }
  else if (vK == 2) { a = (1. - abs(vQ.x)) * smoothstep(-1., .6, vQ.y) * vC.a * (1. - vT * vT); add = 1.; }
  else if (vK == 3) { a = (1. - vQ.x * vQ.x) * smoothstep(-1., .9, vQ.y) * vC.a * (1. - vT * .5); add = 1.; c = mix(c, vec3(3.), pow(max(1. - abs(vQ.x), 0.), 4.) * .6); }
  else if (vK == 4) { // muzzle flash: a ragged burst
    float th = atan(vQ.y, vQ.x), pet = pow(abs(cos(th * 1.5 + vSeed * 9.)), 3.) * .42 + .40 + .12 * sin(th * 5. + vSeed * 40.) + .06 * sin(th * 11. - vSeed * 70.);
    float s = max(1. - r / max(pet, .05), 0.); a = min(s * s * 1.7 + pow(max(1. - r * 2.2, 0.), 2.) * 1.2, 1.) * vC.a * (1. - vT * .6); add = .9; c = mix(c, vec3(6., 4.4, 2.6), pow(max(1. - r * 1.7, 0.), 2.));
  } else if (vK == 5) { if (abs(vQ.x) + abs(vQ.y) * (1.1 + vSeed) + vQ.x * vQ.y * .7 > .9) discard; a = vC.a * smoothstep(1., .85, vT); c *= .8 + .4 * vQ.y; } // irregular flake
  else if (vK == 8) { if (abs(vQ.x) > .13 * (1. - vQ.y * vQ.y * .8)) discard; a = vC.a * smoothstep(1., .85, vT); c *= .85 + .3 * vQ.y; } // splinter
  else { a = (1. - vQ.x * vQ.x) * smoothstep(-1., -.2, vQ.y) * vC.a * smoothstep(1., .7, vT); }
  if (a < .004) discard;
  frag = vec4(finish(c) * a, a * (1. - add)); // premultiplied; add moves it from "over" towards additive
}`;

const DECAL_VS = /* glsl */`
uniform mat4 viewMatrix, projectionMatrix; uniform vec3 uEye;
in vec3 position; in vec4 iA, iB, iC; // position + size, normal + kind, colour + birth
out vec2 vQ, vU; flat out int vK; flat out float vSeed; flat out vec3 vC; out float vA; // vU is upright on walls, vQ turned by a random angle
void main() {
  vK = int(iB.w); vSeed = fract(iB.w); vC = iC.rgb; vQ = position.xy; float d = distance(iA.xyz, uEye); vA = smoothstep(2600., 1400., d) * smoothstep(-.02, .03, uTime - iC.w + .02);
  if (iA.w <= 0.) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec3 n = iB.xyz, t = normalize(abs(n.y) > .7 ? vec3(1., 0., 0.) - n * n.x : cross(vec3(0., 1., 0.), n)), b = cross(n, t); float a = vK == 1 ? (vSeed - .5) * .25 : vSeed * 6.283, c = cos(a), s = sin(a);
  vU = vec2(c * vQ.x - s * vQ.y, s * vQ.x + c * vQ.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(iA.xyz + n * (.06 + d * .0004) + (t * vU.x + b * vU.y) * iA.w, 1.);
}`;
const DECAL_FS = /* glsl */`
uniform sampler2DArray uTex; in vec2 vQ, vU; flat in int vK; flat in float vSeed; flat in vec3 vC; in float vA; out vec4 frag;
void main() {
  float r = length(vQ), th = atan(vQ.y, vQ.x), n = texture(uTex, vec3(vQ * .26 + vSeed * 5., ${LAYER.detail}.)).b, f = texture(uTex, vec3(vQ * .09 + vSeed * 3., ${LAYER.detail}.)).r;
  float e = r + (n - .45) * .5, a; vec3 dark = vec3(.020, .016, .012), c; // light falls from above: the lower lip of a crater catches it
  if (vK == 0) { // plaster: small deep hole in a dished crater, chalk dust smeared around it
    float hole = smoothstep(.20, .11, e), dish = smoothstep(.50, .42, e), chalk = smoothstep(1., .35, r + (f - .5) * .5);
    c = mix(vC * 1.12, vC * (.62 + f * .25 - vU.y * .55), dish); c = mix(c, dark, hole); a = max(max(hole, dish * .95), chalk * .42);
  } else if (vK == 1) { // wood: narrow hole split along the grain, pale torn fibres
    float w = length(vU * vec2(2.4, .72)) + (f - .5) * .45, hole = smoothstep(.30, .20, length(vU * vec2(1.5, .95)) + (n - .45) * .2), slit = smoothstep(.05, .02, abs(vU.x + (n - .45) * .10)) * smoothstep(.85, .3, abs(vU.y)), torn = smoothstep(.66, .48, w);
    c = mix(vC * (1.25 + f * .5), dark, max(hole, slit * .85)); a = max(max(hole, slit * .8), torn * .8);
  } else if (vK == 2) { // sheet metal: punched hole, bright bare lip, paint pushed in around it
    float j = r + (n - .45) * .16, hole = smoothstep(.27, .22, j), lip = smoothstep(.41, .33, r + (f - .5) * .22) * (1. - hole), dent = smoothstep(.95, .4, r);
    c = mix(vec3(.05, .055, .06) + vC * max(-vU.y, 0.) * 1.1, vC * (.85 + f * .4 - vU.y * 1.7), lip); c = mix(c, dark * .5, hole); a = max(max(hole, lip * .95), dent * (.22 + .25 * abs(vU.y)));
  } else if (vK == 3) { float ray = smoothstep(.10, .0, abs(fract(th * 1.432 + n * .5) - .5) * r * 2.) * smoothstep(1., .2, r), hole = smoothstep(.16, .10, r); c = mix(vec3(.55, .62, .65), dark, hole); a = max(hole, ray * .6); }
  else if (vK == 4) { a = smoothstep(.66, .40, e + (n - .5) * .6 + .06 * sin(th * 5. + vSeed * 20.) * r) * .72; c = vC * (.7 + n * .5); } // blood
  else if (vK == 5) { a = smoothstep(1., .15, r + (n - .4) * .55) * .72; c = dark * .7; }                                                 // scorch
  else if (vK == 6) { // stone: shallow angular chip, fresh stone lighter than the weathered face, no real hole
    float k = r * (1. + .16 * cos(floor(th * 1.2 + vSeed * 6.) * 2.4)) + (f - .5) * .35, chip = smoothstep(.56, .46, k), core = smoothstep(.22, .08, r);
    c = vC * (1.05 - vU.y * .75 + (f - .5) * .5) * (1. - core * .72); a = max(chip * .92, smoothstep(.95, .4, r) * .22);
  } else if (vK == 7) { float dip = smoothstep(.8, .1, e); c = vC * (.62 + .4 * smoothstep(-.4, .5, -vU.y)); a = dip * .55; }                // sand: a dimple
  else { a = smoothstep(.34, .20, e); c = dark; }                                                                                        // cloth: just a hole
  a *= vA; if (a < .004 || r > 1.) discard; frag = vec4(finish(c) * a, a);
}`;

// Smoke. The back faces of a flattened sphere start one ray per pixel (they are on screen even with the camera inside).
// Shape: a solid core of about 116 units, then a rim that noise eats away over the next 80, wider along the ground.
// The rim is thin gas, not a surface: its lobes come from slow changes in density and its edge is partly transparent.
// The pixel's depth is where the ray has lost 40% of its light, so people sink into the cloud instead of a sphere.
const SMOKE_VS = /* glsl */`
uniform mat4 viewMatrix, projectionMatrix; in vec3 position; in vec4 iA, iB, iC; // centre + radius, erosion, opacity, layer, seed, ambient light
out vec3 vP; flat out vec4 vA, vB; flat out vec3 vL;
void main() { vA = iA; vB = iB; vL = iC.rgb; vP = iA.xyz + position * iA.w * vec3(1.54, 1.31, 1.54); gl_Position = iA.w > 0. ? projectionMatrix * viewMatrix * vec4(vP, 1.) : vec4(2., 2., 2., 1.); }`;
const SMOKE_FS = /* glsl */`
precision highp sampler3D;
uniform sampler3D uBillow; uniform sampler2DArray uRoom; uniform sampler2DShadow uShadow; uniform mat4 uShadowM, viewMatrix, projectionMatrix; uniform vec4 uShadowP, uFlash; uniform vec3 uEye, uFlashC; uniform float uStride;
in vec3 vP; flat in vec4 vA, vB; flat in vec3 vL; out vec4 frag;
const float CORE = 116., RIM = 190.;
mat2 turn; float grown; // units of a full-size cloud per unit of this one
vec3 swirl(vec3 p) { // slow roll: up through the middle, bent space so that no two lobes are alike
  p.xz = turn * p.xz; p.y -= uTime * 4.;
  return p + vB.w * 311. + 17. * sin(p.yzx * .021 + vB.w * 6. + uTime * vec3(.21, .17, .13));
}
// 1 in the core, 0 outside. Below the centre height hardly counts, which gives the skirt that creeps over the ground
float body(vec3 p) { float e = length(vec2(length(p.xz) * (1. - .16 * smoothstep(70., -35., p.y)), p.y > 0. ? p.y : p.y * .35)); return 1. - smoothstep(CORE - 8., RIM, e); }
float density(vec3 p, vec3 q, float shape, out float lobes) {
  float big = texture(uBillow, q / 330.).r, mid = texture(uBillow, q.zxy / 132.).r, n = big * .68 + mid * .32; lobes = mid; // big lobes shape the outline, smaller ones the light
  #if QUALITY > 0
    if (shape < .85 && abs(shape + (n - .59) * 4.4 * (1. - shape) - .5) < 1.) n += (texture(uBillow, q.yzx / 47.).r - .5) * .34 * (1. - shape); // wisps, only where the rim is thin
  #endif
  float x = (shape + (n - .59) * 4.4 * (1. - shape)) * smoothstep(0., .22, shape) - max(vB.x, 0.) * (1.35 - n * .7);
  x = clamp(x, 0., 1.); return x * x * (1.6 - .6 * x) * mix(.55, 1., smoothstep(.1, .6, shape));
}
void main() {
  float w0 = uTime * .035; turn = mat2(cos(w0), sin(w0), -sin(w0), cos(w0)); grown = ${CLOUD_R}. / vA.w; vec3 o = uEye - vA.xyz, d = normalize(vP - uEye), ax = 1. / (vA.w * vec3(1.45, 1.24, 1.45)), oe = o * ax, de = d * ax;
  float A = dot(de, de), b = dot(oe, de) / A, h = b * b - (dot(oe, oe) - 1.) / A; if (h <= 0.) discard; h = sqrt(h);
  float t = max(-b - h, 0.), end = h - b, T = 1., hit = -1., sum = 0., mean = 0., noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  float stride = uStride * (1. + min(t / 1500., 1.) * .8); float direct = 0., light = 0.; t += stride * noise * .4; // a little jitter hides the steps, more of it would show as grain
  float ahead = max(dot(d, SUN), 0.); ahead *= ahead * ahead; // looking towards the sun, thin smoke glows
  float cover = 1., last = 0., low = -1e4;
  for (int i = 0; i < 20 && t < end && T > .07; i++) {
    vec3 w = o + d * t, p = w * grown; float shape = body(p), size = shape < .12 ? stride * 1.4 : shape > .97 ? stride * 2. : stride; t += size; if (shape <= .02) { last = 0.; continue; }
    vec2 room = texture(uRoom, vec3(w.xz / ${(GRID * CELL).toFixed(1)} + .5, vB.z)).rg; // reachable air, height of the ground
    float open = smoothstep(.12, .75, room.r) * smoothstep(-3., 15., w.y - (room.g * 320. - 160.)); low = room.g * 320. - 160.; if (open <= .01) { last = 0.; continue; }
    vec3 q; float lobes = .5, k; bool solid = shape > .97 && vB.x <= 0.; if (solid) k = open; else { q = swirl(p); k = density(p, q, shape, lobes) * open; } float raw = k; k = (k + last) * .5; last = raw; if (k < .004) continue; // the mean of two samples halves the grain
    float a = 1. - exp(-k * vB.y * size), g = T * a;
    // smoke between here and the sun: the overall body, and whether a lobe stands in the way. Reused where it hardly shows
    if (solid) cover = mix(cover, body(p + SUN * 48.) * 1.15 + .4, .5);
    else if (g > .08 || sum == 0.) { vec3 u = q + SUN * 21.; cover = max(body(p + SUN * 48.) * 1.15 + (texture(uBillow, u.zxy / 132.).r - lobes) * 2.7 + k * .45, 0.); }
    float glow = exp(-cover * 1.7) * .62 + exp(-cover * .45) * .38, up = clamp(p.y / 150. + .42, 0., 1.);
    direct += g * glow * (.34 + ahead * .5 * (1. - k)); light += g * mix(.78, 1.12, up) * (1.12 - .10 * min(cover, 2.6));
    sum += g; mean += g * (t - size); float was = T; T *= 1. - a; if (hit < 0. && T < .6) hit = t - size * 1.5 + log(was / .6) / (k * vB.y);
  }
  float a = min(sum * 1.03, 1.); if (a < .008) discard; if (hit < 0.) hit = mean / sum;
  if (d.y < -.001) hit = min(hit, (low + 5. - o.y) / d.y); // never below the ground, which would cut a line into the cloud's foot
  vec3 p = uEye + d * max(hit, 0.); vec4 c = projectionMatrix * viewMatrix * vec4(p, 1.); gl_FragDepth = clamp(c.z / max(c.w, 1e-3) * .5 + .5, .1, 1.); // the nearest tenth belongs to the hands and gun
  float sun = 0., spin = noise * .7; // a wall's shadow has no sharp edge inside a cloud
  for (int i = 0; i < 4; i++) { float r = 34. * sqrt((float(i) + .5) / 4.), e = spin + float(i) * 2.4; vec3 m = (uShadowM * vec4(p + vec3(cos(e) * r, 2., sin(e) * r), 1.)).xyz; sun += any(lessThan(m, vec3(0.))) || any(greaterThan(m, vec3(1.))) ? 1. : texture(uShadow, vec3(m.xy, m.z - uShadowP.z)); }
  vec3 sky = mix(vec3(dot(vL, vec3(.333))), vL, .45) + .03, col = (SUNC * (direct * sun / 4.) + sky * light) / sum;
  vec3 fl = uFlash.xyz - p; float fk = max(1. - dot(fl, fl) * uFlash.w, 0.); col += uFlashC * fk * fk * .3;
  frag = vec4(finish(haze(col * vec3(.74, .73, .715), d, hit)) * a, a);
}`;

const SHELL_VS = /* glsl */`
uniform mat4 viewMatrix, projectionMatrix; in vec3 position; in vec3 normal; in vec4 iA, iB; // position + birth, velocity + floor height
out vec3 vN; out vec3 vP; 
void main() {
  float t = uTime - iA.w, y0 = iA.y, fl = iB.w; if (t < 0. || t > 5.) { gl_Position = vec4(2., 2., 2., 1.); return; }
  float t1 = (iB.y + sqrt(max(iB.y * iB.y + ${2 * GRAVITY}. * (y0 - fl), 0.))) / ${GRAVITY}., up = abs(iB.y - ${GRAVITY}. * t1) * .34, t2 = up / ${GRAVITY / 2}., b = clamp(t - t1, 0., t2), air = min(t, t1); // fall, one bounce, rest
  vec3 p = iA.xyz + iB.xyz * vec3(1., 0., 1.) * (air + b * .45); p.y = t < t1 ? y0 + iB.y * t - ${GRAVITY / 2}. * t * t : fl + up * b - ${GRAVITY / 2}. * b * b;
  float seed = fract(iA.w * 37.7), tilt = (air + b) * (16. + seed * 9.), rest = smoothstep(t1 + t2 * .5, t1 + t2, t), yaw = seed * 6.283 + (air + b) * 7.; tilt = mix(tilt, 0., rest);
  float c = cos(tilt), s = sin(tilt), C = cos(yaw), S = sin(yaw); mat3 m = mat3(C, 0., -S, 0., 1., 0., S, 0., C) * mat3(c, s, 0., -s, c, 0., 0., 0., 1.);
  p += m * position * smoothstep(5., 4.5, t); vP = p; vN = m * normal;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
}`;
const SHELL_FS = /* glsl */`
uniform vec3 uEye; in vec3 vN; in vec3 vP; out vec4 frag;
void main() {
  vec3 N = normalize(vN), V = normalize(uEye - vP); float nl = max(dot(N, SUN), 0.), sp = pow(max(dot(N, normalize(V + SUN)), 0.), 40.);
  frag = vec4(finish(vec3(.62, .38, .11) * (.45 + N.y * .2 + SUNC * nl * .6) + SUNC * vec3(1., .8, .45) * sp * .9), 1.);
}`;

// A fixed number of instances, 4 floats per attribute, interleaved. Remembers what changed and uploads one range per frame.
class Ring {
  constructor(geometry, count, attributes) {
    this.count = count; this.stride = attributes.length * 4; this.data = new Float32Array(count * this.stride); this.next = 0; this.lo = Infinity; this.hi = 0; this.range = { start: 0, count: 0 };
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, this.stride).setUsage(THREE.DynamicDrawUsage);
    this.geometry = new THREE.InstancedBufferGeometry(); this.geometry.index = geometry.index; for (const k in geometry.attributes) this.geometry.setAttribute(k, geometry.attributes[k]);
    attributes.forEach((n, i) => this.geometry.setAttribute(n, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4))); this.geometry.instanceCount = count;
  }
  alloc() { const i = this.next, o = i * this.stride; this.next = (i + 1) % this.count; if (o < this.lo) this.lo = o; if (o + this.stride > this.hi) this.hi = o + this.stride; return o; }
  flush() {
    if (this.lo >= this.hi) return; const r = this.range; r.start = this.lo; r.count = this.hi - this.lo; const u = this.buffer.updateRanges; u.length = 0; u.push(r); // reuses one object; three empties the list after the upload
    this.buffer.needsUpdate = true; this.lo = Infinity; this.hi = 0;
  }
  clear() { this.data.fill(0); this.lo = 0; this.hi = this.data.length; this.next = 0; }
}

// Tileable cellular noise, 32^3: rounded lumps, the building block of billowing smoke.
function billows() {
  const N = 32, out = new Float32Array(N * N * N), rnd = Math.random;
  for (const [n, amp] of [[4, .68], [8, .32]]) {
    const pts = new Float32Array(n * n * n * 3); for (let i = 0; i < pts.length; i++) pts[i] = rnd();
    const s = N / n;
    for (let z = 0, o = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, o++) {
      const fx = x / s, fy = y / s, fz = z / s, cx = Math.floor(fx), cy = Math.floor(fy), cz = Math.floor(fz); let best = 9;
      for (let k = cz - 1; k <= cz + 1; k++) for (let j = cy - 1; j <= cy + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) {
        const q = (((k + n) % n * n + (j + n) % n) * n + (i + n) % n) * 3, dx = i + pts[q] - fx, dy = j + pts[q + 1] - fy, dz = k + pts[q + 2] - fz, d = dx * dx + dy * dy + dz * dz; if (d < best) best = d;
      }
      out[o] += amp * (1 - Math.sqrt(best));
    }
  }
  let lo = 9, hi = -9; for (const v of out) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const t = new THREE.Data3DTexture(Uint8Array.from(out, v => (v - lo) / (hi - lo) * 255), N, N, N); t.format = THREE.RedFormat; t.unpackAlignment = 1; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}

export function createEffects({ scene, camera, world, sampleLight, U, material, COMMON, HEAD, premultiplied }) {
  const quad = new THREE.BufferGeometry(); quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); quad.setIndex([0, 1, 2, 0, 2, 3]);
  const parts = new Ring(quad, PARTICLES, ['iA', 'iB', 'iC', 'iD']), decals = new Ring(quad, DECALS, ['iA', 'iB', 'iC']), shells = new Ring(casing(), SHELLS, ['iA', 'iB']);
  const both = { ...premultiplied, side: THREE.DoubleSide }, u = { uTex: U.uTex, uEye: U.uEye }, clouds = Array.from({ length: CLOUDS }, (_, i) => ({ id: null, x: 0, y: 0, z: 0, born: 0, layer: i, seed: 0, far: 0, r: 0, g: 0, b: 0 })), hides = clouds.map(() => new THREE.Vector4());
  const mesh = (ring, mat, order) => { const m = new THREE.Mesh(ring.geometry, mat); m.frustumCulled = false; m.matrixAutoUpdate = false; m.renderOrder = order; m.visible = false; scene.add(m); return m; };
  const partM = mesh(parts, material(HEAD + PARTICLE_VS.replaceAll('CLOUDS', CLOUDS), COMMON + PARTICLE_FS, { ...u, uClouds: { value: hides } }, both), 30), decalM = mesh(decals, material(HEAD + DECAL_VS, COMMON + DECAL_FS, u, { ...both, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }), 15), shellM = mesh(shells, material(HEAD + SHELL_VS, COMMON + SHELL_FS, u), 5);
  const roomData = new Uint8Array(GRID * GRID * 2 * CLOUDS), room = new THREE.DataArrayTexture(roomData, GRID, GRID, CLOUDS); room.format = THREE.RGFormat; room.unpackAlignment = 1; room.minFilter = room.magFilter = THREE.LinearFilter; room.needsUpdate = true;
  const stride = { value: 20 }, smokeG = new THREE.SphereGeometry(1, 20, 12), smokeR = new Ring(smokeG, CLOUDS, ['iA', 'iB', 'iC']); smokeR.geometry.deleteAttribute('normal'); smokeR.geometry.deleteAttribute('uv');
  const smokeM = mesh(smokeR, material(HEAD + SMOKE_VS, COMMON + SMOKE_FS, { uEye: U.uEye, uBillow: { value: billows() }, uRoom: { value: room }, uStride: stride, uShadow: U.uShadow, uShadowM: U.uShadowM, uShadowP: U.uShadowP, uFlash: U.uFlash, uFlashC: U.uFlashC }, { ...premultiplied, side: THREE.BackSide }), 25);
  let time = 1, partsUntil = 0, shellsUntil = 0, decalCount = 0, warming = false, stepped = false, flashT = 0, flashLife = 1; const flashC = [0, 0, 0], rnd = Math.random, spread = a => (rnd() - .5) * 2 * a;

  function emit(kind, x, y, z, vx, vy, vz, life, r, g, b, a, s0, s1, grav = 0, delay = 0) {
    const o = parts.alloc(), d = parts.data; d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = time + delay; d[o + 4] = vx; d[o + 5] = vy; d[o + 6] = vz; d[o + 7] = life;
    d[o + 8] = r; d[o + 9] = g; d[o + 10] = b; d[o + 11] = a; d[o + 12] = s0; d[o + 13] = s1; d[o + 14] = grav; d[o + 15] = kind + rnd() * .98 + .01; partsUntil = Math.max(partsUntil, time + delay + life);
  }
  function decal(kind, x, y, z, nx, ny, nz, size, r, g, b) { const o = decals.alloc(), d = decals.data; d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = size; d[o + 4] = nx; d[o + 5] = ny; d[o + 6] = nz; d[o + 7] = kind + rnd() * .98 + .01; d[o + 8] = r; d[o + 9] = g; d[o + 10] = b; d[o + 11] = time; decalCount = Math.min(DECALS, decalCount + 1); }
  function light(x, y, z, radius, r, g, b, life) { U.uFlash.value.set(x, y, z, 1 / (radius * radius)); flashC[0] = r; flashC[1] = g; flashC[2] = b; flashT = flashLife = life; U.uFlashC.value.set(r, g, b); }
  // Particles are not lit per pixel: baked ambient and one ray to the sun at birth colour the whole puff.
  const lamp = { sun: 0, r: 0, g: 0, b: 0 }, lit = [1, 1, 1], shade = (x, y, z) => { sampleLight(x, y, z, lamp); lit[0] = lamp.r + .05 + lamp.sun * 1.28; lit[1] = lamp.g + .05 + lamp.sun * 1.02; lit[2] = lamp.b + .05 + lamp.sun * .68; };

  const DUST = { [MAT.sand]: [.62, .46, .29], [MAT.tan]: [.62, .47, .32], [MAT.cream]: [.70, .61, .48], [MAT.rose]: [.60, .38, .27], [MAT.stone]: [.54, .43, .30], [MAT.pave]: [.55, .47, .36], [MAT.crate]: [.46, .31, .17], [MAT.metal]: [.34, .36, .35], [MAT.wood]: [.34, .22, .13], [MAT.trim]: [.68, .58, .44], [MAT.cloth]: [.55, .22, .15], [MAT.glass]: [.55, .62, .65] };

  // Which cells around a new cloud its smoke can flow into (walls stop it, corners do not), and how high the ground is there.
  const top = new Float32Array(GRID * GRID), seen = new Uint8Array(GRID * GRID), queue = new Int16Array(GRID * GRID);
  function survey(layer, x, y, z, floor) {
    const half = GRID * CELL / 2;
    for (let j = 0, i = 0; j < GRID; j++) for (let k = 0; k < GRID; k++, i++) {
      const px = x - half + (k + .5) * CELL, pz = z - half + (j + .5) * CELL; let from = 0;
      for (const h of [128, 70, 24]) if (!world.solidAt(px, floor + h, pz)) { from = floor + h; break; } // lower ones look through doorways
      if (from) { const h = world.trace(px, from, pz, px, floor - 120, pz); top[i] = from + (floor - 120 - from) * h.f - y; } else top[i] = NaN;
      seen[i] = 0;
    }
    const mid = (GRID >> 1) * GRID + (GRID >> 1); let n = 0; for (const s of [0, -1, -GRID, -GRID - 1]) { seen[mid + s] = 1; queue[n++] = mid + s; }
    for (let q = 0; q < n; q++) { const i = queue[q], k = i % GRID, j = (i / GRID) | 0, d = seen[i] + 1; if (d > 19) continue; for (let e = 0; e < 4; e++) { const K = k + (e === 0) - (e === 1), J = j + (e === 2) - (e === 3), o = J * GRID + K; if (K < 0 || J < 0 || K >= GRID || J >= GRID || seen[o] || top[o] !== top[o]) continue; seen[o] = d; queue[n++] = o; } }
    for (let i = 0, o = layer * GRID * GRID * 2; i < GRID * GRID; i++, o += 2) {
      let h = top[i]; if (h !== h) { h = 1e9; const k = i % GRID; if (k && top[i - 1] < h) h = top[i - 1]; if (k < GRID - 1 && top[i + 1] < h) h = top[i + 1]; if (i >= GRID && top[i - GRID] < h) h = top[i - GRID]; if (i < GRID * (GRID - 1) && top[i + GRID] < h) h = top[i + GRID]; if (h > 1e8) h = floor - y; } // walls borrow the ground next to them
      roomData[o] = seen[i] ? 255 : 0; roomData[o + 1] = Math.max(0, Math.min(255, (h + 160) / 320 * 255));
    }
    room.needsUpdate = true;
  }
  // Ages the clouds and writes them back to front.
  let smoking = 0;
  function drift() {
    if (!smoking) return; const e = camera.position; smoking = 0;
    for (const c of clouds) if (c.id !== null) { if (time - c.born > GONE) c.id = null; else { smoking++; c.far = (c.x - e.x) ** 2 + (c.y - e.y) ** 2 + (c.z - e.z) ** 2; } }
    clouds.sort(byDistance);
    for (let i = 0; i < CLOUDS; i++) {
      const c = clouds[i], d = smokeR.data, o = smokeR.alloc(); if (c.id === null) { d[o + 3] = 0; hides[i].w = 0; continue; }
      const t = time - c.born, g = Math.min(1, t / GROW), r = CLOUD_R * (.12 + .88 * (1 - (1 - g) ** 3)), out = Math.max(0, (t - HOLD) / (GONE - HOLD));
      d[o] = c.x; d[o + 1] = c.y - (1 - g) * 34; d[o + 2] = c.z; d[o + 3] = r; d[o + 4] = out * 1.15 - .02; d[o + 5] = .24 * Math.min(1, .35 + t) * (1 - out) ** 1.5; d[o + 6] = c.layer; d[o + 7] = c.seed; d[o + 8] = c.r; d[o + 9] = c.g; d[o + 10] = c.b;
      hides[i].set(c.x, c.y, c.z, out > .5 ? 0 : r * .9);
    }
    smokeR.flush();
  }
  const byDistance = (a, b) => (b.id !== null ? b.far : 0) - (a.id !== null ? a.far : 0);

  // Own gun after a long burst: a few wisps curl off the barrel. The spot is kept in camera space so it follows the view.
  const barrel = new THREE.Vector3(), wisp = new THREE.Vector3(), turn = new THREE.Quaternion(); let heat = 0, wispAt = 0, lastShot = -9, kickAt = 0;
  function smoulder(dt) {
    if (heat <= 0) return; heat = Math.max(0, heat - dt * (time - lastShot > .25 ? 5 : 1.5));
    if (heat < 3 || time - lastShot < .16 || time < wispAt) return; wispAt = time + .07; wisp.copy(barrel).applyQuaternion(camera.quaternion).add(camera.position);
    emit(K.puff, wisp.x, wisp.y, wisp.z, spread(3), 13 + rnd() * 6, spread(3), .7 + rnd() * .4, .62, .61, .59, Math.min(.34, heat * .04), .6, 3.8, 10);
  }
  const below = (x, y, z) => { const h = world.trace(x, y, z, x, y - 260, z); return h.startSolid ? y : y - 260 * h.f; };

  const fx = {
    tracer(x0, y0, z0, x1, y1, z1) {
      const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, l = Math.hypot(dx, dy, dz); if (l < 40) return; const s = Math.max(11000, l / .045), v = s / l; // the streak must not still be under way when the hit is seen
      emit(K.tracer, x0, y0, z0, dx * v, dy * v, dz * v, l / s + .012, 2.6, 1.55, .6, .55, Math.min(340, l * .5), .30);
    },
    // exit: the round left the far side here, it throws more and tears a larger hole
    impact(x, y, z, nx, ny, nz, m, exit = false) {
      const c = DUST[m] ?? DUST[MAT.stone], X = x + nx * .8, Y = y + ny * .8, Z = z + nz * .8, q = exit ? 1.6 : 1; shade(x + nx * 2, y + ny * 2, z + nz * 2);
      const r = c[0] * lit[0], g = c[1] * lit[1], b = c[2] * lit[2], floor = below(x + nx * 6, y + ny * 6 + .5, z + nz * 6), one = exit ? 1.5 : 1;
      const mark = (kind, size, k = 1) => decal(kind, x, y, z, nx, ny, nz, size * one * (.85 + rnd() * .35), r * k, g * k, b * k);
      const puff = (speed, side, life, a, s0, s1, grav, k = 1) => emit(K.puff, X, Y, Z, nx * speed * q + spread(side), ny * speed * q + spread(side) + 5, nz * speed * q + spread(side), life, r * k, g * k, b * k, a, s0, s1, grav);
      const chips = (n, kind, speed, side, size, k = 1) => { for (let i = Math.round(n * q); i > 0; i--) { const v = speed * (.35 + rnd() * .9) * q, l = .8 + rnd() * .35; emit(kind, X, Y, Z, nx * v + spread(side), ny * v + spread(side) + 35, nz * v + spread(side), .9 + rnd() * .7, r * k * l, g * k * l, b * k * l, 1, size * (.5 + rnd() * .8), floor, -GRAVITY); } };
      switch (m) {
        case MAT.sand: // a narrow spout that falls back
          mark(D.sand, 4.5, .8); puff(70, 7, .42, .55, 1.2, 5, -210); puff(120, 9, .5, .5, 1, 4.5, -260); puff(24, 14, .8, .26, 2, 9, -6);
          for (let i = 0; i < 5 * q; i++) emit(K.drop, X, Y, Z, nx * 150 * rnd() + spread(34), ny * 150 * rnd() + spread(34) + 30, nz * 150 * rnd() + spread(34), .3 + rnd() * .2, r * .8, g * .8, b * .8, .8, .012, .16, -GRAVITY); break;
        case MAT.metal: // a few short sparks, hardly any dust
          mark(D.metal, 1.9, 1.5); for (let i = 0; i < 4; i++) emit(K.spark, X, Y, Z, nx * 130 + spread(130), ny * 130 + spread(130) + 20, nz * 130 + spread(130), .06 + rnd() * .12, 2.6, 1.5, .6, .85, .014, .13, -GRAVITY);
          puff(18, 8, .4, .16, 1, 4.5, 4); break;
        case MAT.wood: case MAT.crate: mark(D.wood, 2.5); puff(34, 9, .4, .30, 1, 5, -20); chips(5, K.splinter, 95, 46, 1.9, 1.25); chips(2, K.chip, 80, 40, .4); break;
        case MAT.cloth: mark(D.cloth, 1.3); puff(14, 5, .35, .14, .8, 3.5, -10, .8); break;
        case MAT.glass: mark(D.glass, 6); puff(20, 6, .3, .12, .8, 3.5, -10); chips(4, K.chip, 70, 45, .45, 1.1); break;
        case MAT.stone: case MAT.pave: case MAT.trim: mark(D.stone, 2.6, 1.1); puff(62, 12, .38, .42, 1.1, 6, -20); puff(26, 12, .75, .24, 1.6, 8.5, 0); chips(4, K.chip, 120, 60, .5, .95); break;
        default: // plaster: soft chalk that hangs a moment, crumbs
          mark(D.plaster, 3.3, 1.05); puff(48, 10, .5, .50, 1.2, 7, -26); puff(26, 12, .85, .34, 1.8, 10, -8); if (exit) puff(80, 16, .7, .4, 2, 11, -20); chips(5, K.chip, 75, 42, .6);
      }
    },
    ricochet(x, y, z, dx, dy, dz) {
      const l = Math.hypot(dx, dy, dz) || 1, v = 2400 / l; emit(K.spark, x, y, z, dx * v, dy * v, dz * v, .07, 2.8, 1.8, .8, .8, .016, .09);
      for (let i = 0; i < 2; i++) emit(K.spark, x, y, z, dx * v * .12 + spread(70), dy * v * .12 + spread(70) + 30, dz * v * .12 + spread(70), .07 + rnd() * .08, 2.4, 1.4, .55, .7, .012, .10, -GRAVITY);
    },
    // head: a finer mist that leaves the far side with the round, and dust off the helmet where it went in
    // power: what the round carries. Far away the cloud is drawn larger, or a hit across the map would be smaller than a pixel or two
    blood(x, y, z, dx, dy, dz, head = false, power = 1) {
      const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l; shade(x, y, z); const k = lit[0] * .6 + .1, e = camera.position, size = (.75 + .25 * Math.min(power, 2.4)) * Math.min(2, Math.max(1, Math.hypot(x - e.x, y - e.y, z - e.z) * Math.tan(camera.fov * Math.PI / 360) / 700));
      for (let i = 0; i < 2; i++) emit(K.puff, x, y, z, dx * (30 + i * 45) + spread(9), dy * 40 + spread(9), dz * (30 + i * 45) + spread(9), .2 + rnd() * .14, .20 * k, .018 * k, .013 * k, .42, 2, (4.5 + i * 1.6) * size, -120);
      emit(K.puff, x - dx * 3, y - dy * 3, z - dz * 3, -dx * 26 + spread(7), 6 + spread(5), -dz * 26 + spread(7), .17 + rnd() * .05, .24 * k, .022 * k, .016 * k, .62, 2.6 * size, 5 * size, -60); // where it went in: the side the shooter sees, there in the first frame
      for (let i = 0; i < 4; i++) emit(K.drop, x, y, z, dx * 110 + spread(48), dy * 80 + spread(40) + 25, dz * 110 + spread(48), .25 + rnd() * .2, .15 * k, .010 * k, .008 * k, .85, .016, .18, -GRAVITY);
      if (!head) return; const X = x + dx * 7, Y = y + dy * 7, Z = z + dz * 7, g = lit[0] * .34 + .05;
      for (let i = 0; i < 3; i++) emit(K.puff, X, Y, Z, dx * (90 + i * 75) + spread(16), dy * 90 + spread(14) + 8, dz * (90 + i * 75) + spread(16), .26 + rnd() * .16, .17 * k, .016 * k, .012 * k, .40, 1.4, (6.5 + i * 2) * size, -90);
      for (let i = 0; i < 5; i++) emit(K.drop, X, Y, Z, dx * 210 * (.5 + rnd()) + spread(60), dy * 150 + spread(50) + 45, dz * 210 * (.5 + rnd()) + spread(60), .3 + rnd() * .25, .15 * k, .010 * k, .008 * k, .85, .016, .18, -GRAVITY);
      emit(K.puff, x, y, z, -dx * 34 + spread(8), 12, -dz * 34 + spread(8), .3, g, g * .95, g * .85, .3, .8, 4.5, -10);
    },
    splat(x, y, z, nx, ny, nz) { shade(x + nx * 2, y + ny * 2, z + nz * 2); decal(D.blood, x, y, z, nx, ny, nz, 3 + rnd() * 2.5, .055 * lit[0], .008 * lit[1], .006 * lit[2]); },
    // k: how much the gun flashes. Burning gas leaves as a star at the muzzle and a longer tongue ahead of it.
    muzzle(x, y, z, dx, dy, dz, k = 1) {
      const s = (.75 + rnd() * .5) * k; light(x + dx * 6, y + dy * 6, z + dz * 6, 150 + 60 * k, 1.7 * k, 1.05 * k, .48 * k, .05); // no two flashes are the same size
      emit(K.flash, x + dx * 3, y + dy * 3, z + dz * 3, dx * 60, dy * 60, dz * 60, .036, 3.6, 1.9, .7, .9, 6.4 * s, 7.6 * s); emit(K.flash, x + dx * 8, y + dy * 8, z + dz * 8, dx * 90, dy * 90, dz * 90, .03, 3.2, 1.6, .55, .7, 3.8 * s, 4.8 * s); emit(K.glow, x + dx * 4, y + dy * 4, z + dz * 4, 0, 0, 0, .05, .9, .5, .2, .3, 20 * s, 14 * s);
      emit(K.puff, x + dx * 8, y + dy * 8, z + dz * 8, dx * 70 + spread(5), dy * 70 + 8, dz * 70 + spread(5), .45, .55, .53, .50, .10, 1.6, 8, 14);
      const e = camera.position; if ((x - e.x) ** 2 + (y - e.y) ** 2 + (z - e.z) ** 2 < 3600) { heat = Math.min(12, heat + 1); lastShot = time; barrel.set(x - e.x, y - e.y, z - e.z).applyQuaternion(turn.copy(camera.quaternion).invert()); }
      if (time > kickAt) { // the blast lifts sand when the gun is close to it
        const h = world.trace(x, y, z, x, y - 34, z), t = h.brush && h.ny > .7 && !h.startSolid && h.brush.top === MAT.sand; if (!t) return; kickAt = time + .12; const fy = y - 34 * h.f + 1; shade(x, fy + 2, z);
        for (let i = 0; i < 3; i++) emit(K.puff, x + dx * (12 + i * 14) + spread(6), fy, z + dz * (12 + i * 14) + spread(6), dx * 30 + spread(26), 6 + rnd() * 8, dz * 30 + spread(26), .6 + rnd() * .4, .50 * lit[0], .39 * lit[1], .27 * lit[2], .16, 3, 11, 2);
      }
    },
    // Starts a cloud that hides people for HOLD seconds. The same id again is ignored; age joins one already burning.
    smoke(id, x, y, z, age = 0) {
      let c = null; for (const k of clouds) { if (k.id === id) return; if (k.id === null) c = k; else if (!c || (c.id !== null && k.born < c.born)) c = k; }
      const f = world.trace(x, y + 4, z, x, y - 60, z), floor = f.startSolid ? y : y + 4 - 64 * f.f;
      c.id = id; c.x = x; c.y = floor + 40; c.z = z; c.born = time - age; c.seed = rnd(); c.r = c.g = c.b = 0;
      let n = 0; for (let i = 0; i < 5; i++) { const px = x + (i === 1 ? 70 : i === 2 ? -70 : 0), pz = z + (i === 3 ? 70 : i === 4 ? -70 : 0); if (world.solidAt(px, c.y + 10, pz)) continue; sampleLight(px, c.y + 10, pz, lamp); c.r += lamp.r; c.g += lamp.g; c.b += lamp.b; n++; } if (n) { c.r /= n; c.g /= n; c.b /= n; }
      survey(c.layer, x, c.y, z, floor); smoking = 1;
    },
    // 1 = finest smoke, 0 = longest steps. The renderer lowers it together with the resolution.
    detail(k) { stride.value = 36 - 10 * Math.max(0, Math.min(1, k)); },
    smokeClear() { for (const c of clouds) c.id = null; for (const h of hides) h.w = 0; smoking = 0; },
    flash(x, y, z) {
      light(x, y + 4, z, 520, 6, 6.2, 6.6, .09); emit(K.glow, x, y + 3, z, 0, 0, 0, .06, 5, 5, 5.2, 1, 46, 30); shade(x, y + 8, z);
      for (let i = 0; i < 5; i++) emit(K.puff, x + spread(4), y + 4, z + spread(4), spread(42), 16 + rnd() * 26, spread(42), .9 + rnd() * .7, .50 * lit[0], .50 * lit[1], .50 * lit[2], .26, 5, 20 + rnd() * 8, 8);
      for (let i = 0; i < 6; i++) emit(K.spark, x, y + 3, z, spread(300), rnd() * 220, spread(300), .08 + rnd() * .12, 3.2, 3, 2.6, .8, .016, .16, -GRAVITY);
    },
    explosion(x, y, z) {
      shade(x, y + 20, z); const k = lit[0], k1 = lit[1], k2 = lit[2]; light(x, y + 26, z, 480, 4.6, 2.9, 1.4, .16); emit(K.glow, x, y + 14, z, 0, 0, 0, .09, 4, 2.6, 1.3, .8, 100, 70);
      for (let i = 0; i < 11; i++) { const a = rnd() * 6.283, v = 40 + rnd() * 130, q = .20 + rnd() * .14; emit(K.puff, x + spread(22), y + 14 + rnd() * 26, z + spread(22), Math.cos(a) * v, 70 + rnd() * 120, Math.sin(a) * v, 1.5 + rnd() * 1.5, q * k, q * k1, q * k2, .8, 24, 78 + rnd() * 34, 14, .10 + rnd() * .08); }
      for (let i = 0; i < 12; i++) { const a = i / 12 * 6.283 + rnd() * .3, v = 330 + rnd() * 130; emit(K.puff, x, y + 5, z, Math.cos(a) * v, 14 + rnd() * 26, Math.sin(a) * v, .8 + rnd() * .5, .50 * k, .39 * k1, .27 * k2, .42, 14, 42 + rnd() * 12); }
      for (let i = 0; i < 7; i++) { const a = rnd() * 6.283, e = rnd() * .9 + .15, v = 90 + rnd() * 150; emit(K.fire, x + spread(8), y + 8, z + spread(8), Math.cos(a) * v * Math.cos(e), Math.sin(e) * v * 1.25, Math.sin(a) * v * Math.cos(e), .26 + rnd() * .16, .09 * k, .08 * k1, .07 * k2, .9, 12, 34 + rnd() * 14, 40); }
      for (let i = 0; i < 9; i++) { const a = rnd() * 6.283, e = rnd() * 1.3, v = 330 + rnd() * 420; emit(K.spark, x, y + 6, z, Math.cos(a) * v * Math.cos(e), Math.sin(e) * v, Math.sin(a) * v * Math.cos(e), .14 + rnd() * .2, 3.4, 1.8, .6, .8, .018, .26, -GRAVITY); }
      const floor = below(x, y + 6, z); for (let i = 0; i < 16; i++) { const a = rnd() * 6.283, v = 120 + rnd() * 260; emit(K.chip, x, y + 6, z, Math.cos(a) * v, 140 + rnd() * 260, Math.sin(a) * v, 1.4 + rnd() * .8, .34 * k, .27 * k1, .19 * k2, 1, .5 + rnd() * .9, floor, -GRAVITY); }
      const h = world.trace(x, y + 8, z, x, y - 50, z); if (h.f < 1 && !h.startSolid) decal(D.scorch, x, y + 8 - 58 * h.f, z, h.nx, h.ny, h.nz, 48, 0, 0, 0);
    },
    shell(x, y, z, vx, vy, vz) {
      const far = Math.hypot(vx, vz) * .6 + 1e-3, k = .6; let h = world.trace(x, y, z, x + vx * k, y, z + vz * k); const f = h.startSolid ? 0 : Math.max(0, h.f - 2 / far), hx = x + vx * k * f * .7, hz = z + vz * k * f * .7;
      h = world.trace(hx, y, hz, hx, y - 400, hz); const o = shells.alloc(), d = shells.data; d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = time; d[o + 4] = vx * f; d[o + 5] = vy; d[o + 6] = vz * f; d[o + 7] = y - 400 * h.f + .3; shellsUntil = time + 5;
    },
    dust(x, y, z) { shade(x, y + 6, z); for (let i = 0; i < 7; i++) { const a = i / 7 * 6.283 + rnd(), v = 45 + rnd() * 45; emit(K.puff, x + Math.cos(a) * 8, y + 2, z + Math.sin(a) * 8, Math.cos(a) * v, 8 + rnd() * 12, Math.sin(a) * v, .5 + rnd() * .4, .50 * lit[0], .39 * lit[1], .27 * lit[2], .26, 4, 14 + rnd() * 6); } },
    clear() { fx.smokeClear(); heat = 0; lastShot = -9; parts.clear(); decals.clear(); shells.clear(); partsUntil = shellsUntil = decalCount = 0; flashT = 0; U.uFlashC.value.set(0, 0, 0); },
    // Advances the clock and uploads what was spawned. R.render() calls it when the game did not.
    update(dt) {
      stepped = true; time += dt; smoulder(dt); U.uTime.value = time; parts.flush(); decals.flush(); shells.flush();
      if (flashT > 0) { flashT -= dt; const k = Math.max(0, flashT / flashLife); U.uFlashC.value.set(flashC[0] * k, flashC[1] * k, flashC[2] * k); }
      partM.visible = warming || time < partsUntil; decalM.visible = warming || decalCount > 0; shellM.visible = warming || time < shellsUntil;
    },
    frame(dt) { if (!stepped) fx.update(dt); stepped = false; drift(); smokeM.visible = warming || smoking > 0; }, // after the camera has moved: clouds are sorted by distance
    warm(on) { warming = on; partM.visible = decalM.visible = shellM.visible = smokeM.visible = on; },
  };
  return fx;
}

function casing() { // little brass tube along x, 0.9 units long
  const pos = [], nor = [], idx = [], n = 7, ring = (x, r, nx, nr) => { for (let i = 0; i <= n; i++) { const a = i / n * 6.28318; pos.push(x, Math.cos(a) * r, Math.sin(a) * r); nor.push(nx, Math.cos(a) * nr, Math.sin(a) * nr); } };
  const L = .62, R = .17; ring(-L, R, 0, 1); ring(L * .55, R, 0, 1); ring(L * .8, R * .66, .5, .8); ring(L, R * .66, 0, 1); ring(-L, 0, -1, 0); ring(-L, R, -1, 0); ring(L, R * .66, 1, 0); ring(L, 0, 1, 0);
  for (const a of [0, 1, 2, 4, 6]) for (let i = 0; i < n; i++) { const p = a * (n + 1) + i, q = p + n + 1; idx.push(p, p + 1, q, p + 1, q + 1, q); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3)); g.setIndex(idx); return g;
}
