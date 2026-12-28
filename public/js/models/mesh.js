// Procedural mesh builder. Every primitive appends to one indexed vertex pool, so a whole gun or
// limb becomes a single BufferGeometry with position, normal, color (linear albedo) and gloss.
//
// Side profiles are written as [forward, up] pairs: forward is -Z, matching how weapons are laid out.
// Bevelled shapes use face-weighted normals: flat faces keep their exact normal and the shading turns
// only across the bevel, which makes tiny low-poly chamfers read as smooth rounded edges.
import * as THREE from '../vendor/three.module.min.js';

const TAU = Math.PI * 2;
const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _e = new THREE.Euler();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3(1, 1, 1);

const toLinear = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export function hexToLinear(hex) {
  return [toLinear((hex >> 16 & 255) / 255), toLinear((hex >> 8 & 255) / 255), toLinear((hex & 255) / 255)];
}
const lerp = (a, b, t) => a + (b - a) * t;

export class MeshBuilder {
  constructor() {
    this.pos = []; this.nor = []; this.col = []; this.gls = []; this.mat = []; this.idx = [];
    this.matrix = new THREE.Matrix4();
    this.normalMatrix = new THREE.Matrix3();
    this.stack = [];
    this.paint(0x808080);
  }

  /** Current material: sRGB hex, gloss 0..1, how much brighter worn bevel edges are, and a detail.js material id. */
  paint(hex, gloss = 0.3, edge = 1.5, surface = 0) {
    this.surface = surface;
    this.rgb = hexToLinear(hex);
    this.gloss = gloss;
    this.edge = edge;
    return this;
  }

