// The depot: an old railway yard in the desert. Bright open tracks with long lines between the wagons, a dim engine shed in the
// south (site B), a goods platform in the north (site A), and a footbridge over the middle. See 'How to add a map' in ARCHITECTURE.md.
import { MAT as M, LOOK, HAIR, builders } from '../map.js';
import { heap, WALL } from '../sim/placement.js';

const { N, S, E, W } = WALL;

const bounds = { x: 1536, z: 1152 };
// Tracks run along x, their middles 32 off a multiple of 128 so that the sleepers of the texture lie under the rails: [z, from x, to x]
const TRACKS = [[-608, -1536, 1536], [-224, -1040, 1040], [32, -1040, 1040], [544, -120, 1010], [800, -120, 1010]], BED = 64;
const LONG = 304, HALF = 46, GAP = 24; // a wagon, half its width, and between two that are coupled: too narrow for a person
const TOWER = [-176, 640];
const lamps = [[-512, 136, -850], [-250, 136, -850], [448, 208, 672], [704, 208, 672], [928, 208, 672], [600, 176, -860], [816, 176, -860]];
const palms = [[-1420, -470], [-1400, 900], [1424, -760], [1290, 1010], [60, -1010], [-700, 1010]];
const STEPS = [[-262, -64, -451], [-262, -64, -387], [0, 198, 256], [0, 198, 317]]; // the rails along both flights of the bridge: from x, to x, z
const wheels = [], thin = []; // [x, z] of every axle, and small ironwork as [x0, z0, x1, z1, y0, y1, tint, how light it is there]: filled by build(), drawn by dress()

