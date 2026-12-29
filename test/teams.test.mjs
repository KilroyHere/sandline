// Sides stay playable while people come and go.
import test from 'node:test'; import assert from 'node:assert/strict';
globalThis.document ??= { hidden: false }; const { Game } = await import('../public/js/game.js'); const { MAX } = await import('../public/js/drops.js');
const { World } = await import('../public/js/physics.js'); const town = await (await import('../public/js/maps/index.js')).loadMap('town'); const THREE = await import('../public/js/vendor/three.module.min.js');
const world = new World(town.build(), town), noop = new Proxy(() => {}, { get: (t, k) => (k === 'settings' ? { fov: 90 } : noop), apply: () => undefined });
class Hub { constructor() { this.c = []; this.q = []; this.max = 0; } send(from, o) { const s = JSON.stringify(o); assert.ok(s.length <= 4000, 'size ' + s.length); this.max = Math.max(this.max, s.length); for (const n of this.c) if (n !== from && Math.random() > .03) this.q.push([n, from.id, s]); } pump() { const q = this.q; this.q = []; for (const [n, id, s] of q) if (this.c.includes(n) && this.c.some(x => x.id === id)) n.onState(id, JSON.parse(s), performance.now()); } }
const client = (hub, id) => { const net = { kind: 'ws', id, ping: 30, onState() {}, onLeave() {}, async join() { hub.c.push(net); }, leave() { hub.c = hub.c.filter(x => x !== net); for (const o of hub.c) o.onLeave(id); }, send(o) { hub.send(net, o); } };
  const ui = new Proxy({}, { get: (t, k) => (k === 'settings' ? { fov: 90 } : () => {}) }), g = new Game({ R: { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), actorMaterial: new THREE.MeshBasicMaterial(), sampleLight() {}, setFov() {}, fx: noop, blobs: noop }, A: noop, ui, world, view: Object.assign(Object.create(noop), { light: { sun: 1, r: 0, g: 0, b: 0 }, setVisible() {}, equip() {}, muzzleWorld(c, v) { v.set(0, 0, 0); }, ejectWorld() {}, setTeam() {}, fire() {}, reload() {}, cancelReload() {}, melee() {}, throwNade() {} }) }); return { g, net }; };
const join = async (hub, cs, c, name, x = {}) => { let done = null; c.g.start({ net: c.net, code: 'x', name, gameMode: 'bomb', bots: 0, difficulty: 1, loadout: { primary: 0, secondary: 5 }, ...x }).then(v => { done = v; }); while (done === null) { await new Promise(r => setTimeout(r, 15)); for (const o of cs) if (o !== c && o.g.active && o.g.me.life) o.g.sendState(); hub.pump(); } assert.equal(done, true); c.g.n = 0; };
let ahead = 0; const real = performance.now.bind(performance); performance.now = () => real() + ahead; // the clock runs with the game: messages of one second must not all carry the same time
const go = (hub, cs, s, stop) => { for (let i = 0; i < s * 128 && !stop?.(); i++) { ahead += 1000 / 128; for (const c of cs) if (c.g.active) c.g.tick(++c.g.n); if (i % 5 === 0) { for (const c of cs) if (c.g.active) c.g.sendState(); hub.pump(); } } };
const put = (g, x, z, yaw = 0) => { const b = g.me.body; b.x = x; b.y = 0; b.z = z; b.vx = b.vy = b.vz = 0; b.ground = true; g.me.yaw = yaw; g.me.x = x; g.me.y = 0; g.me.z = z; };
const pair = async (x = {}) => { const hub = new Hub(), a = client(hub, 'a1'), b = client(hub, 'b-two'), cs = [a, b]; await join(hub, cs, a, 'Ann', x); await join(hub, cs, b, 'Bo'); go(hub, cs, .3); return { hub, a, b, cs, R: a.g.bomb.rules }; };
const OPEN = [900, 800]; // site B: flat, open ground

const teams = c => c.g.list.map(e => e.team).sort().join('');
for (const mode of ['tdm', 'elim', 'bomb']) test(`${mode}: two people left on one side are split up, on both screens, and both can play`, async () => {
  const { hub, a, b, cs } = await pair({ gameMode: mode }); assert.equal(teams(a), '12'); b.g.me.team = a.g.me.team; if (mode === 'bomb') a.g.bomb.rules.bomb.carrier = ''; go(hub, cs, .1); // as after two others have left
  for (let i = 0; i < 4; i++) { go(hub, cs, 1); for (const c of cs) c.g.upkeep(); } assert.equal(teams(a), '12'); assert.equal(teams(b), '12'); assert.notEqual(a.g.me.team, b.g.me.team); assert.ok(a.g.me.alive && b.g.me.alive); assert.equal(a.g.ents.get('b-two').team, b.g.me.team); a.g.stop(); b.g.stop();
});
test('three against one is evened out between rounds, not in the middle of one, and bots go first', async () => {
  const { hub, a, cs } = await pair({ gameMode: 'elim', bots: 5 }), g = a.g; g.match.end = g.time; go(hub, cs, .2); assert.equal(g.match.rs, 1); const bots = g.list.filter(e => e.kind === 'bot'), mine = g.me.team; for (const e of bots) e.team = mine; g.upkeep(); assert.ok(bots.every(e => e.team === mine), 'the round goes on');
  g.match.rs = 2; g.match.end = g.time; go(hub, cs, .1); const n = [1, 2].map(t => g.list.filter(e => e.team === t).length); assert.ok(Math.abs(n[0] - n[1]) < 2, n.join(':')); assert.equal(g.me.team, mine, 'people stay'); for (const c of cs) c.g.stop();
});
test('only the host may send you to the other side', async () => {
  const { hub, a, b, cs } = await pair({ gameMode: 'tdm' }), t = a.g.me.team; b.g.push([9, 'a1', 3 - t], 1); go(hub, cs, .5); assert.equal(a.g.me.team, t); for (const v of [0, 3, -1, null, 'x', 1.5]) { a.g.push([9, 'b-two', v], 1); go(hub, cs, .2); assert.ok([1, 2].includes(b.g.me.team)); } a.g.stop(); b.g.stop();
});
