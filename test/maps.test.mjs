// What every map has to be: baked fresh, whole to walk through, fair to both sides, nowhere to fall out or get stuck, no heavier than the
// town. A new map in maps/index.js is tested without another line here. The last part is about everybody in a match being on one map.
import test from 'node:test'; import assert from 'node:assert/strict'; import { inflateRawSync } from 'node:zlib'; import { availableParallelism } from 'node:os'; import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
globalThis.document ??= { hidden: false }; const { Game } = await import('../public/js/game.js'), { World, newBody, step, MOVE } = await import('../public/js/physics.js'), { Nav } = await import('../public/js/bots.js');
const { buildGeometry, ATLAS } = await import('../public/js/map.js'), { B } = await import('../public/js/rounds.js'), { MAPS, isMap, loadMap, mapInfo, publicCode, publicMatch } = await import('../public/js/maps/index.js');
const { createSim } = await import('../public/js/sim.js'), { rng } = await import('../public/js/sim/common.js'), THREE = await import('../public/js/vendor/three.module.min.js');
const real = Math.random, noop = new Proxy(() => {}, { get: (t, k) => (k === 'settings' ? { fov: 90 } : noop), apply: () => undefined }), ui = new Proxy({}, { get: (t, k) => (k === 'settings' ? { fov: 90 } : () => {}) });
const game = map => new Game({ R: { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), actorMaterial: new THREE.MeshBasicMaterial(), sampleLight() {}, setFov() {}, fx: noop, blobs: noop }, A: noop, ui, world: new World(map.build(), map), view: Object.assign(Object.create(noop), { light: { sun: 1, r: 0, g: 0, b: 0 }, setVisible() {}, equip() {}, muzzleWorld(c, v) { v.set(0, 0, 0); }, ejectWorld() {}, setTeam() {}, fire() {}, reload() {}, cancelReload() {}, melee() {}, throwNade() {} }) });
const TOWN = { tris: 56172, brushes: 1188, bytes: 497e3 }; // the measure for the others
// One long bomb match between bots, played in a thread of its own: money makes rounds hang together, so it takes several to judge a map
async function match(id, seed) {
  Math.random = rng(seed); const m = await loadMap(id), { x: X, z: Z } = m.bounds, g = game(m), out = { att: 0, def: 0, a: 0, b: 0, kills: 0, error: '' }, trail = new Map(); let was = 0, rs = -1, sa = 0, sb = 0, planted = false;
  await g.start({ net: null, code: 'x', name: 'A', gameMode: 'bomb', bots: 9, difficulty: 2, loadout: { primary: 0, secondary: 5 }, watch: true, map: id }); const { rules } = g.bomb;
  for (let i = 0; i < 128 * 60 * 22 && !out.error; i++) {
    g.tick(++g.n); const M = g.match; if (M.rs === 1 && rules.bomb.state === B.planted && !planted) { planted = true; const n = m.sites.findIndex(s => Math.hypot(s.x - rules.bomb.x, s.z - rules.bomb.z) < 400); if (n < 0) out.error = 'planted off the sites'; else out[n ? 'b' : 'a']++; }
    if (M.rs === 2 && rs === 1) { const k = g.list.reduce((s, e) => s + e.kills, 0); out.kills += k < was ? k : k - was; was = k; // a new match starts from nothing
      if (M.sa > sa) out.def++; else if (M.sb > sb) out.att++; } if (M.rs === 0) planted = false; sa = M.sa; sb = M.sb; rs = M.rs;
    if (i % 128 === 0) for (const e of g.list) if (e.alive) {
      const b = e.body, t = trail.get(e) ?? {}, c = e.brain.cmd, where = `at ${[b.x, b.y, b.z].map(Math.round)}, seed ${seed}`; trail.set(e, t); if (!(Math.abs(b.x) < X && Math.abs(b.z) < Z && b.y > -6)) out.error = `${e.id} is out ${where}`;
      if (M.rs !== 1 || !(Math.abs(c.f) + Math.abs(c.s) > .5) || !(Math.hypot(b.x - t.x, b.z - t.z) < 24)) { t.x = b.x; t.z = b.z; t.n = 0; } else if (++t.n >= 20) out.error = `${e.id} runs on the spot ${where}`;
    }
  }
  g.stop(); return out;
}
if (!isMainThread) { const { job } = workerData; parentPort.postMessage(await match(...job).catch(e => ({ error: String(e?.stack || e) }))); process.exit(0); }
const jobs = [], played = {}; for (const { id } of MAPS) played[id] = [11, 12, 13, 14].map(seed => new Promise(done => jobs.push([[id, seed], done])));
const next = () => { const j = jobs.shift(); if (!j) return; const w = new Worker(new URL(import.meta.url), { workerData: { job: j[0] } }); w.once('message', j[1]); w.once('error', e => j[1]({ error: String(e) })); w.once('exit', next); }; for (let i = Math.min(8, Math.max(2, availableParallelism() - 3)); i > 0; i--) next();
const maps = await Promise.all(MAPS.map(m => loadMap(m.id)));

