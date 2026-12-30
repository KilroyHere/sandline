// Guns on the floor: dropped with X, left behind by the dead, picked up by walking over them or swapped with E.
// The owner of a player says "this fell", the host keeps the list and decides who gets what, everybody draws it.
// Where a gun ends up is worked out once, from the map alone; the rigid bodies in sim.js have no say in it.
import { WEAPONS, W, isGun, isPrimary, slotOf } from './weapons.js';
import { packGear } from './rounds.js';
import { gunMerged } from './models.js';
import * as THREE from './vendor/three.module.min.js';

export const MAX = 10, REACH = 72; // guns on the floor at once; how far you can bend down for one
const REACH_Y = 60, STEP_ON = 44, STAY = 20, FLIGHT = .38, THROW = 110, LAG = 60; // STAY: seconds, where people respawn. LAG: what a moving player may have covered since they asked
const RANK = [4, 4, 5, 2]; RANK[W.NOVA] = 2; RANK[W.SCOUT] = 3; RANK[W.GALIL] = 3; // what a bot would rather have
const fin = (v, a, b) => Math.max(a, Math.min(b, Number.isFinite(v) ? v : 0)), off = (e, d) => Math.hypot(e.x - d.x, e.z - d.z);

export class Drops {
  constructor(g) { this.g = g; this.list = []; this.meshes = []; this.last = 0; this.askAt = 0; this.near = null; }
  clear() { this.list.length = 0; this.near = null; this.askAt = 0; for (const m of this.meshes) m.visible = false; }

  // ---------- whoever owns the player ----------
  // X: the primary weapon goes a few steps ahead.
  throwAway(e) { const w = e.gun.slots[0]; if (!e.alive || w < 0 || e.gun.throwing) return false; const [mag, res] = e.gun.release(w, true); this.fall(e, w, mag, res, THROW); return true; }
  // The dead leave their best gun.
  leave(e) { const w = e.gun.slots[0] >= 0 ? e.gun.slots[0] : e.gun.slots[1]; if (w >= 0) this.fall(e, w, e.gun.mag[w], e.gun.res[w], 16); }
  fall(e, w, mag, res, far) {
    const g = this.g, W = g.world, sx = -Math.sin(e.yaw), sz = -Math.cos(e.yaw), y0 = e.y + 40, f = W.trace(e.x, y0, e.z, e.x + sx * far, y0, e.z + sz * far).f, d = Math.max(0, far * f - 12), x = e.x + sx * d, z = e.z + sz * d;
    const p = g.bomb.land(x, y0 - 600 * W.trace(x, y0, z, x, y0 - 600, z).f, z).map(Math.round), a = Math.round(e.yaw * 57.3) % 360;
    if (g.host) this.put(e, w, mag, res, p[0], p[1], p[2], a); else g.tellDrop(e, w, mag, res, p, a);
  }
  // E, or walking over it with empty hands.
  ask(e, d) { const g = this.g; if (g.time < this.askAt) return; this.askAt = g.time + .35; if (g.host) this.grant(e, d.id); else g.tellTake(e, d.id); }
  use(e) { const g = this.g; if (!this.near || !e.alive || e.use || g.bomb.wantsHands(e)) return false; this.ask(e, this.near); return true; }
  got(e, w, mag, res) {
    if (!e.alive) return this.fall(e, w, mag, res, 16); // died reaching for it
    const old = e.gun.slots[slotOf(w)]; if (old >= 0) { const [m, r] = e.gun.release(old); this.fall(e, old, m, r, 40); } e.gun.take(w, mag, res);
  }

  // ---------- host ----------
  put(e, w, mag, res, x, y, z, yaw) {
    if (!(Number.isInteger(w) && isGun(w))) return; const d = WEAPONS[w], g = this.g;
    if (g.match.mode === 3) { // a gun is worth money: only what the host knows they had can fall
      const p = g.bomb.rules.purse(e.id); if (e.swap === w) e.swap = -1; else if (p.primary === w) p.primary = -1; else if (p.secondary !== w) return; else p.secondary = 5; if (e.owned) e.gear = packGear(p);
    }
    this.list.push({ id: ++this.last, w, mag: fin(mag | 0, 0, d.mag), res: fin(res | 0, 0, d.reserve), x: fin(x, -2000, 2000), y: fin(y, -50, 1000), z: fin(z, -2000, 2000), yaw: fin(yaw, -360, 360), by: e.id, at: g.time }); if (this.list.length > MAX) this.list.shift();
  }
  grant(e, id) {
    const i = this.list.findIndex(d => d.id === id), d = this.list[i], g = this.g, s = !e.owned && e.buf?.[e.buf.length - 1], x = s ? s[1] : e.x, y = s ? s[2] : e.y, z = s ? s[3] : e.z; // others by their latest message, not by where they are drawn
    if (!d || !e.alive || Math.hypot(x - d.x, z - d.z) > REACH + (s ? LAG : 0) || Math.abs(y - d.y) > REACH_Y) return; this.list.splice(i, 1);
    if (g.match.mode === 3) { const p = g.bomb.rules.purse(e.id); if (isPrimary(d.w)) { e.swap = p.primary; p.primary = d.w; } else { e.swap = p.secondary; p.secondary = d.w; } if (e.owned) e.gear = packGear(p); }
    if (e.owned) this.got(e, d.w, d.mag, d.res); else g.tellGot(e, d);
  }
  // A person on his side stands as near to it, or has just put it there: that one is his.
  wanted(e, d) { const g = this.g; for (const o of g.list) if (o !== e && o.kind !== 'bot' && o.alive && !g.isFoe(o, e) && g.time - d.at < 12 && off(o, d) < Math.min(420, off(e, d) + 120)) return true; return false; }
  // A bot without a real gun goes for one it can see nearby, as a place to be (see BotBrain.takeJob).
  fetch(e) {
    const s = e.gun.slots[0], have = s < 0 ? 0 : RANK[s]; if (have > 2 || !this.list.length || e.use) return null; let best = null, far = 520;
    for (const d of this.list) { if (!isPrimary(d.w) || RANK[d.w] <= have || Math.abs(e.y - d.y) > REACH_Y || this.wanted(e, d)) continue; const l = off(e, d); if (l < REACH) { this.grant(e, d.id); return null; } if (l < far && this.g.world.clear(e.x, e.y + 60, e.z, d.x, d.y + 12, d.z)) { far = l; best = d; } }
    if (!best) return null; const j = e.fetching ??= { key: 0, on: true, act: '', x: 0, y: 0, z: 0, fx: NaN, fz: NaN, urgent: false, force: false, long: false, leash: 900, anchor: false }; j.key = -2 - best.id; j.x = best.x; j.y = best.y; j.z = best.z; return j;
  }

