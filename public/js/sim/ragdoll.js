// People who stop holding themselves up. Each body part is a rigid body, each joint has the range a living joint has,
// and for the first moments the muscles still pull: legs give first, then the trunk, then the arms. That order, together
// with real weight, is what makes a fall read as a person collapsing instead of a doll being dropped.
import { M, IN, H, RAD, GROUP, clamp, smooth, qmul, qconj, qrot, qaxis } from './common.js';

// Range of each joint in degrees about x (bend), y (twist) and z (sideways), relative to standing straight with the arms
// hanging. x to the right, y up, z to the back. Right side listed, the left mirrors y and z. `give` is when the muscles let
// go (s), `fold` where the joint wants to go on the way down, `hold` how hard it is held at first, `slack` the flesh and
// tendon that never stops resisting motion.
const JOINT = {
  spine: { x: [-22, 10], y: [-12, 12], z: [-11, 11], give: .30, fold: [-12, 0, 0], hold: 260, slack: 9 },
  chest: { x: [-26, 12], y: [-16, 16], z: [-13, 13], give: .32, fold: [-14, 0, 0], hold: 260, slack: 9 },
  head: { x: [-48, 40], y: [-62, 62], z: [-34, 34], give: .22, fold: [-24, 0, 0], hold: 150, slack: 7 },
  upperArm: { x: [-42, 118], y: [-52, 52], z: [-16, 84], give: .13, fold: [8, 0, 6], hold: 70, slack: 2, pull: 60 },
  foreArm: { x: [3, 142], y: [-70, 70], z: [-6, 6], give: .17, fold: [38, 0, 0], hold: 70, slack: 1.3, pull: 45 },
  hand: { x: [-60, 60], y: [-15, 15], z: [-20, 25], give: .15, fold: null, hold: 60, slack: 4 },
  thigh: { x: [-16, 112], y: [-32, 32], z: [-18, 42], give: .16, fold: [42, 0, 6], hold: 170, slack: 2.8 },
  shin: { x: [-138, -2], y: [-6, 6], z: [-4, 4], give: .13, fold: [-88, 0, 0], hold: 170, slack: 1.6 },
  foot: { x: [-42, 22], y: [-12, 12], z: [-14, 14], give: .14, fold: null, hold: 80, slack: 5 },
};
const LIVE = { torso: .62, limb: .5 };                    // cloth and webbing on stone, times the ground's own friction
const ZONE = [['head'], ['chest', 'spine'], ['pelvis', 'spine'], ['thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR']];
// How a wound takes a body down, by zone. Speeds along the shot in m/s at power 1; `stand` is how long (s) the legs still
// carry him, `legs` and `rest` stretch the time the muscles take to let go after that.
// Head: it snaps away on a neck gone slack, the shoulders are dragged after it and the legs go last. Chest: knocked back a step, then the knees go. Stomach: folds over it. Leg: swept.
const FALL = [
  { head: 3.6, chest: 2.1, pelvis: .35, stand: .14, legs: 1.5, rest: .5, whip: 4 }, { head: .5, chest: 1.7, pelvis: .75, stand: .2, legs: 1.7, rest: 1.1 },
  { head: -.5, chest: -.1, pelvis: 1.5, stand: .1, legs: 1.3, rest: .7 }, { head: -.3, chest: -.15, pelvis: .35, stand: .08, legs: 1, rest: 1.3 },
];
const WHIP = .16;                                        // s a neck stays slack after a round to the head
const LOAD = 30;                                         // legs that carry a man are held this much harder than the ones of a man in the air
const ROUND = 7;                                         // kg m/s a power 1 rifle round leaves in a body. The real thing is 4 to 6

const tidy = name => name.replace(/[LR]$/, ''), isLeft = name => name.endsWith('L');
const angles = q => { const s = q.w < 0 ? -2 : 2; return [s * Math.asin(clamp(q.x, -1, 1)), s * Math.asin(clamp(q.y, -1, 1)), s * Math.asin(clamp(q.z, -1, 1))]; }; // how Rapier measures them
const nearestOn = (part, x, y, z) => { const p = part.cols[0].projectPoint({ x: x * M, y: y * M, z: z * M }, true); return p.point; };

