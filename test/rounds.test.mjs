// Bomb defusal: the rules alone, then whole matches, then several clients over a lossy network.
import test from 'node:test'; import assert from 'node:assert/strict';
globalThis.document ??= { hidden: false }; const { Game } = await import('../public/js/game.js');
const { Rounds, B, T, WHY, START, CAP, HALF, VEST, HELMET, KIT, ATT, DEF, bombDamage, packGear, shopping, siteAt, SHOP, BOUNTY } = await import('../public/js/rounds.js');
const { World } = await import('../public/js/physics.js'); const THREE = await import('../public/js/vendor/three.module.min.js');
const { loadMap } = await import('../public/js/maps/index.js'), town = await loadMap('town'), SITES = town.sites; const { WEAPONS, W, GUN_IDS, isPrimary, isPistol } = await import('../public/js/weapons.js');
const DT = 1 / 128, A = SITES[0], man = (id, team, x = 0, z = 0) => ({ id, team, alive: true, x, y: 0, z, ground: true, use: false });
// Two against two, bomb with a1, everybody on site A.
const setup = () => { const R = new Rounds(SITES), L = [man('a1', ATT, A.x, A.z), man('a2', ATT), man('d1', DEF, A.x + 30, A.z), man('d2', DEF, 1300, 0)]; for (const e of L) R.purse(e.id); R.give('a1'); return { R, L, a1: L[0], a2: L[1], d1: L[2], d2: L[3] }; };
const run = (R, L, s, left = 100) => { let w = 0; for (let i = 0; i < Math.round(s / DT) && !w; i++) w = R.tick(DT, L, left - i * DT); return w; };
const plant = s => { s.a1.use = true; run(s.R, s.L, T.plant + .05); s.a1.use = false; assert.equal(s.R.bomb.state, B.planted); return s; };

