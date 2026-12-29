// Source-engine style movement and collision. Units are inches (1 unit = 1 Hammer unit), Y is up.
// The world is a set of convex brushes; a box is swept through them by pushing each plane out
// by the box extents, the way Quake and Source do it, so ramps, ledges and wall slides feel right.

export const TICK = 1 / 128;
export const MOVE = {
  gravity: 800, friction: 5.2, stopSpeed: 80, accelerate: 5.5, airAccelerate: 12, airCap: 30,
  jump: 301.993, step: 18, half: 16, stand: 72, duck: 54, eyeStand: 64, eyeDuck: 46,
  walkMul: 0.52, duckMul: 0.34, maxVel: 3500,
};
const EPS = 1 / 32, CELL = 128;

export class World {
  constructor(brushes, map = null) {
    this.dyn = []; this.self = null; // other players, solid to hull sweeps but not to bullets
    this.r = { f: 1, nx: 0, ny: 0, nz: 0, brush: null, startSolid: false, leave: 1 }; this.load(brushes, map);
  }

  // Everybody who holds this world keeps holding it when the map changes. map: from maps/index.js, for those who need more than walls.
  load(brushes, map = null) {
    this.map = map; this.brushes = brushes.filter(b => b.solid !== false); this.fences = brushes.filter(b => b.fence);
    this.grid = new Map(); this.stamp = 0;
    for (const b of this.brushes) {
      b.mark = 0;
      for (let x = Math.floor((b.min[0] - 17) / CELL); x <= Math.floor((b.max[0] + 17) / CELL); x++)
        for (let z = Math.floor((b.min[2] - 17) / CELL); z <= Math.floor((b.max[2] + 17) / CELL); z++) {
          const k = (x + 512) * 1024 + z + 512;
          let c = this.grid.get(k); if (!c) this.grid.set(k, c = []);
          c.push(b);
        }
    }
  }

  // Sweep a box (half extents hx,hy,hz about its centre) from s to e. Returns a shared result object.
  trace(sx, sy, sz, ex, ey, ez, hx = 0, hy = 0, hz = 0) {
    const r = this.r; r.f = 1; r.nx = r.ny = r.nz = 0; r.brush = null; r.startSolid = false; r.leave = 1;
    const st = ++this.stamp, dx = ex - sx, dz = ez - sz;
    let cx = Math.floor(sx / CELL), cz = Math.floor(sz / CELL);
    const tx = Math.floor(ex / CELL), tz = Math.floor(ez / CELL);
    // DDA through the grid; brushes are registered with a 17 unit margin so the hull needs no wider walk.
    const ix = dx > 0 ? 1 : -1, iz = dz > 0 ? 1 : -1;
    const ddx = dx ? Math.abs(CELL / dx) : Infinity, ddz = dz ? Math.abs(CELL / dz) : Infinity;
    let mx = dx ? ((dx > 0 ? (cx + 1) * CELL - sx : sx - cx * CELL) / Math.abs(dx)) : Infinity;
    let mz = dz ? ((dz > 0 ? (cz + 1) * CELL - sz : sz - cz * CELL) / Math.abs(dz)) : Infinity;
    for (let guard = 0; guard < 200; guard++) {
      const c = this.grid.get((cx + 512) * 1024 + cz + 512);
      if (c) for (let i = 0; i < c.length; i++) {
        const b = c[i]; if (b.mark === st) continue; b.mark = st;
        this.clip(b, sx, sy, sz, ex, ey, ez, hx, hy, hz, r);
      }
      if (cx === tx && cz === tz) break;
      const t = Math.min(mx, mz); if (t > 1 || t > r.f + 0.0001) break;
      if (mx < mz) { mx += ddx; cx += ix; } else { mz += ddz; cz += iz; }
    }
    if (hy > 20) for (let i = 0; i < this.fences.length; i++) this.clip(this.fences[i], sx, sy, sz, ex, ey, ez, hx, hy, hz, r); // only people are fenced in
    if (hx > 0 && this.dyn.length) this.bodies(sx, sy, sz, ex, ey, ez, hx, hy, hz, r);
    return r;
  }

