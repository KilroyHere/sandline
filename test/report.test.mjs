// Where the flash of your own gun hangs, and the account of a fight you lost.
import test from 'node:test'; import assert from 'node:assert/strict';
globalThis.document ??= { hidden: false }; const { Game } = await import('../public/js/game.js'); const { World } = await import('../public/js/physics.js'); const town = await (await import('../public/js/maps/index.js')).loadMap('town'); const THREE = await import('../public/js/vendor/three.module.min.js');
const world = new World(town.build(), town), noop = new Proxy(() => {}, { get: () => noop, apply: () => undefined });
async function match(gameMode = 'ffa', bots = 2) {
  const seen = { deaths: [], at: null }, ui = new Proxy({ settings: { fov: 90, crosshair: {} }, death: d => { if (d) seen.deaths.push(d); } }, { get: (t, k) => t[k] ?? (() => {}) });
  const view = new Proxy({ light: {}, muzzleWorld(c, v) { v.set(0, 0, -30).applyMatrix4(c.matrixWorld); } }, { get: (t, k) => t[k] ?? (() => {}) }), fx = new Proxy({ muzzle: (...a) => { seen.at = a; } }, { get: (t, k) => t[k] ?? noop });
  const g = new Game({ R: { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), actorMaterial: new THREE.MeshBasicMaterial(), sampleLight() {}, setFov() {}, fx, blobs: noop }, A: noop, ui, world, view });
  await g.start({ net: null, code: 'x', name: 'Me', gameMode, bots, difficulty: 0, loadout: { primary: 0, secondary: 5 } }); g.cheats.stop = true; for (let i = 0; i < 200; i++) g.frame(1 / 60); return { g, seen };
}
test('in a flick the flash is at the muzzle, not where the gun was a picture ago', async () => {
  const { g, seen } = await match(), me = g.me; me.yaw += 2; me.gun.next = 0; me.gun.shoot(me.body, .1); const [x, , z] = seen.at, d = Math.hypot(x - g.cam.x, z - g.cam.z); assert.ok(d > 25 && d < 35, `${d}`);
  const off = Math.acos(Math.min(1, (-Math.sin(me.yaw) * (x - g.cam.x) - Math.cos(me.yaw) * (z - g.cam.z)) / d)); assert.ok(off < .05, `${off} rad beside the barrel`); g.stop();
});
test('the account of a fight counts what was really lost, on both sides, and starts afresh with a new life', async () => {
  const { g, seen } = await match(), me = g.me, [a, b] = g.list.filter(e => e.kind === 'bot'); for (const e of g.list) { e.protect = false; e.protectUntil = 0; e.hp = 100; e.armor = 0; e.alive = true; }
  g.dealt(me, a, 30, 1, 0); g.dealt(me, a, 20, 1, 0); g.dealt(a, me, 40, 1, 0); g.dealt(b, me, 500, 1, 2); const f = Object.fromEntries(seen.deaths.at(-1).fight.map(([n, ...r]) => [n, r]));
  assert.deepEqual(f[a.name], [50, 2, 40, 1]); assert.deepEqual(f[b.name], [0, 0, 60, 1]); g.spawn(me); assert.equal(g.fight.size, 0); g.stop();
});
test('the round names who made the difference, and the next one counts from nothing', async () => {
  const { g } = await match('elim', 5), me = g.me, foes = g.list.filter(e => e.team && e.team !== me.team); assert.ok(foes.length >= 2); g.match.rs = 1;
  for (const e of foes.slice(0, 2)) { e.protect = false; e.protectUntil = 0; assert.equal(g.hero(me.team), '', 'one alone is no news'); g.damage(e, me, 500, 1, 0); }
  assert.equal(g.hero(me.team), '. You took out 2'); assert.equal(g.hero(3 - me.team), ''); assert.equal(g.hero(0), ''); g.newRound(); assert.equal(g.hero(me.team), ''); g.stop();
});
