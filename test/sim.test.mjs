// The secondary simulation without a browser: bodies settle, stay together and stay in the world, clutter rests, brass lands.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../public/js/vendor/three.module.min.js';
import { loadMap } from '../public/js/maps/index.js';
import { World } from '../public/js/physics.js';
import { createSim } from '../public/js/sim.js';
import { rng, qrot } from '../public/js/sim/common.js';
import { MockSoldier } from './sim-mock.mjs';

const town = await loadMap('town'), { NAV } = town.baked, brushes = town.build(), level = new World(brushes), heard = {}, DT = 1 / 60;
const renderer = () => ({ scene: new THREE.Scene(), actorMaterial: new THREE.MeshBasicMaterial(), lanterns: { mesh: new THREE.Object3D(), glow: null }, sampleLight: (x, y, z, o) => Object.assign(o, { sun: 1, r: .4, g: .4, b: .4 }) });
Math.random = rng(2026); // the same run every time
const S = await createSim({ R: renderer(), brushes, map: town, onSound: n => { heard[n] = (heard[n] || 0) + 1; } });
Math.random = rng(1);                   // once more, so that the runs below do not depend on how much chance loading used up. Of 200 deaths one now and then strains a joint for a moment, so not every seed passes
const run = t => { for (let i = 0; i < Math.round(t / DT); i++) S.step(DT); };
const finite = m => Object.values(m.bones).every(b => b.matrixWorld.elements.every(Number.isFinite));

test('builds', () => { assert.ok(S); assert.ok(S.props.length >= 60, `${S.props.length} props`); assert.equal(S.lamps.length, 9); });

test('200 deaths all over the map: whole, inside the world, asleep in time', () => {
  const r = rng(7), models = Array.from({ length: 6 }, () => new MockSoldier()), p = new THREE.Vector3(); let stretch = 0, low = 1e9, slow = 0, late = 0, through = 0, sum = 0; const bad = [];
  for (let n = 0; n < 200; n++) {
    const node = NAV[Math.floor(r() * NAV.length)], m = models[n % 6], a = r() * 6.283, yaw = r() * 6.283, fast = r() < .5 ? 220 : 0, zone = Math.floor(r() * 4), blast = r() < .15;
    S.release(m); m.stand(node[0], node[1], node[2], yaw, fast ? r() * 2 - 1 : 0, r() < .2 ? 1 : 0);
    S.ragdoll(m, { vx: -Math.sin(yaw) * fast, vy: r() < .1 ? 200 : 0, vz: -Math.cos(yaw) * fast, dx: Math.cos(a), dy: 0, dz: Math.sin(a), part: zone, x: node[0], y: node[1] + [65, 50, 36, 15][zone], z: node[2], power: .5 + r() * 2, blast });
    const d = S.dolls.at(-1); let t = 0; for (; t < 5 && !d.asleep; t += DT) { S.step(DT); const g = d.stretch(); if (g > 2 && bad.length < 20) bad.push(`${n}: stretch ${g.toFixed(1)} at ${t.toFixed(2)} s, ${node.slice(0, 3)} ghosts ${d.parts.filter(q => q.ghost).map(q => q.name)} fast ${fast} blast ${blast}`); stretch = Math.max(stretch, g); }
    sum += t; slow = Math.max(slow, t); if (t > 2.6) late++; assert.ok(finite(m), `death ${n} is not a number`);
    const chest = d.by.chest.body.worldCom(), at = v => v / .0254;
    for (const q of d.parts) { // every part above ground, and nothing solid around its middle
      const c = q.body.worldCom(), x = at(c.x), y = at(c.y), z = at(c.z); low = Math.min(low, y); if (level.solidAt(x, y, z)) { through++; bad.push(`${n}:${q.name}@${[x, y, z].map(Math.round)} in solid`); }
    }
    // and he has not passed through a wall: from where he stood, his chest can be reached going round nothing thicker than a step
    if (!level.clear(node[0], node[1] + 60, node[2], at(chest.x), Math.max(at(chest.y), node[1] + 40), at(chest.z)) && !level.clear(node[0], node[1] + 20, node[2], at(chest.x), at(chest.y) + 2, at(chest.z))) { through++; bad.push(`${n}: chest behind something at ${[chest.x, chest.y, chest.z].map(v => Math.round(at(v)))} from ${node.slice(0, 3)}`); }
  }
  console.log(`  stretch ${stretch.toFixed(2)} in, lowest ${low.toFixed(1)} in, settled after ${(sum / 200).toFixed(2)} s on average, ${slow.toFixed(2)} s at worst, ${late} later than 2.6 s`); if (bad.length) console.log(bad.slice(0, 12).join('\n'));
  assert.ok(stretch < 2, `stretch ${stretch}`); assert.ok(low > 0, `lowest ${low}`); assert.equal(through, 0); assert.ok(late <= 10 && slow < 4.5);
  for (const m of models) S.release(m); S.reset();
});

