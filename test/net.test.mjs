import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { EventEmitter, once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import WS from 'ws';
import { createServer } from '../server.js';
import { connect } from '../public/js/net.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

process.on('unhandledRejection', err => { console.error('UNHANDLED', err); process.exitCode = 1; });

async function until(fn, what = 'condition', ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out waiting for ' + what);
    await sleep(5);
  }
}

async function startServer(t, limits, port = 0) {
  const app = createServer({ root: ROOT, limits });
  port = await app.listen(port, '127.0.0.1');
  t.after(() => app.close());
  return { app, port, ws: `ws://127.0.0.1:${port}/ws` };
}

// A bare protocol client.
async function raw(t, url) {
  const ws = new WS(url);
  const c = { ws, msgs: [], states: {}, frames: 0, left: [], lobby: null, code: 0, tell: o => ws.send(JSON.stringify(o)), state: o => ws.send('s' + JSON.stringify(o)) };
  ws.on('message', d => {
    const m = JSON.parse(d);
    c.msgs.push(m);
    if (m.t === 's') { c.frames++; Object.assign(c.states, m.p); }
    if (m.t === 'left') c.left.push(m.id);
    if (m.t === 'lobby') c.lobby = m.l;
  });
  ws.on('close', code => { c.code = code; });
  ws.on('error', () => {});
  t.after(() => ws.terminate());
  await once(ws, 'open');
  c.find = async type => until(() => c.msgs.find(m => m.t === type), type);
  c.hi = async (extra = {}) => { c.tell({ t: 'hi', ...extra }); const m = await c.find('hi'); c.id = m.id; c.key = m.key; return m; };
  c.join = async code => { c.msgs.length = 0; c.tell({ t: 'join', c: code, j: 7 }); return until(() => c.msgs.find(m => m.t === 'joined' || m.t === 'no'), 'join answer'); };
  return c;
}

const request = (port, target, { method = 'GET', headers = {} } = {}) => new Promise((resolve, reject) => {
  http.request({ port, host: '127.0.0.1', path: target, method, headers, agent: false }, res => {
    const parts = [];
    res.on('data', d => parts.push(d)).on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
  }).on('error', reject).end();
});

// ---------------------------------------------------------------- server

test('static files: types, compression, etag, methods', async t => {
  const { port } = await startServer(t);
  const plain = await request(port, '/js/physics.js?x=1');
  assert.equal(plain.status, 200);
  assert.match(plain.headers['content-type'], /^text\/javascript/);
  assert.equal(plain.headers['content-encoding'], undefined);
  for (const [accept, enc, open] of [['gzip, br', 'br', zlib.brotliDecompressSync], ['gzip, br;q=0', 'gzip', zlib.gunzipSync]]) {
    const r = await request(port, '/js/physics.js', { headers: { 'accept-encoding': accept } });
    assert.equal(r.headers['content-encoding'], enc);
    assert.ok(r.body.length < plain.body.length);
    assert.deepEqual(open(r.body), plain.body);
    const again = await request(port, '/js/physics.js', { headers: { 'accept-encoding': accept, 'if-none-match': r.headers.etag } });
    assert.equal(again.status, 304);
    assert.equal(again.body.length, 0);
  }
  const head = await request(port, '/js/physics.js', { method: 'HEAD' });
  assert.equal(Number(head.headers['content-length']), plain.body.length);
  assert.equal(head.body.length, 0);
  assert.equal((await request(port, '/js/physics.js', { method: 'POST' })).status, 405);
  assert.equal((await request(port, '/js')).status, 404);
  assert.equal(JSON.parse((await request(port, '/api/hello')).body).sandline, 1);
});

test('path traversal is refused', async t => {
  const { port } = await startServer(t);
  for (const p of ['/../server.js', '/..%2fserver.js', '/%2e%2e/server.js', '/js/../../server.js', '/js/..%5c..%5cserver.js',
    '/%2e%2e%2f%2e%2e%2f%2e%2e%2f%2e%2e%2fetc/passwd', '//etc/passwd', '/%00', '/%zz', '/.gitignore']) {
    const r = await request(port, p);
    assert.equal(r.status, 404, p);
    assert.equal(String(r.body), 'Not found', p);
  }
});

