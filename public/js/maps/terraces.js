// Terraces: a village on a hillside in late light. Three levels run west to east, each one a lane: the chapel terrace in the north, the
// main street in the middle, the mill lane in the south. Rows of houses stand on the steps between them; stairs lead through the gaps.
import { MAT as M, HAIR, builders } from '../map.js';
import { heap, WALL } from '../sim/placement.js';

const { N, S, E, W } = WALL, U = 144, H = 72; // the upper terrace and the main street above the mill lane, which lies at 0

const bounds = { x: 1536, z: 1152 }, tiers = [0, H, U];
const lamps = [[0, 148, 850], [240, 148, 850], [240, 148, 1050], [0, 148, 1050], [-140, 108, 654], [0, 186, -266], [0, 186, 134]];
// trees: what is seen here, the trunk that stops people is built below
const trees = [
  ['olive', -700, U + 40, -1010, 1.05], ['olive', -640, U + 40, -930, .95], ['olive', -1300, U + 14, -880, 1.1], ['olive', 150, U + 14, -1070, 1], ['cypress', 975, U, -1120, 1], ['cypress', 975, U, -905, .92], ['cypress', 1250, U, -610, 1],
  ['olive', -600, H + 34, -70, 1.15], ['olive', 760, H + 34, -40, 1.1], ['cypress', -1040, H, -320, .95], ['cypress', 1040, H, 205, .9], ['olive', 1490, H + 14, -300, 1], ['cypress', -1500, H, 60, 1],
  ['olive', -900, 40, 860, 1.1], ['olive', -800, 40, 960, 1], ['olive', -1400, 14, 760, 1.15], ['olive', 1010, 14, 1040, 1.1], ['cypress', 430, 0, 1110, .95], ['olive', 1380, 14, 880, 1.05], ['cypress', -1110, 0, 590, .9],
];
// and far away, only as shapes: cypresses up the hill, olive groves down in the valley, the ridges beyond it
for (let i = 0; i < 46; i++) trees.push(['spire', -3300 + i * 151 + (i * 97 % 80), 200 + i % 6 * 135, -1400 - i % 6 * 330, 1 + (i % 4) * .22]);
for (let i = 0; i < 24; i++) { const k = i & 1 ? 1 : -1, s = i % 4; trees.push([i % 3 ? 'spire' : 'grove', k * (1900 + s * 420), 90 + s * 130, 480 - s * 260 - i * 53, 1.1]); }
for (let i = 0; i < 13; i++) trees.push(['bush', -1080 + i * 182 + (i * 41 % 60), -66, 1290 + (i * 67 % 170), .95 + (i % 3) * .12]); // the nearest row still has leaves
for (let i = 0; i < 130; i++) { const s = i % 5, x = -3300 + i * 51 + (i * 41 % 50); if (s || Math.abs(x) > 1250) trees.push([i % 17 ? 'grove' : 'spire', x, -60 - s * 95, 1300 + s * 340 + (i * 31 % 200), .8 + (i % 3) * .2]); }
for (const [x, z, w, h] of [[-5200, 9000, 3000, 1000], [-1200, 9800, 3600, 780], [3300, 9200, 3200, 1150], [7600, 7600, 2800, 900], [-8800, 6400, 2600, 850]]) trees.push(['ridge', x, -480, z, w, h]);

