// Hit detection and damage. Rays are tested against yaw-aligned boxes that follow the player model.
import { WEAPONS } from './weapons.js';
import { MATS } from './map.js';

// centre y, half width (x), half height, half depth, forward offset, damage multiplier, share of the crouch drop
const PARTS = [[65, 4.5, 5.5, 5, 3, 4, 1], [50, 9, 9, 6, 0, 1, .9], [36, 8, 6, 6, 0, 1.25, .7], [15, 8, 15, 6, 0, .75, .25]];
const hit = { t: 0, part: -1 };

// e: {x,y,z,yaw,duckAmt}. Direction must be unit length. Returns the shared {t, part} or null.
export function rayBody(e, ox, oy, oz, dx, dy, dz, max, pad = 0) {
  const rx = ox - e.x, ry = oy - e.y, rz = oz - e.z, b = rx * dx + (ry - 36) * dy + rz * dz, c = rx * rx + (ry - 36) ** 2 + rz * rz - 2300;
  if (c > 0 && (b > 0 || b * b < c)) return null; // bounding sphere
  const s = Math.sin(e.yaw), co = Math.cos(e.yaw), lx = rx * co - rz * s, lz = rx * s + rz * co, vx = dx * co - dz * s, vz = dx * s + dz * co;
  hit.part = -1; hit.t = max;
  for (let i = 0; i < 4; i++) {
    const p = PARTS[i], drop = 18 * e.duckAmt * p[6]; let a = -Infinity, z = hit.t;
    let t1 = (-p[1] - pad - lx) / vx, t2 = (p[1] + pad - lx) / vx; a = Math.max(a, Math.min(t1, t2)); z = Math.min(z, Math.max(t1, t2));
    const cy = p[0] - drop - ry, hy = p[2] * (i === 3 ? 1 - .3 * e.duckAmt : 1) + pad, c2 = i === 3 ? cy + drop - 4.5 * e.duckAmt : cy;
    t1 = (c2 - hy) / dy; t2 = (c2 + hy) / dy; a = Math.max(a, Math.min(t1, t2)); z = Math.min(z, Math.max(t1, t2));
    t1 = (-p[4] - p[3] - pad - lz) / vz; t2 = (-p[4] + p[3] + pad - lz) / vz; a = Math.max(a, Math.min(t1, t2)); z = Math.min(z, Math.max(t1, t2));
    if (a <= z && z > 0 && a < hit.t) { hit.t = Math.max(0, a); hit.part = i; }
  }
  return hit.part < 0 ? null : hit;
}

const RANGE = 6000;
const HARD = [3, .9, .9, .9, 1, 1, .7, 1, .7, .9, .4, .5]; // how much a hit deadens the reflected bullet's normal speed
// Walks a bullet through the world: bodies, walls it can punch through, and one ricochet at a grazing angle.
// Everything is decided from geometry alone, so every client draws the same path from the same shot.
// cb: { hit(entity, dmg, part, x,y,z, dx,dy,dz), impact(x,y,z, nx,ny,nz, mat, exit), leg(x0,y0,z0, x1,y1,z1, dx,dy,dz, n) }
export function bullet(world, targets, self, w, ox, oy, oz, dx, dy, dz, canHit, cb) {
  const d = WEAPONS[w], cap = d.pen || 1; let power = 1, spent = 0, gone = 0, legs = 0, sx = ox, sy = oy, sz = oz, lx = ox, ly = oy, lz = oz, bounced = false;
  for (let pass = 0; pass < 6; pass++) {
    const len = RANGE - gone; if (len < 1) break;
    const r = world.trace(sx, sy, sz, sx + dx * len, sy + dy * len, sz + dz * len);
    const wall = r.startSolid ? 0 : r.f * len, brush = r.f < 1 ? r.brush : null, leave = r.leave, nx = r.nx, ny = r.ny, nz = r.nz;
    let best = null, bt = wall, part = 0;
    for (let i = 0; i < targets.length; i++) {
      const e = targets[i]; if (e === self && !bounced || !e.alive || !canHit(e)) continue;
      const h = rayBody(e, sx, sy, sz, dx, dy, dz, bt); if (h && h.t < bt) { bt = h.t; best = e; part = h.part; }
    }
    const x = sx + dx * bt, y = sy + dy * bt, z = sz + dz * bt; gone += bt;
    if (best) { cb.hit(best, d.dmg * PARTS[part][5] * power * d.range ** (gone / 500), part, x, y, z, dx, dy, dz); cb.leg(lx, ly, lz, x, y, z, dx, dy, dz, legs); return; }
    if (!brush) { cb.leg(lx, ly, lz, x, y, z, dx, dy, dz, legs); return; }
    const m = MATS[brush.side], up = ny > .7 ? MATS[brush.top] : m, graze = -(dx * nx + dy * ny + dz * nz); const inside = r.startSolid; cb.impact(x, y, z, nx, ny, nz, ny > .7 ? brush.top : brush.side, false);
    if (!bounced && !inside && graze < up.ric) { // skips off hard surfaces, flatter and weaker
      cb.leg(lx, ly, lz, x, y, z, dx, dy, dz, legs++); const k = graze * (1 + .55 / HARD[brush.side]); dx += nx * k; dy += ny * k; dz += nz * k; const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
      bounced = true; power *= .5; lx = sx = x + nx * .5; ly = sy = y + ny * .5; lz = sz = z + nz * .5; continue;
    }
    const thick = leave * len - wall, cost = m.skin + thick * m.per; spent += cost;
    if (inside || !(thick > 0) || spent >= cap) { cb.leg(lx, ly, lz, x, y, z, dx, dy, dz, legs); return; }
    power *= 1 - .8 * cost / cap; const t = thick + .1; sx = x + dx * t; sy = y + dy * t; sz = z + dz * t; gone += t;
    if (!world.solidAt(sx, sy, sz)) cb.impact(sx, sy, sz, -dx, -dy, -dz, brush.side, true);
  }
  cb.leg(lx, ly, lz, sx, sy, sz, dx, dy, dz, legs);
}

