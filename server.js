// Sandline server: static files for public/ plus a small WebSocket state relay on /ws.
//
// Wire protocol (text frames)
//   client -> server   s<json>                      my absolute state (latest wins)
//                      {t:'hi', id?, key?}          introduce / resume a previous id
//                      {t:'join', c, j}  {t:'leave'}  {t:'ping', n}
//   server -> client   {t:'hi', id, key, max}
//                      {t:'joined', c, j, p:[ids]}  {t:'no', j, r}
//                      {t:'s', p:{id: state, ...}}  batched changed states, may include the receiver's own
//                      {t:'left', id}  {t:'lobby', l:[{code, players}]}  {t:'pong', n}
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { promises as fs, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { WebSocketServer } from 'ws';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CODE_RE = /^[a-z0-9]{1,12}$/;

export const LIMITS = {
  maxPlayers: 16,
  maxClients: 1024,
  maxState: 4096,          // bytes of state JSON
  maxPayload: 4096 + 64,   // bytes per frame; larger frames close the socket with 1009
  tickMs: 33,
  rate: 60, burst: 120,    // token bucket, messages per second
  maxStrikes: 300,         // dropped messages before the client is disconnected
  maxBuffered: 32 * 1024,  // skip state frames for a client with more than this unsent
  lobbyMs: 200,
  lobbyMax: 50,
  heartbeatMs: 5000,
  deadMs: 15000,
};

// ---------------------------------------------------------------- static files

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif',
  '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.webmanifest': 'application/manifest+json',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.map', '.svg', '.txt', '.wasm', '.webmanifest']);
const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

function pickEncoding(header = '') {
  let br = false, gz = false;
  for (const part of String(header).toLowerCase().split(',')) {
    const [name, ...params] = part.trim().split(/\s*;\s*/);
    if (params.some(p => /^q=0(\.0*)?$/.test(p))) continue;
    if (name === 'br') br = true;
    else if (name === 'gzip') gz = true;
  }
  return br ? 'br' : gz ? 'gzip' : '';
}

function createStatic(root) {
  const base = realpathSync(root);
  const cache = new Map(); // absolute path -> {mtimeMs, size, body, tag, enc: {br, gzip}}

  // Maps a URL path to a file inside root, or null. Dotfiles and symlinks leading outside are refused.
  async function locate(pathname) {
    let p;
    try { p = decodeURIComponent(pathname); } catch { return null; }
    if (p.includes('\0') || p.includes('\\')) return null;
    if (p.split('/').some(s => s.startsWith('.'))) return null;
    if (p.endsWith('/')) p += 'index.html';
    try {
      const file = await fs.realpath(path.join(base, p));
      return file.startsWith(base + path.sep) ? file : null;
    } catch { return null; }
  }

  async function load(file) {
    const st = await fs.stat(file);
    if (!st.isFile()) return null;
    let e = cache.get(file);
    if (e && e.mtimeMs === st.mtimeMs && e.size === st.size) return e;
    const body = await fs.readFile(file);
    e = { mtimeMs: st.mtimeMs, size: st.size, body, enc: {}, tag: createHash('sha1').update(body).digest('base64url').slice(0, 20) };
    cache.set(file, e);
    return e;
  }

  // The promise is cached, so concurrent first requests compress once.
  function encoded(e, enc) {
    return e.enc[enc] ??= enc === 'br'
      ? brotli(e.body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: e.body.length } })
      : gzip(e.body, { level: 9 });
  }

  return async function serve(req, res, pathname) {
    const file = await locate(pathname);
    const e = file && await load(file);
    if (!e) return plain(res, 404, 'Not found');
    const ext = path.extname(file).toLowerCase();
    const canCompress = COMPRESSIBLE.has(ext) && e.body.length > 512;
    const enc = canCompress ? pickEncoding(req.headers['accept-encoding']) : '';
    const etag = `"${e.tag}${enc && '-' + enc}"`;
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('ETag', etag);
    if (canCompress) res.setHeader('Vary', 'Accept-Encoding');
    const match = req.headers['if-none-match'];
    if (match && match.split(',').some(t => t.trim().replace(/^W\//, '') === etag)) {
      res.writeHead(304);
      return res.end();
    }
    const body = enc ? await encoded(e, enc) : e.body;
    if (enc) res.setHeader('Content-Encoding', enc);
    res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream', 'Content-Length': body.length });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
}

function plain(res, status, text) {
  if (res.headersSent) return res.destroy();
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
}

// ---------------------------------------------------------------- relay

function createRelay(L) {
  const secret = randomBytes(32);
  const clients = new Set();
  const byId = new Map();
  const rooms = new Map(); // code -> {code, members: Map<id, client>, seq, last, timer}
  let lobbyTimer = null, lobbyFrame = '{"t":"lobby","l":[]}';

  const keyFor = id => createHmac('sha256', secret).update(id).digest('base64url');
  const validKey = (id, key) => {
    if (typeof id !== 'string' || typeof key !== 'string' || id.length > 24) return false;
    const a = Buffer.from(keyFor(id)), b = Buffer.from(key);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  const sendRaw = (c, data) => { if (c.ws.readyState === 1) c.ws.send(data, { binary: false }); };
  const send = (c, obj) => sendRaw(c, JSON.stringify(obj));

  // ---- lobby counts, coalesced
  function lobbyChanged() { lobbyTimer ??= setTimeout(pushLobby, L.lobbyMs); }
  function pushLobby() {
    lobbyTimer = null;
    const list = [];
    for (const r of rooms.values()) list.push({ code: r.code, players: r.members.size });
    list.sort((a, b) => b.players - a.players || (a.code < b.code ? -1 : 1));
    list.length = Math.min(list.length, L.lobbyMax);
    lobbyFrame = JSON.stringify({ t: 'lobby', l: list });
    for (const c of clients) sendLobby(c);
  }
  function sendLobby(c) {
    c.lobbyStale = c.ws.bufferedAmount > L.maxBuffered; // the heartbeat retries
    if (!c.lobbyStale) sendRaw(c, lobbyFrame);
  }

  // ---- state batching. Every accepted state gets the room's next sequence number; each client remembers the last
  // number it was sent, so skipped (slow) clients and newcomers simply get everything newer than that.
  function schedule(room) {
    room.timer ??= setTimeout(flush, Math.max(0, room.last + L.tickMs - performance.now()), room);
  }
  function flush(room) {
    room.timer = null;
    room.last = performance.now();
    const frames = new Map(); // sentSeq -> {data, only}: normally one entry shared by the whole room
    let behind = false;
    for (const c of room.members.values()) {
      if (c.sent === room.seq) continue;
      if (c.ws.bufferedAmount > L.maxBuffered) { behind = true; continue; }
      let f = frames.get(c.sent);
      if (!f) frames.set(c.sent, f = buildFrame(room, c.sent));
      c.sent = room.seq;
      if (f.data && f.only !== c) sendRaw(c, f.data);
    }
    if (behind) schedule(room);
  }
  function buildFrame(room, since) {
    let body = '', n = 0, only = null;
    for (const m of room.members.values()) {
      if (!m.state || m.seq <= since) continue;
      body += (n++ ? ',"' : '"') + m.id + '":' + m.state;
      only = n === 1 ? m : null;
    }
    return { data: n ? Buffer.from('{"t":"s","p":{' + body + '}}') : null, only };
  }

  // ---- membership
  function leave(c) {
    const room = c.room;
    c.room = null;
    c.state = '';
    if (!room || room.members.get(c.id) !== c) return;
    room.members.delete(c.id);
    if (room.members.size === 0) {
      clearTimeout(room.timer);
      rooms.delete(room.code);
    } else {
      const note = JSON.stringify({ t: 'left', id: c.id });
      for (const m of room.members.values()) sendRaw(m, note);
    }
    lobbyChanged();
  }

  function join(c, code, j) {
    if (typeof code !== 'string' || !CODE_RE.test(code)) return send(c, { t: 'no', j, r: 'bad_code' });
    if (c.room && c.room.code !== code) leave(c);
    let room = rooms.get(code);
    // A resumed id takes over the seat of its previous, probably dead, connection without a leave notice.
    const old = c.resumed;
    c.resumed = null;
    const takeover = !!old && !!room && room.members.get(c.id) === old;
    if (!takeover && !c.room && room && room.members.size >= L.maxPlayers) return send(c, { t: 'no', j, r: 'full' });
    if (!room) rooms.set(code, room = { code, members: new Map(), seq: 0, last: 0, timer: null });
    if (takeover) { c.state = old.state; c.seq = old.seq; old.room = null; }
    if (old) { leave(old); old.ws.terminate(); }
    if (!c.room) { room.members.set(c.id, c); lobbyChanged(); }
    c.room = room;
    c.sent = 0;
    const ids = [];
    for (const m of room.members.values()) if (m !== c && m.state) ids.push(m.id);
    send(c, { t: 'joined', c: code, j, p: ids });
    const f = buildFrame(room, 0);
    c.sent = room.seq;
    if (f.data && f.only !== c) sendRaw(c, f.data);
  }

  // ---- messages
  function allowed(c) {
    const now = performance.now();
    c.tokens = Math.min(L.burst, c.tokens + (now - c.refill) * L.rate / 1000);
    c.refill = now;
    if (c.tokens >= 1) { c.tokens--; return true; }
    if (++c.strikes > L.maxStrikes) c.ws.close(1008, 'rate limit');
    return false;
  }

  function onMessage(c, data, binary) {
    c.seen = performance.now();
    if (c.ws.readyState !== 1 || !allowed(c) || binary || !data.length) return;
    const isState = data[0] === 0x73; // 's'
    if (isState && (!c.room || data.length > L.maxState + 1)) return;
    const text = isState ? data.toString('utf8', 1) : data.toString('utf8');
    let msg;
    try { msg = JSON.parse(text); } catch { return; } // also keeps malformed JSON out of everyone's batch
    if (msg === null || typeof msg !== 'object' || Array.isArray(msg)) return;
    if (isState) {
      c.state = text;
      c.seq = ++c.room.seq;
      return schedule(c.room);
    }
    const j = Number.isSafeInteger(msg.j) ? msg.j : 0;
    switch (msg.t) {
      case 'hi': return hello(c, msg);
      case 'join': return join(c, msg.c, j);
      case 'leave': return leave(c);
      case 'ping': if (typeof msg.n === 'number') send(c, { t: 'pong', n: msg.n }); return;
    }
  }

  function hello(c, msg) {
    if (!c.greeted && !c.room && validKey(msg.id, msg.key)) {
      const old = byId.get(msg.id);
      if (old && old !== c) c.resumed = old;
      byId.delete(c.id);
      c.id = msg.id;
      byId.set(c.id, c);
    }
    c.greeted = true;
    send(c, { t: 'hi', id: c.id, key: keyFor(c.id), max: L.maxPlayers });
  }

  function accept(ws) {
    const now = performance.now();
    const c = {
      ws, id: randomBytes(9).toString('base64url'), greeted: false, resumed: null,
      room: null, state: '', seq: 0, sent: 0, tokens: L.burst, refill: now, strikes: 0, seen: now, lobbyStale: false,
    };
    clients.add(c);
    byId.set(c.id, c);
    ws.on('message', (data, binary) => onMessage(c, data, binary));
    ws.on('pong', () => { c.seen = performance.now(); });
    ws.on('error', () => {}); // 'close' always follows
    ws.on('close', () => {
      clients.delete(c);
      if (byId.get(c.id) === c) byId.delete(c.id);
      leave(c);
    });
    sendLobby(c);
  }

  const heartbeat = setInterval(() => {
    const now = performance.now();
    for (const c of clients) {
      if (now - c.seen > L.deadMs) { c.ws.terminate(); continue; }
      c.strikes = Math.max(0, c.strikes - 50);
      if (c.lobbyStale) sendLobby(c);
      if (c.ws.readyState === 1) c.ws.ping();
    }
  }, L.heartbeatMs);

  return {
    accept,
    get size() { return clients.size; },
    get rooms() { return rooms.size; },
    close() {
      clearInterval(heartbeat);
      for (const c of clients) c.ws.terminate();
      for (const r of rooms.values()) clearTimeout(r.timer);
      rooms.clear();
      clearTimeout(lobbyTimer);
      lobbyTimer = 0; // not null: nothing may be scheduled any more
    },
  };
}

// ---------------------------------------------------------------- server

export function createServer({ root = path.join(HERE, 'public'), limits = {} } = {}) {
  const L = { ...LIMITS, ...limits };
  const serve = createStatic(root);
  const relay = createRelay(L);
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: L.maxPayload, clientTracking: false });
  const hello = JSON.stringify({ sandline: 1, max: L.maxPlayers });
  const pathOf = req => (req.url ?? '/').split(/[?#]/, 1)[0];

  const server = http.createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return plain(res, 405, 'Method not allowed');
    }
    const pathname = pathOf(req);
    if (pathname === '/api/hello') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(hello);
    }
    serve(req, res, pathname).catch(() => plain(res, 500, 'Server error'));
  });

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    if (pathOf(req) !== '/ws' || relay.size >= L.maxClients) {
      const status = relay.size >= L.maxClients ? '503 Service Unavailable' : '404 Not Found';
      return socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    }
    socket.setNoDelay(true);
    wss.handleUpgrade(req, socket, head, relay.accept);
  });

  return {
    server, relay,
    listen: (port = 0, host) => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen({ port, host }, () => { server.off('error', reject); resolve(server.address().port); });
    }),
    close: () => new Promise(resolve => {
      relay.close();
      wss.close();
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}

async function main() {
  const app = createServer();
  const wanted = process.env.PORT ? Number(process.env.PORT) : 3000;
  let port;
  try {
    port = await app.listen(wanted);
  } catch (err) {
    console.error(err.code === 'EADDRINUSE' ? `Port ${wanted} is in use. Try PORT=${wanted + 1} npm start` : `Cannot start: ${err.message}`);
    process.exit(1);
  }
  console.log(`Sandline is running\n  this computer  http://localhost:${port}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) console.log(`  your network   http://${a.address}:${port}`);
  }
  const stop = () => app.close().then(() => process.exit(0));
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
