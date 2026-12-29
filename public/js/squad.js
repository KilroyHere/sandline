// What each bot is there for in bomb defusal. The host plans a few times a second and hands every bot a job: a place, where to
// look from there, and what to do on arrival. Moving, aiming and fighting stay with BotBrain. No drawing, no network.
import { B, T, ATT, DEF } from './rounds.js';

// The places come from the map, as `plan`: { sites: [A, B], mid, safe }, every place [x, z, look x, look z, floor height if not 0].
//   sites[i].rally: 5, where attackers gather. plant: 3, where the bomb goes. hold: 5, where defenders wait, out of sight from the rally and
//   in sight of the way in. guard: 5, where attackers watch over a planted bomb. stage: 4, where defenders meet before they retake the site
//   mid: 2, for a defender between the sites. safe: a handful beyond the bomb's reach, one of them never far from anywhere
const STEP = 1, LURK = .5; // seconds between two attackers going in; how often one stays at the other site
const EAR = 900; // running feet carry this far, as in Game.noise
const SPEED = 205; // a bot on its way, corners included

export class Squad {
  constructor(nav, { sites, plan }, rng = Math.random) { this.nav = nav; this.sites = sites; this.places = plan; this.rng = rng; this.bots = []; this.reset(); }
  reset() { // every round
    this.site = this.rng() < .5 ? 0 : 1; this.go = false; this.goAt = 0; this.at = 0; this.alarm = [-99, -99]; this.near = [0, 0]; this.shift = this.rng() * 60 | 0; this.lone = this.rng() < .4; this.together = false; this.lurker = null; this.spot = this.rng() * 3 | 0; this.turnAt = 0;
  }
  set(e, act, p, urgent, force, leash = 900) { // the key changes with the task, so a brain notices without comparing places
    const j = e.job ??= { key: 0, on: false, act: '', x: 0, y: 0, z: 0, fx: NaN, fz: NaN, urgent: false, force: false, long: false, leash: 900, anchor: false };
    if (!j.on || j.act !== act || Math.hypot(j.x - p[0], j.z - p[1]) > 40) { const n = this.nav, i = n.nearest(p[0], p[4] ?? 0, p[1]); j.key++; j.act = act; j.x = act === 'defuse' ? p[0] : n.x[i]; j.y = n.y[i]; j.z = act === 'defuse' ? p[1] : n.z[i]; j.wx = p[0]; j.wz = p[1]; }
    j.on = true; j.fx = p[2] ?? NaN; j.fz = p[3] ?? NaN; j.urgent = urgent; j.force = force; j.leash = leash; j.anchor = leash < 900; j.long = this.go && act === ''; return j;
  }
  stop(list) { for (const e of list) if (e.job) { e.job.on = false; e.job.act = ''; } }

  // list: entities {id, team, alive, x, y, z, kind, brain, job}; R: Rounds
  plan(list, R, left, live, now) {
    if (now < this.at) return; this.at = now + .25; const b = R.bomb, bots = this.bots; let carrier = null;
    for (const e of list) if (e.id === b.carrier) carrier = e;
    for (let side = 0; side < 2; side++) {
      const team = side ? DEF : ATT; bots.length = 0; for (const e of list) if (e.kind === 'bot' && e.team === team && e.alive) bots.push(e); if (!bots.length) continue;
      if (b.state === B.planted) side ? this.retake(bots, R, left) : this.guard(bots, b, left);
      else side ? this.defend(bots, list, team, now) : this.attack(bots, list, R, carrier, left, live, now);
    }
  }
  // Gather outside a site, go in together, plant. A human with the bomb is followed instead.
  attack(bots, list, R, carrier, left, live, now) {
    const b = R.bomb, P = this.places.sites[this.site];
    if (b.state === B.dropped) {
      let best = null, bd = 1e9; for (const e of bots) { const d = Math.hypot(e.x - b.x, e.z - b.z); if (d < bd) { bd = d; best = e; } }
      bots.forEach((e, i) => { if (e === best) this.set(e, 'fetch', [b.x, b.z, NaN, NaN, b.y], true, false); else { const a = i * 2.1 + this.shift; this.set(e, '', [b.x + Math.cos(a) * 170, b.z + Math.sin(a) * 170, NaN, NaN, b.y], left < 35, false); } }); return;
    }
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
    if (live && !this.go) {
      let near = 0; for (const e of bots) if (Math.hypot(e.x - P.rally[0][0], e.z - P.rally[0][1]) < 380) near++;
      if (near >= Math.ceil((bots.length - (lurk >= 0 ? 1 : 0)) * 0.7) || left < T.live - 32) { this.go = true; this.goAt = now; }
    }
    bots.forEach((e, i) => {
      if (e === carrier) { const in_ = this.go && now > this.goAt + 3 * STEP, p = P.plant[this.spot]; return in_ ? this.set(e, 'plant', p, true, left < 9) : this.set(e, '', P.rally[4], left < 60, false); }
      if (i === lurk) { const Q = this.places.sites[1 - this.site]; return this.go && now > this.goAt + 5 ? this.set(e, '', Q.guard[1], false, false, 600) : this.set(e, '', Q.rally[this.shift % 4], false, false, 600); } // keeps the other site honest
      const k = (i + this.shift) % 5; this.go && now > this.goAt + (i % 4) * STEP ? this.set(e, '', P.guard[k], true, false) : this.set(e, '', P.rally[k % 4], left < 60, false);
    });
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
  defend(bots, list, team, now) {
    const near = this.near; near[0] = near[1] = 0;
    for (const o of list) {
      if (o.team === team || !o.alive || Math.hypot(o.vx || 0, o.vz || 0) < 145) continue; const s = Math.hypot(o.x - this.sites[0].x, o.z - this.sites[0].z) < Math.hypot(o.x - this.sites[1].x, o.z - this.sites[1].z) ? 0 : 1; if (Math.hypot(o.x - this.sites[s].x, o.z - this.sites[s].z) > 900) continue;
      for (const e of bots) if (Math.hypot(o.x - e.x, o.z - e.z) < EAR) { near[s]++; break; }
    }
    for (let s = 0; s < 2; s++) if (near[s]) this.alarm[s] = now;
    if (now > this.turnAt) { this.turnAt = now + 14; this.shift++; } // do not stand in one place all round
    const hot = now - Math.max(...this.alarm) < 9 ? this.alarm[0] > this.alarm[1] ? 0 : 1 : -1, n = bots.length;
    bots.forEach((e, i) => {
      const s = n === 1 ? this.site : i & 1, mid = n > 2 && i === n - 1 && (n & 1 || this.lone), slot = (i >> 1) * 2 + this.shift, help = hot >= 0 && s !== hot && (mid || i > 1);
      if (mid && hot < 0) return this.set(e, '', this.places.mid[this.shift & 1], false, false, 500);
      this.set(e, '', this.places.sites[mid || help ? hot : s].hold[(slot + (help || mid ? 1 : 0)) % 5], help || mid, false, 0);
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
