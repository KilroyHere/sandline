import { World } from './physics.js';
import { loadMap, mapInfo, publicCode } from './maps/index.js';
import { WEAPONS, W, WEAPON_IDS, isNade } from './weapons.js';
import { createUI } from './ui.js';
import { createAudio } from './audio.js';
import { createRenderer } from './render.js';
import { ViewModel, prebuildPlayers } from './models.js';
import { connect, every } from './net.js';
import { Input } from './input.js';
import { Game } from './game.js';
import { createCommands, createConsole } from './console.js';

const A = createAudio(); let R, game, net, input, view, world, state = 'loading', busy = false;
const ui = createUI({
  onPlay: play, onResume: () => { A.unlock(); input.lock(); }, onLeave: leave, onLoadout: l => { game?.setLoadout({ ...l }); if (state === 'game') { ui.loadout(false); relock(); } },
  onBuy: item => { const no = game?.bomb.request(item); A.play(no ? 'dry' : 'magin'); }, onAuto: () => { const n = game?.bomb.auto() ?? 0; A.play(n ? 'magin' : 'dry'); return n; }, onSettings: apply, onChat: s => { game?.chat(s); if (state === 'game' && !input.locked) relock(); }, onHover: () => A.play('hover'), onClick: () => { A.unlock(); A.play('click'); }, busy: () => con?.open,
});
const commands = createCommands({ game: () => game, ui, leave: () => leave(), clear: () => con.clear() });
const con = createConsole(ui.root, {
  ready: () => state !== 'loading' && !busy, run: s => commands.run(s), match: s => commands.match(s), opened: () => { input.clear(); if (ui.loadoutOpen) { choosing = false; ui.loadout(false); } }, // the shop would take the digits
  closed: () => { if (state === 'game' && !choosing && !input.locked) relock(); }, // the pointer stays caught while typing, unless Esc let it go
});
function apply(s) { A.setVolume(s.volume); if (!R) return; R.setQuality(s.quality); R.setFov(game.me ? game.fov() : 62); }

function relock() { choosing = false; input.lock(); }

async function boot() {
  if (window.sandlineSupport && !window.sandlineSupport.webgl2) return; // the page already explains why
  const link = connect({ probeMs: 5000 }), info = mapInfo(ui.settings.match.map); ui.loading(.02, `Building ${info.name.toLowerCase()}`);
  const map = await loadMap(info.id); world = new World(map.build(), map); ui.setMap(map);
  R = await createRenderer(ui.canvas, world, (f, l) => ui.loading(.05 + f * .85, l));
  ui.loading(.92, 'Kitting out players'); await new Promise(requestAnimationFrame); prebuildPlayers();
  R.viewCamera.fov = 66; R.viewCamera.updateProjectionMatrix(); // keeps the gun clear of the centre of the screen
  view = new ViewModel(R.viewScene, R.actorMaterial, R.viewCamera.fov); view.setVisible(false); game = new Game({ R, A, ui, world, view }); game.openMap = openMap; game.follow = follow; warm();
  input = new Input(ui.canvas); input.onKey = key; input.onLock = onLock; apply(ui.settings);
  addEventListener('resize', () => R.resize()); R.resize();
  document.addEventListener('visibilitychange', () => { if (game.active && game.net) { game.elect(); if (game.host) game.balance(); game.sendState(); } });
  ui.canvas.addEventListener('click', () => { if (state === 'game' && !input.locked && !ui.isTyping()) input.lock(); });
  requestAnimationFrame(loop); every(33, send); setInterval(() => game.upkeep(), 1000);
  net = await link; net.lobby(l => ui.setLobby(l, net.kind)); net.onStatus = s => ui.setStatus(s === 'connected' ? '' : s);
  ui.loading(1, 'Ready'); state = 'menu'; ui.show('menu'); ready = physical();
}
// The rigid-body world (ragdolls, props, dropped guns) loads behind the menu. If it cannot run, the game plays without it.
async function physical() {
  try {
    const { createSim } = await import('./sim.js');
    game.setSim(await createSim({ R, brushes: world.brushes, map: world.map, onSound: (n, x, y, z, speed) => { const c = game.cam; if (Math.hypot(x - c.x, y - c.y, z - c.z) < 1600) A.play(n, { x, y, z, speed }); } }));
  } catch (e) { console.warn('Playing without rigid bodies:', e); }
}
// Another map: the old one's walls, buffers and rigid bodies go before the new ones are made. The loading screen covers it, and
// loop() draws nothing meanwhile. False when the files cannot be had; the old map then stays as it was.
async function openMap(id) {
  const { name } = mapInfo(id); swapping = true; ui.loading(.02, `Off to ${name.toLowerCase()}`);
  try {
    await ready; const map = await loadMap(id); if (!map) return false;
    const old = game.sim?.raw; game.setSim(null); old?.dispose(); world.load(map.build(), map); game.settle(); ui.setMap(map);
    await R.setMap(f => ui.loading(.1 + f * .5, `Laying out ${name.toLowerCase()}`)); ui.loading(.7, 'Setting things in their places'); ready = physical(); await ready; return true;
  } catch (e) { console.error(e); return false; } finally { swapping = false; ui.loading(1); }
}
// The host of this match plays on another map: go there, the way everybody comes in.
async function follow(map) { if (busy) return; busy = true; await enter({ ...game.asked, map }); }

