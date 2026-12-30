// Bomb defusal inside a running match: joins the rules (rounds.js) and the bots' plan (squad.js) to Game.
// The host decides everything here; clients only say "I hold the use key" (a flag) and "I want this" (an event).
import { TICK } from './physics.js';
import { Rounds, B, T, WHY, HALF, LIMIT, LAST, BLAST, START, ATT, SIDE, bombDamage, packGear, shopping, teamPlan } from './rounds.js';
import { Squad } from './squad.js';
import { BombView } from './bombview.js';
import * as THREE from './vendor/three.module.min.js';

const v3 = new THREE.Vector3(), WHYTEXT = { [WHY.time]: 'Time ran out', [WHY.bomb]: 'The bomb went off', [WHY.defuse]: 'Bomb defused' };

export class BombMode {
  constructor(g) {
    this.g = g; const S = this.sites = g.world.map.sites; this.rules = new Rounds(S); this.squad = new Squad(g.nav, g.world.map); this.view = null; this.list = []; this.shown = -1; this.beepAt = 0; this.beepOn = 0;
    this.rest = (x, y, z) => this.land(x, y, z); this.clear = (e, b) => g.world.clear(e.x, e.y + 44, e.z, b.x, b.y + 10, b.z);
    this.marks = Array.from({ length: 3 }, (_, i) => ({ label: i < 2 ? S[i].name : '', x: 0, y: 0, visible: 0, hot: false, wx: i < 2 ? S[i].x : 0, wy: 60 + (S[i]?.y || 0), wz: i < 2 ? S[i].z : 0 }));
    this.spots = this.marks.map(() => ({ x: 0, z: 0, label: '', on: false })); this.role = 0;
  }
  get on() { return this.g.match?.mode === 3; }
  attacking(e) { return e.team === ATT; }

  // ---------- life of a match ----------
  fresh() { this.rules.reset(); this.squad.reset(); this.shown = B.none; }
  dispose() { this.view?.dispose(); this.view = null; } // the map is about to go
  stop() { this.rules.reset(); this.shown = -1; this.view?.hide(); }
  // Hand somebody what they own. Called on every spawn, and when a purchase arrives.
  outfit(e, spawned) {
    const p = this.rules.purse(e.id), code = packGear(p); if (!spawned && code === e.gear) return; e.gear = code; const w = e.gun.cur;
    e.gun.give(p.primary, p.secondary, p.nades); e.armor = p.armor; e.helmet = p.helmet; e.kit = p.kit; e.weapon = e.gun.cur; if (e.kind === 'me' && (spawned || w !== e.gun.cur)) this.g.view.equip(e.gun.cur);
  }
  // A bot from the previous host: same purse, minus what it has used up.
  takeOver(e) { const armor = e.armor, left = e.left ?? 7; e.respawn = Infinity; e.gun.endless = true; this.outfit(e, true); e.armor = Math.min(e.armor, armor); for (let i = 0; i < 3; i++) if (!(left >> i & 1)) e.gun.mag[7 + i] = 0; }
  // Between two rounds: the living keep what is left. Everybody else starts bare.
  carry(m) { if (m.round === HALF) [m.sa, m.sb] = [m.sb, m.sa]; this.rules.next(this.people(), m.round + 1); this.squad.reset(); }
  // Where the host believes everybody is: its own by the simulation, the others by their latest message.
  people() {
    const L = this.list; L.length = 0;
    for (const e of this.g.list) {
      if (e.owned) { e.left = (e.gun.mag[7] ? 1 : 0) | (e.gun.mag[8] ? 2 : 0) | (e.gun.mag[9] ? 4 : 0); L.push(e); continue; }
      const r = e.rec ??= {}, s = e.buf?.[e.buf.length - 1]; r.id = e.id; r.team = e.team; r.alive = e.alive && !!s; r.x = s ? s[1] : e.x; r.y = s ? s[2] : e.y; r.z = s ? s[3] : e.z; r.ground = s ? !!(s[6] & 1) : false; r.use = e.use; r.armor = e.armor; r.left = e.left; L.push(r);
    }
    return L;
  }
  // A dropped bomb falls to the floor, and never where nobody can walk.
  land(x, y, z) { const n = this.g.nav, i = n.nearest(x, y, z), gy = this.g.ground(x, y + 4, z); return Math.hypot(n.x[i] - x, n.z[i] - z) > 60 || Math.abs(n.y[i] - gy) > 30 ? [n.x[i], n.y[i], n.z[i]] : [x, gy, z]; }

