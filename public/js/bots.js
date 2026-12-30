// Bot navigation and decision making. A brain only produces intent (a movement command, a view angle and trigger state);
// the caller runs the same step() and weapon code for bots as for players. Everything a brain knows about an enemy comes
// from a sight line inside its field of view, a sound, or being hit.
import { MOVE } from './physics.js';
import { W, isGun, isNade } from './weapons.js';
import { stepNade } from './combat.js';

const GRID = 64, PI = Math.PI, TAU = PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const wrap = a => { a = (a + PI) % TAU; return a < 0 ? a + PI : a - PI; };

// ---------------------------------------------------------------- navigation

export class Nav {
  // NAV: [x, y, z, ...neighbour indices] per node, on a regular 64 unit grid. Where one floor lies over another a column has a node on each.
  // poi: the map's places worth being, [x, y, z, weight, 1 = long view]
  constructor(NAV, poi = []) {
    this.poi = poi; this.pull = poi.reduce((s, p) => s + p[3], 0); const n = this.count = NAV.length;
    this.x = new Float32Array(n); this.y = new Float32Array(n); this.z = new Float32Array(n);
    this.first = new Int32Array(n + 1);
    let links = 0, x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const a = NAV[i]; this.x[i] = a[0]; this.y[i] = a[1]; this.z[i] = a[2];
      this.first[i] = links; links += a.length - 3;
      x0 = Math.min(x0, a[0]); x1 = Math.max(x1, a[0]); z0 = Math.min(z0, a[2]); z1 = Math.max(z1, a[2]);
    }
    this.first[n] = links;
    this.link = new Int32Array(links); this.len = new Float32Array(links);
    for (let i = 0, k = 0; i < n; i++) for (let j = 3; j < NAV[i].length; j++, k++) {
      const m = this.link[k] = NAV[i][j];
      // Squeezing past walls and climbing cost a little extra, which keeps routes in the open where there is a choice.
      this.len[k] = Math.hypot(this.x[m] - this.x[i], this.y[m] - this.y[i], this.z[m] - this.z[i]) * (1 + Math.max(0, 11 - NAV[m].length) * 0.03);
    }
    this.x0 = x0; this.z0 = z0; this.w = Math.round((x1 - x0) / GRID) + 1; this.h = Math.round((z1 - z0) / GRID) + 1;
    this.cell = new Int32Array(this.w * this.h).fill(-1); this.over = new Int32Array(n); // over: another node in the same column, or -1
    this.region = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const c = this.cx(this.x[i]) + this.cz(this.z[i]) * this.w; this.over[i] = this.cell[c]; this.cell[c] = i;
      this.region[i] = (Math.floor((this.x[i] - x0) / 320) * 7 + Math.floor((this.z[i] - z0) / 320) * 29) & 63;
    }
    // A* scratch. `seen` holds the query number, so nothing has to be cleared between queries.
    this.g = new Float32Array(n); this.f = new Float32Array(n); this.from = new Int32Array(n);
    this.seen = new Uint32Array(n); this.pos = new Int32Array(n); this.heap = new Int32Array(n + 1); this.size = 0; this.query = 0;
    this.bias = new Float32Array(64);
  }
  cx(x) { return Math.round((x - this.x0) / GRID); }
  cz(z) { return Math.round((z - this.z0) / GRID); }
  // Node whose cell contains the point, the floor closest to y, or -1.
  at(x, z, y) {
    const a = this.cx(x), b = this.cz(z); if (a < 0 || b < 0 || a >= this.w || b >= this.h) return -1;
    let n = this.cell[a + b * this.w]; for (let o = n; o >= 0; o = this.over[o]) if (Math.abs(this.y[o] - y) < Math.abs(this.y[n] - y)) n = o; return n;
  }

  // Index of the closest node. Height differences count double.
  nearest(x, y, z) {
    const a = this.cx(x), b = this.cz(z), R = Math.max(this.w, this.h) + Math.max(Math.abs(a), Math.abs(b));
    let best = -1, bd = Infinity;
    for (let r = 0; r <= R; r++) {
      if (best >= 0 && (r - 0.5) * GRID > Math.sqrt(bd)) break; // nothing in further rings can be closer
      for (let j = Math.max(0, b - r); j <= Math.min(this.h - 1, b + r); j++) {
        const edge = j === b - r || j === b + r, s = edge || r === 0 ? 1 : 2 * r;
        for (let i = a - r; i <= a + r; i += s) {
          if (i < 0 || i >= this.w) continue;
          for (let n = this.cell[i + j * this.w]; n >= 0; n = this.over[n]) {
            const dx = this.x[n] - x, dy = (this.y[n] - y) * 2, dz = this.z[n] - z, d = dx * dx + dy * dy + dz * dz;
            if (d < bd) { bd = d; best = n; }
          }
        }
      }
    }
    return best;
  }
  random(rng) { return Math.min(this.count - 1, Math.floor(rng() * this.count)); }

  // Shortest route between two node indices, written to `out` as node indices including both ends. Returns its length in
  // nodes, 0 if there is none. A non-zero seed makes some districts dearer, so different seeds take different streets.
  path(from, to, out, seed = 0) {
    out.length = 0;
    if (!(from >= 0 && to >= 0 && from < this.count && to < this.count)) return 0;
    if (++this.query > 0xfffffff0) { this.query = 1; this.seen.fill(0); }
    const { x, y, z, g, f, first, link, len, seen, bias, region } = this, q = this.query, gx = x[to], gy = y[to], gz = z[to];
    let h = seed | 0;
    for (let i = 0; i < 64; i++) {
      if (!seed) { bias[i] = 1; continue; }
      h = Math.imul(h ^ (h >>> 15) ^ i, 0x2c1b3c6d) + 0x9e3779b9 | 0;
      bias[i] = 1 + ((h >>> 8) & 1023) / 1023 * 0.7;
    }
    this.size = 0; seen[from] = q; g[from] = 0; f[from] = 0; this.from[from] = -1; this.push(from);
    while (this.size) {
      const a = this.pop();
      if (a === to) {
        for (let i = to; i >= 0; i = this.from[i]) out.push(i);
        for (let i = 0, j = out.length - 1; i < j; i++, j--) { const t = out[i]; out[i] = out[j]; out[j] = t; }
        return out.length;
      }
      for (let k = first[a]; k < first[a + 1]; k++) {
        const b = link[k], c = g[a] + len[k] * bias[region[b]], fresh = seen[b] !== q;
        if (!fresh && c >= g[b] - 0.01) continue;
        const dx = x[b] - gx, dy = y[b] - gy, dz = z[b] - gz;
        g[b] = c; f[b] = c + Math.sqrt(dx * dx + dy * dy + dz * dz); this.from[b] = a;
        if (fresh || this.pos[b] < 0) { seen[b] = q; this.push(b); } else this.up(this.pos[b]);
      }
    }
    return 0;
  }
  push(n) { this.heap[this.size] = n; this.pos[n] = this.size; this.up(this.size++); }
  up(i) {
    const { heap, pos, f } = this, n = heap[i], v = f[n];
    while (i > 0) { const p = (i - 1) >> 1, m = heap[p]; if (f[m] <= v) break; heap[i] = m; pos[m] = i; i = p; }
    heap[i] = n; pos[n] = i;
  }
  pop() {
    const { heap, pos, f } = this, top = heap[0]; pos[top] = -1;
    const s = --this.size; if (!s) return top;
    const n = heap[s], v = f[n]; let i = 0;
    for (;;) {
      let c = i * 2 + 1; if (c >= s) break;
      if (c + 1 < s && f[heap[c + 1]] < f[heap[c]]) c++;
      if (f[heap[c]] >= v) break;
      heap[i] = heap[c]; pos[heap[i]] = i; i = c;
    }
    heap[i] = n; pos[n] = i; return top;
  }

  // Can a player at x,y,z run in a straight line to node n? The hull is swept from step height up, so kerbs do not count.
  walkable(world, x, y, z, n) {
    const X = this.x[n], Y = this.y[n], Z = this.z[n], dy = y - Y;
    if (dy > 6 || dy < -6) return false; // ramps and stairs are followed node by node
    const lo = MOVE.step + 1, h = (MOVE.stand - lo) / 2, base = Math.max(y, Y) + lo + h;
    if (y > 8) { // on a raised floor: make sure it carries on all the way
      const steps = Math.ceil(Math.hypot(X - x, Z - z) / 24);
      for (let i = 1; i < steps; i++) { const c = this.at(x + (X - x) * i / steps, z + (Z - z) * i / steps, Y); if (c < 0 || Math.abs(this.y[c] - Y) > 8) return false; }
    }
    const dyn = world.dyn; world.dyn = NOBODY; // people move out of the way, walls do not
    const ok = world.trace(x, base, z, X, base, Z, MOVE.half, h, MOVE.half).f === 1;
    world.dyn = dyn; return ok;
  }
}

// ---------------------------------------------------------------- tuning