  /** Runs fn with a local transform applied. */
  at(x, y, z, rx, ry, rz, fn) {
    return this.with(_m.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s), fn);
  }

  with(matrix, fn) {
    this.stack.push(this.matrix.clone());
    this.matrix.multiply(matrix);
    this.normalMatrix.getNormalMatrix(this.matrix);
    fn(this);
    this.matrix.copy(this.stack.pop());
    this.normalMatrix.getNormalMatrix(this.matrix);
    return this;
  }

  vertex(x, y, z, nx, ny, nz, shade = 1) {
    _v.set(x, y, z).applyMatrix4(this.matrix);
    _n.set(nx, ny, nz).applyMatrix3(this.normalMatrix).normalize();
    this.pos.push(_v.x, _v.y, _v.z);
    this.nor.push(_n.x, _n.y, _n.z);
    this.col.push(Math.min(1, this.rgb[0] * shade), Math.min(1, this.rgb[1] * shade), Math.min(1, this.rgb[2] * shade));
    this.gls.push(this.gloss); this.mat.push(this.surface);
    return this.pos.length / 3 - 1;
  }

  /** Adds a triangle, choosing the winding that agrees with its vertex normals. */
  tri(a, b, c) {
    const p = this.pos, n = this.nor, i = a * 3, j = b * 3, k = c * 3;
    const ux = p[j] - p[i], uy = p[j + 1] - p[i + 1], uz = p[j + 2] - p[i + 2];
    const vx = p[k] - p[i], vy = p[k + 1] - p[i + 1], vz = p[k + 2] - p[i + 2];
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    if (fx * fx + fy * fy + fz * fz < 1e-12) return;
    const d = fx * (n[i] + n[j] + n[k]) + fy * (n[i + 1] + n[j + 1] + n[k + 1]) + fz * (n[i + 2] + n[j + 2] + n[k + 2]);
    if (d >= 0) this.idx.push(a, b, c); else this.idx.push(a, c, b);
  }

  quad(a, b, c, d) { this.tri(a, b, c); this.tri(a, c, d); }

  /** Box centred on x,y,z with chamfered edges. */
  box(x, y, z, w, h, d, chamfer = 0.06) {
    const H = [w / 2, h / 2, d / 2], C = [x, y, z];
    const c = Math.min(chamfer, H[0] * 0.98, H[1] * 0.98, H[2] * 0.98);
    const put = (axis, sign, s1, s2, shade) => { // vertex on the face `axis`, inset by the chamfer
      const p = [0, 0, 0], n = [0, 0, 0], a = (axis + 1) % 3, b = (axis + 2) % 3;
      p[axis] = sign * H[axis]; p[a] = s1 * (H[a] - c); p[b] = s2 * (H[b] - c);
      n[axis] = sign;
      return this.vertex(C[0] + p[0], C[1] + p[1], C[2] + p[2], n[0], n[1], n[2], shade);
    };
    for (let axis = 0; axis < 3; axis++) {
      for (const s of [-1, 1]) this.quad(put(axis, s, -1, -1), put(axis, s, 1, -1), put(axis, s, 1, 1), put(axis, s, -1, 1));
      if (c <= 0) continue;
      const other = (axis + 1) % 3;   // edge shared by faces `axis` and `other`, running along the third axis
      for (const s of [-1, 1]) for (const t of [-1, 1]) {
        this.quad(put(axis, s, t, -1, this.edge), put(axis, s, t, 1, this.edge),
          put(other, t, 1, s, this.edge), put(other, t, -1, s, this.edge));
      }
    }
    if (c > 0) for (const i of [-1, 1]) for (const j of [-1, 1]) for (const k of [-1, 1]) {
      this.tri(put(0, i, j, k, this.edge), put(1, j, k, i, this.edge), put(2, k, i, j, this.edge));
    }
    return this;
  }

  /** Bevelled extrusion of a closed polygon. axis 'x': points are [forward, up], c0..c1 is x;
   *  'z': points are [x, up], c is forward; 'y': points are [x, forward], c is up. */
  extrude(points, c0, c1, bevel = 0.08, axis = 'x', smooth = 0.6) {
    let area = 0;
    const n = points.length;
    for (let i = 0; i < n; i++) { const a = points[i], b = points[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
    const pts = area > 0 ? points : points.slice().reverse();
    const at = axis === 'x' ? (a, b, c) => [c, b, -a] : axis === 'z' ? (a, b, c) => [a, b, -c] : (a, b, c) => [a, c, -b];
    const edgeN = pts.map((p, i) => {
      const q = pts[(i + 1) % n], dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1;
      return [dy / l, -dx / l];
    });
    const inset = pts.map((p, i) => {
      const a = edgeN[(i + n - 1) % n], b = edgeN[i];
      const k = bevel / Math.max(0.35, 1 + a[0] * b[0] + a[1] * b[1]);
      return [p[0] - (a[0] + b[0]) * k, p[1] - (a[1] + b[1]) * k];
    });
    const lo = Math.min(c0, c1), hi = Math.max(c0, c1);
    const faces = THREE.ShapeUtils.triangulateShape(inset.map(p => new THREE.Vector2(p[0], p[1])), []);
    const put = (p, c, nrm, shade) => { const v = at(p[0], p[1], c); return this.vertex(v[0], v[1], v[2], nrm[0], nrm[1], nrm[2], shade); };
    for (const s of [-1, 1]) {
      const nrm = at(0, 0, s), c = s < 0 ? lo : hi;
      const base = inset.map(p => put(p, c, nrm));
      for (const f of faces) this.tri(base[f[0]], base[f[1]], base[f[2]]);
    }
    const cosLimit = Math.cos(smooth);
    const cornerN = (i, j) => { // normal of edge i at the vertex it shares with edge j
      const a = edgeN[i], b = edgeN[j];
      return a[0] * b[0] + a[1] * b[1] > cosLimit ? at(a[0] + b[0], a[1] + b[1], 0) : at(a[0], a[1], 0);
    };
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, nA = cornerN(i, (i + n - 1) % n), nB = cornerN(i, j);
      this.quad(put(pts[i], lo + bevel, nA), put(pts[j], lo + bevel, nB), put(pts[j], hi - bevel, nB), put(pts[i], hi - bevel, nA));
      if (bevel <= 0) continue;
      for (const s of [-1, 1]) {
        const c = s < 0 ? lo : hi, nF = at(0, 0, s), e = this.edge;
        this.quad(put(inset[i], c, nF, e), put(inset[j], c, nF, e), put(pts[j], c - s * bevel, nB, e), put(pts[i], c - s * bevel, nA, e));
      }
    }
    return this;
  }

  /** Surface of revolution about a line parallel to Z. profile: [radius, forward] pairs. */
  lathe(profile, x = 0, y = 0, seg = 14, smooth = 0.55) {
    const m = profile.length - 1, nrm = [];
    for (let i = 0; i < m; i++) {
      const dr = profile[i + 1][0] - profile[i][0], df = profile[i + 1][1] - profile[i][1], l = Math.hypot(dr, df) || 1;
      nrm.push([df / l, -dr / l]); // [radial, forward]
    }
    const cosLimit = Math.cos(smooth);
    const blend = (a, b) => (b && a[0] * b[0] + a[1] * b[1] > cosLimit ? [a[0] + b[0], a[1] + b[1]] : a);
    for (let i = 0; i < m; i++) {
      const [r0, f0] = profile[i], [r1, f1] = profile[i + 1];
      const n0 = blend(nrm[i], nrm[i - 1]), n1 = blend(nrm[i], nrm[i + 1]);
      const bevelled = Math.abs(nrm[i][0]) > 0.3 && Math.abs(nrm[i][1]) > 0.3 && Math.hypot(r1 - r0, f1 - f0) < 0.2;
      const shade = bevelled ? this.edge : 1;
      let pa = -1, pb = -1;
      for (let k = 0; k <= seg; k++) {
        const a = k / seg * TAU, c = Math.cos(a), s = Math.sin(a);
        const va = this.vertex(x + c * r0, y + s * r0, -f0, c * n0[0], s * n0[0], -n0[1], shade);
        const vb = this.vertex(x + c * r1, y + s * r1, -f1, c * n1[0], s * n1[0], -n1[1], shade);
        if (k) this.quad(pa, va, vb, pb);
        pa = va; pb = vb;
      }
    }
    return this;
  }

  /** Solid cylinder along Z from forward f0 to f1. */
  cyl(x, y, f0, f1, r, seg = 14, bevel = 0.05) {
    return this.lathe([[0, f0], [r - bevel, f0], [r, f0 + bevel], [r, f1 - bevel], [r - bevel, f1], [0, f1]], x, y, seg);
  }

  /** Lofts a surface through rings of equal length. Smooth shaded; ends are capped flat. */
  loft(rings, { caps = true, flat = false } = {}) {
    const n = rings[0].length, m = rings.length;
    const mid = r => r.reduce((a, p) => [a[0] + p[0] / n, a[1] + p[1] / n, a[2] + p[2] / n], [0, 0, 0]);
    const mids = rings.map(mid);
    const normals = rings.map(r => r.map(() => [0, 0, 0]));
    const faceNormal = (i, k) => {
      const k1 = (k + 1) % n, a = rings[i][k], b = rings[i][k1], c = rings[i + 1][k1], d = rings[i + 1][k];
      const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], v = [d[0] - b[0], d[1] - b[1], d[2] - b[2]];
      const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const ox = (a[0] + c[0]) / 2 - (mids[i][0] + mids[i + 1][0]) / 2, oy = (a[1] + c[1]) / 2 - (mids[i][1] + mids[i + 1][1]) / 2;
      const oz = (a[2] + c[2]) / 2 - (mids[i][2] + mids[i + 1][2]) / 2;
      const s = f[0] * ox + f[1] * oy + f[2] * oz < 0 ? -1 : 1, l = Math.hypot(...f) || 1;
      return flat ? [f[0] * s / l, f[1] * s / l, f[2] * s / l] : [f[0] * s, f[1] * s, f[2] * s];
    };
    if (flat) {
      for (let i = 0; i < m - 1; i++) for (let k = 0; k < n; k++) {
        const f = faceNormal(i, k), k1 = (k + 1) % n;
        const [a, b, c, d] = [rings[i][k], rings[i][k1], rings[i + 1][k1], rings[i + 1][k]].map(p => this.vertex(...p, ...f));
        this.quad(a, b, c, d);
      }
    } else {
      for (let i = 0; i < m - 1; i++) for (let k = 0; k < n; k++) {
        const f = faceNormal(i, k), k1 = (k + 1) % n;
        for (const t of [normals[i][k], normals[i][k1], normals[i + 1][k1], normals[i + 1][k]]) { t[0] += f[0]; t[1] += f[1]; t[2] += f[2]; }
      }
      const ids = rings.map((r, i) => r.map((p, k) => this.vertex(...p, ...normals[i][k])));
      for (let i = 0; i < m - 1; i++) for (let k = 0; k < n; k++) this.quad(ids[i][k], ids[i][(k + 1) % n], ids[i + 1][(k + 1) % n], ids[i + 1][k]);
    }
    if (caps) for (const [i, j] of [[0, 1], [m - 1, m - 2]]) {
      const c = mids[i], d = [c[0] - mids[j][0], c[1] - mids[j][1], c[2] - mids[j][2]];
      const l = Math.hypot(...d);
      if (l < 1e-6) continue;
      const centre = this.vertex(...c, ...d), rim = rings[i].map(p => this.vertex(...p, ...d));
      for (let k = 0; k < n; k++) this.tri(centre, rim[k], rim[(k + 1) % n]);
    }
    return this;
  }

  /** Vertical body volume. sections: [y, halfWidth, halfDepth, zCentre = 0, xCentre = 0]; square 0..1 squares the outline. */
  trunk(sections, seg = 16, square = 0.35, opts) {
    return this.loft(sections.map(([y, w, d, z = 0, x = 0]) => ring([x, y, z], [w, 0, 0], [0, 0, d], seg, square)), opts);
  }

  /** Forward-running volume. sections: [forward, halfWidth, halfHeight, yCentre = 0, xCentre = 0]. */
  hull(sections, seg = 14, square = 0.4, opts) {
    return this.loft(sections.map(([f, w, h, y = 0, x = 0]) => ring([x, y, -f], [w, 0, 0], [0, h, 0], seg, square)), opts);
  }

  /** Rounded tube through points [x, y, z, radius] with hemispherical ends. flat squashes one axis. */
  tube(points, seg = 8, { flat = 1, round = true, up = null } = {}) {
    const P = points.map(p => new THREE.Vector3(p[0], p[1], p[2])), R = points.map(p => p[3]);
    const dirs = P.map((p, i) => {
      const d = new THREE.Vector3();
      if (i > 0) d.add(_v.subVectors(p, P[i - 1]).normalize());
      if (i < P.length - 1) d.add(_v.subVectors(P[i + 1], p).normalize());
      return d.normalize();
    });
    let side = up ? new THREE.Vector3(...up).cross(dirs[0]) : Math.abs(dirs[0].y) < 0.9 ? new THREE.Vector3(0, 1, 0).cross(dirs[0]) : new THREE.Vector3(1, 0, 0);
    const rings = [];
    const add = (p, d, r) => {
      side.addScaledVector(d, -side.dot(d)).normalize();
      const w = new THREE.Vector3().crossVectors(d, side);
      rings.push(ring([p.x, p.y, p.z], [side.x * r, side.y * r, side.z * r], [w.x * r * flat, w.y * r * flat, w.z * r * flat], seg, 0));
    };
    const cap = (i, sign, angles) => { for (const a of angles) add(_n.copy(P[i]).addScaledVector(dirs[i], sign * R[i] * Math.sin(a)), dirs[i], R[i] * Math.cos(a)); };
    if (round) cap(0, -1, [1.25, 0.7]);
    P.forEach((p, i) => add(p, dirs[i], R[i]));
    if (round) cap(P.length - 1, 1, [0.7, 1.25]);
    return this.loft(rings);
  }

  /** Ellipsoid. */
  ball(x, y, z, rx, ry, rz, seg = 14, rows = 8) {
    const rings = [];
    for (let i = 0; i <= rows; i++) {
      const a = lerp(-1.45, 1.45, i / rows);
      rings.push(ring([x, y + Math.sin(a) * ry, z], [Math.cos(a) * rx, 0, 0], [0, 0, Math.cos(a) * rz], seg, 0));
    }
    return this.loft(rings);
  }

  /** Copies another geometry in, through the current transform. */
  append(geometry) {
    const p = geometry.attributes.position, n = geometry.attributes.normal, c = geometry.attributes.color, g = geometry.attributes.gloss, m = geometry.attributes.surface;
    const base = this.pos.length / 3, rgb = this.rgb, gloss = this.gloss, surface = this.surface;
    for (let i = 0; i < p.count; i++) {
      this.rgb = [c.getX(i), c.getY(i), c.getZ(i)];
      this.gloss = g.getX(i); this.surface = m ? m.getX(i) : 0;
      this.vertex(p.getX(i), p.getY(i), p.getZ(i), n.getX(i), n.getY(i), n.getZ(i));
    }
    for (const i of geometry.index.array) this.idx.push(base + i);
    this.rgb = rgb; this.gloss = gloss; this.surface = surface;
    return this;
  }

  /** Darkens creases: the surface is voxelised and each vertex looks out through its hemisphere. Runs in a few ms. */
  occlude(strength = 0.6, cell = 0.3, reach = 6) {
    const p = this.pos, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i++) { const a = i % 3; if (p[i] < lo[a]) lo[a] = p[i]; if (p[i] > hi[a]) hi[a] = p[i]; }
    const nx = Math.ceil((hi[0] - lo[0]) / cell) + 2, ny = Math.ceil((hi[1] - lo[1]) / cell) + 2, nz = Math.ceil((hi[2] - lo[2]) / cell) + 2;
    const grid = new Uint8Array(nx * ny * nz);
    const cellAt = (x, y, z) => {
      const i = Math.floor((x - lo[0]) / cell), j = Math.floor((y - lo[1]) / cell), k = Math.floor((z - lo[2]) / cell);
      return i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? -1 : i + nx * (j + ny * k);
    };
    for (let t = 0; t < this.idx.length; t += 3) {
      const a = this.idx[t] * 3, b = this.idx[t + 1] * 3, c = this.idx[t + 2] * 3;
      const len = Math.max(dist(p, a, b), dist(p, b, c), dist(p, a, c)), n = Math.min(60, Math.ceil(len / cell) + 1);
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
        const u = i / n, v = j / n, w = 1 - u - v;
        const g = cellAt(p[a] * w + p[b] * u + p[c] * v, p[a + 1] * w + p[b + 1] * u + p[c + 1] * v, p[a + 2] * w + p[b + 2] * u + p[c + 2] * v);
        if (g >= 0) grid[g] = 1;
      }
    }
    for (let i = 0; i < p.length; i += 3) {
      const nX = this.nor[i], nY = this.nor[i + 1], nZ = this.nor[i + 2];
      let hit = 0, total = 0;
      for (const d of DIRS) {
        const facing = d[0] * nX + d[1] * nY + d[2] * nZ;
        if (facing < 0.25) continue;
        total += facing;
        for (let s = 1; s <= reach; s++) {
          const r = (s + 0.6) * cell;
          const g = cellAt(p[i] + nX * cell + d[0] * r, p[i + 1] + nY * cell + d[1] * r, p[i + 2] + nZ * cell + d[2] * r);
          if (g >= 0 && grid[g]) { hit += facing * (1 - (s - 1) / reach); break; }
        }
      }
      const k = 1 - strength * Math.min(1, hit / total * 1.3);
      this.col[i] *= k; this.col[i + 1] *= k; this.col[i + 2] *= k;
    }
    return this;
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('gloss', new THREE.Float32BufferAttribute(this.gls, 1));
    g.setAttribute('surface', new THREE.BufferAttribute(Uint8Array.from(this.mat), 1));
    g.setIndex(this.idx);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

/** Superellipse ring around centre c spanned by half-axes u and v. */
export function ring(c, u, v, seg, square) {
  const e = 1 - square * 0.75, out = [];
  for (let i = 0; i < seg; i++) {
    const a = (i + 0.5) / seg * TAU, x = Math.cos(a), y = Math.sin(a);
    const p = Math.sign(x) * Math.abs(x) ** e, q = Math.sign(y) * Math.abs(y) ** e;
    out.push([c[0] + u[0] * p + v[0] * q, c[1] + u[1] * p + v[1] * q, c[2] + u[2] * p + v[2] * q]);
  }
  return out;
}

const dist = (p, a, b) => Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]);

const DIRS = []; // even spread of directions (Fibonacci sphere)
for (let i = 0; i < 40; i++) {
  const y = 1 - (i + 0.5) / 20, r = Math.sqrt(1 - y * y), a = i * 2.399963;
  DIRS.push([Math.cos(a) * r, y, Math.sin(a) * r]);
}
