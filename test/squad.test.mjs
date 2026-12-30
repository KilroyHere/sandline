// The team behind the bots: who goes where and when, who throws what, who pays, and who steps aside for a person.
import test from 'node:test'; import assert from 'node:assert/strict';
import { World, newBody, step, TICK } from '../public/js/physics.js'; import { loadMap } from '../public/js/maps/index.js'; import { Nav, BotBrain } from '../public/js/bots.js'; import { Squad } from '../public/js/squad.js';
import { Rounds, B, ATT, DEF, teamPlan, shopping, SHOP, HELMET, VEST } from '../public/js/rounds.js'; import { W } from '../public/js/weapons.js'; import { Drops } from '../public/js/drops.js';
const town = await loadMap('town'), world = new World(town.build(), town), nav = new Nav(town.baked.NAV, town.poi), DT = TICK * 2;
const rng = s => () => (s = s * 16807 % 2147483647) / 2147483647;
const man = (id, team, x, z, kind = 'bot') => ({ id, team, x, y: 0, z, vx: 0, vz: 0, kind, alive: true, gun: { mag: Array(20).fill(0) }, brain: kind === 'bot' ? { state: 'roam', level: 2, target: null, nade: 0 } : null });
const five = (team, x, z) => Array.from({ length: 5 }, (_, i) => man('b' + (team * 10 + i), team, x, z + i * 60));
const side = (id, S) => S.sites.map(s => Math.hypot(id.job.x - s.x, id.job.z - s.z)).reduce((a, d, i, l) => d < l[1 - i] ? i : a, 0);
const put = (e, x, z) => { e.x = x; e.z = z; };

