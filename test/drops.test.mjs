// Guns on the floor: dropping, taking and swapping, alone and between two computers that disagree.
import test from 'node:test'; import assert from 'node:assert/strict';
globalThis.document ??= { hidden: false }; const { Game } = await import('../public/js/game.js'); const { MAX } = await import('../public/js/drops.js');
const { World } = await import('../public/js/physics.js'); const { loadMap } = await import('../public/js/maps/index.js'); const THREE = await import('../public/js/vendor/three.module.min.js');
const { WEAPONS, W, GUN_IDS, slotOf } = await import('../public/js/weapons.js');
const town = await loadMap('town'); const world = new World(town.build(), town), noop = new Proxy(() => {}, { get: (t, k) => (k === 'settings' ? { fov: 90 } : noop), apply: () => undefined });
class Hub { constructor() { this.c = []; this.q = []; this.max = 0; } send(from, o) { const s = JSON.stringify(o); assert.ok(s.length <= 4000, 'size ' + s.length); this.max = Math.max(this.max, s.length); for (const n of this.c) if (n !== from && Math.random() > .03) this.q.push([n, from.id, s]); } pump() { const q = this.q; this.q = []; for (const [n, id, s] of q) if (this.c.includes(n) && this.c.some(x => x.id === id)) n.onState(id, JSON.parse(s), performance.now()); } }
const client = (hub, id) => { const net = { kind: 'ws', id, ping: 30, onState() {}, onLeave() {}, async join() { hub.c.push(net); }, leave() { hub.c = hub.c.filter(x => x !== net); for (const o of hub.c) o.onLeave(id); }, send(o) { hub.send(net, o); } };
  const ui = new Proxy({}, { get: (t, k) => (k === 'settings' ? { fov: 90 } : () => {}) }), g = new Game({ R: { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), actorMaterial: new THREE.MeshBasicMaterial(), sampleLight() {}, setFov() {}, fx: noop, blobs: noop }, A: noop, ui, world, view: Object.assign(Object.create(noop), { light: { sun: 1, r: 0, g: 0, b: 0 }, setVisible() {}, equip() {}, muzzleWorld(c, v) { v.set(0, 0, 0); }, ejectWorld() {}, setTeam() {}, fire() {}, reload() {}, cancelReload() {}, melee() {}, throwNade() {} }) }); return { g, net }; };
const join = async (hub, cs, c, name, x = {}) => { let done = null; c.g.start({ net: c.net, code: 'x', name, gameMode: 'bomb', bots: 0, difficulty: 1, loadout: { primary: 0, secondary: 5 }, ...x }).then(v => { done = v; }); while (done === null) { await new Promise(r => setTimeout(r, 15)); for (const o of cs) if (o !== c && o.g.active && o.g.me.life) o.g.sendState(); hub.pump(); } assert.equal(done, true); c.g.n = 0; };
let ahead = 0; const real = performance.now.bind(performance); performance.now = () => real() + ahead; // the clock runs with the game: messages of one second must not all carry the same time
const go = (hub, cs, s, stop) => { for (let i = 0; i < s * 128 && !stop?.(); i++) { ahead += 1000 / 128; for (const c of cs) if (c.g.active) c.g.tick(++c.g.n); if (i % 5 === 0) { for (const c of cs) if (c.g.active) c.g.sendState(); hub.pump(); } } };
const put = (g, x, z, yaw = 0) => { const b = g.me.body; b.x = x; b.y = 0; b.z = z; b.vx = b.vy = b.vz = 0; b.ground = true; g.me.yaw = yaw; g.me.x = x; g.me.y = 0; g.me.z = z; };
const pair = async (x = {}) => { const hub = new Hub(), a = client(hub, 'a1'), b = client(hub, 'b-two'), cs = [a, b]; await join(hub, cs, a, 'Ann', x); await join(hub, cs, b, 'Bo'); go(hub, cs, .3); return { hub, a, b, cs, R: a.g.bomb.rules }; };
const solo = async (x = {}) => { const hub = new Hub(), a = client(hub, 'a1'); await a.g.start({ net: null, code: 'x', name: 'Ann', gameMode: 'ffa', bots: 0, difficulty: 1, loadout: { primary: 0, secondary: 5 }, ...x }); a.g.n = 0; return { hub, a, g: a.g, run: s => { for (let i = 0; i < s * 128; i++) a.g.tick(++a.g.n); } }; };
const OPEN = [900, 800]; // site B: flat, open ground

