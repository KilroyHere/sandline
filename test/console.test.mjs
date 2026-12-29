// The console against a real match, without a page.
import test from 'node:test'; import assert from 'node:assert/strict';
globalThis.document ??= { hidden: false }; const { Game } = await import('../public/js/game.js'); const { createCommands, parse } = await import('../public/js/console.js');
const { World, MOVE } = await import('../public/js/physics.js'); const { loadMap } = await import('../public/js/maps/index.js'); const THREE = await import('../public/js/vendor/three.module.min.js');
const town = await loadMap('town'); const world = new World(town.build(), town), noop = new Proxy(() => {}, { get: () => noop, apply: () => undefined });
const rig = async (gameMode = 'ffa', o = {}) => {
  const settings = { fov: 90, sens: 2, showFps: false, quality: 'auto', crosshair: { size: 6, color: '#ffffff' } }, put = [], ui = new Proxy({ settings, set(k, v) { put.push([k, v]); const [a, b] = k.split('.'); if (b) settings[a][b] = v; else settings[a] = v; } }, { get: (t, k) => t[k] ?? (() => {}) });
  const view = Object.assign(Object.create(noop), { light: { sun: 1, r: 0, g: 0, b: 0 }, setVisible() {}, equip() {}, muzzleWorld(c, v) { v.set(0, 0, 0); }, ejectWorld() {}, setTeam() {}, fire() {}, reload() {}, cancelReload() {}, melee() {}, throwNade() {} });
  const g = new Game({ R: { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), actorMaterial: new THREE.MeshBasicMaterial(), sampleLight() {}, setFov() {}, fx: noop, blobs: noop }, A: noop, ui, world, view }); const c = createCommands({ game: () => g, ui, leave: () => g.stop() });
  if (o.menu !== true) await g.start({ net: null, code: 'x', name: 'Me', gameMode, bots: 3, difficulty: 1, loadout: { primary: 0, secondary: 5 }, ...o });
  return { g, put, run: s => c.run(s), c, secs: s => { for (let i = 0; i < s * 60; i++) g.frame(1 / 60); }, bots: () => g.list.filter(e => e.kind === 'bot') };
};
const ok = L => { assert.ok(!L.some(l => l.bad), JSON.stringify(L)); return L; }, bad = L => assert.ok(L.length && L.every(l => l.bad), JSON.stringify(L));