function build() {
  const { B, box, deco, crate, round, barrel, ramp, stairs, house, awning, gate, floor, unseen, fence, gable } = builders(), X = bounds.x, Z = bounds.z;
  const trunk = (x, z, y) => { round(x, z, 9, y, y + 46, M.wood, 8); unseen(x - 10, z - 10, x + 10, z + 10, y + 46, y + 110, M.wood); }; // of a cypress: above the foot its wood would show between the leaves
  // A door for show in a wall. side: the wall's outward side, at: its middle along the wall, w: the wall's plane
  const door = (side, at, w, y, wide = 26, tall = 98) => {
    const put = (a, b, y0, y1, d, m, o) => side === 'n' ? deco(a, w - d, b, w + 1, y0, y1, m, o) : side === 's' ? deco(a, w - 1, b, w + d, y0, y1, m, o) : side === 'w' ? deco(w - d, a, w + 1, b, y0, y1, m, o) : deco(w - 1, a, w + d, b, y0, y1, m, o);
    put(at - wide, at + wide, y + 5, y + tall, 3.6, M.wood, { tint: wide > 30 ? 1 : [1, 1.4, .85, 1.6][Math.abs(Math.round(at + w)) >> 4 & 3] }); // some are painted, see PAINT in render.js
    put(at - wide - 9, at - wide, y, y + tall + 9, 7, M.trim); put(at + wide, at + wide + 9, y, y + tall + 9, 7, M.trim); put(at - wide, at + wide, y + tall, y + tall + 9, 7, M.trim); put(at - wide - 14, at + wide + 14, y, y + 5, 15, M.stone);
  };
  // A house with a pitched roof (rise) or a flat one. foot: top of its stone foot, y: ground its windows look out on
  // doors: [side, n] behind the nth window of that side. low: the ground in the south, where that is another one
  const home = (x0, z0, x1, z1, h, mat, { rise = 0, axis = x1 - x0 > z1 - z0 ? 'x' : 'z', y = 0, low = y, foot = y + 20, win = 'nsew', doors = [] } = {}) => {
    house(x0, z0, x1, z1, h, mat, { win, wy: y + Math.min(92, h - y - 124), plinth: foot, beam: 150 }); if (rise) gable(x0, z0, x1, z1, h + 8, rise, axis, mat); // windows end below the beams
    for (const [side, k] of doors) { const ns = side === 'n' || side === 's', a = ns ? x0 : z0, b = ns ? x1 : z1, n = Math.max(1, Math.floor((b - a) / 190)); door(side, n > 1 ? a + (b - a) * k / n : a + (b - a) * .2, side === 'n' ? z0 : side === 's' ? z1 : side === 'w' ? x0 : x1, side === 's' ? low : y); }
  };
  // A closed window on a wall in the x plane
  const shutters = (side, at, w, y) => { const put = (a, b, y0, y1, d, m) => side === 'w' ? deco(w - d, a, w + 1, b, y0, y1, m) : deco(w - 1, a, w + d, b, y0, y1, m); put(at - 26, at + 26, y, y + 62, 3, M.wood); put(at - 34, at - 26, y - 6, y + 68, 5, M.trim); put(at + 26, at + 34, y - 6, y + 68, 5, M.trim); put(at - 38, at + 38, y - 12, y - 2, 9, M.trim); put(at - 34, at + 34, y + 62, y + 70, 5, M.trim); };
  const parapet = (x0, z0, x1, z1, y, h = 38) => { box(x0, z0, x1, z1, y, y + h, M.stone, { top: M.trim }); if (h > 40) deco(x0 - 2, z0 - 2, x1 + 2, z1 + 2, y + h - 5, y + h + HAIR, M.trim); };
  const bed = (x, z, r, y, h) => round(x, z, r, y, y + h, M.stone, 12, { top: M.sand }); // a tree in its ring of stones

  // --- ground: the mill lane, the street, the chapel terrace
  floor(-X - 64, 240, -1088, Z + 64, M.sand); floor(-1088, 240, 1088, Z + 64, M.pave); floor(1088, 240, X + 64, Z + 64, M.sand);
  const terrace = (x0, z0, x1, z1, y, top) => box(x0, z0, x1, z1, 0, y, M.stone, { top });
  terrace(-X - 64, -640, -1088, 288, H, M.sand); terrace(-1088, -640, 1088, 240, H, M.pave); terrace(1088, -640, X + 64, 240, H, M.sand); terrace(1424, 240, X + 64, 480, H, M.sand);
  terrace(-X - 64, -Z - 64, -1232, -592, U, M.sand); terrace(-1232, -Z - 64, -1088, -352, U, M.sand); terrace(-1088, -Z - 64, 1088, -640, U, M.pave); terrace(1088, -Z - 64, 1232, -352, U, M.pave); terrace(1232, -Z - 64, X + 64, -520, U, M.pave); terrace(1400, -520, X + 64, -352, U, M.pave);

  // --- between the levels
  ramp(-1456, -592, -1232, -352, H, 1, M.pave, { base: H }); stairs(1232, -520, 1400, -352, 6, 12, 'z-', M.stone, H); // yards up
  stairs(-1400, 288, -1200, 444, 6, 12, 'z-', M.stone); ramp(1200, 240, 1424, 480, H, 1, M.pave); // yards down
  terrace(-640, -640, -480, -520, U, M.pave); stairs(-640, -520, -480, -352, 6, 12, 'z-', M.stone, H);
  terrace(240, -640, 464, -520, U, M.pave); terrace(352, -520, 464, -352, U, M.pave); stairs(240, -520, 352, -352, 6, 12, 'z-', M.stone, H); parapet(352, -366, 464, -352, U); parapet(352, -520, 366, -366, U);
  terrace(860, -640, 990, -520, U, M.pave); stairs(860, -520, 990, -352, 6, 12, 'z-', M.stone, H);
  terrace(-336, 240, -176, 360, H, M.pave); stairs(-336, 360, -176, 528, 6, 12, 'z-', M.stone);
  terrace(480, 240, 640, 360, H, M.pave); stairs(480, 360, 640, 528, 6, 12, 'z-', M.stone);
  // walls along the edges
  parapet(-X, -606, -1456, -592, U); parapet(-1456, -606, -1232, -592, U); parapet(-1232, -366, -1088, -352, U); parapet(1088, -366, 1232, -352, U); parapet(1400, -366, X, -352, U); parapet(1400, -520, 1414, -366, U);
  parapet(-X, 274, -1400, 288, H); parapet(-1200, 274, -1088, 288, H); parapet(1130, 226, 1424, 240, H); parapet(1424, 466, X, 480, H);

  // --- round the village. So deep that their backs, which nobody sees, are left out of the picture
  const BACK = 266;
  home(-X, -Z - BACK, -900, -Z, U + 230, M.cream, { y: U, win: 's', rise: 60 }); home(-900, -Z - BACK, -260, -Z, U + 190, M.rose, { y: U, win: 's' }); home(-260, -Z - BACK, 420, -Z, U + 250, M.tan, { y: U, win: 's', rise: 64 }); home(420, -Z - BACK, 1010, -Z, U + 200, M.cream, { y: U, win: 's' }); box(1010, -Z - BACK, X, -Z, 0, U + 190, M.tan);
  home(-X - BACK, -Z, -X, -560, U + 210, M.tan, { y: U, win: 'e', rise: 50 }); home(-X - BACK, -560, -X, 60, U + 160, M.cream, { y: H, win: 'e' }); home(-X - BACK, 60, -X, 520, 300, M.rose, { y: H, win: 'e', rise: 50 }); home(-X - BACK, 520, -X, Z, 250, M.cream, { win: 'e' });
  home(X, -Z, X + BACK, -600, U + 180, M.rose, { y: U, win: 'w' }); home(X, -600, X + BACK, -60, U + 200, M.cream, { y: H, win: 'w', rise: 54 }); home(X, -60, X + BACK, 560, 290, M.tan, { y: H, win: 'w' }); home(X, 560, X + BACK, Z, 260, M.cream, { win: 'w', rise: 50 });
  home(-X, Z, -1088, Z + BACK, 250, M.tan, { win: 'n', rise: 56 }); home(1120, Z, X, Z + BACK, 240, M.rose, { win: 'n', rise: 56 });
  // the south is open: a wall to lean on, and the valley
  for (const [a, b] of [[-1088, -620], [-420, -160], [400, 1120]]) { parapet(a, Z - 16, b, Z, 0, 42); fence(a, Z - 16, b, Z + 60); }

  // --- houses on the step between chapel terrace and street
  const north = { y: U, low: H, foot: U + 18, win: 'nse' }, south = { y: H, low: 0, foot: H + 18, win: 'nse' };
  home(-1088, -640, -640, -344, U + 180, M.cream, { ...north, rise: 62, doors: [['n', 1], ['s', 1]] }); home(-480, -640, -120, -344, U + 210, M.tan, { ...north, win: 'nsw' }); home(-120, -640, 240, -344, U + 170, M.rose, { ...north, rise: 58, doors: [['n', 1], ['s', 1]] });
  home(464, -640, 860, -344, U + 180, M.tan, { ...north, win: 'nsw', rise: 60, doors: [['n', 1], ['s', 1]] }); home(990, -640, 1088, -344, U + 230, M.cream, { ...north, win: '', rise: 40, axis: 'z' }); shutters('w', -500, -1088, U + 70);
  // --- houses on the step between street and mill lane
  home(-1088, 240, -690, 536, H + 170, M.rose, { ...south, win: 'ns', rise: 58, doors: [['n', 1], ['s', 1]] }); home(-690, 240, -336, 536, H + 200, M.tan, { ...south });
  home(-176, 240, 200, 536, H + 180, M.cream, { ...south, win: 'nsw', rise: 60, doors: [['n', 1]] }); home(200, 240, 480, 536, H + 160, M.rose, { ...south, doors: [['s', 1]] }); home(640, 240, 1088, 536, H + 180, M.tan, { ...south, rise: 64, doors: [['n', 1], ['s', 1]] });

  // --- the street
  home(-1130, -352, -1070, 20, H + 170, M.tan, { y: H, win: 'w' }); home(1070, -200, 1130, 240, H + 180, M.rose, { y: H, win: 'e' }); // nobody sees from one yard into the other
  gate(-70, 70, -352, -60, -330, -202, H + 136, H + 226, M.cream); gate(-70, 70, -60, 240, 70, 198, H + 136, H + 226, M.cream);
  home(-84, -190, 84, 56, H + 286, M.rose, { y: H, win: '', rise: 52, axis: 'x', doors: [['w', 1], ['e', 1]] }); for (const [side, w] of [['w', -84], ['e', 84]]) shutters(side, -30, w, H + 172); // the gatehouse between the two arches
  for (const [x, z] of [[-600, -70], [760, -40]]) { bed(x, z, 46, H, 34); round(x, z, 8, H + 34, H + 34 + 62, M.wood, 8); }
  crate(-840, -200, 64, H, .15); crate(-776, -190, 48, H, -.2); crate(-900, 130, 64, H, .3); crate(-900, 130, 48, H + 64, 0); parapet(-760, 90, -600, 106, H); parapet(-616, 106, -600, 180, H); crate(-300, -110, 64, H, .1); crate(-240, -96, 48, H, -.3); crate(-292, -112, 44, H + 64, .4); barrel(-440, 200, H); barrel(-408, 206, H);
  awning(-380, -330, -260, -240, H + 128); crate(-120, 40, 56, H, .1);
  crate(130, -20, 64, H, .1); crate(190, 0, 48, H, -.2); parapet(400, 20, 560, 36, H); parapet(400, -60, 416, 20, H); crate(620, -260, 64, H, .2); crate(300, 180, 56, H, .2); crate(940, 100, 64, H, .1); crate(1000, 60, 48, H, .4); crate(1010, -250, 64, H, -.1); crate(1010, -250, 48, H + 64, .3); awning(690, 130, 830, 228, H + 128); barrel(700, 90, H);
  // --- chapel terrace, west to east
  gate(-900, -852, -Z, -640, -840, -712, U + 132, U + 210, M.tan);
  box(-790, -1070, -550, -880, U, U + 40, M.stone, { top: M.sand }); for (const [x, z] of [[-700, -1010], [-640, -930]]) round(x, z, 8, U + 40, U + 100, M.wood, 8);
  home(-330, -970, -40, -770, U + 165, M.cream, { y: U, foot: U + 18, win: 'nsw', rise: 56, doors: [['s', 1]] }); door('e', -860, -40, U);
  crate(-935, -1117, 64, U, .04); crate(-1000, -700, 64, U, .3); crate(-440, -1100, 64, U, -.1); crate(-440, -1100, 44, U + 64, .4); crate(-470, -720, 56, U, .2); barrel(-420, -700, U); bed(150, -1070, 34, U, 14); round(150, -1070, 8, U + 14, U + 74, M.wood, 8);
  parapet(120, -900, 136, -720, U); crate(230, -1000, 64, U, .1); crate(190, -700, 56, U, -.2); crate(458, -1112, 64, U, .06); crate(440, -800, 64, U, .1);
  gate(500, 544, -Z, -760, -1010, -882, U + 132, U + 200, M.rose); deco(495, -772, 549, -757, U + 182, U + 208 + HAIR, M.trim);
  // the square: fountain, chapel with its bell tower
  round(790, -900, 56, U, U + 14, M.trim, 16); round(790, -900, 48, U + 14, U + 40, M.stone, 16); round(790, -900, 11, U + 40, U + 92, M.trim, 10); round(790, -900, 24, U + 92, U + 100, M.stone, 12);
  box(1010, -Z, 1300, -900, 0, U + 210, M.cream, { top: M.trim }); deco(1005, -Z, 1305, -895, U + 188, U + 218, M.trim); deco(1007, -Z, 1303, -897, U, U + 24, M.stone); gable(1010, -Z, 1300, -900, U + 218, 92, 'x', M.cream, 10); door('w', -1026, 1010, U, 38, 124); door('s', 1080, -900, U, 26, 100);
  round(1009, -1026, 24, U + 164, U + 190, M.trim, 16, { solid: false });
  box(1210, -990, 1308, -892, 0, U + 330, M.cream, { top: M.trim }); deco(1204, -996, 1314, -886, U + 196, U + 208, M.trim); deco(1204, -996, 1314, -886, U + 318, U + 340, M.trim); deco(1206, -994, 1312, -888, U, U + 24, M.stone); gable(1210, -990, 1308, -892, U + 340, 44, 'x', M.cream, 8);
  for (const [a, b, c, d] of [[1236, -893, 1282, -890], [1307, -964, 1310, -918], [1208, -964, 1211, -918]]) deco(a, b, c, d, U + 232, U + 304, M.wood); // louvres of the bell loft
  home(1300, -Z, X, -800, U + 180, M.tan, { y: U, foot: U + 18, win: '', rise: 56 }); door('s', 1400, -800, U);
  crate(626, -1114, 64, U, .06); crate(690, -1122, 48, U, -.1); crate(600, -720, 64, U, .15); crate(930, -740, 64, U, .1); crate(930, -740, 44, U + 64, -.3); parapet(1120, -790, 1136, -680, U);
  for (const [x, z] of [[975, -1120], [975, -905], [1250, -610]]) trunk(x, z, U);
  crate(1460, -640, 64, U, .1); bed(-1300, -880, 34, U, 14); round(-1300, -880, 8, U + 14, U + 78, M.wood, 8); crate(-1440, -1040, 64, U, .2); crate(-1160, -560, 56, U, .1);

  // --- mill lane, west to east
  for (const [x, z] of [[-900, 860], [-800, 960]]) round(x, z, 8, 40, 100, M.wood, 8); box(-980, 770, -730, 1040, 0, 40, M.stone, { top: M.sand });
  home(-620, 900, -420, Z, 190, M.cream, { win: 'nw', rise: 50 }); door('e', 1000, -420, 0);
  crate(-1040, 640, 64, 0, .1); crate(-700, 598, 64, 0, -.2); crate(-636, 610, 48, 0, .2); crate(-440, 800, 64, 0, .3); crate(-250, 900, 64, 0, .1); crate(-250, 900, 48, 64, -.2); barrel(-190, 790); barrel(-200, 1100); awning(-590, 560, -470, 640, 128);
  gate(-160, -120, 536, 760, 590, 718, 132, 200, M.stone);
  // the mill: thick walls, three doors, two stones, windows over the valley
  const T = 196, wall = (x0, z0, x1, z1, y0 = 0, y1 = T) => box(x0, z0, x1, z1, y0, y1, M.stone);
  wall(-160, 760, -128, 880); wall(-160, 1008, -128, Z); wall(-160, 880, -128, 1008, 124); wall(368, 760, 400, 900); wall(368, 1028, 400, Z); wall(368, 900, 400, 1028, 124);
  wall(-128, 760, 60, 792); wall(180, 760, 368, 792); wall(60, 760, 180, 792, 124);
  wall(-128, Z - 32, 368, Z, 0, 42); wall(-128, Z - 32, 368, Z, 120, T); for (const [a, b] of [[-128, -80], [60, 180], [320, 368]]) wall(a, Z - 32, b, Z, 42, 120); fence(-128, Z - 30, 368, Z + 60, 42);
  for (const [a, b, c, d] of [[-164, 868, -124, 880], [-164, 1008, -124, 1020], [364, 888, 404, 900], [364, 1028, 404, 1040]]) deco(a, b + (d === 880 || d === 900 ? 0 : -HAIR), c, d + (d === 880 || d === 900 ? HAIR : 0), 0, 124, M.wood);
  deco(-164, 868, -124, 1020, 124 - HAIR, 138, M.wood); deco(364, 888, 404, 1040, 124 - HAIR, 138, M.wood); deco(48, 756, 60 + HAIR, 796, 0, 124, M.wood); deco(180 - HAIR, 756, 192, 796, 0, 124, M.wood); deco(48, 756, 192, 796, 124 - HAIR, 138, M.wood);
  for (const [a, b] of [[-80, 60], [180, 320]]) deco(a - 8, Z - 38, b + 8, Z + 6, 40, 42 + HAIR, M.trim);
  box(-160, 760, 400, Z, T, T + 16, M.wood); gable(-160, 760, 400, Z, T + 16, 78, 'x', M.stone, 12);
  for (const x of [-60, 60, 180, 300]) deco(x - 7, 792, x + 7, Z - 32, T - 16, T, M.wood); for (const x of [0, 240]) for (const z of [900, 1040]) { box(x - 9, z - 9, x + 9, z + 9, 0, T - 16, M.wood); }
  for (const z of [900, 1040]) deco(-128, z - 8, 368, z + 8, T - 30, T - 16, M.wood);
  round(120, 970, 58, 0, 30, M.stone, 16); round(120, 970, 10, 30, 166, M.wood, 10); deco(120, 966, 178, 974, 50, 58, M.wood); deco(146, 949, 156, 991, 32, 74, M.stone); // the press: bed, shaft, runner
  round(-100, 820, 24, 0, 40, M.wood, 12); round(-60, 1000, 20, 0, 34, M.wood, 12); crate(320, 830, 56, 0, .1); crate(312, 1090, 48, 0, .3); box(-120, 1076, -30, 1110, 0, 40, M.wood);
  // B: the yard behind the mill and the washing place
  crate(520, 700, 64, 0, .2); crate(470, 960, 64, 0, -.1); crate(470, 960, 44, 64, .3); box(596, 700, 620, 870, 0, 150, M.stone, { top: M.trim }); deco(592, 696, 624, 874, 142, 156, M.trim); crate(900, 640, 64, 0, .1); crate(800, 830, 64, 0, .3);
  for (const x of [610, 740, 870]) box(x - 6, 1000, x + 6, 1012, 0, 128, M.wood); box(598, 994, 882, 1018, 128, 142, M.wood); for (const x of [610, 740, 870]) box(x - 6, 1123, x + 6, 1135, 0, 128, M.wood); box(598, 1117, 882, 1141, 128, 142, M.wood); gable(598, 994, 882, 1141, 142, 40, 'x', M.wood, 10);
  for (const [a, b] of [[624, 730], [750, 856]]) { box(a, 1030, b, 1076, 0, 30, M.stone); deco(a - 3, 1027, b + 3, 1035, 24, 33, M.trim); deco(a - 3, 1071, b + 3, 1079, 24, 33, M.trim); deco(a - 3, 1035, a + 5, 1071, 24, 33, M.trim); deco(b - 5, 1035, b + 3, 1071, 24, 33, M.trim); }
  box(1064, 536, 1088, 690, 0, 150, M.stone, { top: M.trim }); deco(1060, 536, 1092, 694, 142, 156, M.trim);
  home(1088, 780, 1220, 980, 176, M.cream, { win: 'we', rise: 44 }); door('n', 1150, 780, 0); bed(1010, 1040, 34, 0, 14); round(1010, 1040, 8, 14, 78, M.wood, 8);
  crate(1160, 620, 64, 0, .2); crate(1100, 1090, 64, 0, .1); bed(1380, 880, 34, 0, 14); round(1380, 880, 8, 14, 76, M.wood, 8); crate(1480, 640, 64, 0, .1); trunk(430, 1110, 0);
  bed(-1400, 760, 34, 0, 14); round(-1400, 760, 8, 14, 80, M.wood, 8); crate(-1220, 760, 64, 0, .3); crate(-1502, 1040, 64, 0, .04); trunk(-1110, 590, 0);
  home(-1240, 900, -1088, Z, 180, M.rose, { win: 'wn', rise: 44 }); door('e', 1040, -1088, 0);
  // --- the yards where the teams start
  trunk(-1040, -320, H); trunk(1040, 205, H); trunk(-1500, 60, H); bed(1490, -300, 34, H, 14); round(1490, -300, 8, H + 14, H + 76, M.wood, 8);
  crate(-1166, -316, 64, H, .06); crate(-1170, 230, 64, H, .1); crate(1180, 184, 64, H, -.1); crate(1160, 124, 48, H, .3); awning(-1530, -200, -1420, -60, H + 134); awning(1420, 40, 1530, 180, H + 134);
  for (const [x, y, z] of lamps) if (z > 800) deco(x - 1, z - 1, x + 1, z + 1, y + 12, T - 16, M.wood); else deco(x - 1, z - 1, x + 1, z + 1, y + 12, y + 24, M.wood);
  return B;
}