  // Players are solid boxes. One that already overlaps is ignored, so lag or a spawn can never trap anyone.
  bodies(sx, sy, sz, ex, ey, ez, hx, hy, hz, r) {
    for (let i = 0; i < this.dyn.length; i++) {
      const o = this.dyn[i]; if (o === this.self || !o.alive) continue;
      const h = (MOVE.stand - (MOVE.stand - MOVE.duck) * (o.duckAmt > .5 ? 1 : 0)) / 2, w = MOVE.half + hx, t = h + hy, cy = o.y + h;
      const ax = sx - o.x, ay = sy - cy, az = sz - o.z; if (Math.abs(ax) < w && Math.abs(ay) < t && Math.abs(az) < w) continue;
      let enter = -1, leave = 1, axis = -1, sign = 0, miss = false;
      for (let k = 0; k < 3 && !miss; k++) {
        const p = k === 0 ? ax : k === 1 ? ay : az, d = k === 0 ? ex - sx : k === 1 ? ey - sy : ez - sz, e = k === 1 ? t : w;
        for (let s = 1; s >= -1; s -= 2) {
          const d1 = s * p - e, d2 = d1 + s * d;
          if (d1 > 0 && (d2 >= EPS || d2 >= d1)) { miss = true; break; }
          if (d1 <= 0 && d2 <= 0) continue;
          if (d1 > d2) { const f = (d1 - EPS) / (d1 - d2); if (f > enter) { enter = f; axis = k; sign = s; } } else { const f = (d1 + EPS) / (d1 - d2); if (f < leave) leave = f; }
        }
      }
      if (miss || axis < 0 || enter >= leave || enter >= r.f) continue;
      r.f = Math.max(0, enter); r.leave = leave; r.brush = null; r.nx = axis === 0 ? sign : 0; r.ny = axis === 1 ? sign : 0; r.nz = axis === 2 ? sign : 0;
    }
  }

  clip(b, sx, sy, sz, ex, ey, ez, hx, hy, hz, r) {
    const P = b.planes; let enter = -1, leave = 1, out = false, hit = -1;
    for (let i = 0; i < P.length; i += 4) {
      const nx = P[i], ny = P[i + 1], nz = P[i + 2];
      const d = P[i + 3] + Math.abs(nx) * hx + Math.abs(ny) * hy + Math.abs(nz) * hz;
      const d1 = nx * sx + ny * sy + nz * sz - d, d2 = nx * ex + ny * ey + nz * ez - d;
      if (d1 > 0) out = true;
      if (d1 > 0 && (d2 >= EPS || d2 >= d1)) return;
      if (d1 <= 0 && d2 <= 0) continue;
      if (d1 > d2) { const f = (d1 - EPS) / (d1 - d2); if (f > enter) { enter = f; hit = i; } }
      else { const f = (d1 + EPS) / (d1 - d2); if (f < leave) leave = f; }
    }
    if (!out) { r.startSolid = true; r.f = 0; r.brush = b; return; }
    if (hit >= 0 && enter < leave && enter > -1 && enter < r.f) {
      r.f = enter < 0 ? 0 : enter; r.leave = leave; r.brush = b;
      r.nx = P[hit]; r.ny = P[hit + 1]; r.nz = P[hit + 2];
    }
  }

  solidAt(x, y, z) {
    const c = this.grid.get((Math.floor(x / CELL) + 512) * 1024 + Math.floor(z / CELL) + 512);
    if (c) out: for (const b of c) {
      const P = b.planes;
      for (let i = 0; i < P.length; i += 4) if (P[i] * x + P[i + 1] * y + P[i + 2] * z - P[i + 3] > -0.01) continue out;
      return true;
    }
    return false;
  }
  clear(ax, ay, az, bx, by, bz) { return this.trace(ax, ay, az, bx, by, bz).f >= 0.999; }
}

export function newBody(x = 0, y = 0, z = 0) {
  return { x, y, z, vx: 0, vy: 0, vz: 0, ground: false, duck: false, duckAmt: 0, eye: MOVE.eyeStand,
    smooth: 0, tag: 1, stamina: 0, jumpHeld: false, landed: 0, jumped: false };
}