// Draw one frame with every weapon and effect present, so nothing compiles or uploads during a fight.
function warm() {
  const [ox, , oz] = world.map.open, at = (x, y, z) => [x + ox, y, z + oz], c = R.camera; c.position.set(ox - 300, 64, oz - 40); c.rotation.set(0, -Math.PI / 2, 0); view.setVisible(true);
  for (let i = 0; i < WEAPON_IDS.length; i++) { const w = WEAPON_IDS[i], m = game.free[i]; view.equip(w); view.update(.5, { speed: 0, ground: true, vy: 0, lookDX: 0, lookDY: 0, duck: 0, reloading: false, scoped: false, recoilP: 0, recoilY: 0 }); m.setWeapon(w); m.setTeam(i % 3); m.root.visible = true; m.root.position.set(ox - 100, 0, oz - 180 + i * 30); R.render(.016); }
  game.free.forEach((m, i) => { m.root.visible = true; m.root.position.set(ox - 20, 0, oz - 240 + i * 24); }); R.render(.016); // uploads every soldier's bones
  R.fx.explosion(...at(0, 30, -40)); R.fx.impact(...at(0, 30, -40), -1, 0, 0, 0); R.fx.tracer(...at(-200, 50, -40), ...at(100, 50, -40)); R.fx.muzzle(...at(-200, 50, -40), 1, 0, 0); R.fx.shell(...at(-200, 60, -40), 0, 50, 0); R.fx.blood(...at(-100, 50, -40), 1, 0, 0); for (let m = 0; m < 12; m++) R.fx.impact(...at(0, 20 + m * 4, -40), -1, 0, 0, m, m & 1); R.fx.splat(...at(0, 40, -60), -1, 0, 0); R.fx.ricochet(...at(-100, 40, -40), 1, .2, 0); R.fx.flash(...at(-50, 30, -70)); R.fx.smoke('warm', ...at(40, 0, -40), 5); R.render(.016); R.render(.016);
  R.fx.clear(); for (const m of game.free) m.root.visible = false; view.setVisible(false);
}

