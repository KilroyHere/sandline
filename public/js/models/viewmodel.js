// First-person arms and weapon.
//
// The gun group sits at a per-weapon hip pose. Hands are children of the gun and move between named
// anchors (grip, magazine, bolt...), so they stay glued to what they hold whatever the gun does. Forearms
// are aimed every frame from the wrist to a shoulder-side elbow point. Actions (draw, reload, bolt pull,
// inspect, melee, throw) are keyframe tracks; bob, sway, kick and landing are springs added on top.
import * as THREE from '../vendor/three.module.min.js';
import { gunGeometry } from './guns.js';
import { W, WEAPONS, WEAPON_IDS, isGun, isNade } from '../weapons.js';
import { handGeometry, sleeveGeometry, HandMorph } from './hands.js';
import { Spring, Track, approach, clamp, stepLength } from './anim.js';

const RAD = Math.PI / 180;
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _m = new THREE.Matrix4();
const quat = (x, y, z) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z));
const basis = (x, y, z) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(...x), new THREE.Vector3(...y), new THREE.Vector3(...z)));

// Hand orientations in gun space, see hands.js for the wrap frame.
const UNDER = basis([0, 1, 0], [0, 0, -1], [-1, 0, 0]);  // left hand cupping a fore-end from below
const OVER = basis([0, -1, 0], [0, 0, 1], [-1, 0, 0]);   // left hand reaching over the top
const KNOB = basis([0, 1, 0], [-1, 0, 0], [0, 0, 1]);    // right hand on a bolt knob
const HILT = basis([1, 0, 0], [0, 0, -1], [0, 1, 0]);    // right hand round a handle lying along the barrel axis
const under = (roll, pitch) => quat(0, 0, roll).multiply(UNDER).multiply(quat(pitch, 0, 0));
const over = (roll, pitch) => quat(0, 0, roll).multiply(OVER).multiply(quat(pitch, 0, 0));
const anchor = (pose, pos, rotation) => ({ pose, pos, rotation });

const RIFLE_GRIP = anchor('grip', [0, 0, 0.42], quat(-0.2, 0, 0));
const PISTOL_GRIP = anchor('grip', [0, -0.1, 0.45], quat(-0.2, 0, 0));
const SUPPORT = anchor('support', [0, -0.45, 0.45], quat(-0.22, -0.3, 0));
const PISTOL_MAG = anchor('mag', [0, -4.3, 1.1], quat(-0.2, -0.5, 0));

/** Grip anchors per weapon, shared with the third-person model. */
export const ANCHORS = [
  { grip: RIFLE_GRIP, rest: anchor('guard', [0, 2.75, -11.2], under(0.5, 0.45)), mag: anchor('mag', [0, -1.6, -5.0], quat(0.32, -0.75, 0)), rack: anchor('over', [0.2, 3.7, -5.9], over(0.75, -0.3)) },
  { grip: RIFLE_GRIP, rest: anchor('guard', [0, 3.25, -10.4], under(0.5, 0.45)), mag: anchor('mag', [0, -2.4, -4.7], quat(0.2, -0.75, 0)), rack: anchor('flat', [1.0, 2.2, -2.8], quat(0.35, -0.12, 0)) },
  { grip: RIFLE_GRIP, rest: anchor('guard', [0, 2.3, -10.4], under(0.5, 0.45)), mag: anchor('mag', [0, -0.7, -5.4], quat(0.05, -0.75, 0)), knob: anchor('knob', [2.0, 2.35, 1.5], quat(0, 0.25, -0.35).multiply(KNOB)) },
  { grip: RIFLE_GRIP, rest: anchor('fore', [0, 0.35, -6.2], quat(0.05, -0.6, 0)), mag: anchor('mag', [0, -5.8, 0.2], quat(0, -0.6, 0)), rack: anchor('over', [0, 3.45, -4.7], over(0.7, -0.3)) },
  { grip: PISTOL_GRIP, rest: SUPPORT, mag: PISTOL_MAG, rack: anchor('over', [0, 3.0, 1.0], over(0.7, -0.3)) },
  { grip: PISTOL_GRIP, rest: SUPPORT, mag: PISTOL_MAG, rack: anchor('over', [0, 2.7, 0.9], over(0.7, -0.3)) },
  { grip: anchor('fist', [0, 0, 0], HILT.clone().multiply(quat(0.5, 0, 0))), rest: null },
  { grip: anchor('ball', [0, 0, 0], quat(0, 0, 0)), rest: null, pin: anchor('knob', [-1.5, 2.1, 0.1], quat(0, -0.9, 0.9)) },
  { grip: anchor('tube', [0, -0.1, 0], quat(0, 0, 0)), rest: null, pin: anchor('knob', [-1.5, 2.35, 0.1], quat(0, -0.9, 0.9)) },
  { grip: anchor('can', [0, -0.4, 0], quat(0, 0, 0)), rest: null, pin: anchor('knob', [-1.5, 2.6, 0.1], quat(0, -0.9, 0.9)) },
];
const PUMP = anchor('guard', [0, 2.12, -11.6], under(0.5, 0.45));
ANCHORS[W.NOVA] = { grip: RIFLE_GRIP, rest: PUMP, mag: anchor('knob', [0, 1.1, -5.05], under(0.5, 0.3)), rack: PUMP };
ANCHORS[W.SCOUT] = { ...ANCHORS[2], mag: anchor('mag', [0, -1.2, -5.0], quat(0.05, -0.75, 0)) };
ANCHORS[W.GLOCK] = { ...ANCHORS[5] };
ANCHORS[W.GALIL] = { ...ANCHORS[0], rest: anchor('guard', [0, 2.75, -11.4], under(0.5, 0.45)), mag: anchor('mag', [0, -1.9, -5.0], quat(0.25, -0.75, 0)) };
/** Relative heft: heavy guns lag further behind the view, swing slower and settle later. */
const HEFT = [1, 0.9, 1.45, 0.72, 0.55, 0.45, 0.3, 0.32, 0.3, 0.35]; HEFT[W.NOVA] = 1.1; HEFT[W.SCOUT] = 1; HEFT[W.GLOCK] = 0.42; HEFT[W.GALIL] = 0.98;
const AWAY = anchor('mag', [-11, -24, 2], quat(0.6, -0.6, 0));

