import test from 'node:test'; import assert from 'node:assert/strict';
import { Arsenal, WEAPONS, W, WEAPON_IDS, GUN_IDS, PRIMARY, SECONDARY, isPrimary, isPistol, isGun, isNade, slotOf, weaponId } from '../public/js/weapons.js';
import { rayBody, applyArmor, bullet, pellets, shotAngle } from '../public/js/combat.js'; import { CAPSULES, HULL } from '../public/js/hitbox.js';
import { World } from '../public/js/physics.js';
const body = o => ({ vx: 0, vz: 0, ground: true, duck: false, stamina: 0, ...o }), DT = 1 / 128;
const rig = w => { const log = { shots: [], reloads: 0, nades: 0 }, a = new Arsenal({ fire: (w, y, p) => log.shots.push([y, p]), melee() {}, nade() { log.nades++; }, dry() {}, reload() { log.reloads++; }, draw() {}, scope() {} }, () => .5); a.give(isPrimary(w) ? w : 0, isPrimary(w) ? 5 : w); if (!isPrimary(w)) a.select(w); for (let i = 0; i < 200; i++) a.update(DT, {}, body()); return [a, log]; };
test('full auto keeps the right fire rate and reloads by itself when empty', () => { for (const w of [0, 1, 3, W.GALIL]) { const [a, l] = rig(w); for (let i = 0; i < 128; i++) a.update(DT, { fire: true }, body()); assert.ok(Math.abs(l.shots.length - WEAPONS[w].rpm / 60) <= 1, WEAPONS[w].name + l.shots.length); for (let i = 0; i < 700; i++) a.update(DT, { fire: true }, body()); assert.ok(l.shots.length > 30); } });
test('semi-autos fire once per click', () => { for (const w of [2, 4, 5, W.NOVA, W.SCOUT, W.GLOCK]) { const [a, l] = rig(w); for (let i = 0; i < 128; i++) a.update(DT, { fire: true }, body()); assert.equal(l.shots.length, 1); } });
test('first shot is accurate, sprays climb, tapping resets', () => { const [a, l] = rig(0); for (let i = 0; i < 128; i++) a.update(DT, { fire: true }, body()); const d = 180 / Math.PI; assert.ok(Math.abs(l.shots[0][1] * d) < .3); assert.ok(l.shots[8][1] * d > 5); for (let i = 0; i < 70; i++) a.update(DT, {}, body()); a.update(DT, { fire: true }, body()); assert.ok(l.shots.at(-1)[1] * d < .6, 'reset ' + l.shots.at(-1)[1] * d); });
test('running and jumping are inaccurate, crouching helps', () => { const [a] = rig(0), s = o => a.spread(body(o)); assert.ok(s({ vx: 215 }) > 4 && s({ ground: false }) > 7 && s({ duck: true }) < s({}) && s({ vx: 70 }) < .5); });
test('reload moves ammo from reserve', () => { const [a, l] = rig(0); for (let i = 0; i < 64; i++) a.update(DT, { fire: true }, body()); const m = a.mag[0]; for (let i = 0; i < 40; i++) a.update(DT, {}, body()); a.update(DT, { reload: true }, body()); for (let i = 0; i < 330; i++) a.update(DT, {}, body()); assert.equal(a.mag[0], 30); assert.equal(a.res[0], 90 - (30 - m)); assert.equal(l.reloads, 1); });
test('sniper scopes, unscopes on shot, scopes back', () => { const [a, l] = rig(2); assert.ok(a.spread(body()) > 3); a.update(DT, { fire2: true }, body()); assert.equal(a.scope, 1); assert.ok(a.spread(body()) < .05); a.update(DT, { fire: true }, body()); assert.equal(l.shots.length, 1); assert.equal(a.scope, 0); for (let i = 0; i < 200; i++) a.update(DT, {}, body()); assert.equal(a.scope, 1); });
test('grenade is thrown once', () => { const [a, l] = rig(0); a.select(7); for (let i = 0; i < 300; i++) a.update(DT, { fire: i > 100 && i < 110 }, body()); assert.equal(l.nades, 1); assert.equal(a.mag[7], 0); assert.notEqual(a.cur, 7); });
test('damage: AK headshot kills through armour, M4 headshot kills, body takes several', () => { const v = () => ({ hp: 100, armor: 100 }); assert.ok(applyArmor(v(), 36 * 4, 0) >= 100); assert.ok(applyArmor(v(), 36, 0) < 35); assert.ok(applyArmor(v(), 115, 2) >= 100); });
test('bullets stop at walls and hit the right part', () => {
  const box = (x0, z0, x1, z1, y0, y1, side) => ({ min: [x0, y0, z0], max: [x1, y1, z1], side, planes: [1, 0, 0, x1, -1, 0, 0, -x0, 0, 1, 0, y1, 0, -1, 0, -y0, 0, 0, 1, z1, 0, 0, -1, -z0] });
  const e = { x: 0, y: 0, z: -500, yaw: 0, duckAmt: 0, alive: true }, go = (w, y) => { let r = null; bullet(w, [e], null, 0, 0, y, 0, 0, 0, -1, () => true, { impact() {}, leg() {}, hit: (t, d, p) => (r = [p, d]) }); return r; };
  const open = new World([box(-9e2, -9e2, 9e2, 9e2, -9, 0, 0)]); assert.equal(go(open, 66)[0], 0); assert.equal(go(open, 50)[0], 1);
  assert.equal(go(new World([box(-90, -300, 90, -290, 0, 99, 4)]), 50), null); const thin = go(new World([box(-90, -300, 90, -290, 0, 99, 8)]), 50); assert.ok(thin && thin[1] < 33, 'wood lets a weaker round through');
  assert.equal(rayBody({ ...e, duckAmt: 1 }, 0, 66, 0, 0, 0, -1, 999), null, 'crouch ducks under head height');
});
test('armour covers what it covers, and only as long as there is some', () => {
  const v = armor => ({ hp: 100, armor }), leg = v(100); assert.equal(applyArmor(leg, 27, 0, false), 27, 'bare legs'); assert.equal(leg.armor, 100); const thin = v(2); assert.equal(applyArmor(thin, 36, 0), 32, 'two points soak four'); assert.equal(thin.armor, 0);
});
test('an arm in front of the head does not save it, a rifle round goes on into the next man', () => {
  const man = z => ({ x: 0, y: 0, z, yaw: 0, duckAmt: 0, alive: true }), open = new World([]), go = (list, w, x, y) => { const r = []; bullet(open, list, null, w, x, y, 0, 0, 0, -1, () => true, { impact() {}, leg() {}, hit: (t, d, p) => r.push([list.indexOf(t), p, d]) }); return r; };
  const hull = new Float64Array(HULL).fill(-500), put = (i, ...v) => v.forEach((n, k) => { hull[i * 6 + k] = n; }), i = CAPSULES.findIndex(c => c[0] === 'head'), j = CAPSULES.findIndex(c => c[0] === 'foreArmL'), k = CAPSULES.findIndex(c => c[0] === 'shinL'); put(i, 0, 64, 0, 0, 66, 0); put(j, -8, 65, 15, 8, 65, 15); put(k, 7, 65, 0, 7, 66, 0);
  const shield = { ...man(-500), hull }; assert.equal(go([shield], 0, 0, 65)[0][1], 0, 'through the arm into the head'); assert.equal(go([shield], 0, 7.5, 65)[0][1], 1, 'an arm before a leg is an arm');
  const two = [man(-500), man(-560)]; for (const [w, n] of [[0, 2], [2, 2]]) { const r = go(two, w, 0, 50); assert.equal(r.length, n); assert.ok(r[1][2] < r[0][2] && r[1][2] > 10, 'weaker, but it hurts'); } assert.equal(go(two, 2, 0, 50)[1][0], 1);
});
test('penetration depends on material, ricochets need a grazing angle', () => {
  const box = (x0, z0, x1, z1, y0, y1, side) => ({ min: [x0, y0, z0], max: [x1, y1, z1], side, top: side, planes: [1, 0, 0, x1, -1, 0, 0, -x0, 0, 1, 0, y1, 0, -1, 0, -y0, 0, 0, 1, z1, 0, 0, -1, -z0] });
  const e = { x: 0, y: 0, z: -500, yaw: 0, duckAmt: 0, alive: true }, go = (w, wall) => { let d = 0; bullet(new World([wall]), [e], null, w, 0, 50, 0, 0, 0, -1, () => true, { impact() {}, leg() {}, hit: (t, q) => (d = q) }); return d; };
  const crate = box(-90, -300, 90, -236, 0, 99, 6), plaster = box(-90, -300, 90, -290, 0, 99, 1), sand = box(-90, -300, 90, -290, 0, 99, 0); assert.ok(go(0, crate) > 8 && go(0, crate) < 30); assert.equal(go(5, crate), 0, 'pistol stops in a crate'); assert.ok(go(2, plaster) > go(0, plaster)); assert.equal(go(2, sand), 0);
  const path = pitch => { const legs = []; bullet(new World([box(-900, -4000, 900, 900, -9, 0, 4)]), [], null, 0, 0, 20, 0, 0, -Math.sin(pitch), -Math.cos(pitch), () => true, { impact() {}, hit() {}, leg: (...a) => legs.push(a) }); return legs; }; assert.equal(path(.08).length, 2, 'skips'); assert.ok(path(.08)[1][7] > 0, 'goes up'); assert.equal(path(.6).length, 1, 'digs in');
});
test('holding the trigger on an empty gun reloads and keeps firing; the pouch is endless outside elimination', () => {
  const body = { ground: true, duck: false, vx: 0, vz: 0, stamina: 0 }, go = endless => { let shots = 0, dry = 0; const g = new Arsenal(new Proxy({}, { get: (t, k) => k === 'fire' ? () => shots++ : k === 'dry' ? () => dry++ : () => {} })); g.give(0, 5); g.endless = endless; for (let i = 0; i < 128 * 60; i++) g.update(1 / 128, { fire: true }, body); return { shots, g }; };
  const a = go(true); assert.ok(a.shots > 280, 'a minute of fire: ' + a.shots); assert.equal(a.g.res[0], 90); const b = go(false); assert.equal(b.shots, 120, 'all four magazines'); b.g.update(1 / 128, {}, body); b.g.update(1 / 128, { fire: true }, body); assert.equal(b.g.cur, 5, 'then the pistol comes out');
});
test('a gun leaves the hands with its ammunition and comes back with it', () => {
  const [a] = rig(0); a.mag[0] = 7; a.res[0] = 20; assert.deepEqual(a.release(0, true), [7, 20]); assert.equal(a.slots[0], -1); assert.equal(a.cur, 5, 'the pistol comes up'); assert.ok(a.next > 0, 'and takes time to'); assert.notEqual(a.last, 0);
  assert.deepEqual(a.release(0), [0, 0], 'nothing to drop twice'); a.take(1, 3, 4); assert.deepEqual([a.cur, a.mag[1], a.res[1], a.slots[0], a.last], [1, 3, 4, 1, 5]);
  a.select(6); a.take(4, 2, 0); assert.deepEqual([a.cur, a.slots[1]], [6, 4], 'a pistol goes to the holster');
});
test('ids: every weapon is one thing, shop items and nonsense are nothing', () => {
  for (const w of WEAPON_IDS) assert.equal([isPrimary(w), isPistol(w), w === 6, isNade(w)].filter(Boolean).length, 1, WEAPONS[w].name); assert.deepEqual([...PRIMARY, ...SECONDARY].sort((a, b) => a - b), GUN_IDS);
  for (const v of [10, 11, 12, 13, 18, -1, 1.5, NaN, null, undefined, 'x']) assert.ok(!isGun(v) && !isNade(v) && slotOf(v) === undefined, String(v)); for (const v of [10, 13, 99, -1, NaN, null, 'x']) assert.equal(weaponId(v), 0); assert.equal(weaponId(17), 17); assert.ok(PRIMARY.length <= 7, 'three bits in packGear');
});
test('the shotgun is loaded shell by shell, and a shot does not wait for the rest', () => {
  const [a, l] = rig(W.NOVA), n = W.NOVA, wait = s => { for (let i = 0; i < s * 128; i++) a.update(DT, {}, body()); }, [first, each, last] = WEAPONS[n].shells; a.mag[n] = 2; a.res[n] = 32; a.update(DT, { reload: true }, body()); assert.ok(Math.abs(a.reloading - (first + 6 * each + last)) < .02);
  wait(first + each * .9); assert.equal(a.mag[n], 2); wait(each * .2); assert.deepEqual([a.mag[n], a.res[n]], [3, 31]); wait(each); assert.equal(a.mag[n], 4); a.update(DT, { fire: true }, body()); assert.equal(l.shots.length, 1); assert.deepEqual([a.mag[n], a.res[n], a.reloading], [3, 30, 0], 'keeps what went in');
  wait(1); assert.equal(a.mag[n], 3, 'and stops there'); a.update(DT, { reload: true }, body()); wait(first + 5 * each + last + .1); assert.deepEqual([a.mag[n], a.res[n], a.reloading], [8, 25, 0]); a.mag[n] = 0; a.res[n] = 2; a.update(DT, { reload: true }, body()); wait(4); assert.deepEqual([a.mag[n], a.res[n]], [2, 0], 'the last two');
});
test('the scout stays quick behind its scope', () => { const [a] = rig(W.SCOUT); a.update(DT, { fire2: true }, body()); assert.equal(a.scope, 1); assert.equal(a.maxSpeed, 230); assert.ok(a.spread(body()) < .06); const [b] = rig(2); b.update(DT, { fire2: true }, body()); assert.equal(b.maxSpeed, 110); });
test('what the new guns do to a man in armour', () => {
  const hit = (w, part, armor = 100) => applyArmor({ hp: 100, armor }, WEAPONS[w].dmg * [4, 1, 1.25, .75][part], w); assert.ok(hit(W.SCOUT, 0) >= 100, 'scout: head'); assert.ok(hit(W.SCOUT, 2) < 100 && hit(W.SCOUT, 1) > 60, 'scout: body');
  assert.ok(hit(W.GLOCK, 0) < 100 && hit(W.GLOCK, 1) < 16 && hit(W.GLOCK, 0, 0) >= 100, 'glock'); assert.ok(hit(W.GALIL, 1) < hit(0, 1) && hit(W.GALIL, 0) < 100 && hit(W.GALIL, 0, 0) >= 100, 'galil');
});
test('pellets: the same nine for whoever hears of the shot, inside the cone, different every time', () => {
  const n = WEAPONS[W.NOVA].pellets, seen = new Set(); let widest = 0;
  for (let k = 0; k < 300; k++) {
    const yaw = shotAngle(Math.sin(k * 7.3) * Math.PI), pitch = shotAngle(Math.sin(k * 3.1) * 1.5), mine = Float64Array.from(pellets(W.NOVA, yaw, pitch)).slice(0, n * 3), [y, p] = JSON.parse(JSON.stringify([Math.round(yaw * 1e4), Math.round(pitch * 1e4)])), theirs = pellets(W.NOVA, y / 1e4, p / 1e4);
    for (let i = 0; i < n * 3; i++) assert.equal(mine[i], theirs[i]); const c = Math.cos(pitch), f = [-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c]; let ax = 0, ay = 0;
    for (let i = 0; i < n; i++) { const d = mine.slice(i * 3, i * 3 + 3); assert.ok(Math.abs(Math.hypot(...d) - 1) < 1e-9); const a = Math.acos(Math.min(1, d[0] * f[0] + d[1] * f[1] + d[2] * f[2])) * 57.2958; widest = Math.max(widest, a); assert.ok(a < WEAPONS[W.NOVA].cone + .01); ax += d[0] - f[0]; ay += d[1] - f[1]; } assert.ok(Math.hypot(ax, ay) / n < .02, 'centred'); seen.add(mine[0].toFixed(9));
  }
  assert.ok(widest > WEAPONS[W.NOVA].cone * .95); assert.ok(seen.size > 290);
});
