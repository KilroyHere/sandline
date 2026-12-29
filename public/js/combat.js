// Hit detection and damage. What a body is made of is in hitbox.js.
import { WEAPONS } from './weapons.js';
import { MATS } from './map.js';
import { rayBody } from './hitbox.js';

export { rayBody };
const HURTS = [4, 1, 1.25, .75]; // damage multiplier per part: head, chest and arms, stomach, legs

const RANGE = 6000, FLESH = 16, pierced = []; // what going through a person costs a round, of the same budget as walls
const HARD = [3, .9, .9, .9, 1, 1, .7, 1, .7, .9, .4, .5]; // how much a hit deadens the reflected bullet's normal speed
// Walks a bullet through the world: bodies, walls it can punch through, and one ricochet at a grazing angle.
// Everything is decided from geometry alone, so every client draws the same path from the same shot.
// cb: { hit(entity, dmg, part, x,y,z, dx,dy,dz), impact(x,y,z, nx,ny,nz, mat, exit), leg(x0,y0,z0, x1,y1,z1, dx,dy,dz, n) }
export function bullet(world, targets, self, w, ox, oy, oz, dx, dy, dz, canHit, cb) {
  const d = WEAPONS[w], cap = d.pen || 1; pierced.length = 0; let power = 1, spent = 0, gone = 0, legs = 0, sx = ox, sy = oy, sz = oz, lx = ox, ly = oy, lz = oz, bounced = false;
  for (let pass = 0; pass < 6; pass++) {
    const len = RANGE - gone; if (len < 1) break;
    const r = world.trace(sx, sy, sz, sx + dx * len, sy + dy * len, sz + dz * len);
    const wall = r.startSolid ? 0 : r.f * len, brush = r.f < 1 ? r.brush : null, leave = r.leave, nx = r.nx, ny = r.ny, nz = r.nz;
    let best = null, bt = wall, part = 0;
    for (let i = 0; i < targets.length; i++) {
      const e = targets[i]; if (e === self && !bounced || !e.alive || !canHit(e) || pierced.includes(e)) continue;
      const h = rayBody(e, sx, sy, sz, dx, dy, dz, bt); if (h && h.t < bt) { bt = h.t; best = e; part = h.part; }
    }
    const x = sx + dx * bt, y = sy + dy * bt, z = sz + dz * bt; gone += bt;
    if (best) {
      cb.hit(best, d.dmg * HURTS[part] * power * d.range ** (gone / 500), part, x, y, z, dx, dy, dz);
      if ((spent += FLESH) >= cap) { cb.leg(lx, ly, lz, x, y, z, dx, dy, dz, legs); return; }
      power *= 1 - .8 * FLESH / cap; pierced.push(best); sx = x; sy = y; sz = z; continue; // on to whoever stands behind him
    }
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

// Where the pellets of one shell go: spread evenly over the cone, turned and shaken by a dice roll that comes from the shot itself, so
// everybody who hears of the shot draws, and counts, the same ones. yaw and pitch must be what is sent: see shotAngle().
export const shotAngle = v => Math.round(v * 1e4) / 1e4;
const RAYS = new Float64Array(3 * 16);
/** Fills and returns a shared array of directions, x y z for each pellet. */
export function pellets(w, yaw, pitch) {
  const d = WEAPONS[w], n = d.pellets, r = Math.tan(d.cone * Math.PI / 180), sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
  let s = Math.imul(Math.round(yaw * 1e4), 0x9E3779B1) ^ Math.imul(Math.round(pitch * 1e4), 0x85EBCA77); const roll = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const turn = roll() * 6.2832;
  for (let i = 0; i < n; i++) {
    const a = turn + i * 2.39996 + (roll() - .5) * .9, q = r * Math.sqrt((i + roll()) / n), x = Math.cos(a) * q, y = Math.sin(a) * q; // right and up of the aim point
    const dx = -sy * cp + cy * x + sy * sp * y, dy = sp + cp * y, dz = -cy * cp - sy * x + cy * sp * y, l = Math.hypot(dx, dy, dz); RAYS[i * 3] = dx / l; RAYS[i * 3 + 1] = dy / l; RAYS[i * 3 + 2] = dz / l;
  }
  return RAYS;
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

// Armour soaks part of the damage where it covers him: never the legs, the head only with a helmet. What is left of it can only soak
// so much. Mutates hp and armor, returns health lost.
export function applyArmor(e, raw, w, covered = true) {
  let dmg = raw;
  if (covered && e.armor > 0) { const soaked = Math.min(raw * (1 - WEAPONS[w].armor), e.armor * 2); dmg = raw - soaked; e.armor = Math.max(0, e.armor - soaked * .5); }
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