// Hip pose [x, y, z, pitch, yaw, roll], kick peaks [back, up, muzzle rise, roll] and draw time in seconds.
export const HOLD = [
  { hip: [5.2, -6.9, -11.6, 0.0, 0.082, -0.035], kick: [1.15, 0.07, 0.034, 0.03], draw: 0.75 },
  { hip: [5.2, -7.1, -11.8, 0.0, 0.08, -0.03], kick: [0.95, 0.06, 0.028, 0.025], draw: 0.75 },
  { hip: [5.3, -7.9, -12.4, 0.0, 0.07, -0.03], kick: [2.0, 0.2, 0.075, 0.03], draw: 0.95 },
  { hip: [4.8, -6.1, -12.2, 0.0, 0.08, -0.03], kick: [0.72, 0.05, 0.024, 0.026], draw: 0.6 },
  { hip: [3.9, -5.3, -17.2, 0.02, 0.09, 0], kick: [1.3, 0.35, 0.2, 0.03], draw: 0.6 },
  { hip: [3.9, -5.2, -17.2, 0.02, 0.09, 0], kick: [0.9, 0.15, 0.09, 0.02], draw: 0.5 },
  { hip: [5.5, -4.9, -15.4, 0.95, 0.35, 0.35], kick: [0, 0, 0, 0], draw: 0.45 },
  { hip: [5.2, -5.0, -15.6, -0.1, 0.35, -0.1], kick: [0, 0, 0, 0], draw: 0.45 },
  { hip: [5.2, -5.0, -15.6, -0.1, 0.35, -0.1], kick: [0, 0, 0, 0], draw: 0.45 },
  { hip: [5.2, -5.0, -15.6, -0.1, 0.35, -0.1], kick: [0, 0, 0, 0], draw: 0.45 },
];
HOLD[W.NOVA] = { hip: [5.2, -6.9, -11.8, 0.0, 0.08, -0.035], kick: [1.9, 0.22, 0.085, 0.035], draw: 0.8 };
HOLD[W.SCOUT] = { hip: [5.3, -7.5, -12.2, 0.0, 0.07, -0.03], kick: [1.5, 0.15, 0.055, 0.03], draw: 0.85 };
HOLD[W.GLOCK] = { hip: [3.9, -5.2, -17.2, 0.02, 0.09, 0], kick: [0.95, 0.2, 0.12, 0.025], draw: 0.5 };
HOLD[W.GALIL] = { hip: [5.2, -7.0, -11.7, 0.0, 0.082, -0.035], kick: [1.05, 0.065, 0.03, 0.028], draw: 0.75 };