  // ---------- host ----------
  rounds(m) {
    const g = this.g, R = this.rules, b = R.bomb;
    if (m.rs === 0) {
      this.assign(m); for (const e of g.list) if (e.kind === 'bot' && e.alive) this.shop(e, m);
      if (m.left <= 0) { m.rs = 1; m.end = g.time + T.live; m.left = T.live; g.roundCall(); } return;
    }
    if (m.rs === 2) {
      if (m.left > 0) return; if (R.over(m.sa, m.sb, m.round)) { m.rs = 0; return g.endMatch(); }
      this.carry(m); m.round++; m.rs = 0; m.end = g.time + T.freeze; m.left = T.freeze; g.balance(); g.even(true); g.newRound(); return;
    }
    if (b.state === B.none) this.assign(m);
    const was = b.state, L = this.people(), win = R.tick(TICK, L, m.left, this.rest, this.clear);
    if (b.state === B.planted && was !== B.planted) { m.end = g.time + T.fuse; m.left = T.fuse; }
    if (!win) { if (m.left <= 0) { m.end = g.time + T.live; m.left = T.live; } return; } // nobody to play against yet: the clock starts over
    R.settle(win, R.why, L); win === 1 ? m.sa++ : m.sb++; m.rs = 2; m.end = g.time + T.after; m.left = T.after; this.squad.stop(g.list); g.roundCall();
  }
  assign(m) { // one attacker carries the bomb
    const R = this.rules, b = R.bomb, L = this.list; for (const e of this.g.list) R.purse(e.id);
    if (b.state === B.carried) { const c = this.g.ents.get(b.carrier); if (c?.alive && c.team === ATT) return; }
    L.length = 0; for (const e of this.g.list) if (e.alive && e.team === ATT) L.push(e); if (!L.length) { b.state = B.none; b.carrier = ''; return; }
    const e = L[Math.random() * L.length | 0]; R.give(e.id); b.x = e.x; b.y = e.y; b.z = e.z;
  }
  shop(e, m) {
    const key = m.id + ':' + m.round; if (e.shopped === key || m.left > T.freeze - 1 - (+e.id.slice(1) || 0) * .35) return; e.shopped = key; const a = this.attacking(e), R = this.rules, p = R.purse(e.id);
    let awp = true; for (const o of this.g.list) if (o !== e && o.team === e.team && R.purse(o.id).primary === 2) awp = false;
    const last = this.lastChance(m);
    if (this.planKey !== key) { this.planKey = key; this.plans = ['', '', '']; } const plans = this.plans; // the first to shop on either side asks the others
    if (!plans[e.team] && m.round % HALF !== 1) plans[e.team] = teamPlan(this.g.list.filter(o => o.team === e.team).map(o => R.purse(o.id)), { attacking: a, last, roll: Math.random() });
    for (const i of shopping(p, { plan: plans[e.team], attacking: a, last, awp, roll: Math.random(), level: m.diff })) R.buy(e.id, i, a); this.outfit(e);
  }
  lastChance(m) { return Math.max(m.sa, m.sb) >= LIMIT - 1 || m.round === HALF || m.round === LAST; } // money is worth nothing after this round
  // Somebody wants something. Only in the freeze, only the living, only for their own money and side.
  buy(e, item) {
    const m = this.g.match; if (!this.g.host || !this.on || m.rs || m.phase || !e?.alive) return 'closed'; const no = this.rules.buy(e.id, item, this.attacking(e)); if (!no && e.owned) this.outfit(e); return no;
  }
  think(live) { const g = this.g, m = g.match; if (m.phase || m.rs === 2) this.squad.stop(g.list); else this.squad.plan(g.list, this.rules, m.left, live, g.time); }

