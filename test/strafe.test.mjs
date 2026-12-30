// What a side step looks like: no foot jumps, planted feet stay put, hips do not whip round.
import test from 'node:test'; import assert from 'node:assert/strict';
import * as THREE from '../public/js/vendor/three.module.min.js'; import { PlayerModel } from '../public/js/models.js'; import { BotBrain } from '../public/js/bots.js';
const DT = 1 / 120;
test('strafing: feet neither jump nor slide, hips turn calmly', () => {
  for (const period of [.35, .5, .7, 1.2]) for (const f of [0, .6, -.6]) {
    const p = new PlayerModel(new THREE.MeshBasicMaterial()), s = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, ground: true, duckAmt: 0, reloading: false, alive: true, hp: 100, protect: false, stride: -1 }; p.setTeam(1); p.setWeapon(0);
    let prev = null, hip = 0, most = 0, slide = 0, turn = 0, n = 0;
    for (let i = 0; i < 600; i++) {
      const way = Math.floor(i * DT / period) % 2 ? -1 : 1, l = Math.hypot(1, f), gx = way * 215 / l, gz = f * 215 / l, d = Math.hypot(gx - s.vx, gz - s.vz) || 1, k = Math.min(1, 1500 * DT / d);
      s.vx += (gx - s.vx) * k; s.vz += (gz - s.vz) * k; s.x += s.vx * DT; s.z += s.vz * DT; p.update(DT, s);
      if (i > 60) { n++; turn = Math.max(turn, Math.abs(p.legYaw - hip) / DT); p.legs.forEach((g, j) => { const m = Math.hypot(g.x - prev[j].x, g.z - prev[j].z); most = Math.max(most, m); if (g.down && prev[j].down) slide += m; }); }
      hip = p.legYaw; prev = p.legs.map(g => ({ x: g.x, z: g.z, down: g.down }));
    }
    const at = `period ${period}, forward ${f}: `; assert.ok(most < 9, at + 'a foot moved ' + most); assert.ok(slide / n / DT < 12, at + 'planted feet slid ' + slide / n / DT); assert.ok(turn < 5.5, at + 'hips turned ' + turn);
  }
});
test('a bot does not turn round and back again within a fifth of a second', () => {
  const b = Object.create(BotBrain.prototype); b.wayX = b.wayZ = 0; b.wayAt = -9; const go = (t, x) => { b.mx = x; b.mz = 0; b.settle(t); return b.mx; };
  assert.equal(go(0, 1), 1); assert.equal(go(.1, -1), -1); assert.equal(go(.15, 1), 0); assert.equal(go(.2, -1), -1); assert.equal(go(.35, 1), 1);
});