// cmd: { f, s, yaw, jump, duck, walk, max, autoHop }
export function step(w, p, cmd, dt, self = null) {
  w.self = self;
  const M = MOVE; p.landed = 0; p.jumped = false;
  duck(w, p, cmd, dt);
  p.walk = !!cmd.walk; p.tag = Math.min(1, p.tag + dt * 1.1);
  p.stamina = Math.max(0, p.stamina - dt * 60);

  const sy = Math.sin(cmd.yaw), cy = Math.cos(cmd.yaw);
  // yaw 0 looks along -Z
  let wx = -sy * cmd.f + cy * cmd.s, wz = -cy * cmd.f - sy * cmd.s;
  const l = Math.hypot(wx, wz); let wish = 0;
  if (l > 0) { wx /= l; wz /= l; wish = cmd.max * Math.min(1, l) * p.tag; }
  if (p.duck) wish *= M.duckMul; else if (cmd.walk && p.ground) wish *= M.walkMul;

  p.vy -= M.gravity * dt * 0.5;
  if (cmd.jump) {
    if (p.ground && (!p.jumpHeld || cmd.autoHop)) {
      p.ground = false; p.jumped = true;
      p.vy = M.jump * (1 - p.stamina / 100 * 0.25) - M.gravity * dt * 0.5;
      p.jumpHeld = true;
    }
  } else p.jumpHeld = false;

  if (p.ground) {
    p.vy = 0;
    const sp = Math.hypot(p.vx, p.vz);
    if (sp > 0.1) {
      const drop = Math.max(sp, M.stopSpeed) * M.friction * dt, k = Math.max(0, sp - drop) / sp;
      p.vx *= k; p.vz *= k;
    } else p.vx = p.vz = 0;
    accel(p, wx, wz, wish, wish, M.accelerate * Math.max(250, wish) * dt);
    walkMove(w, p, dt);
  } else {
    // The 30 u/s cap on projected speed is what makes air strafing and bunny hopping possible.
    accel(p, wx, wz, Math.min(wish, M.airCap), wish, M.airAccelerate * wish * dt);
    slide(w, p, dt);
  }
  const fall = p.vy, was = p.ground;
  ground(w, p);
  if (p.ground) {
    if (!was) { p.landed = -fall; p.stamina = Math.min(80, p.stamina + 25); }
    p.vy = 0;
  } else p.vy -= M.gravity * dt * 0.5;
  p.smooth *= Math.exp(-dt * 14); if (Math.abs(p.smooth) < 0.05) p.smooth = 0;
}

function accel(p, wx, wz, cap, wish, amount) {
  const add = cap - (p.vx * wx + p.vz * wz); if (add <= 0) return;
  const a = Math.min(add, amount); p.vx += a * wx; p.vz += a * wz;
}
const H = p => (p.duck ? MOVE.duck : MOVE.stand) / 2;
function hull(w, p, x, y, z, X, Y, Z) { const h = H(p); return w.trace(x, y + h, z, X, Y + h, Z, MOVE.half, h, MOVE.half); }

function duck(w, p, cmd, dt) {
  const M = MOVE, diff = M.stand - M.duck;
  if (cmd.duck && !p.duck) {
    p.duck = true;
    if (!p.ground) { p.y += diff / 2; p.smooth -= diff / 2; }
  } else if (!cmd.duck && p.duck) {
    const ny = p.ground ? p.y : p.y - diff / 2, h = M.stand / 2;
    let r = w.trace(p.x, ny + h, p.z, p.x, ny + h, p.z, M.half - .1, h - .1, M.half - .1);
    if (!r.startSolid) { p.duck = false; p.smooth += p.y - ny; p.y = ny; }
    else if (!p.ground) {
      r = w.trace(p.x, p.y + h + .1, p.z, p.x, p.y + h + .1, p.z, M.half - .1, h - .1, M.half - .1);
      if (!r.startSolid) p.duck = false;
    }
  }
  const t = p.duck ? 1 : 0, s = dt * 7;
  p.duckAmt += Math.max(-s, Math.min(s, t - p.duckAmt));
  const e = p.duckAmt * p.duckAmt * (3 - 2 * p.duckAmt);
  p.eye = M.eyeStand + (M.eyeDuck - M.eyeStand) * e;
}

function ground(w, p) {
  if (p.vy > 140) { p.ground = false; return; }
  const r = hull(w, p, p.x, p.y, p.z, p.x, p.y - 2, p.z);
  if (r.f < 1 && r.ny >= 0.7) { p.ground = true; p.y -= 2 * r.f; } else p.ground = false;
}