function build() {
  const { B, box, deco, crate, round, barrel, ramp, stairs, house, awning, fence } = builders(), X = bounds.x, Z = bounds.z; wheels.length = thin.length = 0;
  const iron = (x0, z0, x1, z1, y0, y1, o) => box(x0, z0, x1, z1, y0, y1, M.metal, { look: LOOK.iron, coarse: true, ...o }), bar = (x0, z0, x1, z1, y0, y1, o) => iron(x0, z0, x1, z1, y0, y1, { ...o, solid: false });
  const rod = (x0, z0, x1, z1, y0, y1, o, light = .36) => { thin.push([x0, z0, x1, z1, y0, y1, o?.tint ?? .7, light]); }; // too small for a place in the light map
  // A straight wall with openings [from, to, top, bottom = 0] along its long side, framed in f
  const wall = (x0, z0, x1, z1, h, mat, open = [], f = M.wood, top = M.trim) => {
    const ns = z1 - z0 > x1 - x0, put = (a, b, y0, y1, m = mat) => ns ? box(x0, a, x1, b, y0, y1, m, m === mat ? { top } : {}) : box(a, z0, b, z1, y0, y1, m, m === mat ? { top } : {}); let at = ns ? z0 : x0;
    const trim = (a, b, y0, y1) => ns ? deco(x0 - 4, a, x1 + 4, b, y0, y1, f) : deco(a, z0 - 4, b, z1 + 4, y0, y1, f);
    for (const [a, b, t, s = 0] of open) {
      put(at, a, 0, h); put(a, b, t, h); if (s) put(a, b, 0, s); at = b;
      trim(a - 10, a + HAIR, Math.max(0, s - 6), t); trim(b - HAIR, b + 10, Math.max(0, s - 6), t); trim(a - 10, b + 10, t - HAIR, t + 12); if (s) trim(a - 14, b + 14, s - 8, s + HAIR);
    }
    put(at, ns ? z1 : x1, 0, h);
  };

  const floor = (x0, z0, x1, z1, m) => box(x0, z0, x1, z1, -32, 0, m, { coarse: m === M.sand });
  // --- ground, in bands from north to south: sand, and a bed of stone under every track
  const band = (z0, z1, cuts) => { let x = -X - 64; for (const [to, m] of cuts) { floor(x, z0, to, z1, m); x = to; } };
  const bed = (z, x0, x1) => { box(x0, z - BED, x1, z + BED, -32, 0, M.sand, { lookTop: LOOK.track, coarse: true }); if (x0 > -X) floor(-X - 64, z - BED, x0, z + BED, M.sand); if (x1 < X) floor(x1, z - BED, X + 64, z + BED, M.sand); };
  band(-Z - 64, -672, [[-760, M.sand], [352, M.pave], [X + 64, M.sand]]); bed(-608, -X - 64, X + 64); band(-544, -288, [[X + 64, M.sand]]); bed(-224, -1088, 1088); band(-160, -32, [[X + 64, M.sand]]); bed(32, -1088, 1088);
  band(96, 416, [[X + 64, M.sand]]); band(416, 480, [[288, M.sand], [1056, M.pave], [X + 64, M.sand]]);
  for (const z of [544, 800]) { bed(z, -192, 1024); if (z < 800) band(608, 736, [[288, M.sand], [1056, M.pave], [X + 64, M.sand]]); } band(864, Z + 64, [[288, M.sand], [1056, M.pave], [X + 64, M.sand]]);
  for (const [z, x0, x1] of TRACKS) for (const s of [-21, 21]) bar(x0, z + s - 1.6, x1, z + s + 1.6, 0, 5.5, { tint: .8 });

  // --- perimeter
  house(-X - 200, -Z - 200, -420, -Z, 290, M.cream, { win: 's', gap: 250 }); house(-420, -Z - 200, 420, -Z, 350, M.tan, { win: 's', wy: 190, gap: 250 }); house(420, -Z - 200, X + 200, -Z, 300, M.rose, { win: 's', gap: 250 });
  house(-X - 200, -Z, -X, -700, 320, M.tan, { win: 'e', gap: 250 }); house(-X - 200, -516, -X, 330, 270, M.rose, { win: 'e', gap: 250 }); house(-X - 200, 330, -X, Z, 300, M.cream, { win: 'e', gap: 250 });
  house(X, -Z, X + 200, -700, 280, M.cream, { win: 'w', gap: 250 }); house(X, -516, X + 200, 260, 320, M.tan, { win: 'w', gap: 250 }); house(X, 260, X + 200, Z, 290, M.rose, { win: 'w', gap: 250 });
  for (const s of [-1, 1]) { // where the main line leaves: a stone portal with its doors shut
    const a = s < 0 ? -X - 60 : X, b = s < 0 ? -X : X + 60, f = s < 0 ? b : a, t = (d0, d1) => s < 0 ? [f + d0, f + d1] : [f - d1, f - d0];
    box(a, -700, b, -516, 200, 270, M.stone, { top: M.trim }); box(a, -676, b, -540, 0, 200, M.wood);
    for (const z of [-700, -540]) box(a, z, b, z + 24, 0, 200, M.stone); const [x0, x1] = t(0, 4);
    for (const y of [30, 100, 170]) bar(x0, -676, x1, -540, y, y + 10, { tint: .6 }); bar(x0, -610, x1, -606, 0, 200, { tint: .4 }); const [p, q] = t(-1, 5); deco(p, -704, q, -512, 196, 212, M.trim);
  }
  // south: a long yard wall, low enough to see the desert town over it
  box(-X - 200, Z, X + 200, Z + 40, 0, 196, M.tan, { top: M.trim }); deco(-X, Z - 6, X, Z + 46, 190, 204, M.trim); deco(-X, Z - 4, X, Z + 1, 0, 22, M.stone);
  for (let x = -X + 128; x < X; x += 256) box(x - 18, Z - 14, x + 18, Z + 1, 0, 190, M.stone);

  // --- rolling stock. x: its west end, z: the track
  const under = (x, z) => { // frame, wheels, buffers. You can see and shoot between the wheels, nobody fits under
    iron(x, z - HALF, x + LONG, z + HALF, 30, 40, { tint: .55 });
    for (const q of [x + 58, x + LONG - 58]) { iron(q - 40, z - 17, q + 40, z + 17, 7, 30, { tint: .4 }); for (const s of [-1, 1]) rod(q - 38, z + (s < 0 ? -36 : 30), q + 38, z + (s < 0 ? -30 : 36), 14, 24, { tint: .5 }, .2); wheels.push([q - 22, z], [q + 22, z]); }
    rod(x + 118, z - 12, x + LONG - 118, z + 12, 14, 30, { tint: .45 }, .14);
    for (const [a, b] of [[x - 10, x], [x + LONG, x + LONG + 10]]) for (const s of [-27, 27]) rod(a, z + s - 5, b, z + s + 5, 28, 38, { tint: .5 }, .3);
  };
  const roof = (x, z, side, o) => { o.coarse = true; box(x - 3, z - HALF - 3, x + LONG + 3, z + HALF + 3, 144, 150, side, o); box(x - 3, z - 30, x + LONG + 3, z + 30, 150, 154, side, o); deco(x - 1, z - 9, x + LONG + 1, z + 9, 154, 157, M.wood); fence(x - 3, z - HALF - 3, x + LONG + 3, z + HALF + 3, 154, 420); }; // no fights on the roofs
  const covered = (x, z, side, o = {}) => { // closed goods wagon
    under(x, z); box(x, z - HALF + 3, x + LONG, z + HALF - 3, 40, 144, side, o); roof(x, z, M.metal, { look: LOOK.iron, tint: .75 }); const c = x + LONG / 2;
    for (const s of [-1, 1]) { const y = d => s < 0 ? [z - HALF + 3 - d, z - HALF + 3] : [z + HALF - 3, z + HALF - 3 + d], [a0, a1] = y(4), [d0, d1] = y(2.5), [r0, r1] = y(6);
      for (const p of [x, x + 96, x + LONG - 104, x + LONG - 8]) bar(p, a0, p + 8, a1, 40, 144, { tint: .7 });
      deco(c - 45, d0, c + 45, d1, 43, 138, side === M.wood ? M.metal : M.wood, side === M.wood ? { look: LOOK.iron } : {}); rod(c - 92, r0, c + 50, r1, 136, 141, { tint: .5 }); rod(c + 30, r0, c + 36, r1, 76, 92, { tint: .4 }); }
  };
  const passage = (x, z, d) => { // the same with its doors open: a way through, d is the middle of the doors
    under(x, z); deco(x + 4, z - HALF + 4, x + LONG - 4, z + HALF - 4, 40, 40 + HAIR, M.wood); roof(x, z, M.metal, { look: LOOK.iron, tint: .75 }); const o = { look: LOOK.iron, top: M.wood };
    for (const p of [x, x + LONG - 5]) box(p, z - HALF, p + 5, z + HALF, 40, 144, M.metal, o);
    for (const s of [-1, 1]) { const a = s < 0 ? z - HALF : z + HALF - 5, b = a + 5, [q0, q1] = s < 0 ? [a - 4, a] : [b, b + 4]; box(x + 5, a, d - 64, b, 40, 144, M.metal, o); box(d + 64, a, x + LONG - 5, b, 40, 144, M.metal, o); for (const p of [x, x + LONG - 8, d - 72, d + 64]) bar(p, q0, p + 8, q1, 40, 144, { tint: .7 }); bar(d - 72, q0, d + 72, q1, 136, 144, { tint: .5 }); }
  };
  const open = (x, z, fill = M.sand, tint) => { // high sides, loaded to the brim
    under(x, z); iron(x, z - HALF, x + LONG, z + HALF, 40, 86, { top: fill, tint });
    for (const [a, b, c, d] of [[x - 1, z - HALF - 1, x + LONG + 1, z - HALF + 4], [x - 1, z + HALF - 4, x + LONG + 1, z + HALF + 1], [x - 1, z - HALF, x + 4, z + HALF], [x + LONG - 4, z - HALF, x + LONG + 1, z + HALF]]) bar(a, b, c, d, 82, 92, { tint: .7 });
    for (let p = x + 2; p < x + LONG; p += 98.6) for (const s of [-1, 1]) rod(p, s < 0 ? z - HALF - 4 : z + HALF, p + 8, s < 0 ? z - HALF : z + HALF + 4, 38, 84, { tint: .7 });
  };
  const flat = (x, z) => { under(x, z); box(x, z - HALF, x + LONG, z + HALF, 40, 44, M.wood); }; // low enough to jump on
  const box20 = (x, z, l, y = 44) => { box(x, z - 42, x + l, z + 42, y, y + 100, M.metal); for (const p of [x - .5, x + l - 7.5]) for (const s of [-42.5, 34.5]) rod(p, z + s, p + 8, z + s + 8, y, y + 100.5, { tint: .6 }); for (const s of [-42.5, 38.5]) { rod(x, z + s, x + l, z + s + 4, y, y + 6, { tint: .6 }); rod(x, z + s, x + l, z + s + 4, y + 95, y + 100.5, { tint: .6 }); } };
  const logs = (x, z, l, w, rows, y = 0) => { for (let r = 0; r < rows; r++) for (let i = 0; i < w - r % 2; i++) { const a = z + (i - (w - r % 2) / 2) * 19; box(x + (r * 7 + i * 5) % 9, a, x + l + (r * 5 + i * 11) % 9 - 4, a + 18, y + r * 14, y + r * 14 + 14, M.wood, { turn: true, coarse: true, tint: .75 + ((r * 5 + i * 3) & 3) * .08 }); } }; // old sleepers

  covered(-1000, -224, M.wood); open(-1000 + LONG + GAP, -224); covered(240, -224, M.metal, { look: LOOK.iron }); covered(240 + LONG + GAP, -224, M.wood, { tint: .9 });
  flat(-880, 32); box20(-840, 32, 224); covered(-880 + LONG + GAP, 32, M.metal, { look: LOOK.iron, tint: .9 }); open(360, 32, M.sand, .9); flat(360 + LONG + GAP, 32); crate(760, 32, 64, 44, .06); crate(836, 28, 56, 44, -.1); crate(930, 34, 64, 44, .1);
  passage(496, -608, 640); flat(-440, -608); logs(-420, -608, 190, 4, 3, 44); crate(-186, -606, 60, 44, .08);
  for (const z of [-224, 32]) for (const x of [-1052, 1040]) { box(x, z - 40, x + 12, z + 40, 26, 46, M.wood); for (const s of [-24, 14]) iron(x, z + s, x + 12, z + s + 10, 0, 26, { tint: .5 }); } // buffer stops

  // --- north: station, goods platform, road behind it
  house(-1088, -960, -760, -690, 250, M.tan, { win: 'nsew' });
  wall(-640, -960, -128, -940, 160, M.cream, [[-560, -496, 112, 48], [-290, -190, 128]]); wall(-640, -760, -128, -740, 160, M.cream, [[-562, -462, 128], [-330, -234, 112, 44]]);
  wall(-640, -940, -624, -760, 160, M.cream, [[-898, -782, 128]]); wall(-144, -940, -128, -760, 160, M.cream, [[-898, -782, 128]]); wall(-392, -940, -380, -760, 160, M.cream, [[-938, -836, 128]]);
  box(-640, -960, -128, -740, 160, 176, M.cream, { top: M.trim }); deco(-648, -968, -120, -732, 168, 184, M.trim); deco(-643, -963, -565, -937, 0, 20, M.stone);
  for (const x of [-600, -520, -440, -330, -250, -170]) deco(x - 5, -940, x + 5, -760, 150, 160, M.wood);
  box(-700, -740, -68, -672, 0, 14, M.stone, { top: M.pave }); box(-690, -742, -78, -670, 172, 178, M.metal, { look: LOOK.iron, tint: .8 }); for (let x = -680; x < -80; x += 118) { box(x, -684, x + 8, -676, 14, 172, M.metal, { look: LOOK.iron, tint: .6 }); bar(x, -740, x + 8, -684, 162, 172, { tint: .6 }); } // platform roof
  box(-590, -932, -480, -912, 14 - 14, 40, M.wood); box(-368, -800, -250, -776, 0, 44, M.wood, { top: M.trim }); box(-226, -796, -156, -780, 0, 20, M.wood); // benches and a counter
  for (const [a, b] of [[-992, -896], [-896, -736], [-736, -660]]) box(352, a, 1024, b, 0, 40, M.stone, { top: M.pave }); box(560, -660, 720, -654, 34, 40, M.metal, { look: LOOK.iron, tint: .7 }); // goods platform, and the plate you cross to the wagon by
  ramp(224, -896, 352, -736, 40, 1, M.pave); ramp(1024, -896, 1152, -736, 40, -1, M.pave); stairs(640, -1040, 768, -992, 3, 40 / 3, 'z+', M.trim); stairs(572, -562, 708, -508, 3, 40 / 3, 'z-', M.wood);
  for (const x of [562, 708]) box(x, -562, x + 10, -506, 0, 46, M.wood); // boards at the sides: bots coming down slantwise over the edge turned back again and again
  box(436, -972, 972, -756, 196, 204, M.metal, { look: LOOK.iron, tint: .8 }); for (const x of [448, 640, 832, 960]) for (const z of [-962, -768]) { iron(x - 5, z - 5, x + 5, z + 5, 40, 196, { tint: .6 }); bar(x - 8, z - 8, x + 8, z + 8, 40, 48, { tint: .5 }); } for (const x of [448, 640, 832, 960]) bar(x - 4, -972, x + 4, -756, 186, 196, { tint: .6 });
  crate(560, -880, 64, 40, .1); crate(628, -892, 64, 40, -.08); crate(592, -884, 52, 104, .3); crate(760, -850, 64, 40, .2); crate(900, -930, 64, 40, -.1); crate(900, -930, 48, 104, .4); crate(420, -960, 56, 40, .1); crate(870, -716, 60, 40, .12); crate(480, -700, 56, 40, -.2); barrel(990, -690, 40); barrel(988, -724, 40); logs(700, -950, 120, 3, 3, 40);
  crate(-60, -900, 64, 0, .2); crate(0, -880, 48, 0, -.1); crate(140, -1100, 64, 0, .1); crate(140, -1100, 48, 64, .4); barrel(196, -1120); crate(-900, -1000, 64, 0, -.1); crate(-400, -1120, 64, 0, .15); crate(860, -1120, 64, 0, .1); crate(420, -1060, 60, 0, -.2); awning(-80, -1148, 60, -1060, 150);
  house(300, -540, 412, -390, 170, M.cream, { win: 'nsew', wy: 92 }); // signal cabin

  { const [x, z] = [236, -470]; iron(x - 5, z - 5, x + 5, z + 5, 0, 230, { tint: .6 }); box(x - 12, z - 12, x + 12, z + 12, 0, 12, M.stone); rod(x + 5, z - 58, x + 8, z + 4, 206, 218, { tint: 1.3 }); deco(x + 8, z - 46, x + 8.4, z - 38, 206, 218, M.trim); rod(x - 14, z - 4, x + 14, z + 4, 176, 180, { tint: .5 }); for (let y = 20; y < 170; y += 16) rod(x - 7, z + 5, x + 7, z + 7, y, y + 2, { tint: .5 }); } // semaphore

  // --- footbridge over the yard: the only high crossing
  const [bx0, bx1, by] = [-64, 0, 176], plank = o => ({ look: LOOK.iron, ...o });
  box(bx0, -448, bx1, 320, by - 8, by, M.wood); for (const x of [bx0 - 5, bx1]) iron(x, -448, x + 5, 320, by - 18, by + 2, { tint: .8 });
  stairs(-262, -448, -64, -384, 11, 16, 'x+', M.stone); stairs(0, 256, 198, 320, 11, 16, 'x-', M.stone);
  for (const z of [-416, -100, 156, 288]) for (const x of [bx0 - 3, bx1 - 7]) iron(x, z - 6, x + 10, z + 6, 0, by - 8, { tint: .75 });
  for (const [x, a, b] of [[bx0 - 5, -384, 320], [bx1 + 2, -448, 256]]) { box(x, a, x + 3, b, by + 36, by + 40, M.metal, plank({ tint: .7 })); rod(x, a, x + 3, b, by + 18, by + 21, { tint: .7 }); for (let z = a; z <= b - 3; z += 64) rod(x, z, x + 3, z + 4, by, by + 36, { tint: .7 }); fence(x, a, x + 3, b, by, by + 40); }
  for (const [z, a, b] of [[-451, bx0 - 5, bx1 + 5], [320, bx0 - 5, bx1 + 5]]) { box(a, z, b, z + 3, by + 36, by + 40, M.metal, plank({ tint: .7 })); rod(a, z, b, z + 3, by + 18, by + 21, { tint: .7 }); for (const x of [a, (a + b) / 2, b - 4]) rod(x, z, x + 4, z + 3, by, by + 36, { tint: .7 }); fence(a, z, b, z + 3, by, by + 40); }
  for (const [x0, x1, z] of STEPS) for (const i of [0, 3, 6, 9]) { const x = x0 < 0 ? x0 + i * 18 : x1 - (i + 1) * 18, y = (i + 1) * 16; rod(x + 7, z, x + 11, z + 3, y, y + 41, { tint: .7 }); } // the sloping rails: dress()

  // --- yard
  house(-1180, -330, -1060, 250, 200, M.rose, { win: 'ew' }); house(1060, -480, 1170, 240, 210, M.tan, { win: 'ew' });
  house(-470, 220, -350, 390, 150, M.cream, { win: 'ew', wy: 74 }); // sand house
  crate(-960, 170, 64, 0, .1); crate(-700, 330, 64, 0, -.15); crate(-640, 320, 48, 0, .3); logs(-300, 170, 170, 4, 4); crate(120, 190, 64, 0, .2); logs(420, 230, 200, 4, 3); crate(760, 200, 64, 0, -.1); crate(824, 214, 48, 0, .2); barrel(700, 380); barrel(730, 392); crate(980, 330, 64, 0, .15); crate(980, 330, 44, 64, .5);
  crate(-760, -400, 64, 0, .1); crate(-520, -470, 56, 0, -.1); crate(-330, -340, 56, 0, .2); crate(130, -420, 64, 0, .1); barrel(196, -340); logs(500, -400, 180, 3, 4); crate(820, -420, 64, 0, .2); crate(886, -430, 48, 0, -.2); crate(-540, -96, 56, 0, .1); barrel(440, -110); barrel(470, -84); crate(640, -88, 56, 0, -.15); barrel(-250, -80);

  // --- south: engine shed
  wall(288, 416, 1056, 440, 256, M.tan, [[332, 436, 140], [500, 580, 190, 118], [660, 740, 190, 118], [846, 946, 140]], M.stone);
  wall(288, 904, 1056, 928, 256, M.tan, [[380, 460, 190, 118], [500, 580, 190, 118], [654, 754, 128], [820, 900, 190, 118], [940, 1020, 190, 118]], M.stone);
  wall(288, 440, 312, 904, 256, M.tan, [[462, 640, 204], [704, 882, 204]], M.stone); wall(1032, 440, 1056, 904, 256, M.tan, [[462, 562, 132], [640, 720, 190, 118], [782, 882, 132]], M.stone);
  const strip = (z0, z1) => box(284, z0, 1060, z1, 256, 268, M.metal, { look: LOOK.iron, tint: .8 }); // roof in strips, daylight falls through what is left of the skylights
  strip(412, 512); strip(576, 768); strip(832, 932);
  for (const z of [512, 768]) { for (let x = 284, i = 0; x < 1060; x += 194, i++) { if ((i + z / 256) % 3 < 1) box(x, z, x + 194, z + 64, 258, 266, M.metal, { look: LOOK.iron, tint: .7 }); else for (let k = 0; k < 5; k++) rod(x + k * 38.8, z, x + k * 38.8 + 3, z + 64, 258, 262, { tint: .5 }); } bar(284, z + 30, 1060, z + 34, 257, 261, { tint: .5 }); }
  deco(280, 408, 1064, 416, 246, 276, M.trim); deco(280, 928, 1064, 936, 246, 276, M.trim); deco(280, 416, 288, 928, 246, 276, M.trim); deco(1056, 416, 1064, 928, 246, 276, M.trim);
  for (const x of [448, 640, 832]) { iron(x - 7, 633, x + 7, 647, 0, 240, { tint: .7 }); bar(x - 11, 629, x + 11, 651, 0, 14, { tint: .5 }); bar(x - 5, 440, x + 5, 904, 240, 256, { tint: .6 }); bar(x - 5, 440, x + 5, 904, 206, 214, { tint: .6 }); for (const z of [490, 565, 715, 790, 856]) rod(x - 3, z - 3, x + 3, z + 3, 214, 240, { tint: .6 }, .2); }
  engine(580, 544); flat(396, 800); crate(470, 796, 64, 44, .1); logs(560, 800, 110, 3, 2, 44);
  box(860, 868, 1000, 900, 0, 44, M.wood); box(320, 868, 420, 900, 0, 44, M.wood); crate(980, 610, 64, 0, .1); crate(980, 610, 48, 64, .4); crate(760, 660, 60, 0, .15); crate(930, 740, 56, 0, -.2); barrel(1010, 760); barrel(1008, 728); crate(340, 672, 60, 0, .1); barrel(512, 704); crate(780, 470, 52, 0, .1); barrel(900, 868 - 40);
  for (const z of [544, 800]) { box(1004, z - 40, 1016, z + 40, 26, 46, M.wood); for (const s of [-24, 14]) iron(1004, z + s, 1016, z + s + 10, 0, 26, { tint: .5 }); }
  // The shunting engine: bonnet to the west, cab to the east
  function engine(x, z) {
    under(x, z); iron(x, z - HALF, x + LONG, z + HALF, 40, 46, { tint: .5 }); box(x + 8, z - 27, x + 196, z + 27, 46, 112, M.metal, { tint: 1.05 }); box(x + 196, z - 42, x + 286, z + 42, 46, 146, M.metal, { tint: 1.05 }); iron(x + 188, z - 48, x + 294, z + 48, 146, 152, { tint: .7 });
    rod(x + 5, z - 24, x + 9, z + 24, 52, 102, { tint: .5 }, .22); for (const y of [62, 74, 86]) rod(x + 3.5, z - 21, x + 5.5, z + 21, y, y + 5, { tint: .85 }, .22); for (let k = 0; k < 4; k++) for (const s of [-1, 1]) deco(x + 26 + k * 42, s < 0 ? z - 28 : z + 27, x + 54 + k * 42, s < 0 ? z - 27 : z + 28, 62, 98, M.metal, { look: LOOK.iron, tint: .45 });
    for (const s of [-1, 1]) { deco(x + 212, s < 0 ? z - 43 : z + 42, x + 270, s < 0 ? z - 42 : z + 43, 92, 132, M.glass); rod(x + 8, s < 0 ? z - 44 : z + 42, x + 190, s < 0 ? z - 42 : z + 44, 80, 83, { tint: .6 }, .22); for (const p of [10, 98, 186]) rod(x + p, s < 0 ? z - 44 : z + 42, x + p + 3, s < 0 ? z - 42 : z + 44, 46, 80, { tint: .6 }, .22); }
    deco(x + 195, z - 36, x + 196, z - 28, 116, 134, M.glass); deco(x + 195, z + 28, x + 196, z + 36, 116, 134, M.glass); deco(x + 286, z - 32, x + 287, z + 32, 92, 132, M.glass); round(x + 60, z, 6, 112, 138, M.metal, 8, { look: LOOK.iron, tint: .4 }); round(x + 150, z, 9, 112, 120, M.metal, 8, { look: LOOK.iron, tint: .5 });
    rod(x - 4, z - HALF, x, z + HALF, 24, 42, { tint: 1.1 }, .22); rod(x + LONG, z - HALF, x + LONG + 4, z + HALF, 24, 42, { tint: 1.1 }, .22);
  }

  // --- south-west: workshops, water tower, the lane along the wall
  house(-1000, 448, -480, 736, 230, M.rose, { win: 'nsew', gap: 190 });
  { const [x, z] = TOWER; for (const a of [-58, 58]) for (const b of [-58, 58]) { iron(x + a - 7, z + b - 7, x + a + 7, z + b + 7, 0, 236, { tint: .8 }); box(x + a - 13, z + b - 13, x + a + 13, z + b + 13, 0, 10, M.stone); }
    for (const y of [120, 222]) for (const s of [-58, 58]) { bar(x - 58, z + s - 3, x + 58, z + s + 3, y, y + 9, { tint: .7 }); bar(x + s - 3, z - 58, x + s + 3, z + 58, y, y + 9, { tint: .7 }); }
    box(x - 92, z - 92, x + 92, z + 92, 236, 246, M.wood); round(x, z, 82, 246, 376, M.metal, 18, { look: LOOK.iron, tint: 1.05 }); round(x, z, 9, 0, 236, M.metal, 10, { look: LOOK.iron, tint: .6 }); bar(x + 9, z - 4, x + 130, z + 4, 196, 204, { tint: .6 }); bar(x + 122, z - 5, x + 132, z + 5, 150, 204, { tint: .5 }); }
  open(-40, 800, M.sand, .95); crate(-330, 520, 64, 0, .1); crate(-60, 500, 56, 0, -.2); crate(150, 620, 64, 0, .15); crate(150, 620, 48, 64, -.3); crate(200, 690, 48, 0, .1);
  box(-420, 930, -260, 950, 0, 52, M.stone, { top: M.trim }); box(-420, 950, -400, 1060, 0, 52, M.stone, { top: M.trim }); box(-280, 950, -260, 1060, 0, 52, M.stone, { top: M.trim }); box(-400, 950, -280, 1050, 0, 26, M.sand); // coal long gone, sand blown in
  crate(-900, 860, 64, 0, .1); crate(-836, 850, 56, 0, -.1); crate(-560, 1080, 64, 0, .2); logs(-820, 1100, 180, 3, 3); crate(60, 1090, 64, 0, .1); crate(126, 1100, 48, 0, -.2); barrel(20, 960); crate(480, 1100, 64, 0, -.1); crate(560, 970, 48, 0, .1); crate(880, 1080, 64, 0, .15); crate(880, 1080, 48, 64, -.2); barrel(820, 950); barrel(850, 958);

  // --- the two end yards
  box20(1240, 620, 200, 0); box20(-1440, 480, 180, 0); crate(-1230, 560, 64, 0, .2); crate(-1290, -200, 64, 0, .1); crate(1240, -640, 64, 0, -.1); crate(1250, 340, 64, 0, .2); crate(1300, 350, 44, 0, -.1); crate(1440, -420, 64, 0, .3); awning(-1530, -40, -1410, 120, 140); awning(1410, -60, 1530, 100, 140);
  crate(1180, 1040, 64, 0, .1); crate(1204, 526, 64, 0, .08); crate(1204, 526, 48, 64, -.2); crate(1240, -1080, 64, 0, .1); barrel(1210, -1000); logs(1190, 800, 150, 3, 3);
  for (const [x, z] of palms) { round(x, z, 7, 0, 200, M.wood, 8); round(x, z, 34, 0, 14, M.stone, 12, { top: M.sand }); }
  return B;
}

