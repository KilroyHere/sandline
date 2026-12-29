// Soft contact shadows for everything the simulation moves: one instanced draw that darkens the ground below.
import * as THREE from '../vendor/three.module.min.js';
import { SUN } from '../map.js';

const VS = /* glsl */`
precision highp float; uniform mat4 viewMatrix, projectionMatrix; in vec3 position; in vec4 iA, iB; // iA = one end x, height, z, radius; iB = other end x, z, darkness, length of the sun's shadow
out vec2 vP; flat out vec4 vA, vB;
void main() {
  vec2 away = -normalize(vec2(${SUN[0].toFixed(4)}, ${SUN[2].toFixed(4)})) * iB.w, lo = min(min(iA.xz, iB.xy), min(iA.xz, iB.xy) + away) - iA.w * 1.9, hi = max(max(iA.xz, iB.xy), max(iA.xz, iB.xy) + away) + iA.w * 1.9;
  vP = mix(lo, hi, position.xy); vA = iA; vB = vec4(iB.xy, iB.z, iB.w); gl_Position = projectionMatrix * viewMatrix * vec4(vP.x, iA.y + .3, vP.y, 1.);
}`;
const FS = /* glsl */`
precision highp float; in vec2 vP; flat in vec4 vA, vB; out vec4 frag;
float seg(vec2 p, vec2 a, vec2 b) { vec2 d = b - a; return length(p - a - d * clamp(dot(p - a, d) / max(dot(d, d), 1e-4), 0., 1.)); }
void main() {
  vec2 away = -normalize(vec2(${SUN[0].toFixed(4)}, ${SUN[2].toFixed(4)})) * vB.w, m = (vA.xz + vB.xy) * .5; float r = vA.w;
  float c = smoothstep(r * 1.75, r * .35, seg(vP, vA.xz, vB.xy)) * .62, s = 0.;
  if (vB.w > .5) { float t = clamp(dot(vP - m, away) / dot(away, away), 0., 1.); s = smoothstep(r * (1.15 + t * .3), r * (.8 - t * .3), min(seg(vP, vA.xz, vB.xy + away), min(seg(vP, vB.xy, vA.xz + away), seg(vP, m, m + away)))) * .55 * (1. - t * .35); }
  frag = vec4(mix(vec3(1.), vec3(.30, .32, .38), max(c, s) * vB.z), 1.);
}`;

export class Shadows {
  constructor(scene, cap) {
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage); this.b = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iA', this.a); g.setAttribute('iB', this.b); g.instanceCount = 0; this.g = g; this.cap = cap; this.free = []; this.top = 0;
    const material = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    this.mesh = new THREE.Mesh(g, material); this.mesh.frustumCulled = false; this.mesh.renderOrder = 19; this.mesh.matrixAutoUpdate = false; scene.add(this.mesh);
  }
  dispose() { this.mesh.removeFromParent(); this.g.dispose(); this.mesh.material.dispose(); }
  take() { return this.free.length ? this.free.pop() : this.top < this.cap ? (this.g.instanceCount = ++this.top, this.top - 1) : -1; }
  give(i) { if (i >= 0) { this.set(i, 0, 0, 0, 0, 0, 0, 0, 0); this.free.push(i); } }
  set(i, x0, y, z0, x1, z1, r, dark, sun) { if (i < 0) return; const a = this.a.array, b = this.b.array, o = i * 4; a[o] = x0; a[o + 1] = y; a[o + 2] = z0; a[o + 3] = r; b[o] = x1; b[o + 1] = z1; b[o + 2] = dark; b[o + 3] = sun; this.a.needsUpdate = this.b.needsUpdate = true; }
}
