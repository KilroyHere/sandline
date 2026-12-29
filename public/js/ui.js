// Menus and HUD. Builds its own DOM inside #ui; index.html only supplies the canvas and the loading screen.
// hud() runs every frame, so it compares against the last values and touches the DOM only when something changed.
import { MAPS, mapInfo, publicMatch } from './maps/index.js';
import { WEAPONS, PRIMARY, SECONDARY, isPrimary, isGun, isNade } from './weapons.js';
import { installSprite, weaponIcon, setWeaponIcon, iconHTML, wordmarkHTML } from './icons.js';
import { createBombUI } from './bombui.js';

const GUNS = WEAPONS.map(d => d.name), LOW_AMMO = WEAPONS.map(d => d.mag > 1 ? Math.ceil(d.mag * .26) : -1);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
// Loadout bars, 0..1, read from the real weapon data: damage (with armour penetration), fire rate, control, mobility.
const LOADOUT = [...PRIMARY, ...SECONDARY]; // in the order of the number keys
const STATS = WEAPONS.map(d => {
  const climb = d.pat ? Math.max(...d.pat.y) : (d.kick || 0) * 2;
  return [Math.sqrt(d.dmg * (d.pellets ? d.pellets * .6 : 1) * (1 + d.armor) / 227), d.rpm / 900, 1 - climb / 11, (d.speed - 180) / 70].map(v => clamp(v, .06, 1));
});
const MODES = { // label, one line under the picker
  ffa: ['Free for all', 'Everyone against everyone. Respawn and keep going.'],
  tdm: ['Team deathmatch', 'Blue against orange. Every kill counts for your team.'],
  elim: ['Elimination', 'One life per round. First team to win 7 rounds.'],
  bomb: ['Bomb defusal', 'Plant the bomb or stop it. Blue defends, orange attacks. Earn money, buy guns, swap sides after six rounds.'],
}, MODE_IDS = Object.keys(MODES), NONE = [], SLOTS = 6, TAGS = 8;
const COLORS = ['#3dffb0', '#ffffff', '#ffe53d', '#4fd8ff', '#ff5cc8', '#ff4b1e'];
const NAMES = ['Rook', 'Marlow', 'Vesper', 'Tamsin', 'Osprey', 'Calder', 'Juniper', 'Bram', 'Sable', 'Wren', 'Dov', 'Isolde'];
const STORE = 'sandline.settings';
const LIMITS = { sens: [.1, 10], zoomSens: [.1, 2], fov: [70, 110], volume: [0, 1] }, XLIMITS = { size: [0, 20], gap: [0, 16], thick: [1, 6] };
const cleanCode = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12);
const cleanName = s => String(s || '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e]/g, '').trim().slice(0, 16);

function loadSettings() {
  const d = {
    name: NAMES[Math.random() * NAMES.length | 0], sens: 2, zoomSens: 1, fov: 90, volume: .7, quality: 'auto',
    crosshair: { color: COLORS[0], size: 6, gap: 4, thick: 2, dot: false, dynamic: true },
    autoHop: true, invertY: false, showFps: false, minimap: true, hitMarks: false,
    loadout: { primary: 0, secondary: 5 }, match: { gameMode: 'ffa', map: 'town', bots: 7, difficulty: 1 },
  };
  try {
    const s = JSON.parse(localStorage.getItem(STORE)) || {};
    const take = (to, from, lim) => {
      for (const k in to) {
        const v = from?.[k]; if (v === undefined || typeof v !== typeof to[k]) continue;
        if (typeof v === 'object') { if (v) take(to[k], v, k === 'crosshair' ? XLIMITS : {}); }
        else if (typeof v === 'number') { if (Number.isFinite(v)) to[k] = lim[k] ? clamp(v, ...lim[k]) : v; } else to[k] = v;
      }
    };
    take(d, s, LIMITS);
  } catch { /* storage blocked: defaults */ }
  d.name = cleanName(d.name) || NAMES[0];
  if (!['auto', 'low', 'medium', 'high'].includes(d.quality)) d.quality = 'auto';
  if (!/^#[0-9a-f]{6}$/i.test(d.crosshair.color)) d.crosshair.color = COLORS[0];
  if (!PRIMARY.includes(d.loadout.primary)) d.loadout.primary = 0;
  if (!SECONDARY.includes(d.loadout.secondary)) d.loadout.secondary = 5;
  d.match.gameMode = MODES[d.match.gameMode] ? d.match.gameMode : 'ffa';
  d.match.map = mapInfo(d.match.map).id; d.match.bots = clamp(d.match.bots | 0, 0, 9); d.match.difficulty = clamp(d.match.difficulty | 0, 0, 3);
  return d;
}

// Four bars and a dot moved with transforms only. Offsets are precomputed so a moving crosshair allocates nothing.
class Crosshair {
  constructor(parent) {
    this.el = document.createElement('div'); this.el.className = 'xh'; this.b = [];
    for (let i = 0; i < 5; i++) { const e = document.createElement('i'); this.b.push(e); this.el.appendChild(e); }
    parent.appendChild(this.el); this.q = -1;
  }
  set(c) {
    const t = Math.round(c.thick), h = t >> 1, s = Math.round(c.size), b = this.b; this.c = c; this.q = -1; this.t = [[], [], [], []];
    this.el.style.setProperty('--x', c.color); this.h = h;
    for (let i = 0; i < 4; i++) { const v = i < 2; b[i].style.width = (v ? t : s) + 'px'; b[i].style.height = (v ? s : t) + 'px'; b[i].style.display = s ? '' : 'none'; }
    b[4].style.cssText = `width:${t}px;height:${t}px;transform:translate(${-h}px,${-h}px);display:${c.dot || !s ? 'block' : 'none'}`;
    this.spread(0);
  }
  spread(px) {
    const q = this.c.dynamic ? clamp(Math.round(px * 2), 0, 400) : 0; if (q === this.q) return; this.q = q;
    const T = this.t, h = this.h;
    if (T[0][q] === undefined) {
      const s = Math.round(this.c.size), g = this.c.gap + q / 2, o = (this.c.thick & 1);
      T[0][q] = `translate(${-h}px,${-g - s}px)`; T[1][q] = `translate(${-h}px,${g + o}px)`;
      T[2][q] = `translate(${-g - s}px,${-h}px)`; T[3][q] = `translate(${g + o}px,${-h}px)`;
    }
    for (let i = 0; i < 4; i++) this.b[i].style.transform = T[i][q];
  }
}

const seg = (id, label, items, cls = '') => `<div class="seg ${cls}" role="group" aria-label="${label}" data-seg="${id}">${items.map(([v, t]) => `<button type="button" data-v="${v}">${t}</button>`).join('')}</div>`;
const slider = (k, label, min, max, step) => `<label class="row"><span>${label}</span><input type="range" data-set="${k}" min="${min}" max="${max}" step="${step}"><output data-out="${k}"></output></label>`;
const toggle = (k, label) => `<div class="row tog"><span id="tg-${k.replace('.', '-')}">${label}</span><button type="button" class="sw" role="switch" aria-labelledby="tg-${k.replace('.', '-')}" data-tog="${k}"></button></div>`;
const key = (what, ...k) => `<div><dt>${what}</dt><dd>${k.map(x => `<kbd>${x}</kbd>`).join('')}</dd></div>`;
const gunCard = w => `<button type="button" class="w" data-gun="${w}">${iconHTML(w)}<span class="nm"><b>${GUNS[w]}</b><kbd>${(LOADOUT.indexOf(w) + 1) % 10}</kbd></span><span class="st">${['Damage', 'Fire rate', 'Control', 'Mobility'].map((t, i) => `<span>${t}</span><i style="--v:${STATS[w][i] * 100}%"></i>`).join('')}</span></button>`;
const panel = (id, title, body) => `<section class="panel" id="p-${id}" role="dialog" aria-labelledby="h-${id}" hidden><header><h2 id="h-${id}">${title}</h2><button type="button" class="x" data-act="close" aria-label="Close">${iconHTML('close')}</button></header><div class="body">${body}</div></section>`;

const HTML = `
<div id="hud">
  <div id="hurt"></div><div id="low"></div><div id="scope" hidden><i></i></div>
  ${'<div class="tag"><span><b></b><i></i></span></div>'.repeat(TAGS)}
  <div id="mid">
    ${'<svg class="arc" viewBox="-130 -130 260 260"><path d="M-46-103A113 113 0 0 1 46-103A420 420 0 0 0-46-103Z"/></svg>'.repeat(6)}
    <svg id="hit" viewBox="-50 -50 100 100">${['o', ''].map(c => `<path class="${c}" d="M14 14 36 36M-14 14-36 36M14-14 36-36M-14-14-36-36"/>`).join('')}</svg>
    <div id="rel" hidden><p></p><div class="bar"><i></i></div></div><div id="conf"></div>
  </div>
  <canvas id="radar"></canvas><div id="blind" hidden></div><div id="perf"></div>
  <div id="top"><div class="s a pl"><small></small><span></span><div class="lim"></div></div><div class="t"><span></span><div class="lim"></div></div><div class="s b pl"><span></span><small></small><div class="lim"></div></div></div>
  <ul id="feed">${'<li class="pl"><span></span><svg></svg><span></span></li>'.repeat(6)}</ul>
  <div id="vit"><div class="hp pl">${iconHTML('health')}<span class="big"></span><div class="bar"><i></i></div></div><div class="ar pl">${iconHTML('armor')}<span class="big"></span><div class="bar"><i></i></div></div></div>
  <div id="slots"></div><div id="arm" class="pl"><div class="wi"></div><div class="am"><b class="big"></b><span></span></div></div>
  <div id="pick" hidden></div><div id="prot" hidden>${iconHTML('armor')}Spawn protection</div>
  <div id="frz" hidden><span></span><b></b></div><div id="spec" hidden><span>Watching <b></b></span><i></i><span>Click for next, right click for previous</span></div>
  <div id="ban"><div class="in"><b></b><span></span></div></div>
  <div id="death" hidden><p></p><div class="who"><b></b><div class="wi"></div></div><ul></ul><div class="ft"><span></span><span></span></div><div class="bar"><i></i></div></div>
</div>
<div id="score" class="ffa" hidden><header><h2></h2><span></span></header><div class="cols">${[1, 2].map(g => `<div class="g${g}"><div class="h"><b></b><span>Kills</span><span>Deaths</span><span>Ping</span></div></div>`).join('')}</div></div>
<div id="chat"><ul aria-live="polite"></ul><form><input class="txt" maxlength="120" autocomplete="off" placeholder="Message everyone. Enter sends, Esc closes" aria-label="Chat message"></form></div>

<main id="menu" class="screen">
  <div class="horizon"></div>
  <div class="rail"><h1>${wordmarkHTML()}</h1>
    <form class="stack" id="play">
      <label class="field"><span>Your name</span><input class="txt" id="name" maxlength="16" autocomplete="off" spellcheck="false" placeholder="Pick a name"></label>
      <button type="submit" class="go"><b>PLAY</b><small id="sum"></small></button>
      <div>${seg('gameMode', 'Mode', MODE_IDS.map(m => [m, MODES[m][0]]))}<p id="modeline"></p></div>
      <div>${seg('map', 'Map', MAPS.map(m => [m.id, m.name]))}<p id="mapline"></p></div>
      <div class="opt"><span class="lab">Bots</span>${seg('bots', 'Number of bots', [...Array(10).keys()].map(i => [i, i]), 'num')}</div>
      <div class="opt"><span class="lab">Bot difficulty</span>${seg('difficulty', 'Bot difficulty', [[0, 'Easy'], [1, 'Normal'], [2, 'Hard'], [3, 'Expert']])}</div>
      <div class="pair"><button type="button" class="btn" data-act="practice">Practice vs bots</button><button type="button" class="btn" data-act="watch">Watch bots play</button></div>
      <button type="button" class="btn" data-panel="private">Private match</button>
    </form>
  </div>
  <nav id="nav"><claude-share></claude-share><button type="button" class="btn" data-panel="controls">Controls</button><button type="button" class="btn" data-panel="settings">Settings</button></nav>
  <section id="live"><h3>Live matches</h3><p id="live-note"></p><ul id="live-list"></ul></section>
</main>
<section id="pause" class="screen" aria-label="Paused">
  <div class="horizon"></div>
  <div class="rail"><div>${wordmarkHTML()}</div>
    <div class="stack">
      <div class="code" hidden><span>Invite code <b></b></span><button type="button" class="btn" data-act="copy">Copy</button></div>
      <button type="button" class="go" data-act="resume"><b>RESUME</b><small>Click to take the mouse again</small></button>
      <button type="button" class="btn" data-act="loadout">Change loadout</button>
      <div class="pair"><button type="button" class="btn" data-panel="settings">Settings</button><button type="button" class="btn" data-panel="controls">Controls</button></div>
      <button type="button" class="btn" data-act="leave">Leave match</button>
    </div>
  </div>
  <div id="hint">Click anywhere to resume</div>
</section>
${panel('private', 'Private match', `
  <h3>Start one</h3><p>Send this code to your friends. They type it in below.</p>
  <div class="codebox"><output id="code"></output><button type="button" class="btn" data-act="copy">Copy</button></div>
  <button type="button" class="btn light full" data-act="create">Start private match</button>
  <h3>Join a friend</h3><p>Type the code they sent you.</p>
  <form id="join" class="codebox"><input class="txt" id="joincode" maxlength="12" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Match code" aria-label="Match code"><button type="submit" class="btn light" disabled>Join</button></form>`)}
${panel('settings', 'Settings', `
  <h3>Mouse</h3>${slider('sens', 'Sensitivity', .1, 10, .05)}${slider('zoomSens', 'Scoped sensitivity', .1, 2, .05)}${toggle('invertY', 'Invert vertical look')}
  <h3>Picture and sound</h3>${slider('fov', 'Field of view', 70, 110, 1)}${slider('volume', 'Volume', 0, 1, .01)}
  <div class="row"><span>Quality</span><div class="wide">${seg('quality', 'Quality', [['auto', 'Auto'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']])}</div></div>
  <h3>Crosshair</h3><div id="xprev"></div>
  <div class="row"><span>Colour</span><div class="wide sws" role="group" aria-label="Crosshair colour">${COLORS.map((c, i) => `<button type="button" data-col="${c}" style="background-color:${c}" aria-label="${['Mint', 'White', 'Yellow', 'Sky blue', 'Pink', 'Red'][i]}"></button>`).join('')}</div></div>
  ${slider('crosshair.size', 'Length', 0, 20, 1)}${slider('crosshair.gap', 'Gap', 0, 16, 1)}${slider('crosshair.thick', 'Thickness', 1, 6, 1)}
  ${toggle('crosshair.dot', 'Centre dot')}${toggle('crosshair.dynamic', 'Opens up when you move or fire')}
  <h3>Game</h3>${toggle('autoHop', 'Hold Space to keep hopping')}${toggle('hitMarks', 'Hit markers and kill messages')}${toggle('minimap', 'Show radar')}${toggle('showFps', 'Show frame rate and ping')}`)}
${panel('controls', 'Controls', `<dl class="keys">${key('Move', 'W', 'A', 'S', 'D')}${key('Aim', 'Mouse')}${key('Fire', 'Left click')}${key('Scope or stab', 'Right click')}${key('Jump', 'Space')}${key('Crouch', 'C', 'Ctrl')}${key('Walk quietly', 'Shift')}${key('Reload', 'R')}${key('Pick up or swap a gun', 'E')}${key('Drop your gun', 'X')}${key('Weapons', '1-3', 'Wheel')}${key('Console', '`')}${key('Last weapon', 'Q')}${key('HE grenade', '4')}${key('Flashbang', '5')}${key('Smoke', '6')}${key('Next grenade', 'G')}${key('Inspect', 'F')}${key('Plant or defuse', 'E')}${key('Loadout or buy', 'B')}${key('Scores', 'Tab')}${key('Chat', 'T')}${key('Menu', 'Esc')}</dl>
  <p class="tip">A mouse is best. On a trackpad, hold <kbd>V</kbd> to fire while you aim.</p>`)}
<section id="load" role="dialog" aria-label="Loadout" hidden><header><h2>Loadout</h2><p>Press a number to pick, <kbd>B</kbd> to close</p></header><div class="grid">${PRIMARY.map(gunCard).join('')}</div><div class="grid two">${SECONDARY.map(gunCard).join('')}</div></section>
<div id="stat" role="status" hidden></div>`;

export function createUI(handlers = {}) {
  const S = loadSettings(), H = handlers, doc = document;
  let root = doc.getElementById('ui');
  if (!root) { root = doc.createElement('div'); root.id = 'ui'; doc.body.appendChild(root); }
  root.innerHTML = HTML; root.dataset.screen = 'none'; installSprite(root);
  const $ = q => root.querySelector(q), $$ = q => [...root.querySelectorAll(q)];
  const text = (el, v) => { if (el._v !== v) { el._v = v; el.textContent = v; } };
  const still = (() => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } })();
  // A reusable one-shot animation: restarting it costs no layout and no new objects.
  const shot = (el, frames, duration, easing = 'linear') => { const a = el.animate(frames, { duration, easing }); a.cancel(); return a; };
  const again = a => { a.currentTime = 0; a.play(); };

  // ---------- settings ----------
  let saveT = 0;
  const save = () => { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem(STORE, JSON.stringify(S)); } catch { /* blocked */ } }, 250); };
  const get = k => { const [a, b] = k.split('.'); return b ? S[a][b] : S[a]; };
  const put = (k, v) => { const [a, b] = k.split('.'); if (b) S[a][b] = v; else S[a] = v; };
  const FMT = { volume: v => Math.round(v * 100) + '%', fov: v => v + '°', sens: v => v.toFixed(2), zoomSens: v => v.toFixed(2) };
  const mid = $('#mid'), xh = new Crosshair(mid), prev = new Crosshair($('#xprev')), hudEl = $('#hud');
  prev.el.style.cssText = 'left:25%;top:50%'; const prev2 = new Crosshair($('#xprev')); prev2.el.style.cssText = 'left:75%;top:50%';
  const paintSettings = () => {
    for (const e of $$('[data-set]')) { const v = get(e.dataset.set); if (+e.value !== v) e.value = v; e.style.setProperty('--f', (v - e.min) / (e.max - e.min) * 100 + '%'); }
    for (const e of $$('[data-out]')) { const k = e.dataset.out, v = get(k); text(e, FMT[k] ? FMT[k](v) : String(v)); }
    for (const e of $$('[data-tog]')) e.setAttribute('aria-checked', get(e.dataset.tog));
    for (const e of $$('[data-col]')) e.setAttribute('aria-pressed', e.dataset.col === S.crosshair.color);
    for (const g of $$('[data-seg]')) { const k = g.dataset.seg, v = String(k === 'quality' ? S.quality : S.match[k]); for (const b of g.children) b.setAttribute('aria-pressed', b.dataset.v === v); }
    for (const e of $$('[data-gun]')) e.setAttribute('aria-pressed', +e.dataset.gun === S.loadout.primary || +e.dataset.gun === S.loadout.secondary);
    const m = S.match, n = m.bots;
    text($('#sum'), `${MODES[m.gameMode][0]}, ${n ? `up to ${n} ${['easy', 'normal', 'hard', 'expert'][m.difficulty]} bot${n > 1 ? 's' : ''}` : 'players only'}`);
    text($('#modeline'), MODES[m.gameMode][1]); text($('#mapline'), mapInfo(m.map).line);
    xh.set(S.crosshair); prev.set(S.crosshair); prev2.set(S.crosshair);
    hudEl.classList.toggle('nomap', !S.minimap); $('#perf').hidden = !S.showFps;
  };
  const changed = () => { paintSettings(); save(); H.onSettings?.(S); };

  // ---------- menu actions ----------
  const nameEl = $('#name'), joinEl = $('#joincode'), joinBtn = $('#join button');
  nameEl.value = S.name;
  let screen = 'none', myCode = '', matchCode = '', openPanel = null, opener = null, busy = 0;
  const newCode = () => { const A = 'abcdefghjkmnpqrstuvwxyz23456789'; let c = ''; for (let i = 0; i < 5; i++) c += A[Math.random() * A.length | 0]; return c; };
  const setCode = c => { matchCode = c || ''; $('.code').hidden = !matchCode; text($('.code b'), matchCode); };
  const play = (mode, code = '') => {
    if (performance.now() < busy) return; busy = performance.now() + 700; // a double click is one match
    S.name = cleanName(nameEl.value) || S.name; nameEl.value = S.name; save();
    setCode(code); closePanel();
    H.onPlay?.({ mode, code, name: S.name, gameMode: S.match.gameMode, map: S.match.map, bots: S.match.bots, difficulty: S.match.difficulty });
  };
  const showPanel = (id, from) => {
    if (openPanel === id) return closePanel(); closePanel(); openPanel = id; opener = from;
    if (id === 'private') text($('#code'), myCode ||= newCode());
    $('#p-' + id).hidden = false; $('#live').hidden = true; $('#hint').hidden = true;
    for (const b of $$('[data-panel]')) b.setAttribute('aria-expanded', b.dataset.panel === id);
    if (id === 'private') joinEl.focus({ preventScroll: true });
  };
  const closePanel = () => {
    if (!openPanel) return; $('#p-' + openPanel).hidden = true; openPanel = null; $('#live').hidden = false; $('#hint').hidden = false;
    for (const b of $$('[data-panel]')) b.setAttribute('aria-expanded', 'false');
    if (opener && root.contains(doc.activeElement) && opener.offsetParent) opener.focus({ preventScroll: true });
  };
  const copy = async btn => {
    const code = btn.closest('.panel') ? myCode : matchCode; let ok = false;
    try { await navigator.clipboard.writeText(code); ok = true; } catch { // blocked in some frames: old way, then leave it selected
      const t = doc.createElement('input'); t.value = code; t.readOnly = true; t.style.cssText = 'position:fixed;opacity:0;user-select:text;-webkit-user-select:text'; root.appendChild(t); t.select();
      try { ok = doc.execCommand('copy'); } catch { /* not allowed */ } t.remove(); btn.focus({ preventScroll: true });
    }
    btn.textContent = ok ? 'Copied' : 'Select it'; clearTimeout(btn._t); btn._t = setTimeout(() => { btn.textContent = 'Copy'; }, 1600);
    if (!ok) getSelection()?.selectAllChildren(btn.closest('.panel') ? $('#code') : $('.code b'));
  };
  const pick = w => { S.loadout[isPrimary(w) ? 'primary' : 'secondary'] = w; paintSettings(); save(); H.onClick?.(); H.onLoadout?.({ primary: S.loadout.primary, secondary: S.loadout.secondary }); };
  const act = {
    close: () => closePanel(), practice: () => play('practice'), watch: () => play('watch'), create: () => { const c = myCode; myCode = ''; play('create', c); },
    copy, resume: () => H.onResume?.(), leave: () => { closePanel(); setCode(''); H.onLeave?.(); }, loadout: () => api.loadout(true),
  };
  root.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) { if (screen === 'paused' && e.target.closest('#pause') && !e.target.closest('.rail')) { if (!api.loadoutOpen) { closePanel(); H.onResume?.(); } else api.loadout(false); } return; }
    const d = b.dataset; if (!d.gun) H.onClick?.();
    if (d.act) act[d.act](b); else if (d.panel) showPanel(d.panel, b); else if (d.gun) pick(+d.gun); else if (d.tog) { put(d.tog, !get(d.tog)); changed(); }
    else if (d.col) { S.crosshair.color = d.col; changed(); } else if (d.join) play('join', d.join);
    else if (d.v !== undefined) { const k = b.parentNode.dataset.seg; if (k === 'quality') { S.quality = d.v; changed(); } else { S.match[k] = k === 'gameMode' || k === 'map' ? d.v : +d.v; paintSettings(); save(); } }
  });
  let hovered = null;
  root.addEventListener('pointerover', e => { const b = e.target.closest?.('button'); if (b !== hovered) { hovered = b; if (b && !b.disabled) H.onHover?.(); } });
  root.addEventListener('input', e => { const k = e.target.dataset.set; if (k) { put(k, +e.target.value); changed(); } });
  joinEl.addEventListener('input', () => { const c = cleanCode(joinEl.value); if (c !== joinEl.value) joinEl.value = c; joinBtn.disabled = !c; });
  nameEl.addEventListener('change', () => { S.name = cleanName(nameEl.value) || S.name; nameEl.value = S.name; save(); });
  root.addEventListener('submit', e => { e.preventDefault(); if (e.target.id === 'play') play('quick'); else if (e.target.id === 'join') { const c = cleanCode(joinEl.value); if (c) play('join', c); } });
  root.addEventListener('contextmenu', e => { if (!e.target.closest('input')) e.preventDefault(); });
  // Typing never reaches the game. keyup still bubbles so a key held before the field opened cannot stick.
  root.addEventListener('keydown', e => {
    const input = e.target.tagName === 'INPUT';
    if (e.key === 'Escape') { if (chatOpen) closeChat(); else if (openPanel) closePanel(); else if (input) e.target.blur(); else return; e.preventDefault(); e.stopPropagation(); } else if (input) e.stopPropagation();
  });

  // ---------- loadout ----------
  const loadEl = $('#load');
  addEventListener('keydown', e => {
    if (loadEl.hidden || isTyping()) return; const m = /^(?:Digit|Numpad)(\d)$/.exec(e.code), w = m ? LOADOUT[(+m[1] + 9) % 10] : undefined;
    if (w !== undefined) pick(w); else if (e.code === 'KeyB' || e.key === 'Escape') { if (!e.repeat) api.loadout(false); } else return;
    e.preventDefault(); e.stopImmediatePropagation();
  }, true);

  const bomb = createBombUI(root, H);

  // ---------- chat ----------
  const chat = $('#chat'), chatIn = $('#chat input'), chatUl = $('#chat ul'); let chatOpen = false, chatOpening = false;
  const closeChat = () => { if (!chatOpen) return; chatOpen = false; chat.classList.remove('open'); chatIn.value = ''; chatIn.blur(); };
  $('#chat form').addEventListener('submit', e => { e.preventDefault(); e.stopPropagation(); const t = chatIn.value.trim(); closeChat(); if (t) H.onChat?.(t); });
  chatIn.addEventListener('keydown', e => { if (chatOpening && e.repeat) e.preventDefault(); else chatOpening = false; });
  chatIn.addEventListener('beforeinput', e => { if (chatOpening) e.preventDefault(); });
  chatIn.addEventListener('blur', () => { if (doc.hasFocus()) closeChat(); });
  const isTyping = () => chatOpen || !!H.busy?.() || doc.activeElement === nameEl || doc.activeElement === joinEl;

  // ---------- HUD parts ----------
  const hpBox = $('#vit'), hpT = $('.hp .big'), hpB = $('.hp .bar i'), arT = $('.ar .big'), arB = $('.ar .bar i'), low = $('#low');
  const arm = $('#arm'), amT = $('.am .big'), rsT = $('.am span'), gun = weaponIcon(); $('#arm .wi').appendChild(gun);
  const [aBox, tBox, bBox] = $('#top').children, aT = aBox.children[1], aL = aBox.children[0], bT = bBox.children[0], bL = bBox.children[1], tT = tBox.children[0], lim = tBox.children[1], aN = aBox.children[2], bN = bBox.children[2];
  const blind = $('#blind'), frz = $('#frz'), frzT = $('#frz span'), frzN = $('#frz b'), spec = $('#spec'), specN = $('#spec b'), specD = $('#spec i');
  const rel = $('#rel'), relT = $('#rel p'), relB = $('#rel i'), relBar = $('#rel .bar'), scope = $('#scope'), prot = $('#prot'), pickEl = $('#pick'), perf = $('#perf');
  const slotBox = $('#slots'), slots = Array.from({ length: SLOTS }, (_, i) => {
    const el = doc.createElement('div'), k = doc.createElement('b'), n = doc.createElement('span'), ic = weaponIcon(); el.className = 'pl'; el.hidden = true; k.textContent = i + 1; el.append(k, ic, n); slotBox.appendChild(el); return { el, ic, n, w: -1, on: false, c: -1 };
  });
  const L = { hp: -1, armor: -1, ammo: -1, reserve: -1, weapon: -1, t: -1, a: NaN, b: NaN, team: null, mode: -1, limit: -1, round: -1, low: null, lowAmmo: null, rel: -2, scope: null, xh: null, prot: null, end: null, fps: -1, ping: -1, perfAt: 0, out: null, blind: 0, freeze: 0, spec: '', na: -1, nb: -1 };
  const countOf = (h, w) => (h.counts ? h.counts[w] : w === 7 ? h.nades : 0) | 0;
  const paintSlots = h => {
    const own = h.slots || NONE;
    for (let i = 0; i < SLOTS; i++) {
      const s = slots[i], w = own[i] ?? -1;
      if (s.w !== w) { s.w = w; s.c = -1; s.el.hidden = w < 0; if (w < 0) continue; setWeaponIcon(s.ic, w); s.el.classList.toggle('nd', isNade(w)); if (!isNade(w)) { s.n.hidden = true; s.el.classList.remove('spent'); } }
      if (w < 0) continue;
      const on = w === h.weapon; if (on !== s.on) { s.on = on; s.el.classList.toggle('on', on); }
      if (isNade(w)) { const c = countOf(h, w); if (c !== s.c) { s.c = c; s.n.textContent = c; s.n.hidden = c < 2; s.el.classList.toggle('spent', !c); } }
    }
  };

  // ---------- teammate names ----------
  // Typed CSS values are mutated in place where the browser has them, so tags that move every frame create no garbage.
  const typed = typeof CSSTransformValue === 'function' && 'attributeStyleMap' in Element.prototype;
  const tags = $$('.tag').map(el => {
    const t = { el, name: el.querySelector('b'), bar: el.querySelector('i'), x: NaN, y: NaN, o: 0, hp: -1, team: -1, tx: null, ty: null, tv: null };
    if (typed) { t.tx = CSS.px(0); t.ty = CSS.px(0); t.tv = new CSSTransformValue([new CSSTranslate(t.tx, t.ty)]); } return t;
  });
  const paintTags = (list, team) => {
    for (let i = 0; i < TAGS; i++) {
      const t = tags[i], n = i < list.length ? list[i] : null, o = n && n.visible ? Math.round(clamp(+n.visible, 0, 1) * 20) / 20 : 0;
      if (o !== t.o) { t.o = o; t.el.style.opacity = o; } if (!o) continue;
      const x = Math.round(n.x * 2) / 2, y = Math.round(n.y * 2) / 2;
      if (x !== t.x || y !== t.y) { t.x = x; t.y = y; if (t.tv) { t.tx.value = x; t.ty.value = y; t.el.attributeStyleMap.set('transform', t.tv); } else t.el.style.transform = `translate(${x}px,${y}px)`; }
      text(t.name, n.name); const tm = n.team || team || 0; if (tm !== t.team) { t.team = tm; t.el.className = tm === 1 ? 'tag t1' : tm === 2 ? 'tag t2' : 'tag'; }
      const hp = Math.round(clamp(n.hp, 0, 100) / 5) * 5; if (hp !== t.hp) { t.hp = hp; t.bar.style.transform = `scaleX(${hp / 100})`; }
    }
  };

  const hitEl = $('#hit'), hitA = shot(hitEl, still ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, transform: 'scale(1.25)' }, { opacity: 1, transform: 'scale(.9)', offset: .3 }, { opacity: 0, transform: 'scale(.9)' }], 260);
  const killA = shot(hitEl, still ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, transform: 'scale(.8)' }, { opacity: 1, transform: 'scale(1.35)', offset: .18 }, { opacity: 1, transform: 'scale(1.15)', offset: .55 }, { opacity: 0, transform: 'scale(1.3)' }], 520);
  const hurt = $('#hurt'), hurtA = [.35, .65, 1].map(o => shot(hurt, [{ opacity: o }, { opacity: 0 }], 520, 'ease-out'));
  const arcs = $$('.arc').map(el => ({ el, a: shot(el, [{ opacity: 1 }, { opacity: .9, offset: .4 }, { opacity: 0 }], 1100) })); let arcN = 0;
  const conf = $('#conf'), confA = shot(conf, [{ opacity: 0 }, { opacity: 1, offset: .06 }, { opacity: 1, offset: .75 }, { opacity: 0 }], 1700);
  const feed = $('#feed'), rows = [...feed.children].map(el => {
    const ic = weaponIcon(), hs = doc.createElement('i'); el.children[1].replaceWith(ic); hs.innerHTML = iconHTML('head', 'hs'); el.insertBefore(hs, el.children[2]);
    return { el, k: el.children[0], ic, hs, v: el.children[3], a: shot(el, [{ opacity: 1 }, { opacity: 1, offset: .92 }, { opacity: 0 }], 6000), t: 0 };
  }); let feedN = 0;
  const ban = $('#ban'), banT = $('#ban b'), banS = $('#ban span'); let banA = null, banTimer = 0;
  const dEl = $('#death'), dP = $('#death p'), dB = $('#death b'), [dHp, dT] = $('#death .ft').children, dBar = $('#death .bar i'), dGun = weaponIcon(); $('#death .wi').appendChild(dGun);
  let dead = false, dEnd = 0, dDur = 1, dLast = -1, dQ = -1;
  const tickDeath = now => {
    const left = Math.max(0, dEnd - now), s = Math.ceil(left / 1000), q = Math.round((1 - left / dDur) * 200);
    if (s !== dLast) { dLast = s; text(dT, s ? 'Back in ' + s : 'Respawning'); } if (q !== dQ) { dQ = q; dBar.style.transform = `scaleX(${q / 200})`; }
  };

  // ---------- radar ----------
  const radar = $('#radar'), ctx = radar.getContext('2d'), SCALE = .24, RANGE = 980; let level = null, EX = 0, EZ = 0, mapImg = null, rpx = 0;
  const buildRadar = () => {
    if (!level) return null; const BOUNDS = level.bounds, MAPS = SCALE, c = doc.createElement('canvas'); c.width = Math.ceil(EX * 2 * MAPS); c.height = Math.ceil(EZ * 2 * MAPS); const g = c.getContext('2d');
    g.setTransform(MAPS, 0, 0, MAPS, EX * MAPS, EZ * MAPS); g.fillStyle = '#b89a6c'; g.fillRect(-BOUNDS.x, -BOUNDS.z, BOUNDS.x * 2, BOUNDS.z * 2); if (level.water) { g.fillStyle = '#3d8590'; g.fillRect(-EX, level.water.z0, EX * 2, EZ - level.water.z0); }
    const path = b => { g.beginPath(); b.pts.forEach(([x, z], i) => i ? g.lineTo(x, z) : g.moveTo(x, z)); g.closePath(); };
    const up = level.tiers?.at(-1) ?? 0, WALL = up + 150, bs = level.build().filter(b => b.solid && b.y1 > 1 && (b.y0 < 80 || level.tiers?.includes(b.y0))).sort((a, b) => a.y1 - b.y1), tall = bs.filter(b => b.y1 > WALL), flat = b => up && b.side === 4 && b.y1 <= up && b.max[0] - b.min[0] > 60; // stairs and terraces are drawn by height, the rest as something in the way
    for (const b of bs) if (b.y1 <= WALL) { path(b); g.fillStyle = b.ramp || flat(b) || b.pts.length === 4 && b.y1 % 16 === 0 && b.y1 <= 96 && b.min[1] >= 0 && b.side === 4 ? `rgb(${184 + b.y1 * .55},${154 + b.y1 * .6},${108 + b.y1 * .65})` : '#6d5638'; g.fill(); }
    g.strokeStyle = '#f7ecd9'; g.lineWidth = 16; g.lineJoin = 'round'; for (const b of tall) { path(b); g.stroke(); }
    g.fillStyle = '#17424a'; for (const b of tall) { path(b); g.fill(); }
    return c;
  };
  const sizeRadar = () => { const px = Math.round(12 * parseFloat(getComputedStyle(doc.documentElement).fontSize) * Math.min(2, devicePixelRatio || 1)); if (px !== rpx) { rpx = px; radar.width = radar.height = px; } };
  addEventListener('resize', sizeRadar);
  const LETTERS = '"Sofia Sans Extra Condensed", "Avenir Next Condensed", "Arial Narrow", sans-serif';
  const DOT = ['#ff4b1e', '#66c1f0', '#ffae42'];

  // ---------- scoreboard ----------
  const scEl = $('#score'), groups = $$('#score .cols > div').map(el => ({ el, title: el.querySelector('.h b'), rows: [] })), order = []; let scAt = 0;
  const byKills = (a, b) => b.kills - a.kills || a.deaths - b.deaths;
  const paintGroup = (g, list, team) => {
    let n = 0;
    for (const r of list) {
      if (team && r.team !== team) continue;
      let e = g.rows[n]; if (!e) { const el = doc.createElement('div'); el.className = 'r'; const c = [0, 1, 2, 3].map(() => el.appendChild(doc.createElement('span'))); e = { el, c, me: false, dead: false }; g.rows.push(e); g.el.appendChild(el); }
      e.el.hidden = false; n++; text(e.c[0], r.name); text(e.c[1], r.kills); text(e.c[2], r.deaths); text(e.c[3], r.bot ? 'Bot' : r.ping != null ? Math.round(r.ping) : '');
      if (e.me !== !!r.me) e.el.classList.toggle('me', e.me = !!r.me);
      if (e.dead !== !!r.dead) e.el.classList.toggle('dead', e.dead = !!r.dead);
    }
    for (; n < g.rows.length; n++) g.rows[n].el.hidden = true;
  };

  const loading = doc.getElementById('loading'), ldLine = doc.getElementById('ld-line'), ldLabel = doc.getElementById('ld-label');
  const hideLoading = () => { if (loading && !loading.classList.contains('hold')) { loading.classList.add('done'); loading.inert = true; } };
  addEventListener('sandline-continue', () => { if (screen !== 'none') hideLoading(); });
  const teamCls = t => t === 1 ? 't1' : t === 2 ? 't2' : '';

  const api = {
    /** Change one setting from outside the menu, within its limits. */
    set(k, v) { const [a, b] = k.split('.'), lim = b ? XLIMITS[b] : LIMITS[a]; put(k, lim ? clamp(v, ...lim) : v); changed(); },
    settings: S, root, canvas: doc.getElementById('view'), radarCanvas: radar,
    loading(f, label) {
      if (!loading) return; if (f < 1) { loading.classList.remove('done'); loading.inert = false; }
      if (ldLine) ldLine.style.transform = `scaleX(${clamp(f, .02, 1)})`; if (label && ldLabel) ldLabel.textContent = label; if (f >= 1 && screen !== 'none') hideLoading();
    },
    // A plain message on the loading screen, for example when the renderer cannot start.
    fatal(title, body) { window.sandlineNotice?.(title, body); },
    show(s) {
      if (s === screen) return; screen = s; root.dataset.screen = s; closeChat(); closePanel(); api.loadout(false); api.scoreboard(false);
      if (s !== 'none') hideLoading();
      if (s === 'game') { sizeRadar(); doc.activeElement?.blur?.(); }
      if (s === 'menu') { api.death(null); clearTimeout(banTimer); banA?.cancel(); setCode(''); for (const r of rows) { clearTimeout(r.t); r.el.classList.remove('on'); } chatUl.textContent = ''; api.setStatus(''); }
      if (s === 'paused') $('#pause .go').focus({ preventScroll: true });
    },
    get screen() { return screen; },
    /** The map that is loaded, from maps/index.js: the radar draws it. */
    setMap(m) { level = m; EX = m.bounds.x + 96; EZ = m.bounds.z + 96; mapImg = null; (window.requestIdleCallback || setTimeout)(() => { mapImg ||= buildRadar(); }); },
    setMatch({ code } = {}) { setCode(cleanCode(code)); },
    setLobby(list = [], kind = '') {
      const ul = $('#live-list'), sig = kind + JSON.stringify(list); if (ul._s === sig) return; ul._s = sig;
      const focus = doc.activeElement?.dataset?.join; ul.textContent = '';
      for (const m of list.slice(0, 30)) {
        const n = Array.isArray(m.players) ? m.players.length : m.players | 0, li = doc.createElement('li'), b = doc.createElement('button'), c = doc.createElement('b'), p = doc.createElement('span'), j = doc.createElement('em'); b.type = 'button';
        b.dataset.join = m.code; const q = publicMatch(m.code); c.textContent = q ? `${mapInfo(q.map).name}, ${MODES[q.mode][0].toLowerCase()}${q.n > 1 ? ' ' + q.n : ''}` : m.code; p.textContent = n === 1 ? '1 player' : n + ' players'; j.textContent = 'Join'; b.append(c, p, j); li.appendChild(b); ul.appendChild(li); if (focus === m.code) b.focus();
      }
      $('#live-note').textContent = kind === 'offline' ? 'You are offline. Play starts a match against bots.' : list.length ? (kind === 'local' ? 'Open in other tabs of this browser.' : '') : kind === 'local' ? 'Nothing running yet. Matches from other tabs of this browser show up here.' : 'Nobody is playing right now. Press Play and others can join you here.';
      $('#live-note').hidden = !$('#live-note').textContent; ul.hidden = !list.length;
    },
    setStatus(t) { const e = $('#stat'); text(e, t || ''); e.hidden = !t; },

    hud(h) {
      const now = performance.now();
      if (h.hp !== L.hp) { const v = Math.max(0, Math.ceil(h.hp)); hpT.textContent = v; hpB.style.transform = `scaleX(${clamp(h.hp / 100, 0, 1)})`; L.hp = h.hp; }
      if (h.armor !== L.armor) { arT.textContent = Math.max(0, Math.ceil(h.armor)); arB.style.transform = `scaleX(${clamp(h.armor / 100, 0, 1)})`; L.armor = h.armor; }
      const lo = !!h.alive && h.hp <= 25; if (lo !== L.low) { L.low = lo; hpBox.classList.toggle('low', lo); low.classList.toggle('on', lo); }
      paintSlots(h); const sp = h.spectating || '';
      const w = h.weapon, ammo = isNade(w) ? countOf(h, w) : h.ammo, ch = w !== L.weapon;
      if (ch) setWeaponIcon(gun, w);
      if (ch || ammo !== L.ammo) amT.textContent = w === 6 ? '' : ammo;
      if (ch || h.reserve !== L.reserve) { rsT.textContent = isGun(w) ? h.reserve : ''; rsT.hidden = !isGun(w); }
      const la = isGun(w) && ammo <= LOW_AMMO[w]; if (la !== L.lowAmmo) { L.lowAmmo = la; arm.classList.toggle('low', la); }
      // under the crosshair: reload progress, or a nudge when the magazine is dry
      const rf = h.reloadFrac, rl = rf > 0 && rf < 1 ? Math.round(rf * 100) : isGun(w) && ammo === 0 && h.alive && !sp ? (h.reserve > 0 ? -1 : -3) : -2;
      if (rl !== L.rel) {
        if ((rl < 0) || (L.rel < 0)) { rel.hidden = rl === -2; relBar.hidden = rl < 0; text(relT, rl === -1 ? 'Empty. Press R to reload' : rl === -3 ? 'Out of ammo' : 'Reloading'); }
        if (rl >= 0) relB.style.transform = `scaleX(${rl / 100})`; L.rel = rl;
      }
      L.weapon = w; L.ammo = ammo; L.reserve = h.reserve;

      const t = Math.max(0, Math.ceil(h.time)); if (t !== L.t) { L.t = t; const s = t % 60; tT.textContent = (t / 60 | 0) + (s < 10 ? ':0' : ':') + s; const e = t <= 10; if (e !== L.end) { L.end = e; tBox.classList.toggle('end', e); } }
      if (h.scoreA !== L.a) aT.textContent = L.a = h.scoreA; if (h.scoreB !== L.b) bT.textContent = L.b = h.scoreB;
      const mode = h.mode ?? (h.teamMode ? 1 : 0);
      if (mode !== L.mode || h.watching !== L.watching) { L.mode = mode; L.watching = h.watching; L.team = mode > 0; L.limit = L.na = L.nb = -1; if (mode !== 3) bomb.off(); $('#pause [data-act=loadout]').hidden = mode === 3 || !!h.watching; hudEl.classList.toggle('tdm', L.team); hudEl.classList.toggle('elim', mode >= 2); aL.textContent = mode === 3 ? 'Defenders' : L.team ? 'Blue' : h.watching ? 'Bot' : 'You'; bL.textContent = mode === 3 ? 'Attackers' : L.team ? 'Orange' : 'Best'; }
      if (h.limit !== L.limit || h.round !== L.round) { L.limit = h.limit; L.round = h.round; lim.textContent = mode >= 2 ? h.round ? 'Round ' + h.round : 'First to ' + (h.limit || 7) : h.limit ? 'First to ' + h.limit : ''; }
      if (mode >= 2) { const na = h.aliveA | 0, nb = h.aliveB | 0; if (na !== L.na) { L.na = na; aN.textContent = na + ' alive'; } if (nb !== L.nb) { L.nb = nb; bN.textContent = nb + ' alive'; } }
      const fz = h.freeze > 0 ? Math.ceil(h.freeze) : 0;
      if (fz !== L.freeze) { if (!fz !== !L.freeze) frz.hidden = !fz; L.freeze = fz; if (fz) { text(frzT, h.round ? `Round ${h.round} starts in` : 'Round starts in'); frzN.textContent = fz; } }
      if (sp !== L.spec) { L.spec = sp; spec.hidden = !sp; if (sp) text(specN, sp); } if (sp) text(specD, h.doing || '');
      const out = !h.alive; if (out !== L.out) { L.out = out; hudEl.classList.toggle('out', out); }
      const bl = h.blind > 0 ? Math.round((1 - (1 - Math.min(1, h.blind)) ** 2) * 100) / 100 : 0; // holds near white, then clears smoothly
      if (bl !== L.blind) { if (!bl !== !L.blind) blind.hidden = !bl; L.blind = bl; blind.style.opacity = bl; }
      paintTags(h.names || NONE, h.team); if (mode === 3) bomb.paint(h);

      const sc = !!h.scoped && !!h.alive && !!WEAPONS[w]?.zoom; if (sc !== L.scope) { L.scope = sc; scope.hidden = !sc; }
      const x = !!h.alive && !WEAPONS[w]?.zoom; if (x !== L.xh) { L.xh = x; xh.el.style.display = x ? '' : 'none'; }
      if (x) xh.spread(h.spread || 0);
      const pk = h.alive && h.pick >= 0 ? h.pick : -1; if (pk !== L.pick) { L.pick = pk; pickEl.hidden = pk < 0; if (pk >= 0) pickEl.innerHTML = `<kbd>E</kbd>${isPrimary(pk) && !(h.slots?.[0] >= 0) ? "Take" : "Swap for"} ${GUNS[pk]}`; }
      const pr = !!h.protect && !!h.alive; if (pr !== L.prot) { L.prot = pr; prot.hidden = !pr; }
      if (dead) { if (h.alive && now > dMin || !dDur && now > dMin + 4500) api.death(null); else if (dDur) tickDeath(now); }
      if (S.showFps && now - L.perfAt > 250) {
        const f = Math.round(h.fps || 0), g = Math.round(h.ping || 0); L.perfAt = now;
        const s = f + ' fps' + (h.pace || '') + (g ? ', ping ' + g + ' ms' : ''); if (s !== L.perf) perf.textContent = L.perf = s;
      }
    },
    hitmarker(head, kill) { hitEl.setAttribute('class', kill ? 'kill' : head ? 'head' : ''); hitA.cancel(); killA.cancel(); again(kill ? killA : hitA); },
    damageFrom(ang, amount = 20) {
      if (Number.isFinite(ang)) { const s = arcs[arcN++ % arcs.length]; s.el.style.transform = `rotate(${ang}rad) scale(${still ? 1 : clamp(.9 + amount / 250, .9, 1.2)})`; again(s.a); }
      for (const a of hurtA) a.cancel(); again(hurtA[amount < 25 ? 0 : amount < 60 ? 1 : 2]);
    },
    kill({ killer, victim, weapon, head, mine, teamK, teamV }) {
      const r = rows[feedN++ % rows.length]; feed.appendChild(r.el); // oldest row moves to the bottom
      r.k.textContent = killer || ''; r.k.hidden = !killer || killer === victim; r.k.className = teamCls(teamK); r.v.textContent = victim; r.v.className = teamCls(teamV);
      setWeaponIcon(r.ic, weapon); r.hs.hidden = !head; r.el.className = 'pl on' + (mine ? ' mine' : ''); again(r.a);
      clearTimeout(r.t); r.t = setTimeout(() => r.el.classList.remove('on'), 5950);
      if (mine && S.hitMarks) { conf.textContent = (head ? 'Headshot on ' : 'Eliminated ') + victim; again(confA); }
    },
    scoreboard(visible, list, info) {
      const was = !scEl.hidden, now = performance.now(); if (!visible) { if (was) scEl.hidden = true; return; }
      if (was && now - scAt < 100) return; scAt = now; scEl.hidden = false;
      const i = typeof info === 'string' ? { title: info } : info || {}, team = i.teamMode ?? L.team;
      text(scEl.querySelector('h2'), i.title || MODES[L.mode === 3 ? 'bomb' : L.mode === 2 ? 'elim' : team ? 'tdm' : 'ffa'][0]);
      text(scEl.querySelector('header span'), i.sub || (matchCode ? 'Invite code ' + matchCode : ''));
      scEl.classList.toggle('ffa', !team);
      if (list) { order.length = 0; for (const r of list) order.push(r); order.sort(byKills); }
      text(groups[0].title, team ? (L.mode === 3 ? 'Defenders' : 'Blue') + (L.a >= 0 ? ' ' + L.a : '') : 'Player'); text(groups[1].title, (L.mode === 3 ? 'Attackers' : 'Orange') + (L.b >= 0 ? ' ' + L.b : ''));
      paintGroup(groups[0], order, team ? 1 : 0); if (team) paintGroup(groups[1], order, 2);
    },
    death(d) {
      if (!d) { if (dead) { dead = false; dEl.hidden = true; } return; }
      const now = performance.now(), ms = Math.max(0, (d.respawnIn || 0) * 1000), fresh = !dead;
      dEnd = now + ms; if (fresh) { dDur = ms; dBar.parentNode.hidden = dT.hidden = !ms; dMin = now + 300; dLast = dQ = -1; dead = true; dEl.hidden = false; }
      text(dP, d.by ? 'Eliminated by' : 'You took yourself out'); text(dB, d.by || 'No one to blame'); setWeaponIcon(dGun, d.weapon ?? -1);
      text(dHp, d.by && d.hpLeft > 0 ? `They had ${Math.ceil(d.hpLeft)} health left` : dDur ? 'Press B to change loadout' : 'You are back next round'); if (dDur) tickDeath(now);
      const ul = dEl.querySelector('ul'), n = (hp, k) => `${Math.round(hp)} in ${k}`; ul.textContent = ''; // who hurt whom: the one who got you first, then those you hurt most
      for (const [who, given, hits, taken, got] of (d.fight || []).sort((a, b) => (b[0] === d.by) - (a[0] === d.by) || b[1] + b[3] - a[1] - a[3]).slice(0, 3)) { const li = doc.createElement('li'); for (const t of [who, given ? `You hit ${n(given, hits)}` : 'You missed', taken ? `Hit you ${n(taken, got)}` : '']) li.appendChild(doc.createElement('span')).textContent = t; ul.appendChild(li); }
    },
    banner(title, sub = '', ms = 2500) {
      text(banT, title); text(banS, sub || ''); banS.hidden = !sub; banA?.cancel(); clearTimeout(banTimer);
      const d = Math.min(180 / ms, .3), o = still ? {} : { clipPath: 'inset(0 50% 0 50%)' }, f = still ? {} : { clipPath: 'inset(0 0 0 0)' };
      banA = ban.animate([{ opacity: 1, ...o, easing: 'cubic-bezier(.2,.8,.2,1)' }, { opacity: 1, ...f, offset: d }, { opacity: 1, ...f, offset: 1 - d }, { opacity: 0, ...f }], { duration: ms });
    },
    chatLine(name, msg, team) {
      const li = chatUl.children.length >= 7 ? chatUl.firstChild : doc.createElement('li'); li.textContent = ''; li.className = '';
      if (name) { const b = doc.createElement('b'); b.className = teamCls(team); b.textContent = name; li.appendChild(b); }
      li.append(String(msg)); chatUl.appendChild(li); clearTimeout(li._t); li._t = setTimeout(() => li.classList.add('old'), 9000);
    },
    openChat() { if (chatOpen || screen !== 'game') return; chatOpen = true; chat.classList.add('open'); chatIn.value = ''; chatIn.focus({ preventScroll: true }); chatOpening = true; }, // the T that opened it must not be typed
    loadout(open = !api.loadoutOpen) { if (L.mode === 3 && screen !== 'menu') { loadEl.hidden = true; bomb.open(open && screen === 'game'); } else { loadEl.hidden = !open; bomb.open(false); } },
    get loadoutOpen() { return !loadEl.hidden || bomb.isOpen; },
    isTyping,
    drawRadar(px, pz, yaw, dots, marks) { // marks: site letters and the bomb, {x, z, label, on}
      if (!S.minimap || screen !== 'game') return; if (!rpx) sizeRadar(); mapImg ||= buildRadar(); if (!mapImg) return;
      const MAPS = SCALE, R = rpx / 2, k = R / RANGE, c = Math.cos(yaw), s = Math.sin(yaw), m = k / MAPS;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, rpx, rpx);
      ctx.setTransform(c * m, s * m, -s * m, c * m, R, R); ctx.drawImage(mapImg, -(px + EX) * MAPS, -(pz + EZ) * MAPS);
      ctx.setTransform(1, 0, 0, 1, R, R); const u = rpx / 100;
      ctx.fillStyle = 'rgba(255,248,232,.2)'; ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, R, -2.356, -.785); ctx.fill();
      ctx.strokeStyle = '#0b2529'; ctx.lineWidth = u;
      for (let i = 0; i < dots.length; i++) {
        const d = dots[i], dx = (d.x - px) * k, dz = (d.z - pz) * k; let x = dx * c - dz * s, y = dx * s + dz * c; const l = Math.hypot(x, y), e = R - 4 * u; if (l > e) { x *= e / l; y *= e / l; }
        ctx.fillStyle = d.enemy ? DOT[0] : DOT[d.team] || '#f7ecd9'; ctx.beginPath(); ctx.arc(x, y, 3 * u, 0, 6.2832); ctx.fill(); ctx.stroke();
      }
      if (marks) for (let i = 0; i < marks.length; i++) {
        const d = marks[i]; if (!d.on) continue; const dx = (d.x - px) * k, dz = (d.z - pz) * k; let x = dx * c - dz * s, y = dx * s + dz * c; const l = Math.hypot(x, y), e = R - 7 * u; if (l > e) { x *= e / l; y *= e / l; }
        if (d.label) { ctx.font = `800 ${13 * u}px ${LETTERS}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineWidth = 3 * u; ctx.fillStyle = '#f7ecd9'; ctx.strokeText(d.label, x, y); ctx.fillText(d.label, x, y); }
        else { ctx.fillStyle = '#ff4b1e'; ctx.lineWidth = u; ctx.fillRect(x - 3.5 * u, y - 2.5 * u, 7 * u, 5 * u); ctx.strokeRect(x - 3.5 * u, y - 2.5 * u, 7 * u, 5 * u); }
      }
      ctx.fillStyle = '#fff'; ctx.lineWidth = 1.2 * u; ctx.beginPath(); ctx.moveTo(0, -5.5 * u); ctx.lineTo(4 * u, 4.5 * u); ctx.lineTo(0, 2.4 * u); ctx.lineTo(-4 * u, 4.5 * u); ctx.closePath(); ctx.stroke(); ctx.fill();
    },
    radar(draw) { draw?.(ctx, radar); },
  };
  let dMin = 0;
  paintSettings(); api.setLobby([], '');
  return api;
}