// loose things to knock about, see sim/placement.js. on(y): their height is looked for from just above that level
const on = (y, list) => list.map(([t, x, z, a, o]) => [t, x, z, a, { from: y + 60, ...o }]);
const places = [
  ...on(H, [['stool', -1500, -160, .3], ['jar', -1518, -96, .4], ['jar', -1504, -84, 2.1, { tint: 1 }], ['bucket', -1512, -206, .8], ['stool', 1500, 100, .2], ['jar', 1518, 160, .4], ['bottle', 1496, 102, 0, { up: 17.42, tint: 0 }], ['crate', 1518, 20, .05],
    ['pot', -640, 200, .4], ['pot', -664, 208, 1.4, { tint: 1 }], ['bottle', -740, 98, 0, { tint: 1 }], ['can', -712, 97, 1], ['bottle', -680, 99, 2, { tint: 2 }], ['can', -650, 98, .5, { tint: 0 }], ['carton', -330, -320, .2], ['stool', -290, -300, .7], ['tray', -352, -318, .05], ['melon', -300, -324, 1.2],
    ['bottle', 430, 28, 0, { tint: 0 }], ['can', 470, 28, 1, { tint: 2 }], ['bottle', 520, 27, 2, { tint: 1 }], ['stool', 730, 196, .2], ['tray', 760, 206, .04], ['pot', 800, 210, .8], ['carton', 716, 210, .3], ['plank', 1000, 230, S, { lean: .24 }], ['plank', -520, 230, S, { lean: .24 }], ['bucket', 300, -330, .3]]),
  ...on(U, [['bucket', 720, -870, 1.2], ['jar', 850, -950, .6], ['pot', 1000, -960, .3], ['pot', 996, -1088, 1.3, { tint: 1 }], ['stool', -260, -750, .4], ['pot', -180, -752, 1.7], ['jar', -20, -820, 2], ['bottle', 128, -860, 0, { tint: 1 }], ['can', 128, -800, 1], ['bottle', 128, -750, 2, { tint: 2 }],
    ['plank', -600, -1140, N, { lean: .24 }], ['carton', -520, -1130, .2], ['crate', 330, -1130, .1], ['tyre', 1500, -700, .2], ['crate', 1060, -660, -.1], ['pot', 620, -652, .5]]),
  ...on(0, [['tray', -96, 1092, .05], ['pot', -56, 1094, .8], ['stool', -90, 1056, .2], ['jar', 344, 806, .3], ['jar', 350, 880, 1.2, { tint: 1 }], ['jar', -110, 868, 2], ['carton', 350, 1060, .1], ['carton', 350, 1061, .3, { up: 12.04 }], ['bucket', 200, 810, .4],
    ['bucket', 740, 1052, .3], ['stool', 890, 1060, .2], ['bucket', 600, 1090, 1.1], ['plank', 1080, 850, E, { lean: .24 }], ['crate', 1050, 556, .1], ['carton', 700, 554, .2], ['pot', 790, 552, 1], ['stool', -560, 600, .5], ['tray', -520, 580, .05], ['pot', -494, 572, .3], ['tyre', -1500, 940, .4], ['tyre', -1500, 941, 1.6, { up: 7.44 }], ['bucket', -1250, 1000, .5], ['plank', -900, 548, N, { lean: .24 }]]),
  ...heap(-96, 1092, .05, 9, 0), ...heap(-352, -318, .05, 8, 1, H + 60), ...heap(760, 206, .04, 7, 0, H + 60),
];

