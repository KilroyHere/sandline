// What each bot is there for in bomb defusal. The host plans a few times a second and hands every bot a job: a place, where to
// look from there, and what to do on arrival. Moving, aiming and fighting stay with BotBrain. No drawing, no network.
import { B, SITES, T, attackers } from './rounds.js';

// Per site: where attackers gather, where the bomb goes, where defenders wait, where attackers guard a planted bomb. [x, z, look x, look z]
export const PLAN = [
  { rally: [[500, -870, 648, -870], [430, -1000, 648, -900], [440, -760, 648, -850], [540, -960, 648, -880], [360, -860, 648, -870]],
    plant: [[800, -960], [900, -780], [870, -860]],
    hold: [[736, -672, 690, -870], [1056, -1120, 690, -880], [800, -1056, 690, -840], [992, -608, 690, -860], [736, -1056, 690, -840]], // out of sight from the rally, in sight of the way in
    guard: [[740, -1000, 1150, -640], [570, -880, 900, -860], [1040, -1010, 1200, -580], [760, -740, 1150, -640], [560, -960, 900, -880]] },
  { rally: [[480, 690, 592, 680], [470, 960, 592, 990], [400, 760, 592, 690], [380, 640, 592, 670], [420, 1030, 592, 990]],
    plant: [[760, 740], [880, 870], [940, 720]],
    hold: [[992, 608, 640, 680], [736, 800, 650, 672], [992, 992, 640, 985], [1056, 992, 640, 690], [672, 864, 640, 980]],
    guard: [[680, 720, 1100, 600], [530, 680, 900, 760], [700, 1080, 1090, 800], [900, 1060, 1100, 640], [660, 900, 1090, 640]] },
];
const STAGE = [[[1180, -560, 1000, -800], [1250, -640, 1000, -860], [1130, -500, 900, -760], [1300, -560, 1000, -800]], [[1180, 560, 1000, 760], [1250, 620, 1000, 780], [1120, 520, 900, 740], [1300, 540, 1000, 700]]]; // where defenders meet before a retake
const MID = [[1000, 20, 176, -32], [1010, -100, 300, -200]];
const SAFE = [[0, 0], [-600, -60], [0, 680], [-200, -760], [1430, 1000], [1430, -1000], [1420, 0]]; // out of the bomb's reach, one of them is never far
const STEP = 1, LURK = .5; // seconds between two attackers going in; how often one stays at the other site
const EAR = 900; // running feet carry this far, as in Game.noise
const SPEED = 205; // a bot on its way, corners included

