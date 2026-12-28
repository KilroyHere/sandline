// Networking. Every client broadcasts one absolute JSON state; transports only ever carry the latest value.
// connect() returns a Net facade over one of four transports: ws relay, claude room, BroadcastChannel, offline.
// Nothing here throws to the caller. Data from other players is only checked for being an object.

const CODE_RE = /^[a-z0-9]{1,12}$/;
const MAX_JSON = 4000;        // bytes; leaves room for the wrapper inside every transport's 4 KiB limit
const SEND_MS = 30;           // minimum spacing: every 2nd frame at 60 Hz, 4th at 120 Hz
const TICK_MS = 33;
const REFRESH_MS = 1000;      // an unchanged state is still repeated this often
const DROP_PEERS_MS = 10000;  // connection lost for this long: report everyone as gone
const MAX_PEERS = 32;
const MAX_PLAYERS = 16;
const CHANNEL = 'sandline-1';

const now = () => performance.now();
const noop = () => {};
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isHidden = () => globalThis.document?.hidden === true;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const encoder = new TextEncoder();
const byteLength = s => s.length * 3 <= MAX_JSON ? s.length : encoder.encode(s).length;

function call(fn, a, b, c) {
  if (typeof fn !== 'function') return;
  try { fn(a, b, c); } catch (err) { console.error(err); }
}
// Runs fn, swallowing both a throw and a rejection; for platform calls whose failure is handled elsewhere.
function quiet(fn) {
  try { const r = fn(); if (typeof r?.then === 'function') r.then(noop, noop); return r; } catch { return undefined; }
}
// Settles with fallback if the promise rejects or takes too long; onLate gets a value that arrives after that.
function within(promise, ms, fallback, onLate = noop) {
  return new Promise(resolve => {
    let done = false;
    const finish = v => { if (!done) { done = true; clearTimeout(timer); resolve(v); } };
    const timer = setTimeout(finish, ms, fallback);
    Promise.resolve(promise).then(v => done ? onLate(v) : finish(v), () => finish(fallback)).catch(noop);
  });
}
function randomId() {
  const a = crypto.getRandomValues(new Uint32Array(3));
  return a[0].toString(36) + a[1].toString(36) + a[2].toString(36);
}
function countLobby(counts) {
  const list = [];
  for (const [code, players] of counts) list.push({ code, players });
  return list.sort((a, b) => b.players - a.players || (a.code < b.code ? -1 : 1));
}

/** setInterval that keeps its rate in hidden tabs, where browsers throttle page timers, by ticking from a worker.
 *  Falls back to the throttled timer when workers are not allowed. Returns a stop function. */
export function every(ms, fn) {
  const doc = globalThis.document;
  const run = () => call(fn);
  const timer = setInterval(run, ms);
  let worker = null, url = '';
  const drop = () => {
    worker?.terminate();
    worker = null;
    if (url) URL.revokeObjectURL(url);
    url = '';
  };
  const update = () => {
    if (!isHidden()) return drop();
    if (worker || typeof Worker !== 'function') return;
    try {
      url = URL.createObjectURL(new Blob([`setInterval(()=>postMessage(0),${Number(ms)})`], { type: 'text/javascript' }));
      worker = new Worker(url);
      worker.onmessage = run;
      worker.onerror = e => { e.preventDefault?.(); drop(); };
    } catch { drop(); }
  };
  doc?.addEventListener?.('visibilitychange', update);
  update();
  return () => {
    clearInterval(timer);
    doc?.removeEventListener?.('visibilitychange', update);
    drop();
  };
}

// Transport interface: kind, id, ping, join(code) -> '' or an error reason, leave(), publish(json), tick(now), close().
// They report through hooks: state(id, obj), left(id), sync(Set of ids), status(s), lobby(list).

// ---------------------------------------------------------------- offline

class Offline {
  kind = 'offline'; ping = null; id = randomId();
  constructor(hooks) { this.hooks = hooks; }
  async join(code) { this.hooks.lobby([{ code, players: 1 }]); return ''; }
  leave() { this.hooks.lobby([]); }
  publish() {}
  tick() {}
  close() {}
}