// Places worth being: x, y, z, weight, long view.
const poi = [
  [790, U, -800, 3, 0], [440, U, -940, 2, 1], [400, U, -440, 3, 1], [40, U, -1050, 2, 1], [60, U, -700, 2, 1], [-440, U, -860, 2, 1], [-960, U, -780, 1, 1], [-1160, U, -440, 2, 1], [1160, U, -440, 2, 1], [1180, U, -760, 2, 1], [-1340, U, -760, 1, 0], [1420, U, -580, 1, 1],
  [0, H, 134, 3, 1], [0, H, -266, 3, 1], [-600, H, 30, 2, 0], [-820, H, 40, 2, 1], [620, H, -140, 2, 0], [980, H, -60, 2, 1], [-256, H, 290, 2, 1], [560, H, 290, 2, 1], [-1040, H, 140, 1, 1], [1040, H, -300, 1, 1],
  [120, 0, 880, 3, 0], [-240, 0, 660, 2, 1], [300, 0, 650, 2, 1], [700, 0, 880, 3, 0], [-700, 0, 740, 2, 1], [-1050, 0, 720, 1, 1], [1000, 0, 740, 2, 1], [1300, 0, 700, 1, 1], [-1360, 0, 600, 1, 1], [-340, 0, 1060, 1, 0],
];