test('upgrades outside /ws are refused', async t => {
  const { port } = await startServer(t);
  const ws = new WS(`ws://127.0.0.1:${port}/other`);
  const [err] = await once(ws, 'error');
  assert.match(err.message, /404/);
});

test('relay: batching, isolation, latecomer, leave, lobby counts', async t => {
  const { ws } = await startServer(t);
  const [a, b, c, other, watcher] = await Promise.all(Array.from({ length: 5 }, () => raw(t, ws)));
  for (const x of [a, b, c, other]) await x.hi();
  assert.equal((await a.join('one')).c, 'one');
  await b.join('one');
  await other.join('two');
  a.state({ x: 1 }); b.state({ x: 2 }); other.state({ x: 9 });
  await until(() => a.states[b.id] && b.states[a.id], 'exchange');
  assert.deepEqual(a.states[b.id], { x: 2 });
  assert.equal(a.states[other.id], undefined);

  // latecomer gets the cached states straight away
  assert.deepEqual((await c.join('one')).p.sort(), [a.id, b.id].sort());
  await until(() => c.states[a.id] && c.states[b.id], 'cached states');
  await until(() => watcher.lobby?.length === 2, 'lobby');
  assert.deepEqual(watcher.lobby, [{ code: 'one', players: 3 }, { code: 'two', players: 1 }]);

  // a burst of updates arrives as few frames, ending on the newest value
  await sleep(50);
  const before = c.frames;
  for (let i = 1; i <= 20; i++) { a.state({ n: i }); b.state({ n: i }); }
  await until(() => c.states[a.id].n === 20 && c.states[b.id].n === 20, 'latest');
  assert.ok(c.frames - before <= 4, `${c.frames - before} frames`);

  b.ws.close();
  await until(() => a.left.includes(b.id) && c.left.includes(b.id), 'left');
  a.tell({ t: 'leave' });
  await until(() => c.left.includes(a.id), 'explicit leave');
  await until(() => watcher.lobby.find(l => l.code === 'one')?.players === 1, 'lobby after leaving');
});

test('relay: bad codes, malformed input and a full room', async t => {
  const { ws } = await startServer(t, { maxPlayers: 2 });
  const [a, b, c] = await Promise.all([raw(t, ws), raw(t, ws), raw(t, ws)]);
  for (const x of [a, b, c]) await x.hi();
  assert.equal((await a.join('No!')).r, 'bad_code');
  await a.join('x'); await b.join('x');
  assert.equal((await c.join('x')).r, 'full');
  for (const junk of ['s{"a":', 's[1]', 's1', 'snull', 's{}},"evil":{"a":1}', '{', 'null', '[]', '']) a.ws.send(junk);
  a.ws.send(Buffer.from([1, 2, 3]));
  a.state({ ok: 1 });
  await until(() => b.states[a.id]?.ok, 'valid state after junk');
  assert.deepEqual(Object.keys(b.states), [a.id]);
});

test('relay: oversize frames disconnect the sender only', async t => {
  const { ws } = await startServer(t);
  const [a, b] = await Promise.all([raw(t, ws), raw(t, ws)]);
  await a.hi(); await b.hi(); await a.join('x'); await b.join('x');
  a.state({ s: 'x'.repeat(4000) });
  await until(() => b.states[a.id], 'large but legal state');
  a.state({ s: 'x'.repeat(5000) });
  await until(() => a.code, 'close');
  assert.equal(a.code, 1009);
  await until(() => b.left.includes(a.id), 'left');
  assert.equal(b.ws.readyState, 1);
});

test('relay: rate limit drops excess, then disconnects', async t => {
  const { ws } = await startServer(t, { rate: 1, burst: 10, maxStrikes: 50 });
  const [a, b] = await Promise.all([raw(t, ws), raw(t, ws)]);
  await a.hi(); await b.hi(); await a.join('x'); await b.join('x');
  for (let i = 0; i < 30; i++) a.state({ i });
  await until(() => b.states[a.id], 'some state');
  await sleep(100);
  assert.ok(b.states[a.id].i < 15);
  assert.equal(a.ws.readyState, 1);
  for (let i = 0; i < 60; i++) a.state({ i });
  await until(() => a.code, 'close');
  assert.equal(a.code, 1008);
});