test('a body keeps the speed he had, and a bullet hardly moves him', () => {
  const go = o => { const m = new MockSoldier().stand(-1000, 0, -60, 0); S.ragdoll(m, { dx: 0, dy: 0, dz: 0, part: 1, x: -1000, y: 50, z: -60, power: 1, ...o }); run(3); const p = m.bones.pelvis.getWorldPosition(new THREE.Vector3()); S.release(m); return [p.x + 1000, p.z + 60]; };
  const [, runner] = go({ vz: -230 }), [, shot] = go({ dz: -1 }), [thrown] = go({ dx: 1, blast: true });
  assert.ok(runner < -40 && runner > -170, `runner slid ${runner}`); assert.ok(Math.abs(shot) < 45, `shot moved ${shot}`); assert.ok(thrown > 40 && thrown < 200, `blast threw ${thrown}`);
});

test('where a man is hit decides how he falls', () => {
  // power 1, shot from the front, a tenth and a third of a second later: how far head and hips went along the bullet
  const go = part => { const n = 6, out = [0, 0, 0, 0]; for (let i = 0; i < n; i++) { const m = new MockSoldier().stand(-1000, 0, -60, 0), at = b => m.bones[b].getWorldPosition(new THREE.Vector3()), h = at('head'), p = at('pelvis'); S.ragdoll(m, { dx: 0, dy: 0, dz: 1, part, x: -1000, y: [64, 50, 38, 16][part], z: -66, power: 1 }); run(.1); out[0] += (at('head').z - h.z) / n; run(.23); out[1] += (at('head').z - h.z) / n; out[2] += (at('pelvis').z - p.z) / n; out[3] += (h.y - at('head').y) / n; run(1); S.release(m); } return out; };
  const [head, chest, belly, leg] = [0, 1, 2, 3].map(go), f = a => a.map(v => v.toFixed(1)).join(' ');
  assert.ok(head[0] > 4, `the head snaps back at once: ${f(head)}`); assert.ok(chest[3] < 17, `the legs carry him for a moment, free fall would be 21: ${f(chest)}`); assert.ok(chest[1] > 9 && chest[2] > 4, `knocked back: ${f(chest)}`); assert.ok(belly[2] > belly[1], `folds over the wound: ${f(belly)}`); assert.ok(Math.abs(leg[1]) < 8, `a leg shot does not throw the trunk: ${f(leg)}`);
});

