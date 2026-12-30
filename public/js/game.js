// Match simulation. Each client owns its own player; the host client also owns the bots and the match clock.
// Shooters decide hits on what they saw, victims apply the damage, so gunfire feels instant at any ping.
import { stepLength } from './models/anim.js';
import { reloadCues, BOLT_AT } from './audio.js';
import { step, newBody, TICK, MOVE } from './physics.js';
import { WEAPONS, Arsenal, W, isPrimary, isGun, isNade, slotOf, weaponId } from './weapons.js';
import { bullet, pellets, shotAngle, melee, applyArmor, stepNade, blast, smokeBlocks, NADE } from './combat.js';
import { Nav, BotBrain } from './bots.js';
import { isMap, loadMap } from './maps/index.js';
import { PlayerModel, gunGeometry } from './models.js';
import { Punch } from './punch.js';
import { BombMode } from './bomb.js';
import { Drops } from './drops.js';
import { T, packGear } from './rounds.js';
import * as THREE from './vendor/three.module.min.js';

const POWER = [1, .95, 2.4, .6, 1.1, .6, .5]; // what a round of each weapon does to a body and its blood, for the eye only
POWER[W.NOVA] = 2.2; POWER[W.SCOUT] = 1.7; POWER[W.GLOCK] = .55; POWER[W.GALIL] = .95;
const HOLD = .08, EASE = .08;                  // s the lens stays up after a scoped shot, and s the zoom takes to let go
const F = { ground: 1, duck: 2, walk: 4, reload: 8, alive: 16, scoped: 32, protect: 64, use: 128 };
const EV = { shot: 0, hit: 1, die: 2, nade: 3, chat: 4, buy: 5, drop: 6, take: 7, got: 8, team: 9 };
const BUY = T.freeze, FREEZE = 5, ROUND = 100, AFTER = 4, CORPSES = 8, LIE = 13, GONE = 14.5, /* seconds after death: a body starts to fade, and is gone */ LIFT = [63, 50, 36, 16]; // height of each body part
const RESPAWN = 2.5, PROTECT = 1.5, END_TIME = 9, MAX_PLAYERS = 16;
const BOT_NAMES = ['Marlow', 'Okafor', 'Reyes', 'Ingrid', 'Tomasz', 'Yusra', 'Dmitri', 'Paloma', 'Hugo', 'Sable'];
const dist = (x, y, z, c) => Math.hypot(x - c.x, y - c.y, z - c.z);
const CUES = ['magout', 'magin', 'boltAt'];
const SURF = ['impact_sand', 'impact_stone', 'impact_stone', 'impact_stone', 'impact_stone', 'impact_stone', 'impact_wood', 'impact_metal', 'impact_wood', 'impact_stone', 'impact_cloth', 'glass_break'];
const v3 = new THREE.Vector3(), num = (v, d = 0) => (Number.isFinite(v) ? v : d), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = a => { a %= 6.283185307; return a > Math.PI ? a - 6.283185307 : a < -Math.PI ? a + 6.283185307 : a; };
const lerpA = (a, b, f) => a + wrap(b - a) * f;
const text = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202f\u2060-\u206f]/g, '').slice(0, n);

// How hard a bullet knocks about whatever it finds, a pellet too.
const PUSH = [1, .95, 2.4, .5, .9, .4]; PUSH[W.NOVA] = .3; PUSH[W.SCOUT] = 1.7; PUSH[W.GLOCK] = .4; PUSH[W.GALIL] = .95;
const FLARE = []; FLARE[W.NOVA] = 1.35; FLARE[2] = 1.3; FLARE[0] = FLARE[W.GALIL] = 1.1; FLARE[1] = .8; FLARE[3] = .7; FLARE[4] = 1.15; FLARE[W.GLOCK] = .7; // how much a gun flashes; the USP is silenced
const PUMP = []; PUMP[W.NOVA] = .32; PUMP[W.SCOUT] = .68; PUMP[2] = .64; // guns worked by hand throw the case out when the action opens, seconds after the shot
const GRAVITY = MOVE.gravity, STILL = { f: 0, s: 0, yaw: 0, pitch: 0 }, still = e => { STILL.yaw = e.yaw; STILL.pitch = e.pitch; return STILL; };

class Entity {
  constructor(id, name, kind) {
    this.id = id; this.name = name; this.kind = kind; // 'me' | 'bot' | 'remote' | 'remotebot'
    this.x = this.y = this.z = 0; this.yaw = this.pitch = 0; this.vx = this.vy = this.vz = 0; this.eye = 64; this.duckAmt = 0; this.ground = true;
    this.hp = 0; this.armor = 0; this.alive = false; this.protect = false; this.walk = false; this.reloading = false; this.scoped = false;
    this.team = 0; this.kills = 0; this.took = 0; this.deaths = 0; this.life = 0; this.weapon = 0; this.ping = 0;
    this.blind = 0; this.last = { part: 1, dx: 0, dy: 0, dz: -1, w: 0 }; this.stride = 0; this.lightAt = 0; this.target = { sun: 1, r: .4, g: .4, b: .4 }; this.dead = 0; this.model = null;
    this.buf = null; // remote snapshots
  }
  get owned() { return this.kind === 'me' || this.kind === 'bot'; }
}

export class Game {
  constructor({ R, A, ui, world, view }) {
    Object.assign(this, { R, A, ui, world, view }); this.sim = null; world.smokes = this.smokes = []; this.corpses = [];
    this.ents = new Map(); this.list = []; this.me = null; this.n = 0; this.active = false; this.free = []; this.peers = new Map(); this.fight = new Map();
    this.nades = []; this.nadeMeshes = []; this.nadeGeo = { 7: gunGeometry(7).body, 8: (gunGeometry(8) || gunGeometry(7)).body, 9: (gunGeometry(9) || gunGeometry(7)).body };
    for (let i = 0; i < 6; i++) { const m = new THREE.Mesh(gunGeometry(7).body, R.actorMaterial); m.userData.light = { sun: 1, r: .4, g: .4, b: .4 }; m.visible = false; m.frustumCulled = false; R.scene.add(m); this.nadeMeshes.push(m); }
    for (let i = 0; i < 10 + CORPSES; i++) this.free.push(this.makeModel());
    this.ground = (x, y, z) => { const r = world.trace(x, y + 20, z, x, y - 20, z); return r.f < 1 && !r.startSolid ? y + 20 - 40 * r.f : y; };
    this.path = { hit: null, impact: (x, y, z, nx, ny, nz, m, exit) => this.impact(x, y, z, nx, ny, nz, m, exit), leg: (...a) => this.leg(...a) }; this.names = Array.from({ length: 8 }, () => ({ name: '', x: 0, y: 0, hp: 0, visible: 0 }));
    this.nadeId = 0; this.enemies = []; this.allies = []; this.dots = []; this.foe = e => this.isFoe(this.shooter, e);
    this.cam = { x: 0, y: 80, z: 0, yaw: 0, pitch: 0 }; this.punch = new Punch(); A.setOccluder?.((x, y, z) => this.occ(x, y, z)); this.drops = new Drops(this); this.settle();
    // Both may be replaced by whoever has a picture to change as well. openMap(id): swap the level, false when it cannot be had. follow(id): the host is on another map
    this.openMap = async id => { const m = await loadMap(id); if (!m) return false; world.load(m.build(), m); this.settle(); return true; };
    this.follow = id => this.start({ ...this.asked, map: id });
  }
  // The world has a (new) map: everything worked out from the old one goes. Only between matches.
  settle() { const m = this.world.map; this.nav = new Nav(m.baked.NAV, m.poi); this.bomb?.dispose(); this.bomb = new BombMode(this); this.R.fx.clear?.(); }
  makeModel() { const m = new PlayerModel(this.R.actorMaterial); m.root.visible = false; m.groundAt = (x, y, z) => this.ground(x, y, z); this.R.scene.add(m.root); return m; }

  // ---------- console ----------
  // What the console may bend. Only a match without other people has any of it, and every match starts straight.
  get sandbox() { return this.active && this.offline; }
  straighten() { this.cheats = { god: false, noclip: false, ammo: 0, stop: false, speed: 1 }; MOVE.gravity = GRAVITY; }
  place(x, y, z) { const b = this.me.body, p = this.me.prev; b.x = p.x = x; b.y = p.y = y + .1; b.z = p.z = z; b.vx = b.vy = b.vz = b.smooth = 0; this.me.x = x; this.me.y = y; this.me.z = z; }
  /** Out of noclip: he drops where he is if the town's floor is below him. In a wall, on a roof or outside, back to the nearest street. */
  land() {
    const b = this.me.body, n = this.nav, i = n.nearest(b.x, Math.min(b.y, 200), b.z), r = this.world.trace(b.x, b.y + 37, b.z, b.x, b.y - 4000, b.z, 16, 36, 16), floor = b.y + 1 - r.f * 4037;
    if (r.startSolid || r.f >= 1 || Math.hypot(n.x[i] - b.x, n.z[i] - b.z) > 80 || Math.abs(n.y[i] - floor) > 40) this.place(n.x[i], n.y[i], n.z[i]); else b.vx = b.vy = b.vz = 0; // straight down, not over the wall
  }
  fly(b, c, dt) {
    const cp = Math.cos(this.me.pitch), f = c.f * cp, s = Math.sin(c.yaw), k = Math.cos(c.yaw), v = c.walk ? 200 : 700; b.vx = (-s * f + k * c.s) * v; b.vz = (-k * f - s * c.s) * v; b.vy = (c.f * Math.sin(this.me.pitch) + (c.jump ? 1 : 0) - (c.duck ? 1 : 0)) * v;
    b.x = clamp(b.x + b.vx * dt, -4000, 4000); b.y = clamp(b.y + b.vy * dt, -500, 3000); b.z = clamp(b.z + b.vz * dt, -4000, 4000); b.ground = b.duck = b.jumped = false; b.duckAmt = b.landed = b.smooth = 0; b.eye = MOVE.eyeStand;
  }
  grant(w) { // the shop without the till: weapons by their id, vest 10, with helmet 11, kit 12, health 13
    const me = this.me, g = me.gun, p = this.match.mode === 3 ? this.bomb.rules.purse(me.id) : null;
    if (isGun(w)) { const old = g.slots[slotOf(w)]; if (old >= 0 && old !== w) g.release(old); g.take(w, WEAPONS[w].mag, WEAPONS[w].reserve); if (p) { if (isPrimary(w)) p.primary = w; else p.secondary = w; } }
    else if (isNade(w)) { g.mag[w] = 1; if (p) p.nades |= 1 << w - 7; } else if (w === 12) { me.kit = true; if (p) p.kit = true; } else if (w === 13) me.hp = 100;
    else { me.armor = 100; if (w === 11) me.helmet = true; if (p) { p.armor = 100; p.helmet ||= w === 11; } } if (p) me.gear = packGear(p);
  }
  restart() {
    for (const c of this.corpses) this.retire(c.model); this.corpses.length = this.nades.length = this.smokes.length = 0; this.R.fx.smokeClear?.();
    this.newMatch(); this.even(true); for (const e of [...this.list]) if (e.owned) this.spawn(e); this.view.setVisible(true); this.balance(); this.sim?.reset();
  }