// Round things that lie on their side, and the roof of the tower: drawn only, on top of plain brushes.
function dress({ m, LAYER }) {
  const wheel = (x, z, s) => { // s: which way its face looks
    const R = 14, y0 = 6, cy = y0 + R, L = [.16, .13, .1], n = 12, at = (r, d, nz, i) => { const a = i / n * 6.2832, c = Math.cos(a), q = Math.sin(a); return m.vert(x + c * r, cy + q * r, z + d * s, nz ? 0 : c, nz ? 0 : q, nz ? s : 0, c * r / 60, q * r / 60, LAYER.iron, L, nz ? .55 : .8); };
    const ring = (r0, d0, r1, d1, nz) => { for (let i = 0; i < n; i++) { const a = at(r0, d0, nz, i), b = at(r0, d0, nz, i + 1), c = at(r1, d1, nz, i), d = at(r1, d1, nz, i + 1); if (s > 0) m.idx.push(a, b, c, ...(r1 ? [b, d, c] : [])); else m.idx.push(a, c, b, ...(r1 ? [b, c, d] : [])); } };
    ring(R, 3, 10.5, 3, 1); ring(10.5, 1.4, 0, 1.4, 1); ring(R, -3, R, 3, 0);
  };
  for (const [x0, z0, x1, z1, y0, y1, tint, l] of thin) m.box(x0, z0, x1, z1, y0, y1, LAYER.iron, 128, [l, l * .97, l * .92], tint);
  for (const [x, z] of wheels) for (const s of [-1, 1]) wheel(x, z + s * 21, s);
  for (const [x0, x1, z] of STEPS) for (const [h, t] of [[38, 4], [20, 2.5]]) { // a bar along a flight of steps, up to where the level rail begins
    const up = x0 < 0, [a, A, b, B] = up ? [x0 + 8, 16 + h, x1, 176 + h] : [x0, 176 + h, x1 - 8, 16 + h], l = Math.hypot(b - a, B - A), nx = (A - B) / l, ny = (b - a) / l;
    const face = (p, n) => { const q = p.map(([x, y, z], i) => m.vert(x, y, z, ...n, (i & 1) * l / 128, i > 1 ? .04 : 0, LAYER.iron, [.3, .3, .3], .7)); m.idx.push(q[0], q[1], q[2], q[2], q[1], q[3]); };
    face([[a, A, z + 3], [b, B, z + 3], [a, A + t, z + 3], [b, B + t, z + 3]], [0, 0, 1]); face([[b, B, z], [a, A, z], [b, B + t, z], [a, A + t, z]], [0, 0, -1]);
    face([[a, A + t, z + 3], [b, B + t, z + 3], [a, A + t, z], [b, B + t, z]], [nx, ny, 0]); face([[a, A, z], [b, B, z], [a, A, z + 3], [b, B, z + 3]], [-nx, -ny, 0]);
  }
  const [x, z] = TOWER, sky = [.42, .46, .5]; m.lathe(x, z, [[80, 371], [90, 371], [90, 376], [46, 402], [6, 418], [6, 426], [0, 428]], 18, LAYER.iron, 128, sky, .85); for (const y of [262, 304, 346]) m.lathe(x, z, [[82, y - 3], [83.4, y - 3], [83.4, y + 3], [82, y + 3]], 18, LAYER.iron, 128, sky, .6);
}