export function melee(world, targets, self, ox, oy, oz, yaw, pitch, heavy, canHit) {
  const reach = heavy ? 58 : 70, cp = Math.cos(pitch); let best = null, bt = reach;
  for (let i = -2; i <= 2; i++) {
    const y = yaw + i * .14, dx = -Math.sin(y) * cp, dy = Math.sin(pitch), dz = -Math.cos(y) * cp;
    const wall = world.trace(ox, oy, oz, ox + dx * reach, oy + dy * reach, oz + dz * reach).f * reach;
    for (const e of targets) { if (e === self || !e.alive || !canHit(e)) continue; const h = rayBody(e, ox, oy, oz, dx, dy, dz, Math.min(bt, wall), 2); if (h && h.t < bt) { bt = h.t; best = e; } }
  }
  if (!best) return null;
  const back = Math.cos(best.yaw - Math.atan2(-(best.x - self.x), -(best.z - self.z))) > .45;
  return { e: best, dmg: heavy ? (back ? 200 : 76) : back ? 90 : 40 };
}

// Armour soaks part of the damage. Mutates hp and armor, returns health lost.
export function applyArmor(e, raw, w) {
  let dmg = raw;
  if (e.armor > 0) { dmg = raw * WEAPONS[w].armor; e.armor = Math.max(0, e.armor - (raw - dmg) * .5); }
  dmg = Math.max(1, Math.floor(dmg)); e.hp = Math.max(0, e.hp - dmg); return dmg;
}

// Does a smoke cloud hide b from a? Uses how much of the segment runs through thick smoke.
export function smokeBlocks(world, ax, ay, az, bx, by, bz) {
  const S = world.smokes; if (!S || !S.length) return false; const dx = bx - ax, dy = by - ay, dz = bz - az, L = Math.hypot(dx, dy, dz) || 1; let through = 0;
  for (let i = 0; i < S.length; i++) {
    const s = S[i]; if (s.density < .35) continue; const mx = ax - s.x, my = ay - s.y, mz = az - s.z, b = (mx * dx + my * dy + mz * dz) / L, c = mx * mx + my * my + mz * mz - (s.r * .85) ** 2, q = b * b - c; if (q <= 0) continue;
    const h = Math.sqrt(q), t0 = Math.max(0, -b - h), t1 = Math.min(L, -b + h); if (t1 > t0) through += (t1 - t0) * s.density;
  }
  return through > 70;
}

export const NADE = { gravity: 320, fuse: 1.6, radius: 350, r: 2 };
export function stepNade(world, n, dt) { // returns bounce speed or 0
  n.vy -= NADE.gravity * dt; n.fuse -= dt;
  const r = world.trace(n.x, n.y, n.z, n.x + n.vx * dt, n.y + n.vy * dt, n.z + n.vz * dt, NADE.r, NADE.r, NADE.r);
  if (r.startSolid) { n.vx = n.vy = n.vz = 0; return 0; }
  n.x += n.vx * dt * r.f; n.y += n.vy * dt * r.f; n.z += n.vz * dt * r.f;
  if (r.f === 1) return 0;
  const v = n.vx * r.nx + n.vy * r.ny + n.vz * r.nz, sp = -v;
  n.vx = (n.vx - 2 * v * r.nx) * .45; n.vy = (n.vy - 2 * v * r.ny) * .45; n.vz = (n.vz - 2 * v * r.nz) * .45;
  if (r.ny > .7 && Math.abs(n.vy) < 25) { n.vy = 0; n.vx *= .9; n.vz *= .9; }
  return sp > 40 ? sp : 0;
}
export function blast(world, n, e) { // raw damage from a grenade at n to entity e
  const y = e.y + 40, d = Math.hypot(e.x - n.x, y - n.y, e.z - n.z); if (d > NADE.radius) return 0;
  if (!world.clear(n.x, n.y + 3, n.z, e.x, y, e.z) && !world.clear(n.x, n.y + 3, n.z, e.x, e.y + 62, e.z)) return 0;
  return WEAPONS[7].dmg * Math.exp(-d * d / (2 * (NADE.radius / 3) ** 2)) * 1.4;
}
