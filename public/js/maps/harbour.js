// The harbour: an upper street on a terrace in the north, the customs house square in the middle, a quay along the sea in the south.
// A warehouse stands between square and quay. Attackers come from the west. See 'How to add a map' in ARCHITECTURE.md.
import { MAT as M, HAIR, builders } from '../map.js';
import { heap, WALL } from '../sim/placement.js';

const { N, S, E, W } = WALL;
const bounds = { x: 1536, z: 1152 }, QUAY = 1024, UP = 64; // where the land ends, how high the upper street lies
const lamps = [[-240, 204, 420], [40, 204, 270], [320, 204, 420], [40, 204, 580], [584, 172, -880]];
const palms = [[-1440, 560], [-1430, -700], [1440, -560], [1420, 480]];

function build() {
  const { B, box, deco, crate, round, barrel, ramp, stairs, house, awning, gate, floor, block, unseen, fence } = builders(), X = bounds.x, Z = bounds.z;
  // ground: sand yards at both ends, paving between, the quay down into the water
  floor(-X - 64, -Z - 64, -1088, 576, M.sand); floor(1152, -Z - 64, X + 64, 576, M.sand); floor(-1088, -Z - 64, 1152, 576, M.pave);
  box(-X - 64, 576, X + 64, QUAY, -64, 0, M.stone, { top: M.pave }); unseen(-2400, QUAY, 2400, 2000, -90, -62, M.sand);
  fence(-X, QUAY - 16, X, QUAY);

  // perimeter, open to the sea
  house(-X - 200, -Z - 200, -896, -Z, 320, M.cream, { win: 's' }); house(-896, -Z - 200, -240, -Z, 400, M.rose, { win: 's', wy: 210 }); house(-240, -Z - 200, 480, -Z, 350, M.tan, { win: '' });
  house(480, -Z - 200, 1152, -Z, 420, M.cream, { win: 's', wy: 230 }); house(1152, -Z - 200, X + 200, -Z, 310, M.tan, { win: 's' });
  house(-X - 200, -Z, -X, -320, 330, M.tan, { win: 'e' }); house(-X - 200, -320, -X, 384, 280, M.rose, { win: 'e' }); house(-X - 200, 384, -X, 1080, 320, M.cream, { win: 'e' });
  house(X, -Z, X + 200, -256, 300, M.cream, { win: 'w' }); house(X, -256, X + 200, 448, 340, M.tan, { win: 'w' }); house(X, 448, X + 200, 1080, 290, M.rose, { win: 'w' });

  // blocks between the lanes
  house(-1088, -640, -512, -256, 300, M.tan); house(-320, -640, 640, -256, 330, M.cream, { wy: 170 }); house(832, -640, 1152, -256, 290, M.rose);
  house(-1088, 192, -576, 640, 310, M.cream); house(640, 192, 1152, 640, 320, M.tan);

  // --- the upper street: a terrace, a long ramp in the west, steps in the east ---
  box(-896, -Z, 1152, -640, 0, UP, M.stone, { top: M.pave }); ramp(-1088, -Z, -896, -640, UP, 1, M.pave);
  stairs(1152, -980, 1248, -780, 4, 16, 'x-', M.trim);
  for (const [a, b] of [[-Z, -980], [-780, -640]]) box(1140, a, 1152, b, UP, UP + 30, M.trim);
  house(-256, -Z, 32, -850, 330, M.rose, { win: 'sw', wy: 190 }); house(-800, -880, -600, -640, 290, M.tan, { win: 'n', wy: 180 }); // one juts out from either side, so the street cannot be seen end to end
  round(200, -790, 50, UP, UP + 26, M.stone, 14); round(200, -790, 12, UP + 26, UP + 74, M.trim, 10); round(200, -790, 26, UP + 74, UP + 80, M.stone, 12); // fountain
  gate(560, 608, -Z, -640, -960, -800, 212, 300, M.stone);
  stairs(-512, -640, -320, -544, 4, 16, 'z-', M.trim); stairs(640, -640, 832, -544, 4, 16, 'z-', M.trim); // up from the square
  crate(-660, -1080, 64, UP, .1); crate(-590, -1092, 48, UP, -.2); crate(-560, -720, 64, UP, .35); crate(300, -700, 64, UP, -.1); crate(300, -700, 48, UP + 64, .2); crate(366, -708, 56, UP, .15);
  crate(200, -1090, 64, UP, .2); barrel(258, -1110, UP); barrel(-830, -664, UP); awning(330, -1148, 470, -1040, UP + 116);
  // site A: the yard behind the gate
  crate(700, -1090, 64, UP, .08); crate(700, -1090, 48, UP + 64, .4); crate(770, -1100, 64, UP, -.12); crate(1010, -830, 64, UP, .3); crate(940, -690, 64, UP, -.05); barrel(1090, -700, UP); barrel(1064, -676, UP);
  box(870, -1000, 1000, -968, UP, UP + 48, M.stone, { top: M.trim }); awning(1010, -1148, 1130, -1050, UP + 112);

  // --- the square: customs house in the middle, a lane on either side ---
  house(-128, -128, 256, 64, 240, M.cream, { win: 'ew' }); deco(-128 - 14, -20, -128, 20, 0, 104, M.wood); deco(256, -20, 256 + 14, 20, 0, 104, M.wood);
  box(-700, -120, -668, 60, 0, 48, M.stone, { top: M.trim }); box(-668, 28, -560, 60, 0, 48, M.stone, { top: M.trim });
  crate(-420, -40, 64, 0, .2); crate(-354, -28, 56, 0, -.1); crate(-398, -36, 48, 64, .5); barrel(-470, 40); crate(-760, 150, 64, 0, .1); crate(-880, -210, 64, 0, -.2);
  crate(-60, -226, 56, 0, .1); crate(180, 164, 56, 0, -.1); crate(520, -20, 64, 0, .15); crate(520, -20, 48, 64, .5); crate(586, 4, 56, 0, -.2); barrel(440, -220); barrel(470, -232); barrel(480, 150);
  box(850, -90, 882, 90, 0, 48, M.stone, { top: M.trim }); crate(1020, -200, 64, 0, .3); crate(960, 146, 64, 0, -.1); awning(-1080, -250, -950, -150, 140);

  // --- the warehouse: doors on all sides, a loft over the north-west corner ---
  const H = 260, wx = (x0, x1, z0, a, b, oh) => { // a wall along x with a door between a and b
    box(x0, z0, a, z0 + 24, 0, H, M.rose, { top: M.trim }); box(b, z0, x1, z0 + 24, 0, H, M.rose, { top: M.trim }); box(a, z0, b, z0 + 24, oh, H, M.rose, { top: M.trim }); frame(a, b, z0, oh, true);
  }, wz = (z0, z1, x0, a, b, oh) => { box(x0, z0, x0 + 24, a, 0, H, M.rose, { top: M.trim }); box(x0, b, x0 + 24, z1, 0, H, M.rose, { top: M.trim }); box(x0, a, x0 + 24, b, oh, H, M.rose, { top: M.trim }); frame(a, b, x0, oh, false); };
  const frame = (a, b, w, oh, along) => { const f = (p, q, y0, y1) => (along ? deco(p, w - 4, q, w + 28, y0, y1, M.wood) : deco(w - 4, p, w + 28, q, y0, y1, M.wood)); f(a - 12, a + HAIR, 0, oh); f(b - HAIR, b + 12, 0, oh); f(a - 12, b + 12, oh - HAIR, oh + 12); };
  wx(-384, 448, 192, 96, 224, 132); wx(-384, 32, 616, -288, -128, 150); wx(32, 448, 616, 192, 352, 150); wz(216, 616, -384, 352, 480, 132); wz(216, 616, 424, 320, 448, 132);
  const roof = (x0, z0, x1, z1) => box(x0, z0, x1, z1, 236, H, M.trim); // open in the middle, for the light
  roof(-360, 216, -96, 616); roof(160, 216, 424, 616); roof(-96, 216, 160, 330); roof(-96, 510, 160, 616); for (const [a, b, c, d] of [[-392, 184, 456, 330], [-392, 510, 456, 648], [-392, 330, -96, 510], [160, 330, 456, 510]]) deco(a, b, c, d, H - 4, H + 14, M.trim);
  for (const x of [-116, 160]) for (const z of [318, 502]) { box(x, z, x + 20, z + 20, 0, 222, M.wood); deco(x - 5, z - 5, x + 25, z + 25, 0, 12, M.stone); }
  for (const z of [328, 512]) deco(-360, z - 7, 424, z + 7, 222, 236, M.wood);
  box(-360, 216, -160, 320, 0, 96, M.wood); stairs(-160, 216, -64, 320, 6, 16, 'x-', M.wood); box(-360, 312, -160, 320, 96, 124, M.wood);
  crate(40, 420, 64, 0, .1); crate(106, 430, 64, 0, -.15); crate(70, 424, 52, 64, .4); crate(-300, 560, 64, 0, .2); crate(380, 250, 64, 0, -.05); crate(380, 250, 48, 64, .3); crate(316, 246, 56, 0, .1); crate(-20, 580, 56, 0, .1); barrel(400, 580); barrel(370, 592);
  // alleys beside it
  crate(-540, 330, 56, 0, .1); barrel(-556, 560); crate(610, 520, 64, 0, -.1); barrel(474, 230); barrel(474, 262);

  // --- the quay ---
  house(-832, 800, -640, 1000, 190, M.cream, { win: 'ns', wy: 90 }); // fish market
  box(-260, 850, 20, 960, 0, 104, M.metal); box(-240, 856, -80, 954, 104, 208, M.metal); box(440, 856, 560, 1000, 0, 104, M.metal);
  crate(-1180, 760, 64, 0, .2); crate(-1040, 960, 64, 0, -.1); crate(-976, 964, 56, 0, .2); crate(-460, 720, 64, 0, .1); crate(-420, 940, 64, 0, -.3); crate(200, 780, 64, 0, .25); barrel(150, 960); barrel(180, 976); crate(340, 960, 64, 0, .1);
  // site B, between the wall of the last block and the water
  crate(700, 680, 64, 0, .06); crate(700, 680, 48, 64, .4); crate(766, 672, 56, 0, -.1); crate(1000, 720, 64, 0, .2); crate(900, 960, 64, 0, -.1); crate(966, 966, 64, 0, .15); crate(930, 962, 48, 64, .4); barrel(690, 980); barrel(716, 990); crate(860, 800, 56, 0, .5);
  box(1090, 820, 1190, 1000, 0, 104, M.metal);
  // kerb and bollards
  box(-X, QUAY - 14, X, QUAY, 0, 9, M.stone); for (let x = -1440; x < X; x += 240) { round(x, 1000, 9, 0, 26, M.stone, 10); deco(x - 5, 995, x + 5, 1005, 26, 32, M.trim); }
  // crane: a stone foot, a mast and a jib over the water
  box(284, 962, 336, 1006, 0, 24, M.stone);
  box(300, 976, 320, 996, 24, 330, M.wood); box(302, 978, 318, 1240, 330, 344, M.wood); deco(309, 1229, 311, 1231, 120, 330, M.wood); deco(296, 1214, 324, 1246, 84, 120, M.crate); deco(304, 900, 316, 978, 300, 312, M.wood);

  // yards behind the lanes: screens between spawn and square
  house(-1296, -352, -1200, 224, 200, M.cream, { win: '' }); house(1232, -224, 1328, 288, 210, M.rose, { win: '' });
  crate(-1200, -500, 64, 0, .2); crate(-1160, 420, 64, 0, -.1); crate(-1440, 300, 64, 0, .3); crate(-1250, -900, 64, 0, .4); box(-1420, -1060, -1310, -880, 0, 104, M.metal);
  crate(1240, -480, 64, 0, .1); crate(1220, 480, 64, 0, .3); crate(1440, -260, 64, 0, -.2); crate(1380, 800, 64, 0, .2); crate(1330, 860, 56, 0, -.3); box(1400, -1060, 1510, -860, 0, 104, M.metal);
  awning(-1530, -60, -1410, 110, 140); awning(1410, -40, 1530, 120, 140);
  for (const [x, z] of palms) { round(x, z, 7, 0, 200, M.wood, 8); round(x, z, 34, 0, 14, M.stone, 12, { top: M.sand }); }

  // boats at their moorings, below the quay
  const boat = (x, z, l, w, h, mast, cabin) => {
    const y = -56, a = l / 2, b = w / 2, hull = (k, y0, y1, m, top) => block([[x - a * k, z - b * .7 * k], [x + a * .55 * k, z - b * k], [x + a * k + 6 * k, z], [x + a * .55 * k, z + b * k], [x - a * k, z + b * .7 * k]], y0, y1, m, { top });
    hull(.9, y, y + h * .6, M.wood, M.wood); hull(1, y + h * .6, y + h, M.wood, M.wood); hull(1.02, y + h - 7, y + h, M.crate, M.wood);
    if (cabin) { box(x - a * .7, z - b * .45, x - a * .1, z + b * .45, y + h, y + h + 46, M.wood); deco(x - a * .7 - 4, z - b * .45 - 4, x - a * .1 + 4, z + b * .45 + 4, y + h + 44, y + h + 50, M.cloth); deco(x - a * .1, z - b * .25, x - a * .1 + 1.5, z + b * .25, y + h + 20, y + h + 38, M.glass); }
    if (mast) { round(x + a * .15, z, 3.5, y + h, y + h + mast, M.wood, 8); deco(x + a * .15 - a * .8, z - 2, x + a * .15, z + 2, y + h + 60, y + h + 64, M.wood); }
  };
  boat(-1100, 1090, 260, 84, 52, 230, true); boat(-520, 1084, 210, 74, 46, 190, false); boat(640, 1094, 300, 96, 58, 250, true); boat(1240, 1086, 200, 70, 44, 180, false); boat(80, 1250, 420, 130, 80, 300, true);
  return B;
}