// ---------------------------------------------------------------- BroadcastChannel

class Local {
  kind = 'local'; ping = null; id = randomId();
  code = ''; json = ''; beat = 0; dirty = true;
  tabs = new Map(); // id -> {code, seen, ttl, live}

  constructor(hooks) {
    this.hooks = hooks;
    this.bc = new BroadcastChannel(CHANNEL); // may throw; connect() then goes offline
    this.bc.onmessage = e => this.receive(e.data);
    this.bye = () => this.post('b');
    globalThis.addEventListener?.('pagehide', this.bye);
    this.post('q');
  }
  // k: h heartbeat, s state, b bye, q ask everyone to announce themselves. h: hidden, so allow for throttled timers.
  post(k, d) {
    this.beat = now();
    try { this.bc.postMessage({ k, i: this.id, c: this.code, h: isHidden(), d }); } catch { /* channel closed */ }
  }
  announce() { if (this.json) this.post('s', this.json); else this.post('h'); }

  receive(m) {
    if (!isObj(m) || typeof m.i !== 'string' || m.i.length > 24 || m.i === this.id) return;
    const code = typeof m.c === 'string' && CODE_RE.test(m.c) ? m.c : '';
    let t = this.tabs.get(m.i);
    if (m.k === 'b') { if (t) this.forget(m.i, t); return; }
    if (!t) this.tabs.set(m.i, t = { code: '', seen: 0, ttl: 0, live: false });
    t.seen = now();
    t.ttl = m.h ? 65000 : 5000;
    if (t.code !== code) {
      if (t.live) { t.live = false; this.hooks.left(m.i); }
      t.code = code;
      this.dirty = true;
    }
    if (m.k === 'q') this.announce();
    else if (m.k === 's' && code && code === this.code && typeof m.d === 'string') {
      let d;
      try { d = JSON.parse(m.d); } catch { return; }
      if (isObj(d)) { t.live = true; this.hooks.state(m.i, d); }
    }
  }
  forget(id, t) {
    this.tabs.delete(id);
    this.dirty = true;
    if (t.live) this.hooks.left(id);
  }
  async join(code) {
    this.code = code;
    this.dirty = true;
    this.post('q');
    return '';
  }
  leave() {
    this.code = this.json = '';
    for (const t of this.tabs.values()) t.live = false;
    this.dirty = true;
    this.post('h');
  }
  publish(json) { this.json = json; this.post('s', json); }
  tick(t) {
    if (t - this.beat > 1000) this.announce();
    for (const [id, tab] of this.tabs) if (t - tab.seen > tab.ttl) this.forget(id, tab);
    if (!this.dirty) return;
    this.dirty = false;
    const counts = new Map();
    if (this.code) counts.set(this.code, 1);
    for (const tab of this.tabs.values()) if (tab.code) counts.set(tab.code, (counts.get(tab.code) ?? 0) + 1);
    this.hooks.lobby(countLobby(counts));
  }
  close() {
    globalThis.removeEventListener?.('pagehide', this.bye);
    this.post('b');
    this.bc.onmessage = null;
    this.bc.close();
  }
}

// ---------------------------------------------------------------- WebSocket relay (protocol: see server.js)

class Relay {
  kind = 'ws'; ping = null; id = '';
  key = ''; code = ''; json = ''; seq = 0;
  live = false;         // joined: until the answer to our latest join arrives, states belong to a previous room
  ready = false;        // server said hi
  ws = null; openedAt = 0; pingAt = 0; heardAt = 0; tries = 0; retry = 0; closed = false;
  waiting = null;       // resolver of the pending join()