// ---- Action tracks. Time runs 0..1 over the action. gun: [t, x, y, z, pitch, yaw, roll] added to the hip pose.
// hands: [t, anchor name, dx, dy, dz]. bolt: [t, slide 0..1, lift 0..1]. mag: [t, dx, dy, dz]. tilt: [t, magazine angle].
// shut: when a bolt that locked open on the last round goes home.
const RIFLE_RELOAD = {
  gun: [[0, 0, 0, 0, 0, 0, 0], [0.11, -0.8, 1.7, 0.6, 0.3, 0.12, -0.42], [0.3, -1.0, 1.4, 0.8, 0.25, 0.14, -0.48], [0.52, -1.0, 1.7, 0.7, 0.3, 0.16, -0.5], [0.64, -0.9, 1.6, 0.8, 0.24, 0.14, -0.42], [0.74, -0.8, 1.2, 0.4, 0.12, 0.2, 0.16], [0.83, -0.7, 0.9, 1.0, 0.16, 0.16, 0.12], [1, 0, 0, 0, 0, 0, 0]],
  left: [[0, 'rest', 0, 0, 0], [0.15, 'mag', 0, 0, 0], [0.175, 'mag', 0, 0, 0], [0.25, 'mag', 0, -6, 1.5], [0.34, 'mag', -3, -17, 4], [0.42, 'mag', -3, -17, 4], [0.54, 'mag', 0, -2.4, -0.5], [0.59, 'mag', 0, 0, 0], [0.615, 'mag', 0, 0, 0], [0.69, 'rack', -2.6, -0.6, 0], [0.75, 'rack', 0, 0, 0], [0.775, 'rack', 0, 0, 0], [0.825, 'rack', 0, 0, 1], [0.87, 'rack', -1.8, 0, 0.9], [1, 'rest', 0, 0, 0]],
  bolt: [[0, 0, 0], [0.77, 0, 0], [0.82, 1, 0], [0.835, 1, 0], [0.855, 0, 0], [1, 0, 0]],
  tilt: [[0, 0], [0.16, 0], [0.2, 0.34], [0.34, 0.3], [0.42, 0.3], [0.54, 0.36], [0.595, 0], [1, 0]], // the magazine rocks out and in on its front lip
  hits: [[0.17, 0.25], [0.59, 0.7], [0.855, -0.6]],
};
// The carbine's bolt is dropped with a palm slap on the catch instead of a rack.
const CARBINE_RELOAD = {
  ...RIFLE_RELOAD,
  left: [...RIFLE_RELOAD.left.slice(0, 9), [0.75, 'rack', -2.2, 0.2, 0.3], [0.8, 'rack', 0, 0, 0], [0.84, 'rack', 0, 0, 0], [1, 'rest', 0, 0, 0]],
  bolt: null, shut: 0.815,
  tilt: [[0, 0], [0.2, 0], [0.34, -0.25], [0.42, -0.25], [0.54, 0], [1, 0]],
  hits: [[0.17, 0.25], [0.59, 0.7], [0.8, -0.6]],
};
const PISTOL_RELOAD = {
  gun: [[0, 0, 0, 0, 0, 0, 0], [0.12, -0.8, 1.8, 1.0, 0.32, 0.2, -0.38], [0.5, -0.9, 2.0, 1.0, 0.3, 0.24, -0.42], [0.64, -0.8, 1.7, 1.0, 0.22, 0.2, -0.32], [0.74, -0.9, 1.2, 0.8, 0.06, 0.24, -0.1], [0.83, -0.8, 1.1, 1.3, 0.12, 0.2, -0.1], [1, 0, 0, 0, 0, 0, 0]],
  left: [[0, 'rest', 0, 0, 0], [0.12, 'mag', -2, -4, 1], [0.24, 'mag', -3, -10, 2], [0.38, 'mag', -2, -10, 2], [0.52, 'mag', 0, -2.6, 0.5], [0.58, 'mag', 0, 0, 0], [0.6, 'mag', 0, 0, 0], [0.69, 'rack', -2.6, -0.6, 0], [0.75, 'rack', 0, 0, 0], [0.775, 'rack', 0, 0, 0], [0.825, 'rack', 0, 0, 1], [0.87, 'rack', -1.8, 0, 0.9], [1, 'rest', 0, 0, 0]],
  bolt: RIFLE_RELOAD.bolt, shut: 0.835,
  mag: [[0, 0, 0, 0], [0.1, 0, 0, 0], [0.17, 0, -3.5, 0.7], [0.24, 0, -16, 3], [0.3, -2, -16, 2], [0.38, -2, -10, 2], [0.52, 0, -2.6, 0.5], [0.58, 0, 0, 0], [1, 0, 0, 0]],
  hits: [[0.1, -0.2], [0.58, 0.8], [0.855, -0.6]],
};
const SMG_RELOAD = { ...PISTOL_RELOAD, gun: PISTOL_RELOAD.gun.map(([t, x, y, ...r]) => [t, x * 1.6, y * 1.8, ...r]) };
const boltCycle = (a, b) => { // right-hand bolt pull spread over a..b
  const t = u => a + (b - a) * u;
  return {
    right: [[t(0), 'grip', 0, 0, 0], [t(0.2), 'knob', 0, 0, 0], [t(0.34), 'knob', 0.14, 1.9, 0], [t(0.5), 'knob', 0.14, 1.9, 1], [t(0.56), 'knob', 0.14, 1.9, 1], [t(0.7), 'knob', 0.14, 1.9, 0], [t(0.82), 'knob', 0, 0, 0], [t(1), 'grip', 0, 0, 0]],
    bolt: [[t(0), 0, 0], [t(0.2), 0, 0], [t(0.34), 0, 1], [t(0.5), 1, 1], [t(0.56), 1, 1], [t(0.7), 0, 1], [t(0.82), 0, 0], [t(1), 0, 0]],
    hits: [[t(0.34), 0.2], [t(0.5), -0.7], [t(0.7), 0.6], [t(0.82), 0.3]],
  };
};
const SNIPER_RELOAD = {
  gun: [[0, 0, 0, 0, 0, 0, 0], [0.1, -0.8, 1.6, 0.4, 0.22, 0.1, -0.36], [0.45, -0.9, 1.6, 0.6, 0.22, 0.12, -0.4], [0.6, -0.8, 1.3, 0.6, 0.18, 0.1, -0.3], [0.7, -2.4, 1.1, -1.6, 0.06, 0.1, 0.22], [0.9, -2.4, 1.0, -1.4, 0.06, 0.1, 0.2], [1, 0, 0, 0, 0, 0, 0]],
  left: [[0, 'rest', 0, 0, 0], [0.11, 'mag', 0, 0, 0], [0.15, 'mag', 0, 0, 0], [0.22, 'mag', 0, -6, 1.5], [0.3, 'mag', -3, -16, 4], [0.36, 'mag', -3, -16, 4], [0.47, 'mag', 0, -2.4, 0], [0.52, 'mag', 0, 0, 0], [0.57, 'mag', 0, 0, 0], [0.68, 'rest', 0, 0, 0], [1, 'rest', 0, 0, 0]],
  ...boltCycle(0.64, 0.98),
};
SNIPER_RELOAD.hits = [[0.15, 0.2], [0.52, 0.7], ...SNIPER_RELOAD.hits];
const BOLT_PULL = {
  gun: [[0, 0, 0, 0, 0, 0, 0], [0.22, -2.0, 1.0, -1.6, 0.05, 0.06, 0.18], [0.5, -2.2, 1.0, -0.9, 0.08, 0.05, 0.22], [0.75, -2.0, 1.0, -1.7, 0.04, 0.06, 0.18], [1, 0, 0, 0, 0, 0, 0]],
  ...boltCycle(0.04, 0.98),
};
// The left hand works the pump without letting go of it.
const PUMP_PULL = {
  gun: [[0, 0, 0, 0, 0, 0, 0], [0.24, -0.25, 0.25, 0.1, 0.05, 0.02, -0.06], [0.46, -0.3, 0.1, 0.5, 0.03, 0.03, -0.09], [0.72, -0.1, 0.05, -0.25, 0.01, 0.01, -0.03], [1, 0, 0, 0, 0, 0, 0]],
  left: [[0, 'rack', 0, 0, 0], [0.16, 'rack', 0, 0, 0], [0.42, 'rack', 0, 0, 1], [0.5, 'rack', 0, 0, 1], [0.74, 'rack', 0, 0, 0], [1, 'rest', 0, 0, 0]],
  bolt: [[0, 0, 0], [0.16, 0, 0], [0.42, 1, 0], [0.5, 1, 0], [0.74, 0, 0], [1, 0, 0]],
  hits: [[0.42, 0.5], [0.74, -0.6]],
};
/** n shells pushed into the port one by one, at the times Arsenal counts them; an empty gun is pumped at the end. */
function shellReload(n, [first, each, last], empty) {
  const sec = first + n * each + last, t = s => s / sec, end = first + n * each, OUT = [-1.5, -9.5, 3], held = ([x, y, z]) => [x, y - 1.35, z], NEAR = [0, -1.2, 1.3], hits = [], left = [[0, 'rest', 0, 0, 0]], mag = [[0, 0, 0, 0]];
  for (let i = 0; i < n; i++) {
    const s = first + i * each; // the thumb pushes the shell in and it stays there until the hand is out of sight, then the next one starts from there
    left.push([t(s + each * 0.1), 'mag', ...OUT], [t(s + each * 0.68), 'mag', ...NEAR], [t(s + each * 0.92), 'mag', 0, 0, 0], [t(s + each), 'mag', 0, 0, 0]);
    mag.push([t(s + each * 0.09), 0, 0, 0], [t(s + each * 0.1), ...held(OUT)], [t(s + each * 0.68), ...held(NEAR)], [t(s + each * 0.8), ...held([0, 0, 0.7])], [t(s + each * 0.92), 0, 0, 0]); hits.push([t(s + each * 0.92), 0.4]);
  }
  mag.push([1, 0, 0, 0]);
  const tail = empty ? [[0.18, 0], [0.3, 1], [0.34, 1], [0.44, 0]] : [];
  left.push([t(end + 0.16), 'rest', 0, 0, 0], ...tail.map(([s, back]) => [t(end + s), 'rack', 0, 0, back]), [1, 'rest', 0, 0, 0]); if (empty) hits.push([t(end + 0.3), 0.5], [t(end + 0.44), -0.6]);
  return {
    gun: [[0, 0, 0, 0, 0, 0, 0], [t(first * 0.8), -1.0, 1.9, 0.4, 0.2, 0.1, -0.5], [t((first + end) / 2), -1.1, 2.1, 0.5, 0.23, 0.12, -0.54], [t(end), -1.0, 1.8, 0.4, 0.18, 0.1, -0.46], [t(end + 0.2), -0.4, 0.6, 0.2, 0.05, 0.04, -0.12], [1, 0, 0, 0, 0, 0, 0]],
    left, mag, hits, bolt: empty ? [[0, 0, 0], ...tail.map(([s, back]) => [t(end + s), back, 0]), [1, 0, 0]] : null,
  };
}
// The right hand brings the gun up, the left reaches it a moment later and takes the weight.
const DRAW = {
  gun: [[0, 1.5, -9, 3, -0.55, -0.35, 0.35], [0.5, -0.1, 0.1, 0.1, 0.07, 0.03, 0.05], [0.68, 0.05, 0.28, -0.1, 0.03, 0.01, -0.03], [1, 0, 0, 0, 0, 0, 0]],
  left: [[0, 'rest', -4, -8, 4], [0.36, 'rest', -2.6, -4.2, 2.5], [0.62, 'rest', 0, 0, 0], [1, 'rest', 0, 0, 0]],
  hits: [[0.62, 0.3]],
};
const DRAW_ONE = { gun: DRAW.gun };
const INSPECT = { gun: [[0, 0, 0, 0, 0, 0, 0], [0.16, -2.6, 1.8, -1.5, 0.35, 0.55, -0.35], [0.4, -2.8, 2.0, -1.5, 0.4, 0.62, -0.42], [0.56, -2.0, 1.6, -4.5, 0.5, -0.12, 0.9], [0.82, -2.0, 1.5, -4.5, 0.52, -0.16, 0.98], [1, 0, 0, 0, 0, 0, 0]] };
const KNIFE_INSPECT = { gun: [[0, 0, 0, 0, 0, 0, 0], [0.2, -2.5, 1.4, -1, -0.25, 0.6, 0.3], [0.45, -2.6, 1.5, -1, -0.3, 0.7, 1.2], [0.7, -2.4, 1.4, -1, 0.1, 0.2, -0.7], [1, 0, 0, 0, 0, 0, 0]] };
const SLASH_A = { gun: [[0, 0, 0, 0, 0, 0, 0], [0.16, 2.2, 2.2, 0.5, -0.2, -0.5, -0.9], [0.4, -8.5, 0.6, -4, -0.7, 0.8, -1.4], [0.55, -10, -1.5, -2.5, -0.75, 1.0, -1.5], [1, 0, 0, 0, 0, 0, 0]] };
const SLASH_B = { gun: [[0, 0, 0, 0, 0, 0, 0], [0.18, -7, 1.5, 0, -0.35, 0.9, -1.0], [0.42, 1.5, 2.5, -4, -0.7, -0.4, -1.2], [0.56, 3.5, 1.5, -2, -0.6, -0.7, -1.1], [1, 0, 0, 0, 0, 0, 0]] };
const STAB = { gun: [[0, 0, 0, 0, 0, 0, 0], [0.26, 0.6, 0.8, 3.0, -0.5, 0.05, -1.0], [0.42, -4.2, 2.0, -8, -0.85, 0.1, -1.6], [0.55, -4.0, 1.7, -6.5, -0.8, 0.1, -1.5], [1, 0, 0, 0, 0, 0, 0]] };
const THROW = {
  gun: [[0, 0, 0, 0, 0, 0, 0], [0.1, -2.0, 1.4, 0, 0.1, 0.1, 0], [0.18, -1.6, 1.4, 0, 0.1, -0.05, -0.05], [0.29, 1.5, 4.0, 4.0, 0.8, -0.2, -0.2], [0.4, -3, 5.0, -7, -0.6, 0.1, 0], [0.53, -4, -5, -7, -1.3, 0.2, 0], [0.64, 0, -11, 2, -0.6, 0, 0], [1, 0, 0, 0, 0, 0, 0]],
  left: [[0, 'away', 0, 0, 0], [0.1, 'pin', 0, 0, 0], [0.13, 'pin', 0, 0, 0], [0.19, 'pin', -3.5, 0.8, 1], [0.32, 'away', 0, 0, 0], [1, 'away', 0, 0, 0]],
  release: 0.4,
};
const PIN_OUT = 0.13, PIN_GONE = 0.32, NEXT_NADE = 0.66; // fractions of the throw
/** Seconds from throwNade() until the grenade leaves the hand. */
export const THROW_TIME = 0.8, THROW_RELEASE = THROW_TIME * THROW.release;