// loose things to knock about, see sim/placement.js
const places = [
  ['stool', -1508, 0, .3], ['stool', -1470, 50, 1.1], ['jar', -1518, 80, .4], ['bottle', -1505, 2, 0, { up: 17.42, tint: 1 }], ['bucket', -1516, -36, .8], ['tyre', -1296, -960, .2], ['tyre', -1296.6, -961, 1.3, { up: 7.44 }], ['tyre', -1295.4, -959, 2.2, { up: 14.88 }],
  ['carton', -1184, 470, .3], ['carton', -1200, 482, -.2], ['carton', -1192, 476, .12, { up: 12.04 }], ['plank', -1523, 240, W, { lean: .24 }],
  // the square
  ['bottle', -684, -90, 0, { tint: 1 }], ['can', -684, -60, .5, { tint: 0 }], ['bottle', -683, -30, 2, { tint: 2 }], ['can', -640, 44, .9, { tint: 2 }], ['bottle', -610, 43, 0], ['pot', -640, 0, .4], ['carton', -440, -92, .2], ['bucket', 500, 46, .4],
  ['bottle', 866, -60, 0, { tint: 1 }], ['can', 866, -30, .5], ['can', 865, 40, 1.5, { tint: 2 }], ['crate', 1040, 172, .1], ['stool', -1056, -220, .4], ['jar', -1066, -176, .2], ['pot', -978, -232, 1],
  // the warehouse
  ['crate', -330, 500, .1], ['crate', -331, 501, .35, { up: 18.04 }], ['carton', 372, 540, .15], ['carton', 390, 538, -.1], ['plank', -300, 603, S, { lean: .24 }], ['bucket', 392, 470, .3], ['stool', -330, 250, .5, { from: 200 }], ['jar', -340, 284, 1, { from: 200 }], ['bottle', -330, 251, 0, { from: 200, up: 17.42 }], ['crate', -300, 250, .2, { from: 200 }], ['tyre', 250, 560, .3], ['tyre', 250.5, 561, 1.4, { up: 7.44 }],
  // the upper street
  ['tray', 380, -1130, .05, { from: 130 }], ['tray', 404, -1131, -.03, { from: 130 }], ['pot', 430, -1130, 1, { from: 130 }], ['stool', 352, -1090, .4, { from: 130 }], ['bucket', 272, -770, .4, { from: 130 }], ['jar', 134, -760, .8, { from: 130 }], ['crate', 1060, -1120, .2, { from: 130 }], ['stool', 1100, -1086, .7, { from: 130 }], ['bottle', 930, -984, 0, { from: 130, tint: 1 }], ['can', 960, -983, .4, { from: 130 }],
  // the quay
  ['bucket', -620, 830, .4], ['bucket', -616, 860, 1.4], ['crate', -622, 900, .1], ['crate', -500, 930, .4], ['tray', -600, 960, .1], ['tyre', 36, 880, .4], ['tyre', 36.5, 881, 1.9, { up: 7.44 }], ['tyre', 38, 920, .7], ['carton', 260, 800, .3], ['crate', 420, 900, .1], ['can', 1000, 780, 1], ['carton', 1060, 700, .2], ['carton', 1076, 702, -.2], ['crate', 1200, 900, .1],
  ['stool', 1504, 0, .2], ['stool', 1478, 66, 1.4], ['jar', 1518, 88, .4], ['bottle', 1500, 2, 0, { up: 17.42, tint: 0 }], ['bucket', 1516, -20, .9], ['plank', 1523, -330, E, { lean: .25 }],
  ...heap(380, -1130, .05, 8, 0, 130), ...heap(404, -1131, -.03, 7, 1, 130), ...heap(-600, 960, .1, 8, 2),
];