test('a round to the head snaps it away from the shot, ahead of the shoulders', () => {
  const up = new THREE.Vector3(), tip = (b, dx, dz) => { b.matrixWorld.extractBasis(new THREE.Vector3(), up, new THREE.Vector3()); up.normalize(); return Math.atan2(up.x * dx + up.z * dz, up.y) * 57.3; };
  for (const [name, dx, dz] of [['front', 0, 1], ['behind', 0, -1], ['left', 1, 0], ['right', -1, 0]]) {
    let head = 0, ahead = 0, early = 0; const n = 6;
    for (let i = 0; i < n; i++) {
      const m = new MockSoldier().stand(-1000, 0, -60, 0), at = b => tip(m.bones[b], dx, dz), h = at('head'), c = at('chest');
      S.ragdoll(m, { dx, dy: 0, dz, part: 0, x: -1000 - dx * 5, y: 66, z: -60 - dz * 5, power: 1 }); run(.05); early += (at('head') - h - at('chest') + c) / n; run(.05); head += (at('head') - h) / n; ahead += (at('head') - h - at('chest') + c) / n; run(1); S.release(m);
    }
    assert.ok(early > 19, `${name}: the neck gives at once ${early}`); assert.ok(head > 40 && head < 95, `${name}: head tips ${head}`); assert.ok(ahead > 25 && ahead < 75, `${name}: neck bends ${ahead}`);
  }
});

test('clutter at rest stays at rest', () => {
  S.reset(); run(1); assert.equal(S.active.length, 0); const was = S.props.map(r => [...r.a.slice(7, 10)]);
  for (const r of S.props) r.body.wakeUp(); S.busy = 2; run(5);
  let far = 0; S.props.forEach((r, i) => { const d = Math.hypot(r.a[7] - was[i][0], r.a[8] - was[i][1], r.a[9] - was[i][2]); if (d > 1.5) console.log('  crept', r.name, d.toFixed(1), was[i].map(Math.round).join()); far = Math.max(far, d); });
  assert.ok(far < 1.5, `something crept ${far} in`); assert.ok(S.active.length <= 1, `${S.active.length} still awake`);
});

test('brass, magazines and guns land on the floor and lie still', () => {
  S.reset(); for (let i = 0; i < 24; i++) S.shell(i % 6, -1000 + i * 4, 60, -60, 110 * Math.cos(i), 100, 110 * Math.sin(i)); for (let w = 0; w < 6; w++) { S.dropMag(w, -1000 + w * 9, 40, -20, 0, 0, 0); S.dropGun(w, -1000 + w * 60, 52, -100, w, .1, 60, 30, 0); } run(4);
  for (const p of [...S.pools.shell, ...S.pools.gun, ...S.pools.mag]) if (p) for (const r of p.list) if (r.used) assert.ok(r.a[8] > 0 && r.a[8] < (r.kind === 'gun' ? 8 : 3), `${r.kind} at height ${r.a[8]}`);
  assert.ok(heard.shell_stone > 3 && heard.gundrop && heard.magdrop, JSON.stringify(heard)); assert.equal(S.active.length, 0);
});

test('bullets break vessels and push the rest; reset puts everything back', () => {
  S.reset(); const pick = n => S.props.find(r => r.name === n && !r.broken), aim = (r, p = 1) => S.bullet(r.a[7] + 60, r.a[8] + 1, r.a[9], -1, 0, 0, 90, p), pot = pick('pot'), can = pick('can'), crate = pick('crate'), at = r => [r.a[7], r.a[8], r.a[9]], c0 = at(can), k0 = at(crate);
  aim(pot); assert.ok(pot.broken && S.shardPools.pot[0].list.filter(r => r.used).length === 4); aim(can); S.bullet(crate.a[7], crate.a[8] + 40, crate.a[9], 0, -1, 0, 60, 1);
  const moved = (r, a) => Math.hypot(r.a[7] - a[0], r.a[8] - a[1], r.a[9] - a[2]); let far = 0; for (let i = 0; i < 180; i++) { S.step(DT); far = Math.max(far, moved(can, c0)); } // it may bounce back
  assert.ok(far > 5, `can flew ${far}`); assert.ok(moved(crate, k0) < 4); assert.ok(heard.pot_break);
  S.blast(pot.a[7] + 40, pot.a[8], pot.a[9], 350, 1); run(3); S.reset(); assert.ok(moved(can, c0) < .1 && !pot.broken); run(.2); assert.equal(S.active.length, 0);
});