const RELOADS = [RIFLE_RELOAD, CARBINE_RELOAD, SNIPER_RELOAD, SMG_RELOAD, PISTOL_RELOAD, PISTOL_RELOAD]; RELOADS[W.SCOUT] = SNIPER_RELOAD; RELOADS[W.GLOCK] = PISTOL_RELOAD; RELOADS[W.GALIL] = RIFLE_RELOAD;
// Worked by hand after each shot: the motion, seconds after the shot when it starts, and how long it takes.
const CYCLES = []; CYCLES[2] = [BOLT_PULL, 0.2, 1.05]; CYCLES[W.SCOUT] = [BOLT_PULL, 0.2, 0.95]; CYCLES[W.NOVA] = [PUMP_PULL, 0.12, 0.6];

/** Hand track: anchors resolved to where the wrist is and how the hand is turned, with the grip it leaves and the one it takes. */
class HandTrack {
  constructor(rows, anchors, left, travel) {
    this.times = new Float32Array(rows.map(r => r[0]));
    this.hand = rows.map(r => handGeometry(anchors[r[1]].pose, left));
    this.rot = rows.map((r, i) => anchors[r[1]].rotation.clone().multiply(this.hand[i].rot));
    this.pos = rows.map((r, i) => { const a = anchors[r[1]]; return this.hand[i].pos.clone().applyQuaternion(a.rotation).add(_a.set(a.pos[0] + r[2], a.pos[1] + r[3], a.pos[2] + r[4] * (r[1] === 'rack' || r[1] === 'knob' ? travel : 1))); });
  }
  sample(t, pose) {
    const times = this.times, n = times.length;
    let i = 0;
    while (i < n - 2 && t >= times[i + 1]) i++;
    let u = clamp((t - times[i]) / (times[i + 1] - times[i]), 0, 1);
    u = u * u * (3 - 2 * u);
    pose.pos.lerpVectors(this.pos[i], this.pos[i + 1], u);
    pose.rot.slerpQuaternions(this.rot[i], this.rot[i + 1], u);
    pose.hand = this.hand[i]; pose.next = this.hand[i + 1]; pose.turn = u;
  }
}