// One entry per difficulty: easy, normal, hard, expert. Angles in radians, times in seconds.
const D = Math.PI / 180;
const SKILL = {
  react: [0.74, 0.47, 0.32, 0.21],      // sight to response
  omega: [8, 12, 15, 19],               // stiffness of the aiming hand
  damp: [0.5, 0.56, 0.62, 0.7],         // below 1 overshoots
  rate: [4.5, 6.5, 9, 12],                // fastest turn, rad/s
  err0: [9 * D, 4.6 * D, 2.8 * D, 1.6 * D], // aim error on first contact
  err1: [3 * D, 1.25 * D, 0.6 * D, 0.3 * D], // what it settles to
  settle: [1.1, 0.65, 0.42, 0.26],
  lag: [0.17, 0.12, 0.075, 0.04],       // how late a change of direction is noticed
  recoil: [0.15, 0.45, 0.7, 0.88],      // share of recoil pulled back
  head: [0, 0.06, 0.25, 0.5],
  low: [34, 24, 18, 14],                // how far under the eyes the middle of the body is aimed at: a spray climbs from there
  still: [0.55, 0.3, 0.12, 0.04],       // chance to forget to move between bursts
  wait: [0.3, 0.13, 0.07, 0.03],        // extra time between bursts
};
//                AK    M4    AWP   MP9   Deag  USP   Knife HE
const SPEED =    [215,  225,  200,  240,  230,  240,  250,  245, 245, 245];
const MAG =      [30,   30,   5,    30,   7,    12,   0,    0];
const AUTO =     [1,    1,    0,    1,    0,    0,    0,    0];
const RATE =     [0.1,  0.09, 1.46, 0.07, 0.225, 0.171, 0.5, 1];
const KICK =     [0.6,  0.5,  0,    0.35, 0.8,  0.3,  0,    0]; // assumed climb per shot in degrees, if the caller does not report it
const ACCURATE = [70,   75,   35,   150,  60,   80,   400,  400]; // move slower than this to shoot at range
for (const [w, speed, mag, auto, rate, kick, accurate] of [[W.NOVA, 220, 8, 0, .88, 0, 120], [W.SCOUT, 230, 10, 0, 1.25, 0, 35], [W.GLOCK, 240, 20, 0, .15, .25, 90], [W.GALIL, 215, 35, 1, .09, .55, 70]]) { SPEED[w] = speed; MAG[w] = mag; AUTO[w] = auto; RATE[w] = rate; KICK[w] = kick; ACCURATE[w] = accurate; }
const SNIPER = []; SNIPER[W.AWP] = SNIPER[W.SCOUT] = true;
const NEAR = []; NEAR[W.SMG] = 380; NEAR[W.NOVA] = 240; // guns for close by: walk up to this

const ROAM = 'roam', HOLD = 'hold', HUNT = 'hunt', FIGHT = 'fight';
const SLOTS = 16, NOBODY = [];
// A thrown grenade as the caller launches it: speed along the view plus a fixed pitch offset and lift.
const THROW = { speed: 720, gravity: 320, tilt: 0.12, lift: 60, ahead: 14, drop: 4 };
const FLIGHT = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, fuse: 0 }; // a throw thought through
const HE = 7, FLASH = 8, SMOKE = 9, NADES = [0, 1, 2, 2]; // grenades per life by difficulty

// View pitch that lands a grenade `d` units away and `dy` higher than the eye on the low arc, NaN if out of reach.
export function lob(d, dy) {
  const at = q => { const t = (d - THROW.ahead) / (THROW.speed * Math.cos(q)); return (THROW.speed * Math.sin(q) + THROW.lift) * t - THROW.gravity / 2 * t * t - THROW.drop; };
  let a = -1.1, b = 0.72; if (at(b) < dy || at(a) > dy) return NaN;
  for (let i = 0; i < 14; i++) { const m = (a + b) / 2; if (at(m) < dy) a = m; else b = m; }
  return (a + b) / 2 - THROW.tilt;
}

const newSlot = () => ({ id: null, used: 0, vis: false, head: false, chest: false, known: false, notice: 0, last: -99, x: 0, y: 0, z: 0, eye: 64, vx: 0, vz: 0, pvx: 0, pvz: 0, ready: false });

// Is the segment hidden by a smoke cloud?
function smoked(smokes, ax, ay, az, bx, by, bz) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, l = dx * dx + dy * dy + dz * dz || 1;
  for (let i = 0; i < smokes.length; i++) {
    const s = smokes[i]; if (!(s.density > 0.35)) continue;
    const x = s.x - ax, y = s.y - ay, z = s.z - az, k = clamp((x * dx + y * dy + z * dz) / l, 0, 1), ex = x - dx * k, ey = y - dy * k, ez = z - dz * k;
    if (ex * ex + ey * ey + ez * ez < s.r * s.r) return true;
  }
  return false;
}

// ---------------------------------------------------------------- brain

export class BotBrain {
  constructor(nav, world, difficulty = 1, seed = 1) {
    this.nav = nav; this.world = world; this.level = clamp(Math.round(difficulty), 0, 3);
    this.rs = (Math.imul((seed | 0) + 77, 0x9e3779b1) ^ 0x5bd1e995) | 0;
    this.phase = (seed | 0) & 7;
    this.cmd = { f: 0, s: 0, yaw: 0, pitch: 0, jump: false, duck: false, walk: false, fire: false, reload: false, scope: false, weapon: 0, max: 250, autoHop: false, use: false };
    this.slots = Array.from({ length: SLOTS }, newSlot);
    this.route = []; this.recent = new Int32Array(4).fill(-1); this.recentAt = 0;
    this.rays = new Float32Array(12);
    this.friends = new Array(8).fill(null); this.fx = new Float32Array(8); this.fy = new Float32Array(8); this.fz = new Float32Array(8);
    this.t = 0; this.n = 0; this.allies = NOBODY; this.dry = false; this.fxTo = this.fyTo = this.fzTo = this.popX = this.popY = this.popZ = this.nadeX = this.nadeY = this.nadeZ = 0; // all fields from the start: adding them later costs a third of the thinking time
    this.reset();
  }

  rnd() { let a = this.rs = (this.rs + 0x6d2b79f5) | 0; a = Math.imul(a ^ (a >>> 15), a | 1); a ^= a + Math.imul(a ^ (a >>> 7), a | 61); return ((a ^ (a >>> 14)) >>> 0) / 4294967296; }
  range(a, b) { return a + (b - a) * this.rnd(); }
  gauss() { return (this.rnd() + this.rnd() + this.rnd() + this.rnd() - 2) * 1.73; } // close enough to a unit normal, and bounded

  // Call on every spawn. The view restarts from me.yaw.
  reset() {
    for (const s of this.slots) { s.id = null; s.used = 0; s.vis = s.known = false; s.last = -99; }
    this.state = ROAM; this.target = null; this.fresh = true;
    this.yaw = this.pitch = this.vyaw = this.vpitch = 0;
    this.route.length = 0; this.wp = 0; this.look = 0; this.goal = -1; this.goalLong = false; this.deadline = 0; this.retest = 0; this.pathAt = -9;
    this.alert = -9; this.quiet = -9; this.scan = -1; this.holdUntil = 0; this.edge = 0; this.edgeAt = -9; this.holdA = this.holdB = 0; this.holdLen = 0; this.holdDuck = false;
    this.lost = -99; this.lx = this.ly = this.lz = 0; this.waitUntil = 0; this.huntUntil = 0; this.sure = false;
    this.sound = 0; this.sx = this.sy = this.sz = 0; this.gx = this.gy = this.gz = 0; this.glanceFrom = this.glanceTo = -9; this.glanceNext = 0; this.probe = 0; this.investigate = 0;
    this.err = 0; this.ex = this.ey = this.ex1 = this.ey1 = 0; this.errAt = 0; this.aimHead = false;
    this.burst = 0; this.shooting = false; this.pause = 0; this.engagedDist = 1e4; this.strafe = 1; this.strafeUntil = 0; this.crouch = false; this.stand = false;
    this.primary = -1; this.wasWeapon = -1; this.wasAmmo = 0; this.shots = 0; this.shotAt = -9; this.held = 0; this.release = 0; this.scoped = 0; this.fullMag = 0;
    this.mx = this.mz = 0; this.stuck = 0; this.stuckAt = 0; this.px = this.pz = 0; this.pushing = 0; this.sideUntil = -9; this.side = 1; this.jumpAt = -9; this.duckUntil = -9;
    this.cursor = 0;
    this.nade = 0; this.nadeHeld = -1; this.nadeStart = 0; this.nadePressed = 0; this.nadeLeft = 0; this.nadeYaw = this.nadePitch = 0;
    this.thrown = 0; this.nadeNext = this.t + this.range(4, 9); this.nadeTry = 0; this.nadeRoll = 1; this.away = this.pauseUntil = -9; this.awayYaw = 0;
    this.sprayUntil = -9; this.blind = 0; this.blindFire = -9; this.blindYaw = 0; this.blindBack = false;
    this.care = this.late = false; this.hp = 100; this.sent = 0; this.blocked = false; this.yieldUntil = this.asideUntil = this.stepUntil = -9; this.halting = false; this.stepX = this.stepZ = 0; this.wayX = this.wayZ = 0; this.wayAt = -9; this.jam = 0; this.passSide = 1; this.asideX = this.asideZ = this.pressedAt = 0;
    this.friends.fill(null); this.friendAt = 0;
    this.cover = -1; this.covers = 0; this.handsOn = this.crossing = false;
    this.job = null; this.jobKey = -1; this.way = (this.rnd() * 1e9) | 1;
  }

  // loud: 1 or true for gunfire, 0 or false for footsteps, anything between is fine. Only sounds of enemies should be sent.
  hear(x, y, z, loud) {
    const l = loud === true ? 1 : loud ? clamp(+loud, 0, 1) : 0.1;
    if (this.sound && this.sound > l) return;
    this.sound = l || 0.1; this.sx = x; this.sy = y; this.sz = z;
  }
  hurt(x, y, z) {
    this.alert = this.t; this.quiet = -9;
    if (this.state === FIGHT) return;
    const r = SKILL.react[this.level];
    this.glance(x, y + 50, z, this.t + r * 0.6, 1.6);
    if (this.rnd() < 0.75) this.suspect(x, y, z, 5); else if (this.state === HOLD) this.holdUntil = 0;
  }

  glance(x, y, z, at, time) { this.gx = x; this.gy = y; this.gz = z; this.glanceFrom = at; this.glanceTo = at + time; this.glanceNext = at + time + this.range(1.2, 3); }
  suspect(x, y, z, time) {
    this.lx = x; this.ly = y; this.lz = z; this.sure = false; this.lost = this.t; this.waitUntil = 0; this.huntUntil = this.t + time + this.rnd() * 3; this.state = HUNT; this.goal = -1;
  }