// Bots in bomb defusal, see squad.js. up() puts the places of a site on its terrace
const up = (y, o) => Object.fromEntries(Object.entries(o).map(([k, l]) => [k, l.map(p => [p[0], p[1], p[2] ?? NaN, p[3] ?? NaN, y])]));
const plan = {
  sites: [
    up(U, { rally: [[400, -940, 520, -946], [340, -760, 520, -700], [300, -900, 520, -940], [430, -600, 540, -700], [330, -980, 520, -950]],
      plant: [[690, -960], [880, -860], [720, -800]],
      hold: [[608, -1056, 522, -946], [672, -736, 522, -946], [928, -608, 922, -480], [736, -672, 522, -946], [1184, -864, 540, -946]],
      guard: [[620, -960, 1180, -780], [850, -960, 1200, -700], [900, -700, 1180, -760], [600, -800, 1000, -720], [450, -930, 900, -900]],
      stage: [[1180, -600, 900, -800], [1160, -460, 1100, -800], [1300, -600, 1000, -780], [1340, -700, 1000, -800]] }),
    up(0, { rally: [[340, 650, 560, 660], [200, 640, 560, 660], [220, 860, 390, 960], [320, 980, 560, 940], [60, 660, 500, 660]],
      plant: [[720, 760], [900, 900], [700, 920]],
      hold: [[672, 672, 480, 640], [928, 736, 480, 640], [736, 864, 560, 540], [1056, 800, 480, 640], [672, 800, 560, 540]],
      guard: [[600, 690, 1100, 660], [560, 900, 1060, 700], [760, 700, 1150, 660], [860, 960, 1200, 1040], [470, 640, 900, 640]],
      stage: [[1200, 700, 900, 760], [1300, 640, 1000, 720], [1260, 820, 1000, 760], [1320, 760, 1000, 740]] }),
  ],
  mid: [[1000, -60, 70, 134, H], [560, 290, 300, 60, H]],
  safe: [[-600, 60, NaN, NaN, H], [-240, 60, NaN, NaN, H], [300, 80, NaN, NaN, H], [-300, 680], [-200, -720, NaN, NaN, U], [1440, 1040], [1440, -300, NaN, NaN, H], [1300, 40, NaN, NaN, H]],
};