const compile = (def, w) => {
  if (!def) return null;
  if (def.compiled?.[w]) return def.compiled[w];
  const a = { ...ANCHORS[w], away: AWAY }, travel = gunGeometry(w).travel;
  a.rest = a.rest || AWAY;
  const out = {
    gun: new Track(def.gun),
    left: def.left ? new HandTrack(def.left, a, true, travel) : null,
    right: def.right ? new HandTrack(def.right, a, false, travel) : null,
    bolt: def.bolt ? new Track(def.bolt) : null,
    mag: def.mag ? new Track(def.mag) : def.left?.some(r => r[1] === 'mag') ? new Track([[0, 0, 0, 0], ...def.left.filter(r => r[1] === 'mag').map(r => [r[0], r[2], r[3], r[4]]), [1, 0, 0, 0]]) : null,
    hits: def.hits || [], tilt: def.tilt ? new Track(def.tilt) : null, shut: def.shut || 0,
    release: def.release || 0,
  };
  (def.compiled ||= [])[w] = out;
  return out;
};

const newPose = () => ({ pos: new THREE.Vector3(), rot: new THREE.Quaternion(), hand: null, next: null, turn: 0 });
const nearer = pose => (pose.turn < 0.5 ? pose.hand : pose.next) || pose.hand;
const LIFT = 0.9; // radians the bolt handle turns before it can slide back
// Arms in view space: shoulders sit below and beside the eye, elbows drop down and out.
const SHOULDER_L = new THREE.Vector3(-8, -11, 8), SHOULDER_R = new THREE.Vector3(9, -12, 16), POLE_L = new THREE.Vector3(-0.3, -1, 0.1), POLE_R = new THREE.Vector3(0.5, -1, 0.1), UPPER = 11.5, FORE = 10.5;
const LIP_Y = 1.9, LIP_Z = -5.7, X_AXIS = new THREE.Vector3(1, 0, 0), _q = new THREE.Quaternion(), _r = new THREE.Quaternion();
const EASE = 1.1; // how far the elbow goes out of its way to keep the wrist straight

export class ViewModel {
  constructor(scene, material, fov = 54) {
    this.fov = fov; // vertical field of view of the camera that draws `scene`
    this.light = { sun: 1, r: 0.5, g: 0.5, b: 0.5 };
    this.root = new THREE.Group();
    this.gun = new THREE.Group();
    this.root.add(this.gun);
    scene.add(this.root);
    const mesh = parent => {
      const m = new THREE.Mesh(undefined, material);
      m.frustumCulled = false;
      m.userData.light = this.light;
      parent.add(m);
      return m;
    };
    this.body = mesh(this.gun); this.mag = mesh(this.gun); this.bolt = mesh(this.gun);
    this.handR = mesh(this.gun); this.handL = mesh(this.gun);
    this.armR = mesh(this.root); this.armL = mesh(this.root);
    this.setTeam(0);

    // Pre-compile every track so nothing is built during play.
    this.tracks = []; for (const w of WEAPON_IDS) { const { shells, mag } = WEAPONS[w], loads = shells ? Array.from({ length: mag }, (_, i) => compile(shellReload(i + 1, shells, i + 1 === mag), w)) : null; this.tracks[w] = {
      draw: compile(isGun(w) ? DRAW : DRAW_ONE, w), reload: loads ? loads[mag - 1] : compile(RELOADS[w], w), cycle: compile(CYCLES[w]?.[0], w),
      inspect: compile(w === 6 ? KNIFE_INSPECT : INSPECT, w), slashA: w === 6 ? compile(SLASH_A, w) : null, slashB: w === 6 ? compile(SLASH_B, w) : null,
      stab: w === 6 ? compile(STAB, w) : null, throw: isNade(w) ? compile(THROW, w) : null,
      rest: compile({ gun: DRAW.gun, left: [[0, 'rest', 0, 0, 0], [1, 'rest', 0, 0, 0]], right: [[0, 'grip', 0, 0, 0], [1, 'grip', 0, 0, 0]] }, w),
    }; this.tracks[w].loads = loads; }
    this.squeeze = handGeometry('pull', false); this.gripHand = handGeometry('grip', false); this.morphL = new HandMorph(true); this.morphR = new HandMorph(false);
    this.preload(scene, material);

    this.kickZ = new Spring(26, 0.55); this.kickY = new Spring(24, 0.5); this.kickP = new Spring(20, 0.5); this.kickR = new Spring(18, 0.35);
    this.swayX = new Spring(13, 0.6); this.swayY = new Spring(13, 0.6); this.roll = new Spring(11, 0.55); this.kickX = new Spring(19, 0.45);
    this.air = new Spring(12, 0.7); this.land = new Spring(15, 0.45); this.crouch = new Spring(11, 0.75); this.jolt = new Spring(24, 0.4);
    this.surge = new Spring(9, 0.6); this.strafe = new Spring(8, 0.65); this.push = new Spring(9, 0.7); // the gun trails the body when it starts, stops or sidesteps; shoulder gives under sustained fire
    this.springs = [this.kickZ, this.kickY, this.kickP, this.kickR, this.swayX, this.swayY, this.roll, this.air, this.land, this.crouch, this.jolt, this.surge, this.strafe, this.push, this.kickX];

    this.pose = new Float32Array(6); this.held = new Float32Array(6);   // action offset; pose captured when interrupted
    this.magPos = new Float32Array(3); this.magTilt = new Float32Array(1); this.shots = 0; this.locked = 0; this.boltPos = new Float32Array(2);
    this.left = newPose(); this.right = newPose(); this.heldLeft = newPose(); this.heldRight = newPose();
    this.blend = 0;                                                     // weight of the captured pose
    this.action = null; this.time = 0; this.length = 1; this.hit = 0;
    this.phase = 0; this.stride = 0; this.clock = 0; this.sinceShot = 9; this.fallSpeed = 0; this.grounded = true; this.lookX = 0; this.lookY = 0; this.lastSpeed = 0; this.accel = 0;
    this.flip = false; this.visible = true; this.queueCycle = 0;
    this.equip(0);
    this.update(1e-4, { ground: true }); // gives every mesh its geometry before the first render
  }