export class Squad {
  constructor(nav, rng = Math.random) { this.nav = nav; this.rng = rng; this.bots = []; this.reset(); }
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
  plan(list, R, round, left, live, now) {
    if (now < this.at) return; this.at = now + .25; const b = R.bomb, att = attackers(round), bots = this.bots; let carrier = null;
    for (const e of list) if (e.id === b.carrier) carrier = e;
    for (let side = 0; side < 2; side++) {
      const team = side ? 3 - att : att; bots.length = 0; for (const e of list) if (e.kind === 'bot' && e.team === team && e.alive) bots.push(e); if (!bots.length) continue;
      if (b.state === B.planted) side ? this.retake(bots, R, left) : this.guard(bots, b, left);
      else side ? this.defend(bots, list, team, now) : this.attack(bots, list, R, carrier, left, live, now);
    }
  }
  // Gather outside a site, go in together, plant. A human with the bomb is followed instead.
  attack(bots, list, R, carrier, left, live, now) {
    const b = R.bomb, P = PLAN[this.site];
    if (b.state === B.dropped) {
      let best = null, bd = 1e9; for (const e of bots) { const d = Math.hypot(e.x - b.x, e.z - b.z); if (d < bd) { bd = d; best = e; } }
      bots.forEach((e, i) => { if (e === best) this.set(e, 'fetch', [b.x, b.z, NaN, NaN, b.y], true, false); else { const a = i * 2.1 + this.shift; this.set(e, '', [b.x + Math.cos(a) * 170, b.z + Math.sin(a) * 170, NaN, NaN, b.y], left < 35, false); } }); return;
    }
    if (carrier && carrier.kind !== 'bot') {
      const s = SITES.findIndex(q => Math.hypot(q.x - carrier.x, q.z - carrier.z) < 620); if (s >= 0) { this.site = s; this.go = true; }
      bots.forEach((e, i) => {
        if (s >= 0) return this.set(e, '', PLAN[s].guard[(i + this.shift) % 5], true, false); const j = e.job;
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
      if (i === lurk) { const Q = PLAN[1 - this.site]; return this.go && now > this.goAt + 5 ? this.set(e, '', Q.guard[1], false, false, 600) : this.set(e, '', Q.rally[this.shift % 4], false, false, 600); } // keeps the other site honest
      const k = (i + this.shift) % 5; this.go && now > this.goAt + (i % 4) * STEP ? this.set(e, '', P.guard[k], true, false) : this.set(e, '', P.rally[k % 4], left < 60, false);
    });
  }
  guard(bots, b, left) {
    const P = PLAN[b.site] ?? PLAN[0];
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
      if (o.team === team || !o.alive || Math.hypot(o.vx || 0, o.vz || 0) < 145) continue; const s = Math.hypot(o.x - SITES[0].x, o.z - SITES[0].z) < Math.hypot(o.x - SITES[1].x, o.z - SITES[1].z) ? 0 : 1; if (Math.hypot(o.x - SITES[s].x, o.z - SITES[s].z) > 900) continue;
      for (const e of bots) if (Math.hypot(o.x - e.x, o.z - e.z) < EAR) { near[s]++; break; }
    }
    for (let s = 0; s < 2; s++) if (near[s]) this.alarm[s] = now;
    if (now > this.turnAt) { this.turnAt = now + 14; this.shift++; } // do not stand in one place all round
    const hot = now - Math.max(...this.alarm) < 9 ? this.alarm[0] > this.alarm[1] ? 0 : 1 : -1, n = bots.length;
    bots.forEach((e, i) => {
      const s = n === 1 ? this.site : i & 1, mid = n > 2 && i === n - 1 && (n & 1 || this.lone), slot = (i >> 1) * 2 + this.shift, help = hot >= 0 && s !== hot && (mid || i > 1);
      if (mid && hot < 0) return this.set(e, '', MID[this.shift & 1], false, false, 500);
      this.set(e, '', PLAN[mid || help ? hot : s].hold[(slot + (help || mid ? 1 : 0)) % 5], help || mid, false, 0);
    });
  }
  // The nearest goes for the bomb, a kit counts for five seconds of walking. Too late for everybody: get away and keep the gun.
  retake(bots, R, left) {
    const b = R.bomb, P = PLAN[b.site] ?? PLAN[0]; let best = null, bt = 1e9;
    for (const e of bots) { const t = Math.max(0, Math.hypot(e.x - b.x, e.z - b.z) - 40) / SPEED * 1.15 + this.need(R, e.id); if (b.actor === e.id) { best = e; bt = t - b.progress; break; } if (t < bt) { bt = t; best = e; } }
    const busy = b.actor && !bots.some(e => e.id === b.actor), hope = bt < left - .3 || busy;
    const S = STAGE[b.site] ?? STAGE[0]; let here = 0; for (const e of bots) if (Math.hypot(e.x - S[0][0], e.z - S[0][1]) < 420 || Math.hypot(e.x - b.x, e.z - b.z) < 420) here++;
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
    let best = SAFE[0], bd = 1e9; for (const p of SAFE) { if (Math.hypot(p[0] - b.x, p[1] - b.z) < 720) continue; const d = Math.hypot(p[0] - e.x, p[1] - e.z); if (d < bd) { bd = d; best = p; } }
    if (e.job?.on && e.job.act === 'flee') return; this.set(e, 'flee', best, true, false);
  }
}