async function play(o) {
  if (busy || state === 'loading') return; busy = true; A.unlock(); input.lock(); ui.setStatus('Joining match'); await Promise.race([ready, new Promise(r => setTimeout(r, 12000))]); // never load physics during a fight
 
  const online = o.mode !== 'practice' && o.mode !== 'watch' && net.kind !== 'offline'; let code = (o.code || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12);
  if (o.mode === 'quick') code = publicCode(o.map, o.gameMode); // one per map and mode, so nobody lands on a map they did not pick
  await enter({ net: online ? net : null, code: code || 'public', name: o.name, gameMode: o.gameMode, map: o.map, bots: o.bots, difficulty: o.difficulty, watch: o.mode === 'watch', loadout: { ...ui.settings.loadout } }, o.mode === 'quick', online && (o.mode === 'create' || o.mode === 'join'));
}
// Into a match and onto the screen. quick: any public match will do. invite: show the code, so others can be told
async function enter(o, quick = false, invite = !!invited) {
  let r;
  for (let i = 1; i < 6; i++) { // quick play rolls over to the next public match when one is full
    r = await game.start({ ...o, code: i > 1 ? o.code + i : o.code }).catch(e => { console.error(e); return 'error'; });
    if (!quick || r !== 'full' && r !== 'map') break;
  }
  busy = false; if (r !== true) { game.stop(); input.unlock(); state = 'menu'; ui.show('menu'); ui.setStatus(r === 'full' ? 'That match is full' : r === 'map' ? 'That match is on a map this version does not know. Reload the page' : 'Could not join, try again'); return; }
  ui.setStatus(''); invited = invite && !/^public/.test(o.code) ? o.code : ''; ui.setMatch({ code: invited }); A.ambient(true); input.enabled = true; state = 'game'; ui.show('game');
  if (!input.locked) { state = 'paused'; ui.show('paused'); }
}
function leave() { game.stop(); input.enabled = false; input.unlock(); state = 'menu'; ui.show('menu'); A.ambient(false); R.setFov(62); }
function onLock(on) {
  if (!game.active || busy) return;
  if (on) { state = 'game'; input.enabled = true; choosing = false; ui.loadout(false); ui.show('game'); } else if (!ui.isTyping() && !choosing) { state = 'paused'; input.enabled = false; ui.scoreboard(false, []); ui.show('paused'); }
}
let choosing = false; // loadout picker is open, so losing the pointer lock is not a pause
function key(k) {
  const me = game.me, g = me?.gun; if (!g || state !== 'game') return;
  if (k === 'KeyT' || k === 'Enter') { input.clear(); ui.openChat(); return; } if (game.watching || !me.alive && k !== 'KeyB') return;
  if (/^Digit[1-6]$/.test(k)) g.select(g.slots[+k[5] - 1]); else if (k === 'KeyG') { const n = [7, 8, 9], i = n.indexOf(g.cur); for (let j = 1; j < 4; j++) if (g.mag[n[(i + j) % 3]]) { g.select(n[(i + j) % 3]); break; } } else if (k === 'KeyQ') g.select(g.last); else if (k === 'KeyR') me.cmd.reload = true;
  else if (k === 'KeyX') game.drops.throwAway(me); else if (k === 'KeyE') game.drops.use(me);
  else if (k === 'KeyF') { if (!g.reloading && !g.scope) view.inspect(); } else if (k === 'KeyB') { if (game.match.mode === 3 && !game.bomb.open()) return; choosing = true; ui.loadout(true); input.unlock(); }
}
function readInput(dt) {
  if (con.open) input.clear();
  const me = game.me, g = me.gun, s = ui.settings, lens = g.scope || (game.lens ? game.glassLevel : 0), zoom = lens ? Math.tan((g.def.zoom ?? WEAPONS[W.AWP].zoom)[lens - 1] * Math.PI / 360) / Math.tan(s.fov * Math.PI / 360) * s.zoomSens : 1, k = s.sens * .022 * Math.PI / 180 * zoom;
  const dx = input.dx * k, dy = input.dy * k; input.dx = input.dy = 0; vm.lookDX = dx; vm.lookDY = dy;
  const left = input.fire || !!(input.tap & 1), right = input.fire2 || !!(input.tap & 2), press = left ? 1 : right ? -1 : 0; if (!me.alive && game.spec && press && !clicked) game.spec = game.nextSpec(game.spec, press); clicked = press !== 0;
  if (me.alive) { me.yaw -= dx; if (Math.abs(me.yaw) > 1e3) me.yaw %= 2 * Math.PI; me.pitch = Math.max(-1.553, Math.min(1.553, me.pitch + (s.invertY ? dy : -dy))); }
  const c = me.cmd, off = ui.isTyping(); c.f = off ? 0 : (input.down('KeyW', 'ArrowUp') ? 1 : 0) - (input.down('KeyS', 'ArrowDown') ? 1 : 0); c.s = off ? 0 : (input.down('KeyD', 'ArrowRight') ? 1 : 0) - (input.down('KeyA', 'ArrowLeft') ? 1 : 0);
  c.jump = !off && input.down('Space'); c.duck = input.down('KeyC', 'ControlLeft', 'ControlRight'); c.walk = input.down('ShiftLeft', 'ShiftRight'); c.autoHop = s.autoHop; c.fire = left || input.down('KeyV'); c.fire2 = right; c.use = !off && input.down('KeyE');
  if (!me.alive) input.wheel = 0; else if (input.wheel) { const i = g.slots.indexOf(g.cur); let n = i; do n = (n + (input.wheel > 0 ? 1 : 5)) % 6; while (g.slots[n] < 0 || isNade(g.slots[n]) && !g.mag[g.slots[n]]); g.select(g.slots[n]); input.wheel = 0; }
}

