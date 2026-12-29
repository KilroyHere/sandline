// What a bullet can hit: capsules on the bones of the soldier, so aiming at what you see is enough.
// A body's `hull` holds both ends of every capsule in player space (feet at the origin, yaw taken out), written from its
// pose each frame. Without one, a standing or crouched rest pose stands in: the rules never need the model.

// bone, one end, other end (both in bone space, inches), radius, part (0 head, 1 chest and arms, 2 stomach, 3 legs)
export const CAPSULES = [
  ['head', [0, .9, .2], [0, 2.5, .2], 4.7, 0], ['neck', [0, -1, -.4], [0, 2, -.4], 3, 0],
  ['chest', [-3.6, 9, -.8], [3.6, 9, -.8], 4.6, 1], ['chest', [-2.7, 3.5, -1.5], [2.7, 3.5, -1.5], 6.1, 1],
  ['spine', [-2.9, 3.2, -2.6], [2.9, 3.2, -2.6], 5.4, 2], ['pelvis', [-3.6, .2, -.8], [3.2, .2, -.8], 4.7, 2],
  ...['L', 'R'].flatMap(s => [
    ['upperArm' + s, [0, .3, 0], [0, -8.4, 0], 2.8, 1], ['foreArm' + s, [0, -.4, 0], [0, -8.6, 0], 2, 1], ['hand' + s, [0, 0, 0], [0, -3.4, 0], 1.6, 1],
    ['thigh' + s, [0, -1.5, -.6], [0, -15.5, -.4], 3.6, 3], ['shin' + s, [0, -1, .3], [0, -15.5, .7], 3, 3], ['foot' + s, [0, -1.9, 1.2], [0, -2, -5.9], 2, 3],
  ]),
];
const N = CAPSULES.length, R = Float64Array.from(CAPSULES, c => c[3]), PART = Uint8Array.from(CAPSULES, c => c[4]), ARM = CAPSULES.map(c => /Arm|hand/.test(c[0]));
export const HULL = N * 6;

// Rest poses with a rifle. test/hitbox.test.mjs checks them against the model.
const STAND = [2.4, 64.3, -2.3, 2.6, 65.9, -2.3, 1.4, 58.5, -1, 1.9, 61.3, -2, -1.4, 54.5, -3.1, 4.2, 54.5, 1.3, -0.7, 48.9, -2.4, 3.4, 48.9, 0.8, -1.7, 43.7, -2.6, 3.6, 43.7, -0.2, -3.4, 37.3, -1, 3.3, 37.3, 0.2, -4.1, 55.7, -6.7, -4, 52.7, -14.8, -3.7, 52.3, -16.7, 1.3, 56.7, -21.5, 2.7, 57.8, -22.8, 5.3, 59, -24.5, -4.6, 35.8, -1.5, -6.1, 22.8, -6.5, -6, 20.2, -6.3, -5.3, 6.2, -2.5, -5.2, 1.9, -1.4, -6.3, 1.8, -8.4, 8.6, 55.8, 3, 8.9, 49.8, -3.3, 8.8, 48.9, -4.7, 6.3, 55.9, -8.1, 5.6, 57.8, -9, 6, 57.5, -12.4, 4.6, 35.6, 0.2, 6.1, 22.1, -3.1, 6, 19.5, -2.5, 5.3, 6.2, 3.2, 5.2, 1.9, 4.6, 6.3, 1.8, -2.4],
  CROUCH = [4.7, 45.3, -3.7, 4.9, 46.9, -3.7, 3.5, 39.7, -2, 4.2, 42.3, -3.3, 0.1, 35.8, -3.4, 5.8, 35.8, 1, 0.2, 30.4, -1.8, 4.3, 30.4, 1.4, -1.3, 25.2, -1.1, 4, 25.2, 1.2, -3.4, 19.1, 1.8, 3.3, 19.1, 2.9, -2.4, 36.9, -7.1, -2.6, 34, -15.3, -2.4, 33.6, -17.2, 3, 37.5, -21.9, 4.4, 38.6, -23.2, 7, 39.8, -25, -4.9, 19.4, 1, -9.6, 18.6, -12.2, -9.8, 17.5, -13, -6.1, 6.1, -4.9, -5.5, 1.9, -3, -6.7, 1.8, -10, 10.4, 36.9, 2.6, 9.4, 30.5, -3.2, 9.2, 29.6, -4.6, 7.7, 36.7, -8.4, 7.3, 38.6, -9.4, 7.7, 38.3, -12.8, 4.5, 17.9, 2.6, 6.4, 5.6, -3.8, 6.6, 4.5, -3.4, 6.5, 8.9, 10.5, 6.2, 9.2, 15.1, 6.7, 2.7, 12.3];
