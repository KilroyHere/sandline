// Weapon data and the per-player weapon state machine. Pure logic shared by humans and bots.
// Ids 10 to 13 stay empty: the shop and the console use them for armour, kit and health (rounds.js). So the tables below, and every other
// table by weapon, have a hole there: go through WEAPON_IDS or GUN_IDS, never from 0 to a count, and ask isPrimary() and its friends.
export const W = { AK: 0, M4: 1, AWP: 2, SMG: 3, DEAGLE: 4, USP: 5, KNIFE: 6, HE: 7, FLASH: 8, SMOKE: 9, NOVA: 14, SCOUT: 15, GLOCK: 16, GALIL: 17 };

// Spray patterns: cumulative bullet offset from the aim point in degrees, x right, y up.
const AK = { y: [0, .25, .9, 1.9, 3.1, 4.2, 5.2, 6, 6.6, 7.1, 7.4, 7.6, 7.7, 7.8, 7.9, 7.9, 8, 8, 8.1, 8.2, 8.2, 8.3, 8.3, 8.4, 8.4, 8.4, 8.5, 8.5, 8.5, 8.5],
  x: [0, -.1, .1, .1, -.2, -.3, -.2, .2, -.3, -1.2, -2, -2.4, -2.3, -1.5, -.2, 1, 2, 2.6, 2.9, 2.8, 3, 2.6, 2.4, 2.8, 2.9, 2.2, 1, -.4, -1.4, -1.8] };
const M4 = { y: [0, .2, .6, 1.3, 2.2, 3.1, 3.9, 4.6, 5.1, 5.4, 5.6, 5.8, 5.9, 6, 6, 6.1, 6.1, 6.2, 6.2, 6.2, 6.3, 6.3, 6.3, 6.4, 6.4, 6.4, 6.4, 6.5, 6.5, 6.5],
  x: [0, .05, -.1, .1, .3, .2, -.2, -.6, -.9, -1.3, -1.5, -1.3, -.8, -.1, .6, 1.1, 1.5, 1.7, 1.6, 1.8, 1.7, 1.2, .8, .3, -.3, -.8, -1, -1.2, -1, -.8] };
// Climbs like its big brother but drifts right first, then swings far left.
const GALIL = { y: [0, .22, .8, 1.7, 2.7, 3.6, 4.4, 5.1, 5.6, 6, 6.3, 6.5, 6.6, 6.7, 6.8, 6.8, 6.9, 6.9, 7, 7, 7.1, 7.1, 7.2, 7.2, 7.2, 7.3, 7.3, 7.3, 7.4, 7.4],
  x: [0, .05, .15, .3, .35, .2, -.1, -.2, .1, .7, 1.4, 1.9, 2.1, 1.8, 1, 0, -1, -1.8, -2.3, -2.5, -2.4, -2.6, -2.3, -1.7, -1, -.2, .6, 1.1, 1.3, 1] };
const SMG = { y: M4.y.map(v => v * .8), x: AK.x.map(v => v * .55) };

