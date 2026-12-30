// The small things that make a wall look lived with: downpipes, shut doors with a step, balconies, washing, cables, posters, painted signs,
// stains, weeds, stones, fallen leaves, and the sun in the dust of the big rooms. All of it is for show and laid out here from the brushes of
// the map, the same for everybody: the rules never see it, nothing of it stops a body or a bullet, and none of it is big enough to hide one.
// It goes into meshes that are there anyway; only the marks (decals) and the shafts of light are drawn on their own, once each.
import * as THREE from './vendor/three.module.min.js';
import { MAT, SUN } from './map.js';

function rng(s) { return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ---------------------------------------------------------------- the sheet of marks
// Every mark multiplies what it lies on: half grey leaves it alone, darker is a stain, lighter a bleached or painted place. [x, y, w, h] in cells of 256
const CELL = 256, CELLS = 4, MARK = {
  drip: [0, 0, 1, 1], damp: [1, 0, 1, 1], litter: [2, 0, 1, 1], glow: [3, 0, 1, 1], ruts: [0, 1, 4, .5], path: [0, 1.5, 4, .5],
  sign0: [0, 2, 2, .5], sign1: [2, 2, 2, .5], sign2: [0, 2.5, 2, .5], sign3: [2, 2.5, 2, .5],
  bill0: [0, 3, .7, 1], bill1: [.7, 3, .7, 1], bill2: [1.4, 3, .7, 1], bill3: [2.1, 3, .7, 1], needles: [3, 3, 1, 1],
};
const WORDS = ['BAKERY', 'TEA ROOM', 'ROOMS TO LET', 'ROPE  OIL  NAILS'];
export function decalAtlas(gl) {
  const c = document.createElement('canvas'), S = c.width = c.height = CELL * CELLS, g = c.getContext('2d'), r = rng(5); g.fillStyle = '#808080'; g.fillRect(0, 0, S, S);
  const inside = (name, paint) => { const [x, y, w, h] = MARK[name].map(v => v * CELL); g.save(); g.beginPath(); g.rect(x + 3, y + 3, w - 6, h - 6); g.clip(); g.translate(x, y); paint(w, h); g.restore(); };
  const ink = (R, G, B, a) => `rgba(${R},${G},${B},${a})`, blob = (x, y, rx, ry, [R, G, B], a) => { g.save(); g.translate(x, y); g.scale(rx, ry); const f = g.createRadialGradient(0, 0, 0, 0, 0, 1); f.addColorStop(0, ink(R, G, B, a)); f.addColorStop(.5, ink(R, G, B, a * .55)); f.addColorStop(1, ink(R, G, B, 0)); g.fillStyle = f; g.fillRect(-1, -1, 2, 2); g.restore(); };
  inside('drip', (w, h) => { for (let i = 0; i < 46; i++) { const e = i % 3 ? (r() < .5 ? .14 : .86) + (r() - .5) * .16 : .1 + r() * .8, x = e * w, l = h * (.25 + r() * r() * .7), t = 2 + r() * 7, f = g.createLinearGradient(0, 4, 0, l); f.addColorStop(0, ink(70, 60, 48, .20)); f.addColorStop(.4, ink(74, 64, 52, .13)); f.addColorStop(1, ink(80, 72, 60, 0)); g.fillStyle = f; g.fillRect(x - t / 2, 4, t, l); g.fillRect(x - t / 5, 4, t / 2.5, l * .9); } });
  inside('damp', (w, h) => { blob(w / 2, h * .98, w * .46, h * .8, [70, 62, 46], .55); for (let i = 0; i < 26; i++) { const a = r() * 3.14, d = r() * .36; blob(w / 2 + Math.cos(a) * d * w, h - Math.sin(a) * d * h * 1.5 - 10, 10 + r() * 26, 10 + r() * 34, [74, 70, 48], .22); } });
  const leaves = (n, len, wide, tones) => (w, h) => { for (let i = 0; i < n; i++) { const a = r() * 6.28, d = Math.pow(r(), .75) * .46, x = w / 2 + Math.cos(a) * d * w, y = h / 2 + Math.sin(a) * d * h, l = len * (.7 + r() * .6), t = tones[r() * tones.length | 0]; g.save(); g.translate(x, y); g.rotate(r() * 6.28); g.globalAlpha = .85 * (1 - d * 1.3); g.fillStyle = 'rgb(62,54,44)'; g.beginPath(); g.ellipse(1.2, 1.4, l, wide, 0, 0, 6.29); g.fill(); g.fillStyle = `rgb(${t})`; g.beginPath(); g.ellipse(0, 0, l, wide, 0, 0, 6.29); g.fill(); g.restore(); } };
  inside('litter', leaves(85, 5.6, 1.7, ['104,98,62', '92,92,62', '128,112,72', '84,72,48', '118,96,54'])); inside('needles', leaves(170, 4.2, .9, ['84,72,46', '96,78,48', '76,76,46']));
  inside('glow', (w, h) => { blob(w / 2, h / 2, w * .49, h * .49, [172, 158, 138], .9); });
  inside('ruts', (w, h) => { for (const y of [.24, .76]) for (let i = 0; i < 75; i++) { const x = r() * w, e = Math.min(1, Math.min(x, w - x) / 170), m = y * h + Math.sin(x * .011 + y) * 5; blob(x, m + (r() - .5) * 9, 26 + r() * 40, 6 + r() * 6, r() < .72 ? [92, 84, 72] : [158, 150, 138], .46 * e); }
    for (const y of [.24, .76]) for (let x = 60; x < w - 60; x += 9) { g.fillStyle = ink(84, 76, 64, .22 * Math.min(1, Math.min(x, w - x) / 200) * r()); g.fillRect(x, y * h + Math.sin(x * .011 + y) * 5 - 8, 4, 16); } });
  inside('path', (w, h) => { for (let i = 0; i < 85; i++) { const x = r() * w, e = Math.min(1, Math.min(x, w - x) / 200); blob(x, h * (.5 + (r() - .5) * .42) + Math.sin(x * .008) * 6, 30 + r() * 50, 9 + r() * 16, r() < .5 ? [106, 98, 86] : [146, 140, 130], .32 * e); }
    for (let x = 50, k = 0; x < w - 50; x += 15 + r() * 7, k++) { const y = h * (.5 + (k % 2 ? .1 : -.1) + (r() - .5) * .2); blob(x, y, 9, 4, [66, 58, 48], .55); blob(x + 1, y - 3.4, 9, 2.4, [176, 168, 156], .4); } });
  // letters nobody has painted over since: patchy, chipped, weaker towards the foot
  const flake = (w, h, n, big) => { for (let i = 0; i < n; i++) { g.globalAlpha = .5 + r() * .5; g.fillStyle = '#808080'; const x = r() * w, y = r() * h; g.beginPath(); for (let k = 0; k < 6; k++) { const a = k + r(), d = big * (.3 + r()); g.lineTo(x + Math.cos(a) * d * 1.3, y + Math.sin(a) * d); } g.fill(); } g.globalAlpha = 1; };
  WORDS.forEach((word, i) => inside('sign' + i, (w, h) => {
    const [back, front] = [[ink(150, 146, 136, .75), ink(66, 74, 84, .85)], [ink(92, 116, 112, .7), ink(188, 180, 160, .85)], [ink(150, 146, 136, .5), ink(112, 58, 44, .85)], [ink(0, 0, 0, 0), ink(70, 64, 58, .75)]][i];
    g.fillStyle = back; g.fillRect(8, 10, w - 16, h - 20); g.strokeStyle = front; g.lineWidth = 3; if (i < 3) g.strokeRect(15, 17, w - 30, h - 34); g.fillStyle = front; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = 'bold 74px Georgia, "Times New Roman", serif'; const k = Math.min(1, (w - 70) / g.measureText(word).width); g.save(); g.translate(w / 2, h / 2 + 4); g.scale(k, Math.min(1, k * 1.25)); g.fillText(word, 0, 0); g.restore(); flake(w, h, 80, 6); flake(w, h, 14, 13);
  }));
  // bills: paper gone yellow, a picture and lines too worn to read
  const PAPER = ['134,134,130', '128,124,112', '126,130,130', '132,126,116'], INK = ['110,54,44', '50,70,72', '118,86,44', '60,56,52'];
  for (let i = 0; i < 4; i++) inside('bill' + i, (w, h) => {
    const m = 12; g.fillStyle = ink(60, 54, 46, .35); g.fillRect(m + 3, m + 4, w - m * 2, h - m * 2); g.fillStyle = `rgb(${PAPER[i]})`; g.beginPath(); g.moveTo(m, m); for (let x = m; x < w - m; x += 14) g.lineTo(x, m + r() * 1.5); g.lineTo(w - m, m); g.lineTo(w - m, h - m); g.lineTo(m, h - m); g.fill(); if (i & 1) { g.fillStyle = ink(70, 62, 52, .5); g.beginPath(); g.moveTo(w - m, h - m - 46); g.lineTo(w - m - 40, h - m); g.lineTo(w - m, h - m); g.fill(); }
    g.fillStyle = `rgba(${INK[i]},.8)`; g.fillRect(m + 10, m + 16, w - m * 2 - 20, 26); if (i === 0) { g.beginPath(); g.arc(w / 2, h * .48, 38, 0, 7); g.fill(); } else if (i === 1) { g.beginPath(); g.moveTo(m + 16, h * .68); g.lineTo(w * .45, h * .3); g.lineTo(w * .62, h * .5); g.lineTo(w * .74, h * .4); g.lineTo(w - m - 14, h * .68); g.fill(); } else if (i === 2) { for (let k = 0; k < 5; k++) g.fillRect(m + 16 + k * 25, h * (.62 - (k * 7 % 5) * .06), 16, h * (k * 7 % 5) * .06 + 20); } else g.fillRect(m + 26, h * .28, w - m * 2 - 52, h * .32);
    g.fillStyle = ink(70, 64, 58, .6); for (let k = 0; k < 5; k++) g.fillRect(m + 14, h * .74 + k * 9, (w - m * 2 - 28) * (.55 + r() * .4), 3.5); for (let k = 0; k < 7; k++) blob(r() * w, r() * h, 20 + r() * 40, 14 + r() * 40, k & 1 ? [110, 100, 78] : [170, 164, 148], .22); flake(w, h, 26, 5);
  });
  const t = new THREE.CanvasTexture(c); t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.anisotropy = Math.min(4, gl.capabilities.getMaxAnisotropy()); gl.initTexture(t); return t;
}

// ---------------------------------------------------------------- laying it all out
const OUT = { n: [0, -1], s: [0, 1], w: [-1, 0], e: [1, 0] };
/** Fills m, a Builder of render.js, and returns { decals, shafts (or null): geometries, sway(tri): writes washing, cables and weeds into the leaf mesh }. */
export function decorate({ map, brushes, world, m, light, LAYER }) {
  const r = rng(map.bounds.x + map.name.length * 97), { x: X, z: Z } = map.bounds, pos = [], mark = [], idx = [], soft = [], signs = [0, 1, 2, 3].sort(() => r() - .5); // soft: what sways, for later
  const things = brushes.filter(b => !b.fence && !b.unseen).map(b => [b.min[0], b.min[1], b.min[2], b.max[0], b.max[1], b.max[2]]);
  const within = (a, b) => things.filter(t => a[0] < t[3] && b[0] > t[0] && a[1] < t[4] && b[1] > t[1] && a[2] < t[5] && b[2] > t[2]);
  const free = (a, b, among = things) => { for (const t of among) if (a[0] < t[3] && b[0] > t[0] && a[1] < t[4] && b[1] > t[1] && a[2] < t[5] && b[2] > t[2]) return false; return true; };
  const ground = (x, y, z) => { if (Math.abs(x) > X || Math.abs(z) > Z) return null; const h = world.trace(x, y, z, x, -40, z); return h.startSolid || h.f === 1 || h.ny < .99 ? null : y + (-40 - y) * h.f; };
  const quad = (a, u, v, name, k, flip = false) => { let [x, y, w, h] = MARK[name].map(q => q / CELLS); const e = 1.5 / (CELL * CELLS), b = pos.length / 3; x += e; y += e; w -= 2 * e; h -= 2 * e; for (const [s, t] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { pos.push(a[0] + u[0] * s + v[0] * t, a[1] + u[1] * s + v[1] * t, a[2] + u[2] * s + v[2] * t); mark.push(x + w * (flip ? 1 - s : s), y + h * t, k); } idx.push(b, b + 1, b + 2, b, b + 2, b + 3); };
  // a mark lying on the ground, l by w, turned by a. Left out where the ground is not flat all the way across: it would hang in the air
  const lay = (x, y, z, l, w, a, name, k) => { const c = Math.cos(a), s = Math.sin(a), u = [c * l, 0, s * l], v = [-s * w, 0, c * w], o = [x - (u[0] + v[0]) / 2, y + .3, z - (u[2] + v[2]) / 2]; for (let i = 0; i <= 6; i++) for (let j = 0; j <= 2; j++) { const p = o[0] + u[0] * i / 6 + v[0] * j / 2, q = o[2] + u[2] * i / 6 + v[2] * j / 2, g = ground(p, y + 40, q); if (g !== null && Math.abs(g - y) > 1 && g < y) return false; } quad(o, u, v, name, k); return true; };

  // a cable needs a wall one can see at its far end, and air (no post, no crown of a tree) all along where it hangs
  const crowns = [...map.palms.map(p => [p[0], p[1], 125]), ...(map.trees ?? []).map(t => [t[1], t[3], (t[0] === 'cypress' ? 34 : 105) * (t[4] ?? 1)])];
  const held = (p, nx, nz) => { const q = [p[0] + nx * 3, p[1], p[2] + nz * 3]; return !free([q[0] - 1, q[1] - 5, q[2] - 1], [q[0] + 1, q[1] + 5, q[2] + 1]); };
  const open = (a, b, sag) => { const L = Math.hypot(a[0] - b[0], a[2] - b[2]), c = [0, 1, 2].map(k => Math.min(a[k], b[k]) - 3), d = [0, 1, 2].map(k => Math.max(a[k], b[k]) + 3); c[1] -= sag; const near = within(c, d); for (let i = 1; i < 40; i++) { const t = i / 40; if (Math.min(t, 1 - t) * L < 20) continue; const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), z = a[2] + (b[2] - a[2]) * t; if (!free([x - 3, y - 3, z - 3], [x + 3, y + 3, z + 3], near) || crowns.some(c => Math.hypot(c[0] - x, c[1] - z) < c[2])) return false; } return true; };

  // a house's side as a frame: u along it, d out of it
  for (const W of brushes.walls ?? []) {
    const { side, w, a, b, h, sill, wins } = W, [nx, nz] = OUT[side], ns = nx === 0, L = b - a, at = (u, d) => ns ? [u, w + nz * d] : [w + nx * d, u], P = (u, y, d) => { const [x, z] = at(u, d); return [x, y, z]; };
    const zone = (u0, u1, y0, y1, d0, d1) => { const [x0, z0] = at(u0, d0), [x1, z1] = at(u1, d1); return [[Math.min(x0, x1), y0, Math.min(z0, z1)], [Math.max(x0, x1), y1, Math.max(z0, z1)]]; }, around = within(...zone(a - 50, b + 50, -60, h + 60, -2, 90)), clear = (u0, u1, y0, y1, d0 = 5.5, d1 = 14) => free(...zone(u0, u1, y0, y1, d0, d1), around); // only what is near this wall
    const box = (u0, u1, y0, y1, d0, d1, layer, S, l, tint) => { const [p, q] = zone(u0, u1, y0, y1, d0, d1); m.box(p[0], p[2], q[0], q[2], y0, y1, layer, S, l, tint); };
    const claim = (...q) => { const [p, o] = zone(...q); const t = [...p, ...o]; things.push(t); around.push(t); }, foot = u => { const [x, z] = at(u, 12), [p, q] = at(u, 75), g = ground(x, h - 60, z), o = ground(p, h - 60, q); return g === null || o !== null && o < g - 20 || g > 20 && free([x - 1, g - 22, z - 1], [x + 1, g - 18, z + 1], around) ? null : g; }; // not the top of an awning or a crate
    const stick = (u, y, wide, tall, name, k, d = .35) => { const f = side === 'n' || side === 'e' ? -1 : 1; quad(P(u - f * wide / 2, y + tall, d), ns ? [f * wide, 0, 0] : [0, 0, f * wide], [0, -tall, 0], name, k); };
    const sheet = (u, y, wide, tall, l) => { const f = side === 'n' || side === 'e' ? -1 : 1, q = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([s, t]) => m.vert(...P(u + f * wide * (s - .5), y + tall * t, .3), nx, 0, nz, .004 * (s - .5), .1 + t * .004, LAYER.cloth, l, .74)); m.idx.push(q[0], q[1], q[2], q[0], q[2], q[3]); }; // bare paper: the white of the awning cloth
    const lit = (u, y) => light(...P(u, y, 16)), away = (u, half) => wins.every(c => Math.abs(c - u) > 62 + half); // clear of windows and their shutters
    if (foot(a + 40) === null && foot(b - 40) === null && foot((a + b) / 2) === null) continue; // nobody comes here

    // where rain runs off the sills
    for (const c of wins) if (r() < .62) stick(c, sill - 10 - 74, 78, 74, 'drip', .45 + r() * .4);
    // a downpipe near one end, with the wall gone dark at its foot
    if (L > 200 && r() < .7) for (const e of r() < .5 ? [16, 24, L - 16] : [L - 16, L - 24, 16]) {
      const u = a + e, g = foot(u); if (g === null || h - g < 120 || !clear(u - 5, u + 5, g + 1, h - 24, 5.5, 12) || !away(u, 6)) continue; const [x, z] = at(u, 7.4), l = lit(u, g + 70), t = .5 + r() * .22;
      m.lathe(x, z, [[2.7, g + 5], [2.7, h - 20]], 6, LAYER.iron, 90, l, t); for (const y of [g + 5, g + (h - g) * .45, h - 44]) m.lathe(x, z, [[3.7, y], [3.7, y + 4]], 6, LAYER.iron, 90, l, t * .8); box(u - 2.6, u + 2.6, g + 3, g + 8, 7, 13, LAYER.iron, 90, l, t * .9);
      stick(u, g, 54, 84, 'damp', .8); claim(u - 6, u + 6, g, h, 0, 14); break;
    }
    // what happens between the windows
    const bays = wins.length ? [...wins.slice(1).map((c, i) => (c + wins[i]) / 2), ...(wins[0] - a > 120 ? [a + (wins[0] - a) * .38, b - (b - wins.at(-1)) * .38] : [])] : Array.from({ length: Math.max(1, Math.floor(L / 210)) }, (_, i, n = Math.max(1, Math.floor(L / 210))) => a + L * (i + .5) / n);
    for (const u of bays) {
      const g = foot(u), pick = r(); if (g === null || h - g < 130 || foot(u - 34) !== g || foot(u + 34) !== g) continue; const l = lit(u, g + 60);
      if (pick < .24 && L > 180 && clear(u - 46, u + 46, g + 3, g + 112, 5.5, 60) && (wins.length ? away(u, 32) || sill - g > 128 : true)) { // a door, shut, with a step and a worn place in front of it
        const t = 24, y = 100, tint = [1, 1.4, .8, 1.6][r() * 4 | 0];
        box(u - t, u + t, g, g + y, 0, 4.6, LAYER.wood, 96, l, tint); for (const s of [-1, 1]) box(u + s * (t + 4.5) - 4.5, u + s * (t + 4.5) + 4.5, g, g + y + 9, 0, 7.5, LAYER.trim, 160, l); box(u - t, u + t, g + y, g + y + 9, 0, 7.5, LAYER.trim, 160, l); box(u - t - 12, u + t + 12, g, g + 4, 0, 15, LAYER.stone, 192, l);
        box(u + t - 8, u + t - 5, g + 44, g + 52, 4.6, 7, LAYER.iron, 90, l, .5); box(u - .7, u + .7, g + 5, g + y, 4.6, 5.1, LAYER.wood, 96, l, .45); const [x, z] = at(u, 40); lay(x, g, z, 90, 60, ns ? 0 : Math.PI / 2, 'damp', .3); claim(u - 38, u + 38, g, g + 112, 0, 20);
        if (h - g > 190 && (!wins.length || sill - g > 160)) { const i = signs.findIndex(v => v < 3); if (i >= 0) stick(u, g + 118, 104, 26, 'sign' + signs.splice(i, 1), .8); }
      } else if (pick < .40 && away(u, 20)) for (let k = 0, n = 1 + (r() * 3 | 0), first = r() * 4 | 0; k < n; k++) { const c = u + (k - (n - 1) / 2) * 30 + (r() - .5) * 4, y = g + 44 + (r() - .5) * 10; sheet(c, y, 21.5, 33, l); stick(c, y - 1.6, 26, 36.2, 'bill' + (first + k & 3), 1, .55); }
      else if (pick < .52 && !wins.length && L > 230 && signs.length) stick(u, g + 98, 190, 47, 'sign' + signs.pop(), .72); // every sign once
    }
    // a small balcony under a window, too high to reach
    if (wins.length) { const c = wins[r() * wins.length | 0], g = foot(c), y = sill - 17; if (r() < .4 && g !== null && y - g > 112 && clear(c - 50, c + 50, y - 16, sill + 26, 9.5, 34)) {
      const l = lit(c, sill), t = .62; box(c - 48, c + 48, y, y + 6, 0, 28, LAYER.stone, 192, l, .95); for (const s of [-36, 36]) box(c + s - 4, c + s + 4, y - 13, y, 0, 16, LAYER.trim, 160, l);
      box(c - 47, c + 47, y + 33, y + 35.5, 25, 27.5, LAYER.iron, 90, l, t); for (const s of [-47, 45]) box(c + s, c + s + 2, y + 33, y + 35.5, 0, 25, LAYER.iron, 90, l, t);
      for (let k = 0; k <= 10; k++) { const [x, z] = at(c - 46 + k * 9.2, 26.2); m.lathe(x, z, [[.8, y + 6], [.8, y + 33]], 3, LAYER.iron, 90, l, t); } for (const s of [-46, 46]) for (const d of [9, 17]) { const [x, z] = at(c + s, d); m.lathe(x, z, [[.8, y + 6], [.8, y + 33]], 3, LAYER.iron, 90, l, t); }
      claim(c - 50, c + 50, y - 16, y + 40, 0, 30); } }
    // washing on a line along the wall, below the sills and above every head
    for (let i = 0; i + 1 < wins.length; i++) { const c0 = wins[i] + 30, c1 = wins[i + 1] - 30, g = foot((c0 + c1) / 2), y = sill - 14; if (r() > .16 || g === null || y - g < 116 || !clear(c0, c1, y - 36, y + 4, 9.5, 18)) continue;
      const l = lit(c0, y); for (const u of [c0, c1]) box(u - 1, u + 1, y - 1, y + 1, 0, 15, LAYER.iron, 90, l, .6); soft.push(['line', P(c0, y, 13.5), P(c1, y, 13.5), 4, r() * 1e6 | 0]); claim(c0, c1, y - 36, y + 4, 0, 18); break; }
    // weeds and small stones where nobody sweeps
    for (let i = Math.round(L / 85 * r()); i > 0; i--) { const u = a + 14 + r() * (L - 28), g = foot(u); if (g === null) continue; const d = 4.5 + r() * 5, [x, z] = at(u, d); if (!clear(u - 6, u + 6, g + 1, g + 8, 5.5, 14)) continue;
      if (r() < .55) soft.push(['weed', [x, g, z], 5 + r() * 7, r() * 1e6 | 0]); else for (let k = 1 + r() * 3 | 0; k > 0; k--) { const [px, pz] = at(u + (r() - .5) * 26, d + r() * 12), s = 1.2 + r() * 2.2; m.lathe(px, pz, [[s, g - .4], [s * .82, g + s * .55], [0, g + s * .8]], 5, LAYER.stone, 60, light(px, g + 12, pz), .8 + r() * .3, r() * 6); } }
    // a cable across to whatever stands opposite
    if (r() < .8 && L > 110) for (let i = 0; i < 12; i++) { const u = a + L * (.1 + r() * .8), y = h - 26 - r() * 14 - (i >> 1) * 20, [x, z] = at(u, 6), q = world.trace(x, y, z, x + nx * 760, y, z + nz * 760), g = foot(u), D = 760 * q.f, end = [x + nx * D, y - 5 + r() * 5, z + nz * D], sag = D * .035; if (!q.startSolid && q.f < 1 && D > 170 && g !== null && y - g > 150 + sag && soft.filter(s => s[0] === 'cable').length < 9 && held(end, nx, nz) && open([x, y, z], end, sag)) soft.push(['cable', [x - nx * 5, y, z - nz * 5], end, sag]); else continue; break; }
  }

  // fallen leaves under the trees, on the bed they stand in and round it
  for (const [kind, x, y, z, s = 1] of [...(map.trees ?? []), ...map.palms.map(p => ['palm', p[0], 14, p[1]])]) { if (kind !== 'olive' && kind !== 'cypress' && kind !== 'palm') continue;
    const what = kind === 'olive' ? 'litter' : 'needles', size = kind === 'olive' ? 200 * s : 110; lay(x, y, z, 62, 62, r() * 6, what, .9); const g = ground(x + 60, y + 30, z); if (g !== null && g < y + 1) for (let i = 0, a = r() * 6; i < 4; i++, a += 1.3 + r() * .5) { const d = size * (.42 + r() * .12), q = size * .56; lay(x + Math.cos(a) * d, g, z + Math.sin(a) * d, q, q, r() * 6, what, .85); } }
  // where carts and people go: [from x, z, to x, z, 'ruts' or 'path', height]
  for (const [x0, z0, x1, z1, name = 'path', y = 0] of map.ways ?? []) lay((x0 + x1) / 2, y, (z0 + z1) / 2, Math.hypot(x1 - x0, z1 - z0), name === 'ruts' ? 92 : 74, Math.atan2(z1 - z0, x1 - x0), name, .75);

  // the sun in the dust: slices through the light that falls in by an opening [corner, edge, other edge, height of the floor]
  const sp = [], sn = [], su = [], si = [], slice = (p, e, n, L) => { const b = sp.length / 3; for (const [s, t] of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) { for (let k = 0; k < 3; k++) sp.push(p[k] + e[k] * (s + 1) / 2 - SUN[k] * L * t); sn.push(...n); su.push(s, t); } si.push(b, b + 1, b + 2, b, b + 2, b + 3); };
  const cross = (p, q) => { const n = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]], l = Math.hypot(...n) || 1; return n.map(v => v / l); };
  for (const [o, e, f, y = 0] of map.shafts ?? []) { const mid = o.map((v, k) => v + (e[k] + f[k]) / 2), L = (mid[1] - y) / SUN[1];
    for (const [p, q] of [[e, f], [f, e]]) { const n = cross(p, SUN), c = Math.max(2, Math.min(4, Math.round(Math.hypot(...q) / 70))); for (let i = 0; i < c; i++) slice(o.map((v, k) => v + q[k] * (i + .5) / c), p, n, L); }
    const x = mid[0] - SUN[0] * L, z = mid[2] - SUN[2] * L, w = Math.hypot(e[0] + f[0], e[1] + f[1], e[2] + f[2]) * 1.5; quad([x - w / 2, y + .3, z - w / 2], [w, 0, 0], [0, 0, w], 'glow', .8); } // and what it gives back to the floor round it

  const sway = tri => {
    const cord = (a, b, sag, n, c = [.05, .04, .035]) => { const at = t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t], w = t => .5 * Math.sqrt(Math.max(0, Math.sin(Math.PI * t))); for (let i = 0; i < n; i++) { const p = at(i / n), q = at((i + 1) / n), P = [p[0], p[1] + .9, p[2]], Q = [q[0], q[1] + .9, q[2]], s = w(i / n), t = w((i + 1) / n); tri(p, q, P, [...c, s], [...c, t], [...c, s]); tri(P, q, Q, [...c, s], [...c, t], [...c, t]); } return at; };
    const CLOTH = [[.62, .59, .52], [.56, .50, .40], [.42, .27, .22], [.60, .57, .50], [.38, .34, .23]]; // no blue and no orange: those are the teams
    for (const [kind, a, b, c, seed] of soft) {
      if (kind === 'cable') cord(a, b, c, 9);
      else if (kind === 'line') { const q = rng(seed), at = cord(a, b, c, 5), L = Math.hypot(b[0] - a[0], b[2] - a[2]); let u = 8 + q() * 8; while (u < L - 24) { const w = 11 + q() * 15, h = 15 + q() * 13, col = CLOTH[q() * 5 | 0], dark = col.map(v => v * .8), T = [0, .5, 1].map(t => at((u + w * t) / L)), z = 2 * (q() - .5), n = [(b[2] - a[2]) / L, (a[0] - b[0]) / L], low = T.map((p, i) => [p[0] + n[0] * (i === 1 ? 1.6 : z), p[1] - h - (i === 1 ? .8 : 0), p[2] + n[1] * (i === 1 ? 1.6 : z)]);
        for (const i of [0, 1]) { const A = i ? dark : col; tri(T[i], T[i + 1], low[i], [...A, 0], [...A, 0], [...A, .3]); tri(low[i], T[i + 1], low[i + 1], [...A, .3], [...A, 0], [...A, .3]); } u += w + 3 + q() * 8; } }
      else { const q = rng(c); for (let i = 0; i < 7; i++) { const t = i * .9 + q(), l = b * (.6 + q() * .6), x = Math.cos(t), z = Math.sin(t), g = .75 + q() * .5, col = [.115 * g, .135 * g, .055 * g], dry = [.24 * g, .21 * g, .10 * g], w = .7 + q() * .5; tri([a[0] - z * w, a[1] - .5, a[2] + x * w], [a[0] + z * w, a[1] - .5, a[2] - x * w], [a[0] + x * l * .7, a[1] + l, a[2] + z * l * .7], [...col, 0], [...col, 0], [...(q() < .4 ? dry : col), .25]); } }
    }
  };
  const make = (list, index) => { const g = new THREE.BufferGeometry(); for (const [k, data, n] of list) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(data), n)); g.setIndex(index); return g; };
  return { sway, decals: make([['position', pos, 3], ['mark', mark, 3]], idx), shafts: si.length ? make([['position', sp, 3], ['normal', sn, 3], ['uv', su, 2]], si) : null };
}
