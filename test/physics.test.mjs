import test from 'node:test'; import assert from 'node:assert/strict';
import { World, newBody, step, TICK, MOVE } from '../public/js/physics.js';
import { buildGeometry } from '../public/js/map.js'; import { loadMap } from '../public/js/maps/index.js';
const slab = (x0, z0, x1, z1, y0, y1) => ({ min: [x0, y0, z0], max: [x1, y1, z1], planes: [1, 0, 0, x1, -1, 0, 0, -x0, 0, 1, 0, y1, 0, -1, 0, -y0, 0, 0, 1, z1, 0, 0, -1, -z0] });
const town = await loadMap('town'), { NAV, LIGHT } = town.baked;
const flat = (...more) => new World([slab(-9000, -9000, 9000, 9000, -32, 0), ...more]);
const cmd = o => ({ f: 0, s: 0, yaw: 0, jump: false, duck: false, walk: false, max: 250, autoHop: false, ...o });
const run = (w, p, c, t) => { for (let i = 0; i < t / TICK; i++) step(w, p, typeof c === 'function' ? c(i, p) : c, TICK); return p; };
const sp = p => Math.hypot(p.vx, p.vz);
const ready = (w, x = 0, z = 0) => run(w, newBody(x, 1, z), cmd(), 1);

test('run, walk and crouch speeds', () => {
  const w = flat();
  assert.ok(Math.abs(sp(run(w, ready(w), cmd({ f: 1 }), 2)) - 250) < 1);
  assert.ok(Math.abs(sp(run(w, ready(w), cmd({ f: 1, walk: true }), 2)) - 130) < 1);
  assert.ok(Math.abs(sp(run(w, ready(w), cmd({ f: 1, duck: true }), 2)) - 85) < 1);
  assert.ok(Math.abs(sp(run(w, ready(w), cmd({ f: 1, s: 1 }), 2)) - 250) < 1, 'diagonal is not faster');
});
test('jump apex is about 57 units, airtime about 0.75s', () => {
  const w = flat(), p = ready(w); let top = 0, air = 0;
  for (let i = 0; i < 128; i++) { step(w, p, cmd({ jump: i === 0 }), TICK); top = Math.max(top, p.y); if (!p.ground) air++; }
  assert.ok(top > 55.5 && top < 58, 'apex ' + top); assert.ok(Math.abs(air * TICK - .755) < .03, 'air ' + air * TICK);
});
test('counter-strafing stops faster than letting go', () => {
  const w = flat(), t = c => { const p = run(w, ready(w), cmd({ s: 1 }), 1); let n = 0; while (sp(p) > 34 && n < 200 && p.vx > 0) { step(w, p, c, TICK); n++; } return n * TICK * 1000; };
  const coast = t(cmd()), counter = t(cmd({ s: -1 })); assert.ok(counter < coast * .6, `${counter} vs ${coast}`); assert.ok(counter < 130);
});
test('air strafing gains speed, holding forward does not', () => {
  const w = flat();
  const hop = strafe => { const p = run(w, ready(w), cmd({ f: 1 }), 1); let yaw = 0; return sp(run(w, p, () => { yaw = Math.atan2(-p.vx, -p.vz); return strafe && !p.ground ? cmd({ s: 1, yaw: yaw - .02, jump: true, autoHop: true }) : cmd({ f: 1, yaw, jump: true, autoHop: true }); }, 3)); };
  assert.ok(hop(true) > 275, 'strafe ' + hop(true)); assert.ok(hop(false) < 256, 'straight ' + hop(false));
});
test('steps 18 up, blocked by 19; 64 crate needs a crouch jump', () => {
  for (const [h, up] of [[18, true], [19, false]]) { const w = flat(slab(100, -500, 600, 500, 0, h)), p = run(w, ready(w), cmd({ s: 1 }), 1); assert.equal(p.y > 10, up, h + ' -> ' + p.y); }
  for (const c of [true, false]) { const w = flat(slab(60, -500, 600, 500, 0, 64)), p = run(w, ready(w, 40), i => cmd({ s: 1, jump: i < 3, duck: c && i > 10 && i < 80 }), 1.2); assert.equal(p.y > 60, c, 'duck ' + c + ' y ' + p.y); }
});
test('no tunnelling or getting stuck: 60 random runs on the real map', () => {
  const w = new World(town.build(), town); let s = 7; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647; let far = 0;
  for (let k = 0; k < 60; k++) {
    const n = NAV[Math.floor(rnd() * NAV.length)], p = newBody(n[0], n[1] + 1, n[2]); let yaw = rnd() * 6, c = cmd();
    for (let i = 0; i < 128 * 15; i++) { if (i % 50 === 0) c = cmd({ f: rnd() > .2 ? 1 : 0, s: Math.round(rnd() * 2 - 1), jump: rnd() > .6, duck: rnd() > .7, autoHop: true }); yaw += (rnd() - .5) * .1; c.yaw = yaw; step(w, p, c, TICK); assert.ok(Number.isFinite(p.x) && p.y > -1 && Math.abs(p.x) < 1537 && Math.abs(p.z) < 1153, JSON.stringify(p)); }
    if (Math.hypot(p.x - n[0], p.z - n[2]) > 100) far++;
    const h = (p.duck ? 54 : 72) / 2; assert.equal(w.trace(p.x, p.y + h + .1, p.z, p.x, p.y + h + .1, p.z, 15.5, h - .5, 15.5).startSolid, false, 'inside solid');
  }
  assert.ok(far > 45, far + ' moved');
});
test('baked light matches the current geometry', () => { const B = town.build(); assert.equal(Buffer.from(LIGHT, 'base64').length, buildGeometry(B, new World(B), town.bounds).pos.length); });
test('simulation is cheap', () => { const w = new World(town.build(), town), p = newBody(NAV[0][0], NAV[0][1] + 1, NAV[0][2]), t = performance.now(); run(w, p, i => cmd({ f: 1, yaw: i * .01, jump: i % 90 === 0 }), 60); const us = (performance.now() - t) / 7680 * 1000; console.log('  tick cost', us.toFixed(1), 'us'); assert.ok(us < 200); });