  think(me, enemies, dt, now) {
    const c = this.cmd, b = me.body, L = this.level, t = this.t += dt; this.n++;
    if (this.fresh) { // first call after a spawn
      this.fresh = false; this.yaw = wrap(me.yaw || 0); this.pitch = me.pitch || 0; this.px = b.x; this.pz = b.z; this.stuckAt = t; this.primary = me.weapon;
    }
    const eyeY = b.y + b.eye, speed = Math.sqrt(b.vx * b.vx + b.vz * b.vz);
    if (me.primary !== undefined) this.primary = me.primary >= 0 ? me.primary : me.secondary; // no rifle: whatever pistol there is, bought a moment ago perhaps
    // The caller zeroes f and s while a round is frozen. That is not being stuck.
    const frozen = this.sent && c.f === 0 && c.s === 0;
    if (frozen) { this.stuckAt = t; this.stuck = 0; this.deadline = t + 3; }
    this.hp = me.hp; this.dry = me.reloading || this.fullMag > 0 && me.ammo < this.fullMag * 0.2; this.late = me.mode === 2 && me.timeLeft < 28; this.care = me.mode === 2 && !this.late;
    this.allies = me.allies || NOBODY; // whereabouts of teammates are common knowledge, those of others are not
    if (me.allies && (this.n & 15) === this.phase) this.watchFriends(me.allies, b);
    const blind = me.blind > 0.25;
    if (blind && !this.blind) this.dazzle(b);
    if (!blind && this.blind) { this.err = Math.max(this.err, SKILL.err0[L] * 0.7); this.huntUntil = Math.max(this.huntUntil, t + 2.5); }
    this.blind = blind ? me.blind : 0;
    this.countShots(me, dt);
    this.sense(me, enemies, eyeY);
    if (this.sound) this.listen(b);

    c.jump = c.duck = c.walk = c.fire = c.reload = c.scope = c.use = false; c.autoHop = false;
    this.mx = this.mz = 0; this.halting = false;
    const T = this.target;
    if (T) this.state = FIGHT;
    else if (this.state === FIGHT) { this.state = HUNT; this.goal = -1; }

    if (me.job !== undefined) this.takeJob(me.job, b);
    if (this.job && this.work(me, eyeY, speed, dt)) { /* hands on the bomb */ }
    else if (blind) this.stagger(me, speed, dt);
    else if (this.state === FIGHT && this.nadePressed <= 0) { this.nade = 0; this.fight(me, T, eyeY, speed, dt); }
    else if (this.nade) this.throwNade(me, speed, dt);
    else if (t < this.sprayUntil && isGun(me.weapon)) this.sprayAt(me, eyeY, speed, dt);
    else {
      this.travel(me, eyeY, speed);
      if (me.nades && this.job && this.job.toss) { if ((this.n & 3) === 0) this.toss(me, eyeY); }
      else if (me.nades && t > this.nadeTry) { this.nadeTry = t + 0.25; this.considerNade(me, eyeY); }
      this.lookAround(me, eyeY, dt);
      const mag = this.fullMag;
      if (!me.reloading && mag && (me.ammo <= 0 || (me.ammo < mag * 0.3 && t - this.lost > 0.4) || (me.ammo < mag * 0.6 && t - this.lost > 1.4) || (me.ammo < mag * 0.9 && t - this.lost > 5 && t - this.alert > 5))) c.reload = true;
    }
    this.chooseWeapon(me);
    this.giveWay(b);
    if (!frozen) this.unstick(b, speed);

    if (b.ground && !this.blocked) this.settle(t); // squeezing past somebody comes first
    // world direction to keys
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    c.f = -sy * this.mx - cy * this.mz; c.s = cy * this.mx - sy * this.mz;
    this.sent = Math.abs(c.f) + Math.abs(c.s) > 0.05;
    c.yaw = this.yaw; c.pitch = this.pitch;
    this.scoped = c.scope && SNIPER[me.weapon] && !me.reloading ? this.scoped + dt : 0;
    c.max = c.scope && me.weapon === 2 ? 100 : SPEED[me.weapon] ?? 250;
    return c;
  }

  countShots(me, dt) {
    const w = me.weapon, a = isNade(w) ? 0 : me.ammo;
    if (w !== this.wasWeapon) { this.wasWeapon = w; this.fullMag = Math.max(MAG[w] ?? 0, a || 0); this.shots = 0; }
    else if (a < this.wasAmmo) { const k = this.wasAmmo - a; this.shots += k; this.burst -= k; this.shotAt = this.t; this.release = this.t; }
    else if (a > this.fullMag) this.fullMag = a;
    this.wasAmmo = a;
    if (this.t - this.shotAt > 0.16) this.shots = Math.max(0, this.shots - dt * 22); // the gun settles
  }

  chooseWeapon(me) {
    const c = this.cmd, second = me.secondary, fighting = this.state === FIGHT;
    if (this.nade) { c.weapon = this.nade; c.reload = c.scope = false; if (me.weapon !== this.nade) c.fire = false; return; }
    c.weapon = c.weapon === second && this.primary !== second && (fighting || this.t - this.lost < 1.5) && !(me.weapon === second && me.ammo <= 0) ? second : this.primary;
    if (this.primary === W.NOVA && second >= 0) { const d = fighting ? this.engagedDist : this.sure && this.t - this.lost < 4 ? Math.hypot(this.lx - me.body.x, this.lz - me.body.z) : 0; if (fighting ? d < 1e4 && (me.weapon === second ? d > 380 : d > 480) : d > 800) c.weapon = second; else if (c.weapon === second && d < 380) c.weapon = W.NOVA; }
    if (fighting && second >= 0 && me.weapon === this.primary && me.ammo <= 0 && !me.reloading && this.engagedDist < 700) c.weapon = second;
    if (c.weapon !== me.weapon) c.fire = c.reload = c.scope = false;
    else if (c.weapon === second && c.weapon !== this.primary) c.reload = false;
  }

  // ------------------------------------------------ senses

  slot(id) {
    let old = this.slots[0];
    for (let i = 0; i < SLOTS; i++) { const s = this.slots[i]; if (s.id === id) return s; if (s.used < old.used) old = s; }
    old.id = id; old.vis = old.known = false; old.last = -99; old.pvx = old.pvz = 0; old.used = this.n; return old;
  }

  sense(me, enemies, eyeY) {
    const t = this.t, b = me.body, L = this.level, count = enemies.length, smokes = this.world.smokes, alerted = t - this.alert < 4 || this.state === FIGHT || this.state === HUNT;
    const minDot = alerted ? 0.34 : 0.643, fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    if (this.blind) { // sees nothing at all
      for (let i = 0; i < SLOTS; i++) this.slots[i].vis = this.slots[i].known = false;
      if (this.target) { this.lose(this.target); this.target = null; }
      return;
    }
    let traces = 1, best = null, score = Infinity;
    const start = count ? this.cursor % count : 0;
    for (let k = 0; k < count; k++) {
      let i = start + k; if (i >= count) i -= count;
      const e = enemies[i], s = this.slot(e.id);
      if (s.used < this.n - 1) s.vis = false; // was away
      s.used = this.n;
      if (!e.alive || e.protect) { s.vis = s.known = false; if (!e.alive) s.last = -99; continue; }
      const dx = e.x - b.x, dz = e.z - b.z, d2 = dx * dx + dz * dz, dot = dx * fx + dz * fz;
      const inView = d2 < 900 || (dot > 0 && dot * dot > minDot * minDot * d2);
      if (!inView) s.vis = false;
      else {
        const mine = s === this.target;
        let check = false;
        // The current target is looked at every third call; one other candidate per call shares the remaining sight line.
        if (mine) check = (this.n + this.phase) % 3 === 0;
        else if (traces > 0) { traces--; check = true; this.cursor = i + 1; }
        if (check) {
          const hy = e.y + e.eye + 1, cy = e.y + e.eye - 14;
          const fog = smokes && smokes.length > 0 && d2 > 4900 && smoked(smokes, b.x, eyeY, b.z, e.x, e.y + e.eye - 6, e.z);
          s.head = !fog && this.world.clear(b.x, eyeY, b.z, e.x, hy, e.z);
          s.chest = !fog && this.world.clear(b.x, eyeY, b.z, e.x, cy, e.z);
          if (s.head || s.chest) {
            if (!s.vis) {
              const gap = t - s.last;
              if (gap > 0.35) { // has to be noticed again; quicker if it was expected
                const far = Math.sqrt(d2) / 3000, side = dot * dot < 0.75 * d2 ? 1.15 : 1;
                s.ready = this.job !== null && this.job.anchor && this.state === HOLD && dot > 0 && dot * dot > 0.7 * d2; // somebody waiting for exactly this
                s.known = false; s.notice = t + Math.max(0.16, SKILL.react[L] * (s.ready ? 0.5 : 1)) * (gap < 2.5 ? 0.6 : alerted ? 0.9 : 1) * side * (1 + far * 0.25) * clamp(1 + this.gauss() * 0.14, 0.72, 1.5);
                s.pvx = s.pvz = 0;
              }
              s.vis = true;
            }
            s.last = t;
          } else s.vis = false;
        }
        if (s.vis) {
          if (!s.known && t >= s.notice) s.known = true;
          s.x = e.x; s.y = e.y; s.z = e.z; s.eye = e.eye; s.vx = e.vx; s.vz = e.vz;
        }
      }
      if (s.known && t - s.last < 0.3) { const v = d2 * (s === this.target ? 0.5 : 1) * (s.vis ? 1 : 4); if (v < score) { score = v; best = s; } }
    }
    const old = this.target;
    if (best !== old) {
      if (best) this.acquire(best);
      else if (old && old.last > -9) { this.lose(old); this.smokeSpray(b, eyeY, smokes); }
      else { this.lost = t; this.sure = false; this.state = ROAM; this.goal = -1; this.pause = 0; this.waitUntil = 0; } // it died: move on
      this.target = best;
    }
  }

