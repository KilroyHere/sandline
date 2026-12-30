// Third-person soldier: 72 units tall, feet at the origin, facing -Z. One skinned mesh plus the weapon.
//
// Nothing is pre-animated. Every frame the pelvis, spine and head are placed from the player's motion, both
// hands are solved onto the weapon, and the feet are planted in the world: a foot on the ground does not move
// until it is lifted, and a lifted foot aims for where the body will be when it lands.
//
// Poses are built in model space (root yaw removed) in p[] and q[], then written to the bones in world space.
import * as THREE from '../vendor/three.module.min.js';
import { gunGeometry, gunMerged } from './guns.js';
import { W, WEAPONS, WEAPON_IDS, isGun, isNade } from '../weapons.js';
import { handPose } from './hands.js';
import { ANCHORS } from './viewmodel.js';
import { RIG, TEAMS, LODS, soldierGeometry } from './soldier.js';
import { CAPSULES, HULL } from '../hitbox.js';
import { Spring, approach, clamp, smooth, angleDelta, stepLength } from './anim.js';

const PI = Math.PI, N = RIG.length, V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), Q = () => new THREE.Quaternion();

// ---- Skeleton -----------------------------------------------------------------------------------------------
const ID = Object.fromEntries(RIG.map((b, i) => [b.name, i])), PARENT = RIG.map(b => (b.parent ? ID[b.parent] : -1));
const BIND_P = RIG.map(b => V(...b.m.slice(9))), BIND_Q = RIG.map(b => Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(...b.m.slice(0, 3)), V(...b.m.slice(3, 6)), V(...b.m.slice(6, 9)))).normalize());
const LOCAL_P = RIG.map((_, i) => (PARENT[i] < 0 ? BIND_P[i].clone() : BIND_P[i].clone().sub(BIND_P[PARENT[i]]).applyQuaternion(BIND_Q[PARENT[i]].clone().invert())));
const LOCAL_Q = RIG.map((_, i) => (PARENT[i] < 0 ? BIND_Q[i].clone() : BIND_Q[PARENT[i]].clone().invert().multiply(BIND_Q[i])));
const INVERSE = RIG.map((_, i) => new THREE.Matrix4().compose(BIND_P[i], BIND_Q[i], V(1, 1, 1)).invert());
/** Names promised to the rest of the game; the others are helpers that keep their pose. */
const PUBLIC = ['pelvis', 'spine', 'chest', 'neck', 'head', 'upperArmL', 'foreArmL', 'handL', 'upperArmR', 'foreArmR', 'handR', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'];
const { pelvis: PELVIS, spine: SPINE, chest: CHEST, neck: NECK, head: HEAD } = ID;
const reach = (a, b) => BIND_P[ID[a]].distanceTo(BIND_P[ID[b]]);
const THIGH = reach('thighR', 'shinR'), SHIN = reach('shinR', 'footR'), UPPER = reach('upperArmR', 'foreArmR'), FORE = reach('foreArmR', 'handR');
const ARMS = ['L', 'R'].map((s, i) => ({ side: i ? 1 : -1, clav: ID['clav' + s], upper: ID['upperArm' + s], fore: ID['foreArm' + s], twist: ID['twist' + s], hand: ID['hand' + s], fingers: ['thumb1', 'thumb2', 'index1', 'index2', 'grip1', 'grip2'].map(n => ID[n + s]), rel: LOCAL_Q[ID['hand' + s]].clone().invert() }));
const SHOULDERS = V(0, BIND_P[ID.upperArmR].y, BIND_P[ID.upperArmR].z).sub(BIND_P[CHEST]); // from the chest joint, in model axes

// ---- Ragdoll description ------------------------------------------------------------------------------------
// limits: hinge = rotation about the bone's X axis relative to its parent part, both axes aligned at 0;
// cone = swing cone half angle and twist about the bone axis, both measured from the bind pose. Radians.
const limb = (bone, parent, child, radius, mass, limits) => { const l = LOCAL_P[ID[child]].length(); return { bone, parent, shape: 'capsule', radius, halfLen: Math.max(0.5, l / 2 - radius * 0.6), offset: [0, -l / 2, 0], mass, limits }; };
export const RAGDOLL_PARTS = [
  { bone: 'pelvis', parent: null, shape: 'box', half: [6.6, 4.2, 4.6], offset: [0, 0.6, 0.2], mass: 14, limits: { type: 'free' } },
  { bone: 'chest', parent: 'pelvis', shape: 'box', half: [7.2, 7.0, 5.4], offset: [0, 4.4, -1.0], mass: 30, limits: { type: 'cone', swing: 0.55, twist: 0.5 } },
  { bone: 'head', parent: 'chest', shape: 'capsule', radius: 4.3, halfLen: 0.9, offset: [0, 2.4, 0.2], mass: 6, limits: { type: 'cone', swing: 0.7, twist: 0.9 } },
  ...['L', 'R'].flatMap(s => [
    limb('upperArm' + s, 'chest', 'foreArm' + s, 2.3, 2.6, { type: 'cone', swing: 1.5, twist: 0.9 }), limb('foreArm' + s, 'upperArm' + s, 'hand' + s, 1.8, 2.2, { type: 'hinge', axis: [1, 0, 0], min: 0, max: 2.4 }),
    limb('thigh' + s, 'pelvis', 'shin' + s, 3.3, 8.5, { type: 'cone', swing: 1.25, twist: 0.4 }), limb('shin' + s, 'thigh' + s, 'foot' + s, 2.5, 4, { type: 'hinge', axis: [1, 0, 0], min: -2.4, max: 0 }),
    { bone: 'foot' + s, parent: 'shin' + s, shape: 'box', half: [1.9, 1.6, 5.2], offset: [0, -1.7, -2.4], mass: 1.2, limits: { type: 'cone', swing: 0.6, twist: 0.3 } },
  ]),
];

// ---- Weapon handling: grips resolved to hand-bone transforms in gun space -------------------------------------
const FINGER_BIND = ARMS.map(a => a.fingers.map(f => BIND_Q[a.hand].clone().invert().multiply(BIND_Q[f])));
const mirrorQ = q => { q.y = -q.y; q.z = -q.z; return q; };
/** Finger rotations relative to their parent bone for a named pose. */
const fingerCache = new Map();
function fingers(name, arm) {
  const key = name + arm;
  if (fingerCache.has(key)) return fingerCache.get(key);
  const { turn } = handPose(name), left = arm === 0, pick = (f, k) => { const q = turn[f * 3 + k].clone(); return left ? mirrorQ(q) : q; };
  const out = [];
  [[0], [1], [2]].forEach(([f], j) => { // [thumb, index, middle]: the second bone averages the last two joints
    const one = pick(f, 0).multiply(FINGER_BIND[arm][j * 2]), two = pick(f, 1).slerp(pick(f, 2), 0.5).multiply(FINGER_BIND[arm][j * 2 + 1]);
    out.push(one, one.clone().invert().multiply(two));
  });
  fingerCache.set(key, out);
  return out;
}
/** Hand bone in gun space for an anchor. */
function hold(anchor, arm) {
  const p = V(), q = Q(), m = handPose(anchor.pose).matrix; m.decompose(p, q, V());
  if (!arm) { p.x = -p.x; mirrorQ(q); }
  return { p: p.applyQuaternion(anchor.rotation).add(V(...anchor.pos)), q: anchor.rotation.clone().multiply(q), fingers: fingers(anchor.pose, arm) };
}
// Gun placement from the middle of the shoulder line, how far the chest turns side-on, and extra gun rotation.
const RIFLE = { gun: [3.5, 2.0, -12.6], blade: -0.66, cheek: 0.13 };
const PISTOL = { gun: [0.7, 3.2, -20.5], blade: -0.12, cheek: 0.03 }, THROWN = { gun: [8.6, -2.2, -13.5], blade: -0.3, cheek: 0, tilt: [0.1, 0.15, 0] };
const STANCE = [RIFLE, RIFLE, { ...RIFLE, gun: [3.5, 2.2, -13.4] }, { ...RIFLE, gun: [3.2, 1.9, -13.2], blade: -0.5 }, PISTOL, PISTOL, { gun: [7.4, -5.5, -15.5], blade: -0.35, cheek: 0, tilt: [0.75, 0.3, 0.1] }, THROWN, THROWN, THROWN];
const KICK = [1.3, 1.1, 2.8, 0.9, 1.6, 1.0, 0, 0, 0, 0];
STANCE[W.NOVA] = STANCE[W.GALIL] = RIFLE; STANCE[W.SCOUT] = STANCE[2]; STANCE[W.GLOCK] = PISTOL; KICK[W.NOVA] = 2.6; KICK[W.SCOUT] = 2; KICK[W.GLOCK] = 1; KICK[W.GALIL] = 1.2;

const holds = [];
function weaponHold(w) {
  return holds[w] ||= (() => {
    const a = ANCHORS[w], s = STANCE[w];
    return {
      gun: V(...s.gun), tilt: Q().setFromEuler(new THREE.Euler(...(s.tilt || [0, 0, 0]))), blade: s.blade, cheek: s.cheek, geometry: gunMerged(w), muzzle: V(...gunGeometry(w).muzzle),
      right: hold(a.grip, 1), left: a.rest ? hold(a.rest, 0) : null, mag: a.mag ? hold(a.mag, 0) : null, rack: a.rack ? hold(a.rack, 0) : null, shells: WEAPONS[w].shells?.[1] || 0,
    };
  })();
}
/** Builds geometry ahead of time so nobody hitches mid-match. */
export function prebuildPlayers(teams = Array.from({ length: TEAMS }, (_, i) => i)) {
  for (const t of teams) for (let l = 0; l < LODS; l++) soldierGeometry(t, l);
  for (const w of WEAPON_IDS) weaponHold(w);
  fingers('slack', 0); fingers('slack', 1);
}

// ---- Animation ----------------------------------------------------------------------------------------------
const HIP = 36.9, ANKLE = 3.76, TOE = 5.6, DUCK_DROP = 18, LOD_DISTANCE = [420, 1150], STEP_TIME = 0.25;
// Where the player last looked from. Not the material's uEye: after a frame that holds the eye of the first-person scene, near the map's origin.
const EYE = new THREE.Vector3(NaN), seen = (_r, _s, camera) => { if (camera.isPerspectiveCamera) EYE.setFromMatrixPosition(camera.matrixWorld); };
const _a = V(), _b = V(), _c = V(), _x = V(), _y = V(), _z = V(), _q = Q(), _r = Q(), _m = new THREE.Matrix4(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), ONE = V(1, 1, 1);
const euler = (out, x, y, z) => out.setFromEuler(_e.set(x, y, z, 'YXZ'));
const POLES = [V(-0.7, -1, 0.25), V(0.8, -1, 0.3)];

let made = 0;
export class PlayerModel {
  constructor(material) {
    this.material = material;
    this.light = { sun: 1, r: 0.5, g: 0.5, b: 0.5 };
    this.tint = { r: 1, g: 1, b: 1 };                     // brightened while spawn-protected
    this.root = new THREE.Group();                       // world position and yaw
    const all = RIG.map(b => { const n = new THREE.Bone(); n.name = b.name; n.matrixAutoUpdate = n.matrixWorldAutoUpdate = false; return n; });
    this.all = all; this.bones = Object.fromEntries(PUBLIC.map(n => [n, all[ID[n]]]));
    this.p = RIG.map(() => V()); this.q = RIG.map((_, i) => BIND_Q[i].clone()); this.local = LOCAL_Q.map(q => q.clone());
    this.ragdollParts = RAGDOLL_PARTS; this.driven = RIG.map(b => RAGDOLL_PARTS.some(r => r.bone === b.name));
    this.mesh = new THREE.SkinnedMesh(soldierGeometry(0, 0), material); this.mesh.onBeforeRender = seen;
    this.mesh.bind(new THREE.Skeleton(all, INVERSE), new THREE.Matrix4());
    this.mesh.boundingSphere = new THREE.Sphere(V(0, 36, 0), 62);
    this.gun = new THREE.Mesh(undefined, material);
    this.gun.matrixAutoUpdate = this.gun.matrixWorldAutoUpdate = false;
    this.meshes = [this.mesh, this.gun];
    for (const m of this.meshes) { m.userData.light = this.light; m.userData.tint = this.tint; m.userData.fade = 1; this.root.add(m); }
    this.gunP = V(); this.gunQ = Q(); this.aimQ = Q(); this.line = V(); this.chestR = Q(); this.pelvisR = Q(); this.headR = Q();
    this.arms = [0, 1].map(() => ({ p: V(), q: Q(), free: false }));
    this.legs = [-1, 1].map(side => ({ side, x: 0, y: 0, z: 0, yaw: 0, fromX: 0, fromY: 0, fromZ: 0, fromYaw: 0, floor: 0, down: true, t: 0, lift: 0, pitch: 0, foot: V(), hip: ID['thigh' + (side < 0 ? 'L' : 'R')], shin: ID['shin' + (side < 0 ? 'L' : 'R')], ankle: ID['foot' + (side < 0 ? 'L' : 'R')] }));
    this.groundAt = null; this.ragdoll = false;
    const S = (f, d) => { const s = new Spring(f, d); (this.springs ||= []).push(s); return s; };
    this.kick = S(24, 0.5); this.rise = S(20, 0.5); this.land = S(12, 0.55); this.leanX = S(8, 0.75); this.leanZ = S(8, 0.75); this.drop = S(9, 0.9); this.brake = S(15, 0.55);
    this.flinchX = S(29, 0.6); this.flinchZ = S(29, 0.6); this.flinchTwist = S(26, 0.6); this.nodX = S(34, 0.55); this.nodZ = S(34, 0.55); this.fold = S(17, 0.6); this.buckle = S(15, 0.65); this.push = S(24, 0.7); this.pushX = S(24, 0.7);
    this.fall = { active: false, time: 0, turn: 0, turned: 0, side: 1, rate: 1, head: false };
    this.team = -1; this.weapon = -1; this.lod = Math.floor(made++ / TEAMS) % LODS; // the warm-up frame deals teams out in turn, so this uploads every version of every team; the first update picks the right one
    this.setTeam(0); this.setWeapon(0);
    this.reset();
  }

  setTeam(team) { if (team !== this.team) { this.team = team; this.mesh.geometry = soldierGeometry(team, this.lod); } }
  setWeapon(w) {
    if (w === this.weapon) return;
    this.weapon = w; this.grip = weaponHold(w);
    this.gun.geometry = this.grip.geometry;
    this.swap = 1; // dips the gun briefly, so switches read at a distance
  }

  fire() {
    this.kick.kick(KICK[this.weapon]); this.quiet = 0; this.effort = Math.min(1, this.effort + 0.02); // a fight takes it out of you too
    this.rise.kick(KICK[this.weapon] * 0.03);
    if (!isGun(this.weapon)) this.strike = 1;
  }

  /** Flinch of the struck region. part: 0 head, 1 chest, 2 stomach, 3 legs; dx, dz: world direction of the shot. */
  hit(part, dx, dz, power = 1) {
    this.quiet = 0; this.effort = Math.min(1, this.effort + 0.12 * power);
    const l = Math.hypot(dx, dz) || 1, sin = Math.sin(this.root.rotation.y), cos = Math.cos(this.root.rotation.y), k = clamp(power, 0, 2.5);
    const x = (dx * cos - dz * sin) / l * k, z = (dx * sin + dz * cos) / l * k; // to the model's right, to its back
    if (part === 0) { this.nodX.kick(z * 0.62); this.nodZ.kick(x * -0.52); this.flinchX.kick(z * 0.16); this.flinchZ.kick(x * -0.13); this.push.kick(z * 1.6); this.pushX.kick(x * 1.6); } // the head snaps and takes the shoulders with it
    else if (part === 1) { this.flinchX.kick(z * 0.15); this.flinchZ.kick(x * -0.13); this.flinchTwist.kick((this.kickSide = -(this.kickSide || 1)) * 0.17 * k); this.nodX.kick(z * -0.12); this.push.kick(z * 1.1); this.pushX.kick(x * 1.1); }
    else if (part === 2) { this.fold.kick(0.2 * k); this.push.kick(z * 1.8); this.pushX.kick(x * 1.6); this.nodX.kick(-0.12 * k); }
    else { this.limp = Math.min(1, this.limp + 0.45 + 0.4 * k); this.limpSide = x > 0 ? -1 : 1; this.buckle.kick(4.6 * k); this.fold.kick(0.1 * k); // the leg gives, and is favoured for a while
       this.flinchZ.kick(x * 0.09); this.pushX.kick(x * 1.4); this.flinchX.kick(-0.06 * k); }
  }

  /** dirX, dirZ: world direction the killing shot was travelling. Used when there is no physics ragdoll. */
  die(dirX, dirZ, headshot) {
    const f = this.fall, l = Math.hypot(dirX, dirZ);
    // Fall away from the shot, on the back or the face, turning on the way down so the body lands flat.
    const rel = l > 1e-4 ? angleDelta(Math.atan2(-dirX, -dirZ) - this.root.rotation.y) : PI, forward = Math.abs(rel) < PI / 2;
    f.active = true; f.time = 0; f.turned = 0; f.head = !!headshot; f.side = forward ? 1 : -1; f.turn = forward ? rel : angleDelta(rel - PI); f.rate = headshot ? 1.25 : 1;
  }

  reset() {
    this.fall.active = false; this.ragdoll = false; this.strike = 0; this.swap = 0; this.clock = Math.random() * 20; this.lungs = this.clock; this.effort = 0; this.breath = 0; this.kneel = 0; this.limp = 0; this.limpSide = 1; this.brace = 0; this.hurt = 0; this.rest = 0; this.quiet = 9; this.wx = 0; this.wz = 0;
    this.phase = 0; this.steady = 0; this.gait = 0; this.legYaw = 0; this.airborne = 0; this.duck = 0; this.reload = 0; this.reloadClock = 0; this.vx = 0; this.vz = 0; this.ax = 0; this.az = 0;
    this.moving = false; this.backwards = false; this.dirX = 0; this.dirZ = -1; this.wasGround = true; this.fallSpeed = 0; this.lastY = null; this.fresh = true; this.headYaw = 0; this.lastYaw = null;
    for (const s of this.springs) s.reset();
    this.mesh.boundingSphere.center.set(0, 36, 0);
    this.gun.visible = true; this.faded = false; this.glow = -1;
    this.shimmer(0);
  }

  /** The weapon; hidden once a dropped physical one has replaced it. */
  setGunVisible(on) { this.gun.visible = on; }
  /** Dissolves the body: 1 solid, 0 gone. Overrides the spawn shimmer until reset(). */
  setFade(v) { this.faded = v < 1; for (const m of this.meshes) m.userData.fade = v; }
  /** Spawn protection look, 0..1: dithered see-through (fade 1 is solid) with a cool glow. */
  shimmer(k) {
    if (k === this.glow || this.faded) return;
    this.glow = k;
    this.tint.r = 1 + k * 0.5; this.tint.g = 1 + k * 0.9; this.tint.b = 1 + k * 1.3;
    for (const m of this.meshes) m.userData.fade = 1 - k * 0.5;
  }

  // ---- Physics hand-over ----
  /** While on, update() leaves the skeleton alone. Bones without a body follow their parent in the pose they had. */
  setRagdoll(on) {
    if (on === this.ragdoll) return;
    this.ragdoll = on;
    if (!on) return;
    for (let i = 0; i < N; i++) if (PARENT[i] >= 0) this.local[i].copy(this.q[PARENT[i]]).invert().multiply(this.q[i]);
    for (let a = 0; a < 2; a++) { const relaxed = fingers('slack', a); ARMS[a].fingers.forEach((f, k) => this.local[f].copy(relaxed[k])); this.local[ARMS[a].hand].slerp(LOCAL_Q[ARMS[a].hand], 0.7); }
  }
  setBoneWorld(name, px, py, pz, qx, qy, qz, qw) { const b = this.bones[name]; b.position.set(px, py, pz); b.quaternion.set(qx, qy, qz, qw); }
  /** Call once after the parts are written: places the remaining bones and refreshes matrices. */
  commitBones() {
    const { all } = this;
    for (let i = 0; i < N; i++) {
      const b = all[i], parent = PARENT[i];
      if (parent >= 0 && !this.driven[i]) { const o = all[parent]; b.position.copy(LOCAL_P[i]).applyQuaternion(o.quaternion).add(o.position); b.quaternion.copy(o.quaternion).multiply(this.local[i]); }
      b.matrixWorld.compose(b.position, b.quaternion, ONE);
    }
    // The spine has no body of its own: let it bridge pelvis and chest.
    const s = all[SPINE], c = all[CHEST]; s.quaternion.slerp(_q.copy(c.quaternion).multiply(_r.copy(BIND_Q[CHEST]).invert()).multiply(BIND_Q[SPINE]), 0.5); s.matrixWorld.compose(s.position, s.quaternion, ONE);
    const n = all[NECK], h = all[HEAD]; n.quaternion.slerp(_q.copy(h.quaternion).multiply(_r.copy(BIND_Q[HEAD]).invert()).multiply(BIND_Q[NECK]), 0.5); n.matrixWorld.compose(n.position, n.quaternion, ONE);
    this.mesh.boundingSphere.center.copy(all[PELVIS].position); this.root.updateWorldMatrix(true, false); this.root.worldToLocal(this.mesh.boundingSphere.center);
    this.chooseLod(all[PELVIS].position);
  }

  chooseLod(p) { // near < 1: a body on the ground needs less detail than one in a fight
    if (Number.isNaN(EYE.x)) return; // nothing drawn yet
    const zoom = this.material.userData.zoom || 1, d = EYE.distanceTo(p) / zoom / Math.max(1e-3, (this.material.userData.lod ?? 1) * (this.near ?? 1)); let lod = 0;
    while (lod < LODS - 1 && d > LOD_DISTANCE[lod] * (this.lod > lod ? 0.94 : 1.06)) lod++;
    if (lod !== this.lod) { this.lod = lod; this.mesh.geometry = soldierGeometry(this.team, lod); }
  }

  // ---- Per-frame pose ----
  update(dt, s) {
    this.clock += dt;
    if (this.ragdoll) return;
    this.root.position.set(s.x, s.y, s.z);
    if (!s.alive) { if (!this.fall.active) this.die(0, 0, false); return this.updateDeath(dt); }
    if (this.fall.active) this.reset();
    this.root.rotation.y = s.yaw;
    this.shimmer(s.protect ? 0.6 + 0.35 * Math.sin(this.clock * 7) : 0);

    const sin = Math.sin(s.yaw), cos = Math.cos(s.yaw), ground = !!s.ground, speed = Math.hypot(s.vx, s.vz);
    const lx = s.vx * cos - s.vz * sin, lz = s.vx * sin + s.vz * cos; // velocity in body space: right, back
    if (dt > 0) { // smoothed acceleration drives the lean
      // Taken in the world and then turned: running a curve leans into it, and looking around while running does not.
      const k = approach(14, dt), gx = (s.vx - this.wx) / dt, gz = (s.vz - this.wz) / dt; this.ax += (gx * cos - gz * sin - this.ax) * k; this.az += (gx * sin + gz * cos - this.az) * k; this.vx = lx; this.vz = lz; this.wx = s.vx; this.wz = s.vz;
      this.limp = Math.max(0, this.limp - dt * 0.55); this.brace = Math.max(0, this.brace - dt * 2.6); this.quiet += dt;
      this.hurt += (clamp((50 - (s.hp ?? 100)) / 50, 0, 0.9) - this.hurt) * approach(3, dt); this.rest += ((this.quiet > 1.6 ? 1 : 0) - this.rest) * approach(this.quiet > 1.6 ? 2.5 : 16, dt); // the gun is back up at the first shot
      if (this.lastY !== null) { if (!ground) this.fallSpeed = (s.y - this.lastY) / dt; else if (!this.wasGround) this.land.kick(clamp(-this.fallSpeed / 48, 0.6, 7)); }
      const turn = this.lastYaw === null ? 0 : angleDelta(s.yaw - this.lastYaw) / dt; this.lastYaw = s.yaw; this.headYaw += (clamp(turn * 0.045, -0.3, 0.3) - this.headYaw) * approach(9, dt);
    }
    this.lastY = s.y; this.wasGround = ground;
    this.duck += ((s.duckAmt || 0) - this.duck) * approach(20, dt);
    this.gait += ((ground ? clamp(speed / 110, 0, 1) : 0) - this.gait) * approach(10, dt);
    this.airborne += ((ground ? 0 : 1) - this.airborne) * approach(ground ? 18 : 10, dt);

    const run = clamp((speed - 70) / 150, 0, 1) * this.gait;
    this.effort += (run - this.effort) * approach(run > this.effort ? 0.3 : 0.12, dt); // out of breath after a sprint, for a while
    this.lungs += dt * (1.5 + this.effort * 2.6);
    this.kneel = this.duck * (1 - this.gait); // stopped and ducked: down on the right knee
    this.updateHeading(dt, lx, lz, speed);
    this.updateFeet(dt, s, speed, run, ground);
    this.updateBody(dt, s, run, clamp(s.pitch, -1.5, 1.5));
    this.solveLegs();
    this.updateArms(dt, s);
    this.commit();
  }

  /** Which way the hips point: towards travel, reversed when backpedalling. */
  updateHeading(dt, lx, lz, speed) {
    let goal = 0;
    if (speed > 25) {
      const back = this.dirX * lx + this.dirZ * lz < -0.3 * speed, k = back ? 1 : approach(14, dt); // a reversal is a new direction, not a turn
      this.steady = back ? 0 : Math.min(1, this.steady + dt * 1.6);
      this.dirX += (lx / speed - this.dirX) * k; this.dirZ += (lz / speed - this.dirZ) * k;
      const l = Math.hypot(this.dirX, this.dirZ) || 1; this.dirX /= l; this.dirZ /= l;
      let a = Math.atan2(-this.dirX, -this.dirZ);
      this.backwards = Math.abs(a) > (this.backwards ? 1.45 : 1.85); // hysteresis keeps pure strafes from flickering
      if (this.backwards) a = angleDelta(a - PI);
      const most = 0.38 + 0.57 * smooth(this.steady); goal = clamp(a, -most, most); // side steps keep the hips on the target; only a longer run that way turns them
    } else { this.steady = Math.max(0, this.steady - dt * 4); goal = angleDelta((this.legs[0].yaw + this.legs[1].yaw) / 2 - this.root.rotation.y) * 0.6 || 0; }
    this.legYaw += clamp(goal - this.legYaw, -0.6, 0.6) * approach(8, dt);
  }

  /** Decides which foot is on the ground and moves the other one. Foot positions are world space. */
  updateFeet(dt, s, speed, run, ground) {
    const yaw = s.yaw, sin = Math.sin(yaw), cos = Math.cos(yaw), { legs, duck } = this;
    const stride = 2 * stepLength(Math.min(speed, 280)), duty = 0.52 - 0.25 * run - 0.1 * duck * this.gait, contact = duty * stride, ahead = 0.5 - 0.1 * run; // a runner lands close under his hips and pushes off well behind them
    const wx = this.dirX * cos + this.dirZ * sin, wz = this.dirZ * cos - this.dirX * sin; // travel direction in the world
    const moving = ground && speed > (this.moving ? 18 : 30), still = !ground || this.fresh;
    if (moving && !this.moving) { // the trailing foot leaves first
      const back = l => (l.x - s.x) * wx + (l.z - s.z) * wz;
      this.phase = back(legs[0]) < back(legs[1]) ? duty : (duty + 0.5) % 1;
      for (const l of legs) if (!l.down) this.liftOff(l, 0); // a foot in the air goes on from where it is
    }
    if (!moving && this.moving && ground && this.gait > 0.5) { this.brace = 1; this.braceX = wx; this.braceZ = wz; this.braceFoot = (legs[0].x - legs[1].x) * wx + (legs[0].z - legs[1].z) * wz > 0 ? -1 : 1; } // the front foot takes the weight
    if (!moving && this.moving) for (const l of legs) if (!l.down) this.liftOff(l, 0);
    this.moving = moving;
    if (moving) {
      this.phase = (this.phase + speed * dt / stride) % 1;
      if (s.stride >= 0) { let e = s.stride - this.phase * 2 % 1; e -= Math.round(e); this.phase = (this.phase + e * 0.5 * approach(4, dt) + 1) % 1; } // feet land when the footstep sounds
    }
    this.stance = duty * PI;
    const narrow = 1 - run * 0.55, heading = yaw + (moving ? this.legYaw : 0), pass = moving ? this.dirX * (1 - Math.abs(this.legYaw) / 1.1) * 4 : 0, most = (420 + speed * 2) * dt; // pass: sideways, one foot goes in front of the other and not through it
    const slack = 11 + 13 * clamp(Math.max(-(this.ax * this.vx + this.az * this.vz) / Math.max(speed, 30) / 500, 1.4 - speed / 100), 0, 1); // a foot planted too far ahead is left alone, he comes to it; starting and stopping he leans over the planted foot and does not drag it
    for (const l of legs) {
      const { side } = l, splay = -side * 0.16;
      // Where this foot wants to stand when the body is at rest.
      const rx = side * (5.4 * narrow + duck * 1.2), rz = moving ? side * pass : side > 0 ? 3.4 + duck * 9.5 : -2.6 - duck * 5.5, c = Math.cos(heading), n = Math.sin(heading);
      let tx = s.x + rx * c + rz * n, tz = s.z + rz * c - rx * n;
      if (!moving && this.brace > 0.35 && side === this.braceFoot) { tx += this.braceX * 8; tz += this.braceZ * 8; }
      l.pitch = 0; const ox = l.x, oz = l.z, high = l.lift;
      if (still) { this.plant(l, tx, tz, heading + splay, s.y, ground); if (ground) continue; l.down = true; l.lift = 0; continue; }
      let u = this.phase + (side > 0 ? 0.5 : 0); if (u >= 1) u -= 1;
      if (moving && u < duty) {
        if (!l.down) { l.down = true; l.lift = 0; }
        const t = u / duty, ix = tx + wx * (ahead - t) * contact, iz = tz + wz * (ahead - t) * contact, d = Math.hypot(ix - l.x, iz - l.z);
        if (d > 120) this.plant(l, ix, iz, heading, s.y, true); else if (d > slack && (d > 45 || (ix - l.x) * wx + (iz - l.z) * wz > -0.5 * d)) { const k = Math.min((1 - slack / d) * approach(16, dt), most / d); l.x += (ix - l.x) * k; l.z += (iz - l.z) * k; } // sharp turns only
        l.pitch = t > 0.55 ? -(t - 0.55) * (0.7 + run * 1.0) : 0.26 * run * Math.max(0, 1 - t * 5);
        if (this.backwards) l.pitch *= -0.35;
        l.lift = l.pitch < 0 ? Math.sin(-l.pitch) * TOE : 0;
        continue;
      }
      if (moving) {
        if (l.down) this.liftOff(l, 0);
        const t = (u - duty) / (1 - duty), left = (1 - t) * (1 - duty) * stride / Math.max(speed, 30);
        l.t = Math.max(l.t, t);
        tx += s.vx * left + wx * contact * ahead; tz += s.vz * left + wz * contact * ahead;
        this.swing(l, t, tx, tz, heading + splay * 0.4, s.y, Math.pow(t, 1 - 0.12 * run)); // running, the knee folds and pulls the foot through as soon as it is off
        const far = (l.x - s.x) * wx + (l.z - s.z) * wz - 17; if (far > 0 && run > 0) { l.x -= wx * far * 0.6 * run; l.z -= wz * far * 0.6 * run; } // the shin hangs from a bent knee, it is not thrown out in front
        const go = Math.hypot(l.x - ox, l.z - oz); if (go > most && go < 120) { l.x = ox + (l.x - ox) * most / go; l.z = oz + (l.z - oz) * most / go; } // no leg is quicker than this, however suddenly he turns round
        const arc = Math.sin(PI * Math.pow(t, 0.8 + run * 0.08)); // the heel comes up behind, then the knee carries the foot through
        l.lift = arc * (2.6 + run * (this.backwards ? 6 : 11.5)) * (1 - duck * 0.35) + (1 - t) * (0.7 + run) * TOE * 0.4;
        l.pitch = this.backwards ? arc * 0.25 : -1.0 * run * Math.sin(PI * Math.min(1, t * 1.3)) * (t < 0.77 ? 1 : 0) - (0.32 + 0.42 * run) * Math.max(0, 1 - t * 4) + 0.26 * run * t * t;
        continue;
      }
      if (l.down) l.lift = 0;
      // Standing: finish the step in progress, then correct one foot at a time when it has drifted off.
      const other = legs[side > 0 ? 0 : 1], off = Math.hypot(tx - l.x, tz - l.z), twist = Math.abs(angleDelta(heading + splay - l.yaw));
      if (off > 120) { this.plant(l, tx, tz, heading + splay, s.y, true); continue; }
      if (l.down && other.down && (off > 5.2 || twist > 0.62)) this.liftOff(l, 0);
      if (!l.down) {
        l.t = Math.min(1, l.t + dt / STEP_TIME);
        this.swing(l, l.t, tx, tz, heading + splay, s.y);
        l.lift = Math.max(Math.sin(PI * l.t) * Math.min(3, 1 + off * 0.12), l.t < 1 ? high - 90 * dt : 0); l.pitch = -0.25 * Math.sin(PI * l.t) * (1 - l.t);
        if (l.t >= 1) { l.down = true; l.lift = 0; l.pitch = 0; }
      }
      if (side > 0 && duck > 0.02) { const up = 0.85 * duck + 0.3 * this.kneel; l.pitch -= up; l.lift += Math.sin(up) * TOE; } // rear heel up when kneeling
    }
    this.fresh = false;
  }
  height(x, y, z) { if (!this.groundAt) return y; const h = this.groundAt(x, y + 2, z); return Number.isFinite(h) && Math.abs(h - y) < 19 ? h : y; }
  plant(l, x, z, yaw, y, sample) { l.x = x; l.z = z; l.yaw = yaw; l.y = sample ? this.height(x, y, z) : y; l.floor = l.y; l.down = true; l.lift = 0; l.t = 0; }
  liftOff(l, t) { l.down = false; l.t = t; l.fromX = l.x; l.fromY = l.y; l.fromZ = l.z; l.fromYaw = l.yaw; l.asked = false; }
  swing(l, t, x, z, yaw, y, reach = t) {
    if (!l.asked || (l.asked === 1 && t > 0.6)) { l.asked = l.asked ? 2 : 1; l.floor = this.height(x, y, z); } // two ground probes per step
    const k = smooth(reach); l.x = l.fromX + (x - l.fromX) * k; l.z = l.fromZ + (z - l.fromZ) * k; l.yaw = l.fromYaw + angleDelta(yaw - l.fromYaw) * k;
    l.y = l.fromY + (l.floor - l.fromY) * smooth(clamp(t * 1.4, 0, 1));
  }

  /** Pelvis, spine, neck and head. */
  updateBody(dt, s, run, pitch) {
    const { p, q, legs, gait, duck, airborne: air, grip } = this, step = this.phase * 2 * PI + PI, mid = step - this.stance, sway = Math.sin(step) * gait, along = -this.dirZ; // along: 1 running forwards, -1 backwards, 0 sideways
    const leanX = this.leanX.step(dt, clamp(this.vz / 250, -1, 1) * 0.23 + clamp(this.az / 1800, -1, 1) * 0.3), leanZ = this.leanZ.step(dt, clamp(this.vx / 250, -1, 1) * -0.05 + clamp(this.ax / 1800, -1, 1) * -0.24);
    const land = Math.max(-1.5, this.land.step(dt)), breathe = (Math.sin(this.lungs) + 0.18 * Math.sin(this.lungs * 2 + 1)) * (0.75 + this.effort * 1.9 + this.hurt * 0.5), shift = Math.sin(this.clock * 0.43) * (1 - gait) * (1 - duck);
    // Slowing down sinks the hips; a hurt leg dips under the weight and is hurried off.
    const pace = Math.hypot(this.vx, this.vz), slow = pace > 40 ? clamp(-(this.ax * this.vx + this.az * this.vz) / pace / 1200, 0, 1) : this.brace * 0.5, sit = this.brake.step(dt, air > 0.5 ? 0 : slow * 5);
    const favour = this.limp * gait * Math.max(0, Math.sin(step) * this.limpSide), hunch = this.hurt * 0.11 * (1 - duck * 0.6) + this.effort * 0.05 * (1 - gait);
    const fx = this.flinchX.step(dt), fz = this.flinchZ.step(dt), ft = this.flinchTwist.step(dt), fold = this.fold.step(dt), buckle = this.buckle.step(dt), nx = this.nodX.step(dt), nz = this.nodZ.step(dt), push = this.push.step(dt), pushX = this.pushX.step(dt);
    // The hips follow the lower foot over steps and slopes, sink with speed and absorb landings.
    const low = clamp(Math.min(legs[0].y, legs[1].y) - s.y, -15, 0), sink = this.drop.step(dt, air > 0.5 ? 0 : low);
    // Walking, he vaults over the planted leg and is highest there. Running, he sinks onto it and is highest in the air.
    const bounce = Math.cos(mid * 2) * (0.55 - 2 * smooth(run)) * gait;
    const hipY = HIP - DUCK_DROP * duck - run * 1.5 - land - Math.max(0, buckle) - sit - favour * 3.2 - this.hurt * 0.8 + bounce + sink + air * 0.8;
    const lean = leanX + pitch * 0.22 - duck * 0.2 - 0.06 - air * 0.05 - fold * 0.9 - hunch * 0.5 + fx - Math.max(0, land) * 0.035;
    p[PELVIS].set(sway * 0.9 * (1 - run * 0.4) + shift * 0.9 + pushX, hipY, duck * 1.6 - lean * 6 - run * 1.2 + push);
    euler(this.pelvisR, lean * 0.45 - duck * 0.12, this.legYaw * 0.75 + grip.blade * 0.25 * (1 - gait) + Math.cos(step) * (0.05 * gait + 0.11 * run) * along, leanZ * 0.6 + Math.sin(step) * 0.07 * gait * (1 - run * 0.3) + shift * 0.03);
    q[PELVIS].copy(this.pelvisR).multiply(BIND_Q[PELVIS]);
    euler(this.chestR, lean - hunch + breathe * 0.012, grip.blade + this.legYaw * 0.12 - Math.cos(step) * (0.025 * gait + 0.07 * run) * along + ft, leanZ - Math.sin(step) * 0.035 * gait - shift * 0.035 + fz - favour * 0.12 * this.limpSide);
    _q.slerpQuaternions(this.pelvisR, this.chestR, 0.5);
    this.fk(SPINE, _q); this.fk(CHEST, this.chestR);
    // The head holds its line on the target while the body moves underneath it.
    euler(this.headR, pitch * 0.86 - 0.05 + nx, this.headYaw - grip.cheek * 0.6, -grip.cheek * (1 - this.reload) + nz);
    _q.slerpQuaternions(this.chestR, this.headR, 0.55);
    this.fk(NECK, _q); this.fk(HEAD, this.headR);
    this.breath = breathe;
  }
  /** Places a torso bone whose rotation away from the bind pose is r. */
  fk(i, r) { const o = PARENT[i]; this.p[i].copy(LOCAL_P[i]).applyQuaternion(this.q[o]).add(this.p[o]); this.q[i].copy(r).multiply(BIND_Q[i]); }

  solveLegs() {
    const { p, q } = this, yaw = this.root.rotation.y, sin = Math.sin(yaw), cos = Math.cos(yaw), { x: X, y: Y, z: Z } = this.root.position, air = this.airborne;
    for (const l of this.legs) {
      const dx = l.x - X, dz = l.z - Z, turn = angleDelta(l.yaw - yaw), f = l.foot.set(dx * cos - dz * sin, l.y - Y + ANKLE + l.lift, dx * sin + dz * cos);
      let pitch = l.pitch, heading = turn;
      if (air > 0.005) { // knees up, one leg leading, reaching down before the landing
        const lead = l.side > 0, stretch = clamp(-this.fallSpeed / 500, 0, 1), c = Math.cos(this.legYaw), n = Math.sin(this.legYaw), ax = l.side * 4.6, az = lead ? 7 - stretch * 4 : -5 + stretch * 3, ay = (lead ? 9 : 6) * (1 - stretch * 0.6) + this.duck * 4;
        _a.set(ax * c + az * n, ay + ANKLE - 1, az * c - ax * n); f.lerp(_a, air); pitch += ((lead ? -0.7 : -0.3) * (1 - stretch * 0.7) - pitch) * air; heading += angleDelta(this.legYaw - heading) * air;
      }
      p[l.hip].copy(LOCAL_P[l.hip]).applyQuaternion(q[PELVIS]).add(p[PELVIS]);
      const max = (THIGH + SHIN) * 0.995; let d = f.distanceTo(p[l.hip]);
      if (d > max && l.down && pitch <= 0) { const need = clamp(d - max, 0, 3); f.y += need; pitch = Math.min(pitch, -Math.asin(clamp(need / TOE, 0, 0.8))); d = f.distanceTo(p[l.hip]); } // heel lifts before the leg overextends
      if (d > max) f.sub(p[l.hip]).multiplyScalar(max / d).add(p[l.hip]);
      const kneel = l.side > 0 ? this.kneel : 0, out = l.side * (0.14 + this.duck * (l.side > 0 ? 0.25 : 0.12)), h = heading * 0.6 + this.legYaw * 0.4;
      _c.set(-Math.sin(h) + Math.cos(h) * out, l.side > 0 ? -this.duck * 0.5 - kneel * 2.4 : 0.1, -Math.cos(h) - Math.sin(h) * out);
      this.bend(l.hip, l.shin, f, THIGH, SHIN, _c, -1);
      p[l.ankle].copy(f); euler(q[l.ankle], pitch, heading, 0); q[l.ankle].multiply(BIND_Q[l.ankle]);
    }
  }

  /** Two-bone solve from p[a] to `end`, bending towards pole. sign: which way the bones' Z faces relative to the pole. */
  bend(a, b, end, l1, l2, pole, sign) {
    const { p, q } = this, o = p[a];
    _a.subVectors(end, o); const d = clamp(_a.length(), Math.abs(l1 - l2) + 0.1, (l1 + l2) * 0.999); _a.normalize();
    const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    _b.copy(pole).addScaledVector(_a, -pole.dot(_a)).normalize();
    p[b].copy(o).addScaledVector(_a, along).addScaledVector(_b, h);
    this.basis(q[a], _y.subVectors(o, p[b]), _b, sign); this.basis(q[b], _y.subVectors(p[b], end), _b, sign);
  }
  /** Rotation with +Y along y and +Z as close as possible to sign * front. */
  basis(out, y, front, sign) { y.normalize(); _z.copy(front).multiplyScalar(sign).addScaledVector(y, -sign * front.dot(y)).normalize(); _x.crossVectors(y, _z); out.setFromRotationMatrix(_m.makeBasis(_x, y, _z)); }

  /** Weapon placement on the shoulder line, then both arms onto it. */
  updateArms(dt, s) {
    const { grip, aimQ, line, gunP, gunQ, arms, p } = this, pitch = clamp(s.pitch, -1.5, 1.5);
    this.reload += ((s.reloading ? 1 : 0) - this.reload) * approach(9, dt);
    this.reloadClock = s.reloading ? this.reloadClock + dt : 0;
    this.swap = Math.max(0, this.swap - dt * 3); this.strike = Math.max(0, this.strike - dt * 2.6);
    const back = this.kick.step(dt), rise = this.rise.step(dt), dip = smooth(this.swap), hit = this.strike > 0 ? Math.sin((1 - this.strike) * PI) : 0, step = this.phase * 2 * PI + PI, run = this.gait;
    line.copy(SHOULDERS).applyQuaternion(this.chestR).add(p[CHEST]); // moves with the chest but aims on its own
    line.y += this.breath * 0.14;
    const nade = isNade(this.weapon);
    euler(aimQ, pitch + rise + this.reload * 0.2 - dip * 0.5 + Math.cos(step * 2) * 0.012 * run + this.breath * (0.004 + this.effort * 0.004) - this.rest * (this.hurt * 0.2 + this.effort * 0.07) * (1 - this.reload), Math.sin(step) * 0.028 * run + Math.sin(this.clock * 0.9) * 0.004 + this.reload * 0.14 + this.flinchTwist.x * 0.5 + this.headYaw * -0.15, this.reload * -0.16 + this.leanZ.x * 0.5);
    gunP.copy(grip.gun); gunP.z += back; gunP.y -= dip * 2 + this.rest * (this.hurt * 1.6 + this.effort * 0.5) + this.reload * 1.2 + this.duck * 0.4;
    if (hit) { if (nade) { gunP.y += hit * 9; gunP.z += Math.sin((1 - this.strike) * PI * 2) * 9; } else { gunP.x -= hit * 6; gunP.y += hit * 3; gunP.z -= hit * 7; } }
    gunP.applyQuaternion(aimQ).add(line); gunQ.copy(aimQ).multiply(grip.tilt);
    if (hit && !nade) gunQ.multiply(euler(_q, -hit * 0.4, hit * 0.8, 0));

    const right = arms[1], left = arms[0];
    right.p.copy(grip.right.p).applyQuaternion(gunQ).add(gunP); right.q.copy(gunQ).multiply(grip.right.q); right.fingers = grip.right.fingers; right.free = false;
    if (grip.left) { this.supportHand(left); left.free = false; } else { // empty hand hangs forward and swings with the step
      _a.set(-9.6, -15.5 - this.duck * 1.5, -6.5 + Math.sin(step) * 5 * run).applyQuaternion(euler(_q, this.leanX.x, 0, 0)); left.p.copy(line).add(_a); left.free = true; left.fingers = fingers('slack', 0);
    }
    this.solveArm(0, left); this.solveArm(1, right);
  }
  /** Left hand: on the fore-end, or going magazine, pouch, magazine, charging handle and back while reloading. */
  supportHand(out) {
    const { grip, gunP, gunQ, chestR, p } = this, t = this.reloadClock;
    let a = grip.left, b = grip.left, k = 0, pouch = 0;
    if (t > 0 && grip.shells) { // one after the other from the pouch into the port
      if (t < 0.25) { b = grip.mag; k = smooth(t / 0.25); } else { a = b = grip.mag; pouch = 0.5 - 0.5 * Math.cos((t - 0.45) / grip.shells * 2 * PI); }
    } else if (t > 0 && grip.mag) {
      if (t < 0.22) { b = grip.mag; k = smooth(t / 0.22); } else if (t < 0.95) { a = b = grip.mag; pouch = smooth(clamp((t - 0.24) / 0.3, 0, 1)) - smooth(clamp((t - 0.62) / 0.3, 0, 1)); }
      else if (t < 1.3) { a = grip.mag; b = grip.rack || grip.left; k = smooth(clamp((t - 1.02) / 0.22, 0, 1)); } else if (t < 1.65) { a = grip.rack || grip.left; k = smooth((t - 1.3) / 0.35); }
    }
    out.p.lerpVectors(a.p, b.p, k).applyQuaternion(gunQ).add(gunP); out.q.slerpQuaternions(a.q, b.q, k).premultiply(gunQ); out.fingers = k < 0.5 ? a.fingers : b.fingers;
    if (pouch) { _a.set(-2.6, -0.5, -9).applyQuaternion(chestR).add(p[CHEST]); out.p.lerp(_a, pouch); }
  }
  solveArm(n, goal) {
    const { p, q } = this, a = ARMS[n], chest = this.chestR;
    // The collar bone rolls towards the hand, more so when the arm is stretched.
    p[a.clav].copy(LOCAL_P[a.clav]).applyQuaternion(q[CHEST]).add(p[CHEST]); p[a.clav].y += this.breath * (0.13 + this.effort * 0.12); // shoulders rise with the breath
    _a.copy(LOCAL_P[a.upper]).applyQuaternion(_q.copy(chest).multiply(BIND_Q[a.clav])); _b.subVectors(goal.p, p[a.clav]);
    const far = clamp((_b.length() - 19) / 9, 0, 1); _r.setFromUnitVectors(_a.normalize(), _b.normalize()); _q.identity().slerp(_r, 0.1 + far * 0.3);
    q[a.clav].copy(_q).multiply(chest).multiply(BIND_Q[a.clav]);
    p[a.upper].copy(LOCAL_P[a.upper]).applyQuaternion(q[a.clav]).add(p[a.clav]);
    const max = (UPPER + FORE) * 0.995, d = goal.p.distanceTo(p[a.upper]);
    if (d > max) goal.p.sub(p[a.upper]).multiplyScalar(max / d).add(p[a.upper]);
    _c.copy(POLES[n]).applyQuaternion(chest);
    this.bend(a.upper, a.fore, goal.p, UPPER, FORE, _c, 1);
    if (goal.free) q[a.hand].copy(q[a.fore]).multiply(LOCAL_Q[a.hand]); else q[a.hand].copy(goal.q);
    p[a.hand].copy(goal.p);
    // Forearm twist: half of the hand's roll about the forearm.
    _q.copy(q[a.fore]).invert().multiply(q[a.hand]).multiply(a.rel); const l = Math.hypot(_q.y, _q.w) || 1; _q.set(0, _q.y / l, 0, _q.w / l); if (_q.w < 0) { _q.y = -_q.y; _q.w = -_q.w; }
    p[a.twist].copy(LOCAL_P[a.twist]).applyQuaternion(q[a.fore]).add(p[a.fore]);
    q[a.twist].copy(q[a.fore]).multiply(_r.identity().slerp(_q, 0.6)).multiply(LOCAL_Q[a.twist]);
    for (let k = 0; k < 6; k++) { const f = a.fingers[k], o = PARENT[f]; p[f].copy(LOCAL_P[f]).applyQuaternion(q[o]).add(p[o]); q[f].copy(q[o]).multiply(goal.fingers[k]); }
  }

  /** Model space to world space, bones and weapon. */
  commit() {
    const { root, all, p, q, gun } = this;
    root.updateMatrix(); root.updateWorldMatrix(true, false);
    root.matrixWorld.decompose(_a, _r, _b);
    for (let i = 0; i < N; i++) { const b = all[i]; b.position.copy(p[i]).applyQuaternion(_r).add(_a); b.quaternion.copy(_r).multiply(q[i]); b.matrixWorld.compose(b.position, b.quaternion, ONE); }
    gun.position.copy(this.gunP); gun.quaternion.copy(this.gunQ); gun.matrix.compose(gun.position, gun.quaternion, ONE); gun.matrixWorld.multiplyMatrices(root.matrixWorld, gun.matrix);
    this.chooseLod(root.position);
  }

  /** Fallback without physics: knees buckle, the body topples like a falling rod, bounces once and settles. */
  updateDeath(dt) {
    const f = this.fall, { root, p, q } = this;
    f.time += dt; this.shimmer(0);
    const t = f.time * f.rate, u = clamp(t / 0.62, 0, 1), side = f.side; // side 1 falls on the face, -1 on the back
    let tip = u * u * (0.35 + 0.65 * u); if (t > 0.62) { const b = t - 0.62; tip = 1 - 0.05 * Math.abs(Math.sin(b * 13)) * Math.exp(-b * 8); }
    const turned = smooth(clamp(t / 0.5, 0, 1)), settle = smooth(clamp((t - 0.1) / 0.6, 0, 1)), buckle = Math.sin(PI * clamp(t / 0.7, 0, 1)) * (f.head ? 0.4 : 1);
    root.rotation.y += f.turn * (turned - f.turned); f.turned = turned;
    this.duck *= Math.exp(-dt * 5); this.airborne = 0; this.gait = 0; this.legYaw *= Math.exp(-dt * 6); this.breath = 0;
    p[PELVIS].set(0, HIP - buckle * 9 - this.duck * DUCK_DROP, side * buckle * 3);
    euler(this.pelvisR, 0, 0, 0); euler(this.chestR, -side * buckle * 0.35, this.grip.blade * (1 - settle), settle * 0.1); euler(this.headR, settle * 0.3 * side - (f.head ? Math.exp(-t * 5) * Math.sin(Math.min(t * 14, PI)) * 0.8 * side : 0), settle * 0.6, 0);
    q[PELVIS].copy(this.pelvisR).multiply(BIND_Q[PELVIS]); this.fk(SPINE, _q.slerpQuaternions(this.pelvisR, this.chestR, 0.5)); this.fk(CHEST, this.chestR); this.fk(NECK, _q.slerpQuaternions(this.chestR, this.headR, 0.5)); this.fk(HEAD, this.headR);
    const yaw = root.rotation.y, sin = Math.sin(yaw), cos = Math.cos(yaw);
    for (const l of this.legs) { const x = l.side * (4.6 + settle * (l.side > 0 ? 5 : 2)), z = l.side * 2 * (1 - settle) + settle * (l.side > 0 ? -side * 4 : 0); l.x = root.position.x + x * cos + z * sin; l.z = root.position.z + z * cos - x * sin; l.y = root.position.y; l.lift = settle * (l.side > 0 ? 5 : 0.5); l.pitch = -settle * 0.7; l.yaw = yaw - l.side * settle * 0.5; l.down = false; }
    this.solveLegs();
    this.line.copy(SHOULDERS).applyQuaternion(this.chestR).add(p[CHEST]);
    euler(this.aimQ, (side > 0 ? 0.9 : -0.9) * settle, -0.4 * settle, 0); this.gunP.copy(this.grip.gun).applyQuaternion(this.aimQ).add(this.line); this.gunQ.copy(this.aimQ).multiply(this.grip.tilt);
    const [left, right] = this.arms;
    right.p.copy(this.grip.right.p).applyQuaternion(this.gunQ).add(this.gunP); right.q.copy(this.gunQ).multiply(this.grip.right.q); right.fingers = this.grip.right.fingers; right.free = false;
    left.p.set(-9 - settle * 9, -14 + settle * 10, -6 + settle * 3).add(this.line); left.fingers = fingers('slack', 0); left.free = true;
    this.solveArm(0, left); this.solveArm(1, right);
    // Topple everything about the feet; the lift keeps chest or pack on the ground.
    _q.setFromAxisAngle(_x.set(1, 0, 0), -side * tip * (PI / 2 - 0.03)); const lift = (side > 0 ? 7 : 8) * tip;
    for (let i = 0; i < N; i++) { p[i].applyQuaternion(_q); p[i].y += lift; q[i].premultiply(_q); }
    this.gunP.applyQuaternion(_q); this.gunP.y += lift; this.gunQ.premultiply(_q);
    this.commit();
  }

  /** Both ends of every hit capsule in player space, for hitbox.js. Valid after update(). */
  hull(out = new Float64Array(HULL)) {
    for (let i = 0, o = 0; i < CAPSULES.length; i++) for (let e = 1; e < 3; e++, o += 3) { const c = CAPSULES[i], b = ID[c[0]], v = c[e]; _a.set(v[0], v[1], v[2]).applyQuaternion(this.q[b]).add(this.p[b]); out[o] = _a.x; out[o + 1] = _a.y; out[o + 2] = _a.z; }
    return out;
  }

  /** Valid after update(). */
  muzzleWorld(out) { return out.copy(this.grip.muzzle).applyMatrix4(this.gun.matrixWorld); }

  /** Geometry is shared between players, so only the scene link and the bone texture are dropped. */
  dispose() { this.root.removeFromParent(); this.mesh.skeleton.dispose(); }
}