  // ---------- everyone ----------
  tick() {
    const g = this.g, me = g.me; if (g.host && g.match.mode < 2) for (let i = this.list.length - 1; i >= 0; i--) if (g.time - this.list[i].at > STAY) this.list.splice(i, 1);
    this.near = null; if (!me.alive || !this.list.length) return; const cp = Math.cos(me.pitch), lx = -Math.sin(me.yaw) * cp, ly = Math.sin(me.pitch), lz = -Math.cos(me.yaw) * cp; let score = 1e9;
    for (const d of this.list) {
      const l = off(me, d); if (l > REACH || Math.abs(me.y - d.y) > REACH_Y) continue; const dx = d.x - me.x, dy = d.y - me.y - me.eye, dz = d.z - me.z, s = l - 220 * (dx * lx + dy * ly + dz * lz) / (Math.hypot(dx, dy, dz) || 1);
      if (l < STEP_ON && isPrimary(d.w) && me.gun.slots[0] < 0 && !(d.by === me.id && g.time - d.at < 1.2)) this.ask(me, d); if (s < score && g.world.clear(me.x, me.y + me.eye, me.z, d.x, d.y + 6, d.z)) { score = s; this.near = d; }
    }
  }
  pack() { return this.list.map(d => [d.id, d.w, d.mag, d.res, d.x, d.y, d.z, d.yaw, d.by]); }
  adopt(rows) {
    if (!Array.isArray(rows)) return; const now = this.g.time, old = this.list; this.list = [];
    for (const r of rows.slice(0, MAX)) {
      if (!Array.isArray(r) || !Number.isInteger(r[0]) || !Number.isInteger(r[1]) || !isGun(r[1])) continue; this.last = Math.max(this.last, r[0]);
      this.list.push(old.find(d => d.id === r[0]) || { id: r[0], w: r[1], mag: fin(r[2], 0, 99), res: fin(r[3], 0, 200), x: fin(r[4], -2000, 2000), y: fin(r[5], -50, 1000), z: fin(r[6], -2000, 2000), yaw: fin(r[7], -360, 360), by: String(r[8]).slice(0, 24), at: now });
    }
  }
  draw() {
    const g = this.g, now = performance.now(); while (this.meshes.length < MAX) { const m = new THREE.Mesh(gunMerged(0), g.R.actorMaterial); m.visible = false; g.R.scene.add(m); this.meshes.push(m); }
    for (let i = 0; i < MAX; i++) {
      const m = this.meshes[i], d = this.list[i]; if (!d) { m.visible = false; continue; }
      if (!d.light) { const e = g.ents.get(d.by); d.sx = e ? e.rx ?? e.x : d.x; d.sy = (e ? e.ry ?? e.y : d.y) + 46; d.sz = e ? e.rz ?? e.z : d.z; g.R.sampleLight(d.x, d.y + 6, d.z, d.light = { sun: 1, r: .4, g: .4, b: .4 }); }
      const t = Math.min(1, (g.time - d.at) / FLIGHT), up = 1 - t; m.userData.light = d.light; if (t === 1 && !d.down) { d.down = true; g.A.play('gundrop', { x: d.x, y: d.y, z: d.z, speed: 160 }); }
      m.visible = t < 1 || g.inSight(d, d.x, d.y, d.z, 8, now); if (!m.visible) continue; m.geometry = gunMerged(d.w);
      m.position.set(d.sx + (d.x - d.sx) * t, d.sy + (d.y + 1.3 - d.sy) * t * t + 18 * t * up, d.sz + (d.z - d.sz) * t); m.rotation.set(up * 2.2, d.yaw / 57.3 + .7 + up * 1.5, Math.PI / 2, 'YXZ'); // comes to rest on its side
    }
  }
}