export const WEAPONS = [
  { name: 'AK-47', dmg: 36, rpm: 600, mag: 30, reserve: 90, armor: .775, range: .98, speed: 215, reload: 2.4, draw: .9, auto: true, pat: AK, stand: .26, crouch: .2, move: 7, air: 10, bloom: .1, pen: 60 },
  { name: 'M4', dmg: 33, rpm: 666, mag: 30, reserve: 90, armor: .7, range: .97, speed: 225, reload: 2.8, draw: .9, auto: true, pat: M4, stand: .22, crouch: .17, move: 6, air: 9, bloom: .08, pen: 54 },
  { name: 'AWP', dmg: 115, rpm: 41, mag: 5, reserve: 30, armor: .975, range: .99, speed: 200, reload: 3.4, draw: 1.1, auto: false, kick: 2.6, stand: 3.4, crouch: 2.6, scoped: .03, move: 5, air: 8, bloom: 0, pen: 115, zoom: [40, 15] },
  { name: 'MP9', dmg: 26, rpm: 857, mag: 30, reserve: 120, armor: .6, range: .87, speed: 240, reload: 2.0, draw: .7, auto: true, pat: SMG, stand: .5, crouch: .4, move: 1.1, air: 2.6, bloom: .06, pen: 26 },
  { name: 'Deagle', dmg: 53, rpm: 267, mag: 7, reserve: 35, armor: .932, range: .85, speed: 230, reload: 2.1, draw: .7, auto: false, kick: 3.4, stand: .2, crouch: .16, move: 3.2, air: 9, bloom: 1.5, pen: 48 },
  { name: 'USP', dmg: 35, rpm: 352, mag: 12, reserve: 36, armor: .505, range: .91, speed: 240, reload: 2.0, draw: .6, auto: false, kick: .9, stand: .18, crouch: .14, move: 1.1, air: 5, bloom: .4, pen: 18 },
  { name: 'Knife', dmg: 40, rpm: 150, mag: 0, reserve: 0, armor: .85, range: 1, speed: 250, reload: 0, draw: .45, auto: true, melee: true, stand: 0, crouch: 0, move: 0, air: 0, bloom: 0 },
  { name: 'HE grenade', dmg: 98, rpm: 60, mag: 1, reserve: 0, armor: .575, range: 1, speed: 245, reload: 0, draw: .6, auto: false, nade: true, stand: 0, crouch: 0, move: 0, air: 0, bloom: 0 },
  { name: 'Flashbang', dmg: 0, rpm: 60, mag: 1, reserve: 0, armor: 1, range: 1, speed: 245, reload: 0, draw: .6, auto: false, nade: true, stand: 0, crouch: 0, move: 0, air: 0, bloom: 0 },
  { name: 'Smoke grenade', dmg: 0, rpm: 60, mag: 1, reserve: 0, armor: 1, range: 1, speed: 245, reload: 0, draw: .6, auto: false, nade: true, stand: 0, crouch: 0, move: 0, air: 0, bloom: 0 },
];
// pellets: per round, cone: how far they scatter in degrees. shells: loads one at a time, seconds before the first, for each, and after the last.
// settle: seconds until the climb goes away (otherwise a quarter more than the time between two shots). scopeSpeed: running speed while scoped.
WEAPONS[W.NOVA] = { name: 'Nova', dmg: 26, pellets: 9, cone: 2.3, rpm: 68, mag: 8, reserve: 32, armor: .5, range: .7, speed: 220, reload: 5, shells: [.45, .5, .55], draw: .9, auto: false, kick: 3.2, settle: .35, stand: .3, crouch: .2, move: 1.6, air: 3.5, bloom: 0, pen: 10 };
WEAPONS[W.SCOUT] = { name: 'Scout', dmg: 88, rpm: 48, mag: 10, reserve: 90, armor: .85, range: .98, speed: 230, scopeSpeed: 230, reload: 3.7, draw: 1, auto: false, kick: 1.7, settle: .4, stand: 1.9, crouch: 1.5, scoped: .04, move: 3.2, air: 4, bloom: 0, pen: 90, zoom: [40, 15] };
WEAPONS[W.GLOCK] = { name: 'Glock', dmg: 30, rpm: 400, mag: 20, reserve: 120, armor: .47, range: .85, speed: 240, reload: 2.2, draw: .6, auto: false, kick: .7, stand: .24, crouch: .19, move: .8, air: 4, bloom: .35, pen: 18 };
WEAPONS[W.GALIL] = { name: 'Galil', dmg: 30, rpm: 666, mag: 35, reserve: 90, armor: .775, range: .98, speed: 215, reload: 3, draw: .9, auto: true, pat: GALIL, stand: .32, crouch: .25, move: 6.5, air: 10, bloom: .1, pen: 56 };

export const PRIMARY = [0, 1, 2, 3, W.NOVA, W.SCOUT, W.GALIL], SECONDARY = [4, 5, W.GLOCK];
const KIND = []; for (const w of PRIMARY) KIND[w] = 0; for (const w of SECONDARY) KIND[w] = 1; KIND[W.KNIFE] = 2; for (const w of [W.HE, W.FLASH, W.SMOKE]) KIND[w] = 3;
export const isPrimary = w => KIND[w] === 0, isPistol = w => KIND[w] === 1, isGun = w => KIND[w] <= 1, isNade = w => KIND[w] === 3; // false for anything that is no weapon
/** Where a gun is carried: 0 on the shoulder, 1 in the holster. */
export const slotOf = w => KIND[w];
export const WEAPON_IDS = Object.keys(WEAPONS).map(Number), GUN_IDS = WEAPON_IDS.filter(isGun);
/** An id from the network: a weapon there is, or the first one. */
export const weaponId = v => (WEAPONS[v | 0] ? v | 0 : 0);
const DEG = Math.PI / 180;

export class Arsenal {
  // on: { fire(w, yawOff, pitchOff), melee(heavy), nade(), dry(), reload(w, sec, shells), load(w) for each shell, draw(w), scope(level) }
  constructor(on, rng = Math.random) { this.on = on; this.rng = rng; this.mag = new Int16Array(WEAPONS.length); this.res = new Int16Array(WEAPONS.length); this.slots = [0, 5, 6, 7, 8, 9]; this.endless = false; this.give(0, 5); } // endless: magazines still run dry, the pouch does not