  constructor(url, hooks) {
    this.url = url;
    this.hooks = hooks;
    this.first = new Promise(r => { this.greeted = r; }); // resolves on the first hi
    this.open();
  }
  open() {
    this.retry = 0;
    if (this.closed) return;
    let ws;
    try { ws = new WebSocket(this.url); } catch { return this.lost(); }
    this.ws = ws;
    this.openedAt = this.heardAt = now();
    this.pingAt = 0;
    ws.onopen = () => { if (ws === this.ws) this.tell({ t: 'hi', id: this.id || undefined, key: this.key || undefined }); };
    ws.onmessage = e => { if (ws === this.ws) this.receive(e.data); };
    ws.onerror = noop;
    ws.onclose = () => { if (ws === this.ws) this.lost(); };
  }
  // Abandons the current socket and plans the next attempt.
  lost() {
    this.dispose();
    if (this.closed) return;
    this.hooks.status('reconnecting');
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this.open(), Math.min(5000, 250 * 2 ** this.tries++) * (0.75 + Math.random() * 0.5));
  }
  dispose() {
    const ws = this.ws;
    this.ws = null;
    this.live = this.ready = false;
    this.ping = null;
    if (!ws) return;
    ws.onopen = ws.onmessage = ws.onclose = null;
    try { ws.close(); } catch { /* already closed */ }
  }
  raw(text) { try { if (this.ws?.readyState === 1) this.ws.send(text); } catch { /* onclose follows */ } }
  tell(obj) { this.raw(JSON.stringify(obj)); }

  receive(text) {
    this.heardAt = now();
    let m;
    try { m = JSON.parse(text); } catch { return; }
    if (!isObj(m)) return;
    switch (m.t) {
      case 's':
        if (this.live && isObj(m.p)) for (const id in m.p) if (id !== this.id && isObj(m.p[id])) this.hooks.state(id, m.p[id]);
        return;
      case 'left': if (this.live && typeof m.id === 'string') this.hooks.left(m.id); return;
      case 'pong': if (typeof m.n === 'number') this.ping = Math.max(0, Math.round(this.heardAt - m.n)); return;
      case 'lobby':
        if (Array.isArray(m.l)) this.hooks.lobby(m.l.filter(e => isObj(e) && CODE_RE.test(e.code) && Number.isFinite(e.players)));
        return;
      case 'hi':
        if (typeof m.id !== 'string' || !m.id || m.id.length > 24) return;
        this.id = m.id;
        this.key = String(m.key ?? '');
        this.ready = true;
        this.sendPing();
        this.greeted(true);
        if (this.code) this.requestJoin();
        else { this.tries = 0; this.hooks.status('connected'); }
        return;
      case 'joined': {
        if (m.j !== this.seq || !this.code) return;
        this.live = true;
        this.tries = 0;
        this.hooks.sync(new Set(Array.isArray(m.p) ? m.p : []));
        if (this.json) this.raw('s' + this.json);
        this.hooks.status('connected');
        this.settle('');
        return;
      }
      case 'no':
        if (m.j !== this.seq || !this.code) return;
        this.code = this.json = '';
        if (this.waiting) this.settle(String(m.r)); // refused: the caller of join() is told
        else { this.hooks.sync(new Set()); this.hooks.status('closed'); } // lost our seat while reconnecting
        return;
    }
  }
  settle(reason) { const w = this.waiting; this.waiting = null; w?.(reason); }
  sendPing() { this.pingAt = now(); this.tell({ t: 'ping', n: this.pingAt }); }
  requestJoin() { this.tell({ t: 'join', c: this.code, j: ++this.seq }); }

  join(code) {
    this.settle('cancelled');
    this.code = code;
    this.live = false;
    if (this.ready) this.requestJoin();
    return within(new Promise(r => { this.waiting = r; }), 8000, 'timeout');
  }
  leave() {
    this.settle('cancelled');
    if (this.code) this.tell({ t: 'leave' });
    this.code = this.json = '';
    this.live = false;
    this.seq++; // ignore a late answer
    if (this.ready) this.hooks.status('connected');
  }
  // False when the socket is congested: the caller retries with a newer state.
  publish(json) {
    if (this.live && this.ws.bufferedAmount > 16384) return false;
    this.json = json;
    if (this.live) this.raw('s' + json);
    return true;
  }
  tick(t) {
    if (!this.ws) return;
    if (!this.ready) { if (t - this.openedAt > 6000) this.lost(); return; }
    // Judge by an unanswered ping, not by silence: throttled tabs may legitimately be silent for long.
    if (this.heardAt < this.pingAt) { if (t - this.pingAt > 8000) this.lost(); }
    else if (t - this.pingAt > 2000) this.sendPing();
  }
  close() {
    this.closed = true;
    clearTimeout(this.retry);
    this.settle('closed');
    this.greeted(false);
    this.dispose();
  }
}

