// The console: a line of text in, a command out. createCommands() is the logic alone (no page needed), createConsole() the panel.
// Settings, chat and status work anywhere. Everything that bends the rules works only without other people: see Game.sandbox.
import { WEAPONS, W } from './weapons.js';
import { ATT, DEF, CAP, packGear } from './rounds.js';
import { MOVE } from './physics.js';

const ITEMS = { ak47: 0, ak: 0, m4a1: 1, m4: 1, awp: 2, mp9: 3, deagle: 4, usp: 5, nova: W.NOVA, ssg08: W.SCOUT, scout: W.SCOUT, glock: W.GLOCK, galilar: W.GALIL, galil: W.GALIL, hegrenade: 7, he: 7, flashbang: 8, flash: 8, smokegrenade: 9, smoke: 9, vest: 10, vesthelm: 11, kit: 12, health: 13 };
const LEVELS = ['easy', 'normal', 'hard', 'expert'], MODES = ['Free for all', 'Team deathmatch', 'Elimination', 'Bomb defusal'];
const COLOR_NAMES = { green: '#3dffb0', white: '#ffffff', yellow: '#ffe53d', cyan: '#4fd8ff', pink: '#ff5cc8', red: '#ff4b1e' };
// Console name: the setting it stands for, and what it does. The type and limits come from the setting itself.
const VARS = {
  sensitivity: ['sens', 'Mouse speed'], zoom_sensitivity_ratio: ['zoomSens', 'Mouse speed while scoped'], fov: ['fov', 'Field of view, 70 to 110'], volume: ['volume', 'Sound, 0 to 1'],
  quality: ['quality', 'auto, low, medium or high'], cl_showfps: ['showFps', 'Show frames per second'], cl_radar: ['minimap', 'Show the radar'], cl_hitmarkers: ['hitMarks', 'Show hit markers'], m_inverty: ['invertY', 'Turn mouse up and down around'],
  sv_autobunnyhopping: ['autoHop', 'Hold Space to keep hopping'], cl_crosshairsize: ['crosshair.size', 'Crosshair length'], cl_crosshairgap: ['crosshair.gap', 'Crosshair gap'], cl_crosshairthickness: ['crosshair.thick', 'Crosshair thickness'],
  cl_crosshairdot: ['crosshair.dot', 'Crosshair dot'], cl_crosshairdynamic: ['crosshair.dynamic', 'Crosshair opens as you move and shoot'], cl_crosshaircolor: ['crosshair.color', Object.keys(COLOR_NAMES).join(', ') + ' or #rrggbb'],
};
const bool = s => (/^(1|on|true|yes)$/i.test(s) ? true : /^(0|off|false|no)$/i.test(s) ? false : null);
const number = s => (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s ?? '') ? +s : NaN), show = v => (v === true ? 1 : v === false ? 0 : v);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** Splits at ; and at spaces, but not inside quotes. */
export function parse(line) {
  const out = []; let cmd = [], word = '', quoted = false, any = false;
  const end = () => { if (any) cmd.push(word); word = ''; any = false; }, close = () => { end(); if (cmd.length) out.push(cmd); cmd = []; };
  for (const c of String(line)) { if (c === '"') { quoted = !quoted; any = true; } else if (!quoted && c === ';') close(); else if (!quoted && /\s/.test(c)) end(); else { word += c; any = true; } }
  close(); return out;
}