  give(primary, secondary, nades = 7) { // primary -1: none yet. nades: one bit each for 7, 8, 9
    this.slots[0] = primary; this.slots[1] = secondary; this.mag.fill(0); this.res.fill(0);
    for (const w of [primary, secondary]) if (w >= 0) { this.mag[w] = WEAPONS[w].mag; this.res[w] = WEAPONS[w].reserve; }
    this.mag[7] = nades & 1; this.mag[8] = nades >> 1 & 1; this.mag[9] = nades >> 2 & 1; if (primary < 0) primary = secondary; this.cur = primary; this.last = secondary; this.next = 0; this.reloading = 0; this.reloadTotal = 1;
    this.idx = 0; this.since = 9; this.bloom = 0; this.scope = 0; this.rescope = 0; this.held = false; this.held2 = false; this.throwing = 0;
    this.viewP = 0; this.viewY = 0; this.drawn = 0; this.sway = 1; // sign of the last sideways kick for semi-autos
    this.next = WEAPONS[primary].draw * .5;
  }
  get def() { return WEAPONS[this.cur]; }
  get maxSpeed() { return this.scope ? this.def.scopeSpeed ?? 110 : this.def.speed; }
  // One gun leaves the hands: returns what is in it. `draw`: the next one comes up by itself.
  release(w, draw = false) {
    const i = this.slots.indexOf(w), had = [this.mag[w], this.res[w]]; if (i < 0 || i > 1) return [0, 0]; this.slots[i] = -1; this.mag[w] = this.res[w] = 0; if (this.last === w) this.last = 6;
    if (this.cur === w) { this.cancel(); if (draw) { this.hold(i ? 6 : this.slots[1] >= 0 ? this.slots[1] : 6); this.last = 6; } } return had;
  }
  // Another gun comes in. A rifle goes straight into the hands; a pistol only when it replaces the one being held.
  take(w, mag, res) { const i = slotOf(w), up = !i || !this.slots.includes(this.cur); this.slots[i] = w; this.mag[w] = mag; this.res[w] = res; if (up && !this.throwing) { if (this.cur !== w && this.slots.includes(this.cur)) this.last = this.cur; this.hold(w); } }
  hold(w) { this.cancel(); this.cur = w; this.idx = 0; this.bloom = 0; this.next = WEAPONS[w].draw; this.on.draw(w); }
  refill() { for (const w of [this.slots[0], this.slots[1]]) if (w >= 0) this.res[w] = WEAPONS[w].reserve; }

  select(w) {
    if (!(w >= 0) || w === this.cur || !this.slots.includes(w) || this.throwing) return;
    if (isNade(w) && !this.mag[w]) return;
    this.last = this.cur; this.hold(w);
  }
  cancel() { this.reloading = 0; this.rescope = 0; if (this.scope) { this.scope = 0; this.on.scope(0); } }
  startReload() {
    const w = this.cur, d = this.def; if (this.reloading || !d.reload || this.mag[w] >= d.mag || !this.res[w] || this.next > .35) return;
    const n = d.shells ? Math.min(d.mag - this.mag[w], this.res[w]) : 0, sec = d.shells ? d.shells[0] + n * d.shells[1] + d.shells[2] : d.reload;
    this.cancel(); this.reloading = this.reloadTotal = sec; this.loaded = 0; this.on.reload(w, sec, n);
  }
  // Shell by shell: each one counts from the moment it is in, so stopping halfway keeps what is there.
  loadShells(d) {
    const w = this.cur, t = this.reloadTotal - this.reloading - d.shells[0];
    while (t >= (this.loaded + 1) * d.shells[1] && this.mag[w] < d.mag && this.res[w]) { this.loaded++; this.mag[w]++; if (!this.endless) this.res[w]--; this.on.load?.(w); }
  }

  // Current cone radius in degrees for this body.
  spread(body) {
    const d = this.def; if (d.melee || d.nade) return 0;
    let s = body.duck ? d.crouch : d.stand; if (d.zoom && this.scope) s = d.scoped;
    if (!body.ground) return s + d.air + this.bloom;
    // Below a third of full speed a gun is as good as still. Past that it falls apart almost at once, unless you walk: stop, then shoot.
    const from = this.scope ? .15 : .34, m = Math.min(1, Math.max(0, Math.hypot(body.vx, body.vz) / d.speed - from) / (.95 - from));
    return s + d.move * (body.walk ? m : m ** .25) + this.bloom + (body.stamina > 60 ? .6 : 0);
  }
  pattern(axis) {
    const d = this.def, i = this.idx;
    if (!d.pat) return d.kick ? (axis ? Math.min(i, 3.5) * d.kick * (d.mag > 6 ? .8 : 1) : this.sway * Math.min(i, 3) * d.kick * .12) : 0;
    const a = axis ? d.pat.y : d.pat.x, k = Math.min(a.length - 1, i), n = Math.floor(k);
    return a[n] + ((a[n + 1] ?? a[n]) - a[n]) * (k - n);
  }