export class Ragdoll {
  constructor(sim, model, o) {
    const { RAPIER: R, world } = sim; this.sim = sim; this.model = model; this.parts = []; this.by = {}; this.t = 0; this.quiet = 0; this.asleep = false; this.settling = 1; this.thuds = 0; this.thudAt = -1; this.blastBorn = !!o.blast;
    model.setRagdoll?.(true); model.root.updateMatrixWorld(true);
    const v = { x: (o.vx || 0) * M, y: (o.vy || 0) * M, z: (o.vz || 0) * M }, THREE = sim.THREE, pos = new THREE.Vector3(), rot = new THREE.Quaternion(), scale = new THREE.Vector3();
    // ---- where everything is at the moment of death
    for (const d of model.ragdollParts) {
      model.bones[d.bone].matrixWorld.decompose(pos, rot, scale);
      const capsule = d.shape === 'capsule', half = capsule ? [d.radius, d.halfLen + d.radius, d.radius] : d.half, name = d.bone, kind = tidy(name);
      const part = { name, kind, d, doll: this, parent: d.parent ? this.by[d.parent] : null, p: { x: pos.x * M, y: pos.y * M, z: pos.z * M }, q: { x: rot.x, y: rot.y, z: rot.z, w: rot.w }, half, limb: /Arm|hand|thigh|shin|foot/.test(kind), ghost: false };
      this.parts.push(part); this.by[name] = part;
    }
    this.clearWalls();
    // ---- bodies
    const torso = this.by.chest || this.parts[0];
    for (const part of this.parts) {
      const { d, half } = part, off = { x: d.offset[0] * M, y: d.offset[1] * M, z: d.offset[2] * M }, m = d.mass, [a, b, c] = half.map(h => h * 2 * M);
      // Thin limbs are given somewhat more inertia than they have: clothes, boots and the solver both ask for it.
      const long = Math.max(b * b + c * c, a * a + c * c, a * a + b * b), I = [b * b + c * c, a * a + c * c, a * a + b * b].map(k => m / 12 * Math.max(k, long * .34) * 1.45);
      const desc = R.RigidBodyDesc.dynamic().setTranslation(part.p.x, part.p.y, part.p.z).setRotation(part.q).setLinvel(v.x, v.y, v.z).setLinearDamping(.05).setAngularDamping(.6)
        .setAdditionalMassProperties(m, off, { x: I[0], y: I[1], z: I[2] }, { x: 0, y: 0, z: 0, w: 1 }).setAdditionalSolverIterations(4).setSoftCcdPrediction(.12);
      const body = part.body = world.createRigidBody(desc);
      const shape = d.shape === 'capsule' ? R.ColliderDesc.capsule(d.halfLen * M, d.radius * M) : R.ColliderDesc.roundCuboid(...half.map(h => Math.max(.004, h * M - .012)), .012);
      const col = world.createCollider(shape.setTranslation(off.x, off.y, off.z).setDensity(0).setFriction(part.limb ? LIVE.limb : LIVE.torso).setRestitution(0).setFrictionCombineRule(R.CoefficientCombineRule.Average).setCollisionGroups(part.ghost ? GROUP.ghost : part.limb ? GROUP.limb : GROUP.body), body);
      part.cols = [col]; part.rec = sim.track(body, 'body', { part, cols: [col] });
    }
    for (const p of this.parts) p.body.recomputeMassPropertiesFromColliders(); // otherwise the first blow would meet a body without mass
    // ---- joints
    for (const part of this.parts) if (part.parent) this.connect(R, world, part);
    this.strike(o, torso);
  }

  /** Arms that reach through a wall when their owner dies against it are folded down to his side first. */
  clearWalls() {
    const { sim, by } = this, chest = by.chest || this.parts[0], w = sim.level;
    const mid = p => qrot(p.q, { x: p.d.offset[0] * M, y: p.d.offset[1] * M, z: p.d.offset[2] * M });
    const blocked = p => { const c = mid(p), x = (p.p.x + c.x) * IN, y = (p.p.y + c.y) * IN, z = (p.p.z + c.z) * IN, tip = qrot(p.q, { x: 0, y: -p.half[1] * M, z: 0 }); return !w.clear(chest.p.x * IN, y, chest.p.z * IN, x, y, z) || w.solidAt(x + tip.x * IN, y + tip.y * IN, z + tip.z * IN); };
    for (const s of ['L', 'R']) {
      const chain = ['upperArm' + s, 'foreArm' + s, 'hand' + s].map(n => by[n]).filter(Boolean); if (!chain.length) continue;
      const root = { ...chain[0].p }, right = qrot(chest.q, { x: 1, y: 0, z: 0 });
      for (let k = 0; k < 5 && chain.some(blocked); k++) { const r = qaxis(right.x, right.y, right.z, -22 * RAD); for (const p of chain) { const rel = qrot(r, { x: p.p.x - root.x, y: p.p.y - root.y, z: p.p.z - root.z }); p.p = { x: root.x + rel.x, y: root.y + rel.y, z: root.z + rel.z }; p.q = qmul(r, p.q); } }
      for (const p of chain) p.ghost = blocked(p);
    }
  }