for (const m of maps) {
  const { NAV, LIGHTMAP, LAYOUT, LIGHT } = m.baked, brushes = m.build(), w = new World(brushes, m), nav = new Nav(NAV, m.poi), { x: X, z: Z } = m.bounds, at = (x, y, z) => nav.nearest(x, y, z);
  const inSpawn = m.spawns.map(a => NAV.map((n, i) => i).filter(i => { const n = NAV[i]; return n.length >= 9 && n[0] >= a.x0 && n[0] <= a.x1 && n[2] >= a.z0 && n[2] <= a.z1 && Math.abs(n[1] - (a.y || 0)) <= 20; })); // as Game.pickSpawn sees it
  const walk = (a, b) => { const p = []; nav.path(a, b, p); let s = 0; for (let i = 1; i < p.length; i++) s += Math.hypot(nav.x[p[i]] - nav.x[p[i - 1]], nav.z[p[i]] - nav.z[p[i - 1]]); return s; }, median = a => a.sort((p, q) => p - q)[a.length >> 1];

  test(`${m.id}: baked fresh, and no heavier than the town`, () => {
    const g = buildGeometry(brushes, w, m.bounds); assert.equal(g.layout, LAYOUT, `stale: npm run bake ${m.id}`); assert.equal(inflateRawSync(Buffer.from(LIGHTMAP, 'base64')).length, ATLAS * g.height); assert.ok(LIGHT.length > 0);
    assert.ok(X % 64 === 0 && Z % 64 === 0 && X <= 1920 && Z <= 1920, 'bounds: multiples of 64, and positions in messages end at 2000');
    assert.ok(g.idx.length / 3 <= TOWN.tris * 1.1, `${g.idx.length / 3} triangles`); assert.ok(brushes.length <= TOWN.brushes * 1.15, `${brushes.length} brushes`); assert.ok(LIGHTMAP.length + LIGHT.length <= TOWN.bytes * 1.15, `${LIGHTMAP.length + LIGHT.length} bytes of light`);
  });
  test(`${m.id}: one connected level that is true to its walls, both sites and every named place on it`, () => {
    const seen = new Set([0]), q = [0]; while (q.length) for (const j of NAV[q.pop()].slice(3)) if (!seen.has(j)) { seen.add(j); q.push(j); } assert.equal(seen.size, NAV.length); assert.ok(NAV.length > 600);
    for (const n of NAV) { // the graph is not in the layout hash: a wall moved without a bake shows here
      assert.ok(!w.solidAt(n[0], n[1] + 40, n[2]) && w.trace(n[0], n[1] + 38, n[2], n[0], n[1] + 12, n[2], 16, 36, 16).f < 1, `node ${n.slice(0, 3)}`);
      for (const j of n.slice(3)) { const o = NAV[j], y = Math.max(n[1], o[1]) + 44; assert.ok(w.clear(n[0], y, n[2], o[0], y, o[2]), `${n.slice(0, 3)} to ${o.slice(0, 3)}`); }
    }
    assert.deepEqual(m.sites.map(s => s.name), ['A', 'B']); for (const s of m.sites) assert.ok(NAV.filter(n => n[0] > s.x0 && n[0] < s.x1 && n[2] > s.z0 && n[2] < s.z1 && Math.abs(n[1] - (s.y || 0)) < 20).length >= 10, `site ${s.name} has room`);
    const ok = (what, x, y, z) => { const i = at(x, y, z), d = Math.hypot(nav.x[i] - x, nav.z[i] - z); assert.ok(d < 64 && Math.abs(nav.y[i] - y) <= 32, `${what} ${[x, y, z]}: nearest ground ${[nav.x[i], nav.y[i], nav.z[i]]}`); };
    m.plan.sites.forEach((s, k) => { for (const [job, n] of [['rally', 5], ['plant', 3], ['hold', 5], ['guard', 5], ['stage', 4]]) { assert.equal(s[job].length, n, job); for (const p of s[job]) ok(`${'AB'[k]} ${job}`, p[0], p[4] || 0, p[1]); }
      const S = m.sites[k]; for (const p of s.plant) assert.ok(p[0] > S.x0 && p[0] < S.x1 && p[1] > S.z0 && p[1] < S.z1, 'plant inside the site'); });
    assert.equal(m.plan.mid.length, 2); for (const p of m.plan.mid) ok('mid', p[0], p[4] || 0, p[1]); assert.ok(m.plan.safe.length >= 3); for (const p of m.plan.safe) ok('safe', p[0], p[4] || 0, p[1]); for (const p of m.poi) ok('poi', p[0], p[1], p[2]);
    for (const s of m.sites) assert.ok(m.plan.safe.some(p => Math.hypot(p[0] - s.x, p[1] - s.z) > 1100), 'somewhere to run from the bomb');
  });
  test(`${m.id}: spawns are roomy, out of each other's sight, and the defenders are at both sites first`, () => {
    for (const s of inSpawn) { assert.ok(s.length >= 16, `${s.length} places`); for (const i of s) { const [x, y, z] = NAV[i]; assert.ok(!w.trace(x, y + 37, z, x, y + 37, z, 16, 36, 16).startSolid, `in a wall at ${[x, y, z]}`); } }
    for (const i of inSpawn[0]) for (const j of inSpawn[1]) for (const h of [40, 64]) assert.ok(!w.clear(nav.x[i], nav.y[i] + h, nav.z[i], nav.x[j], nav.y[j] + 64, nav.z[j]), `${NAV[i].slice(0, 3)} sees ${NAV[j].slice(0, 3)}`);
    for (const s of m.sites) { const to = at(s.x, s.y || 0, s.z), [a, d] = inSpawn.map(l => median(l.filter((_, i) => i % 3 === 0).map(i => walk(i, to)))); assert.ok(d < a - 400, `${s.name}: attackers ${a | 0}, defenders ${d | 0}`); assert.ok(a < 3600); }
  });
  test(`${m.id}: running and jumping blindly for hours, nobody gets out, into a wall or stuck`, () => {
    const r = rng(41), been = new Set(), cmd = { f: 1, s: 0, yaw: 0, jump: false, duck: false, walk: false, max: 250, autoHop: true }, DT = 1 / 64;
    for (let k = 0; k < 150; k++) {
      const n = NAV[r() * NAV.length | 0], b = newBody(n[0], n[1] + .5, n[2]); let far = 0, x = b.x, z = b.z, yaw = r() * 6.28;
      for (let i = 1; i <= 64 * 40; i++) {
        if (i % 48 === 0 && (r() < .3 || Math.hypot(b.vx, b.vz) < 90)) yaw = r() * 6.28; cmd.yaw = yaw; cmd.f = 1; cmd.s = 0; cmd.jump = r() < .06; cmd.duck = k % 5 === 0 && i % 300 < 60; step(w, b, cmd, DT);
        assert.ok(Math.abs(b.x) <= X && Math.abs(b.z) <= Z && b.y > -6, `out at ${[b.x, b.y, b.z].map(Math.round)}`);
        if (i % 16 === 0) been.add(at(b.x, b.y, b.z)); far = Math.max(far, Math.hypot(b.x - x, b.z - z)); if (i % 640 === 0) { assert.ok(far > 60, `stuck at ${[b.x, b.y, b.z].map(Math.round)}`); far = 0; x = b.x; z = b.z; }
      }
      const h = b.hy ?? 36; assert.ok(!w.solidAt(b.x, b.y + h, b.z), 'in a wall');
    }
    assert.ok(been.size > NAV.length * .85, `${been.size} of ${NAV.length} places seen`);
  });
  test(`${m.id}: bots play whole bomb matches, neither side has it easy, nobody leaves the level or runs into a wall for long`, async () => {
    const all = await Promise.all(played[m.id]), sum = k => all.reduce((n, r) => n + r[k], 0), n = sum('def') + sum('att'), share = sum('att') / n; for (const r of all) assert.equal(r.error, '');
    console.log(`  ${m.id}: ${n} rounds, attackers win ${(share * 100).toFixed(0)}%, planted at A ${sum('a')} times, at B ${sum('b')}`); assert.ok(n >= 100, `${n} rounds`); assert.ok(share > .25 && share < .75, `attackers win ${share}`); assert.ok(sum('a') && sum('b'), 'both sites are played'); assert.ok(sum('kills') > n / 3);
  });
  test(`${m.id}: the other modes work, everybody starts on his own side`, async () => {
    for (const mode of ['ffa', 'tdm', 'elim']) {
      Math.random = rng(5); const g = game(m); await g.start({ net: null, code: 'x', name: 'A', gameMode: mode, bots: 9, difficulty: 2, loadout: { primary: 0, secondary: 5 }, watch: true, map: m.id });
      if (mode === 'elim') for (const e of g.list) assert.ok(m.spawns.some(a => e.body.x >= a.x0 && e.body.x <= a.x1 && e.body.z >= a.z0 && e.body.z <= a.z1), 'in a spawn'); let i = 0; for (; i < 128 * 240 && g.list.reduce((s, e) => s + e.kills, 0) < 6; i++) g.tick(++g.n);
      assert.ok(g.list.reduce((s, e) => s + e.kills, 0) >= 6, `${mode}: no fighting`); g.stop();
    }
    Math.random = real;
  });
  test(`${m.id}: loose things lie still where they were put, and give their memory back`, async () => {
    const R = { scene: new THREE.Scene(), actorMaterial: new THREE.MeshBasicMaterial(), lanterns: { mesh: new THREE.Object3D(), glow: null }, sampleLight: (x, y, z, o) => Object.assign(o, { sun: 1, r: .4, g: .4, b: .4 }) }, S = await createSim({ R, brushes, map: m, onSound() {} });
    assert.ok(S && S.props.length >= 30, `${S?.props.length} props`); assert.equal(S.lamps.length, m.lamps.length); const was = S.props.map(p => ({ ...p.body.translation() })); for (let i = 0; i < 180; i++) S.step(1 / 60);
    S.props.forEach((p, i) => { const a = p.body.translation(), d = Math.hypot(a.x - was[i].x, a.y - was[i].y, a.z - was[i].z) / .0254; assert.ok(d < 14, `${p.kind ?? p.name ?? i} at ${[was[i].x, was[i].y, was[i].z].map(v => Math.round(v / .0254))} went ${d.toFixed(0)} inches`); }); S.dispose(); assert.equal(R.scene.children.length, 0);
  });
}