  update(dt, cmd, body) {
    const d = this.def; this.next -= dt; this.since += dt;
    if (this.reloading > 0) {
      this.reloading = Math.max(0, this.reloading - dt); const w = this.cur;
      if (d.shells) this.loadShells(d); else if (!this.reloading) { const n = Math.min(d.mag - this.mag[w], this.res[w]); this.mag[w] += n; if (!this.endless) this.res[w] -= n; }
    }
    if (this.throwing > 0 && (this.throwing -= dt) <= 0) { this.throwing = 0; this.on.nade(this.cur); this.mag[this.cur] = 0; const l = isNade(this.last) ? this.slots[0] < 0 ? this.slots[1] : this.slots[0] : this.last; this.select(l); this.last = this.slots[1]; }
    const cycle = 60 / d.rpm;
    if (this.since > (d.settle ?? cycle * 1.25)) this.idx = Math.max(0, this.idx - Math.max(9, this.idx * 5.5) * dt);
    this.bloom *= Math.exp(-dt * 5);
    // The view climbs with half the pattern; bullets land on the full pattern, so sprays must be pulled down.
    const k = 1 - Math.exp(-dt * 22); this.viewP += (this.pattern(1) * .5 - this.viewP) * k; this.viewY += (this.pattern(0) * .5 - this.viewY) * k;
    if (this.rescope && this.next <= .05) { this.scope = this.rescope; this.rescope = 0; this.on.scope(this.scope); }

    if (cmd.reload) this.startReload();
    const press = cmd.fire && !this.held, press2 = cmd.fire2 && !this.held2; this.held2 = !!cmd.fire2;
    if (d.zoom && press2 && !this.reloading && this.next < 1.2) { if (this.rescope) this.rescope = 0; else { this.scope = (this.scope + 1) % 3; this.on.scope(this.scope); } }
    if (cmd.scope !== undefined && d.zoom && !this.rescope && !this.reloading && this.next <= .05 && !!this.scope !== !!cmd.scope) { this.scope = cmd.scope ? 1 : 0; this.on.scope(this.scope); }

    if (d.melee) { if ((cmd.fire || cmd.fire2) && this.next <= 0) { const h = !cmd.fire; this.next = h ? 1 : .42; this.on.melee(h); } this.held = !!cmd.fire; return; }
    if (d.nade) { if (press && this.next <= 0 && this.mag[this.cur]) { this.next = 1; this.throwing = .32; this.on.nadeStart?.(); } this.held = !!cmd.fire; return; }
    // Clicking a little early still counts, so semi-autos never eat inputs.
    if (press && this.next > 0 && this.next < .12 && !d.auto) return;
    if (d.shells && press && this.reloading && this.mag[this.cur]) this.cancel(); // no need to wait for the rest
    if (this.mag[this.cur]) { if (cmd.fire && (d.auto || press) && this.next <= 0 && !this.reloading) this.shoot(body, cycle); }
    else if (!this.reloading && this.next <= 0) { // an empty gun reloads by itself, also while the trigger is still held
      const other = this.cur === this.slots[0] ? this.slots[1] : this.slots[0]; if (press) this.on.dry();
      if (this.res[this.cur]) { if (press || this.next < -.12) this.startReload(); } else if (press && other >= 0 && this.mag[other] + this.res[other] > 0) this.select(other);
    }
    this.held = !!cmd.fire;
  }
  shoot(body, cycle) {
    const d = this.def, s = this.spread(body), r = s * this.rng() * DEG, a = this.rng() * 6.2832;
    const yaw = -(this.pattern(0) * DEG) + Math.cos(a) * r, pitch = this.pattern(1) * DEG + Math.sin(a) * r;
    this.mag[this.cur]--; this.next = Math.max(cycle + this.next, cycle * .5); this.since = 0; if (!d.pat) this.sway = this.rng() > .5 ? 1 : -1;
    this.idx = Math.min(d.pat ? 29 : 5, this.idx + 1); this.bloom = Math.min(d.bloom * 10, this.bloom + d.bloom);
    this.on.fire(this.cur, yaw, pitch);
    if (d.zoom && this.scope) { this.rescope = this.mag[this.cur] ? this.scope : 0; this.scope = 0; this.on.scope(0); }
  }
}
