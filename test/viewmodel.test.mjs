// First-person hands and guns: geometry is sound, actions move the parts they should, and nothing ends up in the way of the aim.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../public/js/vendor/three.module.min.js';
import { ViewModel } from '../public/js/models/viewmodel.js';
import { gunGeometry, gunMerged } from '../public/js/models/guns.js';
import { WEAPONS, WEAPON_IDS, GUN_IDS, W } from '../public/js/weapons.js';
import { handGeometry, sleeveGeometry, POSES } from '../public/js/models/hands.js';

const still = { speed: 0, ground: true, vy: 0, lookDX: 0, lookDY: 0, duck: 0, scoped: false, recoilP: 0, recoilY: 0 };
const make = () => new ViewModel(new THREE.Scene(), new THREE.MeshBasicMaterial(), 66);
const run = (vm, seconds, input = still, step = 1 / 120) => { for (let t = 0; t < seconds - 1e-9; t += step) vm.update(step, input); };
const sound = (g, label) => {
  const n = g.attributes.position.count;
  for (const name of ['position', 'normal', 'color', 'gloss', 'surface']) { const a = g.attributes[name]; assert.equal(a.count, n, `${label} ${name}`); for (const v of a.array) if (!Number.isFinite(v)) assert.fail(`${label} ${name} is not a number`); }
  for (const i of g.index.array) if (i >= n) assert.fail(`${label} index out of range`);
};

test('every hand, sleeve and gun part is finite and complete', () => {
  for (const pose of Object.keys(POSES)) for (const left of [false, true]) sound(handGeometry(pose, left).geometry, pose);
  for (let team = 0; team < 3; team++) for (const left of [false, true]) sound(sleeveGeometry(team, left), 'sleeve');
  for (const w of WEAPON_IDS) { const g = gunGeometry(w); for (const k of ['body', 'mag', 'bolt']) if (g[k]) sound(g[k], `${w} ${k}`); sound(gunMerged(w), `${w} merged`); }
});

test('soldiers carry the gun without its first-person details', () => {
  for (const w of [0, 1, 4, 5]) { const g = gunGeometry(w), all = ['body', 'mag', 'bolt'].reduce((n, k) => n + (g[k]?.index.count ?? 0), 0); assert.ok(gunMerged(w).index.count < all, `weapon ${w}`); }
});

test('at rest guns stay clear of the crosshair', () => {
  const vm = make(), p = new THREE.Vector3(), tan = Math.tan(33 * Math.PI / 180);
  for (const w of WEAPON_IDS) {
    vm.equip(w); run(vm, 2);
    for (const mesh of [vm.body, vm.mag, vm.bolt]) {
      if (!mesh.visible) continue; mesh.updateMatrix();
      const a = mesh.geometry.attributes.position;
      for (let i = 0; i < a.count; i++) { p.fromBufferAttribute(a, i).applyMatrix4(mesh.matrix).applyMatrix4(vm.gun.matrix); if (p.z < -1) { const x = p.x / -p.z / tan, y = p.y / -p.z / tan; assert.ok(Math.hypot(x, y) > 0.06, `weapon ${w} covers the aim point: ${x.toFixed(2)} ${y.toFixed(2)}`); } }
    }
  }
});

test('the action cycles on every shot and comes home', () => {
  const vm = make();
  for (const w of [0, 1, 3, 4, 5, W.GLOCK, W.GALIL]) {
    vm.equip(w); run(vm, 2); assert.equal(vm.bolt.position.z, 0);
    for (let shot = 0; shot < 3; shot++) { vm.fire(); let far = 0; for (let i = 0; i < 20; i++) { vm.update(1 / 240, still); far = Math.max(far, vm.bolt.position.z); } assert.ok(far > gunGeometry(w).travel * 0.8, `weapon ${w} shot ${shot}`); assert.equal(vm.bolt.position.z, 0); }
  }
});

test('an empty magazine locks the action open until the reload drops it', () => {
  const vm = make(), empty = { ...still, ammo: 0 };
  for (const [w, locks] of [[0, false], [1, true], [4, true], [5, true], [W.GLOCK, true], [W.GALIL, false]]) {
    vm.equip(w); run(vm, 2, empty); assert.equal(vm.bolt.position.z > 1, locks, `weapon ${w}`);
    if (!locks) continue;
    vm.reload(2); run(vm, 1, empty); assert.ok(vm.bolt.position.z > 1); run(vm, 0.8, empty); assert.ok(vm.bolt.position.z < 0.05, `weapon ${w} closes`);
  }
});

test('the magazine leaves with the reload, returns, and the hand keeps hold of it', () => {
  const vm = make(), grip = new THREE.Vector3(), start = new THREE.Vector3();
  for (const w of GUN_IDS) {
    if (WEAPONS[w].shells) continue; vm.equip(w); run(vm, 2); vm.reload(2);
    let low = 0, slip = 0; const held = [];
    for (let i = 0; i < 480; i++) {
      vm.update(1 / 240, still); low = Math.min(low, vm.mag.position.y); vm.mag.updateMatrix();
      if (w < 2 && i > 0.17 * 480 && i < 0.58 * 480) held.push(grip.copy(vm.left.pos).applyMatrix4(vm.mag.matrix.clone().invert()).clone());
    }
    assert.ok(low < -9, `weapon ${w} magazine drops ${low}`);
    run(vm, 0.2); assert.ok(vm.mag.position.length() < 1e-3 && Math.abs(vm.mag.rotation.x) < 1e-3, `weapon ${w} magazine is back`);
    if (held.length) { start.copy(held[0]); for (const p of held) slip = Math.max(slip, p.distanceTo(start)); assert.ok(slip < 0.05, `weapon ${w} hand slips ${slip}`); }
  }
});