  // ---------- everyone ----------
  open() { const g = this.g; return this.on && !g.match.rs && !g.match.phase && !!g.me?.alive; }
  // My own purchase: at once when I am the host, otherwise asked for.
  request(item) { const g = this.g; if (!this.open()) return 'closed'; const no = this.rules.price(g.me.id, item, this.attacking(g.me)); if (typeof no === 'string') return no; if (g.host) return this.buy(g.me, item); g.askBuy(item); return ''; }
  // One key buys what makes sense for my money, by the rules the bots shop by. Returns how many things; 0: better save, or all there already.
  auto() { const g = this.g; if (!this.open()) return 0; let n = 0; for (const i of shopping(this.rules.purse(g.me.id), { attacking: this.attacking(g.me), last: this.lastChance(g.match), awp: false, roll: .5 })) if (!this.request(i)) n++; return n; }
  // Would E mean the bomb here, rather than a gun on the floor?
  wantsHands(e) { if (!this.on || this.g.match.rs !== 1) return false; const R = this.rules; return R.canPlant(e) || this.canReach(e); }
  canReach(e) { return this.rules.canDefuse(e) && this.clear(e, this.rules.bomb); }
  // Holding E where it means something: hands are full, so no walking and no shooting.
  hands(me, c, live) {
    const R = this.rules, m = this.g.match; me.use = !!c.use && live && m.rs === 1 && (R.canPlant(me) || this.canReach(me) && (!R.bomb.actor || R.bomb.actor === me.id));
    if (me.use) { c.f = c.s = 0; c.jump = c.fire = c.fire2 = false; }
  }
  adopt(o) { this.rules.adopt(o.k, o.q); const me = this.g.me; if (me?.alive && me.life && this.on && !this.g.match.rs) this.outfit(me); }
  tick(dt) {
    const g = this.g, R = this.rules, b = R.bomb; if (this.shown < 0) this.shown = b.state; if (b.state !== this.shown) this.changed(this.shown);
    if (!g.host && b.actor) b.progress = Math.min(R.needs(b.actor), b.progress + dt); // smooth between two messages
    if (b.state === B.planted && g.match.rs === 1 && g.time > this.beepAt) { this.beepAt = g.time + Math.max(.12, .1 + .9 * g.match.left / T.fuse); this.beepOn = g.time + .09; g.A.play('beep', { x: b.x, y: b.y + 8, z: b.z }); }
  }
  // The same on every screen, whoever decided it.
  changed(was) {
    const g = this.g, b = this.rules.bomb; this.shown = b.state; this.beepAt = 0;
    if (b.state === B.planted) { g.ui.banner('Bomb planted', `Site ${this.sites[b.site]?.name ?? ''}`, 2600); g.A.play('round_start'); }
    else if (b.state === B.defused) g.A.play('bolt', { x: b.x, y: b.y + 8, z: b.z }); else if (b.state === B.exploded) this.blow();
    else if (b.state === B.carried && was === B.dropped && b.carrier === g.me.id) g.ui.banner('You have the bomb', 'Plant it at A or B', 2200);
  }
  blow() {
    const g = this.g, b = this.rules.bomb, me = g.me, eye = g.eyes, up = me.alive;
    for (const e of [...g.list]) if (e.owned && e.alive) { const dx = e.x - b.x, dy = e.y + 40 - b.y, dz = e.z - b.z, d = Math.hypot(dx, dy, dz) || 1, q = bombDamage(d); if (q > 1) g.damage(e, null, q, 1, 7, dx / d, dy / d, dz / d); }
    if (up && !me.alive) g.ui.death({ by: 'The bomb', weapon: -1, hpLeft: 0 });
    g.A.play('explosion', { x: b.x, y: b.y + 20, z: b.z, gain: 1.8 }); g.shake = Math.max(g.shake || 0, Math.max(0, 1.6 - Math.hypot(eye.x - b.x, eye.z - b.z) / BLAST)); g.sim?.blast(b.x, b.y, b.z, 500, 2);
    for (let i = 0; i < 5; i++) { const a = i * 1.257, r = i ? 70 : 0; g.R.fx.explosion(b.x + Math.cos(a) * r, b.y + 4 + i * 9, b.z + Math.sin(a) * r); }
  }
  call() {
    const g = this.g, m = g.match, a = this.attacking(g.me); if (m.rs === 1) { g.ui.banner(a ? 'Attack' : 'Defend', this.duty(g.me), 2400); g.A.play('round_start'); g.prev = [m.sa, m.sb]; return; } if (m.rs !== 2) return;
    const [x, y] = g.prev || [m.sa, m.sb], win = m.sa > x ? 1 : m.sb > y ? 2 : 0; g.prev = [m.sa, m.sb]; const why = WHYTEXT[this.rules.why] || (win ? `${SIDE[3 - win]} are out` : '');
    g.ui.banner(win ? `${SIDE[win]} win the round` : 'Round over', `${why}, ${m.sa} : ${m.sb}${g.hero(win)}`, 3600); g.A.play(win === g.me.team ? 'round_win' : 'round_lose');
  }
  // After newRound has put everybody back.
  begin() { const g = this.g; this.shown = this.rules.bomb.state <= B.carried ? this.rules.bomb.state : -1; if (g.match.round === HALF + 1) g.ui.banner('Sides change', this.attacking(g.me) ? 'You attack now, in orange' : 'You defend now, in blue', 3600); }