  acquire(s) {
    const L = this.level, back = this.t - this.lost < 2 && this.sure;
    this.alert = this.t; this.quiet = -9;
    this.err = Math.max(this.err, SKILL.err0[L] * (s.ready ? 0.15 : back ? 0.5 : 1)); this.ex = this.gauss(); this.ey = this.gauss(); this.ex1 = this.ex * 0.4; this.ey1 = this.ey * 0.4; this.errAt = this.t + 0.2;
    this.aimHead = this.rnd() < SKILL.head[L];
    this.engagedDist = 1e4; this.burst = 0; this.shooting = false; this.pause = this.t; this.strafeUntil = 0; this.strafe = this.rnd() < 0.5 ? -1 : 1; this.crouch = false;
    this.cover = -1; this.covers = 0;
  }
  lose(s) {
    this.lx = s.x + s.pvx * 0.25; this.ly = s.y; this.lz = s.z + s.pvz * 0.25; this.sure = true; this.lost = this.t; this.goal = -1; this.edgeAt = -9;
    const patient = this.late ? 0.15 : this.care ? 0.65 : 0.45;
    this.waitUntil = this.t + (this.rnd() < patient ? this.range(0.8, 2.4) : this.range(0.1, 0.4)); // hold the angle, or go after them
    if (this.crossing) { this.crossing = false; this.waitUntil = this.huntUntil = this.t; this.nadeRoll = this.rnd(); return; }
    if (this.job && this.job.anchor) this.waitUntil = this.t + this.range(3, 6); // he will come round that corner again
    if (this.primary === W.NOVA && this.care) this.waitUntil = this.t + this.range(2.5, 4.5); // a shotgun waits for company
    if (this.dry) this.waitUntil = Math.max(this.waitUntil, this.t + 2.6); // reload first
    if (this.care && this.hp < 35) this.waitUntil = this.t + this.range(2.5, 4.5); // one life: let them come
    this.huntUntil = Math.max(this.waitUntil, this.t) + this.range(4, 8);
    this.nadeRoll = this.rnd();
  }

  listen(b) {
    const l = this.sound, t = this.t; this.sound = 0;
    const dx = this.sx - b.x, dz = this.sz - b.z, d = Math.sqrt(dx * dx + dz * dz), reach = 500 + 2000 * l;
    if (d < 40 || d > reach || this.state === FIGHT || (this.state === HUNT && this.sure)) return;
    const fuzz = d * 0.09, x = this.sx + this.gauss() * fuzz, z = this.sz + this.gauss() * fuzz;
    if (d < 900) this.alert = t;
    if (t > this.glanceTo + 0.8 && d < 1300) { const a = this.openView(b, Math.atan2(b.x - x, b.z - z), d - 60); this.glance(b.x - Math.sin(a) * d, this.sy + 58, b.z - Math.cos(a) * d, t + SKILL.react[this.level] * 0.8, this.range(0.6, 1.3)); }
    if (t > this.investigate) {
      this.investigate = t + this.range(3, 7);
      if (this.job && (this.job.anchor || d > 700)) return; // heard, but there is something to do: a look that way is enough
      if (this.rnd() < 0.25 + 0.6 * (1 - d / reach)) { this.suspect(x, this.sy, z, 3 + d / 160); if (d < 700 && this.rnd() < 0.2 + this.level * 0.12) this.quiet = t + this.range(1.5, 3); }
      else if (d < 600 && this.state === ROAM && this.rnd() < 0.5) { this.state = HOLD; this.scan = -1; this.holdA = this.holdB = this.openView(b, Math.atan2(-dx, -dz), d - 60); this.holdLen = 0; this.holdUntil = t + this.range(1.2, 2.8); this.holdDuck = false; }
    }
  }

  // ------------------------------------------------ moving about

  setGoal(b, node) {
    const nav = this.nav; let a = nav.nearest(b.x, b.y, b.z);
    if (a >= 0 && !nav.walkable(this.world, b.x, b.y, b.z, a)) { // the closest node may be behind a wall
      let bd = Infinity; const c = a;
      for (let k = nav.first[c]; k < nav.first[c + 1]; k++) {
        const m = nav.link[k], d = (nav.x[m] - b.x) ** 2 + (nav.z[m] - b.z) ** 2;
        if (d < bd && nav.walkable(this.world, b.x, b.y, b.z, m)) { bd = d; a = m; }
      }
    }
    this.goal = node; this.wp = 0; this.look = 0; this.pathAt = this.t;
    const ok = nav.path(a, node, this.route, this.job?.way || this.way) > 0; // the same way again after a stop: a new one each time sends people back and forth
    this.setDeadline(b); return ok;
  }
  setDeadline(b) {
    if (this.wp >= this.route.length) return;
    const n = this.route[this.wp], d = Math.hypot(this.nav.x[n] - b.x, this.nav.z[n] - b.z);
    this.deadline = this.t + 1.2 + d / 75; this.retest = 0;
  }
  // Bomb defusal: the host names a place to be (squad.js). A new job ends idle roaming; an urgent one also ends a chase.
  takeJob(j, b) {
    if (j !== this.job || j && j.key !== this.jobKey) { this.job = j; this.jobKey = j ? j.key : -1; if (this.state === ROAM || this.state === HOLD) { this.state = ROAM; this.goal = -1; this.route.length = 0; } }
    if (!j || this.state === FIGHT || this.nade) return; const far = (j.x - b.x) ** 2 + (j.z - b.z) ** 2 > 6400;
    if (j.urgent ? far && (this.state === HUNT || this.state === HOLD) : this.state === HUNT && !(this.t < this.waitUntil) && (this.lx - j.x) ** 2 + (this.lz - j.z) ** 2 > j.leash * j.leash) { this.state = ROAM; this.goal = -1; this.route.length = 0; }
  }
  // Planting and defusing: walk the last steps, stand still, look at it, hold the key. An enemy in view comes first unless time is short.
  work(me, eyeY, speed, dt) {
    const j = this.job, b = me.body, dx = j.x - b.x, dz = j.z - b.z, d = Math.hypot(dx, dz); if (j.act !== 'plant' && j.act !== 'defuse' || d > 110 || Math.abs(j.y - b.y) > 60) return false;
    if (this.state === FIGHT && !j.force || this.nade || this.t - this.lost < (j.force ? 0 : 0.6)) return false;
    if (d < 14) this.handsOn = true; else if (d > 40) this.handsOn = false; // right up to it: the line round a site runs close by some places
    if (!this.handsOn && (j.act === 'plant' || d > 40)) { if (!this.world.clear(b.x, b.y + 24, b.z, j.x, j.y + 24, j.z)) return false; this.mx = dx / d; this.mz = dz / d; }
    else { this.brake(b, speed); this.cmd.use = speed < 60; this.cmd.duck = j.act === 'defuse' && speed < 60; this.stuckAt = this.t; }
    this.turn(d > 12 ? Math.atan2(-dx, -dz) : this.yaw, d > 40 ? -0.2 : -0.9, 7, 5, 0, 0, dt); return true;
  }
  roamGoal(b) {
    if (this.job) { this.goalLong = this.job.long; this.nadeRoll = this.rnd(); return this.setGoal(b, this.nav.nearest(this.job.x, this.job.y, this.job.z)); }
    const nav = this.nav; let pick = -1, long = false;
    const mate = this.care && this.rnd() < 0.45 ? this.closestFriend(b) : null; // stay near enough to trade
    for (let k = 0; k < 8; k++) {
      let n; long = false;
      if (mate && k < 4) {
        const a = this.rnd() * TAU, q = this.range(150, 400); pick = nav.nearest(mate.x + Math.cos(a) * q, mate.y, mate.z + Math.sin(a) * q);
        if (Math.hypot(nav.x[pick] - b.x, nav.z[pick] - b.z) > 250) break; else continue;
      }
      if (nav.pull && this.rnd() < (this.late ? 0.95 : 0.6)) {
        const POI = nav.poi; let w = this.rnd() * nav.pull, i = 0; for (; i < POI.length - 1; i++) if ((w -= POI[i][3]) < 0) break;
        const p = POI[i]; n = nav.nearest(p[0] + this.gauss() * 50, p[1], p[2] + this.gauss() * 50); long = p[4] === 1;
      } else n = Math.min(nav.count - 1, Math.floor(this.rnd() * nav.count));
      pick = n;
      let ok = Math.hypot(nav.x[n] - b.x, nav.z[n] - b.z) > 500;
      for (let j = 0; j < 4 && ok; j++) { const r = this.recent[j]; if (r >= 0 && Math.hypot(nav.x[r] - nav.x[n], nav.z[r] - nav.z[n]) < 450) ok = false; }
      if (ok) for (const o of this.allies) if (o.alive !== false && o !== b && (o.x - nav.x[n]) ** 2 + (o.z - nav.z[n]) ** 2 < 150 * 150) ok = false; // taken
      if (ok) break;
    }
    this.recent[this.recentAt++ & 3] = pick; this.goalLong = long; this.way = (this.rnd() * 1e9) | 1;
    this.nadeRoll = this.rnd();
    if (!this.late && this.rnd() < (this.care ? 0.35 : 0.12)) this.quiet = this.t + this.range(1.5, 4);
    return this.setGoal(b, pick);
  }