test('the gun settles after recoil and turning, whatever the frame rate', () => {
  const ends = [60, 144].map(hz => {
    const vm = make(); vm.equip(0); run(vm, 2, still, 1 / hz); const rest = vm.gun.position.clone();
    vm.fire(); run(vm, 0.05, still, 1 / hz); assert.ok(vm.gun.position.distanceTo(rest) > 0.3, 'kicks');
    run(vm, 1, still, 1 / hz); assert.ok(vm.gun.position.distanceTo(rest) < 0.12, 'settles'); return vm.gun.position.clone();
  });
  assert.ok(ends[0].distanceTo(ends[1]) < 0.05);
  const vm = make(); run(vm, 2); const x = vm.gun.position.x; run(vm, 0.2, { ...still, lookDX: 0.03 }); assert.ok(vm.gun.position.x < x - 0.1, 'trails a turn to the right');
});

test('through every reload the wrists bend like wrists, and nothing jumps', () => {
  const vm = make(), palm = new THREE.Quaternion(), was = [new THREE.Quaternion(), new THREE.Quaternion()], out = new THREE.Vector3(), arm = new THREE.Vector3(), secs = [2.4, 2.8, 3.4, 2, 2.1, 2]; const loads = GUN_IDS.map(w => [w, secs[w] ?? WEAPONS[w].reload, 0]).filter(l => l[0] !== W.NOVA); for (const n of [1, 3, 8]) loads.push([W.NOVA, 1 + n * .5, n]);
  for (const [w, sec, shells] of loads) {
    secs[w] = sec; vm.equip(w); run(vm, 2); vm.reload(sec, shells);
    for (let i = 0; i < secs[w] * 120; i++) {
      vm.update(1 / 120, still);
      [[vm.handL, vm.armL], [vm.handR, vm.armR]].forEach(([hand, sleeve], k) => {
        palm.multiplyQuaternions(vm.gun.quaternion, hand.quaternion); const at = `weapon ${w} ${k ? 'right' : 'left'} at ${(i / secs[w] / 120).toFixed(2)}`;
        const bend = out.set(0, 1, 0).applyQuaternion(palm).angleTo(arm.set(0, 0, 1).applyQuaternion(sleeve.quaternion)) * 57.3; assert.ok(bend < 62, `${at}: wrist bent ${bend}`);
        if (i) { const turn = was[k].angleTo(sleeve.quaternion) * 57.3 * 120; assert.ok(turn < 1100, `${at}: forearm turns ${turn} degrees a second`); } was[k].copy(sleeve.quaternion);
        for (const name of ['position', 'normal']) assert.ok(Number.isFinite(hand.geometry.attributes[name].array[0]), at);
      });
    }
  }
});

test('guns worked by hand: the action stays shut in the recoil, opens afterwards and is home before the next shot', () => {
  const vm = make();
  for (const w of [2, W.NOVA, W.SCOUT]) {
    vm.equip(w); run(vm, 2); vm.fire(); run(vm, 0.1); assert.equal(vm.bolt.position.z, 0); let far = 0, slip = 0; const at = vm.left.pos.z;
    for (let t = 0.1; t < 60 / WEAPONS[w].rpm; t += 1 / 240) { vm.update(1 / 240, still); far = Math.max(far, vm.bolt.position.z); if (w === W.NOVA) slip = Math.max(slip, Math.abs(vm.left.pos.z - at - vm.bolt.position.z)); }
    assert.ok(far > gunGeometry(w).travel * 0.95, `weapon ${w} opens`); assert.ok(vm.bolt.position.z < 0.05, `weapon ${w} is shut again`); assert.ok(slip < 0.35, `the hand stays on the pump: ${slip}`);
  }
});

test('the shotgun takes its shells one by one, in step with the count', () => {
  const vm = make(), [first, each, last] = WEAPONS[W.NOVA].shells;
  for (const n of [1, 4, 8]) {
    vm.equip(W.NOVA); run(vm, 2); vm.reload(first + n * each + last, n); let trips = 0, out = false, racked = 0;
    for (let t = 0; t < first + n * each + last - 0.01; t += 1 / 240) {
      vm.update(1 / 240, still); const far = vm.mag.position.y < -6; if (far && !out) trips++; out = far; racked = Math.max(racked, vm.bolt.position.z);
      if (t > first) { const u = (t - first) % each; if (t < first + n * each && u > each * 0.95 && u < each * 0.98) assert.ok(vm.mag.position.length() < 0.05, `shell ${trips} of ${n} is in when it counts`); }
    }
    assert.equal(trips, n); assert.equal(racked > 1, n === 8, 'only an empty gun is pumped'); run(vm, 1); assert.ok(vm.bolt.position.z === 0 && vm.mag.position.length() === 0);
  }
});
