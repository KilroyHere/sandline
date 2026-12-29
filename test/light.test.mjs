// The light map only fits the exact chart layout it was baked for, on every JavaScript engine.
import test from 'node:test'; import assert from 'node:assert/strict'; import { inflateRawSync } from 'node:zlib';
import { World } from '../public/js/physics.js'; import { buildGeometry, ATLAS } from '../public/js/map.js'; import { loadMap } from '../public/js/maps/index.js'; 
const town = await loadMap('town'), { LIGHTMAP, LAYOUT } = town.baked, B = town.build(), g = buildGeometry(B, new World(B), town.bounds);
test('light map matches the chart layout', () => { assert.equal(g.layout, LAYOUT); assert.equal(inflateRawSync(Buffer.from(LIGHTMAP, 'base64')).length, ATLAS * g.height); });
test('every charted corner stays inside its own chart', () => { for (const c of g.charts) for (let i = c.first; i < c.last; i++) { const u = g.lm[i * 2], v = g.lm[i * 2 + 1]; assert.ok(u >= c.x + .49 && u <= c.x + c.w - .49 && v >= c.y + .49 && v <= c.y + c.h - .49); } });
test('layout does not hang on the last digit of a length', () => { // another engine's Math.hypot may round differently
  const real = Math.hypot; try { for (const e of [1e-12, -1e-12]) { Math.hypot = (...a) => real(...a) * (1 + e); assert.equal(buildGeometry(B, new World(B), town.bounds).layout, LAYOUT); } } finally { Math.hypot = real; }
});