  // ---------- session ----------
  async start(asked) {
    const { net, code, name, gameMode, bots, difficulty, loadout, watch = false, map } = asked; this.stop(); this.asked = asked; this.wants = ''; this.strange = false; this.active = true; this.watching = watch; this.net = net; this.idleAt = 0; this.offline = !net; this.time = this.evenAt = this.unevenAt = this.loneAt = 0; this.acc = 0; this.seq = 0; this.events = [];
    this.opts = { mode: gameMode === 'bomb' ? 3 : gameMode === 'elim' ? 2 : gameMode === 'tdm' ? 1 : 0, bots: clamp(bots | 0, 0, 9), diff: clamp(difficulty | 0, 0, 3) };
    const me = this.me = this.add(new Entity(net ? '' : 'me', text(name, 16) || 'Player', 'me'));
    me.body = newBody(); me.prev = { x: 0, y: 0, z: 0, eye: 64 }; me.loadout = loadout;
    me.gun = new Arsenal(this.gunEvents(me)); me.cmd = { f: 0, s: 0, yaw: 0, jump: false, duck: false, walk: false, max: 250, autoHop: false, fire: false, fire2: false, reload: false };
    this.match = null; this.host = !net; this.join = Date.now(); this.lastHostSeen = 0;
    if (net) {
      net.onState = (id, o, t) => this.active && this.net === net && this.receive(id, o, t);
      net.onLeave = id => this.dropPeer(id);
      const ok = await net.join(code); if (this.me !== me) return false; if (ok === false) { this.stop(); return net.error || 'error'; }
      this.rekey();
      // Listen before speaking, so an existing match keeps its host.
      const t0 = performance.now(), wait = net.kind === 'room' ? 2200 : 900;
      while (performance.now() - t0 < wait && !((this.match || this.wants) && performance.now() - t0 > 350)) { await new Promise(r => setTimeout(r, 60)); if (this.me !== me) return false; }
      this.rekey();
      let top = 0; for (const p of this.peers.values()) top = Math.max(top, p.join); this.join = Math.max(Date.now(), top + 1);
      if (this.peers.size >= MAX_PLAYERS) { this.stop(); return 'full'; } if (!this.match && !this.wants && this.strange) { this.stop(); return 'map'; }
    }
    // The match decides the map, and only a new match takes the one asked for. Nobody spawns before the ground is there.
    for (let i = 0; i < 4; i++) {
      const id = this.wants || (this.match || !isMap(map) ? '' : map); this.wants = ''; if (!id || id === this.world.map.id) break;
      const ok = await this.openMap(id); if (this.me !== me) return false; if (!ok) { this.stop(); return 'error'; }
      for (const t0 = performance.now(); net && this.peers.size && !this.match && !this.wants && performance.now() - t0 < 1500;) { await new Promise(r => setTimeout(r, 60)); if (this.me !== me) return false; } // the host speaks again
    }
    this.elect(); if (!this.match) this.newMatch();
    if (this.match.mode) { let b = 0, o = 0; for (const e of this.list) if (e !== me && e.kind !== 'remotebot') e.team === 1 ? b++ : e.team === 2 && o++; me.team = b < o || b === o && this.match.mode !== 3 ? 1 : 2; } // the first one in bomb defusal attacks
    if (watch) { this.remove(me); me.respawn = Infinity; const [x, y, z, , , , X, , Z] = this.world.map.shots[0]; Object.assign(this.cam, { x, y, z, yaw: Math.atan2(x - X, z - Z), pitch: 0 }); } // an onlooker has a camera and nothing else: no body, no team, no score
    if (this.host) this.balance();
    if (!watch) { this.spawn(me); this.view.setVisible(true); } this.R.fx.clear?.(); this.sim?.reset(); if (this.match.mode >= 2 && this.match.rs) this.sitOut(me);
    return true;
  }
  stop() {
    this.straighten();
    if (this.net) { this.net.onState = this.net.onLeave = () => {}; this.net.leave(); }
    for (const e of [...this.list]) this.remove(e);
    for (const c of this.corpses) this.retire(c.model); this.corpses.length = 0; this.world.smokes = this.smokes = []; this.world.dyn = []; this.R.fx.smokeClear?.(); this.active = false; this.net = null; this.frameAt = undefined; this.me = this.spec = this.held = null; this.watching = false; this.peers.clear(); this.nades.length = 0; this.match = null; this.host = false; for (const m of this.nadeMeshes) m.visible = false; this.view.setVisible(false); this.bomb.stop(); this.drops.clear();
  }
  add(e) { this.ents.set(e.id, e); this.list.push(e); e.model = this.takeModel(); e.model.reset(); e.model.root.visible = false; e.modelTeam = -1; e.modelW = -1; return e; }
  remove(e) { this.ents.delete(e.id); const i = this.list.indexOf(e); if (i >= 0) this.list.splice(i, 1); this.retire(e.model); }
  takeModel() { return this.free.pop() || (this.corpses.length ? this.unlay(this.corpses.shift().model) : this.makeModel()); }
  unlay(m) { if (m.taken) this.sim?.release(m); m.taken = false; m.near = 1; m.setRagdoll?.(false); m.setGunVisible?.(true); m.setFade?.(1); m.root.visible = false; m.reset(); return m; }
  retire(m) { this.free.push(this.unlay(m)); }
  // The body stays where it fell; the player walks on in a fresh one.
  // Whoever comes back leaves his body behind. Not in the round modes: everybody comes back at once, to a clean street.
  leaveBody(e) { if (!(e.dead > 0) || !e.shown || this.match?.mode >= 2) { this.unlay(e.model); return; } this.corpses.push({ model: e.model, at: e.dead }); if (this.corpses.length > CORPSES) this.retire(this.corpses.shift().model); e.model = this.takeModel(); e.model.reset(); e.model.root.visible = false; e.modelTeam = e.modelW = -1; }
  rekey() { const me = this.me, id = this.net?.id; if (id && id !== me.id) { this.ents.delete(me.id); this.bomb.rules.rename(me.id, id); me.id = id; this.ents.set(id, me); } }
  // Once a second: follow id changes after a reconnect, drop ghosts, and take over from a host that went silent.
  upkeep() {
    if (!this.active || !this.net || !this.match) return; this.rekey(); const now = performance.now();
    for (const [id, p] of [...this.peers]) if (now - p.at > 15000) this.dropPeer(id);
    this.elect(); if (this.host) { this.balance(); this.even(); }
    if (this.match.mode >= 2 && this.list.length < 2 && !this.watching && this.time > (this.loneAt || 0)) { this.loneAt = this.time + 20; this.ui.banner('Waiting for an opponent', 'The round starts when somebody joins', 4000); }
  }
  dropPeer(id) {
    const p = this.peers.get(id); this.peers.delete(id); const e = this.ents.get(id); if (e && e.kind === 'remote') this.remove(e);
    if (p && this.active) { this.ui.chatLine('', `${p.name} left`, 0); this.elect(); if (this.host) this.balance(); }
  }
  // Rigid bodies are decoration. If their engine ever fails, it is dropped and the match goes on with the plain animations.
  setSim(sim) {
    if (!sim) { this.sim = null; return; }
    const g = this, guard = {}; for (const k of ['ragdoll', 'release', 'bullet', 'blast', 'dropGun', 'dropMag', 'shell', 'players', 'step', 'reset', 'cull']) guard[k] = function (...a) { if (g.sim !== guard) return false; try { return sim[k](...a); } catch (e) { g.dropSim(sim, k, e); return false; } };
    guard.raw = sim; this.sim = guard;
  }
  dropSim(sim, where, e) {
    this.sim = null; console.error('Rigid bodies failed in', where, e); this.fault = `${where}: ${e?.message || e}`.slice(0, 90);
    for (const c of [...this.corpses]) if (c.model.taken) { this.corpses.splice(this.corpses.indexOf(c), 1); this.retire(c.model); }
    for (const t of this.list) if (t.model?.taken) { t.model.taken = false; t.model.setRagdoll?.(false); }
    try { sim.dispose(); } catch { /* the engine is already gone */ } this.ui.chatLine('', `Body physics switched off (${this.fault})`, 0);
  }
  // Whose eyes the picture is drawn from: mine, or those of the player I am watching. Looks and sound only, never a rule.
  get eyes() { return !this.spec || this.me.alive ? this.me : this.spec; }
  isFoe(a, b) { return a !== b && (!this.match?.mode || a.team !== b.team); }

  // ---------- host duties ----------
  // A page can be visible yet not drawn (a covered window, a collapsed panel). Its world stands still, so it must not run the bots.
  asleep() { return document.hidden || this.frameAt !== undefined && performance.now() - this.frameAt > 1000; }
  // Called from a timer that also runs in hidden tabs. While nobody is drawing, the rules go on without a picture: the player stands
  // where they stood and can be hit, die and respawn, instead of vanishing from everyone else's match.
  idle() {
    if (!this.net || !this.match || !this.me?.life) return; const now = performance.now();
    if (!document.hidden && !(now - this.frameAt > 500)) { this.idleAt = 0; return; }
    const dt = Math.min(1.2, (now - (this.idleAt || now)) / 1000), c = this.me.cmd; this.idleAt = now; c.f = c.s = 0; c.jump = c.duck = c.walk = c.fire = c.fire2 = c.reload = c.use = false;
    for (const e of this.list) if (e.buf) this.interpolate(e, now, dt);
    for (this.acc += dt; this.acc >= TICK && this.active;) { this.acc -= TICK; this.tick(this.n = (this.n | 0) + 1); }
  }
  elect() {
    if (!this.net) { this.host = true; return; }
    // The oldest player who is looking hosts. With nobody looking, the oldest of all; and whoever is still on the way in never outranks a match that exists.
    const now = performance.now(), pick = any => {
      let best = this.peers.size && (!this.me.life || !any && this.asleep()) ? null : { j: this.join, id: this.me.id };
      for (const [id, p] of this.peers) if ((any || !p.hidden) && !p.stalled && (p.hosts || !p.map || p.map === this.world.map.id) && now - p.at < 3500 && (!best || p.join < best.j || (p.join === best.j && id < best.id))) best = { j: p.join, id };
      return best;
    }, best = pick(false) || pick(true);
    this.hostId = best ? best.id : this.me.id; const was = this.host; this.host = this.hostId === this.me.id;
    if (this.host && !was) { // adopt the previous host's bots where they stand
      for (const e of [...this.list]) if (e.kind === 'remotebot') { this.makeBot(e); }
      if (this.match) this.match.end = this.time + this.match.left;
    } else if (!this.host && was) for (const e of [...this.list]) if (e.kind === 'bot') { if (this.match?.mode === 3) { e.kind = 'remotebot'; e.buf = null; } else this.remove(e); } // one life: a bot has to outlive a short handover
  }
  newMatch() {
    const o = this.opts, first = o.mode === 3 ? BUY : o.mode === 2 ? FREEZE : 600; this.match = { id: (Math.random() * 1e9) | 0, mode: o.mode, limit: o.mode >= 2 ? 7 : o.mode ? 60 : 30, end: this.time + first, left: first, phase: 0, bots: o.bots, diff: o.diff, round: 1, rs: 0, sa: 0, sb: 0 };
    this.resetScores(); this.bomb.fresh(); this.drops.clear();
  }
  resetScores() { for (const e of this.list) if (e.owned) { e.kills = e.deaths = 0; if (!this.match.mode) e.team = 0; else if (!e.team) e.team = e === this.me ? 1 : 2; } this.prev = null; this.sentWarn = false; }
  balance() {
    const m = this.match; if (!m) return; let humans = 1; for (const p of this.peers.values()) if (p.seen && !p.away) humans++;
    const want = this.watching ? clamp(m.bots + 1, 2, 10) : clamp(m.bots + 1 - humans, 0, 9), bots = this.list.filter(e => e.kind === 'bot');
    for (let i = bots.length; i > want; i--) { const c = [0, 0, 0]; if (m.mode) for (const e of this.list) c[e.team]++; const k = bots.findLastIndex(b => !m.mode || b.team === (c[1] > c[2] ? 1 : 2)); this.remove(bots.splice(k < 0 ? bots.length - 1 : k, 1)[0]); }
    for (let n = 0, i = bots.length; i < want; n++) {
      const id = 'b' + n; if (this.ents.has(id)) continue; i++;
      const e = this.add(new Entity(id, BOT_NAMES[n % BOT_NAMES.length], 'bot'));
      if (m.mode) { let a = 0, b = 0; for (const q of this.list) q.team === 1 ? a++ : q.team === 2 && b++; e.team = a <= b ? 1 : 2; }
      this.makeBot(e); this.spawn(e); if (m.mode === 3 && m.rs) this.sitOut(e);
    }
  }
  // People come and go, so sides drift apart. An empty side is filled at once, otherwise only between rounds (or, in deathmatch, with
  // someone who is dead anyway, or with anybody once it has lasted). Bots move before people, and the last to arrive before the others.
  even(pause = false) {
    const m = this.match; if (!this.host || !m?.mode || m.phase || this.time < (this.evenAt || 0)) return;
    for (let k = 0; k < 9; k++) {
      let a = 0, b = 0; for (const e of this.list) e.team === 1 ? a++ : b++; if (Math.abs(a - b) < 2) { this.unevenAt = 0; return; }
      const big = a > b ? 1 : 2, now = pause || !a || !b || m.mode === 1 && this.time - (this.unevenAt ||= this.time) > 12; let best = null, score = -1;
      for (const e of this.list) {
        if (e.team !== big || !now && (m.mode > 1 || e.alive)) continue; const age = e === this.me ? this.join : this.peers.get(e.id)?.join || 0;
        const s = (e.kind === 'bot' ? 4 : 0) + (e.alive ? 0 : 1) + (this.bomb.rules.bomb.carrier === e.id ? 0 : 2) + age / 1e14; if (s > score) { score = s; best = e; }
      }
      if (!best) return; if (!best.owned) { this.evenAt = this.time + 2; this.push([EV.team, best.id, 3 - big], 1.5); return; } this.reteam(best, 3 - big, pause);
    }
  }
  reteam(e, team, pause) {
    const b = this.bomb.rules.bomb; e.team = team; if (this.host && this.match.mode === 3 && b.carrier === e.id) { b.state = 0; b.carrier = ''; } // someone else gets it
    if (e.kind === 'me') this.ui.chatLine('', `Teams evened out: you are ${this.match.mode === 3 ? (team === 1 ? 'a defender, in blue' : 'an attacker, in orange') : team === 1 ? 'on the blue side' : 'on the orange side'} now`, 0);
    if (!pause) { this.spawn(e); if (e.kind === 'me') this.view.setVisible(true); }
  }
  makeBot(e) {
    e.kind = 'bot'; e.buf = null; const n = +e.id.slice(1) || 0, body = newBody(e.x, e.y + .1, e.z); body.duck = false; e.body = body; e.prev = { x: e.x, y: e.y, z: e.z, eye: 64 };
    e.brain = new BotBrain(this.nav, this.world, this.match?.diff ?? 1, (Math.random() * 1e9) | 0); e.gun = new Arsenal(this.gunEvents(e)); e.phase = n % 2; e.stamp = this.time; // drawn from here until its first tick, which on a fast display comes after the first frame
    e.cmdA = { reload: false, fire: false, fire2: false, scope: false }; e.see = { body, yaw: 0, pitch: 0, weapon: 0, ammo: 0, reloading: false, hp: 100, primary: 0, secondary: 5, punchP: 0, punchY: 0 };
    const p = [0, 1, 3, W.GALIL, 2, 1, 0, W.NOVA, W.SCOUT, 0][n % 10]; e.loadout = { primary: p, secondary: [5, 4, W.GLOCK][n % 3] }; e.gun.give(p, e.loadout.secondary); e.weapon = p; if (e.alive) e.hp = e.hp || 100; e.respawn = this.time + 1 + n * .15; if (this.match?.mode === 3) this.bomb.takeOver(e);
  }