  travel(me, eyeY, speed) {
    const t = this.t, b = me.body, c = this.cmd, nav = this.nav;
    if (t < this.pauseUntil) { this.brake(b, speed); return; }
    if (this.state === HOLD) {
      if (this.scan >= 0) this.scanViews(b, eyeY);
      if (t < this.holdUntil && !this.late) { if (this.holdDuck && this.scan < 0 && this.world.trace(b.x, b.y + 44, b.z, b.x - Math.sin(this.holdA) * 300, b.y + 44, b.z - Math.cos(this.holdA) * 300).f < 1) this.holdDuck = false; c.duck = this.holdDuck && this.scan < 0; this.brake(b, speed); c.scope = !!SNIPER[me.weapon] && this.scan < 0 && this.holdLen > 700 && !me.reloading; return; }
      this.state = ROAM; this.goal = -1;
    }
    if (this.state === HUNT) {
      if (t < this.waitUntil) { this.brake(b, speed); c.scope = !!SNIPER[me.weapon] && this.sure && !me.reloading && me.ammo > 0; return; }
      if (t > this.huntUntil) { this.state = ROAM; this.goal = -1; }
      else if (this.goal < 0) { if (t - this.pathAt < 0.3) return; this.setGoal(b, nav.nearest(this.lx, this.ly, this.lz)); }
    }
    if (this.state === ROAM && this.goal < 0) this.roamGoal(b);

    if (this.wp >= this.route.length) { this.arrive(b); return; }
    let n = this.route[this.wp], dx = nav.x[n] - b.x, dz = nav.z[n] - b.z, d = Math.sqrt(dx * dx + dz * dz);
    if (d < 20 || (this.wp === this.route.length - 1 && d < 36) || (this.blocked && d < 72 && (this.wp === this.route.length - 1 || nav.walkable(this.world, b.x, b.y, b.z, this.route[this.wp + 1])))) {
      this.wp++; this.stuck = 0; this.setDeadline(b);
      if (this.wp >= this.route.length) { this.arrive(b); return; }
      n = this.route[this.wp]; dx = nav.x[n] - b.x; dz = nav.z[n] - b.z; d = Math.sqrt(dx * dx + dz * dz);
    } else if (this.wp + 1 < this.route.length && b.ground && d < 700 && --this.retest <= 0) {
      // Cut the corner as soon as the next node can be reached directly. One sweep per call at most.
      if (nav.walkable(this.world, b.x, b.y, b.z, this.route[this.wp + 1])) { this.wp++; this.setDeadline(b); this.retest = 2; }
      else this.retest = 5;
    }
    if (t > this.deadline) { this.deadline = t + 1; this.goal >= 0 && t - this.pathAt > 0.8 ? this.setGoal(b, this.goal) : 0; return; }
    if (d > 0.1) { this.mx = dx / d; this.mz = dz / d; }
    if (this.state === HUNT && this.sure && this.level > 0 && !(t < this.quiet)) { // slow down for the last corner
      const q = Math.hypot(this.lx - b.x, this.lz - b.z); if (q < 260 && q > 90) c.walk = true;
    }
    if (t < this.quiet || this.job && this.job.quiet && this.state === ROAM && (this.job.x - b.x) ** 2 + (this.job.z - b.z) ** 2 < 160000) c.walk = true; // the last stretch to the meeting place without a sound
  }

  arrive(b) {
    const hunt = this.state === HUNT, t = this.t;
    this.goal = -1; this.route.length = 0;
    if (this.job && !hunt) { // at the post: watch the way in, now and then the other views
      this.state = HOLD; this.holdDuck = this.rnd() < 0.2; this.holdUntil = t + this.range(3, 7); if (!(this.job.fx === this.job.fx) || this.rnd() < 0.25) { this.scan = 0; this.holdA = this.holdB = this.yaw; this.holdLen = 0; return; }
      const dx = this.job.fx - b.x, dz = this.job.fz - b.z; this.scan = -1; this.holdA = this.openView(b, Math.atan2(-dx, -dz), Math.hypot(dx, dz) - 60); this.holdB = this.openView(b, this.holdA + (this.rnd() < 0.5 ? 0.5 : -0.5)); this.holdLen = Math.hypot(dx, dz); return;
    }
    if (!this.late && (hunt || this.rnd() < (this.goalLong ? 0.75 : 0.35) + (this.care ? 0.2 : 0))) {
      this.state = HOLD; this.scan = 0; this.holdA = this.holdB = this.yaw; this.holdLen = 0; this.holdDuck = !hunt && this.rnd() < 0.2;
      this.holdUntil = t + (hunt ? this.range(0.8, 2) : this.range(1.8, 4.6) * (this.care ? 1.5 : 1));
    } else this.state = ROAM;
  }

  // The direction nearest to a in which there is something to see: nobody guards a wall two steps away. A few rays, once per stop.
  openView(b, a, need = 420) { // need: enough if one can see this far
    const y = b.y + 60; let best = a, far = 0;
    for (let i = 0; i < 9; i++) {
      const q = a + (i & 1 ? 1 : -1) * ((i + 1) >> 1) * 0.24, f = this.world.trace(b.x, y, b.z, b.x - Math.sin(q) * 1200, y, b.z - Math.cos(q) * 1200).f * 1200;
      if (f > Math.min(420, need)) return q; if (f > far) { far = f; best = q; }
    }
    return best;
  }
  // Look for the best sight lines from here, one ray per call.
  scanViews(b, eyeY) {
    const i = this.scan++, a = i / 12 * TAU + 0.13;
    if (i < 12) { this.rays[i] = this.world.trace(b.x, eyeY, b.z, b.x - Math.sin(a) * 2200, eyeY, b.z - Math.cos(a) * 2200).f * 2200; return; }
    let p = -1, q = -1, ps = 0, qs = 0;
    for (let k = 0; k < 12; k++) { const s = Math.min(1600, this.rays[k]) * this.range(0.55, 1); if (s > ps) { q = p; qs = ps; p = k; ps = s; } else if (s > qs) { q = k; qs = s; } }
    this.holdA = p / 12 * TAU + 0.13; this.holdB = (q < 0 ? p : q) / 12 * TAU + 0.13; this.holdLen = this.rays[p]; this.scan = -1;
  }

  // Fingers are not that quick: nobody turns right round and back again within a fifth of a second. Until then the keys are let go.
  settle(t) {
    const l = Math.hypot(this.mx, this.mz); if (l < 0.05) return; const x = this.mx / l, z = this.mz / l;
    if (this.wayX * x + this.wayZ * z < -0.17) { if (t - this.wayAt < 0.2) { this.mx = this.mz = 0; return; } this.wayAt = t; }
    this.wayX = x; this.wayZ = z;
  }
  brake(b, speed) { // tap the opposite keys until nearly still
    this.halting = true; if (speed > 38 && b.ground) { this.mx = -b.vx / speed; this.mz = -b.vz / speed; } else this.mx = this.mz = 0;
  }

  unstick(b, speed) {
    const t = this.t, c = this.cmd, want = Math.abs(this.mx) + Math.abs(this.mz) > 0.1 && this.state !== FIGHT && t >= this.waitUntil;
    if (!want || this.state === HOLD) { this.pushing = 0; this.stuckAt = t; this.px = b.x; this.pz = b.z; }
    else if (t - this.stuckAt > 0.35) {
      const m = Math.hypot(b.x - this.px, b.z - this.pz); this.stuckAt = t; this.px = b.x; this.pz = b.z;
      if (m > (c.walk || b.duck ? 12 : 24)) { if (m > 35) { this.jam = 0; if (this.stuck > 0) this.stuck--; } }
      else {
        if (this.blocked) { // a person, not a wall: step round or back off, do not hop on their head
          this.yieldUntil = t + this.range(0.25, 0.6); this.passSide = this.rnd() < 0.5 ? -1 : 1; this.stuck = 0; this.deadline = Math.max(this.deadline, t + 1.5);
          if (++this.jam > 2) { const o = this.closestFriend(b), q = o?.brain; if (q && o.body && q.state !== FIGHT && !q.nade) { const x = o.x - b.x, z = o.z - b.z, l = Math.hypot(x, z) || 1; q.aside(o.body, x / l, z / l, this.passSide); } this.jam = 0; } // whoever stands guard in the gap does not feel somebody leaning on him: ask
          return;
        }
        const s = ++this.stuck; this.side = this.rnd() < 0.5 ? -1 : 1;
        if (s >= 4) { this.stuck = 0; this.goal = -1; this.route.length = 0; this.wp = 0; this.state = ROAM; this.sideUntil = t + 0.5; }
        else { this.jumpAt = t; if (s >= 2) this.duckUntil = t + 0.55; if (s >= 3) { this.way = (this.rnd() * 1e9) | 1; if (this.goal >= 0) this.setGoal(b, this.goal); this.sideUntil = t + 0.3; } }
      }
    }
    if (t < this.sideUntil) { const x = this.mx || -Math.sin(this.yaw), z = this.mz || -Math.cos(this.yaw); this.mx = x * 0.4 - z * this.side; this.mz = z * 0.4 + x * this.side; }
    if (t - this.jumpAt < 0.03) c.jump = true;
    if (t < this.duckUntil && t - this.jumpAt > 0.08) c.duck = true;
  }

  // ------------------------------------------------ looking