  /** Puts every hand shape in the first drawn frame, behind the eye, so none is uploaded in the middle of a reload. */
  preload(scene, material) {
    const group = new THREE.Group(), seen = new Set(), poses = [this.squeeze, this.morphL, this.morphR]; group.position.z = 60;
    for (const w of WEAPON_IDS) for (const track of Object.values(this.tracks[w]).flat()) for (const hands of [track?.left, track?.right]) if (hands) poses.push(...hands.hand);
    for (const { geometry } of poses) if (!seen.has(geometry)) { seen.add(geometry); const m = new THREE.Mesh(geometry, material); m.frustumCulled = false; m.userData.light = this.light; group.add(m); }
    group.children.at(-1).onAfterRender = () => { group.visible = false; };
    this.root.add(group);
  }

  /** Sleeve colours: 0 neutral, 1 blue, 2 orange. */
  setTeam(team) { this.armR.geometry = sleeveGeometry(team, false); this.armL.geometry = sleeveGeometry(team, true); }

  setVisible(visible) { this.visible = visible; this.root.visible = visible && !this.scopeHidden; }

  equip(w) {
    const g = gunGeometry(w);
    const heft = Math.pow(HEFT[w], -0.35); // spring rates follow mass
    this.swayX.w = this.swayY.w = 11.5 * heft; this.roll.w = 9.5 * heft; this.air.w = 11 * heft; this.land.w = 13 * heft; this.surge.w = 9 * heft; this.strafe.w = 8 * heft;
    this.weapon = w; this.parts = g; this.set = this.tracks[w];
    this.body.geometry = g.body;
    this.mag.visible = !!g.mag; if (g.mag) this.mag.geometry = g.mag;
    this.bolt.visible = !!g.bolt; if (g.bolt) this.bolt.geometry = g.bolt;
    this.body.visible = true;
    this.queueCycle = 0; this.sinceShot = 9;
    this.start(this.set.draw, HOLD[w].draw);
    this.blend = 0;
  }

  /** Begins an action, easing out of whatever pose the last one left. */
  start(action, seconds) {
    if (this.pose && (this.action || this.blend > 0.05)) { // from rest there is nothing to ease out of
      this.held.set(this.pose);
      this.heldLeft.pos.copy(this.left.pos); this.heldLeft.rot.copy(this.left.rot); this.heldLeft.hand = nearer(this.left);
      this.heldRight.pos.copy(this.right.pos); this.heldRight.rot.copy(this.right.rot); this.heldRight.hand = nearer(this.right);
      this.blend = 1;
    }
    this.action = action; this.time = 0; this.length = Math.max(0.05, seconds); this.hit = 0;
  }

  fire() {
    const w = this.weapon;
    if (w === 6) return this.melee(false);
    if (isNade(w)) return this.throwNade();
    const k = HOLD[w].kick;
    this.kickZ.kick(k[0]); this.push.kick(k[0] * 0.28); this.kickY.kick(k[1]); this.kickP.kick(k[2]);
    this.flip = !this.flip;
    this.kickR.kick(this.flip ? k[3] : -k[3] * 0.6);
    this.shots++; this.kickX.kick(k[2] * 0.55 * Math.sin(this.shots * 2.4 + 0.7)); // no two shots push quite the same way
    this.sinceShot = 0;
    if (this.action) this.start(null, 1);
    if (this.set.cycle) this.queueCycle = CYCLES[w][1]; // let the recoil land before working the bolt
  }

  /** Hit in the leg: the gun drops with the body and is brought back up. */
  stumble(k) { this.land.kick(-0.9 * k); this.roll.kick(0.05 * k * (Math.random() < 0.5 ? -1 : 1)); }
  /** shells: how many go in, for a gun that is loaded one by one. */
  reload(seconds, shells = 0) { const a = this.set.loads?.[clamp(shells, 1, this.set.loads.length) - 1] ?? this.set.reload; if (a) { this.queueCycle = 0; this.loading = a; this.start(a, seconds); } }
  cancelReload() { if (this.action && this.action === this.loading) this.start(null, 1); }
  inspect() { if (!this.action) this.start(this.set.inspect, 3.2); }
  melee(heavy) {
    if (this.weapon !== 6) return;
    this.flip = !this.flip;
    this.start(heavy ? this.set.stab : this.flip ? this.set.slashA : this.set.slashB, heavy ? 0.85 : 0.5);
  }
  throwNade() { if (isNade(this.weapon)) this.start(this.set.throw, THROW_TIME); }

