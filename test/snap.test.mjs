// What comes back from a hit must come back at once: the lens, the sound and the body. Looks and sound only.
import test from 'node:test'; import assert from 'node:assert/strict';
globalThis.document ??= { hidden: false }; const { Game } = await import('../public/js/game.js'); const { World } = await import('../public/js/physics.js'); const town = await (await import('../public/js/maps/index.js')).loadMap('town'); const THREE = await import('../public/js/vendor/three.module.min.js');
const { PlayerModel } = await import('../public/js/models.js');
const world = new World(town.build(), town), noop = new Proxy(() => {}, { get: () => noop, apply: () => undefined });
test('the eye stays at the lens long enough to see the hit, while the rules drop the scope at once', async () => {
  const fov = [], heard = [], ui = new Proxy({ settings: { fov: 90, crosshair: {} } }, { get: (t, k) => t[k] ?? (() => {}) }), A = new Proxy({ play: (n, o) => heard.push([n, o]) }, { get: (t, k) => t[k] ?? (() => {}) });
  const view = new Proxy({ light: {}, muzzleWorld(c, v) { v.set(0, 0, 0); } }, { get: (t, k) => t[k] ?? (() => {}) });
  const g = new Game({ R: { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), actorMaterial: new THREE.MeshBasicMaterial(), sampleLight() {}, setFov: f => fov.push(f), fx: noop, blobs: noop }, A, ui, world, view });
  await g.start({ net: null, code: 'x', name: 'Me', gameMode: 'ffa', bots: 1, difficulty: 0, loadout: { primary: 2, secondary: 5 } });
  const me = g.me, bot = g.list.find(e => e.kind === 'bot'); g.cheats.stop = true; for (let i = 0; i < 120; i++) g.frame(1 / 60);
  me.gun.next = 0; me.gun.scope = 1; me.gun.on.scope(1); const near = fov.at(-1), wide = 2 * Math.atan(.75) * 180 / Math.PI; assert.ok(near < 40);
  bot.protect = false; bot.alive = true; bot.hp = 100; bot.armor = 0; Object.assign(bot.body, { x: me.x, y: me.y, z: me.z - 200 }); bot.x = me.x; bot.y = me.y; bot.z = me.z - 200; g.syncModel(bot); bot.model.root.updateMatrixWorld(true);
  me.gun.shoot(me.body, 1.45); assert.equal(me.scoped, false, 'the rules'); assert.equal(me.gun.scope, 0); assert.ok(g.lens, 'the eye');
  let held = 0, done = 0, last = near; for (let i = 1; i <= 60; i++) { g.unscope(1 / 240); if (g.lens) held = i / 240; const f = fov.at(-1); assert.ok(f >= last - 1e-6, 'one smooth way out'); last = f; if (!done && Math.abs(f - wide) < .01) done = i / 240; }
  assert.ok(held > .05 && held < .1, `held ${held}`); assert.ok(done > .1 && done < .18, `done ${done}`); g.stop();
});
test('a struck man reacts within three frames, harder to a heavier round', () => {
  const go = power => { const m = new PlayerModel(new THREE.MeshBasicMaterial()), s = { x: 0, y: 0, z: 0, yaw: Math.PI, pitch: 0, vx: 0, vz: 0, ground: true, duckAmt: 0, alive: true }, v = new THREE.Vector3(); m.setWeapon(0); m.reset(); for (let i = 0; i < 480; i++) m.update(1 / 240, s);
    const z = () => { m.root.updateMatrixWorld(true); return m.bones.head.getWorldPosition(v).z; }, z0 = z(); let far = 0, at = 0; m.hit(1, 0, -1, power); for (let i = 1; i < 60; i++) { m.update(1 / 240, s); const d = z0 - z(); if (d > far) { far = d; at = i / 240; } } return [far, at]; };
  const [a, ta] = go(.9), [b, tb] = go(2.1); assert.ok(ta <= .05 && tb <= .05, `${ta} ${tb}`); assert.ok(b > a * 1.7, `${a} ${b}`);
});
const { stepLength } = await import('../public/js/models/anim.js');
test('a run looks like one: stride of a real runner, highest in the air, hips with the leg and shoulders against it, planted feet stay put', () => {
  const v = 215, m = new PlayerModel(new THREE.MeshBasicMaterial()), s = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: -v, ground: true, duckAmt: 0, alive: true, stride: 0 }, L = []; m.setWeapon(0); m.reset(); let was = null, slip = 0, path = 0, off = 0;
  for (let i = 0; i < 720; i++) {
    s.z -= v / 120; path += v / 120; s.stride = path / stepLength(v) % 1; m.update(1 / 120, s); if (i < 360) continue; const b = m.bones, z = n => s.z - b[n].position.z, l = m.legs.find(l => l.side < 0), r = m.legs.find(l => l.side > 0);
    L.push({ y: b.pelvis.position.y, air: !l.down && !r.down, lead: z('footL') - z('footR'), hip: z('thighL') - z('thighR'), sh: z('upperArmL') - z('upperArmR') }); const f = b.footL.position; if (l.down && was) slip = Math.max(slip, Math.hypot(f.x - was[0], f.z - was[1]) * 120); was = l.down ? [f.x, f.z] : null; let e = s.stride - m.phase * 2 % 1; off = Math.max(off, Math.abs(e - Math.round(e)));
  }
  const mean = (k, q = L) => q.reduce((a, l) => a + l[k], 0) / q.length, dot = (a, b) => L.reduce((n, l) => n + (l[a] - mean(a)) * (l[b] - mean(b)), 0), air = L.filter(l => l.air), rate = v / stepLength(v) / 2;
  assert.ok(rate > 1.4 && rate < 1.7, `${rate} strides a second`); assert.ok(air.length > L.length * .25, 'a flight phase'); assert.ok(mean('y', air) > mean('y', L.filter(l => !l.air)) + 1, 'highest in the air'); assert.ok(dot('lead', 'hip') > 0, 'hips'); assert.ok(dot('lead', 'sh') < 0, 'shoulders'); assert.ok(slip < 45, `slip ${slip}`); assert.ok(off < .06, `feet and footsteps ${off} apart`);
});
