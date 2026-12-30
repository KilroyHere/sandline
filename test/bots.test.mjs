import test from 'node:test'; import assert from 'node:assert/strict';
import { World, newBody, step, TICK } from '../public/js/physics.js';
import { loadMap } from '../public/js/maps/index.js';
import { Nav, BotBrain, lob } from '../public/js/bots.js';
import { stepNade } from '../public/js/combat.js';

const town = await loadMap('town'), { NAV } = town.baked; const world = new World(town.build(), town), nav = new Nav(NAV, town.poi), DT = TICK * 2;
const rng = s => () => (s = s * 16807 % 2147483647) / 2147483647;
const angle = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
const actor = (id, x, y, z, yaw, level, seed, weapon = 0) => ({ id, body: newBody(x, y + 0.5, z), yaw, pitch: 0, weapon, ammo: 30, reloading: false, hp: 100, alive: true, brain: new BotBrain(nav, world, level, seed), reload: 0, next: 0, shots: 0, last: -9 });
const seenAs = (a, o) => { const b = a.body; o.id = a.id; o.x = b.x; o.y = b.y; o.z = b.z; o.vx = b.vx; o.vz = b.vz; o.eye = b.eye; o.alive = a.alive; o.protect = false; return o; };
const dummy = (x, y, z) => ({ id: 'd', x, y, z, vx: 0, vz: 0, eye: 64, alive: true, protect: false });
const tick = (a, enemies, t) => { const c = a.brain.think(a, enemies, DT, t); a.yaw = c.yaw; a.pitch = c.pitch; step(world, a.body, c, TICK); step(world, a.body, c, TICK); return c; };

// a deliberately plain rifle: spread from movement and spray, climb, head and body shots
const AK = { period: 0.1, mag: 30, reload: 2.4 };
function gun(a, foe, c, t, rnd) {
  if (a.reload) { if (t >= a.reload) { a.reload = 0; a.reloading = false; a.ammo = AK.mag; } return 0; }
  if (c.reload && a.ammo < AK.mag) { a.reload = t + AK.reload; a.reloading = true; return 0; }
  if (!c.fire || a.ammo <= 0 || t < a.next) return 0;
  a.next = t + AK.period; a.ammo--; a.shots = t - a.last > 0.35 ? 0 : a.shots + 1; a.last = t;
  const b = a.body, f = foe.body, sp = Math.hypot(b.vx, b.vz), spread = 0.004 + 0.0012 * Math.min(12, a.shots) + sp / 215 * 0.05, r = Math.sqrt(rnd()) * spread, th = rnd() * 6.283;
  const yaw = a.yaw + Math.cos(th) * r, pitch = a.pitch + Math.sin(th) * r + Math.min(9, a.shots) * 0.0105;
  const ex = b.x, ey = b.y + b.eye, ez = b.z, dx = -Math.sin(yaw) * Math.cos(pitch), dy = Math.sin(pitch), dz = -Math.cos(yaw) * Math.cos(pitch);
  const k = (f.x - ex) * dx + (f.z - ez) * dz, s = k / (dx * dx + dz * dz); if (s <= 0) return 0;
  const off = Math.abs((f.x - ex) * dz - (f.z - ez) * dx) / Math.hypot(dx, dz), y = ey + dy * s - f.y - f.eye;
  if (!world.clear(ex, ey, ez, ex + dx * s, ey + dy * s, ez + dz * s)) return 0;
  return off < 5 && y > -5 && y < 7 ? 100 : off < 9 && y > -32 && y <= -5 ? 30 : off < 8 && y > -f.eye && y <= -32 ? 25 : 0;
}

