// Secondary physics: bodies that fall, clutter that gets knocked about, brass, dropped guns, swinging lamps.
// Purely cosmetic and local to each client; nothing in the game rules reads from it. See ARCHITECTURE.md, phase 2.
import * as THREE from './vendor/three.module.min.js';
import { World as Level } from './physics.js';
import { gunGeometry, gunMerged } from './models/guns.js';
import { MATERIAL as SURFACE } from './models/detail.js';
import { W, WEAPONS, WEAPON_IDS, GUN_IDS, isGun } from './weapons.js';
import { M, IN, H, GROUP, friction, surface, clamp, qmul, qrot, qaxis, qeuler, rng } from './sim/common.js';
import { TYPES, SHELLS, shellOf, buildShards, lampGeometry, gunBoxes } from './sim/shapes.js';
import { Ragdoll } from './sim/ragdoll.js';
import { Shadows } from './sim/shadows.js';

const G = 9.81, MAX_DOLLS = 8, GUNS = 14, MAGS = 10, SETS = 3, MAX_STEPS = 3;
const SHELL_CAP = [30, 6, 26, 10], GUN_MASS = [3.6, 3.1, 6.2, 2.2, 1.9, .9, .35, .4], SHELL_MASS = [.012, .03, .008, .02]; GUN_MASS[W.NOVA] = 3.4; GUN_MASS[W.SCOUT] = 3.8; GUN_MASS[W.GLOCK] = .8; GUN_MASS[W.GALIL] = 3.7;
const AMBIENT = { r: .45, g: .47, b: .5 };               // light the meshes are drawn with; instances scale it to where they lie
const ZERO = { x: 0, y: 0, z: 0 };
const sane = (...v) => v.every(n => Math.abs(n) < 1e5);    // one NaN or absurd number stops the engine for good, some steps later
const rest = () => new Promise(r => setTimeout(r));      // lets a frame through while loading

let ready = null;                                        // the wasm module is unpacked once per page

/** Returns null when WebAssembly is blocked or anything else goes wrong: the game is complete without this. */
export async function createSim(options) {
  let sim = null;
  try { const RAPIER = (await import('./vendor/rapier.js')).default; await (ready ||= RAPIER.init()); sim = new Sim(RAPIER, options); await sim.build(); return sim; } catch (e) { console.warn('Secondary physics is off:', e?.message || e); try { sim?.dispose(); } catch { /* half built */ } return null; }
}

/** One InstancedMesh and which of its slots are in use. */
class Layer {
  constructor(scene, material, light, geo, cap, surface = 0) {
    if (surface || !geo.attributes.surface) geo.setAttribute('surface', new THREE.BufferAttribute(new Uint8Array(geo.attributes.position.count).fill(surface), 1));
    const m = this.mesh = new THREE.InstancedMesh(geo, material, cap); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.instanceMatrix.array.fill(0);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3); m.userData.light = light; m.frustumCulled = false; m.matrixAutoUpdate = false; this.used = 0; this.cap = cap; scene.add(m);
    // src and col hold every instance; the mesh itself only gets the ones in view
    this.src = new Float32Array(cap * 16); this.col = new Float32Array(cap * 3).fill(1); this.shown = new Int16Array(cap); this.count = -1; this.dirty = true; geo.computeBoundingSphere(); this.radius = geo.boundingSphere.radius + geo.boundingSphere.center.length();
  }
  cull(P, x, y, z, far) {
    const { src, shown, mesh } = this, R = this.radius, reach = (R * far) ** 2; let n = 0, same = !this.dirty;
    for (let i = 0, o = 0; i < this.cap; i++, o += 16) {
      if (src[o] * src[o] + src[o + 1] * src[o + 1] + src[o + 2] * src[o + 2] < 1e-6) continue; // unused slot
      const a = src[o + 12], b = src[o + 13], c = src[o + 14]; if ((a - x) ** 2 + (b - y) ** 2 + (c - z) ** 2 > reach) continue;
      let out = false; for (let k = 0; k < 5; k++) { const p = P[k]; if (p.normal.x * a + p.normal.y * b + p.normal.z * c + p.constant < -R) { out = true; break; } } if (out) continue;
      if (shown[n] !== i) { shown[n] = i; same = false; } n++;
    }
    if (n === this.count && same) return; this.count = n; this.dirty = false; mesh.visible = n > 0; mesh.count = n; if (!n) return;
    const m = mesh.instanceMatrix, k = mesh.instanceColor;
    for (let j = 0; j < n; j++) { const i = shown[j], o = i * 16, q = j * 16; for (let e = 0; e < 16; e++) m.array[q + e] = src[o + e]; k.array[j * 3] = this.col[i * 3]; k.array[j * 3 + 1] = this.col[i * 3 + 1]; k.array[j * 3 + 2] = this.col[i * 3 + 2]; }
    m.clearUpdateRanges(); m.addUpdateRange(0, n * 16); m.needsUpdate = true; k.clearUpdateRanges(); k.addUpdateRange(0, n * 3); k.needsUpdate = true;
  }
  put(i, x, y, z, qx, qy, qz, qw, s) {
    const e = this.src, o = i * 16, x2 = qx + qx, y2 = qy + qy, z2 = qz + qz, xx = qx * x2, xy = qx * y2, xz = qx * z2, yy = qy * y2, yz = qy * z2, zz = qz * z2, wx = qw * x2, wy = qw * y2, wz = qw * z2;
    e[o] = (1 - yy - zz) * s; e[o + 1] = (xy + wz) * s; e[o + 2] = (xz - wy) * s; e[o + 4] = (xy - wz) * s; e[o + 5] = (1 - xx - zz) * s; e[o + 6] = (yz + wx) * s; e[o + 8] = (xz + wy) * s; e[o + 9] = (yz - wx) * s; e[o + 10] = (1 - xx - yy) * s;
    e[o + 12] = x; e[o + 13] = y; e[o + 14] = z; e[o + 15] = 1; this.dirty = true;
  }
  tint(i, r, g, b) { const c = this.col; c[i * 3] = r; c[i * 3 + 1] = g; c[i * 3 + 2] = b; this.dirty = true; }
}