// Places worth being: x, y, z, weight, long view.
const poi = [
  [-200, UP, -760, 3, 1], [480, UP, -880, 3, 1], [-700, UP, -980, 2, 1], [860, UP, -880, 3, 0], [1300, 0, -830, 1, 1], [-416, 0, -420, 2, 0], [736, 0, -420, 2, 0], [-1160, 0, -880, 1, 1],
  [-240, 0, -192, 3, 1], [380, 0, 0, 3, 1], [-560, 0, -60, 3, 1], [60, 0, 128, 2, 0], [720, 0, -60, 3, 1], [1040, 0, 0, 2, 1], [-1000, 0, 0, 2, 1],
  [-240, 96, 268, 2, 1], [160, 0, 330, 2, 0], [-200, 0, 480, 2, 0], [300, 0, 500, 2, 0], [-480, 0, 420, 2, 0], [544, 0, 400, 2, 0],
  [-900, 0, 720, 2, 1], [-360, 0, 820, 2, 1], [250, 0, 880, 2, 1], [640, 0, 760, 2, 1], [880, 0, 880, 2, 1], [1300, 0, 760, 1, 1], [-1300, 0, 760, 1, 1],
];

// Bots in bomb defusal, see squad.js
const plan = {
  sites: [
    { rally: [[420, -880, 584, -880, UP], [350, -960, 584, -900, UP], [440, -780, 584, -860, UP], [480, -1000, 584, -900, UP], [250, -860, 584, -880, UP]],
      plant: [[800, -960, NaN, NaN, UP], [900, -780, NaN, NaN, UP], [760, -800, NaN, NaN, UP]],
      hold: [[672, -700, 608, -880, UP], [1060, -980, 608, -880, UP], [864, -1056, 608, -860, UP], [1000, -760, 608, -870, UP], [672, -1020, 608, -880, UP]],
      guard: [[720, -1010, 1150, -880, UP], [500, -880, 900, -860, UP], [1050, -1030, 1150, -860, UP], [736, -740, 1150, -880, UP], [470, -960, 900, -900, UP]],
      stage: [[1300, -800, 1000, -860], [1330, -700, 1000, -860], [1220, -640, 900, -800], [1290, -900, 1000, -880]] },
    { rally: [[380, 800, 600, 800], [320, 720, 600, 740], [250, 860, 600, 800], [400, 720, 600, 720], [200, 700, 600, 760]],
      plant: [[790, 760], [820, 900], [940, 800]],
      hold: [[1050, 700, 640, 740], [1040, 900, 640, 780], [800, 928, 600, 760], [660, 940, 600, 740], [800, 720, 600, 760]],
      guard: [[680, 740, 1150, 720], [544, 560, 800, 760], [1056, 928, 1150, 720], [500, 740, 900, 780], [760, 940, 1100, 720]],
      stage: [[1280, 700, 1000, 760], [1330, 620, 1000, 760], [1220, 660, 900, 760], [1300, 760, 1000, 800]] },
  ],
  mid: [[1000, 0, 400, -192], [700, 100, 300, 0]],
  safe: [[-600, 0], [-1000, 0], [-200, -760, NaN, NaN, UP], [-440, 780], [1440, 900], [1376, -960], [1440, 0]],
};