const STILL = { viewP: 0, viewY: 0, scope: 0, cur: 0, mag: [1], reloading: 0 }; // the gun of someone on another computer, whose ammunition is not known here
const vm = { speed: 0, forward: 0, side: 0, ground: true, vy: 0, lookDX: 0, lookDY: 0, duck: 0, reloading: false, scoped: false, recoilP: 0, recoilY: 0, ammo: 1, hp: 100 };
const hud = { hp: 0, armor: 0, ammo: 0, reserve: 0, weapon: 0, slots: null, nades: 0, time: 0, scoreA: 0, scoreB: 0, teamMode: false, limit: 0, fps: 0, ping: 0, spread: 0, scoped: false, alive: true, protect: false, reloadFrac: 0 };
let ready = null, swapping = false, invited = '', paceAt = 0, last = 0, radarAt = 0, clicked = false;
function loop(t) {
  requestAnimationFrame(loop); if (swapping || R.pace.skip()) return; const gap = (t - last) / 1000, dt = Math.min(.1, Math.max(.0005, gap)) * (game.cheats?.speed ?? 1); last = t; const cam = R.camera;
  if (game.active && game.me && game.match) {
    if (choosing && !ui.loadoutOpen && !input.locked) relock();
    const n = game.n; readInput(dt); if (!(game.offline && state === 'paused')) game.frame(dt); if (game.n !== n) input.tap = 0; if (!game.active) return;
    const me = game.eyes, g = me.gun || STILL, up = me.alive, c = game.cam, rad = Math.PI / 180; game.flinch = (game.flinch || 0) * Math.exp(-dt * 9); game.shake = (game.shake || 0) * Math.exp(-dt * 6);
    const sh = game.shake * .02; cam.position.set(c.x, c.y, c.z); cam.rotation.set(c.pitch + (up ? g.viewP + game.flinch : 0) * rad + (up ? game.punch.pitch : 0) + Math.sin(t * .0011) * .0009 * (up && g.scope ? 2 : 1) + Math.sin(t * .05) * sh, c.yaw - (up ? g.viewY + (game.flinchY || 0) * game.flinch : 0) * rad + Math.sin(t * .00073) * .0008 * (g.scope ? 2 : 1) + (up ? game.punch.yaw : 0), Math.sin(t * .041) * sh + (up ? game.punch.roll : 0), 'YXZ');
    const sy = Math.sin(me.yaw), cy = Math.cos(me.yaw); vm.speed = Math.hypot(me.vx, me.vz); vm.step = game.stepOf(me); vm.forward = -me.vx * sy - me.vz * cy; vm.side = me.vx * cy - me.vz * sy; vm.ground = me.ground; vm.vy = me.vy; vm.duck = me.duckAmt; vm.hp = me.hp; vm.reloading = !!g.reloading; vm.scoped = game.lens || (g === STILL ? me.scoped : g.scope > 0); vm.recoilP = g.viewP; vm.recoilY = g.viewY; vm.ammo = g.mag[g.cur]; if (me !== game.me) { vm.lookDX = game.lookDX; vm.lookDY = game.lookDY; } view.update(dt, vm);
    A.listener(c.x, c.y, c.z, c.yaw, c.pitch); const h = me.gun ? me : game.me; drawHud(t, h, h.gun);
  } else if (state !== 'loading') { // menu: slow glide over the map
    const SHOTS = world.map.shots, k = (t / 14000) % SHOTS.length, a = SHOTS[k | 0], f = k % 1; // slow dolly shots through the streets
    cam.position.set(a[0] + (a[3] - a[0]) * f, a[1] + (a[4] - a[1]) * f, a[2] + (a[5] - a[2]) * f); cam.lookAt(a[6], a[7], a[8]); R.setFov(56);
  }
  game.sim?.cull(cam); R.render(dt, state !== 'game' || !game.eyes?.alive || game.frozen(), gap);
}
function drawHud(t, me, g) {
  const m = game.match, d = g.def, eye = game.eyes, s = game.scores(); hud.hp = me.hp; hud.armor = Math.round(me.armor); hud.ammo = g.mag[g.cur]; hud.reserve = g.res[g.cur]; hud.weapon = g.cur; hud.slots = g.slots; hud.nades = g.mag[g.cur]; hud.counts = g.mag; hud.mode = m.mode; hud.round = m.round; hud.freeze = (m.mode === 2 || m.mode === 3 && !m.phase) && m.rs === 0 ? m.left : 0; hud.aliveA = game.alive(1); hud.aliveB = game.alive(2); hud.spectating = !game.me.alive && game.spec ? game.spec.name : ''; hud.doing = game.doing(game.spec); hud.watching = game.watching; hud.pick = game.drops.near && !me.use && !game.bomb.wantsHands(me) ? game.drops.near.w : -1; hud.blind = Math.min(1, me.blind / 1.4); hud.names = game.nameTags(R.camera, innerWidth, innerHeight); hud.time = m.left; hud.scoreA = s[0]; hud.scoreB = s[1]; hud.team = me.team; hud.teamMode = !!m.mode; if (t > paceAt) { paceAt = t + 1000; const q = R.pace; hud.pace = ` of ${Math.round(1 / q.refresh / q.every)}, ${Math.round((q.late || 0) * 100)}% late, detail ${R.stats.scale.toFixed(2)}`; } hud.limit = m.limit;
  hud.fps = R.stats.fps; hud.ping = game.net?.ping ?? 0; hud.spread = Math.tan((g.spread(me.body) + (d.cone || 0)) * Math.PI / 180) / Math.tan(R.camera.fov * Math.PI / 360) * innerHeight / 2; hud.scoped = g.scope > 0 || game.lens; hud.alive = me.alive; hud.protect = me.protect; hud.reloadFrac = g.reloading ? 1 - g.reloading / g.reloadTotal : 0; if (m.mode === 3) game.bomb.hud(hud, R.camera, innerWidth, innerHeight); ui.hud(hud);
  if (t > radarAt) { radarAt = t + 50; if (ui.settings.minimap) ui.drawRadar(eye.x, eye.z, eye.yaw, game.radarDots(), m.mode === 3 ? game.bomb.spots : null); const tab = state === 'game' && input.down('Tab') || m.phase === 1; if (tab) { ui.scoreboard(true, game.rows(), { teamMode: !!m.mode }); } else if (game.tab) ui.scoreboard(false, []); game.tab = tab; }
}
// Runs off a worker-backed timer, so a background tab still reports itself instead of freezing for everyone else.
let sentAt = 0;
function send() { const n = performance.now(); game.idle(); if (game.active && game.net && game.match && game.me?.life && n - sentAt > (document.hidden ? 450 : 28)) { sentAt = n; game.sendState(); } }

if (/[?&]debug/.test(location.search)) window.__sandline = { get game() { return game; }, get R() { return R; }, get net() { return net; }, get input() { return input; }, get state() { return state; }, get view() { return view; }, ui, A };
boot().catch(e => { console.error(e); ui.fatal('The game could not start', e.message + '. Reload the page to try again.'); });
