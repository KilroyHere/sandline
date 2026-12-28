// The level: convex brushes used for both collision and drawing. No rendering code here, so Node can load it.
export const MAT = { sand: 0, tan: 1, cream: 2, rose: 3, stone: 4, pave: 5, crate: 6, metal: 7, wood: 8, trim: 9, cloth: 10, glass: 11 };
// s: size of one texture repeat, c: average colour (linear) for bounce light.
// Ballistics: skin = cost of breaking the surface, per = cost per inch of thickness (crates and containers are hollow), ric = ricochet below this grazing sine.
export const MATS = [
  { s: 256, c: [.52, .37, .22], skin: 999, per: 9, ric: .07 }, { s: 256, c: [.55, .39, .24], skin: 8, per: 2.6, ric: .1 }, { s: 256, c: [.66, .56, .42], skin: 8, per: 2.6, ric: .1 }, { s: 256, c: [.52, .25, .16], skin: 8, per: 2.6, ric: .1 },
  { s: 192, c: [.45, .34, .22], skin: 12, per: 5.5, ric: .17 }, { s: 192, c: [.45, .38, .29], skin: 14, per: 6, ric: .17 }, { s: 0, c: [.36, .22, .1], skin: 6, per: .35, ric: .05 }, { s: 128, c: [.06, .22, .24], skin: 14, per: .12, ric: .24 },
  { s: 96, c: [.22, .12, .06], skin: 2, per: 1.2, ric: .05 }, { s: 160, c: [.58, .47, .34], skin: 8, per: 2.8, ric: .13 }, { s: 96, c: [.55, .12, .07], skin: 1, per: .2, ric: 0 }, { s: 64, c: [.05, .08, .1], skin: 1, per: .5, ric: 0 },
];
export const SUN = (() => { const v = [0.52, 0.72, 0.4], l = Math.hypot(...v); return v.map(x => x / l); })();
export const BOUNDS = { x: 1536, z: 1152 };
export const lamps = [];
export const palms = [[-1430, -420], [-1180, 880], [1420, -330], [1190, -900], [-440, -1090], [1420, 560]];