test('relay: silent peers are removed', async t => {
  const { ws, port } = await startServer(t, { heartbeatMs: 50, deadMs: 400 });
  const a = await raw(t, ws), b = await raw(t, ws);
  await a.hi(); await b.hi(); await a.join('x'); await b.join('x');
  a.state({ i: 0 }); b.state({ i: 0 });
  await until(() => b.states[a.id], 'first');
  // a TCP peer that upgrades and then never answers pings
  const sock = net.connect(port, '127.0.0.1');
  t.after(() => sock.destroy());
  sock.on('error', () => {});
  sock.write('GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: MDEyMzQ1Njc4OWFiY2RlZg==\r\n\r\n');
  sock.resume();
  await until(() => sock.destroyed || sock.readableEnded, 'removal of the dead peer', 3000);
});

test('relay: a congested client is skipped and catches up with the newest states only', async t => {
  const { app } = await startServer(t, { tickMs: 5 });
  const fake = () => {
    const ws = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0, got: [], ping() {}, close() {}, terminate() {} });
    ws.send = d => { const m = JSON.parse(d); if (m.t === 's') ws.got.push(m.p); if (m.t === 'hi') ws.id = m.id; };
    ws.say = s => ws.emit('message', Buffer.from(s), false);
    app.relay.accept(ws);
    ws.say('{"t":"hi"}');
    ws.say('{"t":"join","c":"x"}');
    return ws;
  };
  const a = fake(), slow = fake(), fast = fake();
  slow.bufferedAmount = 1e6;
  for (let i = 1; i <= 5; i++) { a.say(`s{"i":${i}}`); await sleep(12); }
  assert.deepEqual(slow.got, []);
  assert.ok(fast.got.length >= 4);
  slow.bufferedAmount = 0;
  await until(() => slow.got.length, 'catching up');
  assert.deepEqual(slow.got, [{ [a.id]: { i: 5 } }]);
  assert.deepEqual(a.got, []); // never echoed when alone in the batch
});

test('relay: an id can be resumed with its key only, without a leave notice', async t => {
  const { ws } = await startServer(t);
  const a = await raw(t, ws), b = await raw(t, ws);
  await a.hi(); await b.hi(); await a.join('x'); await b.join('x');
  a.state({ x: 1 });
  await until(() => b.states[a.id], 'state');
  const thief = await raw(t, ws);
  await thief.hi({ id: a.id, key: 'nope' });
  assert.notEqual(thief.id, a.id);
  const again = await raw(t, ws);
  await again.hi({ id: a.id, key: a.key });
  assert.equal(again.id, a.id);
  await again.join('x');
  await until(() => a.code, 'old connection closed');
  again.state({ x: 2 });
  await until(() => b.states[a.id].x === 2, 'state from the resumed connection');
  assert.deepEqual(b.left, []);
});

// ---------------------------------------------------------------- client

// Replaces globals for one test. The original is restored even if a test stubs the same name twice.
const originals = new Map();
function stub(t, values) {
  for (const [k, value] of Object.entries(values)) {
    if (!originals.has(k)) originals.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
    Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
    t.after(() => {
      const old = originals.get(k);
      if (old) Object.defineProperty(globalThis, k, old); else delete globalThis[k];
    });
  }
}

async function client(t, opts) {
  const n = await connect(opts);
  const c = { n, states: {}, left: [], status: [], kinds: [], lobby: [], times: [] };
  n.onState = (id, obj, at) => { c.states[id] = obj; c.times.push(at); };
  n.onLeave = id => c.left.push(id);
  n.onStatus = s => c.status.push(s);
  n.onKind = k => c.kinds.push(k);
  c.off = n.lobby(l => { c.lobby = l; });
  t.after(() => n.close());
  return c;
}

const at = port => new URL(`http://127.0.0.1:${port}/`);