test('drop it, walk away, walk back over it: the same gun with the same rounds', async () => {
  const { g, run } = await solo(); put(g, ...OPEN); run(.1); g.me.gun.mag[0] = 11; g.me.gun.res[0] = 42; assert.equal(g.drops.throwAway(g.me), true); assert.equal(g.drops.throwAway(g.me), false, 'only one to give');
  assert.equal(g.me.gun.cur, 5); assert.equal(g.drops.list.length, 1); const d = g.drops.list[0]; assert.ok(Math.hypot(d.x - g.me.x, d.z - g.me.z) > 40, 'thrown clear'); assert.ok(Math.abs(d.y - g.ground(d.x, d.y + 4, d.z)) < 3, 'on the floor');
  run(2); assert.equal(g.drops.list.length, 1); put(g, d.x, d.z); run(.1); assert.equal(g.drops.list.length, 0); assert.deepEqual([g.me.gun.cur, g.me.gun.mag[0], g.me.gun.res[0]], [0, 11, 42]); g.stop();
});
test('with a rifle in hand nothing is picked up by accident; E swaps', async () => {
  const { g, run } = await solo(); put(g, ...OPEN); run(.1); g.drops.put(g.me, 1, 5, 6, g.me.x + 20, 0, g.me.z, 0); run(1); assert.equal(g.me.gun.slots[0], 0); assert.equal(g.drops.near?.w, 1);
  assert.equal(g.drops.use(g.me), true); assert.deepEqual([g.me.gun.slots[0], g.me.gun.cur, g.me.gun.mag[1]], [1, 1, 5]); assert.deepEqual(g.drops.list.map(d => d.w), [0]); g.stop();
});
test('the dead leave their best gun, the floor never overflows, and it is swept in time', async () => {
  const { g, run } = await solo({ bots: 5 }); run(.2); g.drops.clear(); const e = g.list.find(q => q.kind === 'bot' && q.alive), w = e.gun.slots[0]; e.protect = false; g.damage(e, g.me, 500, 1, 0, 0, 0, -1); assert.ok(g.drops.list.some(d => d.by === e.id && d.w === w));
  for (let i = 0; i < 30; i++) g.drops.put(g.me, 3, 1, 1, 0, 0, 0, 0); assert.equal(g.drops.list.length, MAX); for (const q of g.list) q.protectUntil = 1e9, q.protect = true; const old = new Set(g.drops.list.map(d => d.id)); run(21); assert.ok(!g.drops.list.some(d => old.has(d.id))); g.stop();
});
test('one key buys a sensible set, for the host and for a guest, and never when it would be wasted', async () => {
  const { hub, a, b, cs, R } = await pair(), P = R.purse('a1'), Q = R.purse('b-two'), rifle = g => g.bomb.attacking(g.me) ? 0 : 1; P.money = Q.money = 5000; go(hub, cs, .5);
  assert.ok(a.g.bomb.auto() >= 3); assert.ok(b.g.bomb.auto() >= 3); go(hub, cs, .5); assert.deepEqual([P.primary, Q.primary, P.helmet, Q.helmet], [rifle(a.g), rifle(b.g), true, true]); assert.ok(P.money >= 0 && Q.money >= 0); assert.equal(b.g.me.gun.slots[0], Q.primary);
  P.primary = -1; P.money = 1800; a.g.match.round = 3; assert.equal(a.g.bomb.auto(), 0, 'better save'); a.g.match.rs = 1; P.money = 9000; assert.equal(a.g.bomb.auto(), 0, 'too late'); a.g.stop(); b.g.stop();
});
test('two computers: a gun thrown to a teammate moves once, with its rounds and its worth', async () => {
  const { hub, a, b, cs, R } = await pair(); const P = R.purse('a1'), Q = R.purse('b-two'); P.money = 9000; assert.equal(a.g.bomb.request(0), ''); a.g.match.end = a.g.time + .5; go(hub, cs, 1); assert.equal(a.g.match.rs, 1); put(a.g, ...OPEN); put(b.g, OPEN[0], OPEN[1] - 300); go(hub, cs, .4);
  a.g.me.gun.mag[0] = 9; assert.ok(a.g.drops.throwAway(a.g.me)); assert.equal(P.primary, -1); go(hub, cs, .5); assert.deepEqual(b.g.drops.list.map(d => [d.w, d.mag]), [[0, 9]], 'both see it'); const d = b.g.drops.list[0];
  put(b.g, d.x, d.z); go(hub, cs, 1); assert.deepEqual([b.g.me.gun.slots[0], b.g.me.gun.mag[0], Q.primary, a.g.drops.list.length, b.g.drops.list.length], [0, 9, 0, 0, 0]);
  // and back again, by the one who does not host
  assert.ok(b.g.drops.throwAway(b.g.me)); go(hub, cs, .5); assert.equal(Q.primary, -1); assert.equal(a.g.drops.list.length, 1); const k = a.g.drops.list[0]; put(b.g, OPEN[0], OPEN[1] - 500); put(a.g, k.x, k.z); go(hub, cs, 1); assert.equal(a.g.me.gun.slots[0], 0); assert.equal(P.primary, 0); a.g.stop(); b.g.stop();
});
test('both reach for the same gun: one gets it', async () => {
  const { hub, a, b, cs, R } = await pair(); a.g.match.end = a.g.time + .3; go(hub, cs, .8); R.purse('a1').primary = 2; put(a.g, ...OPEN); put(b.g, OPEN[0] + 200, OPEN[1]); go(hub, cs, .4); a.g.drops.put(a.g.me, 2, 5, 5, OPEN[0] + 100, 0, OPEN[1], 0); go(hub, cs, .3);
  put(a.g, OPEN[0] + 82, OPEN[1]); put(b.g, OPEN[0] + 118, OPEN[1]); go(hub, cs, 1); assert.equal([a, b].filter(c => c.g.me.gun.slots[0] === 2).length, 1); assert.equal(a.g.drops.list.length, 0); assert.equal(['a1', 'b-two'].filter(i => R.purse(i).primary === 2).length, 1); a.g.stop(); b.g.stop();
});
test('forged drops and requests get nothing', async () => {
  const { hub, a, b, cs, R } = await pair(); a.g.match.end = a.g.time + .3; go(hub, cs, .8); put(a.g, ...OPEN); put(b.g, OPEN[0] - 900, 0); go(hub, cs, .4); a.g.drops.clear();
  for (const ev of [[6, 'b-two', 2, 5, 30, 0, 0, 0, 0], [6, 'a1', 5, 1, 1, 0, 0, 0, 0], [6, 'b-two', 'x', NaN, null, 1e99, 0, 0, 0], [6, 'b-two', -1], [8, 'a1', 2, 5, 5], [7, 'a1', 1], [7, 'b-two', null]]) b.g.push(ev, 1); go(hub, cs, .5); assert.equal(a.g.drops.list.length, 0, 'nobody drops what they never had'); assert.equal(a.g.me.gun.slots[0], -1);
  R.purse('a1').primary = 1; a.g.drops.put(a.g.me, 1, 5, 5, ...[OPEN[0], 0, OPEN[1] + 90], 0); b.g.push([7, 'b-two', a.g.drops.list[0].id], 1); go(hub, cs, .5); assert.equal(a.g.drops.list.length, 1, 'too far away');
  for (const d of [null, 5, [null], [[1]], [[1, 9, 0, 0, 0, 0, 0, 0, 'x']], [[NaN, 1]], [['1', '2']]]) b.g.drops.adopt(d); assert.equal(b.g.drops.list.length, 0); a.g.stop(); b.g.stop();
});
test('a bot with a pistol goes and gets the rifle it can see', async () => {
  const { g, run } = await solo({ gameMode: 'bomb', bots: 1 }); g.match.end = g.time + .2; run(.4); const e = g.list.find(q => q.kind === 'bot'), p = g.bomb.rules.purse(e.id); p.primary = -1; e.gun.release(e.gun.slots[0], true); assert.ok(g.match.rs === 1); Object.assign(e.body, { x: OPEN[0], y: 0, z: OPEN[1], vx: 0, vz: 0 }); e.x = OPEN[0]; e.y = 0; e.z = OPEN[1]; put(g, -1300, 0);
  g.bomb.rules.purse('me').primary = 0; g.drops.put(g.me, 0, 30, 90, OPEN[0] - 250, 0, OPEN[1], 0); assert.ok(g.drops.fetch(e), 'it wants it'); for (let i = 0; i < 12 && e.gun.slots[0] < 0; i++) run(.5); assert.equal(e.gun.slots[0], 0); assert.equal(p.primary, 0); run(1); assert.equal(e.gun.cur, 0, 'and uses it'); g.stop();
});
test('elimination: the gun you hold when you survive is yours in the next round; the dead, and whoever chose anew, get the loadout', async () => {
  const { g, run } = await solo({ gameMode: 'elim', bots: 1 }), me = g.me, next = () => { g.match.rs = 2; g.match.end = g.time; run(.1); assert.equal(g.match.rs, 0); assert.ok(me.alive); };
  const find = w => { g.drops.list.push({ id: ++g.drops.last, w, mag: 3, res: 9, x: me.x, y: me.y, z: me.z, yaw: 0, by: 'x', at: g.time - 5 }); g.drops.grant(me, g.drops.last); };
  find(2); find(4); assert.deepEqual([...me.gun.slots].slice(0, 2), [2, 4]); next(); assert.deepEqual([...me.gun.slots].slice(0, 2), [2, 4]); assert.equal(me.gun.mag[2], 5, 'with fresh rounds'); next(); assert.equal(me.gun.slots[0], 2, 'and the round after');
  g.drops.throwAway(me); next(); assert.equal(me.gun.slots[0], 0, 'nobody starts without a rifle'); find(2); g.sitOut(me); next(); assert.deepEqual([...me.gun.slots].slice(0, 2), [0, 5], 'the dead start over');
  find(2); me.spawnedAt = -99; g.match.rs = 1; g.match.end = g.time + 50; g.setLoadout({ primary: 3, secondary: 5 }); assert.equal(me.gun.slots[0], 2, 'not in the middle of a round'); next(); assert.equal(me.gun.slots[0], 3); g.stop();
});
test('bomb defusal: a guest who survives keeps the gun he picked up', async () => {
  const { hub, a, b, cs, R } = await pair(), h = a.g, m = b.g.me, wait = s => go(hub, cs, s); h.match.end = h.time; wait(.5); m.pitch = -.6; assert.equal(m.gun.slots[0], -1);
  h.drops.list.push({ id: ++h.drops.last, w: 2, mag: 5, res: 30, x: Math.round(m.x), y: Math.round(m.y), z: Math.round(m.z), yaw: 0, by: 'x', at: h.time - 5 }); wait(1.5); assert.equal(m.gun.slots[0], 2); assert.equal(R.purse(m.id).primary, 2);
  h.match.rs = 2; h.match.end = h.time; wait(1); assert.equal(b.g.match.round, 2); assert.ok(m.alive); assert.deepEqual([m.gun.slots[0], R.purse(m.id).primary], [2, 2]); a.g.stop(); b.g.stop();
});
test('the new guns: dropped, swapped and carried like the others, each in its own hand', async () => {
  const { g, run } = await solo(); for (const w of GUN_IDS) {
    const slot = slotOf(w); g.grant(w); g.me.gun.select(w); assert.deepEqual([g.me.gun.slots[slot], g.me.gun.cur], [w, w]); put(g, ...OPEN); run(.1); g.me.gun.mag[w] = 3; g.drops.list.length = 0; if (slot) { const [m, r] = g.me.gun.release(w); g.drops.fall(g.me, w, m, r, 48); } else assert.equal(g.drops.throwAway(g.me), true, WEAPONS[w].name); const d = g.drops.list[0]; assert.deepEqual([d.w, d.mag], [w, 3]);
    run(1); put(g, d.x, d.z); run(.1); if (g.me.gun.slots[slot] !== w) { g.drops.use(g.me); run(.2); } assert.equal(g.me.gun.slots[slot], w, 'back: ' + WEAPONS[w].name); assert.equal(g.me.gun.mag[w], 3);
  } g.stop();
});
test('one shell, one wound: pellets into the same man make one message, and both screens saw the same shot', async () => {
  const { hub, a, b, cs } = await pair({ gameMode: 'ffa' }), foe = a.g.ents.get(b.g.me.id), shots = [], sent = [], n = W.NOVA; for (const c of cs) { put(c.g, ...OPEN); c.g.me.protect = false; } put(b.g, OPEN[0], OPEN[1] - 120); go(hub, cs, .5); for (const c of cs) { c.g.me.protect = false; for (const e of c.g.list) e.protect = false; }
  const cast = b.g.cast.bind(b.g), push = a.g.push.bind(a.g); b.g.cast = (e, w, y, p, real) => { shots.push([w, y, p]); return cast(e, w, y, p, real); }; a.g.push = (e, t) => { sent.push(e); return push(e, t); }; let mine = null; const own = a.g.cast.bind(a.g); a.g.cast = (e, w, y, p, real) => { mine = [w, y + 0, p + 0]; return own(e, w, y, p, real); };
  a.g.grant(n); foe.protect = false; foe.x = foe.rx = OPEN[0]; foe.y = foe.ry = 0; foe.z = foe.rz = OPEN[1] - 120; foe.alive = true; a.g.fire(a.g.me, n, Math.atan2(-(foe.x - a.g.me.x), -(foe.z - a.g.me.z)), -.06); assert.deepEqual(sent.map(e => e[0]), [0, 1], 'the shot and one hit');
  const hit = sent[1]; assert.ok(hit[2] === b.g.me.id && hit[5] === n && hit[3] > 60, 'most of the shell: ' + hit[3]); go(hub, cs, .5); if (shots.length) assert.deepEqual(shots[0], mine, 'same angles, so the same pellets'); a.g.stop(); b.g.stop();
});