test('a round ends by elimination, on time, by the bomb or by a defuse', () => {
  let s = setup(); s.d1.alive = s.d2.alive = false; assert.equal(run(s.R, s.L, 1), ATT); assert.equal(s.R.why, WHY.kills);
  s = setup(); s.a1.alive = s.a2.alive = false; assert.equal(run(s.R, s.L, 1), DEF); assert.equal(s.R.why, WHY.kills);
  s = setup(); assert.equal(run(s.R, s.L, 3, 2), DEF); assert.equal(s.R.why, WHY.time);
  s = plant(setup()); assert.equal(run(s.R, s.L, 41, 40), ATT); assert.equal(s.R.why, WHY.bomb); assert.equal(s.R.bomb.state, B.exploded);
  s = plant(setup()); s.d1.use = true; assert.equal(run(s.R, s.L, T.defuse - .1, 40), 0); assert.equal(run(s.R, s.L, .2, 30), DEF); assert.equal(s.R.why, WHY.defuse); assert.equal(s.R.bomb.state, B.defused);
  s = plant(setup()); s.a1.alive = s.a2.alive = false; assert.equal(run(s.R, s.L, 5, 40), 0, 'dead attackers can still win by the bomb'); assert.equal(run(s.R, s.L, 2, 1), ATT);
  s = plant(setup()); s.d1.alive = s.d2.alive = false; assert.equal(run(s.R, s.L, 1, 40), ATT); assert.equal(s.R.why, WHY.kills);
  s = plant(setup()); s.R.purse('d1').kit = true; s.d1.use = true; assert.equal(run(s.R, s.L, T.kit + .05, 40), DEF, 'half the time with a kit');
  const R = new Rounds(SITES), only = [man('a1', ATT)]; assert.equal(run(R, only, 1, .5), 0, 'nobody to play against');
});
test('planting takes three seconds in one place, inside a site, by the carrier', () => {
  let s = setup(); s.a1.use = true; run(s.R, s.L, 2.9); assert.equal(s.R.bomb.state, B.carried); s.a1.use = false; run(s.R, s.L, .1); assert.equal(s.R.bomb.progress, 0, 'letting go starts over');
  s = setup(); s.a1.use = true; for (let i = 0; i < 6 / DT; i++) { s.a1.x = A.x0 + 20 + i * DT * 50; s.R.tick(DT, s.L, 90); } assert.equal(s.R.bomb.state, B.carried, 'not on the move');
  for (const f of [e => { e.x = 0; e.z = 0; }, e => { e.ground = false; }, e => { e.y = 64; }]) { s = setup(); f(s.a1); s.a1.use = true; run(s.R, s.L, 5); assert.equal(s.R.bomb.state, B.carried); }
  s = setup(); s.a2.x = A.x; s.a2.z = A.z; s.a2.use = s.d1.use = true; run(s.R, s.L, 5); assert.equal(s.R.bomb.state, B.carried, 'only the carrier');
  for (const q of SITES) assert.equal(SITES[siteAt(SITES, q.x, 0, q.z)], q);
});
test('defusing needs a defender, alive, close, still holding on', () => {
  for (const f of [e => { e.x += 200; }, e => { e.alive = false; }, e => { e.y = 200; }, e => { e.team = ATT; }]) { const s = plant(setup()); f(s.d1); s.d1.use = true; run(s.R, s.L, 12, 40); assert.equal(s.R.bomb.state, B.planted); }
  const s = plant(setup()); s.d1.use = true; run(s.R, s.L, 8, 40); s.d1.use = false; run(s.R, s.L, .1, 32); s.d1.use = true; assert.equal(run(s.R, s.L, 8, 31), 0, 'starts over'); s.d2.x = s.R.bomb.x; s.d2.z = s.R.bomb.z; s.d2.use = true; assert.equal(s.R.bomb.actor, 'd1', 'one at a time');
  const w = plant(setup()); w.d1.use = true; for (let i = 0; i < 12 / DT; i++) w.R.tick(DT, w.L, 40, null, () => false); assert.equal(w.R.bomb.state, B.planted, 'not through a wall');
});
test('the bomb falls with its carrier and is picked up by attackers only', () => {
  const s = setup(); run(s.R, s.L, .1); s.a1.alive = false; run(s.R, s.L, .1); const b = s.R.bomb; assert.equal(b.state, B.dropped); assert.ok(Math.hypot(b.x - s.a1.x, b.z - s.a1.z) < 1);
  s.d1.x = b.x; s.d1.z = b.z; run(s.R, s.L, .1); assert.equal(b.state, B.dropped); s.a2.x = b.x + 20; s.a2.z = b.z; run(s.R, s.L, .1); assert.equal(b.carrier, 'a2'); s.L.splice(1, 1); run(s.R, s.L, .1); assert.equal(b.state, B.dropped, 'also when he leaves the match');
});
test('money: wins, a growing loss bonus, plants, kills once each, a ceiling', () => {
  const { R, L } = setup(), m = id => R.purse(id).money; assert.equal(m('a1'), START); const L2 = L.map(e => ({ ...e, alive: false }));
  const lost = []; for (let i = 0; i < 5; i++) { const q = m('d1'); R.settle(ATT, WHY.kills, L2); lost.push(m('d1') - q); } assert.deepEqual(lost, [1900, 2400, 2900, 3400, 3400]); assert.equal(m('a1'), CAP, 'never more than the ceiling');
  R.purse('d1').money = 0; const q = m('d1'); R.settle(DEF, WHY.kills, L2); assert.equal(m('d1') - q, 3250); const p = m('d1'); R.settle(ATT, WHY.kills, L2); assert.equal(m('d1') - p, 2900, 'one win takes one step off');
  for (let i = 0; i < 9; i++) R.settle(ATT, WHY.bomb, L2); assert.equal(m('a1'), CAP);
  const s = plant(setup()), n = id => s.R.purse(id).money; assert.equal(n('a1'), START + 300); s.d1.use = true; run(s.R, s.L, 11, 40); s.R.settle(DEF, WHY.defuse, s.L); assert.equal(n('a2'), START + 1900 + 800, 'a lost plant still pays'); assert.equal(n('d1'), START + 3500 + 300); assert.equal(n('d2'), START + 3500);
  const t = setup(); t.a2.alive = false; t.R.settle(DEF, WHY.time, t.L); assert.equal(t.R.purse('a1').money, START, 'hiding from the clock pays nothing'); assert.equal(t.R.purse('a2').money, START + 1900);
  const k = setup().R; for (let i = 0; i < 3; i++) k.kill('d1', 'a1', 3, 1); assert.equal(k.purse('a1').money, START + 600); k.kill('d1', 'a1', 2, 2); assert.equal(k.purse('a1').money, START + 700); k.kill('d2', 'd2', 7, 1); assert.equal(k.purse('d2').money, START);
});
test('the shop: prices, sides, no buying twice, no money no goods', () => {
  const R = new Rounds(SITES), p = R.purse('x'); assert.equal(R.buy('x', 0, true), 'money'); p.money = 16000;
  assert.equal(R.buy('x', 1, true), 'side'); assert.equal(R.buy('x', 0, false), 'side'); assert.equal(R.buy('x', KIT, true), 'side'); for (const bad of [5, 6, -1, 99, NaN, null, 'AK', {}, undefined]) assert.equal(R.buy('x', bad, true), 'item'); assert.equal(p.money, 16000);
  assert.equal(R.buy('x', 0, true), ''); assert.equal(p.money, 13300); assert.equal(R.buy('x', 0, true), 'have'); assert.equal(R.buy('x', VEST, true), ''); assert.equal(R.price('x', HELMET, true), 350, 'only the helmet is missing'); assert.equal(R.buy('x', HELMET, true), ''); assert.equal(R.buy('x', HELMET, true), 'have');
  for (const n of [7, 8, 9]) { assert.equal(R.buy('x', n, true), ''); assert.equal(R.buy('x', n, true), 'have'); } assert.equal(p.money, 13300 - 1000 - 800); assert.ok(R.price('x', 2, true) === 4750);
});
test('gear: the living keep what is left, the dead start bare, half time starts over', () => {
  const R = new Rounds(SITES), give = id => Object.assign(R.purse(id), { primary: 0, helmet: true, kit: true, armor: 100, nades: 7, money: 5000 }); give('a'); give('b'); give('gone');
  R.next([{ id: 'a', alive: true, armor: 41.6, left: 2 }, { id: 'b', alive: false, armor: 90, left: 7 }], 3); const a = R.purse('a'), b = R.purse('b');
  assert.deepEqual([a.primary, a.armor, a.helmet, a.kit, a.nades], [0, 42, true, true, 2]); assert.deepEqual([b.primary, b.armor, b.helmet, b.kit, b.nades, b.money], [-1, 0, false, false, 0, 5000]); assert.ok(!R.purses.has('gone'));
  R.next([{ id: 'a', alive: true, armor: 1e9, left: 255 }], 4); assert.deepEqual([a.armor, a.nades], [42, 2], 'a claim cannot add anything'); R.next([{ id: 'a', alive: true, armor: 9, left: 7 }], HALF + 1); assert.deepEqual([R.purse('a').money, R.purse('a').primary], [START, -1]);
});
test('a copy of the rules survives the wire, garbage does not break it', () => {
  const s = plant(setup()); s.R.purse('a1').primary = 2; s.R.purse('d1').armor = 77; s.d1.use = true; run(s.R, s.L, 4, 30); const c = new Rounds(SITES); c.adopt(...JSON.parse(JSON.stringify([s.R.pack(), s.R.packPurses(s.L)])));
  for (const e of s.L) assert.deepEqual([c.purse(e.id).money, packGear(c.purse(e.id))], [s.R.purse(e.id).money, packGear(s.R.purse(e.id))]); assert.ok(Math.abs(c.bomb.progress - 4) < .05); assert.equal(run(c, s.L, 6.1, 26), DEF, 'the next host finishes the defuse');
  for (const bad of [null, 5, [], [1e99, NaN, 'x', {}, [], 7, 'q'], [[], ['x'], [5, 5, 5], ['a', 'b', 'c'], ['__proto__', 1e99, -1], null]]) { assert.doesNotThrow(() => c.adopt(bad, bad)); const b = c.bomb; assert.ok([b.x, b.y, b.z, b.progress].every(Number.isFinite) && b.state >= 0 && b.state <= 5 && typeof b.carrier === 'string'); for (const p of c.purses.values()) assert.ok(p.money >= 0 && p.money <= CAP && (p.primary === -1 || isPrimary(p.primary)) && isPistol(p.secondary) && p.armor <= 100); }
});
test('every gun has a price, survives the wire and pays for a kill; the cheap attacker guns are for attackers', () => {
  for (const w of GUN_IDS.filter(w => w !== 5)) {
    const side = SHOP.find(s => s.id === w)?.side, R = new Rounds(SITES), p = R.purse('a'); assert.ok(SHOP.find(s => s.id === w).price > 0, WEAPONS[w].name); p.money = CAP; p.armor = 100; p.helmet = p.kit = true; p.nades = 7;
    if (side) assert.equal(R.buy('a', w, side !== 1), 'side'); assert.equal(R.buy('a', w, side !== 2), ''); assert.equal(R.buy('a', w, side !== 2), 'have');
    const C = new Rounds(SITES); C.adopt(...JSON.parse(JSON.stringify([R.pack(), R.packPurses([{ id: 'a' }])]))); const q = C.purse('a'); for (const k of ['primary', 'secondary', 'armor', 'helmet', 'kit', 'nades']) assert.equal(q[k], p[k], WEAPONS[w].name + ' ' + k); assert.equal(q[isPrimary(w) ? 'primary' : 'secondary'], w);
  }
  assert.equal(BOUNTY[W.NOVA], 900); const got = new Set(); for (const attacking of [true, false]) for (let m = 800; m < 6000; m += 150) for (let roll = 0; roll < 1; roll += .05) { const p = new Rounds(SITES).purse('b'); p.money = m; for (const i of shopping(p, { attacking, last: false, awp: true, roll, level: 1 })) got.add(i); }
  for (const w of GUN_IDS) if (w !== 5 && w !== W.NOVA) assert.ok(got.has(w), 'bots never buy the ' + WEAPONS[w].name); // the Nova is for people: bots made nothing of it
});
test('bots shop within their means and for their side', () => {
  for (const attacking of [true, false]) for (let m = 0; m <= CAP; m += 450) for (const roll of [.1, .4, .6, .9]) for (const last of [true, false]) { const R = new Rounds(SITES), p = R.purse('b'); p.money = m; for (const i of shopping(p, { attacking, last, awp: true, roll, level: 1 })) assert.equal(R.buy('b', i, attacking), '', `${i} for ${m}`); if (m >= 6000) assert.ok(p.primary >= 0 && p.armor === 100, 'rich and unarmed'); }
  assert.ok(bombDamage(100) > 400 && bombDamage(1100) === 0);
});