  lookAround(me, eyeY, dt) {
    const t = this.t, b = me.body, nav = this.nav, L = this.level;
    if (t < this.away) { this.turn(this.awayYaw, 0, 12, SKILL.rate[L], 0, 0, dt); return; } // our own flash is about to pop
    let x = 0, y = 0, z = 0, has = false, brisk = t - this.alert < 3;
    if (t >= this.glanceFrom && t < this.glanceTo) { x = this.gx; y = this.gy; z = this.gz; has = true; }
    else if (this.state === HUNT && this.sure && Math.hypot(this.lx - b.x, this.lz - b.z) > 110) {
      x = this.lx; y = this.ly + 62; z = this.lz; has = brisk = true;
      if (t < this.waitUntil) { const d = Math.hypot(x - b.x, z - b.z); if (t > this.edgeAt) { this.edgeAt = t + 0.5; this.edge = this.openView(b, Math.atan2(b.x - x, b.z - z), d - 60); } x = b.x - Math.sin(this.edge) * d; z = b.z - Math.cos(this.edge) * d; } // the corner he will come round, not the wall he is behind
    }
    else if (this.state === HOLD) {
      const flip = this.holdLen > 0 && Math.sin(t * 1.3 + this.phase) > 0.75, a = (flip ? this.holdB : this.holdA) + Math.sin(t * 0.9 + this.phase * 2) * 0.05;
      this.turn(wrap(a), 0.0, 6 + L, 5, 0, 0, dt); return;
    } else if (this.route.length) {
      if (this.look < this.wp) this.look = this.wp;
      while (this.look < this.route.length - 1) { const n = this.route[this.look], dx = nav.x[n] - b.x, dz = nav.z[n] - b.z; if (dx * dx + dz * dz > 330 * 330) break; this.look++; }
      if (this.look < this.route.length) { const n = this.route[this.look]; x = nav.x[n]; y = nav.y[n] + 62; z = nav.z[n]; has = (x - b.x) ** 2 + (z - b.z) ** 2 > 70 * 70; }
      if (t > this.glanceNext) this.checkOpening(b, eyeY);
    }
    if (!has) { this.turn(this.yaw, 0, 5, 4, 0, 0, dt); return; }
    const dx = x - b.x, dz = z - b.z, d = Math.sqrt(dx * dx + dz * dz);
    this.turn(Math.atan2(-dx, -dz), clamp(Math.atan2(y - eyeY, Math.max(d, 60)), -0.5, 0.5), (brisk ? 9 : 6) + L, brisk ? SKILL.rate[L] * 0.85 : 4.5, 0, 0, dt);
  }
  checkOpening(b, eyeY) { // something open to the side? have a look at it
    const s = this.rnd() < 0.5 ? -1 : 1, a = this.yaw + s * this.range(0.7, 1.75), x = b.x - Math.sin(a) * 1200, z = b.z - Math.cos(a) * 1200;
    const f = this.world.trace(b.x, eyeY, b.z, x, eyeY, z).f;
    if (f > 0.4) this.glance(b.x + (x - b.x) * f, eyeY, b.z + (z - b.z) * f, this.t, this.range(0.35, 0.7)); else this.glanceNext = this.t + 0.25;
  }

  // Damped spring towards an angle, integrated implicitly so it is stable at any step; under-damped hands overshoot.
  turn(yaw, pitch, w, rate, fy, fp, dt, z = 0.85) {
    const a = 2 * z * w * dt, k = w * w * dt, q = 1 / (1 + a + k * dt);
    this.vyaw = clamp((this.vyaw + k * wrap(yaw - this.yaw) + a * fy) * q, -rate, rate);
    this.vpitch = clamp((this.vpitch + k * (pitch - this.pitch) + a * fp) * q, -rate, rate);
    this.yaw = wrap(this.yaw + this.vyaw * dt); this.pitch = clamp(this.pitch + this.vpitch * dt, -1.5, 1.5);
  }

  // ------------------------------------------------ other people

  closestFriend(b) {
    let best = null, bd = Infinity;
    for (const o of this.allies) { if (o === b || o.alive === false) continue; const d = (o.x - b.x) ** 2 + (o.z - b.z) ** 2; if (d > 1 && d < bd) { bd = d; best = o; } }
    return best;
  }
  // A teammate who was alive a moment ago and is not any more: in a one-life round somebody should answer that.
  watchFriends(allies, b) {
    for (let i = 0; i < 8; i++) {
      const id = this.friends[i]; if (id === null) continue;
      let alive = false; for (const o of allies) if (o.id === id && o.alive !== false) { alive = true; break; }
      if (alive) continue;
      this.friends[i] = null;
      if (this.care && this.state !== FIGHT && !(this.state === HUNT && this.sure) && Math.hypot(this.fx[i] - b.x, this.fz[i] - b.z) < 1400) { this.alert = this.t; this.quiet = -9; this.suspect(this.fx[i], this.fy[i], this.fz[i], 7); }
    }
    let i = 0;
    for (const o of allies) if (o.alive !== false && o !== b && o.id !== undefined && i < 8 && (o.x - b.x) ** 2 + (o.z - b.z) ** 2 > 1) { this.friends[i] = o.id; this.fx[i] = o.x; this.fy[i] = o.y; this.fz[i++] = o.z; }
    while (i < 8) this.friends[i++] = null;
  }

  // Players are solid. Queue behind whoever goes the same way, pass oncoming people on the right, step aside when in the way.
  giveWay(b) {
    this.blocked = false; if (this.state === FIGHT && this.burst > 0) return;
    const list = this.world.dyn && this.world.dyn.length ? this.world.dyn : this.allies, t = this.t; let m = Math.sqrt(this.mx * this.mx + this.mz * this.mz), pressed = false;
    if (t < this.asideUntil && this.state !== FIGHT && !this.nade && !this.cmd.use) { this.mx = this.asideX; this.mz = this.asideZ; return; }
    if (t < this.stepUntil && this.state !== FIGHT && this.halting) { this.mx = this.stepX; this.mz = this.stepZ; return; }
    for (let i = 0; i < list.length; i++) {
      const o = list[i]; if (o === b || o.body === b || o.alive === false) continue;
      const rx = o.x - b.x, rz = o.z - b.z, d2 = rx * rx + rz * rz; if (d2 > 9216 || d2 < 1 || Math.abs(o.y - b.y) > 70) continue;
      if (d2 > 2500 && !this.allies.includes(o)) continue; // strangers are only noticed on touch
      const d = Math.sqrt(d2), nx = rx / d, nz = rz / d, ox = o.vx ?? o.body?.vx ?? 0, oz = o.vz ?? o.body?.vz ?? 0;
      if (m < 0.1) {
        if (this.state !== FIGHT && d < 80 && -(ox * nx + oz * nz) > 50) { // they want to get past
          const q = Math.sqrt(ox * ox + oz * oz), side = (rx * oz - rz * ox) > 0 ? 1 : -1; if (o.brain) { this.stepX = this.mx = oz / q * side; this.stepZ = this.mz = -ox / q * side; this.stepUntil = t + 0.25; m = 1; } else this.aside(b, ox / q, oz / q, side);
        } else if (this.state !== FIGHT && !o.brain && d < 56 && o.yaw === o.yaw && nx * Math.sin(o.yaw) + nz * Math.cos(o.yaw) > 0.6) { // a person stands right there, looking at us: he cannot get past
          if (!this.pressedAt) this.pressedAt = t; if (t - this.pressedAt > 0.35) this.aside(b, -Math.sin(o.yaw), -Math.cos(o.yaw), (rz * Math.sin(o.yaw) - rx * Math.cos(o.yaw)) > 0 ? 1 : -1);
          pressed = true;
        }
        continue;
      }
      const ax = this.mx / m, az = this.mz / m, ahead = ax * nx + az * nz; if (ahead < 0.25) continue;
      const lat = ax * rz - az * rx, along = ox * ax + oz * az; // lat > 0: they stand to the right of our line
      if (d < 50) this.blocked = true;
      if (Math.abs(lat) > 38) continue; // passes clear
      if (along > 70 && ahead > 0.6) { const k = clamp((d - 38) / 26, 0, 1); this.mx = ax * Math.max(k, 0.05); this.mz = az * Math.max(k, 0.05); m = Math.max(k, 0.05); continue; }
      let side = Math.abs(lat) > 8 ? (lat > 0 ? -1 : 1) : 1, back = 0.25 + 0.6 * clamp((d - 34) / 50, 0, 1);
      if (t < this.yieldUntil) { side = this.passSide; back = -0.5; }
      const x = ax * back - az * side, z = az * back + ax * side, l = Math.sqrt(x * x + z * z); this.mx = x / l; this.mz = z / l; m = 1;
    }
    if (!pressed) this.pressedAt = 0;
  }
  // Out of the way of somebody walking along (x, z): to a side with room, and where there is none, as in a doorway, on ahead of him. Then he gets a moment to pass.
  aside(b, x, z, side) {
    if (this.cmd.use) return; const y = b.y + 37, W = this.world, free = (dx, dz, l) => W.trace(b.x, y, b.z, b.x + dx * l, y, b.z + dz * l, 15, 30, 15).f > 0.95;
    let dx = z * side, dz = -x * side, l = 0.3; if (!free(dx, dz, 46)) { if (free(-dx, -dz, 46)) { dx = -dx; dz = -dz; } else if (free(x, z, 40)) { dx = x; dz = z; l = 0.2; } else { dx = -x; dz = -z; } }
    this.asideX = dx; this.asideZ = dz; this.asideUntil = this.t + l; this.mx = dx; this.mz = dz; this.pauseUntil = Math.max(this.pauseUntil, this.t + 1.2);
  }

  // ------------------------------------------------ grenades, smoke, being blinded