// ---------------------------------------------------------------- claude room capability

// Peer ids can be any length, ours are at most 24 characters. Everybody must derive the same short id.
function shortId(peer) {
  if (peer.length <= 24) return peer;
  let a = 0xdeadbeef, b = 0x41c6ce57, c = 0x9e3779b9, d = 0x7f4a7c15;
  for (let i = 0; i < peer.length; i++) {
    const ch = peer.charCodeAt(i);
    a = Math.imul(a ^ ch, 2654435761); b = Math.imul(b ^ ch, 1597334677);
    c = Math.imul(c ^ ch, 2246822507); d = Math.imul(d ^ ch, 3266489909);
    a ^= b >>> 15; c ^= d >>> 13; b ^= c >>> 16; d ^= a >>> 14;
  }
  return [a, b, c, d].map(v => (v >>> 0).toString(36).slice(0, 6).padStart(6, '0')).join('');
}

const peersOf = room => { const l = quiet(() => room.peers()); return Array.isArray(l) ? l : []; };
const isConnected = room => { try { return room.connected() !== false; } catch { return true; } };

// Subscribes to a room; a listener error is terminal for it, so fail(err) is reported once per subscription.
function watch(room, onPeers, onConnection, fail) {
  let live = true;
  const offs = [];
  const stop = () => { live = false; for (const off of offs.splice(0)) if (typeof off === 'function') quiet(off); };
  const err = e => { if (live) { stop(); fail(e); } };
  try {
    offs.push(room.onPeers(() => { if (live) onPeers(); }, err));
    if (live) offs.push(room.onConnection(() => { if (live) onConnection(); }, err));
    if (!live) stop(); // failed synchronously
  } catch (e) { queueMicrotask(() => err(e)); }
  return stop;
}

// The unnamed room is the lobby, where players publish {c: code}. Matches run in a named room as {s: state}. A player who
// may not join the named room plays through the lobby instead as {c, s, f: 1}; players in the named room who notice that
// also mirror their own state into the lobby, so both groups see each other.
class Room {
  kind = 'room'; ping = null;
  code = ''; state = null; named = null; token = 0; bridge = false;
  entered = false;      // settled in the named room or in the lobby fallback
  seen = new Map(); // peer -> {id, s, gen}
  gen = 0; polledAt = 0; lobbyAt = 0; lobbyDirty = true; lobbyTries = 0; retry = 0; wasDown = false; closed = false;
  myId = ''; leaving = null; stopNamed = noop;

  constructor(room, hooks) {
    this.lobby = room;
    this.hooks = hooks;
    this.watchLobby();
    this.readId(room);
  }
  get id() { if (!this.myId) this.readId(this.lobby); return this.myId; }
  readId(room) {
    for (const p of peersOf(room)) if (p?.sameTab === true && typeof p.peer === 'string') { this.myId = shortId(p.peer); return true; }
    return false;
  }

  watchLobby() {
    this.stopLobby = watch(this.lobby, () => { this.lobbyTries = 0; this.lobbyDirty = true; if (this.code) this.scan(); },
      () => this.connection(), err => this.lobbyFailed(err));
  }
  lobbyFailed(err) {
    if (this.closed) return;
    if (this.lobbyTries >= 5 || err?.code === 'not_permitted') {
      if (!this.named) this.hooks.status('closed');
      return; // tick() keeps polling, which is enough for the lobby list
    }
    this.retry = setTimeout(() => { if (!this.closed) { this.watchLobby(); this.lobbyDirty = true; } }, 500 * 2 ** this.lobbyTries++);
  }
  connection() {
    if (this.code && !this.entered) return; // join() and reenter() report when they are done
    const up = isConnected(this.named ?? this.lobby);
    if (!up) this.wasDown = true;
    else if (this.wasDown) {
      // Peers may have changed or been reported gone meanwhile: replay everyone, then drop who is missing.
      this.wasDown = false;
      this.seen.clear();
      if (this.code) {
        this.scan();
        this.hooks.sync(new Set(Array.from(this.seen.values(), r => r.id)));
      }
      this.lobbyDirty = true;
    }
    this.hooks.status(up ? 'connected' : 'reconnecting');
  }