// Beyond the walls: a small town climbing away from the shore, a lighthouse on its mole, sails and islands in the haze.
function skyline({ m, L, LAYER, ring, dome, minaret, plain }) {
  ring({ seed: 31, free: (x, z) => z > 1000 });
  minaret(-900, -2450, 1150, 56, LAYER.cream); m.box(700, -2700, 1240, -2300, 0, 560, LAYER.cream, 256, L); dome(970, -2500, 620, 190, LAYER.metal);
  plain([[-9000, -9000, 9000, -1340], [-9000, -1340, -1720, 1000], [1720, -1340, 9000, 1000]]);
  m.box(1900, 2300, 5200, 2420, -60, 22, LAYER.stone, 192, L); m.lathe(1980, 2360, [[90, -60], [90, 40], [60, 40]], 14, LAYER.stone, 192, L); // the mole and its light
  for (let i = 0; i < 6; i++) m.lathe(1980, 2360, [[54 - i * 4, 40 + i * 74], [50 - i * 4, 114 + i * 74]], 18, i & 1 ? LAYER.cloth : LAYER.cream, 160, L, i & 1 ? .8 : 1.15);
  m.lathe(1980, 2360, [[44, 484], [44, 492], [20, 492]], 16, LAYER.trim, 160, L); m.lathe(1980, 2360, [[19, 492], [19, 532]], 12, LAYER.glass, 0, L, 1.1); m.lathe(1980, 2360, [[27, 532], [0, 562]], 14, LAYER.metal, 128, L);
  const hill = (x, z, w, h) => m.lathe(x, z, [[w, -60], [w * .8, h * .35], [w * .5, h * .75], [w * .2, h * .97], [0, h]], 18, LAYER.tan, 3000, L, .62); hill(-3600, 6800, 1500, 520); hill(-1700, 7600, 1100, 330); hill(4600, 7200, 1700, 640);
  for (const [x, z, s] of [[-700, 2900, 1], [900, 3900, 1.3], [-2300, 3500, 1.2], [3100, 3600, 1]]) { // sails
    m.box(x - 70 * s, z - 16 * s, x + 70 * s, z + 16 * s, -50, -18, LAYER.wood, 96, L); m.lathe(x, z, [[3 * s, -20], [2 * s, 230 * s]], 6, LAYER.wood, 96, L);
    for (const f of [1, -1]) { const v = (X, Y) => m.vert(x + X * s, Y * s, z + f, 0, .2, f, X / 160, Y / 160, LAYER.cream, L, 1.2), a = v(4, 0), b = v(92, 4), c = v(4, 214); f > 0 ? m.idx.push(a, b, c) : m.idx.push(a, c, b); }
  }
}

