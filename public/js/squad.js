// What each bot is there for in bomb defusal. The host plans a few times a second and hands every bot a job: a place, where to
// look from there, and what to do on arrival. Moving, aiming and fighting stay with BotBrain. No drawing, no network.
import { B, T, ATT, DEF } from './rounds.js'; import { W } from './weapons.js';

// The places come from the map, as `plan`: { sites: [A, B], mid, safe }, every place [x, z, look x, look z, floor height if not 0].
//   sites[i].rally: 5, where attackers gather. plant: 3, where the bomb goes. hold: 5, where defenders wait, out of sight from the rally and
//   in sight of the way in. guard: 5, where attackers watch over a planted bomb. stage: 4, where defenders meet before they retake the site
//   mid: 2, for a defender between the sites. safe: a handful beyond the bomb's reach, one of them never far from anywhere
const STEP = 1, LURK = .7; // seconds between two attackers going in; how often one stays at the other site
const EAR = 900; // running feet carry this far, as in Game.noise
const SPEED = 205; // a bot on its way, corners included

export class Squad {
  constructor(nav, { sites, plan }, rng = Math.random) { this.nav = nav; this.sites = sites; this.places = plan; this.rng = rng; this.bots = []; this.reset(); }
  reset() { // every round
    const r = this.rng, pace = r(); this.site = r() < .5 ? 0 : 1; this.go = false; this.goAt = 0; this.at = 0; this.alarm = [-99, -99]; this.near = [0, 0]; this.size = [0, 0]; this.since = [0, 0]; this.shift = r() * 60 | 0; this.lone = r() < .4; this.together = false; this.lurker = null; this.spot = r() * 3 | 0; this.turnAt = 0;
    this.wait = pace < .3 ? 0 : pace < .75 ? 4 + r() * 10 : 14 + r() * 18; this.ready = 0; // outside the site: straight in, after a look around, or once they over there have lost patience
    this.ways = [r() * 1e9 | 1, r() * 1e9 | 1]; this.split = r() < .35; // everybody comes the same way, or by two
    this.posts = new Map(); this.rested = 0; this.dropAt = -99; this.callAt = 0; this.outAt = -9; this.answered = false;
  }
  set(e, act, p, urgent, force, leash = 900, way = 0) { // the key changes with the task, so a brain notices without comparing places
    const j = e.job ??= { key: 0, on: false, act: '', x: 0, y: 0, z: 0, wx: 0, wz: 0, fx: NaN, fz: NaN, urgent: false, force: false, long: false, leash: 900, anchor: false, way: 0, toss: null, quiet: false };
    if (!j.on || j.act !== act || Math.hypot(j.wx - p[0], j.wz - p[1]) > 40) { const n = this.nav, i = n.nearest(p[0], p[4] ?? 0, p[1]); j.key++; j.act = act; j.x = act === 'defuse' ? p[0] : n.x[i]; j.y = n.y[i]; j.z = act === 'defuse' ? p[1] : n.z[i]; j.wx = p[0]; j.wz = p[1]; }
    j.on = true; j.fx = p[2] ?? NaN; j.fz = p[3] ?? NaN; j.urgent = urgent; j.force = force; j.leash = leash; j.anchor = leash < 900; j.way = way; j.quiet = way > 0 && this.wait > 0; j.long = this.go && act === ''; return j;
  }
  stop(list) { for (const e of list) if (e.job) { e.job.on = false; e.job.act = ''; } }