// loose things to knock about, see sim/placement.js
const places = [
  // station: luggage nobody came back for, the counter, the platform
  ['carton', -570, -924, .1], ['bottle', -534, -920, 0, { tint: 1 }], ['stool', -404, -902, .4], ['crate', -412, -774, .1], ['carton', -413, -774, .3, { up: 18.04 }], ['jar', -344, -788, .4], ['bottle', -322, -786, 0, { tint: 2 }], ['can', -300, -790, 1, { tint: 0 }], ['stool', -310, -826, .8],
  ['pot', -160, -924, .3], ['bucket', -372, -922, 1.1], ['plank', -612, -780, W, { lean: .24 }], ['crate', -660, -718, .15], ['carton', -660, -696, -.2], ['tyre', -96, -716, .4], ['bottle', -604, -726, 0, { tint: 0 }],
  // goods platform: a row of targets on the sleepers, sacks of fruit gone astray
  ['bottle', 716, -950, 0, { from: 120, tint: 1 }], ['can', 742, -952, .4, { from: 120, tint: 2 }], ['bottle', 768, -948, 1, { from: 120, tint: 0 }], ['can', 794, -951, 2, { from: 120, tint: 1 }], ['tray', 512, -936, .06], ['tray', 536, -937, -.04], ['pot', 850, -956, 1.2], ['jar', 866, -960, .3], ['carton', 940, -880, .2], ['carton', 952, -896, -.3], ['crate', 384, -684, .12], ['bucket', 1004, -880, .7], ['stool', 380, -940, .4],
  // yard
  ['plank', 288, -450, E, { lean: .24 }], ['tyre', 424, -420, .3], ['tyre', 424.5, -421, 1.4, { up: 7.44 }], ['can', 424, -444, .2, { tint: 0 }], ['bucket', -340, 300, .2], ['plank', -336.5, 340, W, { lean: .24 }], ['plank', -336, 352, W, { lean: .26 }], ['crate', -500, 300, .2], ['bottle', -500, 300, 0, { up: 18.04, tint: 2 }], ['can', 470, 250, .3, { tint: 1 }], ['bottle', 540, 262, 0, { tint: 0 }], ['bottle', 560, 256, 0, { tint: 2 }], ['carton', 812, 250, .3], ['tyre', 960, -270, .6], ['bucket', -90, 176, .4],
  // engine shed: benches, spare parts
  ['jar', 334, 884, .3], ['can', 352, 880, 0, { tint: 1 }], ['can', 361, 884, 1, { tint: 2 }], ['bottle', 384, 878, 0, { tint: 0 }], ['bucket', 406, 884, .5], ['bottle', 872, 884, 1, { tint: 1 }], ['can', 890, 880, .4, { tint: 0 }], ['jar', 912, 888, 2, { tint: 1 }], ['can', 940, 882, 2, { tint: 2 }], ['pot', 976, 884, .6], ['stool', 890, 846, .3], ['tyre', 1012, 460, .2], ['tyre', 1011, 459, 1.3, { up: 7.44 }], ['tyre', 1012, 461, 2.2, { up: 14.88 }], ['plank', 1018.5, 600, E, { lean: .24 }], ['plank', 1018, 612, E, { lean: .26 }], ['crate', 480, 460, .1], ['carton', 700, 462, .2], ['carton', 720, 460, -.2], ['bucket', 460, 612, 1], ['bottle', 500, 806, 0, { up: 0, from: 60, tint: 1 }],
  // south lane and the end yards
  ['stool', -368, 1000, .3, { from: 60 }], ['pot', -330, 1020, 1], ['bucket', -440, 1090, .4], ['tyre', -120, 720, .2], ['carton', 100, 1050, .1], ['crate', 520, 1118, -.1], ['plank', 700, 1138.7, S, { lean: .24 }], ['carton', 920, 1040, .3],
  ['stool', -1508, 18, .3], ['stool', -1474, 62, 1.1], ['jar', -1518, 92, .4], ['bottle', -1510, 52, 0, { tint: 0 }], ['carton', -1250, 640, .2], ['stool', 1504, 20, .2], ['stool', 1478, 66, 1.4], ['jar', 1518, 88, .4], ['bucket', 1516, -20, .9], ['tyre', 1226, 700, .4], ['tyre', 1226.5, 701, 1.9, { up: 7.44 }],
  ...heap(512, -936, .06, 9, 0), ...heap(536, -937, -.04, 7, 1),
];