const M = MAT, HAIR = .25; // decoration that shares a plane with a wall stands this proud of it, or the two flicker
function prism(pts, y0, y1, side, o = {}) { // pts counter-clockwise seen from above when x is right and z is down... winding is fixed up
  let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; }
  if (a > 0) pts = pts.slice().reverse();
  const xs = pts.map(p => p[0]), zs = pts.map(p => p[1]);
  const min = [Math.min(...xs), y0, Math.min(...zs)], max = [Math.max(...xs), y1, Math.max(...zs)];
  const planes = [1, 0, 0, max[0], -1, 0, 0, -min[0], 0, 1, 0, y1, 0, -1, 0, -y0, 0, 0, 1, max[2], 0, 0, -1, -min[2]];
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length], dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz);
    const nx = -dz / l, nz = dx / l; if (Math.abs(nx) > .999 || Math.abs(nz) > .999) return;
    planes.push(nx, 0, nz, nx * p[0] + nz * p[1]);
  });
  return { pts, y0, y1, side, top: o.top ?? side, planes: new Float64Array(planes), min, max, solid: o.solid !== false, fit: MATS[side].s === 0, smooth: o.smooth, tint: o.tint ?? 1 };
}
export function buildMap() {
  const B = [];
  const box = (x0, z0, x1, z1, y0, y1, side, o) => { const b = prism([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], y0, y1, side, o); B.push(b); return b; };
  const deco = (x0, z0, x1, z1, y0, y1, side, o) => box(x0, z0, x1, z1, y0, y1, side, { ...o, solid: false });
  const crate = (x, z, s, y = 0, a = 0, h = s) => {
    const c = Math.cos(a) * s / 2, q = Math.sin(a) * s / 2;
    B.push(prism([[x - c + q, z - q - c], [x + c + q, z + q - c], [x + c - q, z + q + c], [x - c - q, z - q + c]], y, y + h, M.crate, { tint: .85 + ((x * 7 + z * 13) & 7) / 24 }));
  };
  const round = (x, z, r, y0, y1, side, n = 10, o = {}) => B.push(prism(Array.from({ length: n }, (_, i) => [x + Math.cos(i / n * 6.28318530718) * r, z + Math.sin(i / n * 6.28318530718) * r]), y0, y1, side, { ...o, smooth: true }));
  const barrel = (x, z, y = 0) => { round(x, z, 14, y, y + 42, M.metal, 12); };
  // ramp rising along +x (d=1) or -x (d=-1)
  const ramp = (x0, z0, x1, z1, h, d, side) => {
    const b = box(x0, z0, x1, z1, 0, h, side), L = x1 - x0, l = Math.hypot(h, L);
    const nx = -d * h / l, ny = L / l, px = d > 0 ? x0 : x1;
    b.planes = new Float64Array([...b.planes, nx, ny, 0, nx * px]); b.ramp = d; b.n = [nx, ny, 0]; return b;
  };
  const stairs = (x0, z0, x1, z1, n, rise, dir, side, base = 0) => {
    for (let i = 0; i < n; i++) {
      const y = base + rise * (i + 1), f = i / n, X = x1 - x0, Z = z1 - z0;
      if (dir === 'x+') box(x0 + X * f, z0, x1, z1, y - rise, y, side); if (dir === 'x-') box(x0, z0, x1 - X * f, z1, y - rise, y, side);
      if (dir === 'z+') box(x0, z0 + Z * f, x1, z1, y - rise, y, side); if (dir === 'z-') box(x0, z0, x1, z1 - Z * f, y - rise, y, side);
    }
  };
  // Building: body, plinth, cornice, windows on the sides asked for
  const house = (x0, z0, x1, z1, h, mat, o = {}) => {
    box(x0, z0, x1, z1, 0, h, mat, { top: M.trim });
    const e = 5; deco(x0 - e, z0 - e, x1 + e, z1 + e, h - 22, h + 8, M.trim);
    deco(x0 - 3, z0 - 3, x1 + 3, z1 + 3, 0, 20, M.stone);
    for (const s of o.win ?? 'nsew') {
      const ns = s === 'n' || s === 's', a = ns ? x0 : z0, b = ns ? x1 : z1, n = Math.floor((b - a) / 190);
      for (let i = 0; i < n; i++) {
        const c = a + (b - a) * (i + .5) / n, y = o.wy ?? 138, w = 26, H = 62;
        const put = (u0, u1, y0, y1, d, m) => { // d: how far it stands out of the wall
          if (s === 'n') deco(u0, z0 - d, u1, z0 + 1, y0, y1, m); if (s === 's') deco(u0, z1 - 1, u1, z1 + d, y0, y1, m);
          if (s === 'w') deco(x0 - d, u0, x0 + 1, u1, y0, y1, m); if (s === 'e') deco(x1 - 1, u0, x1 + d, u1, y0, y1, m);
        };
        put(c - w, c + w, y, y + H, 1.2, M.glass);
        put(c - w - 6, c - w, y - 6, y + H + 6, 5, M.trim); put(c + w, c + w + 6, y - 6, y + H + 6, 5, M.trim);
        put(c - w - 10, c + w + 10, y - 10, y - 2, 9, M.trim); put(c - w - 6, c + w + 6, y + H, y + H + 7, 5, M.trim);
        if ((i + Math.round(x0 + z0) / 64) % 2 < 1) { // open shutters
          put(c - w - 34, c - w - 7, y, y + H, 3.5, M.wood); put(c + w + 7, c + w + 34, y, y + H, 3.5, M.wood);
        } else put(c - 2, c + 2, y, y + H, 3, M.wood);
      }
      const beams = Math.floor((b - a) / 72); // protruding roof beams
      for (let i = 0; i < beams; i++) {
        const c = a + (b - a) * (i + .5) / beams, y = h - 48;
        if (s === 'n') deco(c - 5, z0 - 18, c + 5, z0, y, y + 10, M.wood); if (s === 's') deco(c - 5, z1, c + 5, z1 + 18, y, y + 10, M.wood);
        if (s === 'w') deco(x0 - 18, c - 5, x0, c + 5, y, y + 10, M.wood); if (s === 'e') deco(x1, c - 5, x1 + 18, c + 5, y, y + 10, M.wood);
      }
    }
  };
  const awning = (x0, z0, x1, z1, y) => {
    box(x0, z0, x1, z1, y, y + 4, M.cloth);
    for (const [x, z] of [[x0 + 4, z0 + 4], [x1 - 4, z0 + 4], [x0 + 4, z1 - 4], [x1 - 4, z1 - 4]]) box(x - 3, z - 3, x + 3, z + 3, 0, y, M.wood);
  };
  // wall across a lane (thin in x) with an arched opening
  const gate = (x0, x1, z0, z1, a, b, oh, h, mat) => {
    box(x0, z0, x1, a, 0, h, mat, { top: M.trim }); box(x0, b, x1, z1, 0, h, mat, { top: M.trim });
    box(x0, a, x1, b, oh, h, mat, { top: M.trim });
    box(x0, a, x1, a + 14, oh - 28, oh, mat); box(x0, b - 14, x1, b, oh - 28, oh, mat);
    box(x0, a + 14, x1, a + 34, oh - 13, oh, mat); box(x0, b - 34, x1, b - 14, oh - 13, oh, mat);
    deco(x0 - 5, z0, x1 + 5, z1, h - 18, h + 8, M.trim);
    for (const x of [x0 - 4, x1 - 4]) { deco(x, a - 14, x + 8, a + HAIR, 0, oh, M.stone); deco(x, b - HAIR, x + 8, b + 14, 0, oh, M.stone); deco(x, a - 14, x + 8, b + 14, oh - HAIR, oh + 14, M.stone); }
  };

  const X = BOUNDS.x, Z = BOUNDS.z;
  // ground, laid as zones
  const floor = (x0, z0, x1, z1, m) => box(x0, z0, x1, z1, -32, 0, m);
  floor(-X - 64, -Z - 64, X + 64, -576, M.sand); floor(-X - 64, -576, -1088, 512, M.sand); floor(1088, -576, X + 64, 512, M.sand);
  floor(-1088, -576, 1088, 512, M.pave); floor(-X - 64, 512, -480, Z + 64, M.sand); floor(-480, 512, 608, Z + 64, M.pave); floor(608, 512, X + 64, Z + 64, M.sand);

  // perimeter
  house(-X - 200, -Z - 200, -640, -Z, 300, M.tan, { win: 's' }); house(-640, -Z - 200, 256, -Z, 380, M.cream, { win: 's', wy: 210 });
  house(256, -Z - 200, 900, -Z, 280, M.rose, { win: 's' }); house(900, -Z - 200, X + 200, -Z, 340, M.tan, { win: 's' });
  house(-X - 200, Z, -700, Z + 200, 320, M.rose, { win: 'n' }); house(-700, Z, 700, Z + 200, 300, M.tan, { win: '' }); house(700, Z, X + 200, Z + 200, 360, M.cream, { win: 'n' });
  house(-X - 200, -Z, -X, -200, 340, M.cream, { win: 'e' }); house(-X - 200, -200, -X, 420, 270, M.tan, { win: 'e' }); house(-X - 200, 420, -X, Z, 310, M.cream, { win: 'e' });
  house(X, -Z, X + 200, -380, 300, M.rose, { win: 'w' }); house(X, -380, X + 200, 300, 330, M.tan, { win: 'w' }); house(X, 300, X + 200, Z, 280, M.cream, { win: 'w' });

  // blocks between the lanes
  house(-1088, -576, -320, -256, 288, M.cream); house(128, -576, 1088, -256, 300, M.tan);
  house(-1088, 192, -64, 512, 272, M.tan); house(320, 192, 1088, 512, 310, M.rose);

  // --- mid ---
  gate(128, 176, -256, 192, -96, 32, 132, 232, M.stone);
  box(400, -256, 944, -160, 0, 96, M.stone, { top: M.pave }); // catwalk
  stairs(944, -256, 1088, -160, 6, 16, 'x-', M.stone); ramp(256, -256, 400, -160, 96, 1, M.pave);
  for (const x of [470, 610, 750, 890]) box(x, -168, x + 60, -160, 96, 124, M.trim);
  crate(-150, 130, 56, 0, .1); crate(-216, 138, 56, 0, -.05); crate(-180, 134, 44, 56, .5);
  crate(520, 60, 64, 0, .3); crate(-620, -190, 64, 0, 0); crate(-552, -196, 48, 0, .25); barrel(-500, -210);
  crate(760, 140, 64, 0, -.12); barrel(700, 164);
  box(-900, 40, -772, 72, 0, 48, M.stone, { top: M.trim }); box(-900, 40, -868, 160, 0, 48, M.stone, { top: M.trim });

  // --- north lane: raised court ---
  gate(-720, -672, -Z, -576, -930, -760, 150, 230, M.cream); gate(624, 672, -Z, -576, -960, -790, 150, 230, M.rose);
  box(-256, -Z, 288, -864, 0, 64, M.stone, { top: M.pave }); stairs(-80, -864, 96, -768, 4, 16, 'z-', M.trim);
  ramp(-416, -1100, -256, -960, 64, 1, M.pave); stairs(288, -1100, 384, -980, 4, 16, 'x-', M.trim);
  for (const [a, b] of [[-256, -80], [96, 288]]) box(a, -876, b, -864, 64, 92, M.trim);
  crate(-150, -1050, 64, 64, .15); crate(-80, -1064, 64, 64, -.1); crate(-118, -1056, 52, 128, .4); crate(180, -960, 64, 64, .3); crate(214, -1100, 48, 64, 0);
  awning(60, -1148, 180, -1040, 176);
  crate(-500, -640, 64, 0, .2); crate(-560, -660, 48, 0, -.2); crate(430, -640, 64, 0, -.1); barrel(480, -610); barrel(500, -640); crate(-900, -1080, 64, 0, .1); crate(-900, -700, 64, 0, .4);
  crate(860, -650, 64, 0, 0); crate(860, -650, 48, 64, .3); crate(930, -1090, 64, 0, -.2); barrel(800, -1120);
  round(-110, -650, 40, 0, 26, M.stone, 14); round(-110, -650, 12, 26, 70, M.trim, 10); // well

  // connectors
  crate(-280, -420, 56, 0, .1); crate(84, -520, 56, 0, .2); awning(-318, -560, -200, -470, 150);
  crate(284, 330, 60, 0, .15); barrel(-36, 440); barrel(-34, 408);

  // --- south lane: covered market hall ---
  const hw = (x0, x1) => { // hall end wall with two doors
    box(x0, 512, x1, 608, 0, 240, M.tan); box(x0, 736, x1, 928, 0, 240, M.tan); box(x0, 1056, x1, Z, 0, 240, M.tan);
    for (const [a, b] of [[608, 736], [928, 1056]]) { box(x0, a, x1, b, 128, 240, M.tan); deco(x0 - 4, a - 12, x1 + 4, a + HAIR, 0, 128, M.wood); deco(x0 - 4, b - HAIR, x1 + 4, b + 12, 0, 128, M.wood); deco(x0 - 4, a - 12, x1 + 4, b + 12, 128 - HAIR, 140, M.wood); }
  };
  hw(-480, -448); hw(576, 608);
  const roof = (x0, z0, x1, z1) => box(x0, z0, x1, z1, 208, 240, M.trim);
  roof(-448, 512, -96, Z); roof(224, 512, 576, Z); roof(-96, 512, 224, 700); roof(-96, 980, 224, Z);
  for (const x of [-300, -96, 176, 396]) for (const z of [676, 980]) { box(x, z, x + 40, z + 40, 14, 194, M.cream); box(x - 6, z - 6, x + 46, z + 46, 0, 14, M.stone); box(x - 6, z - 6, x + 46, z + 46, 194, 208, M.stone); }
  for (const z of [600, 860, 1090]) { deco(-448, z - 7, -96, z + 7, 194, 208, M.wood); deco(224, z - 7, 576, z + 7, 194, 208, M.wood); }
  crate(40, 830, 64, 0, .1); crate(108, 846, 64, 0, -.15); crate(66, 836, 52, 64, .4); crate(-380, 860, 64, 0, .1); crate(500, 830, 64, 0, -.1); crate(500, 830, 44, 64, .2);
  crate(-400, 1110, 56); crate(320, 1100, 56, 0, .3); barrel(540, 1120); barrel(-420, 550);
  box(-240, 1080, -100, 1120, 0, 42, M.wood); box(280, 560, 440, 596, 0, 42, M.wood);
  lamps.length = 0;
  for (const [x, z] of [[-272, 800], [-272, 1080], [-272, 580], [416, 800], [416, 1080], [416, 580], [64, 600], [64, 1070]]) { lamps.push([x, 176, z]); deco(x - 1, z - 1, x + 1, z + 1, 188, 208, M.wood); }
  lamps.push([152, 118, -32]);

  // side alleys
  crate(-760, 1090, 64, 0, .1); crate(-760, 1090, 48, 64, .5); crate(-820, 560, 64, 0, .2); crate(-600, 840, 64, 0, .35); barrel(-560, 560);
  crate(860, 600, 64, 0, .1); crate(780, 1000, 64, 0, -.2); crate(848, 1016, 64, 0, .1); barrel(720, 1010); awning(700, 540, 820, 620, 140);
  // yards
  house(-1330, -330, -1230, 230, 190, M.rose, { win: '' }); house(1230, -280, 1330, 340, 200, M.cream, { win: '' });
  box(1150, 700, 1260, 940, 0, 104, M.metal); box(-1300, -860, -1190, -640, 0, 104, M.metal);
  crate(-1200, 520, 64, 0, .2); crate(-1270, 540, 64, 0, -.1); crate(-1450, 720, 64, 0, .4); crate(1200, -560, 64, 0, .1); crate(1450, -700, 64, 0, .3); crate(1220, 560, 56, 0, .3);
  awning(-1530, -40, -1410, 120, 140); awning(1410, 0, 1530, 150, 140);
  for (const [x, z] of palms) round(x, z, 7, 0, 200, M.wood, 8);
  for (const [x, z] of palms) round(x, z, 34, 0, 14, M.stone, 12, { top: M.sand });
  // invisible lid on the outer edge is not needed: walls are far above jump height
  return B;
}

