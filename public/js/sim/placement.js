// Where the clutter goes: [type, x, z, turn, { from, up, lean, tint }]. Kept against walls, on tables, by crates: never in
// the middle of a lane. Heights are found by looking down from `from` (default 60), so tables, platforms and wall tops
// need no numbers of their own. `up` adds height (things on things), `lean` tips a board against a wall by that angle.
const N = Math.PI / 2, S = -Math.PI / 2, E = 0, W = Math.PI; // the side the wall is on, for leaning boards

export const PLACES = [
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
];

// loose fruit, heaped in the trays: tray centre, how many, which kind
const heap = (x, z, turn, n, tint, from) => {
  const spots = [[-6.2, -3.2], [-2.6, -3.4], [1.1, -3.1], [4.9, -3.3], [-6.4, .4], [-2.8, .2], [.9, .5], [4.6, .3], [-6.1, 3.7], [-2.4, 3.6], [1.3, 3.8], [5.0, 3.5], [-4.4, -1.5], [2.9, -1.4]], c = Math.cos(turn), s = Math.sin(turn);
  for (let i = 0; i < n; i++) { const [a, b] = spots[i]; PLACES.push(['fruit', x + a * c + b * s, z - a * s + b * c, i * 1.7, { from: from ?? 60, up: i < 12 ? .55 : 3.3, tint }]); }
};
heap(100, -1132, .06, 7, 0, 120); heap(-222, 1100, .05, 9, 0); heap(-199, 1101, -.03, 8, 1); heap(299, 576, .04, 7, 2);
for (const p of PLACES) if (p[1] > 60 && p[1] < 180 && p[2] < -1040) (p[4] ||= {}).from = 120; // the raised court is 64 high