// Beyond the walls: the hill goes on up in the north with more of the village on it, in the south the land falls away to the valley.
function skyline({ m, L, LAYER, dome, plain }) {
  const green = [.20, .27, .16], dry = [.36, .34, .26], mats = [LAYER.cream, LAYER.tan, LAYER.rose, LAYER.cream];
  const roof = (x0, z0, x1, z1, y, h) => { const x = (x0 + x1) / 2, z = (z0 + z1) / 2, w = Math.hypot(x1 - x0, z1 - z0) / 2; m.lathe(x, z, [[w * 1.04, y], [w * .1, y + h]], 4, LAYER.tile, 96, L, 1, Math.PI / 4); };
  const cottage = (x, y, z, w, d, h, k) => { m.box(x - w, z - d, x + w, z + d, y - 60, y + h, mats[k & 3], 256, L, .9 + (k % 3) * .06); if (Math.abs(w - d) < 30) roof(x - w, z - d, x + w, z + d, y + h, w * .5); else m.box(x - w - 8, z - d - 8, x + w + 8, z + d + 8, y + h, y + h + 16, LAYER.tile, 96, L);
    for (let i = -1; i <= 1; i++) m.box(x + i * w * .55 - 18, z + d - 1, x + i * w * .55 + 18, z + d + 4, y + h - 100, y + h - 44, LAYER.glass, 0, L, .8); };
  // the hill: terraces going up, houses and cypresses on them
  for (let i = 0; i < 6; i++) { const z = -1360 - i * 330, y = 200 + i * 135; m.box(-5200 + i * 260, z - 900, 5200 - i * 260, z, 0, y, i & 1 ? LAYER.stone : LAYER.sand, 256, L, .85); }
  for (let i = 0; i < 34; i++) { const s = i % 5, x = -2900 + i * 178 + (i * 73 % 90), y = 200 + s * 135; cottage(x, y, -1560 - s * 330, 95 + i * 37 % 60, 95 + i * 53 % 50, 150 + i * 29 % 70, i); }
  // east and west: shoulders of the hill
  for (const k of [-1, 1]) for (let i = 0; i < 4; i++) { const a = 1740 + i * 420; m.box(k > 0 ? a : -a - 2400, -1700, k > 0 ? a + 2400 : -a, 700 - i * 260, 0, 90 + i * 130, LAYER.sand, 256, L, .85); for (let j = 0; j < 4; j++) { const z = 500 - i * 260 - j * 320; if (j % 2 === 0) cottage(k * (a + 210), 90 + i * 130, z, 110, 100 + j * 12, 210, i + j); } }
  // the valley: olive groves on falling steps, a plain, blue ridges
  for (let i = 0; i < 5; i++) { const z = 1218 + i * 340; m.box(-5200, z, 5200, z + 340, -700, -60 - i * 95, LAYER.sand, 256, dry, .95); }
  for (let i = 0; i < 9; i++) cottage(-2600 + i * 640 + (i * 211 % 200), -440, 2720 + (i * 137 % 300), 120, 110, 130, i);
  m.box(-9000, 2900, 9000, 9500, -700, -470, LAYER.sand, 256, green, 1);
  dome(-1180, -2060, 900, 90, LAYER.metal);
  plain([[-9000, -9000, 9000, -1340], [-9000, -1340, -1720, 1218], [1720, -1340, 9000, 1218]]);
}