test('nav: sampled pairs are connected and every hop is a link', () => {
  const rnd = rng(11), out = []; let longest = 0;
  for (let k = 0; k < 1500; k++) {
    const a = nav.random(rnd), b = nav.random(rnd), n = nav.path(a, b, out, k % 3 ? k : 0);
    assert.ok(n > 0 && n === out.length, `${a} -> ${b}`); assert.equal(out[0], a); assert.equal(out[n - 1], b); longest = Math.max(longest, n);
    for (let i = 1; i < n; i++) assert.ok(NAV[out[i - 1]].indexOf(out[i], 3) > 0, 'not a link');
    assert.equal(new Set(out).size, n, 'loop');
  }
  assert.ok(longest > 40); assert.equal(nav.path(5, 5, out), 1);
});
test('nav: routes are shortest without a seed and vary with one; nearest is exact', () => {
  const cost = p => { let c = 0; for (let i = 1; i < p.length; i++) for (let k = nav.first[p[i - 1]]; k < nav.first[p[i - 1] + 1]; k++) if (nav.link[k] === p[i]) c += nav.len[k]; return c; };
  // reference: Bellman-Ford style relaxation from one node
  const src = 0, d = new Float64Array(nav.count).fill(Infinity); d[src] = 0;
  for (let ch = true; ch;) { ch = false; for (let i = 0; i < nav.count; i++) for (let k = nav.first[i]; k < nav.first[i + 1]; k++) if (d[i] + nav.len[k] < d[nav.link[k]] - 1e-6) { d[nav.link[k]] = d[i] + nav.len[k]; ch = true; } }
  const out = []; for (let i = 0; i < nav.count; i += 13) { nav.path(src, i, out); assert.ok(Math.abs(cost(out) - d[i]) < 1, `node ${i}: ${cost(out)} vs ${d[i]}`); }
  const a = nav.nearest(-1400, 0, 0), b = nav.nearest(1400, 0, 0), kinds = new Set();
  for (let s = 1; s <= 20; s++) { nav.path(a, b, out, s); kinds.add(out.join()); } assert.ok(kinds.size >= 5, kinds.size + ' routes');
  const rnd = rng(3); for (let k = 0; k < 400; k++) {
    const x = (rnd() - .5) * 3400, y = rnd() * 100, z = (rnd() - .5) * 2700, D = i => Math.hypot(NAV[i][0] - x, 2 * (NAV[i][1] - y), NAV[i][2] - z);
    let m = Infinity; for (let i = 0; i < NAV.length; i++) m = Math.min(m, D(i)); assert.ok(D(nav.nearest(x, y, z)) - m < 0.01);
  }
});
test('one floor over another: the depot\'s footbridge is crossed both ways, and the yard below it is another place', async () => {
  const depot = await loadMap('depot'), w = new World(depot.build(), depot), n = new Nav(depot.baked.NAV, depot.poi), up = n.nearest(-32, 176, -96), low = n.nearest(-32, 0, -96), out = [];
  assert.equal(n.y[up], 176); assert.equal(n.y[low], 0); assert.equal(n.at(-32, -96, 170), up); assert.equal(n.at(-32, -96, 10), low); assert.ok(n.path(low, up, out) > 6 && n.path(up, low, out) > 6);
  for (const [from, to] of [[[-352, 0, -416], [352, 0, 288]], [[352, 0, 288], [-352, 0, -416]], [[-352, 0, -416], [-32, 176, 32]], [[-32, 176, 32], [-32, 0, 160]]]) for (let s = 0; s < 6; s++) {
    const a = { id: 'a', body: newBody(from[0], from[1] + .5, from[2]), yaw: 0, pitch: 0, weapon: 0, ammo: 30, reloading: false, hp: 100, brain: new BotBrain(n, w, s & 3, s * 7 + 1) }, b = a.body, goal = n.nearest(...to); let i = 0, high = 0;
    n.len.forEach((v, k) => { if (n.y[n.link[k]] > 100) n.len[k] = v * .2; }); a.brain.setGoal(b, goal); // the bridge made attractive
    for (; i < 64 * 14 && !(Math.hypot(b.x - to[0], b.z - to[2]) < 40 && Math.abs(b.y - to[1]) < 20); i++) { const c = a.brain.think(a, [], DT, i * DT); a.yaw = c.yaw; step(w, b, c, DT); high = Math.max(high, b.y); if (a.brain.goal !== goal) a.brain.setGoal(b, goal); }
    assert.ok(i < 64 * 14, `${from} to ${to}, seed ${s}: at ${[b.x, b.y, b.z].map(Math.round)}`); if (from[1] === to[1]) assert.ok(high > 170, 'over the bridge');
  }
});
test('bots roam for 60 s without getting stuck and see most of the map', () => {
  const rnd = rng(21), zones = new Set(), all = new Set(), zone = (x, z) => Math.floor(x / 256) + ',' + Math.floor(z / 256); let worst = 0, moved = 0;
  for (const n of NAV) all.add(zone(n[0], n[2]));
  for (let k = 0; k < 16; k++) {
    const n = NAV[nav.random(rnd)], a = actor('b' + k, n[0], n[1], n[2], rnd() * 6, k & 3, k * 31 + 5), b = a.body; let ox = b.x, oz = b.z, stuck = 0, px = b.x, pz = b.z;
    for (let i = 0; i < 64 * 60; i++) {
      const c = tick(a, [], i * DT); zones.add(zone(b.x, b.z)); moved += Math.hypot(b.x - px, b.z - pz); px = b.x; pz = b.z;
      if (Math.hypot(b.x - ox, b.z - oz) > 40 || a.brain.state === 'hold') { ox = b.x; oz = b.z; stuck = 0; } else stuck += DT;
      worst = Math.max(worst, stuck); assert.ok(stuck < 3, `bot ${k} stuck at ${b.x.toFixed()},${b.y.toFixed()},${b.z.toFixed()} t=${(i * DT).toFixed(1)}`);
      assert.ok(Number.isFinite(c.f + c.s + c.yaw + c.pitch) && b.y > -1);
    }
  }
  const share = zones.size / all.size, avg = moved / 16 / 60;
  console.log(`  longest standstill ${worst.toFixed(2)} s, map seen ${(share * 100).toFixed()}%, mean speed ${avg.toFixed()} u/s`);
  assert.ok(share > 0.7, 'coverage ' + share); assert.ok(avg > 110, 'speed ' + avg);
});
test('no reaction to an enemy behind a wall or behind the back', () => {
  // the cream block (x -1088..-320, z -576..-256) stands between the two
  for (let s = 0; s < 20; s++) {
    const a = actor('a', -700, 0, -160, 0, 3, s), e = [dummy(-700, 0, -700)]; assert.ok(!world.clear(-700, 64, -160, -700, 65, -700));
    for (let i = 0; i < 64 * 2; i++) { const c = a.brain.think(a, e, DT, i * DT); a.yaw = c.yaw; assert.ok(!c.fire); assert.notEqual(a.brain.state, 'fight'); }
    const b = actor('a', 0, 0, 0, 0, 3, s), f = [dummy(0, 0, 160)]; // 180 degrees off, for less time than it takes to turn round
    for (let i = 0; i < 12; i++) { assert.ok(!b.brain.think(b, f, DT, i * DT).fire); assert.notEqual(b.brain.state, 'fight'); }
  }
});
const reaction = (level, seed) => { // time until it responds and until the first shot, enemy 25 degrees off centre at 600 units
  const a = actor('a', -600, 0, 0, -Math.PI / 2 + 0.44, level, seed), e = [dummy(0, 0, 0)]; let seen = 0;
  Object.assign(a.brain, { state: 'hold', holdUntil: 9, holdA: a.yaw, holdB: a.yaw }); a.body.y = 0; a.body.ground = true; // watching a lane
  for (let i = 1; i < 64 * 5; i++) { const c = tick(a, e, i * DT); if (!seen && a.brain.state === 'fight') seen = i * DT; if (c.fire) return [seen, i * DT]; } return [seen, 9];
};
test('reaction time falls with difficulty', () => {
  const want = [0.74, 0.47, 0.32, 0.21], fire = [];
  for (let l = 0; l < 4; l++) {
    const r = Array.from({ length: 150 }, (_, s) => reaction(l, s * 7 + 1)), see = r.map(v => v[0]).sort((a, b) => a - b), shot = r.map(v => v[1]).sort((a, b) => a - b);
    console.log(`  difficulty ${l}: responds ${(see[75] * 1000).toFixed()} ms (${(see[7] * 1000).toFixed()}..${(see[142] * 1000).toFixed()}), first shot ${(shot[75] * 1000).toFixed()} ms`);
    assert.ok(Math.abs(see[75] - want[l]) < want[l] * 0.2 + 0.02, `median ${see[75]}`); assert.ok(see[0] > 0.13, 'superhuman ' + see[0]); assert.ok(see[142] - see[7] > want[l] * 0.2, 'too regular');
    assert.ok(shot[0] > see[0]); assert.ok(shot[142] < 2.6, 'never shoots ' + shot[142]); fire.push(shot[75]);
  }
  for (let l = 1; l < 4; l++) assert.ok(fire[l] < fire[l - 1]);
});
test('the view never snaps', () => {
  const cap = [5, 6.5, 9, 12];
  for (let l = 0; l < 4; l++) for (let s = 0; s < 4; s++) {
    const a = actor('a', -600, 0, 0, 1, l, s), e = [dummy(0, 0, 0)], rnd = rng(s + 5); let y = a.yaw, p = a.pitch, jolt = 0, v = 0;
    for (let i = 0; i < 64 * 20; i++) {
      if (i % 50 === 0) { const n = NAV[nav.random(rnd)]; e[0].x = n[0]; e[0].y = n[1]; e[0].z = n[2]; } // teleporting enemy, noises and hits everywhere
      if (i % 90 === 0) a.brain.hear(n0(rnd), 0, n0(rnd), rnd()); if (i % 200 === 0) a.brain.hurt(n0(rnd), 0, n0(rnd));
      tick(a, e, i * DT); const d = angle(a.yaw, y); assert.ok(d <= cap[l] * DT + 1e-6, `turned ${d / DT} rad/s`); assert.ok(Math.abs(a.pitch - p) <= cap[l] * DT + 1e-6 && Math.abs(a.pitch) <= 1.5);
      jolt = Math.max(jolt, Math.abs(d - v)); v = d; y = a.yaw; p = a.pitch;
    }
  }
});
const n0 = rnd => (rnd() - .5) * 2000;
test('semi-automatic weapons are released between shots, the AWP is scoped, magazines are refilled', () => {
  for (const [w, mag, gap] of [[2, 5, 1.46], [4, 7, .225], [5, 12, .171]]) {
    const a = actor('a', -600, 0, 0, -Math.PI / 2, 2, 9, w), e = [dummy(100, 0, 0)]; a.ammo = mag; let was = false, shots = 0, next = 0, reload = 0, reloads = 0;
    for (let i = 1; i < 64 * 25; i++) {
      const t = i * DT, c = tick(a, e, t); if (reload && t > reload) { reload = 0; a.reloading = false; a.ammo = mag; }
      if (c.reload && !reload && a.ammo < mag) { reload = t + 2; a.reloading = true; reloads++; }
      if (c.fire && !was && t >= next && !reload && a.ammo > 0) { shots++; a.ammo--; next = t + gap; if (w === 2) assert.ok(c.scope); }
      was = c.fire;
    }
    assert.ok(shots >= mag, `weapon ${w}: ${shots} shots`); assert.ok(reloads > 0, 'no reload');
  }
});
test('sounds and damage draw attention', () => {
  let turned = 0, hit = 0;
  for (let s = 0; s < 40; s++) for (const k of [0, 1]) {
    const a = actor('a', -600, 0, 0, Math.PI / 2, 2, s); a.brain.think(a, [], DT, 0); k ? a.brain.hurt(-100, 0, 0) : a.brain.hear(-100, 0, 0, 1); let best = 9;
    for (let i = 1; i < 90; i++) { tick(a, [], i * DT); best = Math.min(best, angle(a.yaw, Math.atan2(-(-100 - a.body.x), a.body.z))); } if (best < .35) k ? hit++ : turned++;
  }
  assert.ok(turned > 30, 'heard ' + turned); assert.ok(hit > 34, 'hurt ' + hit);
});
const ARENAS = [[-700, 0, 700, 0], [-900, -100, -200, 60], [-600, -850, 0, -700], [-200, 800, 420, 800], [1000, -100, 1100, 700], [-1100, -900, -1100, 100]];
function duel(l0, l1, k) {
  const [ax, az, bx, bz] = ARENAS[k % ARENAS.length], rnd = rng(k * 97 + 13), at = (x, z) => NAV[nav.nearest(x, 0, z)], p = at(ax, az), q = at(bx, bz), flip = k & 1;
  const face = (n, m) => Math.atan2(-(m[0] - n[0]), -(m[2] - n[2])) + (rnd() - .5) * 2;
  const A = actor('A', ...(flip ? q : p).slice(0, 3), flip ? face(q, p) : face(p, q), l0, k * 3 + 1), B = actor('B', ...(flip ? p : q).slice(0, 3), flip ? face(p, q) : face(q, p), l1, k * 5 + 2);
  const ea = [{}], eb = [{}];
  for (let i = 1; i < 64 * 60; i++) {
    const t = i * DT; seenAs(B, ea[0]); seenAs(A, eb[0]); const ca = tick(A, ea, t), cb = tick(B, eb, t);
    const sa = A.ammo, sb = B.ammo, da = gun(A, B, ca, t, rnd), db = gun(B, A, cb, t, rnd);
    if (A.ammo < sa) B.brain.hear(A.body.x, A.body.y, A.body.z, 1); if (B.ammo < sb) A.brain.hear(B.body.x, B.body.y, B.body.z, 1);
    if (da) { B.hp -= da; B.brain.hurt(A.body.x, A.body.y, A.body.z); } if (db) { A.hp -= db; A.brain.hurt(B.body.x, B.body.y, B.body.z); }
    if (A.hp <= 0 || B.hp <= 0) return [A.hp > 0 ? 0 : B.hp > 0 ? 1 : -1, t];
  } return [-1, 60];
}
test('duels: harder bots win, fights finish', () => {
  for (const [l0, l1, min] of [[3, 0, .8], [3, 1, .7], [2, 0, .65]]) {
    let win = 0, lose = 0, time = 0; const N = 90;
    for (let k = 0; k < N; k++) { const [r, t] = duel(l0, l1, k); if (r === 0) win++; else if (r === 1) lose++; time += t; }
    console.log(`  ${l0} vs ${l1}: ${win} won, ${lose} lost, ${N - win - lose} open, mean ${(time / N).toFixed(1)} s`);
    assert.ok(win / (win + lose) > min, `${win}/${win + lose}`); assert.ok(win + lose > N * .8, 'unfinished');
  }
});
test('same seed, same behaviour', () => {
  const run = () => { const a = actor('a', -600, 0, 0, 1, 2, 42); for (let i = 0; i < 2000; i++) tick(a, [], i * DT); return [a.body.x, a.body.z, a.yaw]; };
  assert.deepEqual(run(), run());
});
// ---------------------------------------------------------------- tactics
const watching = (level, seed, x = -600, z = 0) => { const a = actor('a', x, 0, z, -Math.PI / 2, level, seed); Object.assign(a.brain, { state: 'hold', holdUntil: 9, holdA: a.yaw, holdB: a.yaw }); a.body.y = 0; a.body.ground = true; return a; };
const withSmokes = (list, fn) => { world.smokes = list; try { fn(); } finally { world.smokes = undefined; } };
test('smoke hides enemies; good bots may spray into it', () => {
  const cloud = density => [{ x: -250, y: 60, z: 0, r: 145, density }];
  for (let s = 0; s < 20; s++) for (const [density, sees] of [[1, false], [0.2, true]]) withSmokes(cloud(density), () => {
    const a = watching(3, s), e = [dummy(0, 0, 0)]; let fought = false, fired = false;
    for (let i = 0; i < 90; i++) { a.body.x = -600; a.body.z = 0; const c = tick(a, e, i * DT); fought ||= a.brain.state === 'fight'; fired ||= c.fire; }
    assert.equal(fought, sees); if (!sees) assert.ok(!fired);
  });
  const sprays = level => { let n = 0; for (let s = 0; s < 40; s++) withSmokes([], () => {
    const a = watching(level, s), e = [dummy(0, 0, 0)]; let hidden = 0;
    for (let i = 0; i < 64 * 5; i++) {
      if (!hidden && a.brain.state === 'fight') { hidden = i; world.smokes = cloud(1); }
      const c = tick(a, e, i * DT); if (hidden && i > hidden + 24 && i < hidden + 90 && c.fire) { n++; break; }
    } }); return n; };
  const [easy, hard] = [sprays(0), sprays(3)]; assert.equal(easy, 0); assert.ok(hard > 5 && hard < 35, 'sprays ' + hard);
});
test('a flash blinds: no target, no precise fire, then recovery', () => {
  let wild = 0, back = 0; const N = 40;
  for (let s = 0; s < N; s++) {
    const a = watching(2, s), e = [dummy(0, 0, 0)]; let i = 0; for (; i < 200 && a.brain.state !== 'fight'; i++) tick(a, e, i * DT);
    let shots = 0; for (let k = 0; k < 128; k++) { a.blind = 1 - k / 171; const c = tick(a, e, 0); assert.notEqual(a.brain.state, 'fight'); if (c.fire) shots++; }
    if (shots) wild++; assert.ok(shots * DT < 1, 'long blind spray');
    a.blind = 0; for (let k = 0; k < 64 * 4; k++) { tick(a, e, 0); if (a.brain.state === 'fight') { back++; break; } }
  }
  assert.ok(wild > 5 && wild < 32, 'wild ' + wild); assert.ok(back > N * .75, 'recovered ' + back);
});
const launch = (x, y, z, yaw, pitch) => { const c = Math.cos(pitch + .12); return { x: x - Math.sin(yaw) * 14, y: y - 4, z: z - Math.cos(yaw) * 14, vx: -Math.sin(yaw) * c * 720, vy: Math.sin(pitch + .12) * 720 + 60, vz: -Math.cos(yaw) * c * 720, fuse: 9 }; };
test('the ballistic solver hits its mark', () => {
  const empty = new World([]);
  for (let d = 300; d <= 1100; d += 100) for (const dy of [-60, 0, 32]) {
    const p = lob(d, dy); assert.ok(p > -1 && p < 0.7); const g = launch(0, 64, 0, 0, p); while (-g.z < d) stepNade(empty, g, TICK); assert.ok(Math.abs(g.y - 64 - dy) < 12, `${d},${dy}: off by ${g.y - 64 - dy}`);
  }
  assert.ok(Number.isNaN(lob(5000, 0)));
});
// plays out the caller's side of a throw: draw 0.6 s, a fresh press, release 0.32 s later, back to the rifle
function nadeHands(a, c, t, thrown) {
  const h = a.hands ??= { ready: 0, held: false, out: 0 };
  if (h.out && t >= h.out) { h.out = 0; a.nades[a.weapon]--; const g = launch(a.body.x, a.body.y + a.body.eye, a.body.z, a.yaw, a.pitch); g.vx += a.body.vx * .9; g.vz += a.body.vz * .9; g.w = a.weapon; g.t = t; thrown.push(g); a.weapon = 0; h.ready = t + .9; }
  if (!h.out && c.weapon !== a.weapon && (c.weapon < 7 || a.nades[c.weapon])) { a.weapon = c.weapon; h.ready = t + .6; }
  if (a.weapon >= 7 && c.fire && !h.held && t >= h.ready && !h.out) h.out = t + .32; h.held = c.fire;
}
test('HE goes to last known positions, never to its own feet, never from easy bots', () => {
  const count = [0, 0, 0, 0]; let near = 0, all = 0;
  for (let l = 0; l < 4; l++) for (let s = 0; s < 60; s++) {
    const a = watching(l, s, -700), e = [dummy(0, 0, 0)], thrown = []; a.nades = { 7: 1, 8: 0, 9: 0 }; a.brain.nadeNext = 0; let gone = 0;
    for (let i = 1; i < 64 * 8; i++) { const t = i * DT, c = tick(a, e, t); nadeHands(a, c, t, thrown); if (!gone && a.brain.state === 'fight') { gone = i; e[0].z = -2000; } }
    assert.ok(thrown.length <= 1);
    for (const g of thrown) { count[l]++; all++; const x = a.body.x; g.fuse = 1.6; while (g.fuse > 0) stepNade(world, g, TICK); if (Math.hypot(g.x, g.z) < 260) near++; assert.ok(Math.hypot(g.x + 700, g.z) > 250, 'own feet ' + g.x + ' ' + x); }
    assert.ok(a.weapon === 0, 'back to the rifle');
  }
  console.log('  HE thrown by difficulty, of 60:', count.join(' ')); assert.equal(count[0], 0); assert.ok(count[1] > 3 && count[3] > count[1] && count[3] < 50); assert.ok(near / all > .85, near + '/' + all);
});
test('flashes and smokes are used in team play, within limits', () => {
  const used = { 7: 0, 8: 0, 9: 0 }, rnd = rng(8); let lives = 0;
  for (let l = 0; l < 4; l++) for (let s = 0; s < 24; s++) {
    const n = NAV[nav.random(rnd)], a = actor('a', n[0], n[1], n[2], 0, l, s * 3 + 1), thrown = []; a.nades = { 7: 1, 8: 1, 9: 1 }; a.mode = 2; a.timeLeft = 90; a.allies = []; if (l) lives++;
    for (let i = 1; i < 64 * 40; i++) { const t = i * DT; if (i % 500 === 0) a.brain.hear(a.body.x + n0(rnd) * .8, 0, a.body.z + n0(rnd) * .8, 1); const c = tick(a, [], t); nadeHands(a, c, t, thrown); }
    assert.ok(thrown.length <= [0, 1, 2, 2][l], l + ' threw ' + thrown.length);
    for (const g of thrown) { used[g.w]++; const { x, z } = g; while (g.fuse > 7.4) stepNade(world, g, TICK); assert.ok(Math.hypot(g.x - x, g.z - z) > 120, `${g.w} came back`); }
  }
  console.log(`  ${lives} lives of 40 s: ${used[8]} flashes, ${used[9]} smokes`); assert.ok(used[8] > 5 && used[9] > 5 && used[7] === 0);
});
// Bodies are solid here, as in the game: world.dyn holds everybody.
function crowd(bots, seconds, each) {
  const dyn = world.dyn; world.dyn = bots;
  const sync = a => { const b = a.body; a.x = b.x; a.y = b.y; a.z = b.z; a.vx = b.vx; a.vz = b.vz; a.duckAmt = b.duckAmt; };
  try {
    bots.forEach(sync); for (const a of bots) a.allies = bots.filter(o => o !== a);
    for (let i = 1; i < seconds * 64; i++) { for (const a of bots) { const c = a.brain.think(a, [], DT, i * DT); a.yaw = c.yaw; a.pitch = c.pitch; step(world, a.body, c, TICK, a); step(world, a.body, c, TICK, a); sync(a); } if (each(i * DT)) return i * DT; }
    return seconds;
  } finally { world.dyn = dyn; }
}
test('five bots get through one doorway, also against the stream', () => {
  for (const mixed of [0, 1, 2]) for (let s = 0; s < 8; s++) {
    // the hall door at x -480..-448, z 608..736
    const bots = Array.from({ length: 5 }, (_, k) => { const r = mixed && k < mixed, n = NAV[nav.nearest(r ? -330 : -560 - (k >> 1) * 64, 0, 620 + (k % 3) * 50)]; return Object.assign(actor('d' + k, n[0], 0, n[2], r ? Math.PI / 2 : -Math.PI / 2, k & 3, s * 50 + k), { right: r }); });
    for (const a of bots) { a.body.y = 0; a.body.ground = true; a.brain.setGoal(a.body, nav.nearest(a.right ? -640 : -250, 0, 670)); a.done = 0; a.grind = 0; }
    const t = crowd(bots, 14, now => {
      for (const a of bots) { if (!a.done && (a.right ? a.x < -500 : a.x > -430)) a.done = now; if (!a.done && Math.abs(a.brain.cmd.f) + Math.abs(a.brain.cmd.s) > .3 && Math.hypot(a.vx, a.vz) < 20) a.grind += DT; }
      return bots.every(a => a.done);
    });
    assert.ok(t < 9, `${mixed} against the stream, seed ${s}: ${bots.map(a => a.done.toFixed(1))}`); for (const a of bots) assert.ok(a.grind < 2, 'grinding ' + a.grind);
  }
});
test('nine solid bots roam together without jams', () => {
  const rnd = rng(31), bots = Array.from({ length: 9 }, (_, k) => { const n = NAV[nav.random(rnd)]; return actor('c' + k, n[0], n[1], n[2], 0, k & 3, k * 9 + 4); }); let worst = 0;
  for (const a of bots) { a.ox = a.body.x; a.oz = a.body.z; a.still = 0; }
  crowd(bots, 180, () => { for (const a of bots) { if (Math.hypot(a.x - a.ox, a.z - a.oz) > 40 || a.brain.state === 'hold') { a.ox = a.x; a.oz = a.z; a.still = 0; } else worst = Math.max(worst, a.still += DT); } });
  console.log(`  longest standstill in a crowd ${worst.toFixed(2)} s`); assert.ok(worst < 4, 'jam ' + worst);
});
test('elimination: patient early, moving late, answers a teammate going down, calm in the freeze', () => {
  const holding = left => { let n = 0; for (let s = 0; s < 12; s++) { const g = NAV[(s * 97) % NAV.length], a = actor('a', g[0], g[1], g[2], 0, 2, s); a.mode = 2; a.timeLeft = left; for (let i = 0; i < 64 * 30; i++) { tick(a, [], i * DT); if (a.brain.state === 'hold') n++; } } return n / (12 * 64 * 30); };
  const early = holding(90), late = holding(15); assert.ok(early > 0.15 && late < 0.05, `${early} ${late}`);
  let trade = 0; for (let s = 0; s < 20; s++) {
    const a = actor('a', -600, 0, 0, 0, 2, s), mate = { id: 'm', x: 0, y: 0, z: 0, vx: 0, vz: 0, alive: true }; a.mode = 2; a.timeLeft = 80; a.allies = [mate];
    for (let i = 0; i < 40; i++) tick(a, [], 0); mate.alive = false; for (let i = 0; i < 20; i++) tick(a, [], 0); if (a.brain.state === 'hunt' && Math.hypot(a.brain.lx, a.brain.lz) < 1) trade++;
  } assert.ok(trade === 20, 'trades ' + trade);
  const f = actor('a', -600, 0, 0, 0, 2, 3); f.body.y = 0; f.body.ground = true; let jumps = 0;
  for (let i = 0; i < 64 * 5; i++) { const c = f.brain.think(f, [], DT, 0); if (c.jump) jumps++; c.f = c.s = 0; c.fire = false; step(world, f.body, c, DT); } assert.equal(jumps, 0);
});
test('nine bots fit the frame budget', () => {
  const rnd = rng(77), bots = Array.from({ length: 9 }, (_, k) => { const n = NAV[nav.random(rnd)]; return actor('p' + k, n[0], n[1], n[2], 0, k & 3, k + 1); });
  const views = bots.map(() => Array.from({ length: 8 }, () => ({}))); let total = 0, calls = 0, peak = 0;
  for (let i = 0; i < 64 * 40; i++) {
    bots.forEach((a, k) => { let j = 0; for (const o of bots) if (o !== a) seenAs(o, views[k][j++]); });
    const t0 = performance.now(); for (let k = 0; k < 9; k++) { const c = bots[k].brain.think(bots[k], views[k], DT, i * DT); bots[k].yaw = c.yaw; bots[k].pitch = c.pitch; } const d = performance.now() - t0;
    if (i > 256) { total += d; calls += 9; peak = Math.max(peak, d); }
    for (const a of bots) { step(world, a.body, a.brain.cmd, TICK); step(world, a.body, a.brain.cmd, TICK); if (a.brain.cmd.fire && i % 6 === 0) a.ammo = a.ammo > 1 ? a.ammo - 1 : 30; }
  }
  const us = total / calls * 1000; console.log(`  think: ${us.toFixed(1)} us mean, worst frame of nine ${peak.toFixed(2)} ms`); assert.ok(us < 120, us + ' us');
});