  // ---------- life cycle ----------
  pickSpawn(e) {
    const NAV = this.world.map.baked.NAV, spawns = this.world.map.spawns; let best = null, score = -1e9; const elim = this.match.mode >= 2, side = this.match.mode === 3 ? this.bomb.attacking(e) ? -1 : 1 : (e.team === 1) === !!(this.match.round & 1) ? -1 : 1; // sides swap every round, in bomb defusal the people do at half time
    const area = spawns[side < 0 ? 0 : 1], out = n => n[0] < area.x0 || n[0] > area.x1 || n[2] < area.z0 || n[2] > area.z1 || Math.abs(n[1] - (area.y || 0)) > 20;
    for (let i = 0; i < (elim ? 160 : 28); i++) {
      const n = NAV[(Math.random() * NAV.length) | 0]; if (n[1] > (this.world.map.tiers?.at(-1) ?? 100) || n.length < 9 || elim && out(n)) continue; let near = 1600, s = Math.random() * 150;
      for (const o of this.list) if (o !== e && o.alive) {
        const d = Math.hypot(o.x - n[0], o.z - n[2]); if (!this.isFoe(e, o)) { if (d < 60) s -= 900; else if (d < 700) s += 80; continue; }
        near = Math.min(near, d); if (d < 2200 && this.world.clear(o.x, o.y + 60, o.z, n[0], n[1] + 60, n[2])) s -= 700;
      }
      s += Math.min(near, 1100); if (s > score) { score = s; best = n; }
    }
    return best || elim && NAV.find(n => !out(n)) || NAV[0];
  }
  spawn(e, primary = -1, secondary = -1) {
    const n = this.pickSpawn(e); Object.assign(e.body, newBody(n[0], n[1] + .5, n[2])); e.prev.x = e.x = e.rx = n[0]; e.prev.y = e.y = e.ry = n[1]; e.prev.z = e.z = e.rz = n[2]; e.prev.eye = e.eye = 64; e.prev.yaw = undefined;
    // face the longest view
    let far = 0, yaw = 0; for (let i = 0; i < 12; i++) { const a = i * .5236, f = this.world.trace(n[0], n[1] + 60, n[2], n[0] - Math.sin(a) * 2000, n[1] + 60, n[2] - Math.cos(a) * 2000).f; if (f > far) { far = f; yaw = a; } }
    e.yaw = yaw; e.pitch = 0; e.hp = 100; e.armor = 100; e.alive = true; e.life = (e.life + 1) & 1023; e.protectUntil = this.time + PROTECT; e.protect = true; e.spawnedAt = this.time; e.stride = 0; e.lightAt = 0;
    e.blind = 0; e.gun.endless = e.kind === 'bot' || this.match.mode < 2; e.gun.give(primary < 0 ? e.loadout.primary : primary, secondary < 0 ? e.loadout.secondary : secondary); if (this.match.mode === 3) this.bomb.outfit(e, true); e.weapon = e.gun.cur; this.leaveBody(e); e.dead = 0;
    if (e.brain) e.brain.reset();
    if (e.kind === 'me') { this.punch.reset(); this.view.setTeam(e.team); this.view.equip(e.weapon); this.ui.death(null); this.fight.clear(); this.A.play('respawn'); this.R.setFov(this.fov()); this.killer = null; }
  }
  sitOut(e) { e.alive = false; e.hp = 0; e.dead = -99; e.respawn = Infinity; e.model.root.visible = false; if (e.kind === 'me') { this.view.setVisible(false); this.killer = null; } }
  frozen() { return this.match.mode >= 2 && this.match.rs === 0; } // after a round is won you can still move and shoot
  setLoadout(l) {
    const me = this.me; if (!me) return; me.loadout = l; if (this.match?.mode === 3) return; // guns are bought
    me.wants = true;
    if (me.alive && (this.time - me.spawnedAt < 12 || me.protect || this.frozen())) { me.gun.give(l.primary, l.secondary); this.view.equip(me.gun.cur); }
  }

