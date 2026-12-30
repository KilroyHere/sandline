// Several full Game instances talk over a fake network with delay, jitter and loss.
import test from 'node:test'; import assert from 'node:assert/strict';
globalThis.document ??= { hidden: false }; const { Game } = await import('../public/js/game.js');
const { World } = await import('../public/js/physics.js'); const { loadMap } = await import('../public/js/maps/index.js'); const THREE = await import('../public/js/vendor/three.module.min.js');
const town = await loadMap('town'); const world = new World(town.build(), town), noop = new Proxy(() => {}, { get: (t, k) => (k === 'settings' ? { fov: 90 } : noop), apply: () => undefined });
class Hub { constructor() { this.c = []; this.q = []; } send(from, o) { const s = JSON.stringify(o); assert.ok(s.length <= 4096, 'size ' + s.length); this.max = Math.max(this.max || 0, s.length); for (const n of this.c) if (n !== from && Math.random() > .03) this.q.push([performance.now() + 20 + Math.random() * 40, n, from.id, s]); } pump() { const t = performance.now(); this.q = this.q.filter(([at, n, id, s]) => at > t || (this.c.includes(n) && this.c.some(x => x.id === id) && n.onState(id, JSON.parse(s), t), false)); } }
const client = (hub, id) => { const net = { kind: 'ws', id, ping: 30, onState() {}, onLeave() {}, async join() { hub.c.push(net); }, leave() { hub.c = hub.c.filter(x => x !== net); if (!net.silent) for (const o of hub.c) o.onLeave(id); }, send(o) { hub.send(net, o); } };
  const log = { kills: 0, marks: 0 }, ui = new Proxy({}, { get: (t, k) => (k === 'settings' ? { fov: 90 } : k === 'kill' ? () => log.kills++ : () => {}) });
  const g = new Game({ R: { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), actorMaterial: new THREE.MeshBasicMaterial(), sampleLight() {}, setFov() {}, fx: noop, blobs: noop }, A: noop, ui, world, view: Object.assign(Object.create(noop), { light: { sun: 1, r: 0, g: 0, b: 0 }, setVisible() {}, equip() {}, muzzleWorld(c, v) { v.set(0, 0, 0); }, ejectWorld() {}, setTeam() {}, fire() {}, reload() {}, cancelReload() {}, melee() {}, throwNade() {} }) }); return { g, net, log }; };
const opt = (c, name, x = {}) => ({ net: c.net, code: 'x', name, gameMode: 'ffa', bots: 3, difficulty: 1, loadout: { primary: 0, secondary: 4 }, ...x });
const spin = async (hub, cs, ms, each) => { const t = performance.now(); let l = t; while (performance.now() - t < ms) { await new Promise(r => setTimeout(r, 12)); const n = performance.now(), dt = (n - l) / 1000; l = n; for (const c of cs) if (c.g.active && c.g.match && c.g.me.life) { c.g.frame(dt); if (!(c.s > n)) { c.s = n + 30; c.g.sendState(); } } hub.pump(); each?.(); } };

