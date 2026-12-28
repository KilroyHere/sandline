// A plain stand-in for models/player.js that honours the ragdoll contract: bones, ragdollParts, setRagdoll, setBoneWorld,
// commitBones. Used by the physics tests and the demo so that they do not depend on the real soldier.
import * as THREE from '../public/js/vendor/three.module.min.js';
import { MeshBuilder } from '../public/js/models/mesh.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
// name, parent, position in the parent's space when standing straight, arms hanging
const RIG = [['pelvis', null, 0, 37, 0], ['spine', 'pelvis', 0, 4, 0], ['chest', 'spine', 0, 7, 0], ['neck', 'chest', 0, 11, .4], ['head', 'neck', 0, 3, -.6],
  ...['L', 'R'].flatMap(s => { const k = s === 'L' ? -1 : 1; return [['upperArm' + s, 'chest', k * 7.6, 8.6, 0], ['foreArm' + s, 'upperArm' + s, 0, -11.4, 0], ['hand' + s, 'foreArm' + s, 0, -10, 0], ['thigh' + s, 'pelvis', k * 3.9, -1.6, 0], ['shin' + s, 'thigh' + s, 0, -16, 0], ['foot' + s, 'shin' + s, 0, -16, 0]]; })];
const cap = (bone, parent, radius, len, y, mass) => ({ bone, parent, shape: 'capsule', radius, halfLen: Math.max(.2, len / 2 - radius), offset: [0, y, 0], mass });
export const PARTS = [
  { bone: 'pelvis', parent: null, shape: 'box', half: [6.2, 4.4, 4.2], offset: [0, 1, 0], mass: 14 }, { bone: 'chest', parent: 'pelvis', shape: 'box', half: [7, 8, 4.8], offset: [0, 3.4, 0], mass: 28 }, cap('head', 'chest', 4.1, 10.4, 4.4, 6),
  ...['L', 'R'].flatMap(s => [cap('upperArm' + s, 'chest', 2.2, 12.6, -5.6, 2.6), cap('foreArm' + s, 'upperArm' + s, 1.8, 14, -7, 2.2), cap('thigh' + s, 'pelvis', 3.1, 17.5, -8, 9), cap('shin' + s, 'thigh' + s, 2.3, 16.5, -8, 4.2), { bone: 'foot' + s, parent: 'shin' + s, shape: 'box', half: [1.9, 1.7, 5.2], offset: [0, -1.6, -2.4], mass: 1.5 }]),
];

let look = null;
function body() {
  if (look) return look; const cloth = 0x8f8464, trousers = 0x6f6850, vest = 0x4d5239, skin = 0xb57f58, boot = 0x3a2f26, make = fn => { const b = new MeshBuilder(); fn(b); return b.build(); };
  const limb = (hex, rows) => make(b => { b.paint(hex, .08); b.trunk(rows, 14, .15); });
  const arm = limb(cloth, [[1.6, 1.6, 1.8], [.6, 2.5, 2.6], [-3, 2.4, 2.5], [-8, 2.0, 2.1], [-11.6, 1.9, 1.9], [-12.6, 1.2, 1.2]]), fore = limb(cloth, [[1, 1.5, 1.5], [0, 1.95, 2], [-3, 2.0, 2.1], [-8, 1.5, 1.6], [-10, 1.3, 1.4]]), hand = make(b => { b.paint(0x2d2e2f, .2); b.hull([[-1.6, 1.0, 1.2, -1], [0, 1.1, 2.6, -2.4], [1.4, .9, 2.3, -2.6]], 10, .4); });
  return look = {
    pelvis: limb(trousers, [[-4.6, 4.4, 3.4], [-2.5, 6.2, 4.4], [1, 6.6, 4.6], [5, 6.2, 4.3]]), spine: limb(cloth, [[-1, 6.3, 4.4], [3, 6.2, 4.3], [8, 6.9, 4.7]]),
    chest: make(b => { b.paint(cloth, .08); b.trunk([[-1, 6.6, 4.5], [5, 7.6, 4.9], [9.5, 7.8, 4.6], [11, 5.5, 3.6], [12.2, 3, 3]], 18, .3); b.paint(vest, .14, 1.3); b.trunk([[-3, 7.3, 5.4], [-2.5, 7.6, 5.7], [5, 7.9, 6], [8, 7.6, 5.7], [8.4, 7, 5.2]], 18, .5); b.paint(0x5e6346, .12); for (const x of [-4, 0, 4]) b.box(x, .5, -6.6, 3.5, 5.5, 2, .4); b.box(0, 3, 6.6, 9, 9, 3, .8); }),
    neck: limb(skin, [[-1, 2.6, 2.7], [3.4, 2.5, 2.6]]),
    head: make(b => { b.paint(skin, .2); b.trunk([[0, 2.2, 2.4, -.8], [1.4, 3, 3.6, -.8], [4, 3.6, 4.3, -.3], [7, 3.8, 4.5, 0], [9, 3, 3.6, .2]], 16, .15); b.box(0, 3.4, -4.7, 1, 1.5, 1.1, .4); b.paint(0x767354, .3); b.trunk([[5.6, 4.5, 5.2, .2], [7.5, 4.6, 5.3, .2], [9.6, 3.8, 4.4, .3], [11, 1.6, 2, .3]], 18, .1); }),
    upperArmL: arm, upperArmR: arm, foreArmL: fore, foreArmR: fore, handL: hand, handR: hand,
    thighL: limb(trousers, [[1.6, 2.6, 2.8], [0, 3.5, 3.9], [-5, 3.4, 3.7], [-13, 2.7, 2.9], [-16.8, 2.2, 2.4]]), get thighR() { return this.thighL; },
    shinL: limb(trousers, [[1.4, 1.8, 2], [0, 2.6, 2.8], [-5, 2.6, 3], [-11, 2.0, 2.2], [-15, 1.9, 2.1]]), get shinR() { return this.shinL; },
    footL: make(b => { b.paint(boot, .3); b.hull([[-2.8, 1.6, 1.8, -1.3], [0, 2.1, 2.6, -.8], [3, 2.1, 1.7, -1.6], [6.5, 1.9, 1.1, -2.1], [7.6, 1, .7, -2.3]], 12, .35); }), get footR() { return this.footL; },
  };
}