test('nobody guards a wall: a view through one moves to the nearest open direction, a clear view stays', () => {
  const see = (b, a, l) => world.trace(b.x, b.y + 60, b.z, b.x - Math.sin(a) * l, b.y + 60, b.z - Math.cos(a) * l).f * l; let shut = 0, better = 0;
  for (let n = 0; n < nav.count; n += 7) for (let k = 0; k < 6; k++) {
    const b = { x: nav.x[n], y: nav.y[n], z: nav.z[n] }, a = k * 1.047, q = BotBrain.prototype.openView.call({ world }, b, a), f = see(b, a, 1200);
    if (f > 421) assert.ok(Math.abs(q - a) < 1e-9); else { shut++; assert.ok(see(b, q, 1200) >= f - 1); if (see(b, q, 1200) > 400) better++; }
  }
  assert.ok(shut > 50 && better > shut * .6, `${better} of ${shut}`);
});

test('a bot on guard in a gap makes room for a teammate who leans on him', () => {
  const ask = [], me = { x: 0, y: 0, z: 0, vx: 0, vz: 0, ground: true }, mate = { x: 40, y: 0, z: 0, alive: true, body: { x: 40, y: 0, z: 0 }, brain: { state: 'hold', nade: 0, aside: (b, x, z) => ask.push([x, z]) } };
  const a = new BotBrain(nav, world, 2, 5); a.reset?.(me, 0); a.allies = [mate]; for (a.t = 1; a.t < 6; a.t += .05) { a.state = 'roam'; a.mx = 1; a.mz = 0; a.waitUntil = 0; a.blocked = true; a.unstick(me, 0); }
  assert.ok(ask.length >= 1 && ask[0][0] > .99, `asked ${ask.length} times`);
});
