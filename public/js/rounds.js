// Bomb defusal, the rules alone: sides, money, shop, the bomb and how a round ends. No drawing, no sound, no network.
// The host runs tick(); everyone else holds a copy (pack / adopt), so any of them can carry on when the host leaves.
import { W, PRIMARY, isPrimary, isPistol, isNade } from './weapons.js';
export const T = { freeze: 12, live: 100, fuse: 40, plant: 3, defuse: 10, kit: 5, after: 5 }; // seconds
export const HALF = 6, LIMIT = 7, START = 800, CAP = 16000;
export const B = { none: 0, carried: 1, dropped: 2, planted: 3, defused: 4, exploded: 5 };
export const WHY = { kills: 1, time: 2, bomb: 3, defuse: 4 };
export const REACH = 64, REACH_Y = 72, GRAB = 52, STILL = 40; // how near to defuse and pick up, and how far a planter may drift
export const BLAST = 1100; // radius of the bomb, far beyond its site

// Which of the map's bomb sites this is, or -1. A site: { name, x0, z0, x1, z1, y (height of its floor, 0 if left out) }
export const siteAt = (sites, x, y, z) => { for (let i = 0; i < sites.length; i++) { const s = sites[i], h = y - (s.y || 0); if (h > -20 && h < 24 && x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1) return i; } return -1; };

// The colour is the job: blue defends and starts in the east, orange attacks from the west. After round six everybody changes
// team, and the score goes with the people.
export const DEF = 1, ATT = 2, SIDE = ['', 'Defenders', 'Attackers'];
export const LAST = HALF * 2;

// The shop. Item ids: weapons keep theirs, the rest follow. side: 1 attackers only, 2 defenders only. Order is the number key.
export const VEST = 10, HELMET = 11, KIT = 12;
export const SHOP = [
  { id: 3, price: 1250 }, { id: 0, price: 2700, side: 1 }, { id: 1, price: 3100, side: 2 }, { id: 2, price: 4750 }, { id: 4, price: 700 },
  { id: VEST, price: 650, name: 'Vest' }, { id: HELMET, price: 1000, name: 'Vest and helmet' }, { id: 7, price: 300 }, { id: 8, price: 200 }, { id: 9, price: 300 }, { id: KIT, price: 400, side: 2, name: 'Defuse kit' },
  { id: W.NOVA, price: 1050 }, { id: W.SCOUT, price: 1700 }, { id: W.GLOCK, price: 200, side: 1 }, { id: W.GALIL, price: 1800, side: 1 },
];
const ITEM = new Map(SHOP.map(i => [i.id, i]));
export const BOUNTY = [300, 300, 100, 600, 300, 300, 1500, 300]; BOUNTY[W.NOVA] = 900; // for a kill, by weapon, 300 for the rest
const WIN = { [WHY.kills]: 3250, [WHY.time]: 3250, [WHY.bomb]: 3500, [WHY.defuse]: 3500 }, LOSS = [1400, 1900, 2400, 2900, 3400];

const num = v => (Number.isFinite(v) ? v : 0), clamp = (v, a, b) => Math.max(a, Math.min(b, v)), idOf = v => (typeof v === 'string' ? v.slice(0, 24) : '');
// What somebody owns, as one number: place in PRIMARY + 1 (three bits, so seven at most), Deagle, helmet, kit, grenades (one bit each), armour, Glock.
export const packGear = p => (PRIMARY.indexOf(p.primary) + 1) | (p.secondary === 4 ? 8 : p.secondary === W.GLOCK ? 65536 : 0) | (p.helmet ? 16 : 0) | (p.kit ? 32 : 0) | p.nades << 6 | p.armor << 9;
const unpackGear = (p, g) => { g = num(g) | 0; p.primary = PRIMARY[(g & 7) - 1] ?? -1; p.secondary = g & 8 ? 4 : g & 65536 ? W.GLOCK : 5; p.helmet = !!(g & 16); p.kit = !!(g & 32); p.nades = g >> 6 & 7; p.armor = Math.min(100, g >> 9 & 127); return p; };
const bare = p => { p.primary = -1; p.secondary = 5; p.helmet = p.kit = false; p.nades = 0; p.armor = 0; return p; };

export class Rounds {
  constructor(sites) { this.sites = sites; this.purses = new Map(); this.bomb = { state: B.none, x: 0, y: 0, z: 0, carrier: '', actor: '', progress: 0, site: -1 }; this.loss = [0, 1, 1]; this.why = 0; this.planter = ''; }