// ---------------------------------------------------------------- in the game
const world = new World(town.build(), town), noop = new Proxy(() => {}, { get: (t, k) => (k === 'settings' ? { fov: 90 } : noop), apply: () => undefined });
class Hub { constructor() { this.c = []; this.q = []; this.max = 0; } send(from, o) { const s = JSON.stringify(o); assert.ok(s.length <= 4000, 'size ' + s.length); this.max = Math.max(this.max, s.length); for (const n of this.c) if (n !== from && Math.random() > .03) this.q.push([n, from.id, s]); } pump() { const q = this.q; this.q = []; for (const [n, id, s] of q) if (this.c.includes(n) && this.c.some(x => x.id === id)) n.onState(id, JSON.parse(s), performance.now()); } }
const client = (hub, id) => { const net = { kind: 'ws', id, ping: 30, onState() {}, onLeave() {}, async join() { hub.c.push(net); }, leave() { hub.c = hub.c.filter(x => x !== net); for (const o of hub.c) o.onLeave(id); }, send(o) { hub.send(net, o); } };
  const ui = new Proxy({}, { get: (t, k) => (k === 'settings' ? { fov: 90 } : () => {}) }), g = new Game({ R: { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), actorMaterial: new THREE.MeshBasicMaterial(), sampleLight() {}, setFov() {}, fx: noop, blobs: noop }, A: noop, ui, world, view: Object.assign(Object.create(noop), { light: { sun: 1, r: 0, g: 0, b: 0 }, setVisible() {}, equip() {}, muzzleWorld(c, v) { v.set(0, 0, 0); }, ejectWorld() {}, setTeam() {}, fire() {}, reload() {}, cancelReload() {}, melee() {}, throwNade() {} }) }); return { g, net }; };