  async join(code) {
    const token = ++this.token;
    let count = 0;
    for (const p of peersOf(this.lobby)) if (p?.sameTab !== true && p?.presence?.c === code) count++;
    if (count >= MAX_PLAYERS) return 'full';
    this.code = code;
    quiet(() => this.lobby.presence({ c: code, s: null, f: null }));
    if (this.leaving) await this.leaving;
    if (token !== this.token) return 'cancelled';
    await this.enter(token);
    if (token !== this.token) return 'cancelled';
    this.entered = true;
    this.scan();
    this.connection();
    return '';
  }
  // Gets into the named room, or falls back to the lobby.
  async enter(token) {
    const leaveLate = r => { if (r) quiet(() => r.leave()); };
    const room = await within(quiet(() => this.lobby.join(this.code)), 8000, null, leaveLate);
    if (token !== this.token) return leaveLate(room);
    this.named = room ?? null;
    this.bridge = false;
    if (!room) {
      this.readId(this.lobby);
      quiet(() => this.lobby.presence({ c: this.code, f: 1, s: this.state }));
      return;
    }
    quiet(() => this.lobby.presence({ f: null, s: null }));
    quiet(() => room.presence({ s: this.state }));
    this.stopNamed = watch(room, () => this.scan(), () => this.connection(), () => this.reenter(token));
    for (let i = 0; i < 20 && token === this.token && !this.readId(room); i++) await sleep(50);
  }
  async reenter(token) {
    if (token !== this.token) return;
    this.hooks.status('reconnecting');
    this.entered = false;
    this.wasDown = true; // connection() then resynchronises
    this.stopNamed();
    const old = this.named;
    this.named = null;
    if (old) await within(quiet(() => old.leave()), 2000);
    await sleep(500);
    if (token !== this.token) return;
    await this.enter(token);
    if (token !== this.token) return;
    this.entered = true;
    this.connection();
  }

  // Diffs everybody's presence against what was last delivered. Unchanged presence objects keep their identity.
  scan() {
    const { named, lobby, code } = this;
    if (!this.entered || !isConnected(named ?? lobby)) return;
    this.polledAt = now();
    const gen = ++this.gen;
    if (named) for (const p of peersOf(named)) if (p?.sameTab !== true) this.visit(p, p?.presence?.s, gen);
    let bridge = false;
    for (const p of peersOf(lobby)) {
      const pr = p?.presence;
      if (!isObj(pr) || pr.c !== code || p.sameTab === true) continue;
      if (pr.f === 1) bridge = true;
      if (!named || pr.f === 1) this.visit(p, pr.s, gen);
    }
    for (const [peer, r] of this.seen) if (r.gen !== gen) { this.seen.delete(peer); this.hooks.left(r.id); }
    if (named && bridge !== this.bridge) {
      this.bridge = bridge;
      quiet(() => lobby.presence({ s: bridge ? this.state : null }));
    }
  }
  visit(p, s, gen) {
    if (!isObj(s) || typeof p.peer !== 'string') return;
    let r = this.seen.get(p.peer);
    if (!r) this.seen.set(p.peer, r = { id: shortId(p.peer), s: null, gen: 0 });
    if (r.gen === gen) return; // already delivered from the named room
    r.gen = gen;
    if (r.s === s) return;
    r.s = s;
    this.hooks.state(r.id, s);
  }