test('attackers meet outside, throw first, and go in together', () => {
  const S = new Squad(nav, town, rng(5)), R = new Rounds(town.sites), l = five(ATT, -1300, -200); S.lone = false; S.lurker = ''; S.wait = 3; R.bomb.state = B.carried; R.bomb.carrier = l[0].id; l[1].gun.mag[9] = 1; l[2].gun.mag[8] = 1;
  S.plan(l, R, 100, true, 1); const P = S.places.sites[S.site]; for (const e of l) assert.ok(Math.hypot(e.job.x - P.rally[0][0], e.job.z - P.rally[0][1]) < 420, 'to the meeting place'); assert.equal(S.go, false);
  l.slice(0, 2).forEach(e => put(e, ...P.rally[0])); for (let t = 2; t < 12; t += .25) S.plan(l, R, 100, true, t); assert.equal(S.go, false, 'two are not enough');
  l.forEach(e => put(e, ...P.rally[0])); let toss = 0, went = 0; for (let t = 12; t < 30 && !went; t += .25) { S.plan(l, R, 100, true, t); const n = l.filter(e => e.job.toss).length; if (n && !toss) { toss = t; assert.equal(n, 2); assert.equal(l[1].job.toss.kind, 9); assert.equal(l[2].job.toss.kind, 8); } if (toss && t > toss + 1) l.forEach(e => e.job.toss = null); if (S.go) went = t; }
  assert.ok(toss >= 15, 'a moment of quiet first'); assert.ok(went > toss + 1, 'the smoke goes before the men'); for (let t = went; t < went + 5; t += .25) S.plan(l, R, 90, true, t); assert.equal(l[0].job.act, 'plant');
  const Q = new Squad(nav, town, rng(5)); Q.lurker = ''; Q.wait = 30; l.forEach(e => { e.job = undefined; put(e, -1300, 0); }); Q.plan(l, R, 100, true, 1); Q.plan(l, R, 10, true, 90); Q.plan(l, R, 9, true, 96); assert.equal(Q.go, true, 'the clock waits for nobody');
});
test('defenders cover both sites, each a corner of his own, and fill the hole when one is lost', () => {
  for (let seed = 1; seed < 12; seed++) {
    const S = new Squad(nav, town, rng(seed)), R = new Rounds(town.sites), l = five(DEF, 1300, -100), at = () => l.filter(e => e.alive && !S.posts.get(e.id).mid).map(e => side(e, S)); R.bomb.state = B.carried; R.bomb.carrier = 'x';
    S.plan(l, R, 100, true, 1); assert.ok(at().includes(0) && at().includes(1)); assert.equal(new Set(l.map(e => e.job.x + ',' + e.job.z)).size, 5, 'five places');
    for (const e of l) if (!S.posts.get(e.id).mid && S.posts.get(e.id).s === 0) e.alive = false; S.plan(l, R, 90, true, 2); assert.ok(at().includes(0) && at().includes(1), 'somebody moves over');
  }
});
test('noise at one site brings one over, the bomb in sight brings the rest', () => {
  const S = new Squad(nav, town, rng(3)), R = new Rounds(town.sites), l = five(DEF, 1300, -100), foe = man('x', ATT, S.sites[0].x - 300, S.sites[0].z); S.lone = false; R.bomb.state = B.carried; R.bomb.carrier = 'z'; S.plan(l, R, 100, true, 1); const n = () => l.filter(e => side(e, S) === 0).length; const mine = l.find(e => S.posts.get(e.id).s === 0 && !S.posts.get(e.id).mid);
  l.push(foe); S.plan(l, R, 100, true, 2); l.pop(); const before = n(); // nobody sees or hears him
  mine.brain.target = { id: 'x', known: true }; l.push(foe); S.plan(l, R, 99, true, 3); l.pop(); const one = n(); assert.ok(one > before && one < 5, `${before} -> ${one}`);
  R.bomb.carrier = 'x'; const two = man('y', ATT, foe.x, foe.z); l.push(foe, two); l.find(e => e !== mine && S.posts.get(e.id).s === 0 || S.posts.get(e.id).mid).brain.target = { id: 'y', known: true }; for (let t = 4; t < 14; t += .25) S.plan(l, R, 90, true, t); l.length = 5; assert.equal(n(), 5);
});
test('a person near the fallen bomb has the first word, then a bot takes it', () => {
  const S = new Squad(nav, town, rng(7)), R = new Rounds(town.sites), l = five(ATT, 0, 0), me = man('me', ATT, 100, 100, 'me'); l.push(me); R.bomb.state = B.dropped; R.bomb.x = 60; R.bomb.z = 60; const got = t => { S.plan(l, R, 80, true, t); return l.some(e => e.job?.act === 'fetch'); };
  assert.equal(got(1), false); assert.equal(got(4), false); assert.equal(got(8), true); S.reset(); put(me, 1200, 900); assert.equal(got(9), true, 'far away: no waiting');
});
test('a gun on the floor beside a person is not snatched by a bot', () => {
  const list = [man('b1', 1, 0, 0), man('me', 1, 150, 0, 'me')], g = { list, time: 10, isFoe: (a, b) => a.team !== b.team }, D = Object.create(Drops.prototype); D.g = g; const d = { x: 120, y: 0, z: 0, at: 8 };
  assert.equal(D.wanted(list[0], d), true); g.time = 30; assert.equal(D.wanted(list[0], d), false, 'he had his chance'); g.time = 10; list[1].team = 2; assert.equal(D.wanted(list[0], d), false, 'no manners towards the others');
});
test('a side buys together or saves together', () => {
  const P = (...m) => m.map(money => ({ money, primary: -1, secondary: 5, armor: 0, helmet: false, kit: false, nades: 0 })), ctx = { attacking: true, last: false, roll: .5 };
  assert.equal(teamPlan(P(4000, 4000, 4000, 1500, 1500), ctx), 'buy'); assert.equal(teamPlan(P(4000, 1900, 1900, 1500, 1500), ctx), 'save'); assert.equal(teamPlan(P(1900, 1900, 1900, 1900, 1900), { ...ctx, last: true }), 'force'); assert.equal(teamPlan(P(1900, 1900, 1900, 1900, 1900), { ...ctx, roll: .1 }), 'force');
  for (let roll = 0; roll < 1; roll += .1) {
    const [rich, poor] = P(4200, 2000), rifle = p => shopping(p, { attacking: true, last: false, awp: false, roll, level: 2, plan: 'save' }).some(i => i < 4); assert.equal(rifle(rich), false, 'the rich one waits with them'); assert.ok(shopping(poor, { attacking: true, last: false, awp: false, roll, level: 2, plan: 'buy' }).length, 'the poor one buys what he can');
  }
});