class Sim {
  constructor(RAPIER, options) {
    const { R, brushes, map, onSound } = this.options = options; // map: its lamps, places and open are read here, see maps/
    this.RAPIER = RAPIER; this.THREE = THREE; this.R = R; this.brushes = brushes; this.onSound = onSound || (() => {}); this.material = R.actorInstancedMaterial || R.actorMaterial;
    this.world = new RAPIER.World({ x: 0, y: -G, z: 0 }); this.world.timestep = H; this.world.numSolverIterations = 4; this.world.numInternalPgsIterations = 2; this.world.integrationParameters.contact_natural_frequency = 60; this.level = new Level(brushes);
    this.recs = new Map(); this.owners = new Map(); this.active = []; this.last = []; this.handles = []; this.dying = []; this.props = []; this.dolls = []; this.lamps = []; this.layers = []; this.pools = {};
    this.light = { sun: 1, ...AMBIENT }; this.sample = { sun: 1, ...AMBIENT }; this.people = []; this.acc = 0; this.ticks = 0; this.busy = 0; this.cost = 0; this.budget = 14; this.gap = new Map(); this.mute = true; this.now = 0;
    this.parked = 0; this.shots = 1; this.stats = { ms: 0, active: 0, dolls: 0 }; this.ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }); this.hits = []; this.pushHandle = h => { this.handles.push(h); };
    this.onHit = h => { const r = this.owners.get(h.collider.handle); if (r) this.hits.push({ r, toi: h.timeOfImpact, n: h.normal }); return true; };
  }

  // ------------------------------------------------------------------ building
  async build() {
    this.statics(); this.shadows = new Shadows(this.R.scene, 260); await rest();
    await this.clutter(); this.shardPools = {}; const shards = buildShards(); await rest();
    for (const k in shards) this.shardPools[k] = shards[k].map(s => this.pool(this.layer(s.geo, s.turns * SETS, k === 'bottle' ? SURFACE.glass : 0), s.turns * SETS, 'shard', s, () => [this.RAPIER.ColliderDesc.convexHull(s.hull)], s.mass, { friction: .5, bounce: k === 'bottle' ? .25 : .12, drag: .8 }));
    this.pools.shell = SHELLS.map((s, i) => this.pool(this.layer(s.geo(), SHELL_CAP[i], SURFACE.metal), SHELL_CAP[i], 'shell', s, () => [this.RAPIER.ColliderDesc.cylinder(s.half * M, s.radius * M)], SHELL_MASS[i], { friction: .35, bounce: .42, drag: 2.2, ccd: true })); await rest();
    this.pools.gun = []; this.pools.mag = [];
    for (const w of WEAPON_IDS) { if (w > 7 && !isGun(w)) continue;
      const geo = gunMerged(w), boxes = gunBoxes(geo), mag = isGun(w) && !WEAPONS[w].shells && centred(gunGeometry(w).mag), R = this.RAPIER, cap = w === 7 ? 1 : w === 6 ? 2 : 6;
      const parts = b => () => b.map(([x, y, z, a, c, d]) => R.ColliderDesc.roundCuboid(Math.max(.001, (a - .1) * M), Math.max(.001, (c - .1) * M), Math.max(.001, (d - .1) * M), .1 * M).setTranslation(x * M, y * M, z * M));
      this.pools.gun[w] = this.pool(this.layer(geo, cap), cap, 'gun', { foot: [1.6, 2, (geo.boundingBox.max.z - geo.boundingBox.min.z) / 2 - 1], axis: 2 }, parts(boxes), GUN_MASS[w], { friction: .55, bounce: .1, drag: .9, ccd: true, group: GROUP.gun });
      this.pools.mag[w] = mag ? this.pool(this.layer(mag, 4), 4, 'mag', {}, parts(gunBoxes(mag, 1)), .22, { friction: .5, bounce: .15, drag: .9, ccd: true }) : null; await rest();
    }
    this.hang(); this.options.probe?.(this); await this.warm();
  }

  /** The solid brushes, once, on a body that never moves. */
  statics() {
    const { RAPIER: R, world } = this;
    for (const b of this.brushes) {
      if (b.solid === false) continue; const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, round = b.pts.length !== 4 || Math.abs((x1 - x0) * (z1 - z0) - area(b.pts)) > 1; let d;
      if (b.ramp) { const lo = b.ramp > 0 ? x0 : x1, hi = b.ramp > 0 ? x1 : x0, p = [], foot = b.ramp > 0 ? z0 : z1, top = b.ramp > 0 ? z1 : z0; if (b.axis === 'z') for (const x of [x0, x1]) p.push(x * M, y0 * M, foot * M, x * M, y0 * M, top * M, x * M, y1 * M, top * M); else for (const z of [z0, z1]) p.push(lo * M, y0 * M, z * M, hi * M, y0 * M, z * M, hi * M, y1 * M, z * M); d = R.ColliderDesc.convexHull(new Float32Array(p)); }
      else if (round) { const p = []; for (const [x, z] of b.pts) p.push(x * M, b.y0 * M, z * M, x * M, b.y1 * M, z * M); d = R.ColliderDesc.convexHull(new Float32Array(p)); }
      else { const lap = y1 === 0 ? 6 : 0; d = R.ColliderDesc.cuboid(((x1 - x0) / 2 + lap) * M, (y1 - y0) / 2 * M, ((z1 - z0) / 2 + lap) * M).setTranslation((x0 + x1) / 2 * M, (y0 + y1) / 2 * M, (z0 + z1) / 2 * M); } // the zones of the ground overlap a little, or brass finds the seams
      world.createCollider(d.setFriction(friction(b.top)).setRestitution(0).setCollisionGroups(GROUP.world));
    }
    this.fixed = world.createRigidBody(R.RigidBodyDesc.fixed());
  }

  layer(geo, cap, surface) { const l = new Layer(this.R.scene, this.material, this.light, geo, cap, surface); this.layers.push(l); return l; }

  body(cols, mass, o) {
    const R = this.RAPIER, b = this.world.createRigidBody(R.RigidBodyDesc.dynamic().setLinearDamping(.04).setAngularDamping(o.drag).setCcdEnabled(!!o.ccd)), split = o.split;
    const made = cols.map((c, i) => this.world.createCollider(c.setMass(mass * (split ? split[i] : 1 / cols.length)).setFriction(o.friction).setRestitution(o.bounce).setRestitutionCombineRule(R.CoefficientCombineRule.Max).setFrictionCombineRule(R.CoefficientCombineRule.Average).setCollisionGroups(o.group ?? GROUP.debris), b));
    return { b, made };
  }
  track(body, kind, o) {
    const r = { body, kind, cols: o.cols, layer: null, slot: 0, scale: 1, type: null, spec: null, part: null, shadow: -1, used: true, a: new Float32Array(14), out: new Float32Array(7), vx: 0, vy: 0, vz: 0, w: 0, tick: -9, still: 0, tint: [1, 1, 1], lit: [1, 1, 1], sun: 1, lx: 1e9, lz: 1e9, age: 0, heard: 0, ground: 0, ...o };
    this.recs.set(body.handle, r); for (const c of o.cols) this.owners.set(c.handle, r); if (kind === 'body') r.shadow = this.shadows.take(); this.pose(r, true); return r;
  }
  untrack(r) { this.recs.delete(r.body.handle); for (const c of r.cols) this.owners.delete(c.handle); this.shadows.give(r.shadow); r.shadow = -1; r.used = false; const i = this.active.indexOf(r); if (i >= 0) this.active.splice(i, 1); }

  /** Out of play: asleep in a place of its own far below, touching nothing. (Rapier 0.19 can trap when bodies are disabled and enabled again.) */
  park(r) { r.used = false; r.berth ??= ++this.parked; for (const c of r.cols) c.setCollisionGroups(0); const b = r.body; b.setTranslation({ x: 200 + r.berth, y: -200, z: 0 }, false); b.setLinvel(ZERO, false); b.setAngvel(ZERO, false); b.sleep(); }
  unpark(r) { r.used = true; for (const c of r.cols) c.setCollisionGroups(r.group); }

  /** Ring of ready-made bodies, parked until needed. */
  pool(layer, cap, kind, spec, cols, mass, o) {
    const list = []; for (let i = 0; i < cap; i++) { const { b, made } = this.body(cols(), mass, o); const r = this.track(b, kind, { cols: made, layer, slot: i, spec, used: false, mass, group: o.group ?? GROUP.debris }); this.park(r); list.push(r); }
    return { layer, list, next: 0 };
  }
  /** Switches on the next body of a ring. The oldest few are already shrinking away when their turn comes. */
  spawn(pool, x, y, z, q, vx, vy, vz, wx, wy, wz) {
    if (!sane(x, y, z, q.x, q.y, q.z, q.w, vx, vy, vz, wx, wy, wz)) return null;
    const n = pool.list.length, r = pool.list[pool.next]; pool.next = (pool.next + 1) % n; const b = r.body, d = this.dying.indexOf(r); if (d >= 0) this.dying.splice(d, 1);
    if (!r.used) this.unpark(r); r.scale = 1; r.age = 0; r.heard = 0; r.still = 0; r.tips = 0; r.lx = 1e9; r.fade = 0;
    b.setTranslation({ x: x * M, y: y * M, z: z * M }, true); b.setRotation(q, true); b.setLinvel({ x: vx * M, y: vy * M, z: vz * M }, true); b.setAngvel({ x: wx, y: wy, z: wz }, true); r.vx = vx * M; r.vy = vy * M; r.vz = vz * M;
    if (r.shadow < 0 && r.spec.foot) r.shadow = this.shadows.take(); this.pose(r, true); this.relight(r); this.poke(r);
    const old = pool.list[(pool.next + (n > 6 ? 2 : 0)) % n]; if (n > 3 && old.used && old !== r && !old.fade) { old.fade = 1; this.dying.push(old); }
    return r;
  }
  retire(r) { if (!r.used) return; r.fade = 0; this.park(r); r.layer.put(r.slot, 0, -999, 0, 0, 0, 0, 1, 0); this.shadows.give(r.shadow); r.shadow = -1; const i = this.active.indexOf(r); if (i >= 0) this.active.splice(i, 1); }

  async clutter() {
    const by = {}, rnd = rng(41); for (const p of this.options.map?.places ?? []) (by[p[0]] ||= []).push(p); let n = 0;
    for (const name in by) {
      const type = TYPES[name], layer = this.layer(type.geo(), by[name].length, SURFACE[type.look]);
      for (let i = 0; i < by[name].length; i++) {
        const [, x, z, turn = 0, o = {}] = by[name][i], { b, made } = this.body(type.col(this.RAPIER), type.mass, { ...type, group: GROUP.prop }), r = this.track(b, 'prop', { cols: made, layer, slot: i, type, spec: type, mass: type.mass, name, group: GROUP.prop });
        const from = o.from ?? 60, floor = from - 400 * this.level.trace(x, from, z, x, from - 400, z).f; let y = floor + type.base + (o.up || 0) + .02, q = qeuler(0, turn), px = x, pz = z;
        if (o.lay) { q = qmul(q, qaxis(1, 0, 0, Math.PI / 2)); y = floor + type.foot[0] + (o.up || 0) + .02; }
        if (o.lean) { // a board against a wall: foot at x, z, leaning by `lean` radians towards where its yaw points
          const L = 25; q = qmul(q, qaxis(0, 0, 1, Math.PI / 2 - o.lean)); const c = qrot(q, { x: L, y: .7, z: 0 }); px = x + c.x; pz = z + c.z; y = floor + c.y + .1;
        }
        const t = type.tints[Math.floor(rnd() * type.tints.length)], v = .92 + rnd() * .16; r.tint = t.map(c => c * v); if (o.tint !== undefined) r.tint = type.tints[o.tint].slice();
        b.setTranslation({ x: px * M, y: y * M, z: pz * M }, false); b.setRotation(q, false); r.shadow = this.shadows.take(); this.props.push(r); this.pose(r, true); if (++n % 12 === 0) await rest();
      }
    }
  }

  /** Lamps hang on real joints. Their origin is their centre of mass: Rapier solves joints four at a time and then
   *  mistakes the one for the other. Needs R.lanterns = { mesh, glow }, the static ones, so that they can be taken over. */
  hang() {
    const still = this.R.lanterns, lamps = this.options.map?.lamps; if (!still || !lamps?.length) return; const R = this.RAPIER, rod = 12, layer = this.layer(lampGeometry(rod).translate(0, rod - 1, 0), lamps.length, SURFACE.plain); still.mesh.visible = false;
    lamps.forEach(([x, y, z], i) => {
      const { b, made } = this.body([R.ColliderDesc.cylinder(9 * M, 6.8 * M)], 2.4, { friction: .4, bounce: .2, drag: 1.1, group: GROUP.prop }), at = { x: x * M, y: (y + rod) * M, z: z * M }; b.setTranslation({ x: at.x, y: (y + 1) * M, z: at.z }, false);
      this.world.createImpulseJoint(R.JointData.spherical(at, { x: 0, y: (rod - 1) * M, z: 0 }), this.fixed, b, false); const r = this.track(b, 'lamp', { cols: made, layer, slot: i, mass: 2.4, spec: { cap: 1 }, glow: i }); r.home = [x, y + rod, z]; this.lamps.push(r);
    });
  }

  /** Lets the clutter find its rest, runs every code path once, and leaves the world asleep. */
  async warm() {
    for (let i = 0; i < 90; i++) { this.tick(); if (i % 10 === 9) await rest(); }
    for (const r of [...this.props, ...this.lamps]) { r.body.setLinvel(ZERO, false); r.body.setAngvel(ZERO, false); r.rest = [r.body.translation(), r.body.rotation()]; r.body.sleep(); }
    const [x, y, z] = this.options.map?.open ?? [-600, 40, -20]; for (const w of GUN_IDS) { this.shell(w, x, y, z + w * 5, 50, 60, 10); this.dropMag(w, x + 30, y, z, 0, 0, 0); this.dropGun(w, x + w * 9, y + 10, z + 40, 0, 0, 20, 30, 0); } for (const n of ['bottle', 'pot', 'jar']) { const p = this.props.find(p => p.name === n); if (p) this.shatter(p, 1, 0, 0, 1); }
    for (const o of [{ part: 0, dz: 1 }, { part: 3, dx: 1 }, { blast: true, dx: 1 }]) this.ragdoll(practice(x - 60, z), { ...o, x, y, z }); this.bullet(x, 5, z + 40, 0, 0, -1, 90, 1); this.blast(x, 10, z, 200, .5);
    for (let i = 0; i < 40; i++) { this.tick(); this.draw(.5); if (i % 10 === 9) await rest(); }
    this.reset(); this.frames = 3; for (const l of this.layers) l.mesh.visible = true; // three frames with everything visible (at zero size) put it all on the GPU
    if (this.R.gl?.compileAsync) await this.R.gl.compileAsync(this.R.scene, this.R.camera); this.mute = false;
  }

  // ------------------------------------------------------------------ every frame
  /** Before each draw: only what the camera can see, and is big enough on screen to matter, goes to the GPU. */
  cull(camera) {
    if (this.frames > 0) { this.frames--; return; }
    const f = this.frustum ??= new THREE.Frustum(), m = this.viewProjection ??= new THREE.Matrix4(); camera.updateMatrixWorld(); f.setFromProjectionMatrix(m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const p = camera.position, far = 620 / Math.tan(camera.fov * Math.PI / 360); for (const l of this.layers) l.cull(f.planes, p.x, p.y, p.z, far);
  }

  step(dt) {
    const t0 = performance.now(), flat = this.material.defines?.QUALITY === 0; this.now += dt; if (flat !== this.flat) { this.flat = flat; for (const r of this.props) if (r.used) this.relight(r); } // the lowest quality has no sun shadows on moving things
    this.budget = Math.min(14, this.budget + dt * 14);
    this.acc += Math.min(dt, .1); const limit = this.cost > 5 ? 1 : this.cost > 2.5 ? 2 : MAX_STEPS; let n = 0;
    while (this.acc >= H) { this.acc -= H; if (n < limit) { this.crowd(); if (this.busy > 0 || this.active.length) { this.busy--; this.tick(); n++; } else n = limit; } }
    if (n > 0 || this.active.length) this.draw(this.acc / H); if (this.dying.length) this.fade(dt);
    const ms = performance.now() - t0; this.stats.ms += (ms - this.stats.ms) * .1; this.stats.active = this.active.length; this.stats.dolls = this.dolls.length;
    if (n > 0 && n < limit + 1) { this.cost += (ms / n - this.cost) * .1; const it = this.cost > 3 ? 2 : this.cost > 1.8 ? 3 : 4; if (this.world.numSolverIterations !== it) this.world.numSolverIterations = it; }
  }

  tick() {
    const { world, handles } = this; this.ticks++;
    for (const d of this.dolls) d.control();
    world.step(); handles.length = 0; world.islands.forEachActiveRigidBodyHandle(this.pushHandle);
    const was = this.active, now = this.last; now.length = 0;
    for (let i = 0; i < handles.length; i++) { const r = this.recs.get(handles[i]); if (r && r.used) { now.push(r); r.tick = this.ticks; } }
    for (const r of was) if (r.tick !== this.ticks && r.used) { r.a.copyWithin(0, 7); r.rested = true; this.emit(r, 1); if (r.part) r.part.doll.fresh = true; } // fell asleep: one last exact pose
    for (const r of now) this.follow(r);
    for (const d of this.dolls) d.settle();
    this.active = now; this.last = was;
  }

  /** Reads one moving body back, listens for knocks and decides when it may sleep. */
  follow(r) {
    const a = r.a, b = r.body, v = b.linvel(), w = b.angvel(), g = G * H; a.copyWithin(0, 7); this.read(r); r.age += H;
    if (!(Math.abs(a[7]) < 5000 && a[8] > -40 && a[8] < 3000)) return this.lost(r);
    r.w = Math.hypot(w.x, w.y, w.z); const jolt = Math.hypot(v.x - r.vx, v.y - r.vy + g, v.z - r.vz), speed = Math.hypot(v.x, v.y, v.z); r.vx = v.x; r.vy = v.y; r.vz = v.z;
    if (jolt > .35) this.knock(r, jolt);
    if (r.kind === 'body') { if (r.part.doll.asleep) r.part.doll.wake(); } else if (r.used) {
      const small = r.kind === 'shell' || r.kind === 'shard' || r.kind === 'mag'; r.still = speed < (small ? .05 : .03) && r.w < (small ? .8 : .12) ? r.still + 1 : 0;
      if (r.kind === 'gun' && r.still > 5 && r.tips < 5) { // guns come to lie on their side, not balanced on the magazine
        const q = { x: a[10], y: a[11], z: a[12], w: a[13] }, side = qrot(q, { x: 1, y: 0, z: 0 }).y; if (Math.abs(side) < .8) { const on = Math.abs(qrot(q, { x: 0, y: 0, z: 1 }).y) > .7, t = qrot(q, on ? { x: 2.2, y: 0, z: 0 } : { x: 0, y: 0, z: side < 0 ? -2.2 : 2.2 }); r.tips++; r.still = 0; b.setAngvel(t, true); }
      }
      if (r.still > (r.kind === 'lamp' ? 40 : 14) || (small && r.age > 3.5 && speed < .3)) { if (small) this.surfaceUp(r); b.sleep(); }
    }
    if (Math.abs(a[7] - r.lx) + Math.abs(a[9] - r.lz) > 40) this.relight(r);
  }
  /** Tiny things can end up pressed a hair into the ground, which hides them. */
  surfaceUp(r) {
    const a = r.a, t = this.level.trace(a[7], a[8] + 2.5, a[9], a[7], a[8] - 1, a[9]), low = a[8] + 2.5 - 3.5 * t.f + (r.spec.radius ?? .1); if (t.f >= 1 || t.startSolid || a[8] >= low) return;
    r.body.setTranslation({ x: a[7] * M, y: low * M, z: a[9] * M }, false); a[8] = low; this.emit(r, 1);
  }
  read(r) { const a = r.a, p = r.body.translation(), q = r.body.rotation(), s = a[3] * q.x + a[4] * q.y + a[5] * q.z + a[6] * q.w < 0 ? -1 : 1; a[7] = p.x * IN; a[8] = p.y * IN; a[9] = p.z * IN; a[10] = q.x * s; a[11] = q.y * s; a[12] = q.z * s; a[13] = q.w * s; }
  pose(r, still) { this.read(r); if (still) r.a.copyWithin(0, 7); r.rested = false; if (r.layer && r.used) this.emit(r, 1); else r.out.set(r.a.subarray(7)); }
  lost(r) { if (r.kind === 'prop') this.restore(r); else if (r.layer && r.kind !== 'lamp') this.retire(r); else r.body.setLinvel(ZERO, false); }
  poke(r) { this.busy = 2; if (r?.part) r.part.doll.wake(); }

  draw(alpha) {
    for (const r of this.active) this.emit(r, alpha);
    for (const d of this.dolls) if (!d.frozen && (!d.asleep || d.fresh)) { if (d.asleep) d.fresh = false; d.write(); }
  }
  /** Pose between the last two steps, to the mesh and to the shadow under it. */
  emit(r, f) {
    const a = r.a, o = r.out, g = 1 - f; for (let i = 0; i < 7; i++) o[i] = a[i] * g + a[i + 7] * f; const l = 1 / (Math.hypot(o[3], o[4], o[5], o[6]) || 1); o[3] *= l; o[4] *= l; o[5] *= l; o[6] *= l;
    if (r.layer) r.layer.put(r.slot, o[0], o[1], o[2], o[3], o[4], o[5], o[6], r.scale); if (r.shadow >= 0) this.shade(r);
    if (r.glow !== undefined) { const at = this.R.lanterns.glow?.geometry?.attributes.iPos; if (at) { const c = qrot({ x: o[3], y: o[4], z: o[5], w: o[6] }, { x: 0, y: -1, z: 0 }); at.setXYZ(r.glow, o[0] + c.x, o[1] + c.y, o[2] + c.z); at.needsUpdate = true; } }
  }
  shade(r) {
    const o = r.out, q = { x: o[3], y: o[4], z: o[5], w: o[6] }; let x = o[0], y = o[1], z = o[2], ax = 0, ay = 0, az = 0, rad, tall;
    if (r.part) { const d = r.part.d, c = qrot(q, { x: d.offset[0], y: d.offset[1], z: d.offset[2] }), foot = r.part.kind === 'foot', e = qrot(q, foot ? { x: 0, y: 0, z: r.part.half[2] * .6 } : { x: 0, y: r.part.half[1] * .7, z: 0 }); x += c.x; y += c.y; z += c.z; ax = e.x; ay = e.y; az = e.z; rad = Math.max(r.part.half[0], 2.4) * 1.15; tall = rad; }
    else { const f = r.spec.foot, up = qrot(q, { x: 0, y: 1, z: 0 }); if (f[2]) { const e = qrot(q, r.spec.axis === 2 ? { x: 0, y: 0, z: f[2] } : { x: f[2], y: 0, z: 0 }); ax = e.x; ay = e.y; az = e.z; rad = f[0]; tall = f[1] / 2; } else { const lying = 1 - Math.abs(up.y), h = f[1] / 2; ax = up.x * h * .7; ay = up.y * h * .7; az = up.z * h * .7; rad = f[0] * (1 - lying * .1); tall = h * Math.abs(up.y) + f[0] * lying; } }
    const low = y - Math.abs(ay) - Math.min(rad, tall), t = this.level.trace(x, y, z, x, y - 90, z), ground = y - 90 * t.f, gap = Math.max(0, low - ground), dark = t.f >= 1 ? 0 : clamp(1 - gap / 26, 0, 1) * r.scale;
    this.shadows.set(r.shadow, x - ax, ground, z - az, x + ax, z + az, rad, dark, r.sun > .5 && dark > .3 ? Math.min(40, (tall * 1.6 + Math.abs(ay)) * .91) : 0);
  }
  /** Baked light where it lies now, as a multiple of what the mesh is lit with. */
  relight(r) {
    const a = r.a; r.lx = a[7]; r.lz = a[9]; if (!r.layer && r.shadow < 0) return; const s = this.R.sampleLight(a[7], a[8] + 6, a[9], this.sample); r.sun = s.sun;
    if (r.layer && r.kind !== 'lamp') { const t = r.tint, k = this.flat && !s.sun ? .5 : 1, lift = .02; r.layer.tint(r.slot, k * t[0] * clamp((s.r + lift) / AMBIENT.r, .12, 1.3), k * t[1] * clamp((s.g + lift) / AMBIENT.g, .12, 1.3), k * t[2] * clamp((s.b + lift) / AMBIENT.b, .12, 1.3)); }
  }
  fade(dt) { for (let i = this.dying.length - 1; i >= 0; i--) { const r = this.dying[i]; r.scale -= dt * 2.5; if (r.scale <= 0 || !r.used) { this.dying.splice(i, 1); this.retire(r); } else this.emit(r, 1); } }

  // ------------------------------------------------------------------ noises and breakage
  say(name, r, speed, gap = .05) {
    if (this.mute || this.budget < 1) return; const t = this.gap.get(name); if (t !== undefined && this.now - t < gap) return; this.gap.set(name, this.now); this.budget--; this.onSound(name, r.a[7], r.a[8], r.a[9], speed * IN);
  }
  under(r) { const a = r.a, t = this.level.trace(a[7], a[8], a[9], a[7], a[8] - 4, a[9]); return surface(t.brush ? t.brush.top : -1); }
  knock(r, jolt) {
    const { kind } = r;
    if (kind === 'prop') { if (r.type.breakAt && jolt > r.type.breakAt && !(this.now - r.nudged < .25)) return this.shatter(r, 0, 0, 0, .3); if (jolt > .55 && r.type.knock && this.now - (r.said ?? -1) > .12) { r.said = this.now; this.say(r.type.knock, r, jolt); } }
    else if (kind === 'shell') { if (r.heard < 3 && jolt > .6) { r.heard++; this.say('shell_' + this.under(r), r, jolt, .03); } }
    else if (kind === 'gun') { if (r.heard < 3 && jolt > .8) { r.heard++; this.say('gundrop', r, jolt, .08); } }
    else if (kind === 'mag') { if (r.heard < 2 && jolt > .7) { r.heard++; this.say('magdrop', r, jolt, .08); } }
    else if (kind === 'lamp') { if (jolt > .6 && this.now - (r.said ?? -1) > .4) { r.said = this.now; this.say('lamp', r, jolt); } }
    else if (kind === 'body' && !r.part.limb) { const d = r.part.doll; if (jolt > 1.1 && d.thuds < 3 && d.t > .12 && d.t - d.thudAt > .3 && this.level.trace(r.a[7], r.a[8], r.a[9], r.a[7], r.a[8] - 14, r.a[9]).f < 1) { d.thuds++; d.thudAt = d.t; this.say('bodyfall', r, jolt, .1); } }
  }
  /** Swaps a vessel for its pre-cut pieces, exactly where they were, moving as it moved. */
  shatter(r, dx, dy, dz, power) {
    if (r.broken) return; r.broken = true; const a = r.a, q = { x: a[10], y: a[11], z: a[12], w: a[13] }, w = r.body.angvel(), rnd = () => Math.random() - .5;
    this.park(r); r.layer.put(r.slot, 0, -999, 0, 0, 0, 0, 1, 0); this.shadows.give(r.shadow); r.shadow = -1; this.say(r.type.sound, r, 3, .02);
    for (const pool of this.shardPools[r.type.shards]) {
      const s = pool.list[0].spec; for (let k = 0; k < s.turns; k++) {
        const turn = qmul(q, qaxis(0, 1, 0, k / s.turns * Math.PI * 2)), c = qrot(turn, { x: s.centre[0], y: s.centre[1], z: s.centre[2] }), l = Math.hypot(c.x, c.y, c.z) || 1, along = (c.x * dx + c.y * dy + c.z * dz) / l;
        const out = (22 + 30 * power * Math.random()) / l, push = power * (30 + 45 * Math.max(0, along) + 25 * Math.random()), v = { x: w.y * c.z - w.z * c.y, y: w.z * c.x - w.x * c.z, z: w.x * c.y - w.y * c.x };
        const p = this.spawn(pool, a[7] + c.x, a[8] + c.y, a[9] + c.z, turn, r.vx * IN + v.x + c.x * out + dx * push, r.vy * IN + v.y + c.y * out + dy * push + 12 * power, r.vz * IN + v.z + c.z * out + dz * push, w.x + rnd() * 9, w.y + rnd() * 9, w.z + rnd() * 9);
        if (p) { p.tint = r.tint; this.relight(p); }
      }
    }
    for (const o of this.props) if (!o.broken && Math.abs(o.a[7] - a[7]) + Math.abs(o.a[8] - a[8]) + Math.abs(o.a[9] - a[9]) < 40) o.body.wakeUp(); this.busy = 2; // whatever leaned on it
  }
  restore(r) {
    const b = r.body; if (r.broken) { r.broken = false; this.unpark(r); } if (r.shadow < 0 && r.kind === 'prop') r.shadow = this.shadows.take();
    b.setTranslation(r.rest[0], false); b.setRotation(r.rest[1], false); b.setLinvel(ZERO, false); b.setAngvel(ZERO, false); r.vx = r.vy = r.vz = 0; b.sleep(); this.pose(r, true); this.relight(r); if (r.shadow >= 0) this.shade(r);
  }

  // ------------------------------------------------------------------ people walking through things
  players(list) { this.people = list; }
  /** Pushes by hand instead of with moving colliders: a runner shoves what he can and never pins or catapults it. */
  crowd() {
    for (const e of this.people) {
      if (!e.alive) continue; const px = e.rx ?? e.x, py = e.ry ?? e.y, pz = e.rz ?? e.z, vx = (e.vx || 0) * M, vz = (e.vz || 0) * M, speed = Math.hypot(vx, vz), tall = 72 - 18 * (e.duckAmt || 0);
      if (!Number.isFinite(px + py + pz)) continue; for (const r of this.props) if (r.used) this.nudge(r, px, py, pz, vx, vz, speed, tall, 12.5, 2.3);
      for (const r of this.lamps) this.nudge(r, px, py, pz, vx, vz, speed, tall, 12.5, 1.6);
      if (speed > .4) for (const d of this.dolls) if (!d.frozen && d.t > .5) for (const p of d.parts) this.nudge(p.rec, px, py, pz, vx, vz, speed, tall, 8, .55);
    }
  }
  nudge(r, px, py, pz, vx, vz, speed, tall, wide, most) {
    const a = r.a, dx = a[7] - px, dz = a[9] - pz; if (dx > 44 || dx < -44 || dz > 44 || dz < -44 || a[8] < py - 12 || a[8] > py + tall + 26) return;
    const y = clamp(a[8], py + 2, py + tall); let hit = null, d = wide;
    for (const c of r.cols) { const p = c.projectPoint({ x: px * M, y: y * M, z: pz * M }, true); if (!p) continue; const ex = p.point.x * IN - px, ey = p.point.y * IN - y, ez = p.point.z * IN - pz, l = Math.hypot(ex, ez); if (Math.abs(ey) < 5 && l < d) { d = l; hit = p.point; } }
    if (!hit || d > wide - .35 && speed < .05) return;
    let nx = hit.x * IN - px, nz = hit.z * IN - pz, l = Math.hypot(nx, nz); if (l < 2) { nx = dx; nz = dz; l = Math.hypot(nx, nz) || 1; } nx /= l; nz /= l;
    const into = Math.max(0, vx * nx + vz * nz), want = Math.min(into * .7 + (wide - d) * M * 4, most / (1 + r.mass * .06 || 1)), v = r.body.linvel(), dv = want - (v.x * nx + v.z * nz); if (dv < .04) return;
    const m = r.part ? r.part.d.mass : r.mass, c = r.body.worldCom(), J = m * Math.min(dv, .9), low = .5; r.nudged = this.now; this.poke(r); // half at the shin that touched it, half through its middle
    r.body.applyImpulseAtPoint({ x: nx * J, y: 0, z: nz * J }, { x: c.x + (hit.x - c.x) * low, y: c.y + (hit.y - c.y) * low, z: c.z + (hit.z - c.z) * low }, true);
  }

  // ------------------------------------------------------------------ what the game tells us
  ragdoll(model, o = {}) {
    if (!model?.ragdollParts || !model.bones) return false; this.release(model);
    const { vx = 0, vy = 0, vz = 0, dx = 0, dy = 0, dz = 0, power = 1 } = o; if (!sane(vx, vy, vz, dx, dy, dz, power) || !model.ragdollParts.every(p => sane(...model.bones[p.bone].matrixWorld.elements))) return false;
    const live = this.dolls.filter(d => !d.frozen); if (live.length >= MAX_DOLLS) this.freeze(live[0]);
    const d = new Ragdoll(this, model, o); this.dolls.push(d); this.busy = 2; return true;
  }
  /** Keeps the pose, drops the physics. */
  freeze(d) { for (const p of d.parts) if (d.parts.length) p.rec.a.copyWithin(0, 7); d.write(); d.free(); d.frozen = true; d.asleep = true; }
  release(model) { const i = this.dolls.findIndex(d => d.model === model); if (i < 0) return; const [d] = this.dolls.splice(i, 1); d.free(); model.setRagdoll?.(false); }

  bullet(ox, oy, oz, dx, dy, dz, dist, power = 1) {
    if (!sane(ox, oy, oz, dx, dy, dz, dist, power)) return 0;
    const { ray, hits } = this; ray.origin.x = ox * M; ray.origin.y = oy * M; ray.origin.z = oz * M; ray.dir.x = dx; ray.dir.y = dy; ray.dir.z = dz; hits.length = 0;
    this.world.intersectionsWithRay(ray, (dist + 2) * M, true, this.onHit, undefined, GROUP.shootable); if (!hits.length) return 0; hits.sort((a, b) => a.toi - b.toi); let n = 0;
    for (const { r, toi } of hits) {
      if (!r.used || r.hitAt === this.shots) continue; r.hitAt = this.shots; const at = { x: (ox * M + dx * toi), y: oy * M + dy * toi, z: oz * M + dz * toi }; n++;
      if (r.type?.breakAt) { this.shatter(r, dx, dy, dz, .6 + power * .4); power *= .85; continue; }
      const m = r.part ? r.part.d.mass : r.mass, cap = r.part ? 1.5 : r.spec?.cap ?? 2, J = Math.min(5.5 * power, m * cap * Math.min(1.5, .6 + power * .4)); this.poke(r);
      r.body.applyImpulseAtPoint({ x: dx * J, y: dy * J + (r.type && m < 3 ? J * .18 : 0), z: dz * J }, at, true); this.calm(r); if (r.type?.knock) this.say(r.type.knock, r, 3, .03); else if (r.kind === 'lamp') this.say('lamp', r, 3, .05);
      power *= r.part ? .5 : .8; if (power < .1) break;
    }
    this.shots++; return n;
  }
  /** Off-centre hits on light things would spin them absurdly fast. */
  calm(r) { const w = r.body.angvel(), s = Math.hypot(w.x, w.y, w.z), k = r.mass < .5 ? 26 : r.part ? 9 : 10; if (s > k) r.body.setAngvel({ x: w.x / s * k, y: w.y / s * k, z: w.z / s * k }, true); }

  blast(x, y, z, radius = 350, power = 1) {
    if (!sane(x, y, z, radius, power)) return;
    const shove = (r, m, most) => {
      const a = r.a, dx = a[7] - x, dy = a[8] + 4 - y, dz = a[9] - z, d = Math.hypot(dx, dy, dz) || 1; if (d > radius) return; if (!this.level.clear(x, y + 3, z, a[7], a[8] + 3, a[9])) return;
      const f = (1 - d / radius) ** 2 * power; if (r.type?.breakAt && f > .1) return this.shatter(r, dx / d, dy / d + .3, dz / d, .8 + f * 2.2);
      // pressure works on area, weight resists: a can flies, a crate slides
      const size = r.part ? 1 : 2.4 / (1 + m * .32), dv = Math.min(most, 8.5 * f * size) * (.85 + Math.random() * .3); if (dv < .05) return; this.poke(r);
      const c = r.body.worldCom(), off = m < 5 ? .05 : .02, k = m * dv / d; r.body.applyImpulseAtPoint({ x: dx * k, y: (Math.max(dy, 0) + d * .45) * k, z: dz * k }, { x: c.x + (Math.random() - .5) * off, y: c.y - off * .5, z: c.z + (Math.random() - .5) * off }, true); this.calm(r);
    };
    for (const r of this.props) if (r.used) shove(r, r.mass, 9); for (const r of this.lamps) shove(r, r.mass, 2.2);
    for (const p of [...this.pools.gun, ...this.pools.mag]) if (p) for (const r of p.list) if (r.used) shove(r, r.mass, 6);
    for (const d of this.dolls) if (!d.frozen && !(d.blastBorn && d.t < .15)) for (const p of d.parts) shove(p.rec, p.d.mass, 3.4);
  }

  dropGun(w, x, y, z, yaw = 0, pitch = 0, vx = 0, vy = 0, vz = 0) {
    const pool = this.pools.gun[w]; if (!pool) return; const all = this.pools.gun.flatMap(p => p.list.filter(r => r.used && !r.fade)); if (all.length >= GUNS) { const old = all.reduce((a, b) => (b.age > a.age || b.born < a.born ? b : a)); old.fade = 1; this.dying.push(old); }
    const s = () => (Math.random() - .5), r = this.spawn(pool, x, y, z, qeuler(pitch, yaw), vx, vy, vz, s() * 4 - Math.cos(yaw) * 1.2, s() * 3, s() * 4 + Math.sin(yaw) * 1.2); if (r) r.born = this.now; return r;
  }
  dropMag(w, x, y, z, vx = 0, vy = 0, vz = 0) { const p = this.pools.mag[w]; if (!p) return; const s = () => (Math.random() - .5) * 7; this.spawn(p, x, y, z, qeuler(s() * .1, Math.random() * 6.28), vx, vy, vz, s(), s(), s()); }
  shell(w, x, y, z, vx = 0, vy = 0, vz = 0) {
    const l = Math.hypot(vx, vz) || 1, s = () => (Math.random() - .5) * 16; // thrown sideways, lying along the bore, tumbling end over end
    this.spawn(this.pools.shell[shellOf(w)], x, y, z, qmul(qeuler(0, Math.atan2(vx, vz)), qaxis(0, 0, 1, Math.PI / 2)), vx, vy, vz, s(), 24 * (Math.random() < .5 ? 1 : -1) + s(), s() + vx / l * 8);
  }

  reset() {
    while (this.dolls.length) this.release(this.dolls[0].model); this.dying.length = 0; for (const r of this.props) this.restore(r); for (const r of this.lamps) this.restore(r);
    const loose = [...this.pools.shell, ...[...this.pools.gun, ...this.pools.mag].filter(Boolean), ...Object.values(this.shardPools).flat()]; for (const p of loose) { for (const r of p.list) this.retire(r); p.next = 0; }
    this.active.length = 0; this.busy = 0; this.acc = 0;
  }
  dispose() { for (const l of this.layers) { l.mesh.removeFromParent(); l.mesh.dispose(); l.mesh.geometry.dispose(); } this.shadows?.dispose(); if (this.R.lanterns) this.R.lanterns.mesh.visible = true; this.world.free(); }
}