const join = async (hub, cs, c, name, x = {}) => { let done = null; c.g.start({ net: c.net, code: 'x', name, gameMode: 'bomb', bots: 0, difficulty: 1, loadout: { primary: 0, secondary: 5 }, ...x }).then(v => { done = v; }); while (done === null) { await new Promise(r => setTimeout(r, 15)); for (const o of cs) if (o !== c && o.g.active && o.g.me.life) o.g.sendState(); hub.pump(); } assert.equal(done, true); c.g.n = 0; };
const go = (hub, cs, s, stop) => { for (let i = 0; i < s * 128 && !stop?.(); i++) { for (const c of cs) if (c.g.active) c.g.tick(++c.g.n); if (i % 5 === 0) { for (const c of cs) if (c.g.active) c.g.sendState(); hub.pump(); } } };
const put = (g, x, z) => { const b = g.me.body; b.x = x; b.y = 0; b.z = z; b.vx = b.vy = b.vz = 0; b.ground = true; };
const pair = async (x = {}) => { const hub = new Hub(), a = client(hub, 'a1'), b = client(hub, 'b-two'), cs = [a, b]; await join(hub, cs, a, 'Ann', x); await join(hub, cs, b, 'Bo'); go(hub, cs, .3); assert.deepEqual([a.g.host, b.g.host, a.g.me.team, b.g.me.team], [true, false, ATT, DEF]); return { hub, a, b, cs, R: a.g.bomb.rules }; };

