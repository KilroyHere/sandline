// The town: sunlit desert streets, a raised court in the north, a covered market in the south. See 'How to add a map' in ARCHITECTURE.md.
import { MAT as M, HAIR, builders } from '../map.js';
import { heap, WALL } from '../sim/placement.js';

const { N, S, E, W } = WALL;

const bounds = { x: 1536, z: 1152 };
const lamps = [[-272, 176, 800], [-272, 176, 1080], [-272, 176, 580], [416, 176, 800], [416, 176, 1080], [416, 176, 580], [64, 176, 600], [64, 176, 1070], [152, 118, -32]];
const palms = [[-1430, -420], [-1180, 880], [1420, -330], [1190, -900], [-440, -1090], [1420, 560]];

function build() {
  const { B, box, deco, crate, round, barrel, ramp, stairs, house, awning, gate, floor } = builders(), X = bounds.x, Z = bounds.z;
  // ground, laid as zones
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
  for (const [x, y, z] of lamps) if (y === 176) deco(x - 1, z - 1, x + 1, z + 1, 188, 208, M.wood);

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

// loose things to knock about, see sim/placement.js
const places = [
  // west yard: someone's shaded corner under the awning
  ['stool', -1508, 18, .3], ['stool', -1474, 62, 1.1], ['jar', -1518, 92, .4], ['jar', -1504, 78, 2.1, { tint: 1 }], ['bottle', -1510, 52, 0, { tint: 0 }], ['bucket', -1516, -18, .8],
  ['bottle', -1505, 20, 0, { up: 17.42, tint: 1 }], ['can', -1511, 14, 1, { up: 17.42, tint: 0 }],
  ['carton', -1216, 566, .3], ['carton', -1234, 580, -.25], ['carton', -1224, 573, .12, { up: 12.04 }], ['plank', -1523, 330, W, { lean: .24 }], ['plank', -1522.6, 341, W, { lean: .26 }],
  // by the west container
  ['tyre', -1174, -690, .2], ['tyre', -1173, -691, 1.3, { up: 7.44 }], ['tyre', -1174.5, -689.5, 2.2, { up: 14.88 }], ['tyre', -1172, -722, .7], ['can', -1176, -664, .4, { tint: 1 }], ['crate', -1174, -776, .15],
  // bench wall in the middle: a row of targets
  ['bottle', -888, 60, 0, { tint: 1 }], ['bottle', -873, 57, 1], ['can', -856, 55, .5, { tint: 0 }], ['bottle', -838, 56, 2, { tint: 2 }], ['can', -820, 58, .9, { tint: 2 }], ['bottle', -803, 55, 0], ['can', -884, 96, 2], ['pot', -884, 132, .4],
  ['bucket', -528, -230, .3], ['plank', -640, -243, N, { lean: .24 }], ['crate', -578, -236, .1],
  ['carton', -116, 168, .2], ['carton', -98, 174, -.4], ['pot', -252, 172, 1], ['jar', -268, 176, .2],
  ['crate', 664, 178, .12], ['bottle', 660, 176, 0, { up: 18.04, tint: 1 }], ['can', 669, 181, 0, { up: 18.04 }], ['carton', 810, 172, -.15],
  // well and north court
  ['bucket', -160, -632, 1.2], ['jar', -152, -668, .6], ['bucket', -88, -672, .4],
  ['tray', 100, -1132, .06], ['tray', 124, -1133, -.04], ['pot', 145, -1134, 1.7], ['stool', 86, -1096, .5, { from: 120 }], ['jar', 74, -1136, 2, { from: 120 }], ['crate', 164, -1132, .2, { from: 120 }],
  ['plank', 30, -1138.7, N, { from: 120, lean: .24 }], ['carton', -192, -1130, .2, { from: 120 }],
  // small awning between the lanes
  ['stool', -304, -546, .4], ['pot', -306, -484, .2], ['pot', -290, -480, 1.4, { tint: 1 }], ['bottle', -307, -522, 0, { tint: 2 }], ['bottle', -300, -548, 0, { up: 17.42 }],
  // market hall: two stalls
  ['tray', -222, 1100, .05], ['tray', -199, 1101, -.03], ['bottle', -176, 1106, 0, { tint: 0 }], ['bottle', -169, 1102, 1, { tint: 1 }], ['bottle', -163, 1108, 2, { tint: 2 }], ['pot', -146, 1101, .8], ['melon', -126, 1096, .4], ['melon', -115, 1105, 1.9, { tint: 1 }],
  ['stool', -172, 1136, .2], ['carton', -82, 1113, .06], ['carton', -83, 1127.5, -.04], ['carton', -83, 1120, .2, { up: 12.04 }],
  ['tray', 299, 576, .04], ['bottle', 326, 582, 0, { tint: 1 }], ['can', 334, 573, 0, { tint: 0 }], ['can', 339, 578, 1, { tint: 1 }], ['can', 334.3, 573.2, 2, { up: 4.24, tint: 2 }], ['jar', 360, 576, 1.3], ['pot', 380, 580, .3, { tint: 2 }], ['bottle', 398, 576, 0], ['melon', 418, 575, .9],
  ['stool', 362, 544, .1], ['crate', 462, 530, .1], ['crate', 463, 529, .35, { up: 18.04 }], ['plank', 564.3, 1080, E, { lean: .22 }], ['bucket', -426, 592, .2], ['crate', 548, 1086, -.1],
  // side alleys and east yard
  ['tyre', 684, 1040, .3], ['tyre', 684.5, 1041, 1.4, { up: 7.44 }], ['carton', 838, 546, .15], ['pot', 716, 552, .9], ['stool', 790, 556, .7], ['plank', 700, 1139, S, { lean: .24 }], ['plank', 712, 1138.6, S, { lean: .26 }],
  ['stool', 1504, 40, .2], ['stool', 1478, 96, 1.4], ['jar', 1518, 118, .4], ['bottle', 1500, 42, 0, { up: 17.42, tint: 0 }], ['bottle', 1514, 72, 1, { tint: 1 }], ['bucket', 1516, 20, .9], ['crate', 1520, 170, .05],
  ['tyre', 1138, 760, .4], ['tyre', 1137.5, 761, 1.9, { up: 7.44 }], ['carton', 1136, 800, .2], ['crate', 1136, 850, -.12], ['plank', 1523, -520, E, { lean: .25 }],
  ...heap(100, -1132, .06, 7, 0, 120), ...heap(-222, 1100, .05, 9, 0), ...heap(-199, 1101, -.03, 8, 1), ...heap(299, 576, .04, 7, 2),
];
for (const p of places) if (p[1] > 60 && p[1] < 180 && p[2] < -1040) (p[4] ||= {}).from = 120; // the raised court is 64 high

// Places worth being: x, y, z, weight, long view.
const poi = [
  [152, 0, -32, 3, 0], [600, 96, -208, 3, 1], [-150, 0, -40, 3, 1], [640, 0, 0, 2, 1], [1000, 0, 0, 2, 1], [-1000, 0, -100, 2, 1],
  [20, 64, -1000, 3, 1], [-696, 0, -840, 2, 1], [648, 0, -870, 2, 1], [-1100, 0, -960, 1, 1], [1200, 0, -900, 1, 1], [16, 0, -700, 2, 0],
  [60, 0, 760, 3, 0], [-464, 0, 670, 2, 1], [592, 0, 670, 2, 1], [-464, 0, 990, 1, 0], [592, 0, 990, 1, 0], [1000, 0, 800, 1, 1],
  [-1000, 0, 800, 1, 1], [-190, 0, -420, 2, 0], [120, 0, 350, 2, 0], [-1160, 0, 0, 1, 1], [1160, 0, 60, 1, 1], [-1420, 0, 400, 1, 1],
];

// Bots in bomb defusal, see squad.js
const plan = {
  sites: [
    { rally: [[500, -870, 648, -870], [430, -1000, 648, -900], [440, -760, 648, -850], [540, -960, 648, -880], [360, -860, 648, -870]],
      plant: [[800, -960], [900, -780], [870, -860]],
      hold: [[736, -672, 690, -870], [1056, -1120, 690, -880], [800, -1056, 690, -840], [992, -608, 690, -860], [736, -1056, 690, -840]], // out of sight from the rally, in sight of the way in
      guard: [[740, -1000, 1150, -640], [570, -880, 900, -860], [1040, -1010, 1200, -580], [760, -740, 1150, -640], [560, -960, 900, -880]],
      stage: [[1180, -560, 1000, -800], [1250, -640, 1000, -860], [1130, -500, 900, -760], [1300, -560, 1000, -800]] },
    { rally: [[480, 690, 592, 680], [470, 960, 592, 990], [400, 760, 592, 690], [380, 640, 592, 670], [420, 1030, 592, 990]],
      plant: [[760, 740], [880, 870], [940, 720]],
      hold: [[992, 608, 640, 680], [736, 800, 650, 672], [992, 992, 640, 985], [1056, 992, 640, 690], [672, 864, 640, 980]],
      guard: [[680, 720, 1100, 600], [530, 680, 900, 760], [700, 1080, 1090, 800], [900, 1060, 1100, 640], [660, 900, 1090, 640]],
      stage: [[1180, 560, 1000, 760], [1250, 620, 1000, 780], [1120, 520, 900, 740], [1300, 540, 1000, 700]] },
  ],
  mid: [[1124, -222, 1050, -60], [1124, 224, 1050, 60]], // round the corner of the long lane's mouth: standing in it he met all of them at once, from afar
  safe: [[0, 0], [-600, -60], [0, 680], [-200, -760], [1430, 1000], [1430, -1000], [1420, 0]],
};

// Far beyond the walls: a ring of houses, minarets, two domed halls and the desert.
function skyline({ m, L, LAYER, ring, dome, minaret, plain }) {
  ring();
  minaret(2950, -900, 1220, 62, LAYER.cream); minaret(3300, 700, 1050, 56, LAYER.tan); minaret(-2900, 420, 1120, 60, LAYER.cream); minaret(-1700, -2700, 1260, 64, LAYER.tan); minaret(900, -2550, 1150, 58, LAYER.cream); minaret(-600, 2750, 1080, 58, LAYER.rose);
  m.box(2500, -520, 3000, 60, 0, 560, LAYER.cream, 256, L); dome(2750, -230, 640, 235, LAYER.metal, 1.05); dome(2570, 120, 520, 95, LAYER.metal); dome(2570, -580, 520, 95, LAYER.metal);
  m.box(-500, -2900, 60, -2450, 0, 600, LAYER.tan, 256, L); dome(-220, -2675, 670, 200, LAYER.cream, 1.05);
  plain([[-9000, -9000, 9000, -1340], [-9000, 1340, 9000, 9000], [-9000, -1340, -1720, 1340], [1720, -1340, 9000, 1340]]);
}

export default {
  bounds, lamps, palms, places, poi, plan, build, skyline,
  // Where the bomb can go. Both sites lie on the defenders' half: two or three ways in, cover inside, and a yard that joins them.
  sites: [{ name: 'A', x0: 700, z0: -1040, x1: 1030, z1: -725 }, { name: 'B', x0: 690, z0: 655, x1: 1030, z1: 965 }],
  spawns: [{ x0: -1536, z0: -620, x1: -1180, z1: 620 }, { x0: 1180, z0: -620, x1: 1536, z1: 620 }], // attackers, defenders
  indoor: [{ x0: -448, z0: 512, x1: 576, z1: 1152 }], // the market hall echoes
  shafts: [[[-96, 224, 700], [320, 0, 0], [0, 0, 280]]], // the opening in the market's roof, see decor.js
  ways: [[-1500, -480, -1130, -80, 'path'], [-1390, 260, -1130, 460, 'path'], [-1180, 640, -520, 670, 'ruts'], [-1060, -760, -740, -845, 'ruts'], [-640, -845, -280, -790, 'ruts'], [640, 670, 1060, 660, 'ruts'], [700, -870, 1140, -820, 'ruts'], [1150, 480, 1420, 120, 'path']],
  // strings of pennants: from, to, sag
  bunting: [[[-700, 232, -256], [-560, 226, 192], 46], [[-330, 238, -256], [-420, 226, 192], 46], [[560, 246, -256], [470, 262, 192], 50], [[-420, 250, -1152], [-360, 240, -576], 60], [[420, 250, -1152], [500, 240, -576], 60], [[-1330, 180, 150], [-1536, 210, 260], 26]],
  // menu camera: from, to, look at
  shots: [[-1040, 150, 130, -760, 130, 60, 200, 90, -90], [-600, 190, -640, -420, 150, -700, 120, 70, -1010], [1040, 170, -100, 800, 190, -60, 100, 60, 0], [-1350, 120, 900, -1180, 110, 760, -200, 150, 500]],
  open: [-600, 40, -20], // clear ground, where effects and falling bodies are rehearsed while loading
};
