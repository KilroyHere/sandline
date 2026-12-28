import test from 'node:test'; import assert from 'node:assert/strict'; import { Pacer } from '../public/js/pace.js';
// A display with vsync and a GPU whose frame time is fixed + pixels * scale^2 (ms), with a little noise and heavier moments.
function play({ hz, fixed, pixels, geo = 0, max = 2, start = 1.5, seconds = 60, calm = () => false }) {
  let scale = start, detail = 1, resizes = [], seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, P = 1 / hz, late = [], T = [];
  const p = new Pacer({ limits: () => [.7, max], apply: s => { scale = s; resizes.push(t); }, lighten: () => detail > .25 && (detail = Math.max(.25, detail * .6), true), scale }); let t = 0, prev = 0, free = 0;
  while (t < seconds) { // next refresh at which the GPU is free
    t += P; if (free > t) continue; if (p.skip()) continue; const dt = t - prev; prev = t; p.frame(dt, calm(t)); T.push(t); late.push(dt); const cost = (fixed + geo * detail + pixels * scale * scale) * (.93 + rnd() * .14) / 1000; free = t + cost - P * .02; }
  const tail = late.slice(late.length * .5 | 0), m = tail.reduce((a, b) => a + b) / tail.length; return { fps: 1 / m, uneven: tail.filter(d => Math.abs(d - m) > m * .3).length / tail.length, scale, detail, every: p.every, resizes };
}
test('a fast laptop at 120 Hz keeps 120 and full detail', () => { const r = play({ hz: 120, fixed: 2, pixels: 1.5 }); assert.ok(r.fps > 118 && r.uneven < .01 && r.detail === 1 && r.scale >= 1.5, JSON.stringify(r)); });
test('a 120 Hz laptop that cannot hold 120 settles on an even rate', () => { for (const pixels of [3, 4, 5, 6]) { const r = play({ hz: 120, fixed: 3, pixels }); assert.ok(r.uneven < .03 && r.fps > 58, pixels + JSON.stringify(r)); assert.ok(r.scale >= 1, 'still sharp ' + r.scale); } });
test('a 60 Hz integrated GPU gives up pixels and holds 60', () => { const r = play({ hz: 60, fixed: 5, pixels: 9 }); assert.ok(r.fps > 58 && r.uneven < .03, JSON.stringify(r)); });
test('when geometry is the limit, models get lighter', () => { const r = play({ hz: 60, fixed: 4, geo: 14, pixels: 1 }); assert.ok(r.fps > 58 && r.detail < 1, JSON.stringify(r)); });
test('resolution never rises during a fight, only in calm moments', () => { const o = { hz: 60, fixed: 3, pixels: 1, start: 1 }; assert.equal(play(o).resizes.length, 0); const r = play({ ...o, seconds: 120, calm: t => t % 20 > 15 }); assert.ok(r.scale > 1 && r.resizes.length <= 5, JSON.stringify(r)); });