  // ---------- weapons ----------
  gunEvents(e) {
    const mine = () => e === this.eyes, { A, view } = this, at = (n, g = 1) => A.play(n, { x: e.x, y: e.y + 50, z: e.z, gain: g }), own = n => (mine() ? A.play(n) : at(n, .7));
    return {
      fire: (w, dy, dp) => this.fire(e, w, e.yaw + dy, e.pitch + dp),
      melee: heavy => {
        e.protect = false; if (mine()) view.melee(heavy); this.shooter = e; own('knife'); this.push([EV.shot, e.id, 6, 0, 0], .3);
        e.model.fire(); const h = melee(this.world, this.list, e, e.x, e.y + e.eye, e.z, e.yaw, e.pitch, heavy, this.foe); if (h) { this.dealt(e, h.e, h.dmg, 1, 6, -Math.sin(e.yaw), 0, -Math.cos(e.yaw)); this.R.fx.blood(h.e.x, h.e.y + 46, h.e.z, h.e.x - e.x, 0, h.e.z - e.z); at('knifehit'); }
      },
      nadeStart: () => { if (mine()) { view.throwNade(); A.play('pin'); } },
      nade: kind => {
        const c = Math.cos(e.pitch + .12), v = 720, o = [e.x - Math.sin(e.yaw) * 14, e.y + e.eye - 4, e.z - Math.cos(e.yaw) * 14, -Math.sin(e.yaw) * c * v + e.body.vx * .9, Math.sin(e.pitch + .12) * v + 60 + e.body.vy * .5, -Math.cos(e.yaw) * c * v + e.body.vz * .9].map(Math.round);
        if (!this.world.clear(e.x, e.y + e.eye - 4, e.z, o[0], o[1], o[2])) { o[0] = Math.round(e.x); o[2] = Math.round(e.z); }
        this.throwNade(e, o, kind); this.push([EV.nade, e.id, kind, ...o], 1);
      },
      dry: () => own('dry'), load: () => mine() ? A.play('shellin') : at('shellin', .7),
      reload: (w, s, n) => { if (mine()) view.reload(s, n); if (n) { e.magdrop = e.magout = e.magin = 0; e.boltAt = n === WEAPONS[w].mag ? this.time + s - .3 : 0; e.boltName = 'pump'; return; } this.cue(e, w, s); e.magdrop = this.time + s * .28; },
      draw: w => { e.weapon = w; e.magdrop = e.magout = e.magin = e.boltAt = 0; if (mine()) { view.cancelReload(); view.equip(w); A.draw(w); } else if (!isNade(w)) at('draw', .6); },
      scope: l => { e.scoped = l > 0; if (mine()) { if (l || !(this.glass > 0)) { this.glass = 0; this.R.setFov(this.fov()); } if (l) A.play('scope'); } else if (l) at('scope', .8); },
    };
  }
  fire(e, w, yaw, pitch) {
    if (WEAPONS[w].pellets) { yaw = shotAngle(wrap(yaw)); pitch = shotAngle(clamp(pitch, -1.6, 1.6)); } // exactly what the others get to read: the pellets come from it
    e.protect = false; this.push([EV.shot, e.id, w, Math.round(wrap(yaw) * 1e4), Math.round(pitch * 1e4)], .3);
    this.cast(e, w, yaw, pitch, true);
  }
  // One path for every shot, mine or replicated. Only the owner's copy deals damage.
  // Rules first, looks second: damage, score and the sound of the shot never wait for an effect, and a broken effect stays an effect.
  cast(e, w, yaw, pitch, real) {
    const cp = Math.cos(pitch), dx = -Math.sin(yaw) * cp, dy = Math.sin(pitch), dz = -Math.cos(yaw) * cp, mine = e === this.eyes, { R, A } = this; this.shooter = e;
    if (mine && e.scoped) { this.glass = HOLD + EASE; this.glassFov = this.fov(); this.glassLevel = e.gun?.scope || 1; }
    if (!mine) { e.model.fire(); e.model.muzzleWorld(v3); } else { this.face(e); this.view.muzzleWorld(R.camera, v3); }
    const mx = v3.x, my = v3.y, mz = v3.z; this.shot = { e, w, real, mx, my, mz, mine }; this.path.hit = this.onBullet ??= (...a) => this.struck(...a);
    A.shot(w, mx, my, mz, mine, mine ? 0 : this.occ(mx, my, mz) * .55); // gunfire carries through walls better than footsteps
    if (WEAPONS[w].pellets) this.scatter(e, w, yaw, pitch); else bullet(this.world, this.list, e, w, e.x, e.y + e.eye, e.z, dx, dy, dz, this.foe, this.path);
    if (w !== 5 && !(mine && e.scoped)) R.fx.muzzle(mx, my, mz, dx, dy, dz, FLARE[w] ?? 1);
    if (PUMP[w]) { e.casing = this.time + PUMP[w]; e.boltHeard = this.time + (BOLT_AT[w] ?? PUMP[w]); } else this.shell(e, w, mx, my, mz, dx, dy, dz, mine);
    if (mine) { this.view.fire(); this.punch.shot(w); }
    this.noise(e, 1);
  }
  // A shell full of pellets. Whoever is hit by several is struck once, with all of the damage, where most of it went in: one wound, one message.
  scatter(e, w, yaw, pitch) {
    const n = WEAPONS[w].pellets, r = pellets(w, yaw, pitch), H = this.hurtBy ??= []; H.n = 0; this.path.hit = this.onPellet ??= (...a) => this.pellet(...a);
    for (let i = 0; i < n; i++) { this.shot.pellet = i; bullet(this.world, this.list, e, w, e.x, e.y + e.eye, e.z, r[i * 3], r[i * 3 + 1], r[i * 3 + 2], this.foe, this.path); }
    for (let i = 0; i < H.n; i++) { const h = H[i], t = h.t, k = h.by.indexOf(Math.max(...h.by)), o = k * 6; h.t = null; this.struck(t, h.by[0] + h.by[1] + h.by[2] + h.by[3], k, ...h.at.slice(o, o + 6)); }
  }
  pellet(t, dmg, part, x, y, z, dx, dy, dz) {
    const H = this.hurtBy; let i = 0; while (i < H.n && H[i].t !== t) i++; const h = H[i] ??= { t: null, by: [0, 0, 0, 0], at: new Array(24).fill(0) }; if (i === H.n) { H.n++; h.t = t; h.by.fill(0); }
    h.by[part] += dmg; const o = part * 6; h.at[o] = x; h.at[o + 1] = y; h.at[o + 2] = z; h.at[o + 3] = dx; h.at[o + 4] = dy; h.at[o + 5] = dz;
  }
  struck(t, dmg, part, x, y, z, dx, dy, dz) {
    const s = this.shot, l = t.last; l.x = x - (t.rx ?? t.x); l.y = y - (t.ry ?? t.y); l.z = z - (t.rz ?? t.z); l.at = this.time; if (s.real) this.dealt(s.e, t, dmg, part, s.w, dx, dy, dz); const own = s.e === this.eyes; this.R.fx.blood(x, y, z, dx, dy, dz, part === 0, POWER[s.w] ?? 1); if (t.kind !== 'me') this.A.play(own && part ? 'thwack' : 'flesh', { x, y, z, near: own, gain: own ? clamp(.75 + dmg / 200, .8, 1.3) : .8 });
    const r = this.world.trace(x, y, z, x + dx * 90, y + dy * 90, z + dz * 90); if (r.f < 1 && !r.startSolid) this.R.fx.splat?.(x + dx * 90 * r.f, y + dy * 90 * r.f, z + dz * 90 * r.f, r.nx, r.ny, r.nz);
    if (t.alive) { this.flinchBody(t, part, dx, dy, dz, s.w, dmg); if (t.kind !== 'me' && !t.protect) this.A.pain?.(t.id, dmg, t.x, t.y + 62, t.z); }
  }
  flinchBody(t, part, dx, dy, dz, w, dmg) { const l = t.last; l.part = part; l.dx = dx; l.dy = dy; l.dz = dz; l.w = w; if (t.kind !== 'me') t.model.hit?.(part, dx, dz, clamp(dmg / 40, .3, 2.1)); }
  impact(x, y, z, nx, ny, nz, m, exit) { this.R.fx.impact(x, y, z, nx, ny, nz, m, exit); if (!exit && !(this.shot?.pellet > 1) && dist(x, y, z, this.cam) < 1500) this.A.play(SURF[m], { x, y, z }); }
  leg(x0, y0, z0, x1, y1, z1, dx, dy, dz, n) {
    const s = this.shot, L = Math.hypot(x1 - x0, y1 - y0, z1 - z0); this.sim?.bullet(x0, y0, z0, dx, dy, dz, L, PUSH[s.w] ?? .5); if (s.pellet % 3) return; // one streak for three pellets
    if (n) { this.R.fx.ricochet?.(x0, y0, z0, dx, dy, dz); this.A.play('ricochet', { x: x0, y: y0, z: z0 }); if (L > 60) this.R.fx.tracer(x0, y0, z0, x1, y1, z1); }
    else if (s.w !== 5 && Math.hypot(x1 - s.mx, y1 - s.my, z1 - s.mz) > 120) this.R.fx.tracer(s.mx, s.my, s.mz, x1, y1, z1);
    if (!s.mine) { // a round passing close to your head cracks
      const c = this.cam, t = clamp((c.x - x0) * dx + (c.y - y0) * dy + (c.z - z0) * dz, 0, L), px = x0 + dx * t, py = y0 + dy * t, pz = z0 + dz * t, d = dist(px, py, pz, c);
      if (t > 120 && d < 90 && this.eyes.alive) this.A.play('bullet_crack', { x: px, y: py, z: pz, gain: 1 - d / 130 });
    }
  }
  shell(e, w, mx, my, mz, dx, dy, dz, mine) {
    const s = Math.sin(e.yaw), c = Math.cos(e.yaw), k = 90 + Math.random() * 50, up = 90 + Math.random() * 50; if (mine) this.view.ejectWorld(this.R.camera, v3); else v3.set(mx - dx * 18, my - dy * 18 + 1, mz - dz * 18);
    if (!mine && dist(v3.x, v3.y, v3.z, this.cam) > 1100) return; const a = [v3.x, v3.y, v3.z, c * k + e.vx, up, -s * k + e.vz]; this.sim ? this.sim.shell(w, ...a) : this.R.fx.shell(...a);
  }
  // The camera still stands where it was in the last picture. In a quick turn that is degrees away, and the flash would hang beside the barrel.
  face(e) { const c = this.R.camera, g = e.gun, k = Math.PI / 180; c.position.set(this.cam.x, this.cam.y, this.cam.z); c.rotation.set(e.pitch + (g?.viewP || 0) * k, e.yaw - (g?.viewY || 0) * k, 0, 'YXZ'); c.updateMatrixWorld(); }
  // A gun worked by hand opens and throws out the spent case.
  pumpOut(e) { const mine = e === this.eyes, cp = Math.cos(e.pitch); if (!mine) e.model.muzzleWorld(v3); this.shell(e, e.weapon, v3.x, v3.y, v3.z, -Math.sin(e.yaw) * cp, Math.sin(e.pitch), -Math.cos(e.yaw) * cp, mine); }
  // How muffled a sound is: open line of sight, or walls in between.
  occ(x, y, z) { const c = this.cam; return this.world.trace(c.x, c.y, c.z, x, y, z).f > .98 ? 0 : .75; }
  sees(a, b) { return this.world.clear(a.x, a.y + 60, a.z, b.x, b.y + 60, b.z) && !smokeBlocks(this.world, a.x, a.y + 60, a.z, b.x, b.y + 50, b.z); }
  noise(e, loud) { if (this.host) for (const b of this.list) if (b.brain && b.kind === 'bot' && b.alive && this.isFoe(e, b)) { const d = Math.hypot(b.x - e.x, b.z - e.z); if (d < (loud === 1 ? 2400 : 900)) b.brain.hear(e.x, e.y, e.z, loud); } }
  // The shooter's machine calls this; the victim's owner has the final say.
  dealt(src, t, dmg, part, w, dx = 0, dy = 0, dz = 0) {
    if (t.protect) return; dmg = Math.round(dmg * 10) / 10;
    if (src === this.eyes && this.isFoe(src, t)) { // the world tells you that you hit: blood, a flinch, the thud, the ring of a helmet. Markers are a setting
      if (part === 0) this.A.play(this.match.mode === 3 && !t.helmet ? 'skull' : 'headshot', { x: t.x, y: t.y + LIFT[0], z: t.z, near: true }); if (this.ui.settings.hitMarks) { this.ui.hitmarker(part === 0, false); if (part) this.A.play('hit'); }
    }
    if (src === this.me && t !== src && !t.protect) { const c = part !== 3 && !(this.match.mode === 3 && part === 0 && !t.helmet), v = this.guess ??= {}; v.hp = t.hp; v.armor = t.armor; this.tally(t, 0, Math.min(t.hp, applyArmor(v, dmg, w, c))); }
    if (t.owned) this.damage(t, src, dmg, part, w, dx, dy, dz); else this.push([EV.hit, src.id, t.id, dmg, part, w, t.life, Math.round(dx * 100), Math.round(dy * 100), Math.round(dz * 100)], 1.5);
  }
  // What you did and what was done to you in this life, by person: [name, given, times, taken, times]. Shown when you die.
  tally(e, taken, hp) { if (!(hp > 0)) return; const r = this.fight.get(e.id) || [e.name, 0, 0, 0, 0]; r[taken * 2 + 1] += hp; r[taken * 2 + 2]++; this.fight.set(e.id, r); }
  damage(t, src, raw, part, w, dx = 0, dy = 0, dz = 0) {
    if (t === this.me && this.cheats.god) return;
    if (!t.alive || t.protect || this.match?.phase || this.frozen()) return; const covered = part !== 3 && !(this.match.mode === 3 && part === 0 && !t.helmet), padded = covered && t.armor > 0, had = t.hp, lost = applyArmor(t, raw, w, covered);
    if (t === this.me && src && src !== t) this.tally(src, 1, Math.min(lost, had));
    this.flinchBody(t, part, dx, dy, dz, w, raw);
    t.body.tag = Math.min(t.body.tag, w === 2 ? .35 : .55); const shove = isNade(w) ? raw * 3.2 : raw * .25; t.body.vx += dx * shove; t.body.vz += dz * shove; if (isNade(w) && raw > 30) { t.body.vy = Math.max(t.body.vy, 150); t.body.ground = false; }
    // armour steadies the view
    if (t === this.eyes) { this.A.play('hurt'); if (src && src !== t) this.ui.damageFrom(-wrap(Math.atan2(-(src.x - t.x), -(src.z - t.z)) - t.yaw), lost); this.flinch = Math.min(2.4, (this.flinch || 0) + lost * (part === 0 ? .07 : .035) * (padded ? .45 : 1)); this.flinchY = (Math.random() - .5) * lost * .03; if (part === 3) this.view.stumble?.(clamp(raw / 30, .4, 1.4)); }
    if (t.brain && src) t.brain.hurt(src.x, src.y, src.z);
    if (t.hp <= 0) this.die(t, src, w, part); else if (isNade(w) && t.kind !== 'me') this.A.pain?.(t.id, raw, t.x, t.y + 62, t.z);
  }
  die(t, src, w, part) {
    const l = t.last; this.push([EV.die, t.id, src?.id ?? t.id, w, part, t.life, Math.round(l.dx * 100), Math.round(l.dy * 100), Math.round(l.dz * 100)], 1.5); this.onDie(t, src || t, w, part === 0);
    t.deaths++; t.respawn = this.match.mode >= 2 ? Infinity : this.time + RESPAWN + (t.kind === 'bot' ? Math.random() * 1.5 : 0); t.gun.cancel(); this.drops.leave(t);
    if (t.kind === 'me') { this.killer = src; this.view.setVisible(false); this.R.setFov(this.fov()); this.ui.death({ by: src && src !== t ? src.name : 'Yourself', weapon: w, hpLeft: src?.hp ?? 0, fight: [...this.fight.values()], respawnIn: this.match.mode >= 2 ? undefined : RESPAWN }); }
  }
  onDie(t, src, w, head) {
    t.alive = false; t.hp = 0; t.dead = this.time; t.slayer = src; if (src !== t && src.owned) { src.kills++; if (this.match.mode !== 3) src.gun.refill(); }
    if (this.isFoe(src, t)) src.took++; // in this round
    if (this.host && this.match.mode === 3) this.bomb.rules.kill(t.id, this.isFoe(src, t) ? src.id : '', w, this.match.round);
    const mine = src === this.eyes && src !== t;
    if (mine && this.ui.settings.hitMarks) { this.ui.hitmarker(!!head, true); this.A.play('kill'); } this.A.die?.(t.id, !!head, t.x, t.y + 50, t.z, undefined, mine);
    this.ui.kill({ killer: src === t ? '' : src.name, victim: t.name, weapon: w, head: !!head, mine, teamK: src.team, teamV: t.team });
    const dx = t.x - src.x, dz = t.z - src.z, l = Math.hypot(dx, dz) || 1; this.collapse(t, w, dx / l, dz / l, !!head);
  }
  collapse(t, w, dx, dz, head) {
    this.syncModel(t); const m = t.model, L = t.last, x = t.rx ?? t.x, y = t.ry ?? t.y, z = t.rz ?? t.z, sim = this.sim, nade = isNade(w);
    if (t.kind === 'me') { m.root.visible = true; this.poseModel(t, .016); } // my own body has not been drawn until now
    if (!sim) { m.die(dx, dz, head); return; }
    const taken = sim.ragdoll(m, { vx: t.vx, vy: t.vy, vz: t.vz, dx: L.dx || dx, dy: L.dy, dz: L.dz || dz, part: L.part, ...(this.time - L.at < .25 && !nade ? { x: x + L.x, y: y + L.y, z: z + L.z } : { x, y: y + LIFT[L.part] - 18 * t.duckAmt * .7, z }), power: nade ? 2.5 : POWER[w] ?? 1, blast: nade }); m.taken = taken !== false; if (!m.taken) { m.die(dx, dz, head); return; }
    m.setGunVisible?.(false); if (t.weapon === 6) sim.dropGun(t.weapon, x - Math.sin(t.yaw) * 14, y + 48 - 14 * t.duckAmt, z - Math.cos(t.yaw) * 14, t.yaw, t.pitch, t.vx * .8, 30, t.vz * .8);
  }
  throwNade(e, o, kind = 7) { if (this.nades.length >= 6) this.nades.shift(); this.nades.push({ kind, id: ++this.nadeId, age: 0, x: num(o[0]), y: num(o[1]), z: num(o[2]), vx: clamp(num(o[3]), -1500, 1500), vy: clamp(num(o[4]), -1500, 1500), vz: clamp(num(o[5]), -1500, 1500), fuse: NADE.fuse, by: e, team: e.team, spin: 0 }); }
  explode(n) {
    if (n.kind === 8) return this.flash(n); if (n.kind === 9) { if (this.smokes.length > 4) this.smokes.shift(); this.smokes.push({ x: n.x, y: n.y + 40, z: n.z, r: 145, density: 0, age: 0 }); this.R.fx.smoke?.(n.id, n.x, n.y, n.z); this.A.play('smoke_pop', { x: n.x, y: n.y, z: n.z }); return; }
    this.sim?.blast(n.x, n.y, n.z, NADE.radius, 1);
    this.R.fx.explosion(n.x, n.y + 4, n.z); this.A.play('explosion', { x: n.x, y: n.y, z: n.z }); const s = n.by; if (!this.ents.has(s.id)) return;
    const d = Math.hypot(this.eyes.x - n.x, this.eyes.z - n.z); this.shake = Math.max(this.shake || 0, clamp(1 - d / 700, 0, 1));
    if (s.owned) for (const e of [...this.list]) if (e.alive && !e.protect && (e === s || this.isFoe(s, e))) { const q = blast(this.world, n, e); if (q > 1) { const ax = e.x - n.x, ay = e.y + 40 - n.y, az = e.z - n.z, d = Math.hypot(ax, ay, az) || 1; e === s ? this.damage(e, s, q, 1, 7, ax / d, ay / d, az / d) : this.dealt(s, e, q, 1, 7, ax / d, ay / d, az / d); } }
    this.noise(s, 1);
  }