  dazzle(b) {
    const recent = this.state === FIGHT || (this.sure && this.t - this.lost < 1.5);
    this.blindFire = recent && this.rnd() < 0.45 ? this.t + this.range(0.25, 0.8) : -9;
    this.blindYaw = this.yaw + this.gauss() * 0.3; this.blindBack = recent && this.rnd() < 0.7; if (!this.nadePressed) this.nade = 0; this.sprayUntil = -9;
  }
  stagger(me, speed, dt) { // white screen: the view wanders, back off or stand still, perhaps a few wild shots
    const t = this.t, b = me.body, c = this.cmd;
    if (this.rnd() < dt * 2.5) this.blindYaw = this.yaw + this.gauss() * 0.35;
    this.turn(this.blindYaw, Math.sin(t * 2.1 + this.phase) * 0.08, 4, 2.5, 0, 0, dt);
    if (this.blindBack) {
      const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw), k = Math.sin(t * 3 + this.phase) > 0 ? 0.6 : -0.6; this.mx = sy + cy * k; this.mz = cy - sy * k;
      const l = Math.hypot(this.mx, this.mz); this.mx /= l; this.mz /= l;
    } else { this.brake(b, speed); c.duck = this.level > 1; }
    if (t < this.blindFire && isGun(me.weapon) && me.ammo > 0 && !me.reloading) c.fire = AUTO[me.weapon] ? true : this.pulse(RATE[me.weapon]);
  }

  smokeSpray(b, eyeY, smokes) {
    if (this.level < 2 || !smokes || !smokes.length || this.rnd() > 0.45) return;
    const y = this.ly + 48, d = Math.hypot(this.lx - b.x, this.lz - b.z);
    if (d < 1100 && smoked(smokes, b.x, eyeY, b.z, this.lx, y, this.lz) && this.world.clear(b.x, eyeY, b.z, this.lx, y, this.lz)) { this.sprayUntil = this.t + this.range(0.4, 1); this.waitUntil = Math.max(this.waitUntil, this.sprayUntil + 0.3); }
  }
  sprayAt(me, eyeY, speed, dt) {
    const b = me.body, w = me.weapon, k = SKILL.recoil[this.level], dx = this.lx - b.x, dz = this.lz - b.z, d = Math.hypot(dx, dz) + 1;
    const yaw = Math.atan2(-dx, -dz) + Math.sin(this.t * 7) * 24 / d - (me.punchY || 0) * k, pitch = Math.atan2(this.ly + 48 - eyeY, d) - (me.punchP || 0) * k;
    this.turn(wrap(yaw), pitch, SKILL.omega[this.level], SKILL.rate[this.level], 0, 0, dt); this.brake(b, speed);
    if (me.reloading || me.ammo <= 0) this.sprayUntil = -9;
    else if (speed < ACCURATE[w] && Math.abs(wrap(yaw - this.yaw)) < 0.05 + 20 / d) this.cmd.fire = AUTO[w] ? true : this.pulse(RATE[w]);
  }

  // Before going in together, the squad asks for a grenade: the first of its places that can be reached from here gets one.
  toss(me, eyeY) {
    const j = this.job, T = j.toss, b = me.body; if (this.thrown >= NADES[this.level] || !(me.nades[T.kind] > 0)) { j.toss = null; return; }
    if (me.reloading || !b.ground || this.state === FIGHT) return; const p = T.at[T.i++]; if (!p) { j.toss = null; return; }
    const y = p[4] || 0, d = Math.hypot(p[0] - b.x, p[1] - b.z); this.fxTo = p[0]; this.fyTo = y + 62; this.fzTo = p[1]; if (d < 260 || d > 1150) return;
    if (this.plan(T.kind, b, eyeY, p[0], y + (T.kind === FLASH ? 70 : 6), p[1], T.kind === FLASH ? 260 : 150, me.nades)) j.toss = null;
  }
  considerNade(me, eyeY) {
    const t = this.t, L = this.level, b = me.body, N = me.nades, route = this.route, nav = this.nav;
    if (this.thrown >= NADES[L] || t < this.nadeNext || me.reloading || !b.ground || this.state === FIGHT) return;
    const teams = me.mode > 0;
    if (this.state === HUNT) {
      const d = Math.hypot(this.lx - b.x, this.lz - b.z), gone = t - this.lost;
      if (N[HE] > 0 && this.sure && gone > 0.5 && gone < 5 && d > 350 && d < 1100) {
        let near = 0; for (let i = 0; i < SLOTS; i++) { const s = this.slots[i]; if (t - s.last < 5 && (s.x - this.lx) ** 2 + (s.z - this.lz) ** 2 < 62500) near++; }
        if (this.nadeRoll < 0.18 + L * 0.1 + (near > 1 ? 0.4 : 0) && this.plan(HE, b, eyeY, this.lx, this.ly + 6, this.lz, 150, N)) return;
      }
      // Flash the corner the route turns round, then follow it in.
      if (N[FLASH] > 0 && (this.sure || L > 1) && this.wp < route.length && gone < 8 && d > 260 && d < 900 && this.nadeRoll > 0.45 - L * 0.1) {
        const n = route[Math.min(this.wp + 1, route.length - 1)], x = nav.x[n], z = nav.z[n], q = Math.hypot(x - b.x, z - b.z);
        this.fxTo = this.lx; this.fyTo = this.ly + 62; this.fzTo = this.lz;
        if (q > 230 && q < 700 && !this.world.clear(b.x, eyeY, b.z, this.lx, this.ly + 50, this.lz)) this.plan(FLASH, b, eyeY, x, nav.y[n] + 40, z, 130, N);
      }
    } else if (this.state === ROAM && teams && N[SMOKE] > 0 && this.goalLong && this.goal >= 0 && this.nadeRoll < 0.4) {
      const x = nav.x[this.goal], y = nav.y[this.goal], z = nav.z[this.goal], d = Math.hypot(x - b.x, z - b.z), S = this.world.smokes;
      if (d < 400 || d > 1000) return;
      if (S) for (const o of S) if ((o.x - x) ** 2 + (o.z - z) ** 2 < 160000) return;
      this.plan(SMOKE, b, eyeY, x, y + 4, z, 160, N);
    }
  }
  // Commit to a throw if the arc gets within `miss` units of the target and no friend stands in or under it.
  plan(w, b, eyeY, x, y, z, miss, N) {
    const dx = x - b.x, dz = z - b.z, d = Math.hypot(dx, dz), ux = dx / d, uz = dz / d, pitch = lob(d, y - eyeY); if (!(pitch < 0.75)) return false;
    for (const o of this.allies) {
      if (o === b || o.body === b || o.alive === false) continue;
      const rx = o.x - b.x, rz = o.z - b.z, k = rx * ux + rz * uz; if (rx * rx + rz * rz < 1) continue;
      if ((k > 0 && k < 260 && Math.abs(rx * uz - rz * ux) < 40) || (w === HE && (o.x - x) ** 2 + (o.z - z) ** 2 < 122500)) return false;
    }
    const q = pitch + THROW.tilt, vh = THROW.speed * Math.cos(q), vy = THROW.speed * Math.sin(q) + THROW.lift, T = (d - THROW.ahead) / vh;
    let px = b.x, py = eyeY - THROW.drop, pz = b.z;
    for (let i = 0; i <= 8; i++) {
      const t = T * i / 8, h = THROW.ahead + vh * t, X = b.x + ux * h, Y = eyeY - THROW.drop + vy * t - THROW.gravity / 2 * t * t, Z = b.z + uz * h, r = this.world.trace(px, py, pz, X, Y, Z);
      if (r.f < 1) { px += (X - px) * r.f; pz += (Z - pz) * r.f; if ((px - x) ** 2 + (pz - z) ** 2 > miss * miss || (px - b.x) ** 2 + (pz - b.z) ** 2 < 220 * 220) return false; break; }
      px = X; py = Y; pz = Z;
    }
    if (w !== HE && !this.worthIt(w, b, eyeY, Math.atan2(-dx, -dz), pitch, x, y, z)) return false;
    this.nade = w; this.nadeHeld = -1; this.nadeStart = this.t; this.nadePressed = 0; this.nadeLeft = N[w]; this.nadeYaw = Math.atan2(-dx, -dz); this.nadePitch = pitch; this.nadeX = x; this.nadeY = y; this.nadeZ = z; return true;
  }
  // Where will it go off, bounces and all? A flash has to be seen by them and not by us, a smoke has to lie where it was meant to.
  worthIt(w, b, eyeY, yaw, pitch, x, y, z) {
    const g = FLIGHT, W = this.world, v = THROW.speed, c = Math.cos(pitch + THROW.tilt), sy = Math.sin(yaw), cy = Math.cos(yaw), dyn = W.dyn; let n = 0; W.dyn = NOBODY;
    g.x = b.x - sy * THROW.ahead; g.y = eyeY - THROW.drop; g.z = b.z - cy * THROW.ahead; g.vx = -sy * c * v; g.vy = Math.sin(pitch + THROW.tilt) * v + THROW.lift; g.vz = -cy * c * v; g.fuse = 1.6;
    while (g.fuse > 0 || w === SMOKE && n < 160 && g.vx * g.vx + g.vy * g.vy + g.vz * g.vz > 900) { stepNade(W, g, 1 / 48); n++; }
    W.dyn = dyn; if (w === SMOKE) return (g.x - x) ** 2 + (g.z - z) ** 2 < 32400 && Math.abs(g.y - y) < 60;
    this.popX = g.x; this.popY = g.y; this.popZ = g.z;
    for (const o of this.allies) { // the others get a shout and turn away; who is busy, or has only his own ears, must not be in its light
      if (o === b || o.body === b || o.alive === false || o.brain && o.brain.state !== FIGHT) continue;
      if ((o.x - g.x) ** 2 + (o.z - g.z) ** 2 < 2.2e6 && W.clear(o.x, o.y + 60, o.z, g.x, g.y + 6, g.z)) return false;
    }
    return (x - g.x) ** 2 + (z - g.z) ** 2 < 1e6 && W.clear(this.fxTo, this.fyTo, this.fzTo, g.x, g.y + 6, g.z);
  }
  // "Flash!": somebody on our side says so, and gives the place.
  lookAway(x, z) { this.away = this.t + 1.7; this.awayYaw = Math.atan2(x - this.px, z - this.pz); }
  throwNade(me, speed, dt) {
    const t = this.t, b = me.body, c = this.cmd, w = this.nade;
    if (me.nades && me.nades[w] < this.nadeLeft) return this.nadeDone(t, true);
    if (this.nadePressed > 0 ? t - this.nadePressed > 0.9 : t - this.nadeStart > 2.6) return this.nadeDone(t, false);
    this.brake(b, speed);
    if (!this.nadePressed) { // still drifting to a stop: keep the solution current
      const dx = this.nadeX - b.x, dz = this.nadeZ - b.z, p = lob(Math.hypot(dx, dz), this.nadeY - b.y - b.eye); this.nadeYaw = Math.atan2(-dx, -dz); if (p === p) this.nadePitch = p;
    }
    this.turn(this.nadeYaw, this.nadePitch, 11, SKILL.rate[this.level], 0, 0, dt, 0.95);
    if (me.weapon !== w) { this.nadeHeld = -1; return; }
    if (this.nadeHeld < 0) this.nadeHeld = t;
    if (this.nadePressed) { c.fire = t - this.nadePressed < 0.05; return; }
    if (t - this.nadeHeld > 0.66 && speed < 30 && Math.abs(wrap(this.nadeYaw - this.yaw)) < 0.03 && Math.abs(this.nadePitch - this.pitch) < 0.03) { this.nadePressed = t; c.fire = true; }
  }
  nadeDone(t, ok) {
    if (ok) this.thrown++;
    if (ok && this.nade === FLASH) { this.lookAway(this.popX, this.popZ); this.pauseUntil = t + 1.5; for (const o of this.allies) if (o.brain && o.brain !== this && o.alive !== false) o.brain.lookAway(this.popX, this.popZ); }
    if (ok && this.nade === SMOKE) this.pauseUntil = t + 2; // let it bloom, then cross
    this.nade = 0; this.nadePressed = 0; this.nadeNext = t + (ok ? this.range(10, 18) : 4); this.nadeRoll = this.rnd(); this.huntUntil += 1.5; this.deadline = t + 6;
  }

  // ------------------------------------------------ fighting

  fight(me, s, eyeY, speed, dt) {
    const t = this.t, c = this.cmd, b = me.body, L = this.level, w = me.weapon;
    const dx = s.x - b.x, dz = s.z - b.z, d = Math.max(1, Math.sqrt(dx * dx + dz * dz)), ux = dx / d, uz = dz / d;
    this.engagedDist = d;

    // --- aim: lead the target from a delayed idea of its velocity, plus an error that shrinks while tracking
    const seen = 1 - Math.exp(-dt / SKILL.lag[L]); s.pvx += (s.vx - s.pvx) * seen; s.pvz += (s.vz - s.pvz) * seen;
    const lag = SKILL.lag[L], ax = dx + (s.pvx - s.vx) * lag, az = dz + (s.pvz - s.vz) * lag;
    const head = s.head && (!s.chest || (this.aimHead && w !== 2 && w !== W.NOVA && this.shots < 4)), size = head ? 4.5 : 9;
    const ay = s.y + s.eye + (head ? 1 : s.chest ? -SKILL.low[L] : -8) - eyeY, d2 = ax * ax + az * az;
    this.err = SKILL.err1[L] + (this.err - SKILL.err1[L]) * Math.exp(-dt / SKILL.settle[L]);
    if (t > this.errAt) { this.errAt = t + this.range(0.14, 0.42); this.ex1 = this.gauss(); this.ey1 = this.gauss(); }
    const ease = 1 - Math.exp(-dt * 7); this.ex += (this.ex1 - this.ex) * ease; this.ey += (this.ey1 - this.ey) * ease;
    const amp = this.err * (1 + speed / 500) * (this.scoped > 0 ? 0.75 - L * 0.1 : 1); // a scope shows how far off one is
    let wy = Math.atan2(-ax, -az) + this.ex * amp, wp = Math.atan2(ay, Math.sqrt(d2)) + this.ey * amp * 0.7;
    const offYaw = Math.abs(wrap(wy - this.yaw)), k = SKILL.recoil[L];
    // me.punchP / me.punchY (radians, up and left positive) are used when the caller has them; otherwise assume a typical climb
    let comp = 0, compY = 0;
    if (me.punchP !== undefined) { comp = me.punchP * k; compY = (me.punchY || 0) * k; } else comp = Math.min(9, Math.max(0, this.shots - 1)) * (KICK[w] ?? 0) * D * k;
    const offPitch = Math.abs(wp - comp - this.pitch);
    const ff = 0.55 + L * 0.13, fy = (dz * (s.pvx - b.vx) - dx * (s.pvz - b.vz)) / (d * d) * ff;
    this.turn(wrap(wy - compY), wp - comp, SKILL.omega[L], SKILL.rate[L], clamp(fy, -3, 3), 0, dt, SKILL.damp[L]);

    // --- movement: stand to shoot, strafe between bursts
    const empty = me.ammo <= 0 && w !== 6 && w !== 7, armed = !empty && !me.reloading && s.vis;
    if (isNade(w)) { this.mx = -uz * this.strafe; this.mz = ux * this.strafe; return; } // still holding a grenade
    if (w === 6) { this.mx = ux; this.mz = uz; c.fire = d < 66 && offYaw < 0.4 && this.pulse(0.12); return; }
    const close = d < 260, run = NEAR[w] ? d < 520 : close && this.shots < 12;
    const shooting = armed && (this.burst > 0 || t > this.pause - (speed < 60 ? 0.28 : 0.13)); // no time for a step before the next burst: stay put
    if (t > this.strafeUntil) {
      this.strafe = this.rnd() < 0.78 ? -this.strafe : this.strafe; this.strafeUntil = t + (close ? this.range(0.3, 0.6) : this.range(0.35, 0.8)); this.stand = armed && this.rnd() < SKILL.still[L];
    }
    this.crossing = d > 1200 && this.level > 0 && this.job !== null && this.job.anchor && (this.job.x - b.x) ** 2 + (this.job.z - b.z) ** 2 > 14400;
    if (this.crossing && this.runOn(b)) { this.burst = 0; this.pause = t; return; } // not a duel to stop for on the way to a post
    if (d > 200 && (!armed && s.vis || w === W.NOVA && d > 560 && this.care) && this.stepBack(b, s)) { /* nothing to shoot with, or nothing that reaches that far: round the corner */ }
    else if (shooting && !run) this.brake(b, speed);
    else if (!this.stand) {
      const push = !armed ? -0.6 : this.job && this.job.anchor ? 0 : d > NEAR[w] ? 0.8 : d > 1500 && !SNIPER[w] ? 0.5 : 0;
      this.mx = -uz * this.strafe + ux * push; this.mz = ux * this.strafe + uz * push;
      const l = Math.hypot(this.mx, this.mz); this.mx /= l; this.mz /= l;
    }

    // --- trigger
    if (empty) { this.burst = 0; if (!me.reloading) c.reload = true; return; }
    if (me.reloading && !(w === W.NOVA && me.ammo > 1 && d < 600)) { this.burst = 0; this.pause = t; return; }
    if (SNIPER[w]) c.scope = d > 280 && t - this.shotAt > 0.55;
    if (!s.vis) { if (this.burst > 0 && L > 0 && t - s.last < 0.12 && AUTO[w]) c.fire = true; return; }
    if (this.burst <= 0) {
      if (this.shooting) { // a burst just ended
        this.shooting = false; this.crouch = false;
        const semi = !AUTO[w];
        this.pause = t + SKILL.wait[L] + (SNIPER[w] || w === W.NOVA ? RATE[w] - 0.1 : semi ? (d > 700 ? this.range(0.2, 0.4) : this.range(0.02, 0.15)) : close ? this.range(0, 0.1) : d > 1000 ? this.range(0.28, 0.5) : this.range(0.18, 0.36));
        if (this.rnd() < 0.4) this.aimHead = this.rnd() < SKILL.head[L];
      }
      if (t < this.pause) return;
      this.shooting = true;
      const n = SNIPER[w] || w === W.NOVA ? 1 : !AUTO[w] ? (d > 700 ? 1 : 2) : d < 280 ? this.range(9, 20) : d < 600 ? this.range(5, 9) : d < 1100 ? this.range(3, 5.4) : this.range(1, 3.2);
      this.burst = Math.max(1, Math.round(n));
      this.crouch = AUTO[w] === 1 && d > 280 && d < 950 && this.rnd() < 0.24;
    }
    if (this.crouch) c.duck = true;
    const one = SNIPER[w] && c.scope, tol = one ? size * 0.8 / d + (3 - L) * 0.005 : size * 1.25 / d + (0.022 - L * 0.006) + (close ? 0.03 : 0), // a single shot has to sit, a spray finds its way
       steady = run || (speed < ACCURATE[w] && b.ground);
    const spraying = this.shots >= 1 && t - this.shotAt < 0.2 && AUTO[w];
    if (!steady || offYaw > tol * (spraying ? 2.2 : 1) || offPitch > (one ? tol : tol + 0.01) * (spraying ? 2.5 : 1.3)) return;
    if (SNIPER[w] && c.scope && this.scoped < 0.42 - L * 0.07) return;
    if (SNIPER[w] && !c.scope && d > 280 || w === W.NOVA && d > 900) return;
    c.fire = AUTO[w] ? true : this.pulse(RATE[w] * 0.5);
  }
  // On along the way to the post, whoever is in view.
  runOn(b) {
    const nav = this.nav; if (this.wp >= this.route.length) { if (this.t - this.pathAt < 0.5) return false; this.setGoal(b, nav.nearest(this.job.x, this.job.y, this.job.z)); }
    let n = this.route[this.wp]; if (n === undefined) return false; let dx = nav.x[n] - b.x, dz = nav.z[n] - b.z, l = Math.hypot(dx, dz); if (l < 24) { this.wp++; return this.wp < this.route.length; }
    this.mx = dx / l; this.mz = dz / l; return true;
  }
  // A place two steps away that this enemy cannot see: one guess, one sight line per call. True while on the way there.
  stepBack(b, s) {
    const nav = this.nav, w = this.world;
    if (this.cover < 0) {
      if (this.covers++ > 30) return false; let n = nav.at(b.x, b.z, b.y); if (n < 0) return false;
      for (let k = this.covers & 1; k < 2; k++) { const f = nav.first[n]; n = nav.link[f + (this.rnd() * (nav.first[n + 1] - f) | 0)]; }
      const x = nav.x[n], y = nav.y[n], z = nav.z[n]; if ((x - s.x) ** 2 + (z - s.z) ** 2 < 22500 || w.clear(s.x, s.y + s.eye, s.z, x, y + 60, z) || !nav.walkable(w, b.x, b.y, b.z, n)) return false;
      this.cover = n;
    }
    const dx = nav.x[this.cover] - b.x, dz = nav.z[this.cover] - b.z, l = Math.hypot(dx, dz); if (l < 14) return false;
    this.mx = dx / l; this.mz = dz / l; return true;
  }
  // Semi-automatic trigger: pull until the shot goes off (or a short time passes), then let go before the next pull.
  pulse(rest) {
    const t = this.t;
    if (this.release > this.held) { if (t - this.release < rest) return false; this.held = t; }
    else if (t - this.held > 0.14) { this.release = t; return false; }
    return true;
  }
}