const poi = [[-32, 0, -96, 3, 0], [608, 0, -160, 2, 1], [-700, 0, -96, 2, 1], [672, 40, -800, 3, 0], [416, 40, -800, 2, 1], [672, 0, 672, 3, 0], [352, 0, 608, 2, 1], [-288, 0, -864, 2, 0], [96, 0, -800, 2, 1], [160, 0, 352, 2, 1], [736, 0, 992, 2, 0], [-200, 0, 850, 2, 1], [-900, 0, 1000, 1, 1], [-700, 0, -420, 2, 1], [1056, 0, 352, 1, 1]];

// Bots in bomb defusal, see squad.js. The fifth number is the height of the floor: site A lies on the platform
const plan = {
  sites: [
    { rally: [[-200, -864, 352, -800], [-32, -800, 352, -800], [-96, -1056, 352, -900], [32, -736, 352, -760], [96, -864, 352, -800]],
      plant: [[740, -790, NaN, NaN, 40], [690, -740, NaN, NaN, 40], [500, -820, NaN, NaN, 40]],
      hold: [[992, -800, 352, -800, 40], [672, -672, 352, -780, 40], [544, -672, 352, -760, 40], [800, -1120, 420, -1060], [800, -736, 352, -780, 40]],
      guard: [[544, -672, 1024, -810, 40], [480, -864, 1024, -810, 40], [672, -1056, 1100, -1000], [416, -736, 1024, -800, 40], [736, -736, 1056, -810, 40]],
      stage: [[1220, -760, 1024, -810], [1190, -930, 1024, -830], [1250, -600, 1024, -800], [1120, -600, 1024, -780]] },
    { rally: [[96, 480, 300, 560], [32, 608, 300, 560], [150, 352, 384, 428], [-90, 540, 300, 560], [32, 544, 300, 560]],
      plant: [[740, 740], [840, 640], [680, 620]],
      hold: [[1100, 820, 312, 790], [864, 736, 312, 780], [928, 608, 312, 560], [672, 870, 312, 790], [864, 480, 384, 440]],
      guard: [[672, 608, 1040, 512], [736, 870, 1040, 830], [608, 480, 1040, 510], [600, 736, 1040, 830], [416, 608, 1040, 830]],
      stage: [[1180, 480, 1040, 520], [1120, 620, 1040, 520], [1200, 760, 1040, 830], [1130, 940, 1040, 830]] },
  ],
  mid: [[992, -96, -32, -96], [1056, 352, 100, 300]],
  safe: [[0, -96], [-600, -420], [-900, 900], [1430, -30], [1430, -1050], [0, 1000], [-32, -1040]],
};