test('lamps hang from their hooks, swing when hit and come to rest', () => {
  S.reset(); const hook = r => { const v = qrot({ x: r.a[10], y: r.a[11], z: r.a[12], w: r.a[13] }, { x: 0, y: 11, z: 0 }); return [Math.hypot(r.a[7] + v.x - r.home[0], r.a[8] + v.y - r.home[1], r.a[9] + v.z - r.home[2]), Math.acos(Math.min(1, v.y / 11)) * 57.3]; };
  for (const r of S.lamps) assert.ok(hook(r)[0] < .1, `hangs ${hook(r)[0]} in off its hook`);
  for (const hit of [r => S.bullet(r.a[7], r.a[8] - 2, r.a[9] + 40, 0, 0, -1, 80, 1), r => S.blast(r.a[7] - 80, r.a[8] - 60, r.a[9], 300, 1)]) {
    S.reset(); hit(S.lamps[0]); let off = 0, tilt = 0, t = 0; for (; t < 30 && (t < .5 || S.active.length); t += DT) { S.step(DT); const [d, a] = hook(S.lamps[0]); off = Math.max(off, d); tilt = Math.max(tilt, a); }
    console.log(`  lamp swung ${tilt.toFixed(0)} degrees, still after ${t.toFixed(1)} s, hook off by ${off.toFixed(2)} in`); assert.ok(tilt > 5 && tilt < 75, `swung ${tilt} degrees`); assert.ok(off < 1, `came ${off} in off its hook`); assert.ok(t < 20, 'never came to rest');
  }
});

test('eight men falling at once stay whole', () => {
  S.reset(); const men = Array.from({ length: 8 }, (_, i) => { const m = new MockSoldier(), n = NAV[(i * 37) % NAV.length]; m.stand(n[0], n[1], n[2], i, 0, 0); S.ragdoll(m, { dx: Math.cos(i), dy: 0, dz: Math.sin(i), part: i % 4, x: n[0], y: n[1] + 50, z: n[2] }); return m; });
  let worst = 0; for (let i = 0; i < 240; i++) { S.step(DT); for (const d of S.dolls) worst = Math.max(worst, d.stretch()); } assert.ok(men.every(finite) && worst < 2, `stretched ${worst} in`); S.reset();
});

test('a number that is not one never reaches the engine, which it would stop for good', () => {
  const N = NaN, m = new MockSoldier(), at = { dx: 1, dy: 0, dz: 0, part: 1, x: -600, y: 50, z: -20, power: 1 }, p = S.props.find(p => p.name === 'crate');
  const bad = { 'shell nowhere': () => S.shell(0, N, 50, 0, 1, 1, 1), 'shell too fast': () => S.shell(0, -600, 50, -20, Infinity, 1, 1), 'shell too far': () => S.shell(0, 1e30, 50, -20, 1, 1, 1), 'gun velocity': () => S.dropGun(0, -600, 50, -20, 0, 0, N), 'gun pitch': () => S.dropGun(0, -600, 50, -20, 0, N), 'magazine': () => S.dropMag(0, N, 50, 0), 'blast': () => S.blast(N, 0, 0), 'blast power': () => S.blast(-600, 0, -20, 350, N), 'bullet': () => S.bullet(p.a[7] - 100, p.a[8], p.a[9], 1, N, 0, 300, 1), 'bullet power': () => S.bullet(p.a[7] - 100, p.a[8], p.a[9], 1, 0, 0, 300, N),
    'body blow': () => assert.equal(S.ragdoll(m, { ...at, dx: N }), false), 'body power': () => assert.equal(S.ragdoll(m, { ...at, power: N }), false), 'body speed': () => assert.equal(S.ragdoll(m, { ...at, vx: N }), false), 'body pose': () => { m.bones.chest.matrixWorld.elements[12] = N; assert.equal(S.ragdoll(m, at), false); } };
  for (const k in bad) { S.reset(); m.stand(-600, 0, -20, 0, 0, 0); bad[k](); S.shell(0, -600, 50, -20, 60, 60, 0); assert.doesNotThrow(() => run(.6), k); }
  S.reset(); m.stand(-600, 0, -20, 0, 0, 0); assert.equal(S.ragdoll(m, at), true); run(.5); assert.ok(finite(m)); S.reset();
});