test('client over ws: detection, exchange, pacing, ping, lobby, leave', async t => {
  const { port } = await startServer(t);
  stub(t, { location: at(port) });
  const a = await client(t), b = await client(t);
  assert.equal(a.n.kind, 'ws');
  assert.ok(a.n.id && a.n.id.length <= 24 && a.n.id !== b.n.id);
  assert.equal(await a.n.join('BAD'), false);
  assert.equal(a.n.error, 'bad_code');
  assert.equal(await a.n.join('duel'), true);
  assert.equal(await b.n.join('duel'), true);
  const shared = { i: 0 }; // reused object, like the game does
  const t0 = performance.now();
  while (performance.now() - t0 < 500) { shared.i++; a.n.send(shared); await sleep(2); }
  const last = shared.i;
  await until(() => b.states[a.n.id]?.i === last, 'newest state');
  assert.ok(b.times.length <= 20 && b.times.length >= 7, `${b.times.length} updates in 500 ms`);
  assert.ok(Math.abs(b.times.at(-1) - performance.now()) < 200);
  assert.deepEqual(b.n.peers(), [a.n.id]);
  assert.deepEqual(a.n.peers(), []); // b has not published anything
  await until(() => a.n.ping !== null, 'ping');
  assert.ok(a.n.ping < 200);
  await until(() => a.lobby[0]?.players === 2, 'lobby');
  a.n.leave();
  await until(() => b.left.includes(a.n.id), 'left');
  assert.deepEqual(b.n.peers(), []);
});

test('client over ws: bad states never throw, callbacks may', async t => {
  const { port } = await startServer(t);
  stub(t, { location: at(port), console: { ...console, warn() {}, error() {} } });
  const a = await client(t), b = await client(t);
  a.n.send({ early: 1 });
  await a.n.join('x'); await b.n.join('x');
  const cyclic = {}; cyclic.self = cyclic;
  for (const bad of [cyclic, undefined, null, 5, 'str', [1], { s: 'é'.repeat(3000) }]) { a.n.send(bad); await sleep(35); }
  const record = b.n.onState;
  b.n.onState = (...args) => { record(...args); throw new Error('from the game'); };
  a.n.send({ ok: 1 });
  await until(() => b.states[a.n.id]?.ok, 'good state');
  await sleep(35);
  a.n.send({ ok: 2 });
  await until(() => b.states[a.n.id].ok === 2, 'still delivering');
  a.n.close();
  a.n.send({});
  assert.equal(await a.n.join('x'), false);
});

test('client over ws: reconnects, rejoins and resends its state', async t => {
  const { app, port } = await startServer(t);
  stub(t, { location: at(port) });
  const a = await client(t), b = await client(t);
  await a.n.join('x'); await b.n.join('x');
  a.n.send({ who: 'a' }); b.n.send({ who: 'b' });
  await until(() => a.states[b.n.id] && b.states[a.n.id], 'exchange');
  await app.close();
  await until(() => a.status.at(-1) === 'reconnecting', 'reconnecting');
  const { app: next } = await startServer(t, {}, port);
  await until(() => a.status.at(-1) === 'connected' && b.status.at(-1) === 'connected', 'reconnected', 8000);
  await until(() => a.states[b.n.id]?.who === 'b' && b.states[a.n.id]?.who === 'a', 'states after the restart');
  assert.deepEqual(a.n.peers(), [b.n.id]);
  assert.equal(next.relay.size, 2);

  // a broken connection to a living server keeps the id
  const id = a.n.id;
  a.status.length = 0;
  const RealWS = WebSocket;
  let latest;
  stub(t, { WebSocket: class extends RealWS { constructor(u) { super(u); latest = this; } } });
  const c = await client(t);
  await c.n.join('x');
  c.n.send({ who: 'c' });
  const cid = c.n.id;
  await until(() => a.states[cid], 'c visible');
  latest.close();
  await until(() => c.status.includes('reconnecting') && c.status.at(-1) === 'connected', 'c back');
  assert.equal(c.n.id, cid);
  assert.equal(a.n.id, id);
  await until(() => a.n.peers().includes(cid), 'c present again');
});

test('client over ws: join races and rejoin cycles leave nothing behind', async t => {
  const { app, port } = await startServer(t);
  stub(t, { location: at(port) });
  const a = await client(t), b = await client(t);
  await b.n.join('last');
  b.n.send({ b: 1 });
  const first = a.n.join('first');
  const second = a.n.join('last');
  assert.deepEqual(await Promise.all([first, second]), [false, true]);
  await until(() => a.states[b.n.id], 'state in the right room');
  for (let i = 0; i < 10; i++) { a.n.leave(); assert.equal(await a.n.join('r' + i), true); }
  const pending = a.n.join('zzz');
  a.n.leave();
  assert.equal(await pending, false);
  await until(() => app.relay.rooms === 1, 'only one room left');
  a.n.close(); b.n.close();
  await until(() => app.relay.size === 0, 'sockets closed');
});