export default {
  bounds, lamps, palms, places, poi, plan, build, skyline,
  sites: [{ name: 'A', x0: 690, z0: -1040, x1: 1010, z1: -740, y: UP }, { name: 'B', x0: 690, z0: 710, x1: 1010, z1: 940 }],
  spawns: [{ x0: -1536, z0: -620, x1: -1300, z1: 560 }, { x0: 1330, z0: -620, x1: 1536, z1: 560 }], // attackers, defenders
  indoor: [{ x0: -360, z0: 216, x1: 424, z1: 616 }],
  shafts: [[[-96, 248, 330], [256, 0, 0], [0, 0, 180]]],
  ways: [[-1390, 640, -1110, 730, 'ruts'], [-1410, -640, -1180, -1040, 'path'], [-1400, 250, -1130, 470, 'path'], [1290, -700, 1400, -400, 'path'], [1190, 520, 1480, 640, 'ruts']],
  water: { y: -40, x0: -9000, z0: QUAY, x1: 9000, z1: 9500 },
  bunting: [[[-512, 262, -256], [-440, 250, 192], 46], [[330, 270, -256], [400, 236, 192], 46], [[-600, 250, -720], [-256, 270, -960], 40], [[-640, 170, 880], [-384, 220, 640], 40], [[448, 240, 640], [640, 250, 600], 24]],
  shots: [[-260, 330, 1500, -60, 300, 1380, 40, 40, 300], [-460, 150, -190, -300, 140, 120, 500, 80, -60], [330, 220, -1000, 420, 190, -760, 900, 100, -900], [1250, 230, 900, 1000, 210, 960, 100, 40, 900]],
  open: [-900, 40, 0],
};