  /** s.ammo (optional): rounds in the magazine; 0 locks the actions that hold open.
   *  s.lookDX, s.lookDY: this frame's look in radians, right and down positive. s.recoilP, s.recoilY: view punch in degrees. */
  update(dt, s) {
    if (dt <= 0) return;
    this.scopeHidden = !!s.scoped && !!WEAPONS[this.weapon].zoom;
    this.root.visible = this.visible && !this.scopeHidden;
    this.clock += dt; this.sinceShot += dt;
    if (this.queueCycle > 0 && (this.queueCycle -= dt) <= 0 && !this.action) this.start(this.set.cycle, CYCLES[this.weapon][2]);
    this.advance(dt);
    this.place(dt, s);
    this.locked = this.parts.hold && s.ammo === 0 && !(this.action?.shut && this.time / this.length > this.action.shut) ? 1 : 0;
    this.arrangeParts();
    this.aimForearm(this.armR, this.handR, SHOULDER_R, POLE_R);
    this.aimForearm(this.armL, this.handL, SHOULDER_L, POLE_L);
  }

  /** Samples the current action into pose, hands, magazine and bolt. */
  advance(dt) {
    let action = this.action, t = 0;
    if (action) {
      this.time += dt;
      t = this.time / this.length;
      for (; this.hit < action.hits.length && t >= action.hits[this.hit][0]; this.hit++) this.jolt.kick(action.hits[this.hit][1] * 0.5);
      if (action === this.set.throw) this.body.visible = t < action.release || t > NEXT_NADE;
      if (t >= 1) action = this.action = null;
    }
    const rest = this.set.rest;
    if (action) action.gun.sample(t, this.pose); else this.pose.fill(0);
    (action?.left || rest.left).sample(t, this.left);
    (action?.right || rest.right).sample(t, this.right);
    if (action?.mag) action.mag.sample(t, this.magPos); else this.magPos.fill(0);
    if (action?.tilt) action.tilt.sample(t, this.magTilt); else this.magTilt[0] = 0;
    if (action?.bolt) action.bolt.sample(t, this.boltPos); else this.boltPos.fill(0);
    if (this.blend > 0.002) {
      this.blend *= Math.exp(-13 * dt);
      const k = this.blend;
      for (let i = 0; i < 6; i++) this.pose[i] += (this.held[i] - this.pose[i]) * k;
      this.left.pos.lerp(this.heldLeft.pos, k); this.left.rot.slerp(this.heldLeft.rot, k);
      this.right.pos.lerp(this.heldRight.pos, k); this.right.rot.slerp(this.heldRight.rot, k);
    }
  }

  /** Adds movement springs and puts the gun group in view space. */
  place(dt, s) {
    const speed = s.speed || 0, ground = !!s.ground, vy = s.vy || 0;
    // Figure-eight walk bob, driven by distance so it stays in step with the feet.
    this.stride += ((ground ? clamp(speed / 250, 0, 1.1) : 0) - this.stride) * approach(9, dt);
    this.phase += dt * speed * Math.PI / stepLength(speed);
    if (s.step >= 0) { let e = s.step - (this.phase / Math.PI + 0.5) % 1; e -= Math.round(e); this.phase += e * Math.PI * approach(5, dt); } // lowest as the foot comes down
    const bob = this.stride * (s.scoped ? 0.2 : 1), ph = this.phase;
    const bobX = Math.sin(ph) * 0.42 * bob, bobY = (Math.cos(ph * 2) * 0.2 - 0.12) * bob, bobZ = Math.sin(ph * 2) * 0.12 * bob;
    // Sway: the gun lags the view. Look deltas are smoothed into a rate first so uneven mouse events don't jitter.
    const rate = approach(28, dt);
    this.lookX += (clamp(-(s.lookDX || 0) / dt, -9, 9) - this.lookX) * rate;
    this.lookY += (clamp(-(s.lookDY || 0) / dt, -7, 7) - this.lookY) * rate;
    const heft = HEFT[this.weapon], steady = s.scoped ? 0.3 : 1, lag = (0.55 + 0.55 * heft) * steady;
    const swayX = this.swayX.step(dt, this.lookX * 0.11 * lag), swayY = this.swayY.step(dt, -this.lookY * 0.1 * lag);
    // Body acceleration: forward and side speed when the caller supplies them, otherwise the change in speed.
    const fwd = s.forward ?? speed, side = s.side ?? 0;
    this.accel += ((ground ? (fwd - this.lastSpeed) / dt : 0) - this.accel) * approach(16, dt); this.lastSpeed = fwd;
    const surge = this.surge.step(dt, clamp(this.accel / 1500, -1, 1) * 0.55 * lag), strafe = this.strafe.step(dt, clamp(side / 250, -1, 1) * steady);
    const roll = this.roll.step(dt, -this.lookX * 0.013 * lag - strafe * 0.035), push = this.push.step(dt);
    // Air time lifts the gun against the fall, landing slams it down.
    if (ground && !this.grounded) this.land.kick(-clamp(-this.fallSpeed / 230, 0.18, 2) * (0.75 + 0.3 * HEFT[this.weapon]));
    this.grounded = ground;
    if (!ground) this.fallSpeed = vy;
    const air = this.air.step(dt, ground ? 0 : clamp(-vy * 0.0022, -0.7, 1.1)), land = this.land.step(dt);
    const duck = this.crouch.step(dt, +s.duck || 0);
    const back = this.kickZ.step(dt), up = this.kickY.step(dt), rise = this.kickP.step(dt), twist = this.kickR.step(dt), jolt = this.jolt.step(dt);
    // Breathing: slow, slightly irregular, deeper just after running.
    this.effort = (this.effort || 0) + (clamp(speed / 250, 0, 1) - (this.effort || 0)) * approach(speed > 100 ? 0.5 : 0.25, dt);
    this.lungs = (this.lungs || 0) + dt * (1.45 + 1.5 * this.effort); const worn = clamp((40 - (s.hp ?? 100)) / 40, 0, 1);
    const calm = 1 - this.stride, breathe = (Math.sin(this.lungs) + 0.35 * Math.sin(this.lungs * 0.57 + 1)) * (0.045 + 0.085 * this.effort + 0.04 * worn) * calm * (s.scoped ? 0.4 : 1), drift = Math.sin(this.clock * 0.61) * 0.03 * calm;

    const h = HOLD[this.weapon].hip, p = this.pose, gun = this.gun;
    gun.position.set(
      h[0] + p[0] + bobX + swayX - duck * 0.45 - strafe * 0.22 + drift,
      h[1] + p[1] + bobY + swayY + air + land + up - duck * 0.25 + jolt * 0.35 + breathe,
      h[2] + p[2] + bobZ + back + push + surge + duck * 0.5);
    gun.rotation.set(
      h[3] + p[3] + rise + swayY * 0.05 - land * 0.035 + air * 0.02 + jolt * 0.05 + (s.recoilP || 0) * RAD * 0.35 + breathe * 0.09 - surge * 0.03 + push * 0.012 + Math.sin(ph * 2 + 0.6) * 0.0055 * bob,
      h[4] + p[4] - swayX * 0.08 + bobX * 0.02 + drift * 0.1 - (s.recoilY || 0) * RAD * 0.35 + this.kickX.step(dt),
      h[5] + p[5] + roll + twist + bobX * 0.045 - duck * 0.07 + jolt * 0.04, 'YXZ');
    gun.updateMatrix();
  }

