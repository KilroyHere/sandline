// Shared constants of the secondary simulation. The game speaks inches, Rapier speaks metres, kilograms and seconds.
import { MAT } from '../map.js';

export const M = .0254, IN = 1 / M;                     // metres per inch and back
export const H = 1 / 60;                                // fixed step
export const RAD = Math.PI / 180;

// Collision groups: high 16 bits are what a collider is, low 16 bits are what it touches.
const G = { world: 1, prop: 2, body: 4, debris: 8, gun: 16, limb: 32 };
const group = (is, hits) => ((is << 16) | hits) >>> 0;
export const GROUP = {
  world: group(G.world, 0xffff),
  prop: group(G.prop, G.world | G.prop | G.body | G.limb | G.debris),
  body: group(G.body, G.world | G.prop | G.body | G.limb),        // torso and head: rest on each other and on limbs
  limb: group(G.limb, G.world | G.prop | G.body | G.limb),
  ghost: group(G.limb, 0),                                       // a limb that started inside something
  debris: group(G.debris, G.world | G.prop),
  gun: group(G.gun, G.world | G.gun),
  shootable: group(0xffff, G.prop | G.body | G.limb | G.gun),    // query filter for bullets
};

// friction and bounciness of what the town is made of, and what a falling cartridge sounds like on it
const F = []; F[MAT.sand] = .85; F[MAT.pave] = .62; F[MAT.stone] = .66; F[MAT.crate] = F[MAT.wood] = .52; F[MAT.metal] = .4; F[MAT.cloth] = .8; F[MAT.trim] = .64;
export const friction = mat => F[mat] ?? .68;
export const surface = mat => (mat === MAT.sand ? 'sand' : mat === MAT.crate || mat === MAT.wood ? 'wood' : mat === MAT.metal ? 'metal' : 'stone');

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const smooth = t => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

// Quaternions as plain {x,y,z,w}, the form Rapier takes and returns.
export const qmul = (a, b, o = {}) => {
  const x = a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y, y = a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x, z = a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w, w = a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z;
  o.x = x; o.y = y; o.z = z; o.w = w; return o;
};
export const qconj = (a, o = {}) => { o.x = -a.x; o.y = -a.y; o.z = -a.z; o.w = a.w; return o; };
export const qrot = (q, v, o = {}) => {
  const tx = 2 * (q.y * v.z - q.z * v.y), ty = 2 * (q.z * v.x - q.x * v.z), tz = 2 * (q.x * v.y - q.y * v.x), x = v.x, y = v.y, z = v.z;
  o.x = x + q.w * tx + q.y * tz - q.z * ty; o.y = y + q.w * ty + q.z * tx - q.x * tz; o.z = z + q.w * tz + q.x * ty - q.y * tx; return o;
};
export const qaxis = (x, y, z, a) => { const s = Math.sin(a / 2); return { x: x * s, y: y * s, z: z * s, w: Math.cos(a / 2) }; };
/** Yaw, then pitch, then roll: the order three calls YXZ. */
export const qeuler = (pitch, yaw, roll = 0) => qmul(qmul(qaxis(0, 1, 0, yaw), qaxis(1, 0, 0, pitch)), qaxis(0, 0, 1, roll));

/** Small deterministic generator, so every client dresses the town the same way. */
export const rng = s => () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