// ---- one man
const actor = (x, z, yaw, level, seed, weapon = 0) => ({ body: newBody(x, .5, z), yaw, pitch: 0, weapon, primary: weapon, secondary: 5, ammo: 30, reloading: false, hp: 100, brain: new BotBrain(nav, world, level, seed) });
const foe = (x, z) => ({ id: 'd', x, y: 0, z, vx: 0, vz: 0, eye: 64, alive: true, protect: false });
const tick = (a, l, t) => { const c = a.brain.think(a, l, DT, t); a.yaw = c.yaw; a.pitch = c.pitch; step(world, a.body, c, TICK); step(world, a.body, c, TICK); return c; };
const [A, Z] = (() => { for (const z of [-832, -800, -96, -64, 0, 64, 640, 704, 736]) for (let x = -900; x < 100; x += 50) if (world.clear(x, 60, z, x + 900, 60, z) && nav.walkable(world, x, .5, z, nav.nearest(x + 100, 0, z))) return [x, z]; })();
test('a pistol bought before the round is a gun like any other', () => {
  const a = actor(A, Z, -Math.PI / 2, 2, 5, W.DEAGLE ?? 4); a.primary = -1; a.secondary = 5; a.weapon = 5; for (let i = 0; i < 20; i++) tick(a, [], i * DT); a.secondary = a.weapon = 4; a.ammo = 7; a.body = newBody(A, .5, Z); a.yaw = a.brain.yaw = -Math.PI / 2; let fired = 0;
  for (let i = 0; i < 64 * 3; i++) { const c = tick(a, [foe(A + 500, Z)], i * DT); assert.equal(c.weapon, 4); fired += c.fire; } assert.ok(fired > 0);
});
test('a shotgun stays home at long range', () => {
  const at = d => { const a = actor(A, Z, -Math.PI / 2, 2, 9, W.NOVA); a.ammo = 8; let pistol = 0; for (let i = 0; i < 64 * 1.2; i++) { const c = tick(a, [foe(A + d, Z)], i * DT); if (c.weapon === 5) { pistol++; a.weapon = 5; } } return pistol; }; assert.ok(at(850) > 10); assert.equal(at(250), 0);
});
test('stopped on the way, he goes on the same way', () => {
  const a = actor(-1300, 0, 0, 1, 3), b = a.brain; tick(a, [], 0); const goal = nav.nearest(1300, 0, 0); b.setGoal(a.body, goal); const first = b.route.join(); for (let k = 0; k < 5; k++) { b.setGoal(a.body, goal); assert.equal(b.route.join(), first); }
});
test('a flash is not thrown into the eyes of a friend who is fighting, and the others look away', () => {
  const a = actor(A, Z, -Math.PI / 2, 2, 5), b = a.brain, eye = a.body.eye + a.body.y; b.fxTo = A + 700; b.fyTo = 60; b.fzTo = Z; const mate = { alive: true, x: A + 300, y: 0, z: Z, brain: { state: 'fight' } }; b.allies = [mate]; let ok = 0;
  for (let p = -.2; p < .8; p += .05) { mate.brain.state = 'roam'; if (!b.worthIt(8, a.body, eye, -Math.PI / 2, p, A + 700, 60, Z)) continue; ok++; mate.brain.state = 'fight'; if (world.clear(mate.x, 60, Z, b.popX, b.popY + 6, b.popZ)) assert.equal(b.worthIt(8, a.body, eye, -Math.PI / 2, p, A + 700, 60, Z), false); } assert.ok(ok > 0);
  b.lookAway(b.px + 400, b.pz); assert.ok(b.away > b.t); assert.ok(Math.abs(Math.cos(b.awayYaw) - Math.cos(Math.PI / 2)) < .01 && Math.sin(b.awayYaw) > .9, 'the other way');
});
test('a person who walks at a bot standing in a doorway gets through', () => {
  for (let s = 0; s < 12; s++) {
    const z = 640 + s % 6 * 13, mk = (x, z, yaw) => { const body = newBody(x, .5, z); return { body, yaw, alive: true, get x() { return body.x; }, get y() { return body.y; }, get z() { return body.z; }, get vx() { return body.vx; }, get vz() { return body.vz; }, eye: 64, pitch: 0, weapon: 0, primary: 0, secondary: 5, ammo: 30, hp: 100 }; };
    const b = mk(-464, z, Math.PI / 2 * (s & 1 ? 1 : -1)), h = mk(-600, z + (s % 5 - 2) * 4, -Math.PI / 2); b.brain = new BotBrain(nav, world, s & 3, s + 1); b.allies = [h]; b.job = { key: 1, on: true, act: '', x: -464, y: 0, z, fx: -900, fz: z, urgent: false, leash: 0, anchor: true, long: false }; world.dyn = [b, h]; let t = 0;
    for (; t < 8 && h.x < -400; t += DT) { const c = b.brain.think(b, [], DT, t); b.yaw = c.yaw; for (let k = 0; k < 2; k++) { world.self = b; step(world, b.body, c, TICK); world.self = h; if (t > 1) step(world, h.body, { f: 1, s: 0, yaw: h.yaw, max: 215 }, TICK); } }
    world.dyn = []; world.self = null; assert.ok(t < 3.5, `seed ${s}: ${t}`);
  }
});
test('the shotgun gets the closest corner of its site', () => {
  const S = new Squad(nav, town, rng(4)), R = new Rounds(town.sites), l = five(DEF, 1300, -100); S.lone = false; R.bomb.state = B.carried; R.bomb.carrier = 'x'; l[0].gun.slots = [W.NOVA, 5]; S.plan(l, R, 100, true, 1);
  const j = l[0].job, H = S.places.sites[j.s].hold.map(h => Math.hypot(h[0] - h[2], h[1] - h[3])); if (S.posts.get(l[0].id).mid) return; assert.equal(H[j.k], Math.min(...H));
});
test('the same order twice is one order, also for a post between two points of the grid', () => {
  const S = new Squad(nav, town, rng(3)), e = { id: 'a' }, far = nav.x.length; let p = null; for (let x = -1400; x < 1400 && !p; x += 7) { const i = nav.nearest(x, 0, 0); if (Math.hypot(nav.x[i] - x, nav.z[i]) > 45) p = [x, 0]; }
  assert.ok(far && p); const k = S.set(e, '', p, false, false).key; for (let i = 0; i < 5; i++) assert.equal(S.set(e, '', p, false, false).key, k); assert.notEqual(S.set(e, '', [p[0] + 90, 0], false, false).key, k);
});