  // ---------- money ----------
  purse(id) { let p = this.purses.get(id); if (!p) this.purses.set(id, p = bare({ money: START, dead: -1 })); return p; }
  rename(a, b) { const p = this.purses.get(a); if (p) { this.purses.delete(a); this.purses.set(b, p); } if (this.bomb.carrier === a) this.bomb.carrier = b; if (this.bomb.actor === a) this.bomb.actor = b; if (this.planter === a) this.planter = b; }
  pay(id, n) { const p = this.purse(id); p.money = clamp(p.money + n, 0, CAP); }
  // A clean start: first round, and again when the sides change.
  reset() { this.purses.clear(); this.loss[1] = this.loss[2] = 1; this.why = 0; this.clearBomb(); }
  clearBomb() { const b = this.bomb; b.state = B.none; b.carrier = b.actor = this.planter = ''; b.progress = 0; b.site = -1; b.x = b.y = b.z = 0; }

  // What this item costs `id` now, or a reason why not: 'side', 'have', 'money', 'item'.
  price(id, item, attacking) {
    const i = ITEM.get(item), p = this.purse(id); if (!i) return 'item'; if (i.side && (i.side === 1) !== !!attacking) return 'side';
    if (isPrimary(item) ? p.primary === item : isPistol(item) ? p.secondary === item : isNade(item) ? p.nades >> item - 7 & 1 : item === KIT ? p.kit : item === VEST ? p.armor >= 100 : p.helmet && p.armor >= 100) return 'have';
    const cost = item === HELMET && p.armor >= 100 ? 350 : item === HELMET && p.helmet ? 650 : i.price; return cost > p.money ? 'money' : cost;
  }
  buy(id, item, attacking) {
    const c = this.price(id, item, attacking); if (typeof c === 'string') return c; const p = this.purse(id); p.money -= c;
    if (isPrimary(item)) p.primary = item; else if (isPistol(item)) p.secondary = item; else if (isNade(item)) p.nades |= 1 << item - 7; else if (item === KIT) p.kit = true; else { p.armor = 100; if (item === HELMET) p.helmet = true; }
    return '';
  }
  // Each death pays once, whatever arrives over the network.
  kill(victim, killer, w, round) { const p = this.purse(victim); if (p.dead === round) return; p.dead = round; if (killer && killer !== victim) this.pay(killer, BOUNTY[w] ?? 300); }
  // list: {id, team, alive}. Winners get a flat sum, losers more with every loss in a row.
  settle(win, why, list) {
    const lose = 3 - win, planted = this.bomb.site >= 0 && this.bomb.state >= B.planted; this.why = why;
    for (const e of list) {
      if (e.team === win) this.pay(e.id, WIN[why]);
      else if (e.team === lose && !(why === WHY.time && e.alive)) this.pay(e.id, LOSS[clamp(this.loss[lose], 0, 4)] + (lose === ATT && planted ? 800 : 0)); // sitting out the clock earns nothing
    }
    if (why === WHY.defuse && this.bomb.actor) this.pay(this.bomb.actor, 300);
    this.loss[lose] = Math.min(4, this.loss[lose] + 1); this.loss[win] = Math.max(0, this.loss[win] - 1);
  }
  // Into the next round: whoever lives keeps the gear that is left. list: {id, alive, armor, left (grenade bits)}
  next(list, round) {
    this.clearBomb(); this.why = 0; if (round === HALF + 1) return this.reset();
    const here = new Set(); for (const e of list) { here.add(e.id); const p = this.purse(e.id); if (!e.alive) bare(p); else { p.armor = Math.min(p.armor, clamp(Math.round(num(e.armor)), 0, 100)); if (!p.armor) p.helmet = false; p.nades &= e.left; } }
    for (const id of this.purses.keys()) if (!here.has(id)) this.purses.delete(id);
  }