const rest = new Float64Array(HULL), hit = { t: 0, part: -1 };

/** e: {x, y, z, yaw, duckAmt, hull?, and rx, ry, rz where it is drawn}. Direction must be unit length. Returns the shared {t, part} or null.
 *  An arm shields nothing: a round that goes through it into the head, chest or stomach counts as a hit there. */
export function rayBody(e, ox, oy, oz, dx, dy, dz, max, pad = 0) {
  // Tested where it is drawn, between two ticks: that is what was aimed at.
  const rx = ox - (e.rx ?? e.x), ry = oy - (e.ry ?? e.y), rz = oz - (e.rz ?? e.z), b = rx * dx + (ry - 36) * dy + rz * dz, c = rx * rx + (ry - 36) ** 2 + rz * rz - 2300;
  if (c > 0 && (b > 0 || b * b < c)) return null; // bounding sphere
  const s = Math.sin(e.yaw), k = Math.cos(e.yaw), px = rx * k - rz * s, pz = rx * s + rz * k, vx = dx * k - dz * s, vz = dx * s + dz * k;
  let H = e.hull; if (!H || !Number.isFinite(H[0])) { H = rest; const d = e.duckAmt || 0; for (let i = 0; i < HULL; i++) H[i] = STAND[i] + (CROUCH[i] - STAND[i]) * d; }
  let arm = max, body = max, part = -1;
  for (let i = 0, o = 0; i < N; i++, o += 6) { const t = capsule(px - H[o], ry - H[o + 1], pz - H[o + 2], vx, dy, vz, H[o + 3] - H[o], H[o + 4] - H[o + 1], H[o + 5] - H[o + 2], R[i] + pad); if (ARM[i]) { if (t < arm) arm = t; } else if (t < body) { body = t; part = PART[i]; } }
  if (arm < body && (part < 0 || part === 3)) part = 1;
  hit.t = Math.min(arm, body); hit.part = part; return part < 0 ? null : hit;
}

/** Distance along the ray (o, unit d) to a capsule from the origin to a, or Infinity. 0 from inside. */
function capsule(ox, oy, oz, dx, dy, dz, ax, ay, az, r) {
  const aa = ax * ax + ay * ay + az * az, ad = ax * dx + ay * dy + az * dz, ao = ax * ox + ay * oy + az * oz, od = ox * dx + oy * dy + oz * dz, oo = ox * ox + oy * oy + oz * oz;
  const f = Math.min(1, Math.max(0, ao / aa)); if (oo - 2 * f * ao + f * f * aa < r * r) return 0;
  const a = aa - ad * ad, b = aa * od - ao * ad, c = aa * oo - ao * ao - r * r * aa;
  if (a > 1e-6) { const h = b * b - a * c; if (h < 0) return Infinity; const t = (-b - Math.sqrt(h)) / a, y = ao + t * ad; if (y > 0 && y < aa) return t > 0 ? t : Infinity; }
  // the round ends
  let best = Infinity; for (let i = 0; i < 2; i++) { const qd = od - i * ad, h = qd * qd - (oo - 2 * i * ao + i * aa - r * r); if (h < 0) continue; const t = -qd - Math.sqrt(h); if (t > 0 && t < best) best = t; }
  return best;
}