test('two clients: buying through the host, plant, defuse, money and gear on both screens', async () => {
  const { hub, a, b, cs, R } = await pair(); a.g.match.end = a.g.time + 5; go(hub, cs, .2); assert.equal(b.g.match.mode, 3); assert.equal(b.g.bomb.rules.purse('b-two').money, START); assert.equal(b.g.me.gun.slots[0], -1, 'a pistol to begin with');
  assert.equal(b.g.bomb.request(KIT), ''); go(hub, cs, .4); assert.equal(R.purse('b-two').money, START - 400); assert.equal(b.g.bomb.rules.purse('b-two').money, START - 400); assert.equal(b.g.me.kit, true); assert.equal(b.g.bomb.request(KIT), 'have'); assert.equal(b.g.bomb.request(1), 'money');
  // what a forged request gets
  for (const i of [1, 0, KIT, 'x', null, 1e9, -3]) b.g.askBuy(i); b.g.push([5, 'a1', VEST], 1); go(hub, cs, .5); assert.equal(R.purse('b-two').money, START - 400); assert.equal(R.purse('a1').armor, 0, 'nobody shops for somebody else');
  go(hub, cs, 6, () => a.g.match.rs === 1); go(hub, cs, .3); assert.equal(b.g.match.rs, 1); b.g.askBuy(VEST); go(hub, cs, .5); assert.equal(R.purse('b-two').armor, 0, 'the shop is closed');
  assert.equal(R.bomb.carrier, 'a1'); put(b.g, 1300, 0); put(a.g, A.x, A.z); b.g.me.use = true; go(hub, cs, .2); a.g.me.cmd.use = true; a.g.me.cmd.f = 1; go(hub, cs, 3.4); assert.equal(R.bomb.state, B.planted); assert.ok(Math.hypot(a.g.me.x - A.x, a.g.me.z - A.z) < 5, 'planting holds you in place'); a.g.me.cmd.use = false; a.g.me.cmd.f = 0;
  assert.equal(b.g.bomb.rules.bomb.state, B.planted); assert.ok(Math.abs(b.g.match.left - a.g.match.left) < .3 && a.g.match.left > 38); put(b.g, R.bomb.x + 300, R.bomb.z); b.g.me.cmd.use = true; go(hub, cs, .5); assert.equal(R.bomb.actor, '', 'too far away');
  put(b.g, R.bomb.x + 40, R.bomb.z); go(hub, cs, 2); assert.equal(R.bomb.actor, 'b-two'); go(hub, cs, 4.5, () => R.bomb.state === B.defused); go(hub, cs, .2); assert.equal(R.bomb.state, B.defused); assert.deepEqual([a.g.match.sa, a.g.match.sb, b.g.match.sa], [1, 0, 1]); go(hub, cs, .3); assert.equal(b.g.bomb.rules.purse('b-two').money, START - 400 + 3500 + 300);
  b.g.me.cmd.use = false; go(hub, cs, 6); assert.equal(b.g.match.round, 2); assert.ok(b.g.me.kit && a.g.me.alive, 'the survivor keeps his kit'); a.g.stop(); b.g.stop();
});
test('the host leaves with the bomb ticking: the next one lets it go off, and it kills who is near', async () => {
  const { hub, a, b, cs, R } = await pair({ bots: 5 }), c = client(hub, 'c3'); cs.push(c); await join(hub, cs, c, 'Cy'); a.g.match.end = a.g.time; go(hub, cs, .5); assert.equal(a.g.match.rs, 1);
  for (const e of a.g.list) if (e.kind === 'bot') { e.body.x = -1440; e.body.z = 600 - 64 * +e.id[1]; e.brain.think = () => ({ f: 0, s: 0, yaw: 0, pitch: 0 }); }
  R.give('a1'); put(a.g, A.x, A.z); a.g.me.cmd.use = true; go(hub, cs, 3.5); assert.equal(R.bomb.state, B.planted); go(hub, cs, .3); const left = a.g.match.left, money = R.purse('c3').money, x = b.g.bomb.rules.bomb.x;
  a.g.stop(); cs.shift(); for (let i = 0; i < 4 && !b.g.host; i++) b.g.upkeep(); go(hub, cs, .3); assert.equal(b.g.host, true); assert.equal(c.g.host, false); const Q = b.g.bomb.rules; assert.equal(Q.bomb.state, B.planted); assert.equal(Q.bomb.x, x); assert.ok(Math.abs(b.g.match.left - left) < 1, 'same fuse'); assert.equal(Q.purse('c3').money, money);
  assert.ok(b.g.list.some(e => e.kind === 'bot')); for (const e of b.g.list) if (e.kind === 'bot') e.brain.think = () => ({ f: 0, s: 0, yaw: 0, pitch: 0 }); put(b.g, x + 80, Q.bomb.z); put(c.g, 1430, 1000); b.g.match.end = b.g.time + 1; go(hub, cs, 1.6);
  assert.equal(Q.bomb.state, B.exploded); assert.equal(b.g.me.alive, false); assert.equal(c.g.me.alive, true); assert.equal(c.g.match.sb, 1); go(hub, cs, 7); assert.equal(c.g.match.round, 2); assert.ok(b.g.me.alive); b.g.stop(); c.g.stop();
});
test('the host blinks: the role goes away and comes back, the bots live on', async () => {
  const { hub, a, b, cs } = await pair({ bots: 7 }); a.g.match.end = a.g.time; go(hub, cs, 1); const bots = g => g.list.filter(e => /bot/.test(e.kind) && e.alive).map(e => e.id).sort().join(); const were = bots(a.g); assert.ok(were.length > 10);
  document.hidden = true; a.g.elect(); document.hidden = false; assert.equal(a.g.host, false); a.g.elect(); assert.equal(a.g.host, true); assert.equal(bots(a.g), were); go(hub, cs, .5); assert.equal(bots(b.g), were); assert.equal(a.g.match.rs, 1);
  document.hidden = true; a.g.elect(); for (let i = 0; i < 8; i++) { a.g.sendState(); hub.pump(); } document.hidden = false; b.g.elect(); /* sent often, as in play: the hub loses some */ assert.equal(b.g.host, true); go(hub, [b], .3); for (const q of cs) q.g.stop();
});
test('joining mid-round: see the bomb, wait, play the next round', async () => {
  const { hub, a, b, cs, R } = await pair(); a.g.match.end = a.g.time; go(hub, cs, .3); put(b.g, 1300, 0); put(a.g, A.x, A.z); a.g.me.cmd.use = true; go(hub, cs, 3.5); a.g.me.cmd.use = false; assert.equal(R.bomb.state, B.planted);
  const c = client(hub, 'c3'); cs.push(c); await join(hub, cs, c, 'Cy'); go(hub, cs, .5); assert.equal(c.g.me.alive, false); assert.equal(c.g.bomb.rules.bomb.state, B.planted); assert.equal(R.purse('c3').money, START); a.g.match.end = a.g.time; go(hub, cs, 7); assert.equal(c.g.match.round, 2); assert.equal(c.g.me.alive, true); for (const q of cs) q.g.stop();
});
test('hostile hosts and peers cannot break a client, ten bots fit in a message', async () => {
  const { hub, a, b, cs } = await pair({ bots: 9 }), g = b.g, o0 = { n: 'Ann', j: 1, t: 1e9, s: [0, 0, 0, 0, 0, 17, 0, 100, 0, 0, 1, 1, 100], b: [], e: [] }; a.g.match.end = a.g.time + 6; go(hub, cs, 40, () => a.g.match.rs === 2); const m = [a.g.match.id, 3, 7, 50, 0, 9, 1, 1, 1, 0, 0];
  let t = performance.now() + 1; for (const [k, q] of [[null, null], ['x', 5], [[9, 1e99, NaN, null, {}, [], 'x', 77], [['b0', NaN, NaN], [[], 1, 1], null]], [[3, 0, 0, 0, '__proto__', 'nobody', 1e9, 5], []], [[1, 0, 0, 0, 'ghost'], Array(500).fill(['zz', 1, 1])]]) { assert.doesNotThrow(() => { g.net.onState('a1', { ...o0, t: ++t, m, k, q, b: [['b0', 'Bot', ...o0.s]] }, t); for (let i = 0; i < 40; i++) g.tick(++g.n); }); assert.ok(Number.isFinite(g.me.x) && g.bomb.rules.purses.size <= 40); }
  const M = a.g.match; for (const w of [[1, 5], [1, 5, 'b-two'], [1, 5, 'b-two', {}], [1, 5, 'b-two', [2]]]) assert.doesNotThrow(() => a.g.net.onState('b-two', { ...o0, n: 'Bo', j: b.g.join, t: ++t, e: [w.map((v, i) => (i ? v : 1e6 + t))], m: [M.id, 3, 1, 0, 1], k: [5, 0, 0, 0], q: [['b-two', 16000, 0]] }, t));
  a.g.tick(++a.g.n); assert.ok(a.g.bomb.rules.purse('b-two').money < 9000 && a.g.bomb.rules.bomb.state !== B.exploded, 'only the host is listened to'); console.log(`  largest message ${hub.max} B`); a.g.stop(); b.g.stop();
});
test('blue defends and orange attacks, all match long: no defender ever holds or plants the bomb, and every screen says so', async () => {
  const { hub, a, b, cs, R } = await pair({ bots: 4 }), look = g => g.bomb.hud({}, g.R.camera, 1, 1); let swapped = 0;
  for (let round = 1; round <= HALF + 2; round++) {
    a.g.match.end = Math.min(a.g.match.end, a.g.time + .5); go(hub, cs, 3, () => a.g.match.rs === 1 && b.g.match.rs === 1); go(hub, cs, .2);
    assert.equal(a.g.match.round, round); assert.deepEqual([a.g.me.team, b.g.me.team], round > HALF ? [DEF, ATT] : [ATT, DEF], `round ${round}`);
    for (const { g } of cs) {
      const h = look(g), orange = g.me.team === ATT; assert.equal(h.attacking, orange); assert.match(h.duty, orange ? /Plant|Protect/ : /Stop/); assert.equal(g.me.body.x < 0, orange, 'orange starts in the west');
      for (const e of g.list) if (e.team === DEF) assert.ok(!R.canPlant(e) && R.bomb.carrier !== e.id);
    }
    const d = round > HALF ? a : b; put(d.g, A.x, A.z); d.g.me.cmd.use = true; go(hub, cs, 3.5, () => a.g.match.rs !== 1); d.g.me.cmd.use = false; assert.ok(R.planter !== d.g.me.id && R.bomb.actor !== d.g.me.id && look(d.g).hint !== 1, 'a defender holds E on the site for nothing');
    const was = [a.g.match.sa, a.g.match.sb]; for (const e of a.g.list) if (e.owned && e.alive && e.team === DEF) a.g.damage(e, null, 999, 1, 7, 0, 0, 1); if (b.g.me.team === DEF) b.g.damage(b.g.me, null, 999, 1, 7, 0, 0, 1);
    go(hub, cs, 2, () => a.g.match.rs === 2); assert.deepEqual([a.g.match.sa, a.g.match.sb], [was[0], was[1] + 1], `round ${round}`); go(hub, cs, 7, () => a.g.match.round > round && b.g.match.round > round);
    if (round === HALF) { assert.deepEqual([a.g.match.sa, a.g.match.sb], [HALF, 0], 'the score goes with the people'); swapped++; }
  }
  assert.equal(swapped, 1); a.g.stop(); b.g.stop();
});
test('the dead lie for less than fifteen seconds, and never into the next round', async () => {
  for (const gameMode of ['bomb', 'elim', 'ffa']) {
    const { g } = client(new Hub(), 'x'); await g.start({ net: null, name: 'x', gameMode, bots: 5, difficulty: 0, loadout: { primary: 0, secondary: 5 } }); g.n = 0; const step = (s, stop) => { for (let i = 0; i < s * 32 && !stop?.(); i++) { for (let k = 0; k < 4; k++) g.tick(++g.n); g.models(1 / 32, performance.now()); } };
    for (const e of g.list) if (e.brain) e.brain.think = () => ({ f: 0, s: 0, yaw: 0, pitch: 0 }); if (g.match.mode >= 2) { g.match.end = g.time; step(.2); } else step(4);
    const bot = g.list.find(e => e.brain && e.alive && e.team !== g.me.team || e.brain && !g.match.mode), body = bot.model; bot.protect = false; g.damage(bot, null, 999, 1, 7, 0, 0, 1); assert.equal(bot.alive, false);
    const lying = () => body.root.visible && (bot.model === body && !bot.alive || g.corpses.some(c => c.model === body)); bot.model.root.visible = true; g.inSight = () => true; step(5); assert.ok(lying(), `${gameMode}: lies there at first`); step(9.9); assert.ok(!lying(), `${gameMode}: gone by fifteen seconds`);
    if (g.match.mode >= 2) { const late = g.list.find(e => e.brain && e.alive); late.protect = false; g.damage(late, null, 999, 1, 7, 0, 0, 1); step(1); for (const e of g.list) if (e.brain && e.alive && e.team !== g.me.team) g.damage(e, null, 999, 1, 7, 0, 0, 1); const r = g.match.round; step(8, () => g.match.round > r); assert.equal(g.match.round, r + 1); g.models(1 / 60, performance.now()); assert.equal(g.corpses.length, 0, `${gameMode}: a clean street`); assert.ok(g.list.every(e => e.alive)); }
    g.stop();
  }
});
test('bots alone: they plant, defuse sometimes, and both sides win rounds', async () => {
  const sum = { rounds: 0, att: 0, plants: 0, defused: 0, boom: 0 }; let ms = 0, n = 0;
  for (let k = 0; k < 6; k++) {
    const { g } = client(new Hub(), 'x'); await g.start({ net: null, name: 'x', gameMode: 'bomb', bots: 8, difficulty: k % 4, loadout: { primary: 0, secondary: 5 } }); g.list.splice(g.list.indexOf(g.me), 1); g.me.alive = false; g.me.respawn = Infinity; g.n = 0; g.list.forEach((e, i) => { e.team = 1 + i % 2; g.spawn(e); }); let rs = 0, was = 0, sb = 0; const t0 = performance.now();
    for (let i = 0; i < 128 * 60 * 30 && !g.match.phase; i++) { g.tick(++g.n); n++; const m = g.match, b = g.bomb.rules.bomb; if (b.state !== was) { was = b.state; if (was === B.planted) sum.plants++; else if (was === B.defused) sum.defused++; else if (was === B.exploded) sum.boom++; } if (m.rs !== rs) { rs = m.rs; if (rs === 2) { sum.rounds++; if (m.sb > sb) sum.att++; } if (rs === 1) sb = m.sb; } }
    ms += performance.now() - t0; assert.equal(g.match.phase, 1, 'the match ends'); assert.ok(g.match.sa === 7 || g.match.sb === 7 || g.match.round === 12); g.stop();
  }
  console.log(`  ${sum.rounds} rounds: attackers won ${(sum.att / sum.rounds * 100).toFixed(0)}%, ${sum.plants} plants, ${sum.boom} explosions, ${sum.defused} defusals, tick ${(ms / n * 1000).toFixed(0)} us`);
  assert.ok(sum.att > sum.rounds * .3 && sum.att < sum.rounds * .85, 'one-sided'); assert.ok(sum.plants > sum.rounds * .15);
});