  // Everybody trades places at half time, each machine its own people.
  swap() { if (this.g.match.round === HALF + 1) for (const e of this.g.list) if (e.owned) e.team = 3 - e.team; }

  // ---------- what the screen shows ----------
  // What this player is there for right now.
  duty(e) {
    const b = this.rules.bomb, a = this.attacking(e); if (this.g.match.rs === 2 || this.g.match.phase) return '';
    if (b.state === B.planted) return a ? 'Guard the bomb until it goes off' : `Defuse the bomb at ${this.sites[b.site]?.name ?? 'the site'}`;
    if (!a) return 'Stop them planting at A or B'; return b.state === B.dropped ? 'Pick up the bomb' : b.carrier === e.id ? 'Plant the bomb at A or B' : 'Protect the bomb carrier';
  }
  hud(h, cam, w, ht) {
    const g = this.g, m = g.match, me = g.eyes, R = this.rules, b = R.bomb, p = R.purses.get(me.id), a = this.attacking(me), planted = b.state === B.planted;
    h.attacking = a; h.duty = this.duty(me); h.money = p ? p.money : START; h.helmet = !!me.helmet && me.armor > 0; h.kit = !!p?.kit && !a; h.carry = b.state === B.carried && b.carrier === me.id; h.shop = this.open(); h.purse = p; h.rules = R; h.me = me.id; h.ticking = planted && m.rs === 1;
    const mine = b.actor === me.id && me.use; h.job = mine ? (planted ? 2 : 1) : 0; h.jobFrac = mine ? b.progress / R.needs(me.id) : 0; h.jobLeft = mine ? R.needs(me.id) - b.progress : 0;
    h.hint = mine || me !== g.me || !me.alive || m.rs !== 1 ? 0 : R.canPlant(me) ? 1 : !b.actor && this.canReach(me) ? 2 : 0;
    for (let i = 0; i < 3; i++) {
      const k = this.marks[i], s = this.spots[i]; let show, far;
      if (i < 2) { show = !(planted || b.state === B.exploded || b.state === B.defused); far = h.carry || !m.rs ? 9e3 : 1300; }
      else { show = planted || b.state === B.dropped && a; far = 9e3; k.wx = b.x; k.wy = b.y + 34; k.wz = b.z; k.hot = planted; }
      s.on = i < 2 || show; s.x = k.wx; s.z = k.wz; s.label = k.label; k.visible = 0; if (!show || g.match.phase) continue;
      const d = Math.hypot(k.wx - g.cam.x, k.wz - g.cam.z); if (d > far) continue; v3.set(k.wx, k.wy, k.wz).project(cam); if (v3.z > 1 || Math.abs(v3.x) > 1 || Math.abs(v3.y) > 1) continue;
      k.x = (v3.x * .5 + .5) * w; k.y = (.5 - v3.y * .5) * ht; k.visible = (i < 2 ? Math.min(1, Math.max(.45, 1.3 - d / 2600)) : 1) * Math.min(1, Math.max(.12, Math.hypot(k.x - w / 2, k.y - ht / 2) / ht * 6)); // steps aside where you aim
    }
    h.marks = this.marks; return h;
  }
  draw() {
    const g = this.g; if (!this.on) { this.view?.hide(); return; } this.view ??= new BombView(g.R, this.sites); const b = this.rules.bomb, c = b.state === B.carried ? g.ents.get(b.carrier) : null;
    this.view.draw(b, c, c === g.me || c === g.spec, g.time < this.beepOn, g.time);
  }
}