test('three clients share one match: host, bots, damage, kills, migration', async () => {
  const hub = new Hub(), a = client(hub, 'zz'), b = client(hub, 'aa'), c = client(hub, 'mm');
  const go = async (x, n) => { const p = x.g.start(opt(x, n)); await spin(hub, [a, b, c], 1100); assert.equal(await p, true); };
  await go(a, 'Ann'); assert.equal(a.g.host, true); assert.equal(a.g.list.length, 4);
  await go(b, 'Bob'); await go(c, 'Cy'); await spin(hub, [a, b, c], 500);
  assert.deepEqual([a, b, c].map(x => x.g.host), [true, false, false], 'first player stays host'); assert.equal(new Set([a, b, c].map(x => x.g.match.id)).size, 1);
  for (const x of [a, b, c]) assert.deepEqual(x.g.list.map(e => e.id).sort(), ['aa', 'b0', 'mm', 'zz'], 'bots make room for humans');
  // positions agree
  for (const [x, y] of [[a, b], [b, c], [c, a]]) { const r = y.g.ents.get(x.net.id), m = x.g.me; if (m.alive) assert.ok(Math.hypot(r.x - m.x, r.z - m.z) < 80, 'position sync'); }
  // Bob shoots Cy until dead
  const cy = b.g.ents.get('mm'); c.g.me.protect = false; c.g.me.protectUntil = 0; await spin(hub, [a, b, c], 150); const k0 = b.g.me.kills, d0 = c.g.me.deaths;
  for (let i = 0; i < 4; i++) { cy.protect = false; b.g.dealt(b.g.me, cy, 36, 1, 0, 0, 0, -1); await spin(hub, [a, b, c], 120); c.g.me.protect = false; }
  await spin(hub, [a, b, c], 300); assert.equal(c.g.me.deaths, d0 + 1); assert.equal(b.g.me.kills, k0 + 1); assert.equal(a.g.ents.get('aa').kills, b.g.me.kills, 'score replicated'); assert.ok(a.log.kills > 0);
  await spin(hub, [a, b, c], 2700); assert.ok(c.g.me.alive, 'respawned');
  // host leaves: the next oldest takes over the bots and the clock
  const left = b.g.match.left; a.g.stop(); await spin(hub, [b, c], 600);
  assert.deepEqual([b.g.host, c.g.host], [true, false]); assert.equal(b.g.list.filter(e => e.kind === 'bot').length, 2); assert.ok(Math.abs(b.g.match.left - left) < 3); assert.equal(c.g.list.length, 4);
  const p0 = b.g.list.filter(e => e.kind === 'bot').map(e => [e.x, e.z]); await spin(hub, [b, c], 2500); assert.ok(b.g.list.filter(e => e.kind === 'bot').some((e, i) => !p0[i] || Math.hypot(e.x - p0[i][0], e.z - p0[i][1]) > 50), 'bots keep playing');
  b.g.stop(); c.g.stop();
});
test('a host that goes silent loses the role', async () => {
  const hub = new Hub(), a = client(hub, 'a1'), b = client(hub, 'b-two'); let p = a.g.start(opt(a, 'Ann')); await spin(hub, [a], 1100); await p; p = b.g.start(opt(b, 'Bo')); await spin(hub, [a, b], 1100); await p; assert.equal(b.g.host, false);
  await spin(hub, [b], 4000); b.g.upkeep(); assert.equal(b.g.host, true); assert.ok(b.g.list.some(e => e.kind === 'bot')); await spin(hub, [a, b], 400); a.g.upkeep(); b.g.upkeep(); assert.deepEqual([a.g.host, b.g.host], [true, false], 'one host again'); a.g.stop(); b.g.stop();
});
test('hostile or malformed peers cannot break a client', async () => {
  const hub = new Hub(), a = client(hub, 'a1'); const p = a.g.start(opt(a, 'Ann')); await spin(hub, [a], 1100); await p; const t = performance.now();
  for (const o of [{}, { s: 'x' }, { s: [] }, { s: Array(12).fill(NaN) }, { s: Array(12).fill(1e99), n: {}, e: [1, null, [1, 0], [2, 99], [3, 1, 'x', 'a1', 1e9, 1, 0, 0]], j: 'q', t: 'z' }, { s: Array(12).fill(0), j: 1, t: 5, m: ['a'], b: [['__proto__'], 5, ['b0']], e: [[9, 3, 'evil', 'x', NaN]] }]) assert.doesNotThrow(() => a.net.onState('evil', o, t));
  await spin(hub, [a], 200); for (const e of a.g.list) assert.ok(Number.isFinite(e.x), e.id); a.g.stop();
});
test('ten player worst case stays under the 4 KiB message limit and frame budget', async () => {
  const hub = new Hub(), a = client(hub, 'a1'), b = client(hub, 'b-second'); let p = a.g.start(opt(a, 'Ann', { bots: 9, difficulty: 3, gameMode: 'tdm' })); await spin(hub, [a], 1100); await p; p = b.g.start(opt(b, 'Bo', { bots: 9 })); await spin(hub, [a, b], 1100); await p;
  let n = 0, ms = 0; for (let i = 0; i < 128 * 30; i++) { const t = performance.now(); a.g.tick(++a.g.n); ms += performance.now() - t; n++; if (i % 4 === 0) { a.g.sendState(); hub.pump(); } }
  const kills = a.g.list.reduce((q, e) => q + e.kills, 0); console.log(`  30 s match: ${kills} kills, tick ${(ms / n * 1000).toFixed(0)} us, largest message ${hub.max} B`); assert.ok(kills > 0); assert.ok(ms / n < 1.5); a.g.stop(); b.g.stop();
});
test('a host whose tab is in the background still hits people where they are', async () => {
  const hub = new Hub(), a = client(hub, 'a1'), p = a.g.start(opt(a, 'Ann', { bots: 4 })); await spin(hub, [a], 1100); await p; const g = a.g; for (let i = 0; i < 20; i++) g.frame(1 / 60);
  assert.ok(g.list.every(e => !e.alive || e.kind === 'me' || e.hull), 'drawn bodies carry their pose'); for (let i = 0; i < 128 * 4; i++) g.tick(++g.n);
  for (const e of g.list) if (e.alive) { assert.ok(Math.hypot(e.rx - e.x, e.ry - e.y, e.rz - e.z) < 1, `${e.name} is hit ${Math.hypot(e.rx - e.x, e.rz - e.z).toFixed(0)} in from where he stands`); assert.ok(!e.hull); }
  g.frame(1 / 60); assert.ok(g.list.some(e => e.hull)); g.stop();
});
test('elimination: rounds are fought, won and synced', async () => {
  const hub = new Hub(), a = client(hub, 'a1'), b = client(hub, 'b-two'); let p = a.g.start(opt(a, 'Ann', { gameMode: 'elim', bots: 5 })); await spin(hub, [a], 1100); await p; p = b.g.start(opt(b, 'Bo')); await spin(hub, [a, b], 1100); await p; const run = (s, stop) => { for (let i = 0; i < s * 128 && !stop?.(); i++) { a.g.tick(++a.g.n | 0); b.g.tick(++b.g.n | 0); if (i % 5 === 0) { a.g.sendState(); b.g.sendState(); for (const q of hub.q) q[0] = 0; hub.pump(); } } };
  a.g.n = b.g.n = 0; assert.equal(a.g.match.mode, 2); assert.equal(b.g.match.mode, 2); const x0 = a.g.me.body.x; a.g.me.cmd.f = 1; run(2); assert.ok(Math.abs(a.g.me.body.x - x0) < 5, 'frozen at the start'); a.g.me.cmd.f = 0; run(6); assert.equal(b.g.match.rs, 1, 'round is live for both');
  for (const e of a.g.list) if (e.kind === 'bot' && e.team === 2) { e.protect = false; a.g.damage(e, a.g.me, 500, 1, 0, 0, 0, -1); } if (a.g.ents.get('b-two').team === 2) { b.g.me.protect = false; b.g.damage(b.g.me, b.g.ents.get('a1'), 500, 1, 0, 0, 0, -1); } run(.5); assert.equal(a.g.match.sa, 1); assert.equal(b.g.match.sa, 1, 'score synced'); assert.equal(b.g.me.alive, b.g.me.team === 1, 'no respawn in a round');
  run(5); assert.equal(b.g.match.round, 2); assert.ok(b.g.me.alive && a.g.me.alive, 'everyone back for round two'); a.g.stop(); b.g.stop();
});
test('sight test: open ground is seen, the far side of a building is not, corners err on the side of drawing', async () => {
  const hub = new Hub(), a = client(hub, 'a1'), p = a.g.start(opt(a, 'Ann')); await spin(hub, [a], 1100); await p; const g = a.g, W = g.world; let agree = 0, missed = 0, hidden = 0, n = 0; const rnd = (s => () => (s = s * 16807 % 2147483647) / 2147483647)(5);
  const { NAV } = town.baked; for (let i = 0; i < 6000; i++) { const u = NAV[rnd() * NAV.length | 0], v = NAV[rnd() * NAV.length | 0]; Object.assign(g.cam, { x: u[0], y: u[1] + 64, z: u[2] }); const m = {}, seen = g.inSight(m, v[0], v[1], v[2], 66, 1); let real = false; for (const h of [8, 25, 40, 55, 70]) for (const o of [-14, 0, 14]) real ||= W.clear(g.cam.x, g.cam.y, g.cam.z, v[0] + o, v[1] + h, v[2]) || W.clear(g.cam.x, g.cam.y, g.cam.z, v[0], v[1] + h, v[2] + o); n++; if (real && !seen) missed++; if (!seen) hidden++; }
  console.log(`  hidden ${(hidden / n * 100).toFixed(0)}%, visible but missed ${(missed / n * 100).toFixed(2)}%`); assert.ok(hidden / n > .3); assert.ok(missed / n < .01); g.stop();
});
test('a host whose page stops drawing hands the bots over, although it still sends', async () => {
  const hub = new Hub(), a = client(hub, 'a1'), b = client(hub, 'b-two'); let p = a.g.start(opt(a, 'Ann', { bots: 4 })); await spin(hub, [a], 1100); await p; p = b.g.start(opt(b, 'Bo')); await spin(hub, [a, b], 1100); await p; assert.equal(a.g.host, true);
  a.g.frame = () => {}; await spin(hub, [a, b], 2000); a.g.upkeep(); b.g.upkeep(); await spin(hub, [a, b], 300); assert.equal(a.g.host, false); assert.equal(b.g.host, true); assert.ok(b.g.list.filter(e => e.kind === 'bot').length >= 2, 'bots live on'); assert.equal(a.g.list.filter(e => e.kind === 'bot').length, 0); a.g.stop(); b.g.stop();
});
test('a physics engine that breaks mid-match costs neither damage, score nor sound', async () => {
  const hub = new Hub(), a = client(hub, 'a1'); await a.g.start({ ...opt(a, 'Ann', { bots: 5, difficulty: 3 }), net: null }); let calls = 0;
  const boom = () => { calls++; throw new Error('recursive use of an object'); }; a.g.setSim({ ragdoll: boom, release: boom, bullet: boom, blast: boom, dropGun: boom, dropMag: boom, shell: boom, players() {}, step() {}, reset() {}, cull() {}, dispose: boom });
  for (let i = 0; i < 60 * 60; i++) a.g.frame(1 / 60); assert.equal(a.g.sim, null); assert.equal(calls, 2, 'one failure, one attempt to dispose'); assert.ok(a.g.list.reduce((s, e) => s + e.kills, 0) >= 5, 'people still die and score'); a.g.stop();
});
test('a paused copy of the game neither runs the bots nor stands around unkillable', async () => {
  const hub = new Hub(), a = client(hub, 'a1'), b = client(hub, 'b-two'); let p = a.g.start(opt(a, 'Ann', { bots: 4 })); await spin(hub, [a], 1100); await p; p = b.g.start(opt(b, 'Bo')); await spin(hub, [a, b], 1100); await p;
  a.g.asleep = () => false; const f = a.g.frame; a.g.frame = () => {}; await spin(hub, [a, b], 5000); b.g.upkeep(); assert.equal(b.g.host, true, 'an old copy that does not know it is paused is passed over'); assert.equal(b.g.ents.has('a1'), false); assert.equal(b.g.list.filter(e => e.kind === 'bot').length, 4);
  a.g.frame = f; await spin(hub, [a, b], 1500); assert.equal(b.g.ents.has('a1'), true, 'and is back once it runs again'); a.g.stop(); b.g.stop();
});
test('watching: an onlooker takes no part, sees through living eyes, and leaves the rules alone', async () => {
  for (const mode of ['ffa', 'elim', 'bomb']) {
    const { g } = client(new Hub(), 'w'), held = []; g.view.equip = w => { g.view.weapon = w; }; assert.equal(await g.start({ ...opt({ net: null }, 'Me', { bots: 5, difficulty: 3, gameMode: mode }), watch: true }), true);
    assert.equal(g.list.length, 6); assert.ok(!g.list.includes(g.me) && g.rows().every(r => !r.me && r.bot), 'only bots play'); if (mode !== 'ffa') assert.deepEqual([1, 2].map(t => g.list.filter(e => e.team === t).length), [3, 3]);
    for (let i = 0; i < 60 * 60 || i < 60 * 300 && !held.includes('Fighting'); i++) { // a careful round can start slowly: at least a minute, and until there was a fight
      g.frame(1 / 60); const e = g.spec; if (i % 500 === 499) { const n = g.nextSpec(e), back = n && g.nextSpec(n, -1); assert.ok(!n || n.alive && (back === e || !e.alive || n === e)); g.spec = n || e; }
      assert.ok(Object.values(g.cam).every(Number.isFinite)); assert.ok(!g.me.alive && !g.list.includes(g.me));
      if (e?.alive && g.held === e && g.spec === e) { assert.equal(g.view.weapon, e.weapon, 'the gun in view is the gun in hand'); assert.ok(Math.hypot(g.cam.x - e.x, g.cam.z - e.z) < 12); held.push(g.doing(e)); }
    }
    assert.ok(held.length > 1500 && held.includes('Fighting'), `${mode}: ${held.length}`); for (let i = 0; i < 3600 && !g.list.some(e => e.kills > 0); i++) g.frame(1 / 60); // a careful bomb round can start slowly
    assert.ok(g.list.some(e => e.kills > 0)); g.stop(); assert.equal(g.watching, false);
  }
});
test('a player whose tab is hidden stays in the match, can be shot, and comes back', async () => {
  const hub = new Hub(), a = client(hub, 'a1'), b = client(hub, 'b-two'); let p = a.g.start(opt(a, 'Ann', { bots: 0 })); await spin(hub, [a], 1100); await p; p = b.g.start(opt(b, 'Bo')); await spin(hub, [a, b], 1100); await p;
  b.g.me.cmd.f = 1; let vanished = 0; const hide = ms => spin(hub, [a], ms, () => { b.g.idle(); if (b.g.asleep()) b.g.sendState(); if (!a.g.ents.has('b-two')) vanished++; });
  await hide(1500); const x = b.g.me.x, z = b.g.me.z; await hide(1500); assert.equal(vanished, 0, 'still there'); assert.ok(Math.hypot(b.g.me.x - x, b.g.me.z - z) < 5, 'let go of the keys'); assert.equal(a.g.host, true);
  const bo = a.g.ents.get('b-two'); assert.ok(bo.alive && !bo.protect); a.g.dealt(a.g.me, bo, 500, 1, 0, 0, 0, -1); await hide(700); assert.equal(b.g.me.deaths, 1, 'can be shot'); assert.equal(a.g.me.kills, 1); await hide(3000); assert.ok(b.g.me.alive && a.g.ents.get('b-two').alive, 'and respawns');
  await spin(hub, [a, b], 500); assert.equal(b.g.idleAt >= 0, true); assert.deepEqual([a.g.host, b.g.host], [true, false]); a.g.stop(); b.g.stop();
});
const ann = { gameMode: 'tdm', bots: 5, difficulty: 3 }, bo = { gameMode: 'ffa', bots: 1, difficulty: 0 }, rules = g => [g.match.mode, g.match.bots, g.match.diff];
test('settings belong to whoever made the match: a joiner takes them over with the host role', async () => {
  const hub = new Hub(), a = client(hub, 'a1'), b = client(hub, 'b-two'); let p = a.g.start(opt(a, 'Ann', ann)); await spin(hub, [a], 1100); await p; p = b.g.start(opt(b, 'Bo', bo)); await spin(hub, [a, b], 1100); await p; await spin(hub, [a, b], 200);
  assert.deepEqual(rules(b.g), [1, 5, 3], 'while the maker hosts'); a.g.stop(); await spin(hub, [b], 400); assert.equal(b.g.host, true); assert.deepEqual(rules(b.g), [1, 5, 3], 'after the maker left');
  b.g.newMatch(); assert.deepEqual(rules(b.g), [1, 5, 3], 'and in the next match'); b.g.stop();
});
test('settings survive a joiner who arrives while the maker has the tab hidden', async () => {
  const hub = new Hub(), a = client(hub, 'a1'), b = client(hub, 'b-two'), away = () => { a.g.idle(); if (a.g.asleep() && !(a.s > performance.now())) { a.s = performance.now() + 200; a.g.sendState(); } }; let p = a.g.start(opt(a, 'Ann', ann)); await spin(hub, [a], 1100); await p; const id = a.g.match.id; await spin(hub, [], 1300, away);
  p = b.g.start(opt(b, 'Bo', bo)); await spin(hub, [b], 1300, away); assert.equal(await p, true); await spin(hub, [b], 500, away);
  assert.deepEqual(rules(b.g), [1, 5, 3]); assert.equal(b.g.match.id, id, 'the same match'); assert.deepEqual([a.g.host, b.g.host], [false, true], 'whoever is looking hosts'); b.g.upkeep(); assert.equal(b.g.list.filter(e => e.kind === 'bot').length, 4);
  await spin(hub, [a, b], 600); assert.deepEqual(rules(a.g), [1, 5, 3], 'and when the maker returns'); assert.deepEqual([a.g.host, b.g.host], [true, false]); a.g.stop(); b.g.stop();
});
test('a death only a departed host knew of does not leave an enemy invisible for the rest of the round', async () => {
  const hub = new Hub(), a = client(hub, 'a1'), b = client(hub, 'b2'); await a.g.start(opt(a, 'Ann')); a.g.cheats.stop = true; const join = b.g.start(opt(b, 'Bo')); await spin(hub, [a], 1900); await join; await spin(hub, [a, b], 400);
  const t = b.g.list.find(e => e.kind === 'remotebot' && e.alive), life = t.life; assert.ok(t && a.g.ents.get(t.id).alive); b.g.onDie(t, b.g.me, 0, false); await spin(hub, [a, b], 300); assert.equal(t.alive, false, 'an old state does not raise the dead');
  await spin(hub, [a, b], 1300); assert.equal(t.alive, true); assert.equal(t.life, life); assert.equal(t.dead, 0); a.g.stop(); b.g.stop();
});