  // Blinds by distance and by how directly you looked at it. Friends and the thrower are not spared.
  flash(n) {
    this.R.fx.flash?.(n.x, n.y + 6, n.z); this.A.play('flashbang', { x: n.x, y: n.y, z: n.z });
    for (const e of this.list) {
      if (!e.owned || !e.alive) continue; const dx = n.x - e.x, dy = n.y + 6 - e.y - e.eye, dz = n.z - e.z, d = Math.hypot(dx, dy, dz); if (d > 1700 || !this.world.clear(e.x, e.y + e.eye, e.z, n.x, n.y + 6, n.z)) continue;
      const cp = Math.cos(e.pitch), dot = (-Math.sin(e.yaw) * cp * dx + Math.sin(e.pitch) * dy - Math.cos(e.yaw) * cp * dz) / d, b = (1 - (d / 1900) ** 2) * (dot > .5 ? 3.4 : dot > 0 ? 1.8 : .55); e.blind = Math.max(e.blind, b);
      if (e === this.eyes) this.A.play('ears', { gain: Math.min(1, b / 3) });
    }
  }

  // ---------- network ----------
  push(ev, keep) { if (!this.net) return; this.events.push({ until: performance.now() + keep * 1000, d: [++this.seq, ...ev] }); if (this.events.length > 60) { const i = this.events.findIndex(e => e.d[1] === EV.shot); this.events.splice(Math.max(0, i), 1); } }
  tellDrop(e, w, mag, res, p, yaw) { this.push([EV.drop, e.id, w, mag, res, ...p, yaw], 1.5); }
  tellTake(e, id) { this.push([EV.take, e.id, id], .8); }
  tellGot(e, d) { this.push([EV.got, e.id, d.w, d.mag, d.res], 1.5); }
  askBuy(item) { this.push([EV.buy, this.me.id, item], 1.5); }
  pack(e) {
    const f = (e.ground ? F.ground : 0) | (e.body.duck ? F.duck : 0) | (e.walk ? F.walk : 0) | (e.gun.reloading ? F.reload : 0) | (e.alive ? F.alive : 0) | (e.scoped ? F.scoped : 0) | (e.protect ? F.protect : 0) | (e.use && e.alive ? F.use : 0);
    const s = [Math.round(e.x * 10) / 10, Math.round(e.y * 10) / 10, Math.round(e.z * 10) / 10, Math.round(wrap(e.yaw) * 1000), Math.round(e.pitch * 1000), f, e.weapon, e.hp, e.kills, e.deaths, e.life, e.team]; if (this.match?.mode === 3) { const m = e.gun.mag; s.push(Math.round(e.armor) | (m[7] ? 128 : 0) | (m[8] ? 256 : 0) | (m[9] ? 512 : 0)); } return s;
  }
  sendState() {
    const me = this.me, now = performance.now(); let i = 0; while (i < this.events.length) this.events[i].until < now ? this.events.splice(i, 1) : i++;
    const o = { n: me.name, j: this.join, h: this.asleep() ? 1 : 0, w: this.world.map.id, u: now - this.idleAt < 1500 ? 1 : 0, t: Math.round(now), p: Math.round(this.net.ping || 0), s: this.pack(me), e: this.events.map(e => e.d) };
    if (this.host && this.match) { const m = this.match; o.m = [m.id, m.mode, m.limit, Math.round(m.left * 10) / 10, m.phase, m.bots, m.diff, m.round, m.rs, m.sa, m.sb]; o.b = this.list.filter(e => e.kind === 'bot').map(e => [e.id, e.name, ...this.pack(e)]); o.d = this.drops.pack(); if (m.mode === 3) { o.k = this.bomb.rules.pack(); o.q = this.bomb.rules.packPurses(this.list); } }
    // stay inside the platform's 4 KiB limit by shedding the oldest cosmetic events first
    while (JSON.stringify(o).length > 3700) { const k = o.e.findIndex(e => e[1] === EV.shot); if (k < 0) { if (!o.e.length) break; o.e.shift(); } else o.e.splice(k, 1); }
    this.net.send(o);
  }
  receive(id, o, at) {
    if (id === this.me?.id || !Array.isArray(o.s)) return; let p = this.peers.get(id);
    const map = o.w === undefined ? 'town' : isMap(o.w) ? o.w : ''; // before there were others, nobody said which
    if (!map) { if (Array.isArray(o.m)) this.strange = true; if (p) this.dropPeer(id); return; } // a newer version of the game, or nonsense
    if (!p) { if (this.peers.size > MAX_PLAYERS) return; this.peers.set(id, p = { seq: -1, off: null, jit: 20, seen: false }); }
    p.at = performance.now(); p.join = num(o.j, Infinity); p.hidden = !!o.h; p.name = text(o.n, 16) || 'Player'; const t = num(o.t); if (p.t !== undefined && t < p.t && p.t - t < 5000) return; // stale
    // A copy whose match clock stands still is paused, whatever it says about itself: it cannot run bots, take hits or respawn.
    const nowMs = performance.now(); if (Array.isArray(o.m) && Array.isArray(o.b) && o.b.length) { if (o.m[3] !== p.left) { p.left = o.m[3]; p.leftAt = nowMs; p.stalled = false; } else if (nowMs - p.leftAt > 2000) p.stalled = true; } else p.stalled = false;
    if ((!p.hidden || o.u) && !p.stalled) p.awake = nowMs; p.away = nowMs - (p.awake ??= nowMs) > 1500;
    const fresh = t !== p.t; p.t = t; const off = at - t;
    if (p.off === null || Math.abs(off - p.off) > 1000) p.off = off; else { p.jit += ((off - p.off) - p.jit) * .05; p.off = off < p.off ? off : p.off + Math.min(.4, (off - p.off) * .01); }
    p.map = map; p.hosts = Array.isArray(o.m);
    if (map !== this.world.map.id) { // Whoever hosts decides where we play. Until one of us has moved, nothing the other says means anything here
      const e = this.ents.get(id); if (e) this.remove(e); this.elect(); if (id !== this.hostId || !p.hosts || this.wants === map || this.me.life && nowMs < (this.followAt || 0)) return;
      this.wants = map; if (this.me.life) { this.followAt = nowMs + 10000; this.ui.chatLine('', 'This match is on another map', 0); this.follow(map); } return;
    }
    if (p.away) { p.seen = true; const gone = this.ents.get(id); if (gone) this.remove(gone); this.elect(); if (Array.isArray(o.e)) for (const ev of o.e) if (Array.isArray(ev) && ev[0] > p.seq) p.seq = ev[0]; return; }
    let e = this.ents.get(id); if (!e) { e = this.add(new Entity(id, p.name, 'remote')); if (p.seen === false && this.match && this.me.life) this.ui.chatLine('', `${p.name} joined`, 0); }
    e.name = p.name; e.ping = clamp(num(o.p), 0, 999); if (fresh) this.snapshot(e, o.s, t, p);
    const first = !p.seen; p.seen = true; this.elect();
    if (id === this.hostId) {
      if (Array.isArray(o.m) && o.m[1] === 3 && !this.host) this.bomb.adopt(o);
      if (Array.isArray(o.m)) this.adoptMatch(o.m); if (!this.host) this.drops.adopt(o.d);
      if (Array.isArray(o.b) && !this.host) {
        const live = new Set(); for (const b of o.b.slice(0, 10)) { if (!Array.isArray(b) || !/^b\d$/.test(b[0])) continue; live.add(b[0]); let q = this.ents.get(b[0]); if (!q) q = this.add(new Entity(b[0], text(b[1], 16), 'remotebot')); q.name = text(b[1], 16); q.kind = 'remotebot'; if (fresh) this.snapshot(q, b.slice(2), t, p); }
        for (const q of [...this.list]) if (q.kind === 'remotebot' && !live.has(q.id)) this.remove(q);
      }
    }
    if (Array.isArray(o.e)) for (const ev of o.e) { if (!Array.isArray(ev) || !(ev[0] > p.seq)) continue; p.seq = ev[0]; if (!first) this.event(id, ev, p); }
    if (first && this.host) this.balance();
  }
  adoptMatch(m) {
    const n = m.map(v => num(v)); const fresh = !this.match || this.match.id !== n[0]; if (fresh) this.match = { id: n[0] };
    Object.assign(this.match, { mode: clamp(n[1] | 0, 0, 3), limit: clamp(n[2], 1, 999), left: n[3], end: this.time + n[3], bots: clamp(n[5], 0, 9), diff: clamp(n[6], 0, 3), sa: clamp(n[9] || 0, 0, 99), sb: clamp(n[10] || 0, 0, 99) }); const rs = clamp(n[8] | 0, 0, 2), rd = n[7] | 0;
    this.opts = { mode: this.match.mode, bots: this.match.bots, diff: this.match.diff }; // the settings belong to the match, so they outlive whoever hosts it
    if (this.match.mode >= 2 && !fresh && this.me.life) { if (rd !== this.match.round) { this.match.round = rd; this.match.rs = rs; this.newRound(); } else if (rs !== this.match.rs) { this.match.rs = rs; this.roundCall(n[11]); } } this.match.round = rd; this.match.rs = rs;
    if (fresh) { this.resetScores(); this.ended = false; if (this.me.life) { this.spawn(this.me); this.view.setVisible(true); } }
    if (n[4] && !this.match.phase && !fresh) this.finish(); this.match.phase = n[4] ? 1 : 0;
  }
  snapshot(e, s, t, p) {
    if (s.length < 12 || s.some(v => !Number.isFinite(v))) return; e.peer = p; if (!e.buf) e.buf = [];
    const b = e.buf.length >= 24 ? e.buf.shift() : new Float64Array(8), f = s[5], last = e.buf[e.buf.length - 1];
    b[0] = t; b[1] = clamp(s[0], -2000, 2000); b[2] = clamp(s[1], -50, 1000); b[3] = clamp(s[2], -2000, 2000); b[4] = s[3] / 1000; b[5] = clamp(s[4] / 1000, -1.6, 1.6); b[6] = f; b[7] = s[10];
    // News of a death overtakes the states sent before it, so "alive" is not believed at once. After a second it is: that death was only known
    // to a host who left before telling the one who plays on.
    const risen = !e.alive && f & F.alive && e.life === s[10] && e.dead > 0 && this.time - e.dead > 1; if (risen) e.alive = true;
    if (risen || last && last[7] !== b[7]) { e.buf.length = 0; e.x = b[1]; e.y = b[2]; e.z = b[3]; this.leaveBody(e); e.dead = 0; } e.buf.push(b);
    this.A.handling?.(e, weaponId(s[6]), !!(f & F.reload), !!(f & F.scoped)); const w = weaponId(s[6]); if (w !== e.weapon) e.magout = e.magin = e.boltAt = 0; else if (f & F.reload && !e.reloading && !WEAPONS[w].shells) this.cue(e, w, WEAPONS[w].reload); e.weapon = w; e.hp = clamp(s[7], 0, 100); e.kills = s[8] | 0; e.deaths = s[9] | 0; if (e.life !== s[10] || !(f & F.alive)) e.alive = !!(f & F.alive); e.life = s[10]; e.team = clamp(s[11] | 0, 0, 2);
    e.protect = !!(f & F.protect); e.reloading = !!(f & F.reload); e.scoped = !!(f & F.scoped); e.walk = !!(f & F.walk); e.use = !!(f & F.use); if (s.length > 12) { e.armor = clamp(s[12] & 127, 0, 100); e.left = s[12] >> 7 & 7; }
  }
  event(from, [, type, a, b, c, d, g, h, i, j], p) {
    // a peer may only speak for itself, or for bots while it is the host
    const speaks = id => id === from || (from === this.hostId && /^b\d$/.test(id)), src = this.ents.get(a);
    if (type === EV.shot && speaks(a) && src && !src.owned) {
      const w = weaponId(b); if (isNade(w)) return; if (w === 6) { src.model.fire(); this.A.play('knife', { x: src.x, y: src.y + 50, z: src.z }); return; }
      this.cast(src, w, num(c) / 1e4, clamp(num(d) / 1e4, -1.6, 1.6), false);
    } else if (type === EV.hit && speaks(a)) { const t = this.ents.get(b); if (t?.owned && t.life === h && src && this.isFoe(src, t)) this.damage(t, src, clamp(num(c), 0, 500), clamp(d | 0, 0, 3), weaponId(g), clamp(num(i) / 100, -1, 1), clamp(num(j) / 100, -1, 1), clamp(num(arguments[1][10]) / 100, -1, 1)); }
    else if (type === EV.die && speaks(a) && src && !src.owned) { const l = src.last; l.part = clamp(d | 0, 0, 3); l.dx = clamp(num(h) / 100, -1, 1); l.dy = clamp(num(i) / 100, -1, 1); l.dz = clamp(num(j) / 100, -1, 1); l.w = c | 0; this.onDie(src, this.ents.get(b) || src, weaponId(c), (d | 0) === 0); }
    else if (type === EV.nade && speaks(a) && src) this.throwNade(src, [c, d, g, h, i, j], clamp(b | 0, 7, 9));
    else if (type === EV.buy) { if (this.host && a === from && src) this.bomb.buy(src, b); }
    else if (type === EV.drop) { if (this.host && speaks(a) && src && !src.owned) this.drops.put(src, b, num(c), num(d), num(g), num(h), num(i), num(j)); }
    else if (type === EV.take) { if (this.host && a === from && src) this.drops.grant(src, b); }
    else if (type === EV.got) { const w = b | 0; if (from === this.hostId && src?.owned && isGun(w)) this.drops.got(src, w, clamp(num(c) | 0, 0, WEAPONS[w].mag), clamp(num(d) | 0, 0, WEAPONS[w].reserve)); }
    else if (type === EV.team) { if (from === this.hostId && src === this.me && this.match?.mode && this.me.life && (b === 1 || b === 2) && b !== src.team) this.reteam(src, b); }
    else if (type === EV.chat) { this.ui.chatLine(p.name, text(a, 120), this.ents.get(from)?.team || 0); this.A.play('chat'); }
  }
  chat(s) { s = text(s, 120).trim(); if (!s) return; this.ui.chatLine(this.me.name, s, this.me.team); this.push([EV.chat, s], 1.5); }