function skyline({ L, LAYER, m, ring, minaret, dome, plain }) {
  ring({ seed: 41, free: (x, z) => z > 900 || x < -2400 && z > -600 }); // the town lies north and east, the desert south and west
  for (const [x, z, r, h] of [[-3400, 4200, 900, 820], [-1200, 5200, 1300, 640], [1900, 4700, 800, 900], [4300, 4300, 1200, 700], [-5200, 1500, 1100, 860], [-6000, 3300, 1500, 700]]) m.lathe(x, z, [[r * 1.9, -30], [r * 1.35, h * .3], [r * 1.12, h * .42], [r * 1.05, h * .7], [r * .98, h * .74], [r * .93, h], [0, h + 30]], 13, LAYER.sand, 700, L, .8, x); // table mountains
 minaret(-2850, -700, 1100, 60, LAYER.cream); minaret(1700, -2700, 1180, 62, LAYER.tan); minaret(3100, -500, 1050, 58, LAYER.cream);
  plain([[-9000, -9000, 9000, -1340], [-9000, 1340, 9000, 9000], [-9000, -1340, -1720, 1340], [1720, -1340, 9000, 1340]]);
}

export default {
  bounds, lamps, palms, places, poi, plan, build, dress, skyline,
  sites: [{ name: 'A', x0: 460, z0: -970, x1: 860, z1: -680, y: 40 }, { name: 'B', x0: 640, z0: 600, x1: 980, z1: 860 }],
  spawns: [{ x0: -1536, z0: -500, x1: -1180, z1: 620 }, { x0: 1180, z0: -620, x1: 1536, z1: 560 }],
  shafts: [[284, 512], [672, 512], [866, 512], [478, 768], [672, 768]].map(([x, z]) => [[x, 262, z], [194, 0, 0], [0, 0, 64]]), // the skylights without a sheet over them
  ways: [[-1300, -420, -700, -470, 'ruts'], [-1200, 380, -520, 400, 'path'], [-960, 900, -300, 880, 'path'], [1090, 420, 1420, 300, 'path'], [200, -340, 760, -330, 'path'], [1100, -540, 1450, -200, 'path']],
  indoor: [{ x0: 288, z0: 416, x1: 1056, z1: 928 }, { x0: -640, z0: -960, x1: -128, z1: -740 }],
  shots: [[-1040, 170, 330, -700, 130, 300, 100, 90, 0], [900, 200, -420, 500, 170, -440, -60, 90, -100], [300, 120, 672, 420, 110, 672, 1000, 50, 672], [-900, 170, -1050, -560, 150, -1050, 500, 60, -860]],
  open: [200, 0, 330],
};