  leave() {
    this.token++;
    this.stopNamed();
    this.stopNamed = noop;
    const room = this.named;
    this.named = this.state = null;
    this.code = '';
    this.entered = this.bridge = this.wasDown = false;
    this.seen.clear();
    this.lobbyDirty = true;
    quiet(() => this.lobby.presence({ c: null, s: null, f: null }));
    if (room) {
      const p = this.leaving = within(quiet(() => room.leave()), 2000).then(() => { if (this.leaving === p) this.leaving = null; });
    }
    this.hooks.status(isConnected(this.lobby) ? 'connected' : 'reconnecting');
  }
  publish(json) {
    this.state = JSON.parse(json); // a snapshot: the game reuses its object
    const patch = { s: this.state };
    if (this.named) quiet(() => this.named.presence(patch));
    if (!this.named || this.bridge) quiet(() => this.lobby.presence(patch));
    return true;
  }
  tick(t) {
    // onPeers follows animation frames, which stop in hidden tabs.
    if (this.code && t - this.polledAt > (isHidden() ? 30 : 250)) this.scan();
    if (t - this.lobbyAt < (this.lobbyDirty ? 250 : 1000)) return;
    this.lobbyAt = t;
    this.lobbyDirty = false;
    const counts = new Map();
    for (const p of peersOf(this.lobby)) {
      const c = p?.presence?.c;
      if (typeof c === 'string' && CODE_RE.test(c)) counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    this.hooks.lobby(countLobby(counts));
  }
  close() {
    this.closed = true;
    this.leave();
    clearTimeout(this.retry);
    this.stopLobby();
  }
}

// ---------------------------------------------------------------- facade

class Net {
  onState = null; onLeave = null; onStatus = null;
  onKind = null;          // (kind) => {}: a better transport was adopted while no match was active
  status = 'connected';
  error = '';             // why the last join() returned false: bad_code, full, timeout, cancelled, closed
  #t = null; #next = null; #code = ''; #joining = 0; #closed = false;
  #peers = new Set(); #downAt = 0;
  #pending = null; #sentAt = 0; #sentJson = ''; #warned = false;
  #lobby = []; #lobbyKey = ''; #lobbyCbs = new Set();
  #stopTick; #retire = null;