  // ---------- simulation ----------
  tick(n) {
    const me = this.me, dt = TICK; this.time += dt; const live = !this.match.phase && !this.frozen(), W = this.world; W.dyn = this.list; W.smokes = this.smokes;
    if (me.alive) {
      const p = me.prev, b = me.body; p.x = b.x; p.y = b.y + b.smooth; p.z = b.z; p.eye = b.eye;
      const c = me.cmd; c.yaw = me.yaw; c.max = me.gun.maxSpeed; if (!live) { c.f = c.s = 0; c.jump = c.fire = c.fire2 = false; } if (this.match.mode === 3) this.bomb.hands(me, c, live);
      if (this.cheats.noclip) this.fly(b, c, dt); else { step(W, b, c, dt, me); this.separate(me, dt); } this.after(me, c, dt); me.gun.update(dt, c, b); c.reload = false; if (this.cheats.ammo) this.topUp(me.gun);
      me.x = b.x; me.y = b.y; me.z = b.z; me.eye = b.eye;
    } else if (!this.match.phase && this.time > me.respawn) { this.spawn(me); this.view.setVisible(true); }
    if (this.match.mode === 3 && this.host) this.bomb.think(live); this.drops.tick();
    for (let i = 0; i < this.list.length; i++) {
      const e = this.list[i]; if (e.kind !== 'bot' || (n + e.phase) & 1) continue;
      if (!e.alive) { if (!this.match.phase && this.time > e.respawn) this.spawn(e); continue; }
      const b = e.body, h = dt * 2, p = e.prev; p.x = b.x; p.y = b.y + b.smooth; p.z = b.z; p.eye = b.eye; p.yaw = e.yaw; p.pitch = e.pitch; e.stamp = this.time;
      this.enemies.length = 0; if (live) for (const o of this.list) if (o.alive && this.isFoe(e, o)) this.enemies.push(o); this.allies.length = 0; if (this.match.mode) for (const o of this.list) if (o !== e && o.alive && o.team === e.team) this.allies.push(o);
      const s = e.see; s.yaw = e.yaw; s.pitch = e.pitch; s.weapon = e.gun.cur; s.ammo = e.gun.mag[e.gun.cur]; s.reloading = !!e.gun.reloading; s.hp = e.hp; s.blind = e.blind = Math.max(0, e.blind - h); s.mode = Math.min(2, this.match.mode); s.timeLeft = this.match.mode === 3 ? 99 : this.match.left; s.job = this.match.mode === 3 ? live && !(e.job?.on && e.job.urgent) && this.drops.fetch(e) || (e.job?.on ? e.job : null) : undefined; s.allies = this.allies; s.world = W; s.nades = e.nadeCount ??= { 7: 1, 8: 1, 9: 1 }; for (let k = 7; k < 10; k++) s.nades[k] = e.gun.mag[k]; s.primary = e.gun.slots[0]; s.secondary = e.gun.slots[1]; s.punchP = e.gun.pattern(1) * .0174533; s.punchY = -e.gun.pattern(0) * .0174533;
      const c = this.cheats.stop ? still(e) : e.brain.think(s, this.enemies, h, this.time); e.yaw = c.yaw; e.pitch = clamp(c.pitch, -1.5, 1.5); c.max = e.gun.maxSpeed; if (!live) { c.f = c.s = 0; c.fire = false; } e.use = !!c.use && live;
      step(W, b, c, h, e); this.separate(e, h); e.x = b.x; e.y = b.y; e.z = b.z; e.eye = b.eye; this.after(e, c, h);
      if (c.weapon !== undefined && c.weapon !== e.gun.cur) e.gun.select(c.weapon);
      const a = e.cmdA; a.fire = !!c.fire && live; a.reload = !!c.reload; a.scope = !!c.scope; e.gun.update(h, a, b);
    }
    if (!(this.time - this.drawnAt < .15)) for (const e of this.list) { e.rx = e.x; e.ry = e.y; e.rz = e.z; e.hull = undefined; } // nobody is drawing (a tab in the background): hits go by the rules alone
    for (let i = this.nades.length - 1; i >= 0; i--) { const g = this.nades[i], hit = stepNade(this.world, g, dt); if (hit) this.A.play('bounce', { x: g.x, y: g.y, z: g.z, gain: clamp(hit / 400, .15, 1) }); g.age += dt; if (g.fuse <= 0 && (g.kind !== 9 || Math.hypot(g.vx, g.vy, g.vz) < 30 || g.age > 4)) { this.nades.splice(i, 1); this.explode(g); } }
    for (let i = W.smokes.length - 1; i >= 0; i--) { const s = W.smokes[i]; s.age += dt; s.density = s.age < 1 ? s.age : s.age > 15 ? 1 - (s.age - 15) / 3 : 1; if (s.age > 18) W.smokes.splice(i, 1); }
    this.clock();
  }
  topUp(g) { if (this.cheats.ammo === 1 && isGun(g.cur)) g.mag[g.cur] = g.def.mag; if (!g.throwing) for (let k = 7; k < 10; k++) g.mag[k] = 1; g.refill(); }
  separate(e, dt) { // bodies are solid; this only eases apart two that already overlap after a spawn or lag
    const b = e.body; for (const o of this.list) { if (o === e || !o.alive) continue; const dx = b.x - o.x, dz = b.z - o.z; if (Math.abs(dx) < 32 && Math.abs(dz) < 32 && Math.abs(b.y - o.y) < 70) { const d = Math.hypot(dx, dz), k = 1400 * dt; b.vx += (d > .1 ? dx / d : 1) * k; b.vz += (d > .1 ? dz / d : 0) * k; } }
  }
  after(e, c, dt) { // shared consequences of movement for owned bodies
    const b = e.body, own = e === this.eyes; e.vx = b.vx; e.vy = b.vy; e.vz = b.vz; e.ground = b.ground; e.duckAmt = b.duckAmt; e.walk = !!c.walk || b.duck; e.reloading = !!e.gun.reloading; e.weapon = e.gun.cur;
    if (e.protect && this.time > e.protectUntil) e.protect = false;
    if (b.jumped) this.A.jump(e.x, e.y, e.z, own); if (b.landed > 60 && own) this.dip = Math.min(7, b.landed * .014); if (b.landed > 180) { this.A.land(e.x, e.y, e.z, own, b.landed, undefined, this.floor(e)); if (b.landed > 250) this.R.fx.dust(e.x, e.y + 1, e.z); this.noise(e, .4); }
    if (b.landed > 580 && !(own && this.cheats.god)) { const q = (b.landed - 580) * .25; e.hp = Math.max(1, e.hp - Math.floor(q)); }
    if (e.magdrop && this.time > e.magdrop) { e.magdrop = 0; if (e.gun.reloading) this.sim?.dropMag(e.weapon, e.x - Math.sin(e.yaw) * 14, e.y + e.eye - 16, e.z - Math.cos(e.yaw) * 14, e.vx, -20, e.vz); }
    this.cues(e); this.steps(e, dt);
  }
  // The sounds of a reload with a magazine, at the moments of its animation: set here, played by cues() if the reload is still going on.
  cue(e, w, sec) { const q = reloadCues(w, sec); e.magout = this.time + q.out; e.magin = this.time + q.in; e.boltAt = this.time + q.bolt; e.boltName = q.name; }
  cues(e) {
    for (const k of CUES) if (e[k] && this.time > e[k]) { e[k] = 0; if (e.reloading) this.A.play(k === 'boltAt' ? e.boltName : k, e === this.eyes ? undefined : { x: e.x, y: e.y + 50, z: e.z, gain: .7 }); }
  }
  /** How far the present step has come, 0..1, or -1 when it makes no sound: legs and view keep time with what is heard. */
  stepOf(e) { const v = Math.hypot(e.vx, e.vz); return e.ground && v >= 145 && !e.walk ? Math.min(1, e.stride / stepLength(v)) : -1; }
  steps(e, dt) {
    const v = Math.hypot(e.vx, e.vz); if (!e.ground || v < 60) { if (v < 60) e.stride = 40; return; } const run = v >= 145 && !e.walk;
    if ((e.stride += v * dt) > stepLength(v)) { e.stride = 0; this.A.step(this.floor(e), e.x, e.y, e.z, e === this.eyes, run, e === this.eyes ? 0 : this.occ(e.x, e.y + 20, e.z)); if (run) this.noise(e, .4); }
  }
  floor(e) { const r = this.world.trace(e.x, e.y + 8, e.z, e.x, e.y - 12, e.z); return r.brush ? r.brush.top : 0; }
  // Jumps and landings of players simulated elsewhere: only their path tells.
  airs(e) {
    if (e.airLife !== e.life) { e.airLife = e.life; e.stood = e.ground; e.fall = 0; }
    if (e.ground) { if (e.stood === false && e.fall < -180) this.A.land(e.x, e.y, e.z, false, -e.fall, undefined, this.floor(e)); e.fall = 0; } else { if (e.stood && e.vy > 100) this.A.jump(e.x, e.y, e.z, false); e.fall = Math.min(e.fall || 0, e.vy); }
    e.stood = e.ground;
  }
  clock() {
    const m = this.match; m.left = Math.max(0, m.end - this.time); if (m.mode === 3) this.bomb.tick(TICK); if (!this.host) return;
    if (m.phase) { if (m.left <= 0) this.restart(); return; }
    if (m.mode === 2) return this.rounds(m); if (m.mode === 3) return this.bomb.rounds(m);
    const [a, b] = this.scores(); if (m.left <= 0 || a >= m.limit || b >= m.limit) this.endMatch();
  }
  endMatch() { const m = this.match; m.phase = 1; m.end = this.time + END_TIME; m.left = END_TIME; this.finish(); }
  // Elimination, run by the host: freeze, fight, short pause, next round.
  rounds(m) {
    if (m.rs === 0) { if (m.left <= 0) { m.rs = 1; m.end = this.time + ROUND; this.roundCall(); } return; }
    if (m.rs === 2) { if (m.left <= 0) { if (m.sa >= m.limit || m.sb >= m.limit) { m.rs = 0; return this.endMatch(); } m.round++; m.rs = 0; m.end = this.time + FREEZE; m.left = FREEZE; this.balance(); this.even(true); this.newRound(); } return; }
    let n1 = 0, n2 = 0, a = 0, b = 0, h1 = 0, h2 = 0; for (const e of this.list) if (e.team === 1) { n1++; if (e.alive) { a++; h1 += e.hp; } } else { n2++; if (e.alive) { b++; h2 += e.hp; } }
    if (!n1 || !n2) { m.end = this.time + ROUND; return; } // nobody to fight yet
    if (a && b && m.left > 0) return; const win = a === b ? (h1 === h2 ? 0 : h1 > h2 ? 1 : 2) : a > b ? 1 : 2;
    if (win === 1) m.sa++; else if (win) m.sb++; m.rs = 2; m.end = this.time + AFTER; m.win = win; this.roundCall(win);
  }
  // Who made the difference in the round that just ended. Everybody hears of every death, so each machine works it out for itself.
  hero(win) { let s = null; for (const e of this.list) if (e.team === win && e.took > (s ? s.took : 1)) s = e; return s ? `. ${s === this.me ? 'You' : s.name} took out ${s.took}` : ''; }
  newRound() {
    for (const e of this.list) e.took = 0;
    if (this.match.mode === 3) this.bomb.swap();
    for (const c of this.corpses) this.retire(c.model); this.corpses.length = 0; this.sim?.reset(); this.nades.length = 0; this.smokes.length = 0; this.R.fx.smokeClear?.(); this.drops.clear();
    // Elimination: whoever lived keeps the guns in his hands. An empty slot, and everybody who died, gets the chosen loadout;
    // so does someone who has picked another one in the menu since.
    for (const e of [...this.list]) if (e.owned) { const [a, b] = this.match.mode === 2 && e.alive && !e.wants ? e.gun.slots : [-1, -1]; this.spawn(e, a, b); e.protect = e.wants = false; } this.view.setVisible(true); if (!this.watching) this.spec = null; if (this.match.mode === 3) this.bomb.begin();
  }
  roundCall() {
    if (this.match.mode === 3) return this.bomb.call();
    const m = this.match, t = this.me.team; if (m.rs === 1) { this.ui.banner('Fight', `Round ${m.round}`, 1400); this.A.play('round_start'); this.prev = [m.sa, m.sb]; return; } if (m.rs !== 2) return;
    const [a, b] = this.prev || [m.sa, m.sb], win = m.sa > a ? 1 : m.sb > b ? 2 : 0; this.prev = [m.sa, m.sb]; this.ui.banner(win ? (win === 1 ? 'Blue' : 'Orange') + ' wins the round' : 'Round drawn', `${m.sa} : ${m.sb}${this.hero(win)}`, 3200); this.A.play(win === t ? 'round_win' : 'round_lose');
  }
  scores() { // [mine or blue, best other or orange]
    const m = this.match; if (m.mode >= 2) return [m.sa, m.sb]; let a = 0, b = 0; if (m.mode) { for (const e of this.list) e.team === 1 ? a += e.kills : b += e.kills; return [a, b]; }
    const mine = this.eyes; a = mine.kills; for (const e of this.list) if (e !== mine) b = Math.max(b, e.kills); return [a, b];
  }
  finish() {
    const [A, B] = this.match.mode === 3 ? ['Defenders', 'Attackers'] : ['Blue', 'Orange'];
    const [a, b] = this.scores(), won = this.match.mode ? (this.me.team === 1 ? a > b : b > a) : a >= b, tie = a === b;
    if (this.watching) { this.ui.banner(tie ? 'Draw' : this.match.mode ? `${a > b ? A : B} win${this.match.mode === 3 ? '' : 's'}` : 'Match over', this.match.mode ? `${A} ${a} : ${b} ${B}` : `${this.rows()[0].name} finished first with ${Math.max(a, b)} kills`, 6000); this.A.play('win'); return; }
    this.ui.banner(tie ? 'Draw' : won ? 'Victory' : 'Defeat', this.match.mode ? `${A} ${a} : ${b} ${B}` : won ? `You finished first with ${a} kills` : `${this.rows()[0].name} won with ${b} kills`, 6000); this.A.play(won ? 'win' : 'lose');
  }
  rows() { return this.list.map(e => ({ name: e.name, kills: e.kills, deaths: e.deaths, team: e.team, me: e === this.me, bot: e.kind.endsWith('bot'), dead: !e.alive, ping: e.kind === 'me' ? Math.round(this.net?.ping || 0) : e.ping })).sort((x, y) => y.kills - x.kills || x.deaths - y.deaths); }