function walkMove(w, p, dt) {
  const h = MOVE.step, ox = p.x, oy = p.y, oz = p.z, vx = p.vx, vz = p.vz;
  if (Math.abs(vx) + Math.abs(vz) < 0.01) return;
  let r = hull(w, p, ox, oy, oz, ox + vx * dt, oy, oz + vz * dt);
  if (r.f === 1) { p.x += vx * dt; p.z += vz * dt; }
  else {
    slide(w, p, dt); // plain slide
    const ax = p.x, ay = p.y, az = p.z, avx = p.vx, avy = p.vy, avz = p.vz;
    p.x = ox; p.y = oy; p.z = oz; p.vx = vx; p.vy = 0; p.vz = vz;
    r = hull(w, p, ox, oy, oz, ox, oy + h, oz); if (!r.startSolid) p.y += h * r.f;
    slide(w, p, dt);
    const up = p.y - oy; r = hull(w, p, p.x, p.y, p.z, p.x, p.y - up - 0.05, p.z);
    if (!r.startSolid) p.y -= (up + 0.05) * r.f;
    const bad = r.f < 1 && r.ny < 0.7;
    if (bad || (ax - ox) ** 2 + (az - oz) ** 2 > (p.x - ox) ** 2 + (p.z - oz) ** 2) {
      p.x = ax; p.y = ay; p.z = az; p.vx = avx; p.vy = avy; p.vz = avz;
    } else p.vy = avy;
  }
  // stay glued to stairs and ramps on the way down
  r = hull(w, p, p.x, p.y, p.z, p.x, p.y - h, p.z);
  if (!r.startSolid && r.f < 1 && r.f > 0 && r.ny >= 0.7) p.y -= h * r.f;
  const dy = p.y - oy; if (Math.abs(dy) > 3) p.smooth = Math.max(-24, Math.min(24, p.smooth - dy));
}

const PN = [];
function slide(w, p, dt) {
  let left = dt; PN.length = 0; const ox = p.vx, oz = p.vz, oy = p.vy;
  for (let i = 0; i < 4 && left > 0; i++) {
    const r = hull(w, p, p.x, p.y, p.z, p.x + p.vx * left, p.y + p.vy * left, p.z + p.vz * left);
    if (r.startSolid) { unstick(w, p); return; }
    const f = r.f; p.x += p.vx * left * f; p.y += p.vy * left * f; p.z += p.vz * left * f;
    if (f === 1) break;
    left *= 1 - f; PN.push([r.nx, r.ny, r.nz]);
    let ok = false;
    for (let a = 0; a < PN.length && !ok; a++) {
      const n = PN[a], d = p.vx * n[0] + p.vy * n[1] + p.vz * n[2];
      const x = p.vx - n[0] * d * 1.001, y = p.vy - n[1] * d * 1.001, z = p.vz - n[2] * d * 1.001;
      ok = PN.every((m, b) => b === a || x * m[0] + y * m[1] + z * m[2] >= -0.01);
      if (ok) { p.vx = x; p.vy = y; p.vz = z; }
    }
    if (!ok) {
      if (PN.length !== 2) { p.vx = p.vy = p.vz = 0; return; }
      const [a, b] = PN; let cx = a[1] * b[2] - a[2] * b[1], cy = a[2] * b[0] - a[0] * b[2], cz = a[0] * b[1] - a[1] * b[0];
      const l = Math.hypot(cx, cy, cz) || 1; cx /= l; cy /= l; cz /= l;
      const d = cx * p.vx + cy * p.vy + cz * p.vz; p.vx = cx * d; p.vy = cy * d; p.vz = cz * d;
    }
    if (p.vx * ox + p.vz * oz + p.vy * oy <= 0) { p.vx = p.vz = 0; if (p.vy * oy < 0) p.vy = 0; return; }
  }
}
function unstick(w, p) {
  for (let r = 1; r <= 32; r *= 2) for (const [x, y, z] of [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]]) {
    const X = p.x + x * r, Y = p.y + y * r, Z = p.z + z * r;
    if (!hull(w, p, X, Y, Z, X, Y, Z).startSolid) { p.x = X; p.y = Y; p.z = Z; return; }
  }
  p.vx = p.vy = p.vz = 0;
}
