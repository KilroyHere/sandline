// The maps there are. A map is <id>.js plus <id>.baked.js, made by `npm run bake <id>`. Neither is loaded before it is needed, so this
// list carries what the menu shows. An id that came over the network is only ever compared with this list, never made into a path.
// key: one letter of its own, for the codes of public matches.
export const MAPS = [
  { id: 'town', key: 't', name: 'Town', line: 'Desert streets, a raised court and a covered market.', files: () => [import('./town.js'), import('./town.baked.js')] },
  { id: 'harbour', key: 'h', name: 'Harbour', line: 'A stone quay, a warehouse and a street above.', files: () => [import('./harbour.js'), import('./harbour.baked.js')] },
  { id: 'depot', key: 'd', name: 'Depot', line: 'Long lines between wagons, close fights in a dim shed.', files: () => [import('./depot.js'), import('./depot.baked.js')] },
  { id: 'terraces', key: 's', name: 'Terraces', line: 'A hillside village: three levels, a chapel, a mill.', files: () => [import('./terraces.js'), import('./terraces.baked.js')] },
];
export const isMap = id => typeof id === 'string' && MAPS.some(m => m.id === id);
/** The map on this list with that id, or the first one. */
export const mapInfo = id => MAPS.find(m => m.id === id) ?? MAPS[0];

/** Everything about one map: its module (see maps/town.js) with id, name and baked = { LIGHT, LIGHTMAP, LAYOUT, NAV }. Null for an unknown id. */
export async function loadMap(id) {
  if (!isMap(id)) return null; const { key, name, line, files } = mapInfo(id), [m, baked] = await Promise.all(files());
  for (const s of m.default.sites) { s.x = (s.x0 + s.x1) / 2; s.z = (s.z0 + s.z1) / 2; }
  return { id, key, name, line, ...m.default, baked };
}

// Public matches: one per map and mode, so everybody who presses Play finds people who want the same. Twelve letters and digits at most.
// The town keeps the codes it had when it was the only map. Quick play adds a digit when a match is full.
const MODE_KEY = { ffa: 'f', tdm: 't', elim: 'e', bomb: 'b' }, FIRST = { ffa: 'public', tdm: 'publicteam', elim: 'publicelim', bomb: 'publicbomb' };
export const publicCode = (map, mode) => { const k = MODE_KEY[mode] ? mode : 'ffa'; return map === MAPS[0].id || !isMap(map) ? FIRST[k] : 'public' + MODE_KEY[k] + mapInfo(map).key; };
/** The other way round: { map, mode, n } of a public code, or null. */
export function publicMatch(code) {
  for (const { id } of MAPS) for (const mode in MODE_KEY) { const c = publicCode(id, mode); if (code === c || code.startsWith(c) && /^[2-9]$/.test(code.slice(c.length))) return { map: id, mode, n: +code.slice(c.length) || 1 }; }
  return null;
}