  // ---------- per frame ----------
  frame(dt) {
    this.frameAt = performance.now(); this.drawnAt = this.time;
    this.acc = Math.min(this.acc + dt, .12); while (this.acc >= TICK) { this.acc -= TICK; this.tick(this.n = (this.n | 0) + 1); if (!this.active) return; }
    const now = performance.now(), f = this.acc / TICK;
    for (const e of this.list) if (e.boltHeard && this.time > e.boltHeard) { e.boltHeard = 0; if (e.alive && PUMP[e.weapon]) this.A.play(WEAPONS[e.weapon].shells ? 'pump' : 'boltpull', e === this.eyes ? undefined : { x: e.x, y: e.y + 50, z: e.z, gain: .7 }); }
    for (const e of this.list) if (e.casing && this.time > e.casing) { e.casing = 0; if (e.alive && PUMP[e.weapon]) this.pumpOut(e); }
    for (const e of this.list) { // somebody else loading shells: only his state says so
      const t = !e.owned && e.alive && e.reloading && WEAPONS[e.weapon].shells; if (!t) { e.shellAt = 0; continue; }
      if (!e.shellAt) e.shellAt = this.time + t[0] + t[1]; else if (this.time > e.shellAt) { e.shellAt += t[1]; this.A.play('shellin', { x: e.x, y: e.y + 50, z: e.z, gain: .7 }); }
    }
    for (const e of this.list) {
      if (e.kind === 'me') continue;
      if (e.kind === 'bot') { const g = e.frac = clamp((this.time - e.stamp + this.acc) / (TICK * 2), 0, 1), p = e.prev, b = e.body; if (e.alive) { e.rx = p.x + (b.x - p.x) * g; e.ry = p.y + (b.y + b.smooth - p.y) * g; e.rz = p.z + (b.z - p.z) * g; } }
      else { this.interpolate(e, now, dt); e.rx = e.x; e.ry = e.y; e.rz = e.z; if (e.alive) { this.airs(e); this.steps(e, dt); this.cues(e); } }
    }
    const me = this.me, p = me.prev, b = me.body, c = this.cam;
    me.blind = Math.max(0, me.blind - dt); this.dip = (this.dip || 0) * Math.exp(-dt * 7); this.dipNow = (this.dipNow || 0) + (this.dip - (this.dipNow || 0)) * Math.min(1, dt * 22);
    this.A.setSpace?.(this.inside(c.x, c.z));
    if (me.alive) { this.spec = null; c.x = p.x + (b.x - p.x) * f; c.y = p.y + (b.y + b.smooth - p.y) * f + p.eye + (b.eye - p.eye) * f; c.z = p.z + (b.z - p.z) * f; c.y -= this.dipNow; c.yaw = me.yaw; c.pitch = me.pitch; me.rx = c.x; me.ry = b.y; me.rz = c.z; }
    else if ((this.watching || this.match.mode >= 2 && this.time - Math.max(me.dead, 0) > 2.2) && this.watch(dt)) { /* camera handled */ }
    else this.fallen(me, this.killer, dt);
    this.punch.step(dt); this.unscope(dt); this.models(dt, now); this.nadeDraw(dt); this.drops.draw(); this.bomb.draw(); if (this.sim) { this.sim.players(this.list); this.sim.step(dt); }
  }
  inside(x, z) { const L = this.world.map.indoor; for (let i = 0; i < L.length; i++) { const a = L[i]; if (x > a.x0 && x < a.x1 && z > a.z0 && z < a.z1) return 1; } return 0; }
  // The view of someone who has just died: step back from the falling body, away from the killer and never through a wall, and turn to the killer.
  fallen(e, k, dt) {
    const c = this.cam, x = e.rx, z = e.rz, y0 = (e.ry ?? e.y) + 50, far = k && k !== e ? Math.atan2(x - k.rx, z - k.rz) : c.yaw; let best = -1, a = 0;
    if (e.fellAt !== e.dead) { // choose the place once: straight back, or to a side when a wall is there
      e.fellAt = e.dead; for (const turn of [0, .5, -.5, 1, -1, 1.6, -1.6]) { const r = this.world.trace(x, y0, z, x + Math.sin(far + turn) * 104, y0 + 22, z + Math.cos(far + turn) * 104).f - Math.abs(turn) * .12; if (r > best + .02) { best = r; a = far + turn; } }
      const f = this.world.trace(x, y0, z, x + Math.sin(a) * 104, y0 + 22, z + Math.cos(a) * 104).f, d = Math.max(0, 104 * f - 12); e.fellX = x + Math.sin(a) * d; e.fellY = y0 + 22 * d / 104; e.fellZ = z + Math.cos(a) * d;
    }
    const m = Math.min(1, dt * 7); c.x += (e.fellX - c.x) * m; c.y += (e.fellY - c.y) * m; c.z += (e.fellZ - c.z) * m; if (!k || k === e) return;
    const y = Math.atan2(-(k.rx - c.x), -(k.rz - c.z)), q = Math.atan2(k.ry + 50 - c.y, Math.hypot(k.rx - c.x, k.rz - c.z)), s = Math.min(1, dt * 4); c.yaw = lerpA(c.yaw, y, s); c.pitch += (q - c.pitch) * s;
  }
  // First person through someone else's eyes, their gun in hand: a living teammate, or anyone once the team is gone or when only watching.
  watch(dt) {
    let e = this.spec; const c = this.cam, there = e && this.ents.has(e.id);
    if (there && !e.alive && e.dead > 0 && (this.time - e.dead < 2 || e.respawn < Infinity)) { this.held = null; this.view.setVisible(false); this.fallen(e, e.slayer, dt); return true; } // see how it ended, and stay with whoever comes back
    if (!there || !e.alive) e = this.spec = this.nextSpec(e); if (!e) { this.view.setVisible(false); return false; }
    const g = e.frac ?? 1, p = e.kind === 'bot' ? e.prev : e, yaw = c.yaw, pitch = c.pitch, cut = this.held !== e || this.heldLife !== e.life;
    c.x = e.rx; c.y = (e.ry ?? e.y) + p.eye + (e.eye - p.eye) * g - this.dipNow; c.z = e.rz; c.yaw = lerpA(p.yaw ?? e.yaw, e.yaw, g); c.pitch = p.yaw === undefined ? e.pitch : p.pitch + (e.pitch - p.pitch) * g;
    if (cut) { // a new pair of eyes
      this.held = e; this.heldLife = e.life; this.dip = this.dipNow = this.flinch = 0; this.punch.reset(); if (this.watching) this.me.team = e.team;
      this.view.cancelReload(); this.view.setTeam(e.team); this.view.equip(e.weapon); this.view.action = null; this.view.setVisible(true); this.R.setFov(this.fov()); // already in hand, so no draw
    } else if (e.weapon !== this.view.weapon) this.view.equip(e.weapon); // bought, or changed on another computer
    else if (!e.gun) { // someone on another computer: only their state arrives, not every action
      if (e.reloading && !this.wasReloading) this.view.reload(WEAPONS[e.weapon].reload, WEAPONS[e.weapon].mag); else if (!e.reloading && this.wasReloading && WEAPONS[e.weapon].shells) this.view.cancelReload(); // how many shells it was is only known at the end if (e.scoped !== this.wasScoped) this.R.setFov(this.fov());
    }
    this.wasReloading = e.reloading; this.wasScoped = e.scoped; this.lookDX = cut ? 0 : wrap(yaw - c.yaw); this.lookDY = cut ? 0 : pitch - c.pitch; return true;
  }
  nextSpec(from, step = 1) {
    const l = this.list, n = l.length, ok = e => e.alive && e !== this.me, mates = !this.watching && l.some(e => ok(e) && e.team === this.me.team), i = Math.max(l.indexOf(from), step < 0 ? 0 : -1);
    for (let k = 1; k <= n; k++) { const e = l[(i + step * k + n * 2) % n]; if (ok(e) && (!mates || e.team === this.me.team)) return e; } return null;
  }
  // What the bot being watched is up to, in a word or two.
  doing(e) { return !e?.brain || !e.alive ? '' : this.frozen() ? 'Getting ready' : e.use ? 'Working on the bomb' : e.blind > .25 ? 'Blinded' : { roam: 'On the move', hold: 'Holding an angle', hunt: 'Hunting', fight: 'Fighting' }[e.brain.state] || ''; }
  nameTags(cam, w, h) { // teammates, projected to the screen
    let n = 0; const on = this.match.mode > 0; for (const e of this.list) { if (n >= 8) break; if (!on || e === this.me || !e.alive || e.team !== this.me.team || e === this.spec) continue; const d = dist(e.x, e.y, e.z, this.cam); v3.set(e.rx ?? e.x, (e.ry ?? e.y) + 82 - 18 * e.duckAmt, e.rz ?? e.z).project(cam); if (v3.z > 1 || Math.abs(v3.x) > 1.1 || Math.abs(v3.y) > 1.1) continue; const t = this.names[n++]; t.name = e.name; t.hp = e.hp; t.x = (v3.x * .5 + .5) * w; t.y = (.5 - v3.y * .5) * h; t.visible = clamp(1.15 - d / 2200, .3, 1); }
    for (; n < 8; n++) this.names[n].visible = 0; return this.names;
  }
  alive(team) { let n = 0; for (const e of this.list) if (e.alive && e.team === team) n++; return n; }
  interpolate(e, now, dt) {
    const B = e.buf, p = e.peer; if (!B?.length || !p) return; const t = now - p.off - clamp(66 + p.jit * 1.6, 80, 220); let i = B.length - 1; while (i > 0 && B[i][0] > t) i--;
    const a = B[i], b = B[i + 1]; let f = 0, q = a; if (b) { f = clamp((t - a[0]) / (b[0] - a[0] || 1), 0, 1); q = b; }
    const o = i > 0 && !b ? B[i - 1] : a, span = ((b ? b[0] - a[0] : a[0] - o[0]) || 33) / 1000, u = b || a, v = b ? a : o; let vx = (u[1] - v[1]) / span, vy = (u[2] - v[2]) / span, vz = (u[3] - v[3]) / span;
    if (Math.hypot(vx, vz) > 900) { vx = vz = 0; f = 1; } const ex = b ? 0 : clamp((t - a[0]) / 1000, 0, .1); // brief extrapolation over a gap
    e.x = a[1] + (q[1] - a[1]) * f + vx * ex; e.y = a[2] + (q[2] - a[2]) * f; e.z = a[3] + (q[3] - a[3]) * f + vz * ex; e.yaw = lerpA(a[4], q[4], f); e.pitch = a[5] + (q[5] - a[5]) * f;
    if (!b && t - a[0] > 300) vx = vy = vz = 0; const k = 1 - Math.exp(-dt * 26); e.vx += (vx - e.vx) * k; e.vy = vy; e.vz += (vz - e.vz) * k; const d = q[6] & F.duck ? 1 : 0; e.duckAmt += clamp(d - e.duckAmt, -dt * 7, dt * 7); e.eye = 64 - 18 * e.duckAmt; e.ground = !!(q[6] & F.ground);
  }
  syncModel(e) { if (e.modelTeam !== e.team) { e.model.setTeam(e.team); e.modelTeam = e.team; } if (e.modelW !== e.weapon) { e.model.setWeapon(e.weapon); e.modelW = e.weapon; } }
  models(dt, now) {
    let i = 0;
    for (const e of this.list) {
      if (now > e.lightAt) { e.lightAt = now + 160 + Math.random() * 60; this.R.sampleLight(e.x, e.y + 45, e.z, e.target); }
      const L = e === this.eyes && e.alive ? this.view.light : e.model.light, k = Math.min(1, dt * 9); L.sun += (e.target.sun - L.sun) * k; L.r += (e.target.r - L.r) * k; L.g += (e.target.g - L.g) * k; L.b += (e.target.b - L.b) * k;
      const m = e.model, show = (e !== this.spec || !e.alive) && (e.kind === 'me' ? !e.alive && e.dead > 0 : e.alive ? e.life > 0 : e.dead > 0) && !(!e.alive && this.time - e.dead > GONE), mine = !e.alive && (e === this.me || e === this.spec) && (this.cam.x - e.rx) ** 2 + (this.cam.z - e.rz) ** 2 < 1500; e.shown = show; m.root.visible = show && !mine; // nobody sees his own body from the inside
      if (!e.alive && e.dead > 0) this.wither(m, this.time - e.dead); this.R.blobs?.set(i++, e.rx ?? e.x, this.floorY(e), e.rz ?? e.z, show && e.alive ? .85 : 0);
      if (e.kind === 'me' && e.alive) { this.syncModel(e); this.poseModel(e, dt); } // not drawn, but others can hit it
      if (!show) continue;
      if (e.kind !== 'me' && e.alive) m.near = this.inSight(m, e.rx ?? e.x, e.ry ?? e.y, e.rz ?? e.z, 66, now) ? 1 : 0; // behind walls the light mesh will do
      if (e.alive) this.syncModel(e); if (e.alive || !m.taken) this.poseModel(e, dt);
    }
    for (; i < 16; i++) this.R.blobs?.set(i, 0, -100, 0, 0);
    for (let j = this.corpses.length - 1; j >= 0; j--) { const c = this.corpses[j], a = this.time - c.at; c.model.near = .35; const at = c.model.bones?.pelvis?.position || c.model.root.position; c.model.root.visible = this.inSight(c.model, at.x, at.y - 6, at.z, 30, now); c.model.chooseLod?.(c.model.root.position); if (!c.model.taken) c.model.update(dt, this.still ??= { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, ground: true, duckAmt: 0, reloading: false, alive: false, protect: false }); this.wither(c.model, a); if (a > GONE) { this.corpses.splice(j, 1); this.retire(c.model); } }
  }
  /** A body that has lain here for `age` seconds dissolves, then lets go of its physics. */
  wither(m, age) { if (age > LIE) m.setFade?.(clamp(1 - (age - LIE) / (GONE - LIE), 0, 1)); if (age > GONE && m.taken) { this.sim?.release(m); m.taken = false; } }
  // Could any part of a body near (x, y, z) come into view within the next moment? Generous on purpose: tests from beside the eye to beside the body.
  inSight(m, x, y, z, tall, now) {
    if (now < (m.sightAt || 0)) return m.inView !== false; const c = this.cam, W = this.world, dx = x - c.x, dz = z - c.z, l = Math.hypot(dx, dz) || 1, sx = -dz / l, sz = dx / l; m.sightAt = now + 90 + Math.random() * 40;
    if (l < 260) return m.inView = true;
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) { const ox = c.x + sx * i * 50, oz = c.z + sz * i * 50; if (i && !W.clear(c.x, c.y, c.z, ox, c.y, oz)) continue; for (let k = 0; k < 2; k++) if (W.clear(ox, c.y, oz, x + sx * j * 45, y + (k ? tall : 12), z + sz * j * 45)) { m.sightAt = now + 350; return m.inView = true; } }
    return m.inView = false;
  }
  poseModel(e, dt) {
    const S = this.pose ??= { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, ground: true, duckAmt: 0, reloading: false, alive: true, protect: false };
    S.x = e.rx ?? e.x; S.y = e.kind === 'me' ? e.y : e.ry ?? e.y; S.z = e.rz ?? e.z; S.yaw = e.kind === 'bot' && e.prev.yaw !== undefined ? lerpA(e.prev.yaw, e.yaw, e.frac) : e.yaw; S.pitch = e.pitch; S.vx = e.vx; S.vz = e.vz; S.ground = e.ground; S.duckAmt = e.duckAmt; S.reloading = e.reloading; S.alive = e.alive; S.hp = e.hp; S.protect = e.protect; S.stride = this.stepOf(e); e.model.update(dt, S); if (e.alive) e.hull = e.model.hull(e.hull);
  }
  floorY(e) { if (e.ground) return e.ry ?? e.y; const r = this.world.trace(e.x, e.y + 10, e.z, e.x, e.y - 200, e.z); return e.y + 10 - 210 * r.f; }
  nadeDraw(dt) { for (let i = 0; i < 6; i++) { const m = this.nadeMeshes[i], g = this.nades[i]; m.visible = !!g; if (!g) continue; m.geometry = this.nadeGeo[g.kind]; m.position.set(g.x, g.y, g.z); g.spin += dt * Math.min(14, Math.hypot(g.vx, g.vz) * .03); m.rotation.set(g.spin, g.spin * .7, 0); } }
  // The eye stays at the lens for an instant after the shot, or you would never see what it did. Looks only: the gun is out of its scope at once.
  get lens() { return this.glass > EASE; }
  unscope(dt) {
    if (!(this.glass > 0)) return; this.glass = this.eyes?.alive ? Math.max(0, this.glass - dt) : 0; if (this.lens) return;
    const u = 1 - this.glass / EASE, to = this.fov(); this.R.setFov(this.glassFov + (to - this.glassFov) * u * u * (3 - 2 * u));
  }
  fov() { // settings use the familiar 4:3 horizontal number
    const e = this.me && this.eyes, l = !e?.alive ? 0 : e.gun ? e.gun.scope : e.scoped ? 1 : 0, h = l ? (WEAPONS[e.weapon].zoom ?? WEAPONS[2].zoom)[l - 1] : this.ui.settings.fov; return 2 * Math.atan(Math.tan(h * Math.PI / 360) * .75) * 180 / Math.PI;
  }
  radarDots() { // teammates always, enemies when near and in view or recently loud
    this.dots.length = 0; const me = this.eyes; for (const e of this.list) { if (e === me || !e.alive) continue; const foe = this.isFoe(me, e); if (foe && !(Math.hypot(e.x - me.x, e.z - me.z) < 1800 && this.sees(me, e))) continue; this.dots.push({ x: e.x, z: e.z, team: e.team, enemy: foe }); } return this.dots;
  }
}
