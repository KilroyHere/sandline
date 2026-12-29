// Bomb defusal on screen: money, the bomb, site markers, the plant and defuse bar, and the shop.
// paint() runs every frame and, like ui.hud(), touches the DOM only when something changed.
import { SHOP, KIT, VEST, HELMET } from './rounds.js';
import { WEAPONS, W } from './weapons.js';
import { iconHTML } from './icons.js';

const ICON = { [VEST]: 'armor', [HELMET]: 'helmet', [KIT]: 'kit' }, cash = n => '$' + n.toLocaleString('en-US');
const HINT = ['', 'Hold <kbd>E</kbd> to plant', 'Hold <kbd>E</kbd> to defuse'];
const WHY = { have: 'Owned', money: '', side: '' };

// Slots 1 to 9 and 0, then letters under the left hand that sit in the same place on every keyboard. The rifle of your side is on 2, so
// both sides learn one set of keys. Rows 5 to 10 are gear and stand in a column of their own.
const KEYS = [3, 0, 2, 4, VEST, HELMET, 7, 8, 9, KIT, W.NOVA, W.SCOUT, W.GLOCK, W.GALIL], LETTERS = ['F', 'G', 'V', 'T'], GEAR = [4, 10];

export function createBombUI(root, H) {
  const doc = document, make = (id, html, parent = root) => { const e = doc.createElement('div'); e.id = id; e.innerHTML = html; parent.appendChild(e); return e; }, hudEl = root.querySelector('#hud');
  const purse = make('purse', `<b class="pl"></b><span class="pl gain" hidden></span><span class="pl has" hidden>${iconHTML('bomb')}You have the bomb</span><span class="pl kit" hidden>${iconHTML('kit')}Kit</span>`, hudEl), [cashEl, gain, has, kit] = purse.children;
  const job = make('job', '<p></p><div class="bar"><i></i></div>', hudEl), jobT = job.children[0], jobB = job.querySelector('i'), jobBar = job.children[1]; job.hidden = true;
  const duty = make('duty', '<b></b><span></span>', hudEl), [dutyB, dutyT] = duty.children;
  const role = make('role', '<span></span><b></b>', hudEl), roleT = role.children[0], roleB = role.children[1]; role.hidden = true;
  const marks = [0, 1, 2].map(i => { const e = doc.createElement('div'); e.className = 'mark'; e.innerHTML = `<span>${i < 2 ? 'AB'[i] : iconHTML('bomb')}</span>`; hudEl.appendChild(e); return { e, x: -1, y: -1, o: -1, hot: false }; });
  const shop = make('shop', `<header><h2>Buy</h2><b></b></header><p></p><div class="list">${[[...KEYS.keys()].filter(i => i < GEAR[0] || i >= GEAR[1]), [...KEYS.keys()].slice(...GEAR)].map(col => `<div>${col.map(i => [KEYS[i], i]).map(([id, i]) => `<button type="button" data-buy="${i}"><kbd>${LETTERS[i - 10] ?? (i + 1) % 10}</kbd><i>${iconHTML(ICON[id] ?? id)}</i><span></span><em></em></button>`).join('')}</div>`).join('')}</div><footer>Press a key or click. <kbd>B</kbd> closes</footer>`);
  shop.hidden = true; shop.setAttribute('role', 'dialog'); shop.setAttribute('aria-label', 'Buy menu'); const shopCash = shop.querySelector('header b'), shopTip = shop.querySelector('p');
  const rows = KEYS.map((_, i) => shop.querySelector(`[data-buy="${i}"]`)).map((el, i) => ({ el, icon: el.children[1], name: el.children[2], cost: el.children[3], key: KEYS[i], item: -1, state: '' }));
  const L = { money: -1, carry: -1, kit: null, side: null, duty: null, job: -1, frac: -1, left: -1, hint: 0, role: '', tip: '' }; let last = null, gainT = 0, on = false;

  const itemOf = (r, attacking) => r.key === 0 ? (attacking ? 0 : 1) : r.key;
  const paintShop = h => {
    const a = h.attacking;
    for (const r of rows) {
      const id = itemOf(r, a), it = SHOP.find(s => s.id === id); if (r.item !== id) { r.item = id; r.icon.innerHTML = iconHTML(ICON[id] ?? id); r.name.textContent = it.name || WEAPONS[id].name; }
      const p = h.rules.price(h.me, id, a), s = p + ':' + it.price; if (s === r.state) continue; r.state = s;
      const hide = p === 'side'; r.el.hidden = hide; if (hide) continue; r.el.disabled = typeof p === 'string'; r.el.classList.toggle('own', p === 'have'); r.cost.textContent = p === 'have' ? WHY.have : cash(typeof p === 'number' ? p : it.price);
    }
    const t = a ? 'You attack: plant the bomb at A or B' : 'You defend: stop the bomb'; if (t !== L.tip) { L.tip = t; shopTip.textContent = t; }
  };
  const buy = i => { const r = rows[i]; if (!r || r.el.hidden || r.el.disabled || !last) return; H.onBuy?.(r.item); };
  shop.addEventListener('click', e => { const b = e.target.closest('button'); if (b) { e.stopPropagation(); buy(+b.dataset.buy); b.blur(); } });
  addEventListener('keydown', e => {
    if (shop.hidden) return; const m = /^(?:Digit|Numpad)(\d)$/.exec(e.code), l = LETTERS.indexOf(e.code.slice(3));
    if (m) { if (!e.repeat) buy((+m[1] + 9) % 10); } else if (l >= 0 && e.code.startsWith('Key')) { if (!e.repeat) buy(10 + l); } else if (e.code === 'KeyB' || e.key === 'Escape') { if (!e.repeat) api.open(false); } else return;
    e.preventDefault(); e.stopImmediatePropagation();
  }, true);

  const api = {
    get isOpen() { return !shop.hidden; },
    open(v) { shop.hidden = !(v && last?.shop); if (!shop.hidden) { paintShop(last); } },
    off() { if (!on) return; on = false; hudEl.classList.remove('bomb'); shop.hidden = job.hidden = true; last = null; L.money = L.job = L.hint = -1; for (const m of marks) { m.o = 0; m.e.style.opacity = 0; } },
    paint(h) {
      if (!on) { on = true; hudEl.classList.add('bomb'); } last = h;
      if (h.money !== L.money) { const d = h.money - L.money; cashEl.textContent = shopCash.textContent = cash(h.money); if (L.money >= 0 && d) { gain.textContent = (d > 0 ? '+' : '-') + cash(Math.abs(d)); gain.hidden = false; gain.classList.toggle('less', d < 0); clearTimeout(gainT); gainT = setTimeout(() => { gain.hidden = true; }, 2600); } L.money = h.money; }
      const c = h.carry ? h.spectating ? 2 : 1 : 0; if (c !== L.carry) { L.carry = c; has.hidden = !c; has.lastChild.data = c === 2 ? 'Has the bomb' : 'You have the bomb'; }
      if (h.attacking !== L.side) { L.side = h.attacking; dutyB.textContent = h.attacking ? 'Attacker' : 'Defender'; duty.className = h.attacking ? 't2' : 't1'; } if (h.duty !== L.duty) { dutyT.textContent = L.duty = h.duty; dutyT.hidden = !h.duty; } if (h.kit !== L.kit) kit.hidden = !(L.kit = h.kit);
      if (h.job !== L.job || h.hint !== L.hint) { L.job = h.job; L.hint = h.hint; L.left = -1; job.hidden = !h.job && !h.hint; jobBar.hidden = !h.job; if (h.hint) jobT.innerHTML = HINT[h.hint]; }
      if (h.job) { const f = Math.round(h.jobFrac * 200), s = Math.ceil(h.jobLeft * 10); if (f !== L.frac) { L.frac = f; jobB.style.transform = `scaleX(${f / 200})`; } if (s !== L.left) { L.left = s; jobT.textContent = `${h.job === 1 ? 'Planting' : 'Defusing'} ${(s / 10).toFixed(1)}`; } }
      const r = h.freeze > 0 ? (h.attacking ? 'You are an attacker: plant the bomb at A or B' : 'You are a defender: stop the bomb at A and B') : ''; if (r !== L.role) { L.role = r; role.hidden = !r; roleT.textContent = r; roleB.innerHTML = '<kbd>B</kbd> Buy'; roleB.hidden = !!h.spectating; }
      for (let i = 0; i < 3; i++) {
        const m = marks[i], k = h.marks[i], o = Math.round(k.visible * 20) / 20; if (o !== m.o) { m.o = o; m.e.style.opacity = o; } if (!o) continue;
        const x = Math.round(k.x), y = Math.round(k.y); if (x !== m.x || y !== m.y) { m.x = x; m.y = y; m.e.style.transform = `translate(${x}px,${y}px)`; } if (k.hot !== m.hot) m.e.classList.toggle('hot', m.hot = k.hot);
      }
      if (!shop.hidden) { if (h.shop) paintShop(h); else shop.hidden = true; }
    },
  };
  return api;
}