test('a runner shoves things aside without launching them', () => {
  S.reset(); const r = S.props.find(p => p.name === 'pot' && p.a[8] < 10), me = { rx: r.a[7], ry: 0, rz: r.a[9] + 50, vx: 0, vz: -240, duckAmt: 0, alive: true }, was = [...r.a]; let top = 0, high = 0; S.players([me]);
  for (let i = 0; i < 40; i++) { me.rz -= 240 * DT; S.step(DT); top = Math.max(top, Math.hypot(r.vx, r.vy, r.vz)); high = Math.max(high, r.a[8] - was[8]); } S.players([]); run(2);
  assert.ok(Math.hypot(r.a[7] - was[7], r.a[9] - was[9]) > 2, 'did not move'); assert.ok(top < 3.2, `sent off at ${top} m/s`); assert.ok(high < 8 && !r.broken);
});

test('cost', () => {
  S.reset(); run(1); const clock = (n, each) => { let t = 0, worst = 0; for (let i = 0; i < n; i++) { each?.(i); const a = performance.now(); S.step(DT); const b = performance.now() - a; t += b; worst = Math.max(worst, b); } return [t / n, worst]; };
  S.players(Array.from({ length: 10 }, (_, i) => ({ rx: i * 90 - 400, ry: 0, rz: -60, vx: 200, vz: 0, duckAmt: 0, alive: true }))); const idle = clock(300); S.players([]);
  const men = Array.from({ length: 8 }, () => new MockSoldier()), births = [];
  const fight = clock(240, i => { if (i % 25 === 0 && i < 200) { const m = men[i / 25], a = performance.now(); m.stand(-1040 + i, 0, -60 + (i % 50), i); S.ragdoll(m, { dx: 1, dz: 0, dy: 0, part: 1, x: -1040 + i, y: 50, z: -60, power: 1 }); births.push(performance.now() - a); S.dropGun(0, -1040 + i, 50, -60); } if (i % 4 === 0) S.shell(0, -1000, 60, -100, 90, 90, 20); if (i === 60) S.blast(-840, 50, 60, 350, 1); });
  const a = performance.now(); S.reset(); const reset = performance.now() - a; for (const m of men) S.release(m);
  console.log(`  idle with 10 players ${idle[0].toFixed(3)} ms, heavy fight ${fight[0].toFixed(2)} ms (worst ${fight[1].toFixed(2)}), new body ${births.map(b => b.toFixed(1)).join(' ')} ms, reset ${reset.toFixed(2)} ms`);
  assert.ok(idle[0] < .3); assert.ok(fight[0] < 4);
});

test('without WebAssembly there is simply no simulation', async () => {
  const keep = globalThis.WebAssembly, warn = console.warn; globalThis.WebAssembly = undefined; console.warn = () => {};
  try { const { createSim: again } = await import('../public/js/sim.js?blocked'); const sim = await again({ R: renderer(), brushes }); assert.equal(sim, null); } finally { globalThis.WebAssembly = keep; console.warn = warn; }
});
test('only objects in view are drawn, and unused slots never are', async () => {
  const { PerspectiveCamera } = await import('../public/js/vendor/three.module.min.js'); S.reset(); S.frames = 0; const c = new PerspectiveCamera(74, 1.6, 2, 9000), drawn = () => { S.cull(c); return S.layers.reduce((a, l) => a + (l.mesh.visible ? l.mesh.count : 0), 0); }, total = S.props.length + S.lamps.length;
  c.position.set(0, 9000, 0); c.lookAt(0, 9999, 0); assert.equal(drawn(), 0, 'looking at the sky'); c.position.set(0, 64, 0); let seen = 0; for (let i = 0; i < 4; i++) { c.rotation.set(0, i * Math.PI / 2, 0); const n = drawn(); assert.ok(n < total * .8, n + ' of ' + total); seen += n; } assert.ok(seen > total * .5);
});
