// The match must not depend on how often the screen refreshes. Bots think every other tick, and at 120 Hz and up a frame
// can be drawn before a new bot has had its first one: it was once drawn at NaN, fired from there, and stopped the engine.
import test from 'node:test'; import assert from 'node:assert/strict';
globalThis.document ??= { hidden: false }; const { Game } = await import('../public/js/game.js');
const { World } = await import('../public/js/physics.js'); const { loadMap } = await import('../public/js/maps/index.js'); const { createSim } = await import('../public/js/sim.js'); const { ViewModel } = await import('../public/js/models.js');
const THREE = await import('../public/js/vendor/three.module.min.js');
const town = await loadMap('town'); const world = new World(town.build(), town), material = new THREE.MeshBasicMaterial(), noop = new Proxy(() => {}, { get: () => noop, apply: () => undefined });
const R = { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(74, 1.6, 2, 9000), actorMaterial: material, lanterns: { mesh: new THREE.Object3D(), glow: null }, sampleLight: (x, y, z, o) => Object.assign(o, { sun: 1, r: .4, g: .4, b: .4 }), setFov() {}, fx: noop };
const ui = new Proxy({}, { get: (t, k) => (k === 'settings' ? { fov: 90 } : () => {}) });

for (const hz of [60, 120, 144, 240]) test(`bots are somewhere, and the engine survives, at ${hz} Hz`, async () => {
  const g = new Game({ R, A: noop, ui, world, view: new ViewModel(new THREE.Scene(), material, 66) }), v = new THREE.Vector3(); g.setSim(await createSim({ R, brushes: world.brushes, map: town })); assert.ok(g.sim);
  await g.start({ net: null, name: 'T', gameMode: 'ffa', bots: 9, difficulty: 2, loadout: { primary: 0, secondary: 4 } });
  for (let i = 0; i < hz * 15; i++) {
    g.frame(1 / hz); assert.ok(g.sim, `engine lost after ${g.time.toFixed(2)} s: ${g.fault}`);
    for (const e of g.list) if (e.kind === 'bot') { assert.ok(Number.isFinite(e.rx + e.ry + e.rz), `${e.name} drawn nowhere in frame ${i}`); if (e.alive) { e.model.muzzleWorld(v); assert.ok(Number.isFinite(v.x + v.y + v.z), `${e.name} aims from nowhere in frame ${i}`); } }
  }
  g.stop();
});