  /** Magazine, bolt and hand meshes inside the gun group. */
  arrangeParts() {
    const { weapon, parts, bolt, mag, sinceShot } = this;
    // The magazine turns about its front lip and carries the hand that holds it.
    const tilt = this.magTilt[0], m = this.magPos;
    mag.position.set(m[0], m[1], m[2]); mag.rotation.x = tilt;
    if (tilt) {
      const c = Math.cos(tilt), n = Math.sin(tilt), hand = this.left.pos, y = hand.y - m[1] - LIP_Y, z = hand.z - m[2] - LIP_Z;
      mag.position.y += LIP_Y - LIP_Y * c + LIP_Z * n; mag.position.z += LIP_Z - LIP_Y * n - LIP_Z * c;
      hand.y = m[1] + LIP_Y + y * c - z * n; hand.z = m[2] + LIP_Z + y * n + z * c; this.left.rot.premultiply(_q.setFromAxisAngle(X_AXIS, tilt));
    }
    if (isNade(weapon)) { // the pin leaves with the left hand
      const throwing = this.action === this.set.throw, t = this.time / this.length;
      bolt.visible = !throwing || t < PIN_GONE || t > NEXT_NADE;
      bolt.position.set(0, 0, 0);
      if (throwing && t > PIN_OUT && t < PIN_GONE) { bolt.position.subVectors(this.left.pos, this.action.left.pos[1]); }
    } else {
      const blow = parts.manual ? 0 : sinceShot < 0.022 ? sinceShot / 0.022 : clamp(1 - (sinceShot - 0.022) / 0.05, 0, 1);
      const lift = this.boltPos[1] * LIFT, y = parts.axisY;
      bolt.rotation.z = lift;
      bolt.position.set(y * Math.sin(lift), y - y * Math.cos(lift), Math.max(this.boltPos[0], blow, this.locked * 0.92) * parts.travel);
    }
    this.handL.position.copy(this.left.pos); this.handL.quaternion.copy(this.left.rot); this.handL.geometry = this.shape(this.left, this.heldLeft, this.morphL);
    this.handL.visible = this.armL.visible = this.left.pos.y > -20; // parked out of view when it has nothing to do
    if (sinceShot < 0.085 && this.right.hand === this.gripHand && this.right.next === this.gripHand) this.right.hand = this.right.next = this.squeeze; // the trigger finger works
    this.handR.position.copy(this.right.pos); this.handR.quaternion.copy(this.right.rot); this.handR.geometry = this.shape(this.right, this.heldRight, this.morphR);
  }
  /** The baked hand when it holds one grip, the morph while it changes. */
  shape({ hand, next, turn }, held, morph) {
    const from = this.blend > 0.02 && held.hand ? held.hand : hand, k = from === hand && hand === next ? 0 : this.blend > 0.02 ? this.blend : 0;
    if (k === 0) { if (hand === next || turn < 0.01) return hand.geometry; if (turn > 0.99) return next.geometry; }
    return morph.mix(hand, next, turn, from, k);
  }

  /** Lays the sleeve from the wrist to the elbow, found by bending a two-bone arm from the shoulder in view space. The elbow swings
   *  towards the line of the hand, and the forearm rolls with the hand: a wrist bends but does not twist. */
  aimForearm(arm, handMesh, shoulder, pole) {
    _a.copy(handMesh.position).applyMatrix4(this.gun.matrix); _q.multiplyQuaternions(this.gun.quaternion, handMesh.quaternion); _d.set(0, 1, 0).applyQuaternion(_q);
    _b.subVectors(shoulder, _a); const far = _b.length(), d = Math.min(far, UPPER + FORE - 0.05); _b.divideScalar(far);
    const along = (d * d + FORE * FORE - UPPER * UPPER) / (2 * d), out = Math.sqrt(Math.max(0, FORE * FORE - along * along));
    _c.copy(pole).addScaledVector(_d, EASE); _c.addScaledVector(_b, -_c.dot(_b)).normalize();
    _b.multiplyScalar(along).addScaledVector(_c, out).normalize();
    arm.position.copy(_a); _c.set(0, 0, 1).applyQuaternion(_q).applyQuaternion(_r.setFromUnitVectors(_d, _b));
    arm.quaternion.setFromRotationMatrix(_m.lookAt(_b, _d.set(0, 0, 0), _c));
  }

  /** World position of the muzzle: where tracers and the flash should start so they line up on screen. */
  muzzleWorld(camera, out) { return this.toWorld(this.parts.muzzle, camera, out); }
  /** World position of the ejection port, for spent cases. */
  ejectWorld(camera, out) { return this.toWorld(this.parts.eject, camera, out); }

  /** The gun is drawn with its own field of view, so rescale to land on the same pixel through the world camera. */
  toWorld(point, camera, out) {
    out.set(point[0], point[1], point[2]).applyMatrix4(this.gun.matrix);
    const k = Math.tan(camera.fov * RAD / 2) / Math.tan(this.fov * RAD / 2);
    out.x *= k; out.y *= k;
    return out.applyMatrix4(camera.matrixWorld);
  }
}