// ---------------------------------------------------------------- one match, one map
test('ids from outside are compared, never used as a path; public codes tell maps and modes apart', async () => {
  for (const id of ['', null, undefined, 5, {}, [], ['town'], '../town', './town.js', 'TOWN', '__proto__', 'constructor', 'town.baked', 'https://x/y.js']) { assert.equal(isMap(id), false); assert.equal(await loadMap(id), null); } assert.equal(mapInfo('nope').id, 'town');
  const codes = new Map(); assert.equal(new Set(MAPS.map(m => m.key)).size, MAPS.length); assert.deepEqual(['ffa', 'tdm', 'elim', 'bomb'].map(k => publicCode('town', k)), ['public', 'publicteam', 'publicelim', 'publicbomb'], 'as they always were');
  for (const { id, key, name, line } of MAPS) { assert.match(id, /^[a-z]{2,12}$/); assert.match(key, /^[a-z]$/); assert.ok(name && line.length < 60, 'one line in the menu'); for (const mode of ['ffa', 'tdm', 'elim', 'bomb']) for (const n of ['', 2, 9]) { const c = publicCode(id, mode) + n; assert.match(c, /^[a-z0-9]{1,12}$/); assert.ok(!codes.has(c), c); codes.set(c, 1); assert.deepEqual(publicMatch(c), { map: id, mode, n: n || 1 }); } }
  for (const c of ['publics', 'public0', 'public22', 'dune7', 'publicfq', '']) assert.equal(publicMatch(c), null, c);
});
class Hub { constructor() { this.c = []; this.q = []; } send(from, o) { const s = JSON.stringify(o); for (const n of this.c) if (n !== from) this.q.push([n, from.id, s]); } pump() { const q = this.q; this.q = []; for (const [n, id, s] of q) if (this.c.includes(n)) n.onState(id, JSON.parse(s), performance.now()); } }
const client = (hub, id, map) => { const g = game(map), net = { kind: 'ws', id, ping: 30, onState() {}, onLeave() {}, async join() { if (!hub.c.includes(net)) hub.c.push(net); }, leave() { hub.c = hub.c.filter(x => x !== net); for (const o of hub.c) o.onLeave(id); }, send(o) { hub.send(net, o); } }; return { g, net }; };
const ask = (c, map, x = {}) => c.g.start({ net: c.net, code: 'x', name: c.net.id, gameMode: 'tdm', bots: 2, difficulty: 1, loadout: { primary: 0, secondary: 5 }, map, ...x });
const spin = async (hub, cs, ms, until) => { for (const t0 = performance.now(); performance.now() - t0 < ms && !until?.();) { await new Promise(r => setTimeout(r, 15)); for (const c of cs) if (c.g.active && c.g.match && c.g.me?.life) { c.g.tick(++c.g.n); c.g.sendState(); } hub.pump(); } };
const [m0, m1] = maps, other = m1 ?? m0;
test('a newcomer who picked another map plays on the host\'s, and has it before he spawns', { skip: maps.length < 2 }, async () => {
  const hub = new Hub(), a = client(hub, 'a1', m1), b = client(hub, 'b2', m0), order = []; let done; const spawn = b.g.spawn.bind(b.g), open = b.g.openMap; b.g.spawn = e => { order.push('spawn ' + b.g.world.map.id); return spawn(e); }; b.g.openMap = id => { order.push('open ' + id); return open(id); };
  let p = ask(a, m1.id).then(v => { done = v; }); await spin(hub, [a], 9000, () => done !== undefined); await p; assert.equal(done, true); done = undefined;
  p = ask(b, m0.id).then(v => { done = v; }); await spin(hub, [a, b], 9000, () => done !== undefined); await p; assert.equal(done, true); assert.equal(b.g.world.map.id, m1.id); assert.equal(order[0], 'open ' + m1.id); assert.ok(order.filter(o => o.startsWith('spawn')).every(o => o.endsWith(m1.id)));
  await spin(hub, [a, b], 400); assert.equal(b.g.bots?.nav ?? b.g.nav.count, m1.baked.NAV.length); assert.ok(a.g.ents.has('b2') && b.g.ents.has('a1')); assert.equal(a.g.match.id, b.g.match.id);
  a.g.stop(); b.g.stop();
});
test('a peer on another map, an unknown one or none at all neither moves anybody nor shows up', async () => {
  const hub = new Hub(), a = client(hub, 'a1', other); let done; const p = ask(a, other.id, { bots: 0 }).then(v => { done = v; }); await spin(hub, [a], 9000, () => done !== undefined); await p; const moved = []; a.g.follow = id => moved.push(id);
  const base = { n: 'Eve', j: 1e15, t: 0, s: [0, 0, 0, 0, 0, 17, 0, 100, 0, 0, 1, 1, 100], b: [], e: [] }; let t = performance.now(); // joined after a1, so never the host
  for (const w of [m0.id === other.id ? 'nowhere' : m0.id, '../../server', '__proto__', 7, {}, ['town'], null]) { for (let i = 0; i < 4; i++) assert.doesNotThrow(() => a.net.onState('eve', { ...base, w, t: ++t }, t)); a.g.tick(++a.g.n); assert.equal(a.g.ents.has('eve'), false, String(w)); assert.equal(a.g.world.map.id, other.id); } assert.deepEqual(moved, []); assert.equal(a.g.hostId, 'a1');
  a.net.onState('eve', { ...base, w: other.id, t: ++t }, t); a.net.onState('eve', { ...base, w: other.id, t: ++t }, t); assert.equal(a.g.ents.has('eve'), true, 'on the same map he does'); a.g.stop();
});
test('a match on a map this version does not know: turned away, not let in blind', async () => {
  const hub = new Hub(), a = client(hub, 'a1', m0); let done, t = 0; const p = ask(a, m0.id).then(v => { done = v; }); await new Promise(r => setTimeout(r, 20));
  for (const t0 = performance.now(); done === undefined && performance.now() - t0 < 9000;) { a.net.onState('host', { n: 'Neu', j: 1, w: 'moonbase', t: ++t, s: [0, 0, 0, 0, 0, 17, 0, 100, 0, 0, 1, 1, 100], b: [], e: [], m: ['x', 0, 1, 99, 0, 1, 0, 0, 0, 0, 0] }, performance.now()); await new Promise(r => setTimeout(r, 30)); } await p; assert.equal(done, 'map'); assert.equal(a.g.active, false);
});
test('two open the same match at once with different maps: both end on one', { skip: maps.length < 2 }, async () => {
  const hub = new Hub(), a = client(hub, 'a1', m0), b = client(hub, 'b2', m1); let n = 0; const ps = [ask(a, m0.id).then(() => n++), ask(b, m1.id).then(() => n++)]; await spin(hub, [a, b], 9000, () => n === 2); await Promise.all(ps);
  await spin(hub, [a, b], 9000, () => a.g.world.map.id === b.g.world.map.id && a.g.me?.life && b.g.me?.life && a.g.match && b.g.match && a.g.ents.has('b2') && b.g.ents.has('a1')); assert.equal(a.g.world.map.id, b.g.world.map.id); assert.equal(a.g.match.id, b.g.match.id); assert.equal([a, b].filter(c => c.g.host).length, 1); a.g.stop(); b.g.stop();
});