  // list: entities {id, team, alive, x, y, z, kind, brain, job}; R: Rounds
  plan(list, R, left, live, now) {
    if (now < this.at) return; this.at = now + .25; const b = R.bomb, bots = this.bots; let carrier = null;
    for (const e of list) if (e.id === b.carrier) carrier = e;
    for (let side = 0; side < 2; side++) {
      const team = side ? DEF : ATT; bots.length = 0; for (const e of list) if (e.kind === 'bot' && e.team === team && e.alive) bots.push(e); if (!bots.length) continue;
      if (b.state === B.planted) side ? this.retake(bots, R, left) : this.guard(bots, b, left);
      else side ? this.defend(bots, list, team, now, b) : this.attack(bots, list, R, carrier, left, live, now);
    }
  }
  // Gather outside a site, go in together, plant. A human with the bomb is followed instead.
  attack(bots, list, R, carrier, left, live, now) {
    const b = R.bomb, P = this.places.sites[this.site];
    if (b.state === B.dropped) {
      if (this.dropAt < 0) this.dropAt = now; let best = null, bd = 1e9; for (const e of bots) { const d = Math.hypot(e.x - b.x, e.z - b.z); if (d < bd) { bd = d; best = e; } }
      if (now < this.dropAt + 6 && list.some(e => e.alive && e.team === ATT && e.kind !== 'bot' && Math.hypot(e.x - b.x, e.z - b.z) < Math.min(500, bd + 150))) best = null; // a person is as close: it is his if he wants it
      bots.forEach((e, i) => { if (e === best) this.set(e, 'fetch', [b.x, b.z, NaN, NaN, b.y], true, false); else { const a = i * 2.1 + this.shift; this.set(e, '', [b.x + Math.cos(a) * 170, b.z + Math.sin(a) * 170, NaN, NaN, b.y], left < 35, false); } }); return;
    }
    this.dropAt = -99;
    if (carrier && carrier.kind !== 'bot') {
      const s = this.sites.findIndex(q => Math.hypot(q.x - carrier.x, q.z - carrier.z) < 620); if (s >= 0) { this.site = s; this.go = true; }
      bots.forEach((e, i) => {
        if (s >= 0) return this.set(e, '', this.places.sites[s].guard[(i + this.shift) % 5], true, false); const j = e.job;
        if (j?.on && Math.hypot(j.wx - carrier.x, j.wz - carrier.z) < 420) return; // still close enough
        const a = i * 2.4 + this.shift; this.set(e, '', [carrier.x + Math.cos(a) * 190, carrier.z + Math.sin(a) * 190, NaN, NaN, carrier.y], true, false);
      }); return;
    }
    if (this.lurker === null) { const c = bots.length > 3 && this.rng() < LURK ? bots.filter(e => e !== carrier) : []; this.lurker = c.length ? c[this.shift % c.length].id : ''; }
    const lurk = bots.findIndex(e => e.id === this.lurker && e !== carrier);
    if (live && !this.go) { // everybody there, a moment of quiet, and in. Whoever is found out goes at once, and the clock waits for nobody
      let near = 0, found = false; for (const e of bots) if (Math.hypot(e.x - P.rally[0][0], e.z - P.rally[0][1]) < 380) { near++; if (e.brain?.state === 'fight') found = true; }
      const all = near >= Math.ceil((bots.length - (lurk >= 0 ? 1 : 0)) * 0.7); if (all && !this.ready) this.ready = now;
      const call = all && now > this.ready + this.wait || left < T.live - 36 - this.wait * .7; if (call && !this.callAt) { this.callAt = now; this.utility(bots, P); }
      if (bots.some(e => e.job?.toss || e.brain?.nade)) this.outAt = now;
      if (all && found || call && (now > this.callAt + 4 || now > this.callAt + .5 && now > this.outAt + 1)) { this.go = true; this.goAt = now; for (const e of bots) if (e.job) e.job.toss = null; }
    }
    bots.forEach((e, i) => {
      const way = this.ways[this.split ? i & 1 : 0];
      if (e === carrier) { const in_ = this.go && now > this.goAt + 3 * STEP, p = P.plant[this.spot]; return in_ ? this.set(e, 'plant', p, true, left < 9) : this.set(e, '', P.rally[4], left < 60, false, 900, way); }
      if (i === lurk) { const Q = this.places.sites[1 - this.site]; return this.go && now > this.goAt + 5 ? this.set(e, '', Q.guard[1], false, false, 600) : this.set(e, '', Q.rally[this.shift % 4], false, false, 600); } // keeps the other site honest
      const k = (i + this.shift) % 5; this.go && now > this.goAt + (i % 4) * STEP ? this.set(e, '', P.guard[k], true, false) : this.set(e, '', P.rally[k % 4], left < 60, false, 900, way);
    });
  }
  // Before the door opens: a smoke where the others would come from or look from, then a flash where they stand.
  utility(bots, P) {
    const eyes = P.guard.map(g => [g[2], g[3], 0, 0, g[4]]), over = [...eyes, ...P.hold].map((p, i) => [p, (i * 7 + this.shift) % 10]).sort((a, b) => a[1] - b[1]).map(a => a[0]);
    this.throwOut(bots, over, P.hold);
  }
  throwOut(bots, smoke, flash) {
    let who = null; for (const kind of [9, 8]) for (const e of bots) if (e !== who && e.gun?.mag[kind] > 0 && e.job && e.brain?.level > 0) { e.job.toss = { kind, at: kind === 9 ? smoke : flash, i: 0 }; who = e; break; }
  }
  guard(bots, b, left) {
    const P = this.places.sites[b.site] ?? this.places.sites[0];
    bots.forEach((e, i) => {
      const d = Math.hypot(e.x - b.x, e.z - b.z); if (left < 4 + Math.max(0, 750 - d) / SPEED) return this.flee(e, b);
      if (b.actor && d < 1300) return this.set(e, 'check', [b.x, b.z, NaN, NaN, b.y], true, false); // someone is at the bomb
      this.set(e, '', P.guard[(i + this.shift) % 5], d > 900, false);
    });
  }
  // What one of them sees or hears near a site, all of them know: the free ones come to help.
  defend(bots, list, team, now, b) {
    const near = this.near, size = this.size, n = bots.length, posts = this.posts, S = this.sites; near[0] = near[1] = 0; let heard = 0;
    for (const o of list) {
      if (o.team === team || !o.alive) continue; const s = Math.hypot(o.x - S[0].x, o.z - S[0].z) < Math.hypot(o.x - S[1].x, o.z - S[1].z) ? 0 : 1, d = Math.hypot(o.x - S[s].x, o.z - S[s].z); if (d > 1100) continue;
      let how = 0; for (const e of bots) if (e.brain?.target?.id === o.id) { how = d > 750 ? -1 : o.id === b.carrier ? 3 : 1; break; } else if (d < 900 && Math.hypot(o.vx || 0, o.vz || 0) > 145 && Math.hypot(o.x - e.x, o.z - e.z) < EAR) how = -1;
      if (how > 0) near[s] += how; else if (how && !(heard >> s & 1)) { heard |= 1 << s; near[s]++; } // feet are feet, one pair or four, and so are people far outside. The one with the bomb at the door tells where they are going
    }
    for (let s = 0; s < 2; s++) if (near[s]) { if (now - this.alarm[s] > 9) this.since[s] = now; size[s] = now - this.alarm[s] > 9 ? near[s] : Math.max(size[s], near[s]); this.alarm[s] = now; } else if (now - this.alarm[s] > 9) size[s] = 0;
    const hot = size[0] === size[1] ? -1 : size[0] > size[1] ? 0 : 1; // noise at both: everybody stays where he is
    if (hot >= 0 && !this.answered && size[hot] > 1) { this.answered = true; const P = this.places.sites[hot], way = P.hold.map(h => [h[2], h[3], 0, 0, h[4]]); this.throwOut(bots.filter(e => posts.get(e.id)?.s === hot && !posts.get(e.id).mid), way, [...way, ...P.rally]); } // they are coming: shut the door in their face
    // Who looks after what: the site he starts nearest to, and one between the two. When a site has lost its last man, somebody moves over.
    if (!posts.size) { const l = [...bots].sort((a, b) => Math.hypot(a.x - S[0].x, a.z - S[0].z) - Math.hypot(a.x - S[1].x, a.z - S[1].z) - Math.hypot(b.x - S[0].x, b.z - S[0].z) + Math.hypot(b.x - S[1].x, b.z - S[1].z)), mid = n > 2 && (n & 1 || this.lone) ? n >> 1 : -1; l.forEach((e, i) => posts.set(e.id, { s: i < n / 2 ? 0 : 1, mid: i === mid, slot: (i + this.shift) % 5 })); }
    const c = [0, 0]; let spare = null; for (const e of bots) { let p = posts.get(e.id); if (!p) posts.set(e.id, p = { s: c[0] > c[1] ? 1 : 0, mid: false, slot: this.shift % 5 }); if (p.mid) spare = p; else c[p.s]++; }
    if (n > 1 && (!c[0] || !c[1])) { const s = c[0] ? 1 : 0; spare ??= posts.get(bots.find(e => posts.get(e.id).s !== s).id); spare.mid = false; spare.s = s; }
    if (now > this.turnAt && hot < 0) { if (this.turnAt) { const p = posts.get(bots[this.rested++ % n].id); p.slot = (p.slot + 1) % 5; } this.turnAt = now + 11; } // one at a time finds a new corner
    // One comes over at once. The last at the other site only when it is clear that they mean it: it might be a feint
    bots.forEach((e, i) => {
      const p = posts.get(e.id), help = hot >= 0 && !p.mid && p.s !== hot && (size[hot] > 2 && now > this.since[hot] + 2 || c[1 - hot] > 1 && i === bots.findIndex(o => posts.get(o.id).s !== hot && !posts.get(o.id).mid)), s = help || p.mid ? hot : p.s;
      if (p.mid && hot < 0) return this.set(e, '', this.places.mid[this.shift & 1], false, false, 500);
      let slot = p.slot; if (e.gun?.slots?.[0] === W.NOVA) this.places.sites[s].hold.forEach((h, k, l) => { if (Math.hypot(h[0] - h[2], h[1] - h[3]) < Math.hypot(l[slot][0] - l[slot][2], l[slot][1] - l[slot][3])) slot = k; }); // a shotgun wants the closest corner
      for (let k = 0; k < 5 && bots.some(o => o !== e && o.job?.on && o.job.s === s && o.job.k === slot); k++) slot = (slot + 1) % 5; // a corner of his own
      const j = this.set(e, '', this.places.sites[s].hold[slot], help || p.mid, false, 0); j.s = s; j.k = slot;
    });
  }
  // The nearest goes for the bomb, a kit counts for five seconds of walking. Too late for everybody: get away and keep the gun.
  retake(bots, R, left) {
    const b = R.bomb, P = this.places.sites[b.site] ?? this.places.sites[0]; let best = null, bt = 1e9;
    for (const e of bots) { const t = Math.max(0, Math.hypot(e.x - b.x, e.z - b.z) - 40) / SPEED * 1.15 + this.need(R, e.id); if (b.actor === e.id) { best = e; bt = t - b.progress; break; } if (t < bt) { bt = t; best = e; } }
    const busy = b.actor && !bots.some(e => e.id === b.actor), hope = bt < left - .3 || busy;
    const S = P.stage; let here = 0; for (const e of bots) if (Math.hypot(e.x - S[0][0], e.z - S[0][1]) < 420 || Math.hypot(e.x - b.x, e.z - b.z) < 420) here++;
    if (here === bots.length || left - bt < 9) this.together = true; // one by one they would lose one by one
    bots.forEach((e, i) => {
      if (hope && !this.together && !b.actor) return this.set(e, '', S[i % 4], Math.hypot(e.x - S[0][0], e.z - S[0][1]) > 420, false, 350);
      if (!hope) return this.flee(e, b);
      if (e === best && !busy) return this.set(e, 'defuse', [b.x, b.z, NaN, NaN, b.y], true, left - bt < 3.5);
      this.set(e, '', P.guard[(i + this.shift) % 5], true, false);
    });
  }
  need(R, id) { return R.purses.get(id)?.kit ? T.kit : T.defuse; }
  flee(e, b) {
    const SAFE = this.places.safe; let best = SAFE[0], bd = 1e9; for (const p of SAFE) { if (Math.hypot(p[0] - b.x, p[1] - b.z) < 720) continue; const d = Math.hypot(p[0] - e.x, p[1] - e.z); if (d < bd) { bd = d; best = p; } }
    if (e.job?.on && e.job.act === 'flee') return; this.set(e, 'flee', best, true, false);
  }
}