export class MockSoldier {
  constructor(material) {
    this.root = new THREE.Group(); this.bones = {}; this.ragdollParts = PARTS; this.light = { sun: 1, r: .5, g: .5, b: .5 }; this.live = false; this.commits = 0;
    for (const [name, parent, x, y, z] of RIG) { const b = new THREE.Bone(); b.position.set(x, y, z); (parent ? this.bones[parent] : this.root).add(b); this.bones[name] = b; if (material) { const m = new THREE.Mesh(body()[name], material); m.userData.light = this.light; m.frustumCulled = false; b.add(m); } }
    this.m = new THREE.Matrix4(); this.p = V(); this.q = new THREE.Quaternion(); this.s = V(1, 1, 1); this.world = {};
  }
  /** Stands him somewhere in a running or standing rifle pose; stride -1..1. */
  stand(x, y, z, yaw, stride = 0, duck = 0) {
    const b = this.bones, r = (n, X, Y = 0, Z = 0) => b[n].rotation.set(X, Y, Z, 'YXZ'); this.root.position.set(x, y, z); this.root.rotation.set(0, yaw, 0); for (const [n, , a, c, d] of RIG) { b[n].position.set(a, c, d); b[n].rotation.set(0, 0, 0); }
    r('pelvis', -.06, -.25); r('spine', -.08); r('chest', -.05, -.15); r('head', .15, .4); r('upperArmR', .75, -.15, .12); r('foreArmR', 1.55, .5); r('upperArmL', 1.15, -.2, .05); r('foreArmL', .75, -.4);
    const L = .28 + stride * .55 + duck * 1.1, Q = .12 - stride * .55 + duck * .5; r('thighL', L, .1); r('shinL', -.35 - Math.max(0, -stride) * .8 - duck * 1.4); r('footL', .08 + duck * .3); r('thighR', Q, -.15); r('shinR', -.3 - Math.max(0, stride) * .8 - duck * 1.7); r('footR', .15 + duck * .4);
    b.pelvis.position.y = 37 - 1.6 - Math.abs(stride) * 2.5 - duck * 14; this.root.updateMatrixWorld(true); return this;
  }
  setRagdoll(on) { this.live = on; }
  setBoneWorld(name, x, y, z, a, b, c, d) { (this.world[name] ||= new THREE.Matrix4()).compose(this.p.set(x, y, z), this.q.set(a, b, c, d), this.s); }
  commitBones() {
    this.commits++; this.root.updateWorldMatrix(true, false); // parents first, so that each local pose is taken against a finished parent
    for (const [name] of RIG) { const b = this.bones[name], w = this.world[name]; if (w) this.m.copy(b.parent.matrixWorld).invert().multiply(w).decompose(b.position, b.quaternion, b.scale); b.updateMatrix(); b.matrixWorld.multiplyMatrices(b.parent.matrixWorld, b.matrix); }
  }
}