test('?ws override: used when it works, ignored when it does not', async t => {
  const { port } = await startServer(t);
  stub(t, { location: new URL(`file:///index.html?ws=ws://127.0.0.1:${port}/ws`) });
  assert.equal((await client(t)).n.kind, 'ws');
  stub(t, { location: new URL('file:///index.html?ws=ws://127.0.0.1:1/ws') });
  assert.equal((await client(t, { relayMs: 100 })).n.kind, 'local');
});

test('a foreign /api/hello or a 404 is not mistaken for our server', async t => {
  stub(t, { location: new URL('http://example.test/'), fetch: async () => new Response('<html>', { status: 200 }) });
  assert.equal((await client(t)).n.kind, 'local');
  stub(t, { fetch: () => { throw new Error('blocked'); } });
  assert.equal((await client(t)).n.kind, 'local');
});

test('BroadcastChannel: exchange, latecomer, lobby, bye, expiry', async t => {
  const a = await client(t), b = await client(t), c = await client(t);
  assert.equal(a.n.kind, 'local');
  assert.equal(a.n.ping, null);
  await a.n.join('x'); await b.n.join('x');
  a.n.send({ a: 1 }); b.n.send({ b: 1 });
  await until(() => a.states[b.n.id]?.b && b.states[a.n.id]?.a, 'exchange');
  assert.deepEqual(c.states, {});
  await c.n.join('x');
  await until(() => c.n.peers().length === 2, 'latecomer');
  await until(() => c.lobby[0]?.players === 3, 'lobby');
  a.n.leave();
  await until(() => b.left.includes(a.n.id), 'leave');
  b.n.close();
  await until(() => c.left.includes(b.n.id), 'bye');

  // a tab that vanishes without saying goodbye, and junk on the channel
  const bc = new BroadcastChannel('sandline-1');
  t.after(() => bc.close());
  for (const junk of [null, 5, {}, { i: 3 }, { i: 'g', k: 's', c: 'x', d: '{' }, { i: 'g', k: 's', c: 'x', d: '[]' }]) bc.postMessage(junk);
  bc.postMessage({ k: 's', i: 'ghost', c: 'x', d: '{"g":1}' });
  await until(() => c.n.peers().includes('ghost'), 'ghost');
  const real = performance.now.bind(performance);
  t.mock.method(performance, 'now', () => real() + 5500);
  await until(() => c.left.includes('ghost'), 'expiry');
});

test('offline when BroadcastChannel is not available', async t => {
  stub(t, { BroadcastChannel: class { constructor() { throw new Error('denied'); } } });
  const a = await client(t);
  assert.equal(a.n.kind, 'offline');
  assert.equal(await a.n.join('x'), true);
  a.n.send({ x: 1 });
  assert.deepEqual(a.n.peers(), []);
  a.n.leave();
});

test('hidden tabs tick from a worker, which is dropped when visible or not allowed', async t => {
  const workers = [];
  const doc = Object.assign(new EventTarget(), { hidden: true });
  stub(t, { document: doc, Worker: class { constructor() { workers.push(this); } terminate() { this.dead = true; } } });
  const a = await client(t);
  assert.equal(workers.length, 1);
  workers[0].onmessage();
  doc.hidden = false;
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.ok(workers[0].dead);
  doc.hidden = true;
  doc.dispatchEvent(new Event('visibilitychange'));
  workers[1].onerror({ preventDefault() {} });
  assert.ok(workers[1].dead);
  assert.equal(await a.n.join('x'), true);
});

// ---------------------------------------------------------------- mock of the claude room capability