  connect(R, world, part) {
    const { parent } = part, spec = JOINT[part.kind] || JOINT.hand, own = part.d.limits, inv = qconj(parent.q);
    const a = qrot(inv, { x: part.p.x - parent.p.x, y: part.p.y - parent.p.y, z: part.p.z - parent.p.z }), rel = angles(qmul(inv, part.q));
    const joint = part.joint = world.createImpulseJoint(R.JointData.generic(a, { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 7), parent.body, part.body, true); joint.setContactsEnabled(false);
    const flip = isLeft(part.name) ? -1 : 1, range = (k, deg) => (flip < 0 && k ? [-deg[1], -deg[0]] : deg);
    part.anchor = a; part.raw = joint.rawSet; part.start = rel; part.spec = spec; part.tight = 0; part.loose = part.limits = null;
    const lim = part.limits = ['x', 'y', 'z'].map((n, k) => { const r = own?.[n]; return Array.isArray(r) ? r.slice() : range(k, spec[n]).map(d => d * RAD); });
    // A pose the animation reached may lie outside the range. Start from there and close in, instead of snapping.
    this.loosen(part, rel);
    part.fold = spec.fold ? spec.fold.map((d, k) => (k ? d * flip : d) * RAD) : rel;
    const leg = /thigh|shin/.test(part.kind); part.wild = leg ? .55 + Math.random() * 1.1 : .75 + Math.random() * .5; // no two people let go alike, nor their two legs
    if (leg && spec.fold) part.fold = part.fold.map(a => a * (.6 + Math.random() * .75));
  }

  /** Widens a joint's limits to take in the angles it is at now. close() then narrows them again. */
  loosen(p, rel) {
    p.loose = p.limits.map(([lo, hi], k) => [Math.min(lo, rel[k] - .02), Math.max(hi, rel[k] + .02)]); p.since = this.t;
    p.closing = p.loose.some((r, k) => r[0] < p.limits[k][0] || r[1] > p.limits[k][1]);
    for (let k = 0; k < 3; k++) p.raw.jointSetLimits(p.joint.handle, 3 + k, p.loose[k][0], p.loose[k][1]);
  }
  close(p, t) {
    const f = smooth((t - p.since) / .4); if (f >= 1) p.closing = false;
    for (let a = 0; a < 3; a++) p.raw.jointSetLimits(p.joint.handle, 3 + a, p.loose[a][0] + (p.limits[a][0] - p.loose[a][0]) * f, p.loose[a][1] + (p.limits[a][1] - p.loose[a][1]) * f);
  }

  /** The killing blow. */
  strike(o, torso) {
    const { by, parts } = this, { dx = 0, dy = 0, dz = 0, part: zone = 1, blast } = o, power = o.power ?? 1, rnd = () => Math.random() - .5;
    const fall = FALL[zone] || FALL[1]; this.limp = blast ? .4 : fall.rest; this.legs = blast ? .4 : fall.legs; this.stand = blast ? 0 : fall.stand / Math.max(1, power); this.weak = null; this.whip = !blast && fall.whip ? WHIP : 0;
    if (blast) {
      const k = clamp(power, .2, 1.6), l = Math.hypot(dx, dz) || 1, X = dx / l, Z = dz / l;
      // Thrown as a whole, turning: the trunk catches more of the wave than the feet, which are left behind.
      const o0 = torso.body.worldCom(), w = { x: Z * 2.3 * k + rnd() * 1.2, y: rnd() * 3 * k, z: -X * 2.3 * k + rnd() * 1.2 };
      for (const p of parts) {
        const c = p.body.worldCom(), rx = c.x - o0.x, ry = c.y - o0.y, rz = c.z - o0.z, m = p.d.mass, loose = p.limb ? .9 : .25;
        p.body.applyImpulse({ x: (X * 2.9 * k + w.y * rz - w.z * ry + rnd() * loose) * m, y: (1.75 * k + w.z * rx - w.x * rz + rnd() * loose) * m, z: (Z * 2.9 * k + w.x * ry - w.y * rx + rnd() * loose) * m }, true);
      }
      return;
    }
    // the part nearest the wound
    let hit = null, best = 1e9; const has = Number.isFinite(o.x) && Number.isFinite(o.y) && Number.isFinite(o.z);
    for (const n of ZONE[zone] || ZONE[1]) { const p = by[n]; if (!p) continue; const c = p.body.worldCom(), d = has ? Math.hypot(c.x * IN - o.x, c.y * IN - o.y, c.z * IN - o.z) : 0; if (d < best) { best = d; hit = p; } }
    hit ||= torso;
    const J = Math.min(ROUND * power, hit.d.mass * (zone === 0 ? 3.4 : 2.6)), c = hit.body.worldCom(), q = has ? nearestOn(hit, o.x, o.y, o.z) : c;
    hit.body.applyImpulseAtPoint({ x: dx * J, y: dy * J, z: dz * J }, { x: c.x + (q.x - c.x) * .6, y: c.y + (q.y - c.y) * .6, z: c.z + (q.z - c.z) * .6 }, true);
    // What moves people is mostly their own recoil from the wound; heavier rounds only add to it.
    const force = .7 + .3 * Math.min(power, 2.4) + .2 * clamp(power - 1.2, 0, 1.2);
    for (const p of parts) if (!p.limb) { const k = p.d.mass * force * (fall[p.kind] ?? fall.chest); p.body.applyImpulse({ x: dx * k + rnd() * p.d.mass * .22, y: 0, z: dz * k + rnd() * p.d.mass * .22 }, true); }
    if (this.whip && by.head) { // the head turns about the neck, away from the shot, faster than anything else moves
      const w = by.head.body.angvel(), k = fall.whip * force; by.head.body.setAngvel({ x: w.x + dz * k, y: w.y + rnd() * 5, z: w.z - dx * k }, true); by.head.fold = by.head.start;
    }
    if (zone === 3) this.weak = hit.name.slice(-1);      // that leg goes at once, the other tries for a moment
  }

  /** Before each physics step: fading muscles, closing limits, and a gentle hand on the brake once he is down. */
  control() {
    if (this.asleep) return; const t = this.t += H;
    for (const p of this.parts) if (p.joint) { this.untwist(p); if (p.closing && !p.over) this.close(p, t); }
    if (t < 1.1) for (const p of this.parts) {
      if (!p.joint) continue; const s = p.spec, neck = this.whip && p.kind === 'head', left = p.name.slice(-1) === this.weak, leg = p.kind === 'thigh' || p.kind === 'shin' || p.kind === 'foot';
      let give = s.give * p.wild * (leg ? this.legs : this.limp); if (this.weak && leg) give *= left ? .25 : 2; if (this.weak && !leg) give *= 1.3;
      const wait = leg && !left ? this.stand : 0, u = t - wait, held = 1 - smooth(u / give), going = p.fold === p.start ? 0 : smooth(u / give) * (1 - smooth((u - give) / .45)) * (this.limp < .5 ? .6 : 1);
      if (neck) this.slacken(p, t); else if (held > 0 || going > 0 || !p.loosened) {
        const k = s.hold * (leg && !left && this.stand ? LOAD : 1) * held + (s.pull || 22) * going, c = s.slack + Math.sqrt(s.hold * (leg && !left && this.stand ? LOAD : 1)) * 1.1 * held; if (!(held > 0) && !(going > 0)) p.loosened = true;
        const f = held / (held + going * .4 + 1e-4); for (let a = 0; a < 3; a++) p.raw.jointConfigureMotor(p.joint.handle, 3 + a, p.start[a] * f + p.fold[a] * (1 - f), 0, p.over ? 0 : k, c);
      }
      if (p.ghost && ((t * 60 | 0) & 3) === 0) this.unghost(p);
    }
  }

  /** The neck of a man hit in the head: nothing holds it at first, then only the weight of flesh. */
  slacken(p, t) {
    const f = smooth(t / this.whip - .6), c = 4 + p.spec.slack * f; for (let a = 0; a < 3; a++) p.raw.jointConfigureMotor(p.joint.handle, 3 + a, 0, 0, p.over ? 0 : (a ? 45 : 12) * f, c);
  }

  /** Rapier measures a joint by the shorter way round, so its limits swap sides, violently, as a limb passes half a turn.
   *  Before that can happen the limits are lifted and the limb is eased back by hand. They return from where it is by then:
 *  limits it was still outside of would tear the arm off. */
  untwist(p) {
    const a = p.parent.rec.a, b = p.rec.a, rel = qmul({ x: -a[10], y: -a[11], z: -a[12], w: a[13] }, { x: b[10], y: b[11], z: b[12], w: b[13] }), s = rel.w < 0 ? -1 : 1, w = rel.w * s;
    if (!p.over && w < .3) { p.over = true; for (let k = 0; k < 3; k++) p.raw.jointSetLimits(p.joint.handle, 3 + k, -3.14, 3.14); }
    if (!p.over) return; if (w > .46) { p.over = false; this.loosen(p, angles(rel)); return; }
    const back = qrot({ x: a[10], y: a[11], z: a[12], w: a[13] }, rel), v = p.body.angvel(), u = p.parent.body.angvel(), l = Math.hypot(back.x, back.y, back.z) || 1, k = s / l;
    const pace = ((v.x - u.x) * back.x + (v.y - u.y) * back.y + (v.z - u.z) * back.z) * k, add = clamp(-3.5 - pace, -2, 0) * k; if (add) p.body.setAngvel({ x: v.x + back.x * add, y: v.y + back.y * add, z: v.z + back.z * add }, true);
  }

  unghost(p) {
    const c = p.body.worldCom(), o = (this.by.chest || this.parts[0]).body.worldCom(), w = this.sim.level;
    if (w.clear(o.x * IN, o.y * IN, o.z * IN, c.x * IN, c.y * IN, c.z * IN)) { p.ghost = false; p.cols[0].setCollisionGroups(GROUP.limb); }
  }

  /** After each step. */
  settle() {
    if (this.asleep) return; let top = 0, spin = 0, calm = 0;
    for (const p of this.parts) { const r = p.rec, s = Math.hypot(r.vx, r.vy, r.vz); if (r.w > 24) { const w = p.body.angvel(), k = 24 / r.w; p.body.setAngvel({ x: w.x * k, y: w.y * k, z: w.z * k }, true); } if (s > top) top = s; if (r.w > spin) spin = r.w; calm += s; }
    calm /= this.parts.length; const t = this.t;
    // once most of the motion has gone, what is left is only the solver fidgeting: brake harder and harder, then sleep
    const down = clamp((t - 1.2) / 1.1, 0, 1) * clamp(1.4 - calm, 0, 1); if (Math.abs(down - this.brake) > .04 || this.brake === undefined) { this.brake = down; for (const p of this.parts) { p.body.setLinearDamping(.05 + down * 3.2); p.body.setAngularDamping(.6 + down * 4.5); } }
    this.quiet = top < .11 && spin < .7 ? this.quiet + 1 : 0;
    if (this.quiet > 10 || (t > 2.25 && calm < .16 && top < .5) || (t > 3.2 && calm < .5) || t > 9) this.sleep();
  }
  sleep() { this.asleep = true; this.fresh = true; for (const p of this.parts) p.body.sleep(); }
  /** Somebody disturbed him. */
  wake() { if (!this.asleep) return; this.asleep = false; this.t = Math.max(1.1, Math.min(this.t, 1.3)); this.quiet = 0; this.brake = undefined; }

  /** Largest gap between a joint's two halves, inches. */
  stretch() {
    let worst = 0; for (const p of this.parts) if (p.parent) { const a = p.parent.body.translation(), r = qrot(p.parent.body.rotation(), p.anchor), b = p.body.translation(); worst = Math.max(worst, Math.hypot(a.x + r.x - b.x, a.y + r.y - b.y, a.z + r.z - b.z) * IN); } return worst;
  }
  write() { const { model } = this; for (const p of this.parts) { const o = p.rec.out; model.setBoneWorld(p.name, o[0], o[1], o[2], o[3], o[4], o[5], o[6]); } model.commitBones(); }
  free() { for (const p of this.parts) { this.sim.untrack(p.rec); this.sim.world.removeRigidBody(p.body); } this.parts.length = 0; }
}