/** The least that passes for a soldier, for the rehearsal while loading. */
function practice(x, z) {
  const bones = {}, part = (bone, parent, X, Y, r, half, mass) => { bones[bone] = { matrixWorld: new THREE.Matrix4().setPosition(x + X, Y, z) }; return { bone, parent, shape: 'capsule', radius: r, halfLen: half, offset: [0, /pelvis|chest|head/.test(bone) ? half : -half - r / 2, 0], mass }; };
  const ragdollParts = [part('pelvis', null, 0, 36, 4, 2, 14), part('chest', 'pelvis', 0, 46, 5, 5, 28), part('head', 'chest', 0, 60, 4, 1, 6), ...['L', 'R'].flatMap(s => { const k = s === 'L' ? -1 : 1; return [part('upperArm' + s, 'chest', k * 8, 57, 2, 4, 2.5), part('foreArm' + s, 'upperArm' + s, k * 8, 46, 2, 4, 2), part('thigh' + s, 'pelvis', k * 4, 34, 3, 5, 9), part('shin' + s, 'thigh' + s, k * 4, 18, 2.2, 6, 4)]; })];
  return { bones, ragdollParts, root: new THREE.Object3D(), setBoneWorld() {}, commitBones() {} };
}
/** Magazines are modelled in place on the gun; loose ones turn about their own middle. */
const centred = geo => { const g = geo.clone(), c = geo.boundingBox.getCenter(new THREE.Vector3()); g.translate(-c.x, -c.y, -c.z); g.computeBoundingBox(); return g; };
const area = pts => { let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) / 2; };