class MockHub {
  rooms = new Map();
  live = 0; // named rooms currently joined
  use(tab, { reject = () => null, frames = true } = {}) {
    const space = name => {
      let s = this.rooms.get(name);
      if (!s) this.rooms.set(name, s = { entries: new Map(), subs: new Set() });
      return s;
    };
    const make = name => {
      const s = space(name);
      const conn = new Set();
      const mine = new Set();
      let up = true, member = true;
      const fire = () => {
        for (const sub of s.subs) if (!sub.queued && sub.frames) { sub.queued = true; setTimeout(() => { sub.queued = false; if (s.subs.has(sub)) sub.fn({ peers: sub.list(), joined: [], left: [], updated: [] }); }, 8); }
      };
      const list = () => Object.freeze([...s.entries].map(([peer, e]) => e.view(tab, peer)));
      const put = presence => {
        const views = new Map();
        s.entries.set(tab, { presence, view: (who, peer) => {
          if (!views.has(who)) views.set(who, Object.freeze({ peer, by: 'user', isMe: false, sameTab: who === peer, kind: 'viewer', presence, updatedAt: Date.now() }));
          return views.get(who);
        } });
        fire();
      };
      put(Object.freeze({}));
      const room = {
        async presence(patch) {
          if (!member) throw new Error('left');
          const next = { ...s.entries.get(tab).presence, ...structuredClone(patch) };
          for (const k in next) if (next[k] === null) delete next[k];
          if (JSON.stringify(next).length > 4096) throw new Error('too large');
          put(Object.freeze(next));
        },
        peers: list,
        onPeers(fn, onError) { const sub = { fn, onError, list, frames }; s.subs.add(sub); mine.add(sub); return () => { s.subs.delete(sub); mine.delete(sub); }; },
        connected: () => up,
        onConnection(fn, onError) { const h = { fn, onError }; conn.add(h); return () => conn.delete(h); },
        setUp(v) { up = v; for (const h of [...conn]) h.fn(v); },
        fail(err) { for (const x of [...mine]) { s.subs.delete(x); mine.delete(x); x.onError(err); } for (const h of [...conn]) { conn.delete(h); h.onError(err); } },
        subs: () => mine.size + conn.size,
      };
      if (name) {
        this.live++;
        room.leave = async () => { if (!member) return; member = false; this.live--; s.entries.delete(tab); fire(); };
      } else room.gone = () => { s.entries.delete(tab); fire(); };
      return room;
    };
    const lobby = make('');
    lobby.named = [];
    lobby.join = async name => {
      await sleep(5);
      const err = reject();
      if (err) throw Object.assign(new Error(err), { code: err });
      const r = make(name);
      lobby.named.push(r);
      return r;
    };
    return lobby;
  }
}
const LONG = 'peer-with-a-very-long-identifier-';

async function roomClient(t, hub, tab, opts) {
  const lobby = hub.use(tab, opts);
  stub(t, { window: { claude: { use: async name => name === 'room' ? lobby : null } } });
  const c = await client(t);
  assert.equal(c.n.kind, 'room');
  c.api = lobby;
  return c;
}

test('claude room: two peers in a named room', async t => {
  const hub = new MockHub();
  const a = await roomClient(t, hub, LONG + 'a'), b = await roomClient(t, hub, LONG + 'b');
  assert.ok(a.n.id.length <= 24 && a.n.id !== b.n.id);
  assert.equal(await a.n.join('duel'), true);
  assert.equal(await b.n.join('duel'), true);
  assert.equal(hub.live, 2);
  a.n.send({ hp: 100, pos: [1, 2, 3] }); b.n.send({ hp: 50 });
  await until(() => a.states[b.n.id] && b.states[a.n.id], 'exchange');
  assert.deepEqual(b.states[a.n.id], { hp: 100, pos: [1, 2, 3] });
  assert.equal(hub.rooms.get('').entries.get(LONG + 'a').presence.s, undefined); // match traffic stays out of the lobby
  await until(() => a.lobby[0]?.players === 2, 'lobby');
  assert.deepEqual(a.lobby, [{ code: 'duel', players: 2 }]);
  // junk from a peer is not delivered
  const evil = hub.use('evil'), er = await evil.join('duel');
  for (const s of [5, 'x', [1]]) { await er.presence({ s }); await sleep(20); }
  await evil.presence({ c: '<img>' });
  assert.deepEqual(a.n.peers(), [b.n.id]);
  // unchanged peers are not delivered again
  await sleep(50);
  const n = b.times.length;
  await er.presence({ z: 1 });
  await sleep(50);
  assert.equal(b.times.length, n);

  b.n.leave();
  await until(() => a.left.includes(b.n.id), 'left');
  await until(() => a.lobby[0]?.players === 1, 'lobby after leaving');
});