/** api: { game(), ui: {settings, set(key, value)}, leave(), clear() }. run(line) returns the lines to print, as {t: text, bad?} */
export function createCommands(api) {
  const all = new Map(); let out = [];
  const say = t => { out.push({ t }); }, no = t => { out.push({ t, bad: true }); }, G = () => api.game(), get = k => k.split('.').reduce((o, p) => o[p], api.ui.settings);
  const add = (name, args, help, fn, need = '') => all.set(name, { name, args, help, fn, need }); // need: '' anywhere, 'match', 'me' alive in a match, 'cheat' without other people, 'cheatme' both
  const flag = (name, key, help) => add(name, '[0|1]', help, a => { const c = G().cheats, v = a[0] === undefined ? !c[key] : bool(a[0]); if (v === null) return no(`Use ${name} 0 or ${name} 1`); c[key] = v; say(`${name} ${v ? 'on' : 'off'}`); }, 'cheat');
  const range = (name, key, lo, hi, help, set = (c, v) => { c[key] = v; }, read = c => c[key]) => add(name, '[number]', help, a => {
    if (a[0] === undefined) return say(`${name} is ${read(G().cheats)}`); const v = number(a[0]); if (!(v >= lo && v <= hi)) return no(`${name} takes a number from ${lo} to ${hi}`); set(G().cheats, v); say(`${name} ${v}`);
  }, 'cheat');

  add('help', '[command]', 'List the commands, or explain one', a => {
    if (a[0]) { const c = all.get(a[0].toLowerCase()); return c ? say(`${c.name} ${c.args}`.trim() + '  ' + c.help + (c.need.startsWith('cheat') ? '. Practice only' : '')) : no(`No command called ${a[0]}`); }
    const line = c => say(`  ${`${c.name} ${c.args}`.trim().padEnd(34)} ${c.help}`), L = [...all.values()], cheat = c => c.need.startsWith('cheat');
    say('Anywhere'); L.filter(c => !cheat(c)).forEach(line); say('Practice only'); L.filter(cheat).forEach(line);
  });
  add('clear', '', 'Empty this window', () => api.clear?.());
  add('status', '', 'The match and who is in it', () => {
    const g = G(), m = g.match; say(`${MODES[m.mode]}${m.mode >= 2 ? `, round ${m.round}` : ''}, ${m.bots} bots (${LEVELS[m.diff]}), ${g.offline ? 'practice' : `online, ping ${Math.round(g.net?.ping || 0)} ms`}`);
    for (const r of g.rows()) say(`  ${r.name.padEnd(17)} ${String(r.kills).padStart(3)} kills ${String(r.deaths).padStart(3)} deaths  ${r.bot ? 'bot' : r.me ? 'you' : r.ping + ' ms'}`);
  }, 'match');
  add('getpos', '', 'Where you stand', () => { const e = G().me; say(`setpos ${[e.x, e.y, e.z].map(v => v.toFixed(0)).join(' ')}`); }, 'me');
  add('say', '<text>', 'Message everyone', a => { const t = a.join(' ').trim(); if (t) G().chat(t); else no('Say what?'); }, 'match');
  add('kill', '', 'Give up this life', () => { const g = G(); if (g.match.phase || g.frozen()) return no('Not before the round starts'); g.me.last.w = 6; g.die(g.me, g.me, 6, 1); }, 'me');
  add('disconnect', '', 'Leave the match', () => api.leave(), 'match');
  for (const [name, [key, help]] of Object.entries(VARS)) {
    const kind = typeof get(key); add(name, kind === 'boolean' ? '[0|1]' : kind === 'number' ? '[number]' : '[value]', help, a => {
      if (a[0] === undefined) return say(`${name} is ${show(get(key))}`);
      const s = a[0].toLowerCase(), v = kind === 'boolean' ? bool(s) : kind === 'number' ? number(s) : key === 'quality' ? (/^(auto|low|medium|high)$/.test(s) ? s : null) : COLOR_NAMES[s] || (/^#[0-9a-f]{6}$/.test(s) ? s : null);
      if (v === null || Number.isNaN(v)) return no(`${name}: ${help}`); api.ui.set(key, v); say(`${name} ${show(get(key))}`);
    });
  }

  flag('god', 'god', 'Nothing hurts you');
  add('noclip', '[0|1]', 'Fly through walls. Space up, C down, Shift slow', a => { const g = G(), v = a[0] === undefined ? !g.cheats.noclip : bool(a[0]); if (v === null) return no('Use noclip 0 or noclip 1'); if (!v && g.cheats.noclip) g.land(); g.cheats.noclip = v; say(`noclip ${v ? 'on' : 'off'}`); }, 'cheatme');
  range('sv_infinite_ammo', 'ammo', 0, 2, '1: never reload, 2: never run out', (c, v) => { c.ammo = Math.round(v); });
  range('sv_gravity', 'gravity', 50, 4000, 'Gravity, normally 800', (c, v) => { MOVE.gravity = v; }, () => MOVE.gravity);
  range('host_timescale', 'speed', .1, 5, 'Slow motion or fast forward, normally 1');
  add('give', '<item>', Object.keys(ITEMS).filter((k, i, L) => ITEMS[k] !== ITEMS[L[i - 1]]).join(', '), a => {
    const k = (a[0] || '').toLowerCase().replace(/^(weapon|item)_/, ''), w = Object.hasOwn(ITEMS, k) ? ITEMS[k] : -1; if (w < 0) return no(`Items: ${all.get('give').help}`); G().grant(w); say(`Here you go: ${WEAPONS[w]?.name ?? k}`);
  }, 'cheatme');
  add('money', '[amount]', 'Set your money in bomb defusal', a => { const g = G(); if (g.match.mode !== 3) return no('Only bomb defusal has money'); const v = a[0] === undefined ? CAP : number(a[0]); if (!(v >= 0)) return no('How much?'); say(`You have $${g.bomb.rules.purse(g.me.id).money = Math.round(clamp(v, 0, CAP))}`); }, 'cheat');
  add('setpos', '<x> <y> <z>', 'Go to a place, as getpos prints it', a => { const v = a.slice(0, 3).map(number); if (v.length < 3 || !v.every(n => Math.abs(n) < 5000)) return no('setpos needs three numbers'); G().place(...v); }, 'cheatme');
  add('respawn', '', 'Come back to life', () => { const g = G(); if (g.watching) return no('You are watching this match'); g.spawn(g.me); g.view.setVisible(true); }, 'cheat');
  add('bot_add', '[how many]', 'Add bots, up to 9', a => { const n = a[0] === undefined ? 1 : number(a[0]); if (!(n >= 1)) return no('How many?'); bots(G().match.bots + Math.round(n)); }, 'cheat');
  add('bot_kick', '[how many]', 'Remove bots. Without a number, all of them', a => { const n = a[0] === undefined ? 9 : number(a[0]); if (!(n >= 1)) return no('How many?'); bots(G().match.bots - Math.round(n)); }, 'cheat');
  const bots = n => { const g = G(); g.match.bots = g.opts.bots = clamp(n, 0, 9); g.balance(); say(`${g.list.filter(e => e.kind === 'bot').length} bots`); };
  flag('bot_stop', 'stop', 'Bots stand still');
  add('bot_difficulty', '[0-3]', LEVELS.map((n, i) => `${i} ${n}`).join(', '), a => {
    const g = G(), s = a[0]?.toLowerCase(); if (s === undefined) return say(`bot_difficulty is ${g.match.diff} (${LEVELS[g.match.diff]})`); const v = LEVELS.includes(s) ? LEVELS.indexOf(s) : number(s); if (!LEVELS[v]) return no(all.get('bot_difficulty').help);
    g.match.diff = g.opts.diff = v; for (const e of g.list) if (e.brain) { e.brain.level = v; e.brain.reset(); } say(`Bots are ${LEVELS[v]}`);
  }, 'cheat');
  add('jointeam', '<attack|defend>', 'Change sides and start over. blue and orange work too', a => {
    const g = G(), s = (a[0] || '').toLowerCase(); if (!g.match.mode) return no('There are no teams in free for all'); if (g.watching) return no('You are watching this match');
    const t = /^(attack|attackers?|orange|t|2)$/.test(s) ? ATT : /^(defend|defenders?|blue|ct|1)$/.test(s) ? DEF : 0; if (!t) return no('jointeam attack or jointeam defend');
    if (g.me.team !== t) { const mate = g.list.find(e => e.kind === 'bot' && e.team === t); if (mate) mate.team = g.me.team; g.me.team = t; } g.restart(); say(`You are on the ${t === ATT ? 'orange' : 'blue'} team`);
  }, 'cheat');
  add('restart', '', 'Start the match over', () => { G().restart(); say('Match restarted'); }, 'cheat');
  const ALIAS = { quit: 'disconnect', exit: 'disconnect', mp_restartgame: 'restart', bot_freeze: 'bot_stop', suicide: 'kill', teleport: 'setpos', timescale: 'host_timescale', gravity: 'sv_gravity', commands: 'help', cls: 'clear' };

  const one = ([word, ...args]) => {
    const name = word.toLowerCase(), c = all.get(ALIAS[name] || name), g = G();
    if (name === 'sv_cheats') return say(g?.active && !g.sandbox ? 'Cheats are off: other people may be here. Start a practice match to use them' : 'Cheats are always on in practice');
    if (!c) { const near = [...all.keys()].filter(k => name.length > 1 && (k.includes(name) || name.includes(k))).slice(0, 4); return no(`Unknown command: ${word}.${near.length ? ` Did you mean ${near.join(', ')}?` : ' Type help for a list'}`); }
    if (c.need && !(g?.active && g.match && g.me)) return no(`${c.name} needs a match`);
    if (c.need.startsWith('cheat') && !g.sandbox) return no(`${c.name} only works in practice, not with other people`);
    if (c.need.endsWith('me') && !g.me.alive) return no(g.watching ? 'You are watching this match' : 'You are dead');
    c.fn(args);
  };
  return {
    run(line) { out = []; for (const c of parse(line).slice(0, 20)) one(c); return out; },
    /** Commands that begin with, then contain, what has been typed. */
    match(s, n = 6) { s = s.trimStart().toLowerCase(); if (!s || /[\s;]/.test(s)) return []; const L = [...all.values()]; return [...L.filter(c => c.name.startsWith(s)), ...L.filter(c => !c.name.startsWith(s) && c.name.includes(s))].slice(0, n); },
    names: () => [...all.keys()],
  };
}

/** The panel. on: { ready(), run(line), match(text), opened(), closed() } */
export function createConsole(root, on) {
  const doc = document, el = doc.createElement('section'), past = []; let open = false, at = 0;
  el.id = 'con'; el.hidden = true; el.setAttribute('aria-label', 'Console');
  el.innerHTML = '<div class="log" role="log" tabindex="-1"></div><ul></ul><form><span aria-hidden="true">&gt;</span><input maxlength="200" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Command" placeholder="Type a command, or help"></form>';
  root.appendChild(el); const log = el.children[0], tips = el.children[1], input = el.querySelector('input');
  const print = (t, cls = '') => { const p = doc.createElement('p'); p.textContent = t; p.className = cls; log.appendChild(p); while (log.children.length > 300) log.firstChild.remove(); log.scrollTop = log.scrollHeight; };
  const tip = () => { const L = on.match(input.value); tips.textContent = ''; for (const c of L) { const li = doc.createElement('li'), b = doc.createElement('b'); b.textContent = `${c.name} ${c.args}`; li.append(b, c.help); tips.appendChild(li); } tips.hidden = !L.length; };
  const set = v => { input.value = v; input.setSelectionRange(v.length, v.length); };
  const api = {
    get open() { return open; }, print, clear() { log.textContent = ''; }, focus() { if (open) input.focus({ preventScroll: true }); },
    toggle(v = !open) { if (v === open || v && !on.ready()) return; open = v; el.hidden = !v; if (v) { set(''); tip(); at = past.length; on.opened(); api.focus(); log.scrollTop = log.scrollHeight; } else { input.blur(); on.closed(); } },
  };
  print('Type help for the commands. Tab completes, up and down bring back earlier lines, ` closes.', 'dim');
  // By place on the keyboard or by character: some layouts have the key left of 1 elsewhere.
  addEventListener('keydown', e => {
    if (e.code !== 'Backquote' && e.key !== '`' || e.metaKey || e.ctrlKey || e.altKey || !open && /^(INPUT|TEXTAREA)$/.test(doc.activeElement?.tagName) && doc.activeElement.type !== 'range') return;
    e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) api.toggle();
  }, true);
  el.addEventListener('keydown', e => {
    e.stopPropagation(); const k = e.key;
    if (k === 'Escape') { e.preventDefault(); api.toggle(false); }
    else if (k === 'Tab') { e.preventDefault(); const L = on.match(input.value); if (L.length) { set(L[0].name + ' '); tip(); } }
    else if (k === 'ArrowUp' || k === 'ArrowDown') { e.preventDefault(); at = clamp(at + (k === 'ArrowUp' ? -1 : 1), 0, past.length); set(past[at] || ''); tip(); }
    else if (k === 'PageUp' || k === 'PageDown') { e.preventDefault(); log.scrollTop += (k === 'PageUp' ? -.8 : .8) * log.clientHeight; }
  });
  input.addEventListener('input', tip);
  el.querySelector('form').addEventListener('submit', e => {
    e.preventDefault(); e.stopPropagation(); const s = input.value.trim(); if (!s) return; if (past.at(-1) !== s) past.push(s); if (past.length > 50) past.shift(); at = past.length; set(''); tip(); print('> ' + s, 'cmd'); for (const l of on.run(s)) print(l.t, l.bad ? 'bad' : '');
  });
  doc.addEventListener('pointerup', () => { if (open && !String(getSelection())) api.focus(); });
  return api;
}
