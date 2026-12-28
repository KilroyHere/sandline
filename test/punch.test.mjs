import test from 'node:test'; import assert from 'node:assert/strict';
import { Punch, JOLT } from '../public/js/punch.js'; import { Arsenal, WEAPONS } from '../public/js/weapons.js';
const DEG = 180 / Math.PI, peak = (w, hz) => { const p = new Punch(() => .5); let top = 0, at = 0; p.shot(w); for (let i = 1; i <= hz / 4; i++) { p.step(1 / hz); if (p.pitch * DEG > top) { top = p.pitch * DEG; at = i / hz; } } return { top, at, left: Math.abs(p.pitch * DEG) }; };
test('a shot jolts the view at once, by the same amount at any frame rate, and is over in a quarter second', () => {
  JOLT.forEach((j, w) => { const a = peak(w, 60), b = peak(w, 240); assert.ok(Math.abs(b.top / j - 1) < .25, `${WEAPONS[w].name} ${b.top}`); assert.ok(Math.abs(a.top - b.top) < j * .1); assert.ok(b.at < .05, 'late: ' + b.at); assert.ok(b.left < j * .03, 'left: ' + b.left); });
});
test('a held trigger shakes but does not pile up', () => { const p = new Punch(() => .5); let top = 0; for (let i = 0; i < 360; i++) { if (i % 12 === 0) p.shot(0); p.step(1 / 120); top = Math.max(top, p.pitch * DEG); } assert.ok(top < JOLT[0] * 1.5, 'top ' + top); });
test('shooting on the move: fine at a slow walk, hopeless soon after, and walking degrades gently', () => {
  const a = new Arsenal(new Proxy({}, { get: () => () => {} })), s = (k, walk) => a.spread({ vx: 215 * k, vz: 0, ground: true, duck: false, stamina: 0, walk }); a.give(0, 5);
  assert.ok(s(.33) < .3); assert.ok(s(.45) > 4, 'just past the limit ' + s(.45)); assert.ok(s(1) > 6.5); assert.ok(s(.52, true) < s(.52) * .6);
});
