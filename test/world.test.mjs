// The level a player can touch must not change when somebody works on its looks. This fingerprints everything the game rules read
// from maps/town.js and its baked half: solid brushes in order, ballistics, bounds, and the walkable graph that bots and spawns use.
// Decorative brushes (solid: false), colours and texture scales are free. A deliberate level change updates the two hashes below.
import test from 'node:test'; import assert from 'node:assert/strict'; import { createHash } from 'node:crypto';
import { MATS, MAT, SUN } from '../public/js/map.js'; import { loadMap } from '../public/js/maps/index.js';
const town = await loadMap('town'), { bounds: BOUNDS, lamps, palms, baked: { NAV } } = town;
const hash = v => createHash('sha256').update(JSON.stringify(v, (k, x) => typeof x === 'number' ? Math.round(x * 1e4) / 1e4 + 0 : x)).digest('hex').slice(0, 16);
test('solid brushes, ballistics and bounds are unchanged', () => {
  const solid = town.build().filter(b => b.solid !== false).map(b => [[...b.planes], b.min, b.max, b.side, b.top]);
  assert.equal(hash([solid, MATS.slice(0, 12).map(m => [m.skin, m.per, m.ric]), Object.fromEntries(Object.entries(MAT).filter(([, i]) => i < 12)), BOUNDS, SUN, lamps, palms]), 'd22dddb58b64d163');
});
test('navigation graph, and with it the spawn points, is unchanged', () => assert.equal(hash(NAV), '2cd8ae47b7ca85d8'));
