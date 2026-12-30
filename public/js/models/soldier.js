// Unpacks the baked soldier (tools/soldier) into shared geometry: one buffer set per level of detail, with
// only the colours differing between teams.
import * as THREE from '../vendor/three.module.min.js';
import { HEADER, DATA } from './soldier-data.js';
import { hexToLinear } from './mesh.js';
import { MATERIAL as M } from './detail.js';

/** Uniforms per team: 0 neutral khaki and red, 1 blue, 2 orange. */
const KITS = [
  { shirt: 0x968a6c, shirt2: 0x736a4c, pants: 0x7c7259, pants2: 0x5e5740, vest: 0x50543f, pouch: 0x5a5d46, webbing: 0x43442f, helmet: 0x7d7860, accent: 0xb83c2a, mask: 0x565142, lens: 0x2a1c12 },
  { shirt: 0x5f7287, shirt2: 0x47586c, pants: 0x535c69, pants2: 0x3b434f, vest: 0x2f363f, pouch: 0x3b444f, webbing: 0x262b33, helmet: 0x4c5d71, accent: 0x43a5ff, mask: 0x343c47, lens: 0x101c2a },
  { shirt: 0x9c7a58, shirt2: 0x795b41, pants: 0x786851, pants2: 0x594c39, vest: 0x4a3d2f, pouch: 0x584937, webbing: 0x3a2f25, helmet: 0x866547, accent: 0xff9022, mask: 0x4c3e31, lens: 0x2a1a0c },
];
const COMMON = { boot: 0x50443a, sole: 0x24211e, skin: 0xb98361, glove: 0x5b5243, glovePad: 0x35312b, pad: 0x33342f, metal: 0x6d7278, polymer: 0x27292b, lace: 0x3b3022, liner: 0x1d1d1b };
/** [material, gloss] per slot. Cloth carries the camouflage (render.js), so what marks the team must not be cloth. */
const FINISH = {
  shirt: [M.cloth, 0.06], pants: [M.cloth, 0.06], vest: [M.nylon, 0.1], pouch: [M.nylon, 0.1], webbing: [M.nylon, 0.14], boot: [M.leather, 0.24], sole: [M.leather, 0.12], skin: [M.skin, 0.3], glove: [M.cloth, 0.12],
  glovePad: [M.leather, 0.26], helmet: [M.cloth, 0.08], pad: [M.polymer, 0.3], lens: [M.glass, 0.95], accent: [M.nylon, 0.12], metal: [M.metal, 0.6], mask: [M.knit, 0.05], polymer: [M.polymer, 0.4], lace: [M.nylon, 0.1], shirt2: [M.cloth, 0.06], pants2: [M.cloth, 0.06], liner: [M.knit, 0.04],
};
export const TEAMS = KITS.length, LODS = HEADER.lods.length;
export const RIG = HEADER.bones, HAND_BONES = HEADER.hand.bones;

let bytes = null;
function raw() {
  if (bytes) return bytes;
  if (Uint8Array.fromBase64) return (bytes = Uint8Array.fromBase64(DATA));
  const s = atob(DATA); bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes;
}
/** Typed views of one baked mesh; positions back in inches. */
export function unpack(t, data = raw()) {
  const buffer = data.buffer, n = t.verts; let o = data.byteOffset + t.offset;
  const take = (Type, length) => { const a = new Type(buffer, o, length); o += a.byteLength + 3 & ~3; return a; };
  const q = take(Uint16Array, n * 3), index = take(Uint16Array, t.tris * 3), normal = take(Int8Array, n * 3), slot = take(Uint8Array, n), shade = take(Uint8Array, n);
  const position = new Float32Array(n * 3);
  for (let i = 0; i < position.length; i++) position[i] = t.lo[i % 3] + q[i] / 65535 * t.size[i % 3];
  return { position, index, normal, slot, shade, joints: t.skinned ? take(Uint8Array, n * 4) : null, weights: t.skinned ? take(Uint8Array, n * 4) : null };
}
/** Linear vertex colours for a team, with occlusion and worn edges multiplied in. */
export function colours(mesh, team) {
  const table = HEADER.slots.map(s => hexToLinear(KITS[team][s] ?? COMMON[s])), out = new Uint16Array(mesh.slot.length * 3);
  for (let i = 0; i < mesh.slot.length; i++) { const c = table[mesh.slot[i]], k = mesh.shade[i] / 255 * 1.6; for (let a = 0; a < 3; a++) out[i * 3 + a] = Math.min(1, c[a] * k) * 65535; }
  return new THREE.BufferAttribute(out, 3, true);
}
/** Gloss and material attributes, shared by all teams. */
export function finishes(mesh) {
  const table = HEADER.slots.map(s => FINISH[s]), n = mesh.slot.length, gloss = new Uint8Array(n), surface = new Uint8Array(n);
  for (let i = 0; i < n; i++) { const f = table[mesh.slot[i]]; surface[i] = f[0]; gloss[i] = f[1] * 255; }
  return { gloss: new THREE.BufferAttribute(gloss, 1, true), surface: new THREE.BufferAttribute(surface, 1) };
}

const cache = new Map(), shared = [];
/** Skinned body for a team at a level of detail. */
export function soldierGeometry(team, lod) {
  const key = team * LODS + lod;
  if (cache.has(key)) return cache.get(key);
  const base = shared[lod] ||= (() => {
    const mesh = unpack(HEADER.lods[lod]);
    return { mesh, index: new THREE.BufferAttribute(mesh.index, 1), attributes: { position: new THREE.BufferAttribute(mesh.position, 3), normal: new THREE.BufferAttribute(mesh.normal, 3, true), skinIndex: new THREE.BufferAttribute(mesh.joints, 4), skinWeight: new THREE.BufferAttribute(mesh.weights, 4, true), ...finishes(mesh) } };
  })();
  const g = new THREE.BufferGeometry();
  g.setIndex(base.index);
  for (const [name, a] of Object.entries(base.attributes)) g.setAttribute(name, a);
  g.setAttribute('color', colours(base.mesh, team));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 36, 0), 60);
  cache.set(key, g);
  return g;
}
export const HAND_MESH = () => unpack(HEADER.hand), SLEEVE_MESH = () => unpack(HEADER.sleeve);