test('lines split at ; and spaces, quotes hold together', () => { assert.deepEqual(parse('god 1; say "a ; b"  c;;'), [['god', '1'], ['say', 'a ; b', 'c']]); assert.deepEqual(parse('  '), []); });
test('nonsense is answered, never thrown', async () => {
  const { run, c, g } = await rig(); for (const n of c.names()) if (n !== 'disconnect') for (const a of ['', ' x', ' -1', ' 1e9', ' NaN', ' __proto__', ' constructor', ' "" ""']) assert.doesNotThrow(() => run(n + a), n + a);
  assert.match(run('nocl')[0].t, /noclip/); bad(run('__proto__')); bad(run('constructor')); bad(run('give constructor')); assert.ok(run('help').length > 35); assert.ok([g.me.x, MOVE.gravity, g.cheats.speed].every(Number.isFinite)); g.stop(); assert.equal(MOVE.gravity, 800);
});
test('settings work in the menu, match commands wait for a match', async () => {
  const { run, put } = await rig('ffa', { menu: true }); ok(run('sensitivity 1.5; cl_showfps 1; cl_crosshaircolor red; cl_crosshairsize 3')); assert.deepEqual(put, [['sens', 1.5], ['showFps', true], ['crosshair.color', '#ff4b1e'], ['crosshair.size', 3]]); assert.equal(run('sensitivity')[0].t, 'sensitivity is 1.5');
  for (const s of ['god', 'status', 'kill', 'say hi', 'sensitivity fast', 'quality ultra', 'cl_showfps maybe']) bad(run(s)); assert.equal(put.length, 4);
});
test('no cheat works with other people around', async () => {
  const { g, run, c, secs } = await rig(), names = c.names().filter(n => /Practice only/.test(run('help ' + n)[0].t)); assert.ok(names.length >= 14, names.join()); g.offline = false; const hp = g.me.hp, before = JSON.stringify([g.cheats, g.match.bots, g.match.diff, MOVE.gravity, [...g.me.gun.slots]]);
  for (const n of names) for (const a of ['', ' 1', ' awp', ' 1 1 1']) bad(run(n + a)); assert.equal(JSON.stringify([g.cheats, g.match.bots, g.match.diff, MOVE.gravity, [...g.me.gun.slots]]), before); assert.equal(g.me.hp, hp); g.offline = true; g.stop();
});
test('god, kill, infinite ammo, and a straight start afterwards', async () => {
  const { g, run, secs } = await rig(); ok(run('bot_stop 1; god 1; sv_infinite_ammo 1; sv_gravity 300; host_timescale .5')); g.me.protect = false; g.damage(g.me, null, 500, 0, 0); assert.equal(g.me.hp, 100); g.me.cmd.fire = true; const at = g.me.gun; secs(4); assert.equal(at.mag[0], 30); assert.equal(at.reloading, 0); g.me.cmd.fire = false;
  ok(run('god 0')); g.me.protect = false; g.damage(g.me, null, 40, 1, 0); assert.ok(g.me.hp < 100); ok(run('kill')); assert.ok(!g.me.alive); assert.equal(g.me.deaths, 1); assert.equal(g.me.kills, 0); bad(run('noclip')); ok(run('respawn')); assert.ok(g.me.alive);
  await g.start({ net: null, code: 'x', name: 'Me', gameMode: 'ffa', bots: 1, difficulty: 1, loadout: { primary: 0, secondary: 5 } }); assert.deepEqual(g.cheats, { god: false, noclip: false, ammo: 0, stop: false, speed: 1 }); assert.equal(MOVE.gravity, 800); g.stop();
});
test('noclip goes through walls and always lands somewhere sound', async () => {
  const { g, run, secs } = await rig(); ok(run('bot_kick; noclip')); const me = g.me, stuck = () => world.trace(me.body.x, me.body.y + 37, me.body.z, me.body.x, me.body.y + 37, me.body.z, 15, 35, 15).startSolid;
  for (let i = 0; i < 12; i++) { me.yaw = i * 2.1; me.pitch = i % 3 * .3 - .3; me.cmd.f = 1; const x = me.x, z = me.z; secs(1.5 + i % 4); assert.ok(Math.hypot(me.x - x, me.z - z) > 600); me.cmd.f = 0; ok(run('noclip 0')); assert.ok(!stuck(), 'not in a wall'); secs(4); assert.ok(me.alive && me.ground && !stuck() && me.y > -100, `on the floor ${me.x} ${me.y} ${me.z}`); ok(run('noclip 1')); } g.stop();
});
test('bots: add, kick, freeze, difficulty', async () => {
  const { g, run, secs, bots } = await rig(); ok(run('bot_add 2')); assert.equal(bots().length, 5); ok(run('bot_add 50')); assert.equal(bots().length, 9); ok(run('bot_kick 6')); assert.equal(bots().length, 3); ok(run('bot_difficulty expert')); assert.ok(bots().every(e => e.brain.level === 3)); secs(3);
  ok(run('bot_stop 1')); secs(1); const at = bots().map(e => [e.x, e.z, e.life, e.alive]); secs(2); bots().forEach((e, i) => assert.ok(e.life !== at[i][2] || !at[i][3] || Math.hypot(e.x - at[i][0], e.z - at[i][1]) < 1)); // coming back to life is no walk ok(run('bot_stop 0')); secs(3); assert.ok(bots().some((e, i) => Math.hypot(e.x - at[i][0], e.z - at[i][1]) > 50)); ok(run('bot_kick')); assert.equal(bots().length, 0); ok(run('restart')); assert.equal(bots().length, 0, 'stays that way'); g.stop();
});
test('bomb defusal: guns and gear given are owned, sides can be chosen', async () => {
  const { g, run, secs, bots } = await rig('bomb'); assert.equal(g.me.team, 2); ok(run('money 9000; give awp; give deagle; give vesthelm; give smoke')); const p = g.bomb.rules.purse('me'); assert.deepEqual([p.money, p.primary, p.secondary, p.helmet, p.armor, p.nades >> 2 & 1], [9000, 2, 4, true, 100, 1]); secs(1); assert.deepEqual([g.me.gun.slots[0], g.me.gun.slots[1], g.me.gun.mag[2], g.me.gun.mag[9]], [2, 4, 5, 1]);
  const count = () => [1, 2].map(t => g.list.filter(e => e.team === t).length); assert.deepEqual(count(), [2, 2]); ok(run('jointeam defend')); assert.equal(g.me.team, 1); assert.deepEqual(count(), [2, 2]); assert.equal(g.match.round, 1); assert.ok(g.me.x > 1000, 'starts in the east'); bad(run('jointeam spectators')); g.stop();
});