  // ---------- the bomb ----------
  canPlant(e) { const b = this.bomb; return b.state === B.carried && b.carrier === e.id && e.alive && e.team === ATT && !!e.ground && siteAt(this.sites, e.x, e.y, e.z) >= 0; }
  canDefuse(e) { const b = this.bomb; return b.state === B.planted && e.alive && e.team === DEF && !!e.ground && Math.hypot(e.x - b.x, e.z - b.z) < REACH && Math.abs(e.y - b.y) < REACH_Y; }
  needs(id) { return this.bomb.state === B.planted ? (this.purses.get(id)?.kit ? T.kit : T.defuse) : T.plant; }
  give(id) { const b = this.bomb; b.state = B.carried; b.carrier = id; b.actor = ''; b.progress = 0; }
  drop(x, y, z) { const b = this.bomb; b.state = B.dropped; b.carrier = b.actor = ''; b.progress = 0; b.x = x; b.y = y; b.z = z; }

  // One step of a live round, on the host. list: {id, team, alive, x, y, z, ground, use}; left: seconds on the clock.
  // settleAt(x, y, z) -> [x, y, z] where a dropped bomb comes to rest; clear(e, bomb) -> no wall in between.
  // Returns 0, or the winning team with this.why set. A plant is reported by bomb.state; the caller then starts the fuse.
  tick(dt, list, left, settleAt, clear) {
    const b = this.bomb; let na = 0, nd = 0, la = 0, ld = 0, who = null, actor = null;
    for (const e of list) { if (e.team === ATT) { na++; if (e.alive) la++; } else { nd++; if (e.alive) ld++; } if (e.id === b.carrier) who = e; if (e.id === b.actor) actor = e; }
    if (b.state === B.carried) {
      if (!who || !who.alive || who.team !== ATT) { const p = settleAt ? settleAt(b.x, b.y, b.z) : [b.x, b.y, b.z]; this.drop(p[0], p[1], p[2]); }
      else {
        const go = who.use && this.canPlant(who) && (!b.progress || Math.hypot(who.x - b.x, who.z - b.z) < STILL);
        if (!go) { b.progress = 0; b.actor = ''; b.x = who.x; b.y = who.y; b.z = who.z; } // stays where planting began, so walking on breaks it off
        else {
          b.actor = who.id; b.progress += dt;
          if (b.progress >= T.plant) { b.state = B.planted; b.site = siteAt(this.sites, who.x, who.y, who.z); b.x = who.x; b.y = who.y; b.z = who.z; this.planter = who.id; b.carrier = b.actor = ''; b.progress = 0; this.pay(who.id, 300); return 0; }
        }
      }
    } else if (b.state === B.dropped) { for (const e of list) if (e.alive && e.team === ATT && Math.hypot(e.x - b.x, e.z - b.z) < GRAB && Math.abs(e.y - b.y) < REACH_Y) { this.give(e.id); b.x = e.x; b.y = e.y; b.z = e.z; break; } }
    else if (b.state === B.planted) {
      const able = e => e.use && this.canDefuse(e) && (!clear || clear(e, b));
      if (!actor || !able(actor)) { b.actor = ''; b.progress = 0; for (const e of list) if (able(e)) { b.actor = e.id; break; } }
      if (b.actor && (b.progress += dt) >= this.needs(b.actor)) { b.state = B.defused; return this.end(DEF, WHY.defuse); }
      if (left <= 0) { b.state = B.exploded; b.progress = 0; b.actor = ''; return this.end(ATT, WHY.bomb); }
    }
    if (!na || !nd) return 0; // nobody to play against
    if (!ld && (la || b.state === B.planted)) return this.end(ATT, WHY.kills);
    if (b.state !== B.planted) { if (!la) return this.end(DEF, WHY.kills); if (left <= 0) return this.end(DEF, WHY.time); }
    return 0;
  }
  end(win, why) { this.why = why; return win; }
  over(a, b, round) { return a >= LIMIT || b >= LIMIT || round >= LAST; }