// Triangle data for the static world. Each face is cut into cells so baked light has something to hang on.
// Every face also gets a rectangle in one shared light map (charts, lm) and its distance to each sharp outer edge (edge, 1/16 inch).
export const ATLAS = 1024; const FAR = 65535, NONE = [FAR, FAR, FAR, FAR];
export function buildGeometry(B, world) {
  const pos = [], nor = [], uv = [], lay = [], idx = [], edge = [], charts = [], STEP = 34;
  const inside = (x, y, z, n) => world.solidAt(x + n[0] * 2, y + n[1] * 2, z + n[2] * 2);
  // quad a,b,c,d (ccw from outside), n normal, projected uv
  const quad = (b, a, u, v, n, mat, uvf, nf) => {
    const U = Math.hypot(...u), V = Math.hypot(...v), small = b.solid ? 1 : 3;
    const nu = Math.max(1, Math.min(48, Math.round(U / STEP / small))), nv = Math.max(1, Math.min(24, Math.round(V / STEP / small)));
    const at = (i, j, k) => a[k] + u[k] * i / nu + v[k] * j / nv;
    const id = new Map(), use = [], first = pos.length / 3; let i0 = nu, i1 = 0, j0 = nv, j1 = 0;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const pts = [[i + .5, j + .5], [i + .01, j + .01], [i + .99, j + .01], [i + .99, j + .99], [i + .01, j + .99]];
      if (pts.some(([p, q]) => { const x = at(p, q, 0), y = at(p, q, 1), z = at(p, q, 2); return !inside(x, y, z, n) && Math.abs(x) < 1800 && Math.abs(z) < 1420; })) { use.push([i, j]); i0 = Math.min(i0, i); i1 = Math.max(i1, i + 1); j0 = Math.min(j0, j); j1 = Math.max(j1, j + 1); }
    }
    if (!use.length) return;
    // an edge is sharp when there is only air past it: no wall carrying on in the same plane, no floor or ceiling meeting it
    const sharp = (s, t, d, l) => { let c = 0; for (let k = .1; k < 1; k += .2) { const p = [0, 1, 2].map(q => a[q] + u[q] * (s ?? k) + v[q] * (t ?? k) + d[q] / l * 2); if (!world.solidAt(p[0] - n[0] * 2, p[1] - n[1] * 2, p[2] - n[2] * 2) && !inside(...p, n)) c++; } return c > 2; };
    const neg = w => w.map(c => -c), E = [!nf && sharp(0, null, neg(u), U), !nf && sharp(1, null, u, U), sharp(null, 0, neg(v), V), sharp(null, 1, v, V)];
    const vert = (i, j) => {
      const k = j * 100 + i; let r = id.get(k); if (r !== undefined) return r;
      r = pos.length / 3; id.set(k, r);
      const x = at(i, j, 0), y = at(i, j, 1), z = at(i, j, 2);
      pos.push(x, y, z); nor.push(...(nf ? nf(i / nu) : n)); uv.push(...uvf(x, y, z, i / nu, j / nv)); lay.push(mat, b.tint); const s = i / nu * U, t = j / nv * V; [s, U - s, t, V - t].forEach((d, k) => edge.push(E[k] ? Math.min(FAR, Math.round(d * 16)) : FAR)); return r;
    };
    for (const [i, j] of use) { const p = vert(i, j), q = vert(i + 1, j), r = vert(i + 1, j + 1), s = vert(i, j + 1); (i + j) & 1 ? idx.push(p, q, r, p, r, s) : idx.push(p, q, s, q, r, s); }
    // light map rectangle over the cells in use: fine where contact shadows matter, coarser on walls
    const fine = n[1] > .5 ? (a[1] > 150 ? 24 : 5) : 8, size = l => Math.max(2, Math.min(ATLAS, Math.ceil(l / fine - .01) + 1)); // the margin keeps every browser's rounding on the same layout
    charts.push({ a, u, v, n, i0, i1, j0, j1, nu, nv, w: size((i1 - i0) / nu * U), h: size((j1 - j0) / nv * V), first, last: pos.length / 3, x: 0, y: 0 });
  };
  for (const b of B) {
    const { pts, y0, y1 } = b, S = MATS[b.side].s, TS = MATS[b.top].s;
    if (b.ramp) {
      const [x0, , z0] = b.min, [x1, , z1] = b.max, up = b.ramp > 0, s = S || 128, xl = up ? x0 : x1, xh = up ? x1 : x0;
      quad(b, [x0, up ? y0 : y1, z1], [x1 - x0, (up ? 1 : -1) * (y1 - y0), 0], [0, 0, z0 - z1], b.n, b.top, (x, y, z) => [x / s, z / s]);
      for (const [z, sg] of [[z0, -1], [z1, 1]]) { // side triangles as thin wedges
        const n = [0, 0, sg], base = pos.length / 3, N = 6;
        for (let i = 0; i <= N; i++) { const x = xl + (xh - xl) * i / N; for (const y of [y0, y0 + (y1 - y0) * i / N]) { pos.push(x, y, z); nor.push(...n); uv.push(x / s, y / s); lay.push(b.side, 1); edge.push(...NONE); } }
        for (let i = 0; i < N; i++) { const p = base + i * 2, f = (sg > 0) === up; f ? idx.push(p, p + 2, p + 3, p, p + 3, p + 1) : idx.push(p, p + 3, p + 2, p, p + 1, p + 3); }
      }
      continue;
    }
    const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cz = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    let run = 0;
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length], dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz), n = [-dz / l, 0, dx / l], r0 = run; run += l;
      const N = v => { const h = Math.hypot(v[0] - cx, v[1] - cz); return [(v[0] - cx) / h, 0, (v[1] - cz) / h]; };
      const na = b.smooth && N(p), nb = b.smooth && N(q), ax = Math.abs(n[0]) > .7;
      quad(b, [p[0], y0, p[1]], [dx, 0, dz], [0, y1 - y0, 0], n, b.side,
        b.fit ? (x, y, z, s, t) => [s, t] : b.smooth ? (x, y, z, s) => [(r0 + s * l) / S, y / S] : (x, y, z) => [(ax ? z : x) / S, y / S], b.smooth ? t => na.map((v, k) => v + (nb[k] - v) * t) : 0);
    });
    if (pts.length === 4) {
      const [a, , c, d] = pts, e = pts[1]; // reversed order seen from above gives an upward face
      const uvt = TS ? (x, y, z) => [x / TS, z / TS] : (x, y, z, s, t) => [s, t];
      quad(b, [a[0], y1, a[1]], [e[0] - a[0], 0, e[1] - a[1]], [d[0] - a[0], 0, d[1] - a[1]], [0, 1, 0], b.top, uvt);
      if (y0 > 0) quad(b, [d[0], y0, d[1]], [c[0] - d[0], 0, c[1] - d[1]], [a[0] - d[0], 0, a[1] - d[1]], [0, -1, 0], b.side, S ? (x, y, z) => [x / S, z / S] : uvt);
    } else {
      const base = pos.length / 3, s = TS || 64; pos.push(cx, y1, cz); nor.push(0, 1, 0); uv.push(cx / s, cz / s); lay.push(b.top, b.tint); edge.push(...NONE);
      for (const p of pts) { pos.push(p[0], y1, p[1]); nor.push(0, 1, 0); uv.push(p[0] / s, p[1] / s); lay.push(b.top, b.tint); edge.push(...NONE); }
      pts.forEach((_, i) => idx.push(base, base + 1 + i, base + 1 + (i + 1) % pts.length));
    }
  }
  // shelf packing, tallest first. The corner texels stay white for faces without a chart: round caps and ramp sides
  const order = charts.slice().sort((a, b) => b.h - a.h || b.w - a.w), n = pos.length / 3, lm = new Float32Array(n * 2).fill(1); let x = 2, y = 0, row = 2;
  for (const c of order) { if (x + c.w > ATLAS) { x = 0; y += row; row = 0; } c.x = x; c.y = y; x += c.w; row = Math.max(row, c.h); }
  for (const c of charts) for (let i = c.first; i < c.last; i++) { // back from a corner's position to its place on the face
    const f = d => (d[0] * (pos[i * 3] - c.a[0]) + d[1] * (pos[i * 3 + 1] - c.a[1]) + d[2] * (pos[i * 3 + 2] - c.a[2])) / (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
    lm[i * 2] = c.x + .5 + (f(c.u) * c.nu - c.i0) / (c.i1 - c.i0) * (c.w - 1); lm[i * 2 + 1] = c.y + .5 + (f(c.v) * c.nv - c.j0) / (c.j1 - c.j0) * (c.h - 1);
  }
  const layout = charts.reduce((h, c) => (Math.imul(h, 31) + c.x * 7 + c.y * 1031 + c.w * 13 + c.h) | 0, 7);
  return { charts, lm, layout, height: y + row, edge: new Uint16Array(edge), pos: new Float32Array(pos), nor: new Float32Array(nor), uv: new Float32Array(uv), lay: new Float32Array(lay), idx: new Uint32Array(idx) };
}