test('claude room: a rejected join falls back to the lobby and both sides still meet', async t => {
  const hub = new MockHub();
  const a = await roomClient(t, hub, 'a');
  const b = await roomClient(t, hub, 'b', { reject: () => 'limit_reached' });
  const c = await roomClient(t, hub, 'c', { reject: () => 'not_permitted' });
  const d = await roomClient(t, hub, 'd', { reject: () => 'upstream_error' });
  for (const x of [a, b, c]) assert.equal(await x.n.join('mix'), true);
  await d.n.join('else');
  a.n.send({ v: 'a' }); b.n.send({ v: 'b' }); c.n.send({ v: 'c' }); d.n.send({ v: 'd' });
  await until(() => [a, b, c].every(x => x.n.peers().length === 2), 'all three see each other');
  assert.equal(b.states.a.v, 'a');
  assert.deepEqual(d.states, {});
  await sleep(40);
  a.n.send({ v: 'a2' });
  await until(() => b.states.a.v === 'a2' && c.states.a.v === 'a2', 'bridged update');
  b.n.leave(); c.n.leave();
  await until(() => a.n.peers().length === 0, 'fallback players left');
  await until(() => !hub.rooms.get('').entries.get('a').presence.s, 'bridge closed');
});

test('claude room: polling without animation frames, disconnects and terminal listener errors', async t => {
  const hub = new MockHub();
  const a = await roomClient(t, hub, 'a', { frames: false }), b = await roomClient(t, hub, 'b');
  await a.n.join('x'); await b.n.join('x');
  b.n.send({ v: 1 }); a.n.send({ v: 1 });
  await until(() => a.states.b?.v === 1, 'polled state');

  a.api.named[0].setUp(false);
  assert.equal(a.n.status, 'reconnecting');
  await sleep(40);
  b.n.send({ v: 2 });
  a.api.named[0].setUp(true);
  assert.equal(a.n.status, 'connected');
  await until(() => a.states.b.v === 2, 'state after the gap');
  assert.deepEqual(a.left, []);

  a.api.named[0].fail(Object.assign(new Error('x'), { code: 'upstream_error' }));
  await until(() => a.status.at(-1) === 'reconnecting', 'rejoining');
  await until(() => a.status.at(-1) === 'connected', 'rejoined');
  assert.equal(a.api.named.length, 2);
  assert.deepEqual(a.left, []);
  a.n.send({ v: 3 });
  await until(() => b.states.a?.v === 3, 'sending after rejoining');

  a.api.fail(new Error('lobby listener'));
  await until(() => a.api.subs() === 2, 'lobby resubscribed');
});

test('claude room: join/leave cycles leak neither rooms nor listeners', async t => {
  const hub = new MockHub();
  const a = await roomClient(t, hub, 'a');
  for (let i = 0; i < 8; i++) { const p = a.n.join('r' + (i % 2)); if (i % 3) await p; a.n.leave(); }
  await until(() => hub.live === 0, 'all rooms left');
  assert.equal(await a.n.join('r1'), true);
  assert.equal(hub.live, 1);
  a.n.close();
  await until(() => hub.live === 0, 'left on close');
  assert.equal(a.api.subs(), 0);
  assert.ok(a.api.named.every(r => r.subs() === 0));
});

test('claude room: a late namespace is adopted, but never during a match', async t => {
  const hub = new MockHub();
  let give;
  stub(t, { window: { claude: { use: () => new Promise(r => { give = r; }) } } });
  const a = await client(t, { roomMs: 20 });
  assert.equal(a.n.kind, 'local');
  give(hub.use('late'));
  await until(() => a.n.kind === 'room', 'adoption');
  assert.deepEqual(a.kinds, ['room']);
  assert.equal(a.n.id, 'late');

  const b = await client(t, { roomMs: 20 });
  await b.n.join('x');
  give(hub.use('later'));
  await sleep(30);
  assert.equal(b.n.kind, 'local');
  b.n.leave();
  assert.equal(b.n.kind, 'room');
  assert.equal(await b.n.join('x'), true);

  stub(t, { window: { claude: { use: async () => { throw new Error('no'); } } } });
  assert.equal((await client(t)).n.kind, 'local');
  stub(t, { window: { claude: { use: async () => null } } });
  assert.equal((await client(t)).n.kind, 'local');
});