export default {
  bounds, tiers, lamps, palms: [], trees, places, poi, plan, build, skyline,
  // Where the bomb can go: the chapel square on the upper terrace, the washing place behind the mill below.
  sites: [{ name: 'A', x0: 610, z0: -1080, x1: 960, z1: -740, y: U }, { name: 'B', x0: 630, z0: 600, x1: 1010, z1: 980 }],
  spawns: [{ x0: -1536, z0: -420, x1: -1130, z1: 280, y: H }, { x0: 1130, z0: -350, x1: 1536, z1: 470, y: H }], // attackers, defenders
  indoor: [{ x0: -160, z0: 760, x1: 400, z1: 1152 }], // the mill echoes
  shafts: [[[-80, 42, 1136], [140, 0, 0], [0, 78, 0]], [[180, 42, 1136], [140, 0, 0], [0, 78, 0]]], // the mill's windows on the valley
  ways: [[-1480, 150, -1130, -40, 'path', H], [-1430, -780, -1250, -640, 'path', U], [-1460, 520, -1120, 700, 'path'], [1140, 520, 1480, 720, 'path'], [1150, -40, 1420, 200, 'path', H]],
  bunting: [[[-640, 262, -344], [-600, 236, 240], 40], [[300, 270, -344], [330, 226, 240], 36], [[544, 330, -960], [1010, 330, -960], 60], [[-852, 340, -760], [-330, 300, -880], 50], [[-420, 170, 960], [-160, 180, 860], 26]],
  shots: [[-440, 270, 184, -290, 264, 150, 420, 200, -420], [560, 260, -700, 640, 250, -760, 1100, 230, -1000], [1040, 150, 1100, 900, 140, 1060, 300, 70, 760], [-1040, 180, 900, -840, 170, 700, 0, 90, 720]],
  open: [-900, 0, 680], // clear ground, where effects and falling bodies are rehearsed while loading
};