  // ---------- on the wire ----------
  pack() { const b = this.bomb; return [b.state, Math.round(b.x), Math.round(b.y), Math.round(b.z), b.carrier, b.actor, Math.round(b.progress * 100), b.site, this.why, this.loss[1], this.loss[2]]; }
  packPurses(list) { return list.map(e => { const p = this.purse(e.id); return [e.id, p.money, packGear(p)]; }); }
  adopt(k, q) {
    if (Array.isArray(k)) {
      const b = this.bomb; b.state = clamp(num(k[0]) | 0, 0, 5); b.x = clamp(num(k[1]), -2000, 2000); b.y = clamp(num(k[2]), -50, 1000); b.z = clamp(num(k[3]), -2000, 2000);
      b.carrier = idOf(k[4]); b.actor = idOf(k[5]); b.progress = clamp(num(k[6]) / 100, 0, T.defuse); b.site = clamp(num(k[7]) | 0, -1, this.sites.length - 1); this.why = clamp(num(k[8]) | 0, 0, 4); this.loss[1] = clamp(num(k[9]) | 0, 0, 4); this.loss[2] = clamp(num(k[10]) | 0, 0, 4);
    }
    if (Array.isArray(q)) {
      const keep = new Set(); for (const r of q.slice(0, 32)) { if (!Array.isArray(r) || !idOf(r[0])) continue; const id = idOf(r[0]), p = this.purse(id); keep.add(id); p.money = clamp(num(r[1]) | 0, 0, CAP); unpackGear(p, r[2]); }
      for (const id of this.purses.keys()) if (!keep.has(id)) this.purses.delete(id);
    }
  }
}

// Raw damage of the bomb at a distance. Walls do not help against this one, running does.
export const bombDamage = d => (d >= BLAST ? 0 : 500 * Math.exp(-d * d / (2 * (BLAST / 3) ** 2)));

// What a side does with its money this round, together: 'buy' when at least half of them get a rifle and a vest, otherwise 'save', now and then
// 'force' with what there is. purses: everybody's, people included. Not asked in the pistol round.
export function teamPlan(purses, { attacking, last, roll }) {
  const cost = (attacking ? 2700 : 3100) + 650, able = p => p.money >= cost || p.primary >= 0 && p.primary !== 3 && p.primary !== W.NOVA; let n = 0, sum = 0; for (const p of purses) { if (able(p)) n++; sum += p.money; }
  return n >= purses.length / 2 ? 'buy' : last || roll < .22 && sum / purses.length > 1700 ? 'force' : 'save';
}
// What a bot buys, in order. ctx: { attacking, last (no use saving), awp (nobody has one yet), roll 0..1, level, plan: teamPlan() or nothing, then everybody for himself }
export function shopping(p, { attacking, last, awp, roll, level = 1, plan }) {
  const list = [], rifle = attacking ? 0 : 1, cost = attacking ? 2700 : 3100, nades = level ? (roll < .5 ? [9, 8, 7] : [8, 7, 9]) : []; let m = p.money;
  const add = i => { const c = i === HELMET && p.armor >= 100 ? 350 : ITEM.get(i).price; if (c <= m) { list.push(i); m -= c; return true; } return false; };
  const armour = () => p.armor >= 60 && p.helmet || add(HELMET) || p.armor >= 60 || add(VEST), extras = keep => { if (!attacking && !p.kit && m - 400 >= keep && roll < .75) add(KIT); for (const n of nades) if (m - 300 >= keep && !(p.nades >> n - 7 & 1)) add(n); };
  if (plan === 'save' && p.money < cost * 2 + 650 && p.money > START && !last) { if (p.primary >= 0) armour(); else if (m >= 2400 && roll > .7) add(4); return list; } // all of them, or it is no use
  if (plan === 'force' || plan === 'buy' && p.primary < 0 && m < cost + 650) last = true;
  const small = p.primary === 3 || p.primary === W.NOVA; // good for a round, no reason not to buy a rifle
  if (p.primary >= 0 && !small || small && m < cost + 1000) { armour(); extras(last ? 0 : 1500); return list; } // carried a gun over
  if (awp && level && roll > .82 && m >= 5750) { add(2); armour(); extras(0); return list; }
  if (m >= cost + 650) { add(rifle); armour(); extras(0); return list; }
  if (m <= START) { roll < .55 || level === 0 ? add(VEST) : roll < .75 ? attacking ? (add(W.GLOCK), add(8), add(9)) : (add(KIT), add(8)) : add(4); return list; } // pistol round
  if (attacking && m >= 2450 && (last || roll < .6)) { add(W.GALIL); armour(); extras(last ? 0 : 900); return list; } // the cheap rifle now beats the good one later
  if (last || m >= 2600 && roll < .45) { if (m >= 2350 && level && roll > .3 && roll < .4) { add(W.SCOUT); armour(); } else if (m >= 1900) { add(roll < .1 && !attacking ? W.NOVA : 3); armour(); } else if (m >= 1350) { add(4); add(VEST); } else add(4) || add(VEST); extras(last ? 0 : 900); return list; } // force
  if (m >= 2100 && roll > .7) add(4); // saving: at most a better pistol
  return list;
}