  constructor(make) {
    this.#install(make);
    this.#stopTick = every(TICK_MS, () => this.#tick());
  }
  get kind() { return this.#t.kind; }
  get id() { return this.#t.id; }
  get ping() { return this.#t.ping; }
  get code() { return this.#code; }

  #install(make) {
    let current = true; // hooks of a replaced transport go dead
    const t = make({
      state: (id, obj) => {
        if (!current || !this.#code) return;
        if (!this.#peers.has(id)) { if (this.#peers.size >= MAX_PEERS) return; this.#peers.add(id); }
        call(this.onState, id, obj, now());
      },
      left: id => { if (current) this.#drop(id); },
      sync: ids => { if (current) for (const id of [...this.#peers]) if (!ids.has(id)) this.#drop(id); },
      status: s => { if (current) this.#setStatus(s); },
      lobby: list => { if (current) this.#setLobby(list); },
    });
    const old = this.#t;
    this.#t = t;
    this.#retire?.();
    this.#retire = () => { current = false; };
    old?.close();
  }
  #drop(id) { if (this.#peers.delete(id)) call(this.onLeave, id); }
  #setStatus(s) {
    if (s === this.status || this.#closed) return;
    this.status = s;
    this.#downAt = s === 'reconnecting' ? now() : 0;
    call(this.onStatus, s);
  }
  #setLobby(list) {
    const key = JSON.stringify(list);
    if (key === this.#lobbyKey) return;
    this.#lobbyKey = key;
    this.#lobby = list;
    for (const cb of this.#lobbyCbs) call(cb, list);
  }

  /** Used by connect(): switch to a better transport now, or as soon as the current match is left. */
  _adopt(make) {
    if (this.#closed) return;
    if (this.#code) { this.#next = make; return; }
    this.#next = null;
    try { this.#install(make); } catch { return; }
    this.#setStatus('connected');
    call(this.onKind, this.kind);
  }

  /** Calls cb now and on every change; returns an unsubscribe function. */
  lobby(cb) {
    this.#lobbyCbs.add(cb);
    call(cb, this.#lobby);
    return () => { this.#lobbyCbs.delete(cb); };
  }

  /** Resolves true once in the match, false otherwise (see net.error). Leaves the current match first. */
  async join(code) {
    if (this.#closed) { this.error = 'closed'; return false; }
    if (typeof code !== 'string' || !CODE_RE.test(code)) { this.error = 'bad_code'; return false; }
    this.leave();
    const token = ++this.#joining;
    this.#code = code;
    let reason;
    try { reason = await this.#t.join(code); } catch { reason = 'failed'; }
    if (token !== this.#joining) { this.error = 'cancelled'; return false; }
    this.error = reason;
    if (reason) this.leave();
    return !reason;
  }

  /** Leaves the match without onLeave calls for the others. */
  leave() {
    if (!this.#code) return;
    this.#joining++;
    this.#code = this.#sentJson = '';
    this.#pending = null;
    this.#peers.clear();
    try { this.#t.leave(); } catch (err) { console.error(err); }
    if (this.#next) this._adopt(this.#next);
  }

  /** Queues my absolute state. The object may be reused; it is serialised at the moment it is sent. */
  send(obj) {
    if (!this.#code || this.#closed) return;
    this.#pending = obj;
    this.#flush(now());
  }
  #flush(t) {
    if (this.#pending === null || t - this.#sentAt < SEND_MS) return;
    let json;
    try { json = JSON.stringify(this.#pending); } catch { /* cyclic */ }
    if (json?.[0] !== '{' || byteLength(json) > MAX_JSON) {
      if (!this.#warned) console.warn('net.send: state is not a plain object or is larger than ' + MAX_JSON + ' bytes; dropped');
      this.#warned = true;
      this.#pending = null;
      return;
    }
    if (json === this.#sentJson && t - this.#sentAt < REFRESH_MS) { this.#pending = null; return; }
    if (this.#t.publish(json) === false) return; // congested, try again next tick
    this.#pending = null;
    this.#sentJson = json;
    this.#sentAt = t;
  }

  peers() { return [...this.#peers]; }

  #tick() {
    const t = now();
    this.#t.tick(t);
    this.#flush(t);
    if (this.#downAt && t - this.#downAt > DROP_PEERS_MS) {
      this.#downAt = 0;
      for (const id of this.peers()) this.#drop(id);
    }
  }

  /** Releases every timer, listener and connection. */
  close() {
    if (this.#closed) return;
    this.leave();
    this.#closed = true;
    this.#stopTick();
    this.#retire();
    this.#lobbyCbs.clear();
    this.#t.close();
  }
}

async function probeServer(ms) {
  const loc = globalThis.location;
  if (typeof fetch !== 'function' || typeof WebSocket !== 'function' || !/^https?:$/.test(loc?.protocol ?? '')) return '';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(new URL('/api/hello', loc.href), { signal: ctl.signal, cache: 'no-store' });
    if (!res.ok || (await res.json())?.sandline !== 1) return '';
    const url = new URL('/ws', loc.href);
    url.protocol = loc.protocol === 'https:' ? 'wss:' : 'ws:';
    return url.href;
  } catch { return ''; } finally { clearTimeout(timer); }
}

async function connectRelay(url, ms, required) {
  let relay;
  const net = new Net(hooks => relay = new Relay(url, hooks));
  const ok = await within(relay.first, ms, false);
  if (ok || !required) return net;
  net.close();
  return null;
}

/** Picks a transport; always resolves. Timeouts are options for the tests. */
export async function connect({ probeMs = 1500, relayMs = 5000, roomMs = 4000 } = {}) {
  let override = '';
  try { override = new URLSearchParams(globalThis.location?.search ?? '').get('ws') ?? ''; } catch { /* none */ }
  if (/^wss?:\/\//i.test(override)) {
    const net = await connectRelay(override, relayMs, true);
    if (net) return net;
  }

  const claude = globalThis.window?.claude ?? globalThis.claude;
  const local = hooks => { try { return new Local(hooks); } catch { return new Offline(hooks); } };
  if (typeof claude?.use === 'function') {
    // Hosted as an artifact: there is no server to look for.
    const asked = quiet(() => claude.use('room'));
    let net = null;
    const adopt = room => { if (room) net._adopt(hooks => new Room(room, hooks)); };
    const room = await within(asked, roomMs, null, adopt);
    net = new Net(room ? hooks => new Room(room, hooks) : local);
    return net;
  }

  const url = await probeServer(probeMs);
  if (url) return connectRelay(url, relayMs, false); // keeps retrying in the background if it is not up yet
  return new Net(local);
}
