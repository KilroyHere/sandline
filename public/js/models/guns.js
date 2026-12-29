// The weapons. Units are inches, origin at the right-hand grip, barrel along -Z.
// Side profiles are [forward, up] pairs, so the numbers read like a tracing of the real silhouette.
import { MeshBuilder } from './mesh.js';
import { MATERIAL } from './detail.js';
import { W } from '../weapons.js';

const STEEL = 0x42403d, DARK = 0x2c2a28, BLACK = 0x1c1c1c, WOOD = 0x6e452b, WOOD_DARK = 0x5a3824;
const TAN = 0xb7935f, GREEN = 0x5d634a, SILVER = 0x8a8780, BRASS = 0xc99a45, HOLE = 0x050506;

// Paint decides the material: anything not listed here is metal.
const SURFACE = new Map([[WOOD, MATERIAL.wood], [WOOD_DARK, MATERIAL.wood], [HOLE, MATERIAL.plain], ...[BLACK, TAN, GREEN, 0x4b5039, 0x3b3b39, 0x393938, 0x2a2a29, 0x9a794c, 0x5b6a3a, 0xd8d2bd, 0x4f8fb5, 0xd9b23c, 0x8a4a2a, 0x232321, 0x222221, 0x282826, 0x4a4740, 0x5a564d, 0x33322f, 0x35342f, 0x9c2f25].map(c => [c, MATERIAL.polymer]), [0x2f7f96, MATERIAL.glass], [0x3a5a78, MATERIAL.glass]]);
class GunBuilder extends MeshBuilder {
  paint(hex, gloss, edge) { return super.paint(hex, gloss, edge, SURFACE?.get(hex) ?? MATERIAL.metal); }
  /** Small parts only the first-person view can see; soldiers and dropped guns go without them. */
  fine(fn) { const from = this.idx.length; fn(this); (this.skip ||= []).push([from, this.idx.length]); return this; }
  /** Wood figure on everything fn adds: long streaks that wander along the barrel, with a few dark pores. */
  figure(fn, depth = 0.3) {
    const from = this.pos.length / 3; fn(this);
    for (let i = from; i < this.pos.length / 3; i++) {
      const x = this.pos[i * 3], y = this.pos[i * 3 + 1], z = this.pos[i * 3 + 2], wander = Math.sin(z * 0.55 + y * 0.8) * 0.5 + Math.sin(z * 0.21 + 1.7) * 0.8;
      const k = 1 + depth * (0.55 * Math.sin((y * 1.9 + x * 1.3 + wander) * 2.1) + 0.45 * Math.sin((y - x * 0.6) * 9 + wander * 5 + Math.sin(z * 1.7)));
      for (let a = 0; a < 3; a++) this.col[i * 3 + a] = Math.min(1, this.col[i * 3 + a] * (a === 2 ? k * k : k));
    }
    return this;
  }
  /** A line of stamped characters on a side face: short pale strokes that read as a serial number. */
  stamp(x, y, f, n, size = 0.16, hex = 0x8d8a82) {
    this.paint(hex, 0.3, 1);
    for (let i = 0; i < n; i++) { const c = (i * 7 + n * 3) % 5, z = -f + i * size * 0.78; if (c === 4) continue;
      this.box(x, y, z, 0.012, size, size * 0.18, 0); this.box(x, y + (c - 1) * size * 0.32, z + size * 0.18, 0.012, size * 0.18, size * 0.36, 0); }
    return this;
  }
  /** Slotted screw head on a side face: s is the side, -1 or 1. */
  screw(x, y, f, s, r = 0.13) {
    this.paint(0x4e4c48, 0.55, 1.6); this.at(x, y, -f, 0, Math.PI / 2, 0, () => this.cyl(0, 0, -0.045, 0.045, r, 9, 0.025));
    this.paint(HOLE, 0.05, 1); return this.at(x + s * 0.05, y, -f, (x * 7 + f * 3) % 3, 0, 0, () => this.box(0, 0, 0, 0.015, r * 1.5, r * 0.3, 0));
  }
}

/** Swept curve for magazines: centre line starts at [f, y] heading down and bends forward. */
function curvedOutline(f, y, length, depth, radius, from = 0, to = 1, shift = 0, taper = 0) {
  const front = [], back = [], steps = 9;
  for (let i = 0; i <= steps; i++) {
    const s = (from + (to - from) * i / steps) * length, a = s / radius;
    const cx = f + radius * (1 - Math.cos(a)), cy = y - radius * Math.sin(a);
    const h = depth / 2 * (1 - taper * i / steps);
    front.push([cx + Math.cos(a) * (h + shift), cy + Math.sin(a) * (h + shift)]);
    back.unshift([cx + Math.cos(a) * (shift - h), cy + Math.sin(a) * (shift - h)]);
  }
  return front.concat(back);
}

/** Trigger guard strip and trigger blade. */
function trigger(b, f0, f1, top, drop) {
  b.paint(DARK, 0.45);
  b.tube([[0, top, -f0, 0.11], [0, top - drop * 0.8, -f0 - 0.12, 0.11], [0, top - drop, -f0 - 0.45, 0.11], [0, top - drop, -f1 + 0.45, 0.11],
    [0, top - drop * 0.75, -f1 + 0.05, 0.11], [0, top, -f1, 0.11]], 6, { round: false });
  b.paint(SILVER, 0.6);
  const m = f0 * 0.45 + f1 * 0.55;
  b.tube([[0, top + 0.1, -m, 0.13], [0, top - drop * 0.35, -m + 0.1, 0.11], [0, top - drop * 0.72, -m - 0.08, 0.09]], 6);
}

/** Barrel end with a dark recessed bore. */
function bore(b, y, f, r, seg = 12) {
  b.paint(HOLE, 0, 1);
  b.lathe([[r, f + 0.004], [0, f + 0.004]], 0, y, seg);
}

/** Accessory rail: a base strip with cross teeth. */
function rail(b, y, f0, f1, w = 0.82) {
  b.paint(DARK, 0.4);
  b.box(0, y + 0.07, -(f0 + f1) / 2, w * 0.72, 0.16, f1 - f0, 0.02);
  for (let f = f0 + 0.14; f < f1 - 0.1; f += 0.42) b.box(0, y + 0.2, -f, w, 0.15, 0.21, 0.03);
}

const mirror = (b, x, fn) => { fn(x, 1); fn(-x, -1); };

function ak(body, mag, bolt) {
  const b = body;
  // Stamped receiver, trunnion rivets and ribbed dust cover.
  b.paint(STEEL, 0.5);
  b.extrude([[-2.3, 1.75], [8.3, 1.75], [8.3, 3.32], [-2.3, 3.32]], -0.66, 0.66, 0.09);
  const cover = (h, w) => [[-w, 3.25], [-w, 3.62], [-w * 0.86, 3.62 + h * 0.55], [-w * 0.5, 3.62 + h * 0.92], [0, 3.62 + h], [w * 0.5, 3.62 + h * 0.92], [w * 0.86, 3.62 + h * 0.55], [w, 3.62], [w, 3.25]];
  b.paint(DARK, 0.4);
  b.extrude(cover(0.52, 0.6), -2.25, 6.9, 0.07, 'z', 0.9);
  for (const f of [-1.5, -0.35, 0.8, 1.95, 3.1, 4.25]) b.extrude(cover(0.585, 0.655), f, f + 0.5, 0.09, 'z', 0.9);
  b.paint(SILVER, 0.5);
  mirror(b, 0.67, x => { for (const [f, y] of [[7.7, 2.1], [7.7, 2.9], [6.9, 2.1], [-1.7, 2.2], [-1.7, 2.9], [2.2, 2.0]]) b.at(x, y, -f, 0, Math.PI / 2, 0, () => b.cyl(0, 0, -0.04, 0.04, 0.11, 7, 0.02)); });
  // Magazine well lip and selector lever.
  b.paint(STEEL, 0.5);
  b.box(0, 1.72, -4.45, 1.2, 0.3, 3.0, 0.05);
  b.paint(DARK, 0.5);
  b.at(0.72, 2.75, -2.2, 0.07, 0, 0, () => { b.box(0, 0, 0, 0.08, 0.36, 4.6, 0.03); b.box(0.06, 0.02, 2.0, 0.16, 0.5, 0.5, 0.05); });
  b.tube([[0, 1.7, -2.85, 0.13], [0, 1.0, -3.0, 0.13], [0, 0.75, -2.7, 0.1]], 6);
  trigger(b, 0.95, 2.85, 1.78, 1.15);
  // Sights, gas system, barrel.
  b.paint(STEEL, 0.5);
  b.extrude([[6.9, 3.3], [8.9, 3.3], [8.9, 4.0], [8.4, 4.4], [6.9, 4.5]], -0.5, 0.5, 0.08);
  b.paint(DARK, 0.45);
  b.extrude([[4.9, 4.3], [8.2, 4.45], [8.2, 4.62], [5.0, 4.58]], -0.22, 0.22, 0.03);
  b.box(0, 4.72, -5.05, 0.62, 0.3, 0.14, 0.03);
  b.paint(STEEL, 0.55);
  b.lathe([[0, 8], [0.36, 8], [0.34, 17], [0.3, 17.2], [0.3, 21.6], [0, 21.6]], 0, 3.3, 14);
  b.lathe([[0, 14.6], [0.36, 14.6], [0.36, 17.6], [0, 17.6]], 0, 4.1, 12);
  b.lathe([[0.4, 15.3], [0.44, 15.3], [0.44, 15.5], [0.36, 15.5]], 0, 4.1, 12);
  b.extrude([[17.0, 2.9], [18.3, 2.9], [18.3, 3.7], [17.7, 4.5], [17.0, 4.5]], -0.42, 0.42, 0.08);
  b.extrude([[19.7, 2.85], [21.0, 2.85], [21.0, 3.75], [20.65, 4.4], [20.05, 4.4], [19.7, 3.75]], -0.38, 0.38, 0.08);
  mirror(b, 0.3, x => b.extrude([[20.0, 4.3], [20.7, 4.3], [20.62, 5.35], [20.08, 5.35]], x - 0.07, x + 0.07, 0.03));
  b.at(0, 4.3, -20.35, Math.PI / 2, 0, 0, () => b.cyl(0, 0, 0, 0.8, 0.07, 6, 0.02));
  b.paint(SILVER, 0.5);
  b.cyl(0, 2.62, 14.8, 21.2, 0.08, 6, 0.02);
  b.paint(DARK, 0.5);
  b.lathe([[0, 21.3], [0.4, 21.3], [0.44, 21.4], [0.44, 22.7], [0.36, 23.0], [0.2, 23.0]], 0, 3.3, 12);
  bore(b, 3.3, 23.0, 0.2);
  // Wood furniture with steel caps.
  b.paint(WOOD, 0.42, 1.2);
  b.figure(() => {
    b.hull([[8.7, 0.76, 0.6, 2.72], [9.0, 0.88, 0.74, 2.68], [9.6, 0.94, 0.8, 2.65], [10.4, 1.05, 0.9, 2.6], [11.3, 1.1, 0.94, 2.57], [12.2, 1.05, 0.9, 2.6], [13.1, 0.95, 0.8, 2.66], [14.1, 0.87, 0.73, 2.7], [14.6, 0.78, 0.64, 2.74]], 24, 0.5);
    b.hull([[9.0, 0.56, 0.46, 4.12], [9.3, 0.62, 0.52, 4.14], [10.8, 0.62, 0.53, 4.15], [12.4, 0.6, 0.52, 4.15], [13.9, 0.58, 0.5, 4.14], [14.5, 0.5, 0.44, 4.12]], 20, 0.3);
    // Stock: narrow wrist behind the receiver, deepening to an oval butt.
    b.hull([[-2.0, 0.6, 0.68, 2.5], [-2.6, 0.62, 0.7, 2.45], [-3.8, 0.62, 0.74, 2.28], [-5.4, 0.64, 1.05, 1.82], [-7.4, 0.67, 1.5, 1.24], [-9.4, 0.7, 1.92, 0.7], [-11.2, 0.7, 2.24, 0.32], [-11.75, 0.66, 2.3, 0.26]], 24, 0.45);
  });
  b.paint(WOOD_DARK, 0.4, 1.25);
  b.figure(() => b.extrude([[-0.95, 1.85], [0.95, 1.85], [0.72, 0.9], [0.52, -0.6], [0.1, -2.0], [-0.2, -2.25], [-1.7, -2.05], [-1.75, -1.7], [-1.35, -0.3], [-1.2, 0.9]], -0.56, 0.56, 0.24, 'x', 0.5));
  b.paint(HOLE, 0.1, 1);
  mirror(b, 0.99, x => { for (const f of [10.2, 12.6]) b.box(x * 0.965, 3.02, -f, 0.1, 0.16, 1.3, 0.02); });
  b.paint(STEEL, 0.5);
  b.hull([[8.3, 0.8, 0.7, 2.75], [8.75, 0.8, 0.7, 2.75]], 14, 0.55);
  b.hull([[14.5, 0.82, 0.7, 2.75], [14.95, 0.76, 0.66, 2.78]], 14, 0.55);
  b.extrude([[-11.72, 2.72], [-11.98, 2.6], [-12.2, -1.85], [-11.9, -2.05]], -0.62, 0.62, 0.08);
  // Closed rear of the cover with the recoil spring button, pressed magazine well, ejection slot, screws, sling loop.
  b.paint(DARK, 0.5);
  b.extrude([[-0.56, 3.28], [-0.56, 3.62], [-0.48, 3.92], [-0.28, 4.08], [0.28, 4.08], [0.48, 3.92], [0.56, 3.62], [0.56, 3.28]], -2.36, -2.2, 0.05, 'z', 0.9);
  b.paint(SILVER, 0.6); b.box(0, 3.6, 2.4, 0.3, 0.34, 0.16, 0.04);
  b.paint(STEEL, 0.5, 1.7);
  mirror(b, 0.665, x => b.extrude([[3.3, 1.95], [5.6, 1.95], [5.6, 2.75], [3.3, 2.75]], x - 0.025, x + 0.025, 0.02));
  b.paint(HOLE, 0.05, 1); b.box(0.63, 3.5, -4.6, 0.06, 0.46, 4.5, 0);
  mirror(b, 0.69, (x, s) => { b.screw(x, 2.5, -2.9, s); b.screw(x, 2.35, -3.9, s); });
  b.paint(STEEL, 0.5); b.tube([[-0.7, 0.4, 10.6, 0.07], [-1.05, 0.3, 10.6, 0.07], [-1.05, -0.5, 10.6, 0.07], [-0.7, -0.6, 10.6, 0.07]], 5, { round: false });
  b.fine(() => {
    b.stamp(-0.672, 2.35, 7.55, 9); b.stamp(-0.672, 2.05, 7.35, 5, 0.12);
    // Rear sight: graduated leaf and slider. Trunnion pin, magazine catch lip, seam under the cover.
    b.paint(0xb9b5a6, 0.3, 1); for (let i = 0; i < 7; i++) b.box(-0.09, 4.612 + (i * 0.4) * -0.012, -5.5 - i * 0.36, 0.13, 0.03, 0.035, 0);
    b.paint(DARK, 0.5, 1.8); b.box(0, 4.58, -6.7, 0.62, 0.2, 0.42, 0.05);
    b.paint(HOLE, 0.05, 1); b.box(0, 4.88, -5.05, 0.1, 0.12, 0.16, 0);
    b.paint(SILVER, 0.55, 1.4); mirror(b, 0.675, x => { for (const [f, y] of [[-1.2, 2.55], [4.9, 3.0], [6.2, 3.0]]) b.at(x, y, -f, 0, Math.PI / 2, 0, () => b.cyl(0, 0, -0.03, 0.03, 0.09, 10, 0.02)); });
    b.paint(STEEL, 0.5, 1.9); mirror(b, 0.69, x => b.box(x, 1.8, -3.2, 0.05, 0.12, 10.8, 0.02)); // folded lower edge of the stamping
  });
  // Curved magazine with pressed ribs.
  const m = mag;
  const outline = (from, to, depth, shift) => curvedOutline(4.35, 2.2, 9.4, depth, 11.5, from, to, shift);
  m.paint(0x37342f, 0.5, 1.7);
  m.extrude(outline(0, 1, 2.6, 0), -0.44, 0.44, 0.12);
  m.paint(0x423e38, 0.52, 1.7);
  for (const s of [-0.84, -0.28, 0.28, 0.84]) m.extrude(outline(0.16, 0.93, 0.3, s), -0.53, 0.53, 0.1);
  for (const t of [0.12, 0.93]) m.extrude(outline(t, t + 0.045, 2.68, 0), -0.52, 0.52, 0.05);
  m.paint(DARK, 0.4);
  m.extrude(outline(0.975, 1.02, 2.9, 0), -0.54, 0.54, 0.06);
  // Bolt carrier in the ejection slot, with the charging handle.
  bolt.paint(SILVER, 0.7);
  bolt.box(0.58, 3.52, -4.6, 0.16, 0.36, 4.0, 0.05);
  bolt.tube([[0.6, 3.5, -6.2, 0.17], [1.25, 3.5, -6.2, 0.15], [1.55, 3.62, -6.1, 0.17]], 8);
  return { muzzle: [0, 3.3, -23], eject: [0.8, 3.6, -4.2], gripL: [0, 2.65, -11.6], travel: 3.1, axisY: 3.3 };
}

function m4(body, mag, bolt) {
  const b = body, bodyCol = 0x343433;
  b.paint(bodyCol, 0.42);
  // Lower with flared magazine well, upper receiver.
  b.extrude([[-1.9, 1.75], [2.55, 1.7], [2.62, 0.75], [2.9, 0.6], [5.8, 0.6], [6.05, 0.75], [6.15, 2.75], [-1.5, 2.75], [-2.0, 2.4]], -0.62, 0.62, 0.1);
  const hexagon = (w, y0, y1, c) => [[-w, y0 + c * 0.4], [-w, y1 - c], [-w + c, y1], [w - c, y1], [w, y1 - c], [w, y0 + c * 0.4], [w - c * 0.4, y0], [-w + c * 0.4, y0]];
  b.paint(0x2e2e2d, 0.45);
  b.extrude(hexagon(0.6, 2.7, 4.2, 0.28), -2.0, 6.5, 0.07, 'z');
  b.paint(SILVER, 0.5);
  mirror(b, 0.64, x => { for (const [f, y] of [[-1.4, 2.35], [5.6, 2.35], [0.1, 2.2]]) b.at(x, y, -f, 0, Math.PI / 2, 0, () => b.cyl(0, 0, -0.05, 0.05, 0.12, 8, 0.02)); });
  b.paint(DARK, 0.4);
  b.box(-0.68, 2.25, -2.5, 0.12, 0.7, 0.5, 0.04);
  b.box(-0.68, 2.0, 0.55, 0.14, 0.2, 0.75, 0.04);
  b.at(0.66, 3.2, 0.35, 0, 0.5, 0, () => b.cyl(0, 0, -0.5, 0.4, 0.26, 10, 0.05));
  b.paint(HOLE, 0.1, 1);
  b.box(0.6, 3.45, -3.4, 0.03, 0.62, 2.4, 0);
    trigger(b, 0.75, 2.6, 1.75, 1.15);
  // Free-float octagonal handguard with cooling vents.
  b.paint(0x3b3b39, 0.35);
  const oct = (w, h, y) => [[-w, y - h * 0.42], [-w, y + h * 0.42], [-w * 0.5, y + h], [w * 0.5, y + h], [w, y + h * 0.42], [w, y - h * 0.42], [w * 0.5, y - h], [-w * 0.5, y - h]];
  b.extrude(oct(0.96, 0.98, 3.35), 6.6, 15.4, 0.1, 'z');
  b.paint(DARK, 0.45);
  b.extrude(oct(0.8, 0.82, 3.35), 6.3, 6.8, 0.05, 'z');
  b.paint(HOLE, 0.05, 1);
  for (let i = 0; i < 5; i++) {
    const f = 7.8 + i * 1.62;
    mirror(b, 0.96, (x, s) => {
      b.box(x, 3.35, -f, 0.03, 0.34, 1.05, 0);
      b.at(s * 0.725, 2.665, -f, 0, 0, s * -0.86, () => b.box(0, 0, 0, 0.03, 0.34, 1.05, 0));
    });
  }
  rail(b, 4.18, -1.9, 15.3);
  // Barrel, low gas block, A-frame front sight, birdcage flash hider.
  b.paint(STEEL, 0.55);
  b.lathe([[0, 15], [0.38, 15], [0.38, 16.6], [0.3, 16.7], [0.3, 19.4], [0, 19.4]], 0, 3.35, 14);
  b.paint(DARK, 0.5);
  b.lathe([[0, 19.2], [0.34, 19.2], [0.42, 19.3], [0.42, 21.0], [0.38, 21.15], [0.2, 21.15]], 0, 3.35, 12);
  bore(b, 3.35, 21.15, 0.2);
  b.paint(HOLE, 0.05, 1);
  for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2 + 0.3; b.at(Math.cos(a) * 0.42, 3.35 + Math.sin(a) * 0.42, -20.3, 0, 0, a, () => b.box(0, 0, 0, 0.03, 0.14, 1.0, 0)); }
  b.paint(DARK, 0.45);
  b.extrude([[15.5, 2.9], [16.7, 2.9], [16.7, 3.9], [16.3, 5.1], [15.9, 5.1], [15.5, 3.9]], -0.3, 0.3, 0.07);
  mirror(b, 0.24, x => b.extrude([[15.8, 5.0], [16.4, 5.0], [16.3, 5.65], [15.9, 5.65]], x - 0.05, x + 0.05, 0.02));
  b.box(0, 5.25, -16.1, 0.1, 0.5, 0.1, 0.02);
  // Rear aperture sight.
  b.box(0, 4.56, 0.7, 0.84, 0.28, 1.1, 0.06);
  mirror(b, 0.36, x => b.extrude([[-0.98, 4.66], [-0.3, 4.66], [-0.46, 5.2], [-0.54, 5.36], [-0.72, 5.36], [-0.8, 5.2]], x - 0.055, x + 0.055, 0.03));
  b.lathe([[0.1, -0.7], [0.22, -0.7], [0.24, -0.66], [0.24, -0.6], [0.22, -0.56], [0.1, -0.56], [0.1, -0.7]], 0, 5.18, 18);
  b.box(0, 4.82, 0.63, 0.14, 0.3, 0.12, 0.03);
  b.at(0.5, 4.75, 0.65, 0, Math.PI / 2, 0, () => b.cyl(0, 0, -0.1, 0.1, 0.2, 12, 0.03));
  // Buffer tube, castle nut and collapsible stock.
  b.paint(DARK, 0.45);
  b.lathe([[0, -8.6], [0.52, -8.6], [0.52, -2.3], [0.7, -2.3], [0.7, -1.9], [0, -1.9]], 0, 3.3, 12);
  b.paint(0x393938, 0.3);
  b.extrude([[-4.4, 4.0], [-10.2, 4.1], [-10.6, 3.9], [-10.8, -0.9], [-10.5, -1.15], [-9.7, -1.1], [-8.7, 0.9], [-5.6, 2.1], [-4.4, 2.6]], -0.66, 0.66, 0.16);
  b.paint(BLACK, 0.15);
  b.extrude([[-10.55, 4.0], [-10.95, 3.8], [-11.15, -0.9], [-10.75, -1.1]], -0.7, 0.7, 0.1);
  b.paint(HOLE, 0.05, 1);
  mirror(b, 0.665, x => b.extrude([[-6, 2.65], [-9.6, 2.4], [-9.6, 1.6], [-8.8, 1.5], [-6.2, 2.25]], x - 0.01, x + 0.01, 0));
  // Stock ribs and release lever, brass deflector, open dust cover, sling plate, grip screw.
  b.paint(0x393938, 0.3, 1.8);
  for (let i = 0; i < 5; i++) b.box(0, 4.1, 5.4 + i * 0.75, 0.9, 0.1, 0.3, 0.04);
  mirror(b, 0.67, x => b.box(x, 3.2, 7.4, 0.08, 0.8, 4.6, 0.04));
  b.box(0, 2.25, 5.0, 0.5, 0.25, 1.5, 0.08);
  b.paint(DARK, 0.45);
  b.extrude([[0.9, 3.0], [1.75, 3.1], [1.75, 3.75], [0.9, 3.55]], 0.55, 0.95, 0.12);
  b.at(0.72, 3.02, -3.4, 0, 0, 0.35, () => b.box(0.18, 0, 0, 0.42, 0.06, 2.4, 0.02));
  b.lathe([[0.52, -2.55], [0.85, -2.55], [0.85, -2.3], [0.52, -2.3]], 0, 3.3, 14);
  b.fine(() => {
    // Left side: selector drum and lever, bolt catch paddle, stamped lines, take-down pins; castle nut notches.
    b.paint(SILVER, 0.45, 1.5); b.at(-0.66, 2.05, 0.5, 0, Math.PI / 2, 0, () => b.cyl(0, 0, -0.05, 0.06, 0.2, 14, 0.03));
    b.paint(DARK, 0.45, 1.8); b.at(-0.73, 2.05, 0.28, 0.25, 0, 0, () => b.box(0, 0, 0, 0.08, 0.17, 0.72, 0.04));
    b.box(-0.72, 2.62, -2.55, 0.1, 0.3, 0.62, 0.05); b.box(-0.71, 1.95, -2.5, 0.08, 0.16, 0.2, 0.03);
    b.stamp(-0.628, 1.35, 5.3, 10, 0.15); b.stamp(-0.628, 1.08, 5.1, 7, 0.12);
    b.paint(HOLE, 0.05, 1); mirror(b, 0.605, x => b.box(x, 2.74, -2.2, 0.03, 0.035, 8.0, 0)); // receiver halves
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2 + 0.3; b.at(Math.cos(a) * 0.7, 3.3 + Math.sin(a) * 0.7, 2.1, 0, 0, a, () => b.box(0, 0, 0, 0.06, 0.18, 0.34, 0)); }
    b.paint(DARK, 0.45, 1.6); b.extrude([[2.75, 0.55], [5.95, 0.55], [6.05, 0.95], [2.65, 0.95]], -0.66, 0.66, 0.06); // flared mouth of the magazine well
    b.paint(BLACK, 0.2, 1.4); for (let i = 0; i < 9; i++) mirror(b, 0.525, x => b.box(x, 0.9 - i * 0.3, 0.32 + i * 0.09, 0.03, 0.09, 1.05, 0.01)); // moulded grip lines
  });
  // Pistol grip.
  b.paint(0x2a2a29, 0.2);
  b.extrude([[-1.0, 1.8], [0.85, 1.8], [0.62, 0.8], [0.72, 0.2], [0.3, -0.7], [0.0, -2.0], [-0.3, -2.2], [-1.75, -2.0], [-1.8, -1.7], [-1.35, 0.2], [-1.45, 1.2]], -0.52, 0.52, 0.2);
  // Magazine: straight at the feed lips, curving forward below.
  const m = mag;
  const outline = (from, to, d, s = 0) => curvedOutline(4.3, 1.9, 8.2, d, 21, from, to, s);
  m.paint(0x44443f, 0.4, 1.6);
  m.extrude(outline(0, 1, 2.45), -0.4, 0.4, 0.1);
  m.paint(0x4d4d48, 0.42, 1.6);
  for (const s of [-0.62, 0.0, 0.62]) m.extrude(outline(0.28, 0.9, 0.3, s), -0.45, 0.45, 0.05);
  m.paint(BLACK, 0.25);
  m.extrude(outline(0.965, 1.03, 2.7), -0.5, 0.5, 0.07);
  // Charging handle stays put; the bolt carrier in the port is what cycles.
  b.paint(0x45443f, 0.5, 1.7); b.extrude([[-2.45, -0.78], [-2.0, -0.78], [-1.85, -0.3], [-0.2, -0.24], [-0.2, 0.24], [-1.85, 0.3], [-2.0, 0.78], [-2.45, 0.78]].map(([f, x]) => [x, f]), 3.95, 4.16, 0.05, 'y');
  bolt.paint(SILVER, 0.7);
  bolt.box(0.585, 3.45, -3.4, 0.1, 0.44, 2.3, 0.04);
  bolt.paint(HOLE, 0.05, 1); for (const f of [2.7, 3.1]) bolt.box(0.64, 3.5, -f, 0.01, 0.1, 0.16, 0);
  return { muzzle: [0, 3.35, -21.2], eject: [0.8, 3.45, -3.2], gripL: [0, 3.2, -10.8], travel: 2.4, axisY: 3.35, hold: true };
}

function awp(body, mag, bolt) {
  const b = body;
  // Thumbhole chassis.
  b.paint(GREEN, 0.28, 1.4);
  b.extrude([[-1.9, 1.7], [1.1, 1.7], [1.5, 1.25], [7.9, 1.15], [9.0, 1.7], [17.6, 2.0], [18.1, 2.4], [18.1, 3.0], [17.6, 3.25], [-1.9, 3.25]], -0.88, 0.88, 0.26);
  b.extrude([[-1.5, 3.2], [-4.2, 3.35], [-11.9, 3.45], [-12.5, 3.2], [-12.6, -2.2], [-12.0, -2.55], [-6.5, -2.45], [-1.1, -2.3], [0.15, -2.2], [0.45, -0.8], [0.7, 0.7], [1.05, 1.8], [-1.1, 2.0], [-1.5, 0.9], [-1.55, -0.4], [-1.7, -1.05], [-5.0, -1.1], [-6.4, -0.3], [-6.2, 1.2], [-4.2, 1.9], [-1.6, 2.0]], -0.66, 0.66, 0.2);
  b.paint(0x4b5039, 0.25, 1.3);
  b.box(0, 3.65, 7.6, 1.15, 0.7, 5.0, 0.24);
  b.paint(BLACK, 0.12);
  b.extrude([[-12.5, 3.35], [-13.3, 3.1], [-13.5, -2.1], [-12.5, -2.45]], -0.68, 0.68, 0.2);
  // Ventilation slots and bolts in the chassis.
  b.paint(HOLE, 0.05, 1);
  mirror(b, 0.885, x => { for (const f of [10.6, 12.6, 14.6]) b.extrude([[f, 2.45], [f + 1.3, 2.5], [f + 1.45, 2.85], [f + 0.15, 2.8]], x - 0.01, x + 0.01, 0); });
  b.paint(SILVER, 0.5);
  mirror(b, 0.88, x => { for (const [f, y] of [[8.1, 2.2], [2.2, 2.2]]) b.at(x, y, -f, 0, Math.PI / 2, 0, () => b.cyl(0, 0, -0.05, 0.05, 0.17, 8, 0.03)); });
  mirror(b, 0.67, (x, s) => { for (const [f, y] of [[-10.6, 2.4], [-10.6, -1.4], [-3.6, 2.6]]) b.screw(x, y, f, s, 0.16); });
  b.paint(0x4b5039, 0.25, 1.4); b.box(0, 3.62, 9.0, 1.0, 0.5, 3.4, 0.2); // cheek riser
  // Action, heavy fluted barrel, slab muzzle brake.
  b.paint(STEEL, 0.55);
  b.lathe([[0, -1.9], [0.62, -1.9], [0.72, -1.8], [0.72, 8.3], [0.62, 8.5], [0.56, 8.6], [0.56, 11], [0.42, 28.2], [0, 28.2]], 0, 3.45, 16);
  b.paint(HOLE, 0.1, 1);
  b.at(0.55, 3.75, -3.4, 0, 0, 0.5, () => b.box(0.16, 0, 0, 0.06, 0.55, 3.0, 0));
  b.paint(DARK, 0.5);
  b.hull([[27.8, 0.55, 0.5, 3.45], [28.1, 0.78, 0.55, 3.45], [31.0, 0.78, 0.55, 3.45], [31.3, 0.6, 0.45, 3.45]], 12, 0.7);
  bore(b, 3.45, 31.3, 0.24);
  b.paint(HOLE, 0.05, 1);
  mirror(b, 0.78, x => { for (const f of [28.7, 29.5, 30.3]) b.box(x, 3.45, -f, 0.04, 0.62, 0.36, 0); });
  trigger(b, 0.95, 2.9, 1.75, 1.15);
  // Folded bipod.
  b.paint(DARK, 0.4);
  b.box(0, 1.75, -16.4, 1.2, 0.5, 0.8, 0.1);
  mirror(b, 0.5, x => b.tube([[x, 1.5, -16.4, 0.17], [x * 1.1, 1.3, -10.8, 0.14], [x * 1.1, 1.25, -10.2, 0.2]], 7));
  // Scope: eyepiece, turrets, objective bell, two rings, coated lenses.
  const Y = 6.0;
  b.paint(DARK, 0.4);
  b.box(0, 4.35, -3.8, 0.8, 0.3, 8.6, 0.06);
  for (const f of [0.9, 6.7]) { b.box(0, 4.85, -f, 0.75, 0.9, 0.75, 0.08); b.lathe([[0.6, f - 0.42], [0.82, f - 0.42], [0.82, f + 0.42], [0.6, f + 0.42]], 0, Y, 16); mirror(b, 0.85, x => b.box(x, Y, -f, 0.25, 0.4, 0.5, 0.06)); }
  b.paint(0x252524, 0.55);
  b.lathe([[0.74, -4.05], [0.74, -4.4], [0.92, -4.4], [0.98, -4.25], [0.98, -2.7], [0.8, -2.2], [0.62, -1.4], [0.62, 7.6], [0.8, 8.6], [1.22, 10.2], [1.3, 10.4], [1.3, 13.1], [1.24, 13.2], [1.08, 13.2], [1.05, 12.7]], 0, Y, 20, 0.5);
  b.paint(BLACK, 0.3);
  b.lathe([[0.98, -3.7], [1.05, -3.65], [1.05, -2.95], [0.98, -2.9]], 0, Y, 20);
  for (const [x, y, rx, rz] of [[0, 0.55, Math.PI / 2, 0], [0.55, 0, 0, -Math.PI / 2]]) b.at(x, Y + y, -3.8, rx, rz ? -Math.PI / 2 : 0, 0, () => b.lathe([[0, 0], [0.5, 0], [0.5, 0.3], [0.42, 0.36], [0.42, 0.85], [0.36, 0.92], [0, 0.92]], 0, 0, 12));
  b.paint(0x2f7f96, 1, 1);
  b.lathe([[1.08, 12.75], [0, 12.95]], 0, Y, 20);
  b.paint(0x3a5a78, 1, 1);
  b.lathe([[0, -4.25], [0.76, -4.12]], 0, Y, 20);
  // Magazine.
  mag.paint(DARK, 0.4);
  mag.extrude([[3.5, 1.6], [7.2, 1.6], [7.2, 0.15], [7.0, 0.0], [3.6, 0.2], [3.5, 0.35]], -0.52, 0.52, 0.1);
  // Bolt with a turned-down handle and round knob.
  bolt.paint(SILVER, 0.75);
  bolt.lathe([[0, -3.5], [0.3, -3.5], [0.42, -3.35], [0.42, -2.6], [0.5, -2.5], [0.5, 1.5], [0, 1.5]], 0, 3.45, 14);
  bolt.tube([[0.35, 3.4, 0.9, 0.2], [1.1, 3.05, 1.05, 0.17], [1.75, 2.5, 1.35, 0.17]], 8);
  bolt.paint(BLACK, 0.5);
  bolt.ball(2.0, 2.3, 1.45, 0.42, 0.42, 0.42, 12, 7);
  return { muzzle: [0, 3.45, -31.3], eject: [0.9, 3.9, -3], gripL: [0, 2.35, -9.9], travel: 3.4, axisY: 3.45, manual: true };
}

function smg(body, mag, bolt) {
  const b = body;
  b.paint(TAN, 0.28, 1.3);
  b.extrude([[-2.7, 1.75], [3.0, 1.55], [3.5, 1.65], [8.0, 1.75], [8.8, 2.1], [9.0, 2.6], [9.0, 3.0], [-2.7, 3.0]], -0.78, 0.78, 0.18);
  b.extrude([[4.9, 1.85], [7.3, 1.85], [7.2, 0.2], [6.95, -0.75], [6.6, -1.0], [5.75, -0.95], [5.45, -0.6], [5.3, 0.4]], -0.55, 0.55, 0.2);
  b.extrude([[-1.0, 1.9], [0.95, 1.9], [0.85, 0.6], [0.75, -1.2], [0.62, -2.15], [-1.2, -2.15], [-1.3, -1.6], [-1.05, 0.5]], -0.62, 0.62, 0.2);
  b.paint(0x9a794c, 0.2, 1.2);
  mirror(b, 0.63, x => { for (let i = 0; i < 5; i++) b.box(x, 0.9 - i * 0.55, 0.12 + i * 0.03, 0.06, 0.22, 1.2, 0.03); });
  b.paint(DARK, 0.4);
  b.extrude([[-0.74, 2.95], [-0.74, 3.5], [-0.5, 3.85], [0.5, 3.85], [0.74, 3.5], [0.74, 2.95]], -2.9, 8.7, 0.08, 'z');
  rail(b, 3.83, -2.4, 2.4); rail(b, 3.83, 5.4, 8.4);
  b.box(0, 4.35, 1.9, 0.7, 0.5, 0.35, 0.08);
  b.box(0, 4.3, -8.0, 0.16, 0.55, 0.3, 0.04); mirror(b, 0.25, x => b.box(x, 4.3, -8.0, 0.1, 0.6, 0.4, 0.03));
  b.paint(HOLE, 0.05, 1);
  b.box(0.75, 3.3, -3.2, 0.03, 0.42, 2.2, 0);
  mirror(b, 0.785, x => { for (const f of [5.0, 6.2, 7.4]) b.box(x, 2.45, -f, 0.02, 0.3, 0.8, 0); });
  b.paint(STEEL, 0.55);
  b.lathe([[0, 8.7], [0.5, 8.7], [0.5, 9.4], [0.36, 9.5], [0.36, 10.9], [0.32, 11.0], [0.2, 11.0]], 0, 2.9, 14);
  bore(b, 2.9, 11.0, 0.2);
  trigger(b, 0.95, 3.0, 1.7, 1.25);
  mirror(b, 0.79, (x, s) => { for (const [f, y] of [[-1.9, 2.4], [3.4, 2.4], [8.1, 2.3]]) b.screw(x, y, f, s); });
  // Skeleton folding stock.
  b.paint(DARK, 0.4);
  b.box(0, 2.6, 2.95, 1.2, 1.5, 0.5, 0.1);
  mirror(b, 0.4, x => b.tube([[x, 3.0, 3.0, 0.16], [x, 3.0, 8.6, 0.16]], 7));
  b.tube([[0, 2.0, 3.0, 0.16], [0, 0.5, 8.6, 0.16]], 7);
  b.box(0, 1.5, 8.9, 1.15, 4.0, 0.5, 0.16);
  // Long stick magazine through the grip.
  mag.paint(0x33332f, 0.45);
  mag.extrude([[-0.75, 1.5], [0.6, 1.5], [0.45, -5.6], [-0.95, -5.6]], -0.38, 0.38, 0.08);
  mag.paint(0x4a4a45, 0.45);
  mag.extrude([[-0.45, -2.3], [0.2, -2.3], [0.12, -5.3], [-0.55, -5.3]], -0.42, 0.42, 0.04);
  mag.paint(BLACK, 0.2);
  mag.extrude([[-1.15, -5.5], [0.65, -5.5], [0.65, -5.9], [-1.15, -5.9]], -0.5, 0.5, 0.08);
  bolt.paint(SILVER, 0.6);
  bolt.box(0, 4.05, -4.8, 1.3, 0.3, 0.42, 0.08);
  bolt.box(0, 3.9, -4.8, 0.5, 0.2, 0.6, 0.03);
  return { muzzle: [0, 2.9, -11], eject: [0.9, 3.3, -3.2], gripL: [0, 0.6, -6.3], travel: 2.0, axisY: 2.9 };
}

function deagle(body, mag, bolt) {
  const b = body;
  const INOX = 0x8c8982;
  b.paint(INOX, 0.55, 1.3);
  b.extrude([[-2.1, 1.55], [-0.9, 1.35], [3.4, 1.35], [6.4, 1.5], [7.6, 1.75], [7.6, 2.3], [-2.1, 2.3]], -0.6, 0.6, 0.12);
  // Fixed barrel: massive triangular top with a rib.
  const top = (w, y0, y1) => [[-w, y0], [-w, y0 + 0.62], [-w * 0.52, y1], [w * 0.52, y1], [w, y0 + 0.62], [w, y0]];
  b.extrude(top(0.66, 2.25, 3.75), 2.35, 8.7, 0.1, 'z');
  b.paint(DARK, 0.4);
  for (let f = 3.0; f < 7.4; f += 0.5) b.box(0, 3.79, -f, 0.5, 0.14, 0.26, 0.03);
  b.extrude([[7.6, 3.7], [8.4, 3.7], [8.35, 4.1], [8.1, 4.12]], -0.1, 0.1, 0.03);
  b.paint(STEEL, 0.6);
  b.lathe([[0.3, 8.72], [0.42, 8.72], [0.42, 8.66]], 0, 3.0, 16);
  bore(b, 3.0, 8.72, 0.3, 16);
  b.paint(BLACK, 0.15);
  b.extrude([[-1.3, 1.5], [1.05, 1.5], [0.85, 0.6], [0.6, -0.8], [0.3, -2.3], [0.1, -2.55], [-1.95, -2.35], [-2.0, -2.0], [-1.5, -0.4], [-1.35, 0.6], [-1.75, 1.35]], -0.66, 0.66, 0.24);
  b.paint(0x33322f, 0.15);
  mirror(b, 0.67, x => { for (let i = 0; i < 6; i++) b.at(x, 0.75 - i * 0.48, 0.25 + i * 0.09, -0.17, 0, 0, () => b.box(0, 0, 0, 0.06, 0.2, 1.3, 0.03)); });
  b.paint(DARK, 0.4);
  b.tube([[0, 2.2, 2.0, 0.16], [0, 2.5, 2.36, 0.15], [0, 2.86, 2.46, 0.17]], 8); // hammer
  b.fine(() => {
    for (let i = 0; i < 4; i++) b.box(0, 2.74 + i * 0.07, 2.62, 0.26, 0.03, 0.05, 0.01);
    b.paint(DARK, 0.5, 1.7); mirror(b, 0.64, x => { b.at(x, 2.05, 1.35, -0.12, 0, 0, () => b.box(0, 0, 0, 0.12, 0.2, 0.62, 0.05)); }); // safety
    b.at(-0.64, 1.95, -0.9, 0, 0, 0, () => { b.box(0, 0, 0, 0.1, 0.18, 1.0, 0.04); b.box(-0.03, 0.06, 0.4, 0.12, 0.2, 0.24, 0.04); }); // slide catch
    b.paint(0x55524c, 0.55, 1.6); mirror(b, 0.61, x => b.at(x, 1.85, -3.0, 0, Math.PI / 2, 0, () => b.cyl(0, 0, -0.03, 0.03, 0.15, 12, 0.02)));
    mirror(b, 0.68, (x, s) => { b.screw(x, 0.95, -0.05, s, 0.12); b.screw(x, -1.95, -0.75, s, 0.12); });
    b.stamp(-0.665, 2.95, 7.4, 12, 0.2, 0x5a5750);
  });
  trigger(b, 1.0, 3.4, 1.4, 1.2);
  // Slide.
  const s = bolt;
  s.paint(INOX, 0.6, 1.35);
  s.extrude(top(0.7, 2.28, 3.65), -2.15, 2.4, 0.1, 'z');
  s.paint(DARK, 0.5);
  mirror(s, 0.7, x => { for (let i = 0; i < 9; i++) s.box(x, 2.6, 1.86 - i * 0.2, 0.045, 0.62, 0.085, 0.02); });
  s.paint(HOLE, 0.05, 1);
  s.at(0.5, 3.3, -1.3, 0, 0, 0.55, () => s.box(0.06, 0, 0, 0.05, 0.55, 1.7, 0));
  s.paint(BLACK, 0.3);
  s.box(0, 3.7, 1.62, 0.86, 0.14, 0.42, 0.04); mirror(s, 0.23, x => s.box(x, 3.87, 1.62, 0.3, 0.26, 0.34, 0.03));
  s.fine(() => {
    s.paint(0xe9e6da, 0.2, 1); mirror(s, 0.23, x => s.box(x, 3.88, 1.795, 0.09, 0.09, 0.012, 0)); // sight dots
    s.paint(HOLE, 0.05, 1); s.box(0, 2.62, 2.165, 0.34, 0.78, 0.01, 0); mirror(s, 0.705, x => s.box(x, 2.3, 0, 0.02, 0.04, 4.2, 0));
    s.paint(0x6f6c66, 0.6, 1.4); s.at(0, 3.12, 2.17, 0, 0, 0, () => s.cyl(0, 0, -0.01, 0.03, 0.1, 10, 0.01)); // firing pin
    s.stamp(-0.703, 2.75, 0.2, 9, 0.15, 0x57544e);
  });
  mag.paint(STEEL, 0.5);
  mag.extrude([[-0.75, 1.3], [0.55, 1.3], [0.05, -2.45], [-1.5, -2.25]], -0.42, 0.42, 0.06);
  mag.paint(BLACK, 0.3);
  mag.extrude([[-2.0, -2.3], [0.25, -2.5], [0.2, -2.85], [-2.05, -2.65]], -0.6, 0.6, 0.08);
  return { muzzle: [0, 3.0, -8.75], eject: [0.6, 3.5, -1.3], gripL: [0, -0.35, 0.35], travel: 1.9, axisY: 3.0, hold: true };
}

function usp(body, mag, bolt) {
  const b = body;
  b.paint(0x2c2c2b, 0.25, 1.6);
  b.extrude([[-2.0, 1.5], [-0.8, 1.3], [3.3, 1.35], [4.0, 1.55], [5.2, 1.6], [5.2, 2.15], [-2.0, 2.15]], -0.5, 0.5, 0.1);
  b.extrude([[-1.25, 1.5], [0.9, 1.5], [0.72, 0.6], [0.5, -0.8], [0.2, -2.3], [0.0, -2.45], [-1.8, -2.25], [-1.85, -1.95], [-1.4, -0.4], [-1.25, 0.6], [-1.6, 1.3]], -0.54, 0.54, 0.2);
  b.paint(0x3a3a38, 0.15);
  mirror(b, 0.55, x => { for (let i = 0; i < 6; i++) b.at(x, 0.7 - i * 0.47, 0.25 + i * 0.09, -0.17, 0, 0, () => b.box(0, 0, 0, 0.05, 0.2, 1.15, 0.03)); });
  b.paint(STEEL, 0.6);
  b.cyl(0, 2.65, 1, 5.9, 0.27, 12, 0.03);
  trigger(b, 0.95, 3.2, 1.4, 1.15);
  b.fine(() => {
    b.paint(DARK, 0.5, 1.8); mirror(b, 0.53, x => { b.at(x, 1.85, 1.2, 0.2, 0, 0, () => b.box(0, 0, 0, 0.1, 0.17, 0.7, 0.04)); b.at(x, 1.85, 1.0, 0, Math.PI / 2, 0, () => b.cyl(0, 0, -0.06, 0.06, 0.17, 12, 0.02)); });
    b.box(-0.54, 1.86, -0.9, 0.1, 0.16, 1.15, 0.04);
    b.tube([[0, 2.1, 1.9, 0.12], [0, 2.4, 2.18, 0.12], [0, 2.66, 2.2, 0.15]], 8);
    b.paint(HOLE, 0.05, 1); b.box(0, 1.55, -4.5, 0.62, 0.05, 1.0, 0); mirror(b, 0.505, x => { for (const f of [4.1, 4.5, 4.9]) b.box(x, 1.75, -f, 0.02, 0.16, 0.14, 0); });
  });
  // Suppressor.
  b.paint(0x222221, 0.35, 1.8);
  b.lathe([[0, 5.65], [0.45, 5.65], [0.5, 5.75], [0.5, 6.1], [0.62, 6.2], [0.62, 12.4], [0.55, 12.55], [0.24, 12.55]], 0, 2.65, 18);
  b.paint(0x4a4945, 0.5);
  for (const f of [6.4, 6.65, 12.0]) b.lathe([[0.62, f], [0.65, f + 0.02], [0.65, f + 0.12], [0.62, f + 0.14]], 0, 2.65, 18);
  bore(b, 2.65, 12.55, 0.24, 14);
  const s = bolt;
  s.paint(0x3a3937, 0.5, 1.6);
  s.extrude([[-0.5, 2.12], [-0.5, 2.95], [-0.36, 3.2], [0.36, 3.2], [0.5, 2.95], [0.5, 2.12]], -2.05, 5.3, 0.06, 'z');
  s.paint(BLACK, 0.4);
  mirror(s, 0.505, x => { for (let i = 0; i < 6; i++) s.box(x, 2.62, 1.7 - i * 0.26, 0.04, 0.72, 0.11, 0.015); });
  s.paint(HOLE, 0.05, 1);
  s.box(0.45, 3.0, -1.5, 0.13, 0.4, 1.4, 0.01);
  s.paint(DARK, 0.3);
  s.box(0, 3.24, 1.68, 0.74, 0.12, 0.34, 0.03); mirror(s, 0.21, x => s.box(x, 3.4, 1.68, 0.27, 0.24, 0.28, 0.03));
  s.box(0, 3.32, -4.9, 0.14, 0.34, 0.3, 0.03);
  s.fine(() => {
    s.paint(0xe9e6da, 0.2, 1); mirror(s, 0.21, x => s.box(x, 3.41, 1.825, 0.08, 0.08, 0.012, 0));
    s.paint(0x33322f, 0.4, 1.5); mirror(s, 0.18, x => s.box(x, 3.2, -1.7, 0.03, 0.02, 6.0, 0.005));
    s.stamp(-0.503, 2.75, 3.4, 11, 0.14, 0x75726a);
    s.paint(HOLE, 0.05, 1); mirror(s, 0.502, x => s.box(x, 2.17, -1.6, 0.02, 0.04, 6.8, 0));
  });
  mag.paint(STEEL, 0.5);
  mag.extrude([[-0.7, 1.3], [0.5, 1.3], [0.0, -2.35], [-1.4, -2.15]], -0.36, 0.36, 0.06);
  mag.paint(BLACK, 0.3);
  mag.extrude([[-1.85, -2.2], [0.2, -2.42], [0.15, -2.75], [-1.9, -2.55]], -0.5, 0.5, 0.08);
  return { muzzle: [0, 2.65, -12.6], eject: [0.6, 3.1, -1.5], gripL: [0, -0.35, 0.3], travel: 1.7, axisY: 2.65, hold: true };
}

function knife(body) {
  const b = body;
  // Contoured rubber handle, steel pommel, cross guard.
  b.paint(0x282826, 0.2, 1.5);
  b.hull([[-2.5, 0.4, 0.55], [-2.1, 0.46, 0.66], [-1.2, 0.42, 0.54], [-0.2, 0.47, 0.64], [0.8, 0.42, 0.53], [1.7, 0.45, 0.6], [2.2, 0.4, 0.55]], 14, 0.35);
  b.paint(0x8a4a2a, 0.3);
  for (const f of [-2.2, 1.95]) b.hull([[f - 0.07, 0.45, 0.62], [f + 0.07, 0.45, 0.62]], 14, 0.35);
  b.paint(0x232321, 0.25, 1.6);
  b.fine(() => { for (let f = -1.7; f < 1.6; f += 0.36) b.hull([[f - 0.12, 0.43, 0.55], [f - 0.06, 0.485, 0.645], [f + 0.06, 0.485, 0.645], [f + 0.12, 0.43, 0.55]], 14, 0.35, { caps: false }); });
  b.paint(STEEL, 0.6);
  b.hull([[-3.1, 0.3, 0.42], [-2.95, 0.42, 0.58], [-2.55, 0.44, 0.62], [-2.45, 0.4, 0.55]], 14, 0.4);
  b.extrude([[2.15, -1.25], [2.35, -1.4], [2.6, -1.2], [2.6, 0.85], [2.4, 1.0], [2.15, 0.85]], -0.32, 0.32, 0.1);
  // Clip-point blade: thick spine tapering to a ground edge.
  const section = (f, top, mid, low, t) => [[-t, top, -f], [t, top, -f], [t * 1.25, mid, -f], [0.012, low, -f], [-0.012, low, -f], [-t * 1.25, mid, -f]];
  b.paint(0x9b9a96, 0.8, 1);
  b.loft([section(2.55, 0.62, -0.2, -0.72, 0.1), section(6.6, 0.62, -0.18, -0.78, 0.1), section(7.4, 0.5, -0.16, -0.74, 0.09), section(8.7, 0.12, -0.18, -0.46, 0.06), section(9.7, -0.24, -0.26, -0.28, 0.012)], { flat: true });
  b.paint(0x5b5a57, 0.5, 1);
  mirror(b, 0.115, x => b.extrude([[3.0, 0.38], [6.6, 0.38], [6.9, 0.22], [6.5, 0.08], [3.0, 0.08]], x - 0.012, x + 0.012, 0.004));
  b.paint(0x4a4946, 0.4, 1);
  for (let f = 3.0; f < 5.6; f += 0.4) b.extrude([[f, 0.58], [f + 0.34, 0.58], [f + 0.3, 0.82], [f + 0.2, 0.82]], -0.1, 0.1, 0.02);
  return { muzzle: [0, 0, -9.7], eject: [0, 0, 0], gripL: [-3, 0, 0], travel: 0, axisY: 0 };
}

function grenade(body, _mag, bolt) {
  const b = body;
  // Segmented shell: ridged both around and along the axis.
  b.paint(0x5b6a3a, 0.3, 1);
  const rows = [[-1.62, 0.5, 0], [-1.5, 0.82, 0.3], [-1.02, 1.17, 1], [-0.92, 1.12, 0.2], [-0.84, 1.26, 1], [-0.3, 1.37, 1], [-0.2, 1.24, 0.2], [-0.12, 1.38, 1], [0.42, 1.34, 1], [0.52, 1.2, 0.2], [0.6, 1.28, 1], [1.12, 1.0, 1], [1.3, 0.74, 0.2], [1.45, 0.62, 0]];
  const seg = 32;
  b.loft(rows.map(([y, r, lobes]) => Array.from({ length: seg }, (_, i) => {
    const a = i / seg * Math.PI * 2, R = r * (i % 4 === 0 ? 1 - 0.09 * lobes : 1);
    return [Math.cos(a) * R, y, Math.sin(a) * R];
  })), { flat: true });
  b.paint(0xd9b23c, 0.4);
  b.at(0, 1.4, 0, Math.PI / 2, 0, 0, () => b.cyl(0, 0, 0, 0.16, 0.66, 14, 0.03));
  // Fuse, spoon lever.
  b.paint(STEEL, 0.5);
  b.at(0, 1.5, 0, Math.PI / 2, 0, 0, () => { b.cyl(0, 0, 0, 0.62, 0.46, 12, 0.05); b.cyl(0, 0, 0.55, 0.95, 0.34, 12, 0.05); });
  b.paint(SILVER, 0.5);
  b.box(0, 2.42, 0.28, 0.52, 0.14, 1.3, 0.04);
  b.extrude([[-0.85, 2.48], [-1.02, 2.3], [-1.55, 0.6], [-1.6, -0.5], [-1.48, -0.5], [-1.42, 0.6], [-0.9, 2.2]], -0.26, 0.26, 0.03);
  // The pin and its ring ride on the bolt mesh so the pull can be animated.
  bolt.paint(SILVER, 0.7);
  bolt.tube([[-0.9, 2.15, 0, 0.06], [0.55, 2.15, 0, 0.06]], 6);
  const ringPts = Array.from({ length: 15 }, (_, i) => { const a = i / 14 * Math.PI * 2; return [-1.4 + Math.cos(a) * 0.52, 2.15 + Math.sin(a) * 0.52, 0, 0.075]; });
  bolt.paint(BRASS, 0.7);
  bolt.tube(ringPts, 6, { round: false });
  return { muzzle: [0, 0, -1.4], eject: [0, 0, 0], gripL: [-1.4, 2.1, 0], travel: 0, axisY: 0 };
}

/** Fuse, spoon lever, and the pin (on the bolt mesh) shared by the throwables. top: height of the can. */
function fuse(b, bolt, top, reach) {
  b.paint(STEEL, 0.5);
  b.at(0, top, 0, Math.PI / 2, 0, 0, () => { b.cyl(0, 0, 0, 0.5, 0.42, 12, 0.05); b.cyl(0, 0, 0.45, 0.85, 0.32, 12, 0.05); });
  b.paint(SILVER, 0.5);
  b.box(0, top + 0.85, reach / 2 - 0.2, 0.46, 0.12, reach + 0.3, 0.04);
  b.extrude([[-reach + 0.1, top + 0.91], [-reach - 0.12, top + 0.7], [-reach - 0.2, -0.7], [-reach - 0.08, -0.7], [-reach, top + 0.6]], -0.23, 0.23, 0.03);
  bolt.paint(SILVER, 0.7);
  bolt.tube([[-0.9, top + 0.6, 0, 0.05], [0.5, top + 0.6, 0, 0.05]], 6);
  bolt.paint(BRASS, 0.7);
  bolt.tube(Array.from({ length: 15 }, (_, i) => { const a = i / 14 * Math.PI * 2; return [-1.4 + Math.cos(a) * 0.48, top + 0.6 + Math.sin(a) * 0.48, 0, 0.065]; }), 6, { round: false });
  return { muzzle: [0, 0, -1.4], eject: [0, 0, 0], gripL: [-1.4, top + 0.6, 0], travel: 0, axisY: 0 };
}

function flashbang(b, _mag, bolt) {
  // Slim perforated tube between two hexagonal caps, dark core showing through the ports.
  const upright = fn => b.at(0, 0, 0, Math.PI / 2, 0, 0, fn);
  b.paint(0x1a1c1f, 0.2);
  upright(() => b.cyl(0, 0, -1.8, 1.6, 0.66, 14, 0.02));
  b.paint(0x7f868e, 0.55, 1.4);
  for (const [lo, hi] of [[-1.75, -1.3], [-0.72, -0.42], [0.16, 0.46], [1.02, 1.5]]) upright(() => b.lathe([[0.6, lo], [0.86, lo], [0.86, hi], [0.6, hi]], 0, 0, 18));
  for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; b.at(Math.cos(a) * 0.78, -0.1, Math.sin(a) * 0.78, 0, -a, 0, () => b.box(0, 0, 0, 0.14, 2.6, 0.26, 0.02)); }
  b.paint(0x5d646c, 0.5, 1.5);
  const hex = Array.from({ length: 6 }, (_, i) => { const a = (i + 0.5) / 6 * Math.PI * 2; return [Math.cos(a) * 1.04, Math.sin(a) * 1.04]; });
  b.extrude(hex, -2.15, -1.7, 0.08, 'y'); b.extrude(hex, 1.45, 1.85, 0.08, 'y');
  b.paint(0x4f8fb5, 0.35);
  upright(() => b.lathe([[0.86, -1.27], [0.885, -1.25], [0.885, -0.78], [0.86, -0.76]], 0, 0, 18));
  return fuse(b, bolt, 1.8, 0.95);
}

function smoke(b, _mag, bolt) {
  // Larger smooth canister with rolled rims and an identification band.
  b.paint(0x5b7477, 0.35, 1.3);
  b.at(0, 0, 0, Math.PI / 2, 0, 0, () => b.lathe([[0, -2.55], [1.0, -2.55], [1.16, -2.48], [1.2, -2.38], [1.12, -2.28], [1.12, 1.65], [1.2, 1.75], [1.16, 1.86], [0.95, 1.92], [0.7, 2.1], [0, 2.1]], 0, 0, 24));
  b.paint(0xd8d2bd, 0.3);
  b.at(0, 0, 0, Math.PI / 2, 0, 0, () => b.lathe([[1.12, 0.35], [1.14, 0.37], [1.14, 0.98], [1.12, 1.0]], 0, 0, 24));
  b.paint(HOLE, 0.05, 1);
  for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI * 2 + 0.4; b.at(Math.cos(a) * 0.82, 2.02, Math.sin(a) * 0.82, Math.PI / 2, 0, 0, () => b.cyl(0, 0, -0.03, 0.05, 0.11, 8, 0.01)); }
  return fuse(b, bolt, 2.05, 1.2);
}

function nova(body, shell, pump) {
  const b = body, POLY = 0x2a2a29;
  // One moulding from the butt to the receiver, with a pistol grip.
  b.paint(POLY, 0.24, 1.6);
  b.extrude([[-2.2, 1.95], [-1.0, 1.65], [2.9, 1.6], [7.6, 1.7], [7.9, 2.0], [7.9, 3.35], [7.4, 3.72], [-1.2, 3.72], [-2.2, 3.3]], -0.7, 0.7, 0.16);
  b.hull([[-1.7, 0.56, 0.72, 2.62], [-2.8, 0.56, 0.74, 2.42], [-4.6, 0.6, 0.98, 1.9], [-7.0, 0.66, 1.42, 1.25], [-9.6, 0.7, 1.95, 0.6], [-11.6, 0.7, 2.3, 0.2]], 22, 0.55);
  b.extrude([[-1.15, 1.9], [0.95, 1.9], [0.7, 0.8], [0.6, -0.6], [0.2, -2.0], [-0.1, -2.25], [-1.7, -2.05], [-1.75, -1.7], [-1.4, -0.2], [-1.3, 0.9]], -0.55, 0.55, 0.22, 'x', 0.5);
  b.paint(BLACK, 0.12);
  b.hull([[-11.55, 0.74, 2.36, 0.18], [-12.3, 0.72, 2.34, 0.14], [-12.5, 0.6, 2.1, 0.14]], 22, 0.55); // recoil pad
  b.paint(HOLE, 0.05, 1);
  for (const f of [-11.75, -12.0, -12.25]) mirror(b, 0.735, x => b.box(x, 0.15, -f, 0.02, 2.9, 0.07, 0));
  b.box(0.7, 2.95, -4.2, 0.05, 0.66, 2.9, 0);                    // ejection port
  b.box(0, 1.62, -5.0, 0.86, 0.08, 3.0, 0);                      // loading port
  b.paint(SILVER, 0.55); b.box(0, 1.66, -5.4, 0.7, 0.08, 2.1, 0.03); // shell lifter
  trigger(b, 0.95, 2.9, 1.66, 1.12);
  // Barrel with a bead sight and a clamp to the magazine tube under it.
  b.paint(STEEL, 0.55);
  b.lathe([[0, 7.7], [0.58, 7.7], [0.58, 8.4], [0.47, 8.7], [0.44, 24.6], [0.36, 24.7], [0.33, 24.7]], 0, 3.22, 18);
  bore(b, 3.22, 24.66, 0.34, 16);
  b.paint(DARK, 0.5);
  b.lathe([[0, 7.7], [0.44, 7.7], [0.44, 18.4], [0.5, 18.4], [0.5, 19.3], [0.36, 19.5], [0, 19.5]], 0, 2.16, 16);
  b.extrude([[17.0, 1.75], [17.8, 1.75], [17.8, 3.65], [17.0, 3.65]], -0.3, 0.3, 0.12);
  b.extrude([[23.7, 3.6], [24.4, 3.6], [24.25, 4.05], [23.95, 4.05]], -0.09, 0.09, 0.03);
  rail(b, 3.7, -0.6, 5.6, 0.74);
  b.box(0, 4.2, 0.1, 0.72, 0.34, 0.4, 0.06); mirror(b, 0.3, x => b.box(x, 4.5, 0.1, 0.12, 0.36, 0.36, 0.04)); // ghost ring
  mirror(b, 0.7, (x, s) => { b.screw(x, 2.2, 1.6, s); b.screw(x, 2.2, 6.9, s); });
  b.fine(() => {
    b.paint(0x35342f, 0.2, 1.4); mirror(b, 0.555, x => { for (let i = 0; i < 7; i++) b.box(x, 0.9 - i * 0.36, 0.2 + i * 0.1, 0.04, 0.12, 1.15, 0.015); });
    b.stamp(-0.708, 2.9, 5.9, 10, 0.16); b.paint(DARK, 0.5, 1.7); b.box(-0.72, 1.95, -3.2, 0.08, 0.22, 0.5, 0.04); b.at(0, 1.62, -0.7, 0, 0, 0, () => b.box(0.25, 0, 0, 0.5, 0.18, 0.26, 0.05));
  });
  // The pump: a ribbed sleeve round the tube, and the bolt that goes with it.
  const p = pump;
  p.paint(0x33322f, 0.2, 1.6);
  p.hull([[8.9, 0.66, 0.6, 2.2], [9.15, 0.84, 0.76, 2.16], [10.0, 0.9, 0.82, 2.12], [13.6, 0.9, 0.82, 2.12], [14.5, 0.84, 0.76, 2.16], [14.8, 0.66, 0.6, 2.2]], 22, 0.55);
  p.paint(0x232321, 0.2, 1.7);
  for (let i = 0; i < 8; i++) p.hull([[10.05 + i * 0.44, 0.9, 0.82, 2.12], [10.12 + i * 0.44, 0.96, 0.87, 2.12], [10.27 + i * 0.44, 0.96, 0.87, 2.12], [10.34 + i * 0.44, 0.9, 0.82, 2.12]], 22, 0.55, { caps: false });
  p.paint(DARK, 0.5); mirror(p, 0.52, x => p.box(x, 2.3, -7.9, 0.08, 0.3, 2.4, 0.02));
  p.paint(SILVER, 0.7); p.box(0.665, 2.95, -4.25, 0.1, 0.6, 2.7, 0.04);
  // The shell in the loading hand. Between reloads it lies out of sight in the receiver.
  shell.paint(0x9c2f25, 0.3, 1.2); shell.cyl(0, 2.45, 4.1, 6.0, 0.37, 14, 0.06);
  shell.paint(BRASS, 0.8, 1.2); shell.lathe([[0, 3.6], [0.42, 3.6], [0.42, 3.68], [0.385, 3.72], [0.385, 4.2], [0.37, 4.2]], 0, 2.45, 14);
  return { muzzle: [0, 3.22, -24.8], eject: [0.9, 3.0, -4], gripL: [0, 2.12, -11.8], travel: 2.9, axisY: 3.22, manual: true };
}

function scout(body, mag, bolt) {
  const b = body, POLY = 0x4a4740;
  // Slim stock: fore-end, open wrist with its own pistol grip, skeleton butt.
  b.paint(POLY, 0.26, 1.5);
  b.extrude([[-1.9, 1.75], [1.1, 1.7], [1.5, 1.3], [7.0, 1.25], [8.0, 1.75], [15.2, 2.1], [15.8, 2.45], [15.8, 2.9], [15.4, 3.1], [-1.9, 3.1]], -0.72, 0.72, 0.22);
  b.extrude([[-1.5, 3.1], [-4.0, 3.15], [-10.9, 3.2], [-11.4, 3.0], [-11.4, -1.5], [-10.9, -1.8], [-9.7, -1.65], [-7.2, 0.2], [-4.6, 1.1], [-1.5, 1.55]], -0.56, 0.56, 0.18);
  b.extrude([[-1.1, 1.9], [0.95, 1.9], [0.7, 0.8], [0.6, -0.6], [0.2, -2.05], [-0.1, -2.3], [-1.65, -2.1], [-1.7, -1.75], [-1.35, -0.2], [-1.25, 0.9]], -0.55, 0.55, 0.2, 'x', 0.5);
  b.paint(BLACK, 0.12); b.extrude([[-11.35, 3.05], [-12.1, 2.85], [-12.3, -1.45], [-11.35, -1.7]], -0.6, 0.6, 0.18);
  for (const f of [-10.95, -11.15]) b.box(0, 0.75, -f, 1.16, 4.3, 0.09, 0.02);                    // spacers
  b.paint(0x393938, 0.25, 1.5); b.hull([[-4.6, 0.42, 0.3, 3.3], [-5.0, 0.56, 0.42, 3.36], [-9.0, 0.56, 0.42, 3.36], [-9.4, 0.42, 0.3, 3.3]], 16, 0.5); // cheek piece
  b.paint(HOLE, 0.05, 1);
  mirror(b, 0.565, x => b.extrude([[-5.4, 2.4], [-9.6, 2.4], [-9.6, 0.2], [-8.6, 0.55], [-6.2, 1.5]], x - 0.01, x + 0.01, 0));
  mirror(b, 0.725, x => { for (const f of [9.3, 11.1, 12.9]) b.extrude([[f, 2.4], [f + 1.2, 2.45], [f + 1.3, 2.7], [f + 0.1, 2.65]], x - 0.01, x + 0.01, 0); });
  mirror(b, 0.72, (x, s) => { b.screw(x, 2.2, 7.6, s, 0.15); b.screw(x, 2.3, 0.6, s, 0.15); });
  // Short action, light barrel, small brake.
  b.paint(STEEL, 0.55);
  b.lathe([[0, -1.8], [0.54, -1.8], [0.62, -1.7], [0.62, 7.4], [0.54, 7.6], [0.48, 7.7], [0.46, 9.6], [0.31, 13], [0.29, 25.2], [0, 25.2]], 0, 3.35, 18);
  b.paint(HOLE, 0.1, 1); b.at(0.47, 3.62, -3.1, 0, 0, 0.5, () => b.box(0.15, 0, 0, 0.05, 0.46, 2.5, 0));
  b.paint(DARK, 0.5);
  b.lathe([[0.29, 24.9], [0.44, 25.0], [0.44, 27.3], [0.38, 27.45], [0.2, 27.45]], 0, 3.35, 14); bore(b, 3.35, 27.44, 0.2);
  b.paint(HOLE, 0.05, 1); mirror(b, 0.42, x => { for (const f of [25.5, 26.1, 26.7]) b.box(x, 3.35, -f, 0.06, 0.4, 0.26, 0); });
  trigger(b, 0.95, 2.85, 1.72, 1.12);
  // A slimmer scope than the big one, on a short rail.
  const Y = 5.55;
  rail(b, 3.92, -0.8, 6.9, 0.74);
  b.paint(DARK, 0.4);
  for (const f of [0.7, 5.6]) { b.box(0, 4.55, -f, 0.62, 0.8, 0.6, 0.07); b.lathe([[0.5, f - 0.34], [0.68, f - 0.34], [0.68, f + 0.34], [0.5, f + 0.34]], 0, Y, 16); mirror(b, 0.7, x => b.box(x, Y, -f, 0.2, 0.34, 0.4, 0.05)); }
  b.paint(0x2a2a29, 0.5);
  b.lathe([[0.62, -3.2], [0.62, -3.55], [0.78, -3.55], [0.83, -3.42], [0.83, -2.1], [0.68, -1.7], [0.52, -1.1], [0.52, 6.4], [0.66, 7.2], [0.96, 8.4], [1.02, 8.6], [1.02, 10.9], [0.97, 11.0], [0.84, 11.0], [0.82, 10.6]], 0, Y, 20, 0.5);
  b.paint(BLACK, 0.3); b.lathe([[0.83, -3.0], [0.89, -2.95], [0.89, -2.35], [0.83, -2.3]], 0, Y, 20);
  for (const [x, y, rx, ry] of [[0, 0.46, Math.PI / 2, 0], [0.46, 0, 0, -Math.PI / 2]]) b.at(x, Y + y, -3.2, rx, ry, 0, () => b.lathe([[0, 0], [0.42, 0], [0.42, 0.24], [0.35, 0.3], [0.35, 0.66], [0.3, 0.72], [0, 0.72]], 0, 0, 12));
  b.paint(0x2f7f96, 1, 1); b.lathe([[0.84, 10.65], [0, 10.8]], 0, Y, 20);
  b.paint(0x3a5a78, 1, 1); b.lathe([[0, -3.42], [0.64, -3.3]], 0, Y, 20);
  b.fine(() => {
    b.paint(0x5a564d, 0.2, 1.4); mirror(b, 0.555, x => { for (let i = 0; i < 7; i++) b.box(x, 0.9 - i * 0.36, 0.2 + i * 0.1, 0.04, 0.12, 1.1, 0.015); });
    b.stamp(-0.63, 3.4, 6.6, 9, 0.14); b.paint(DARK, 0.5, 1.7); b.box(0.5, 3.75, 1.3, 0.16, 0.16, 0.5, 0.04); // safety
  });
  mag.paint(BLACK, 0.3);
  mag.extrude([[3.3, 1.6], [6.6, 1.6], [6.6, -0.35], [6.4, -0.5], [3.4, -0.3], [3.3, -0.15]], -0.46, 0.46, 0.1);
  mag.paint(0x33322f, 0.3); for (const f of [4.1, 4.95, 5.8]) mag.extrude([[f - 0.2, 0.9], [f + 0.2, 0.9], [f + 0.2, -0.1], [f - 0.2, -0.1]], -0.49, 0.49, 0.04);
  bolt.paint(SILVER, 0.75);
  bolt.lathe([[0, -3.2], [0.28, -3.2], [0.38, -3.05], [0.38, -2.4], [0.44, -2.3], [0.44, 1.4], [0, 1.4]], 0, 3.35, 14);
  bolt.tube([[0.32, 3.3, 0.9, 0.18], [1.1, 3.0, 1.05, 0.15], [1.75, 2.5, 1.35, 0.15]], 8);
  bolt.paint(BLACK, 0.5); bolt.ball(2.0, 2.3, 1.45, 0.38, 0.38, 0.38, 12, 7);
  return { muzzle: [0, 3.35, -27.5], eject: [0.85, 3.75, -2.8], gripL: [0, 2.35, -9.9], travel: 2.8, axisY: 3.35, manual: true };
}

function glock(body, mag, bolt) {
  const b = body, POLY = 0x232321;
  // Polymer frame: accessory rail, square guard, finger grooves.
  b.paint(POLY, 0.2, 1.7);
  b.extrude([[-2.0, 1.55], [-0.8, 1.3], [3.2, 1.35], [3.7, 1.45], [5.3, 1.5], [5.3, 2.12], [-2.0, 2.12]], -0.48, 0.48, 0.08);
  b.extrude([[-1.25, 1.5], [0.85, 1.5], [0.72, 0.9], [0.82, 0.45], [0.55, 0.0], [0.66, -0.4], [0.38, -0.85], [0.46, -1.25], [0.12, -2.3], [0.0, -2.45], [-1.75, -2.25], [-1.8, -1.95], [-1.4, -0.4], [-1.25, 0.6], [-1.65, 1.3]], -0.53, 0.53, 0.18);
  b.paint(0x33322f, 0.14, 1.4);
  mirror(b, 0.54, x => { for (let i = 0; i < 5; i++) b.at(x, 0.55 - i * 0.52, 0.32 + i * 0.1, -0.17, 0, 0, () => b.box(0, 0, 0, 0.045, 0.32, 1.0, 0.03)); });
  b.paint(HOLE, 0.05, 1); b.box(0, 1.46, -4.6, 0.7, 0.05, 0.3, 0); mirror(b, 0.485, x => b.box(x, 1.72, -4.5, 0.02, 0.14, 1.5, 0));
  b.paint(STEEL, 0.6); b.lathe([[0, 1], [0.27, 1], [0.27, 5.62], [0.17, 5.64]], 0, 2.62, 14); bore(b, 2.62, 5.63, 0.18, 14);
  b.cyl(0, 2.2, 4.6, 5.42, 0.13, 8, 0.02);                       // recoil spring guide
  trigger(b, 0.95, 3.15, 1.4, 1.15);
  b.fine(() => {
    b.paint(DARK, 0.5, 1.8); b.box(-0.51, 1.86, -0.8, 0.08, 0.14, 0.9, 0.03); mirror(b, 0.5, x => b.box(x, 1.9, -2.2, 0.05, 0.12, 0.42, 0.03)); b.at(-0.55, 0.95, -0.55, 0, Math.PI / 2, 0, () => b.cyl(0, 0, -0.05, 0.05, 0.16, 12, 0.02));
    b.paint(SILVER, 0.45, 1.3); mirror(b, 0.485, x => { for (const [f, y] of [[-1.2, 1.7], [2.4, 1.72]]) b.at(x, y, -f, 0, Math.PI / 2, 0, () => b.cyl(0, 0, -0.02, 0.02, 0.08, 10, 0.01)); });
    b.stamp(-0.488, 1.6, 4.2, 6, 0.1, 0x6a675f);
  });
  // The slab-sided slide.
  const s = bolt;
  s.paint(0x33322f, 0.5, 1.7);
  s.extrude([[-0.5, 2.1], [-0.5, 3.06], [-0.4, 3.18], [0.4, 3.18], [0.5, 3.06], [0.5, 2.1]], -2.1, 5.45, 0.07, 'z');
  s.paint(BLACK, 0.4); mirror(s, 0.503, x => { for (let i = 0; i < 7; i++) s.box(x, 2.6, 1.85 - i * 0.21, 0.035, 0.8, 0.1, 0.015); });
  s.paint(HOLE, 0.05, 1); s.box(0.44, 2.98, -1.6, 0.15, 0.44, 1.5, 0.01);
  s.paint(DARK, 0.3); s.box(0, 3.25, 1.7, 0.66, 0.16, 0.36, 0.04); mirror(s, 0.2, x => s.box(x, 3.37, 1.7, 0.26, 0.2, 0.3, 0.03)); s.box(0, 3.29, -5.0, 0.15, 0.26, 0.3, 0.03);
  s.fine(() => {
    s.paint(0xe9e6da, 0.2, 1); s.box(0, 3.25, 1.885, 0.3, 0.035, 0.012, 0); mirror(s, 0.13, x => s.box(x, 3.35, 1.855, 0.03, 0.16, 0.012, 0)); s.box(0, 3.33, -4.845, 0.08, 0.08, 0.012, 0); // white outline and dot
    s.paint(HOLE, 0.05, 1); s.box(0, 2.62, 2.105, 0.56, 0.7, 0.01, 0); mirror(s, 0.502, x => s.box(x, 2.14, -1.7, 0.02, 0.035, 7.0, 0));
    s.paint(0x3b3b39, 0.4, 1.2); s.box(0, 2.62, 2.112, 0.5, 0.62, 0.01, 0);
    s.stamp(-0.503, 2.75, 3.9, 9, 0.17, 0x75726a);
  });
  mag.paint(DARK, 0.35);
  mag.extrude([[-0.7, 1.3], [0.45, 1.3], [-0.02, -2.4], [-1.4, -2.2]], -0.36, 0.36, 0.06);
  mag.paint(BLACK, 0.2);
  mag.extrude([[-1.8, -2.24], [0.12, -2.46], [0.05, -3.0], [-1.85, -2.78]], -0.48, 0.48, 0.1);
  return { muzzle: [0, 2.62, -5.7], eject: [0.6, 3.1, -1.6], gripL: [0, -0.35, 0.3], travel: 1.7, axisY: 2.62, hold: true };
}

function galil(body, mag, bolt) {
  const b = body, POLY = 0x3b3b39;
  // Milled receiver under a plain sheet cover.
  b.paint(STEEL, 0.48);
  b.extrude([[-2.2, 1.75], [2.7, 1.75], [2.9, 1.45], [6.4, 1.45], [6.6, 1.75], [8.2, 1.85], [8.2, 3.4], [-2.2, 3.4]], -0.68, 0.68, 0.12);
  const cover = (h, w) => [[-w, 3.3], [-w, 3.7], [-w * 0.8, 3.7 + h * 0.7], [-w * 0.4, 3.7 + h], [w * 0.4, 3.7 + h], [w * 0.8, 3.7 + h * 0.7], [w, 3.7], [w, 3.3]];
  b.paint(DARK, 0.42); b.extrude(cover(0.5, 0.62), -2.15, 7.0, 0.08, 'z', 0.9); b.extrude(cover(0.56, 0.67), 0.2, 1.0, 0.06, 'z', 0.9);
  b.extrude([[-1.9, 4.1], [-0.6, 4.1], [-0.8, 4.75], [-1.7, 4.75]], -0.34, 0.34, 0.08); mirror(b, 0.27, x => b.box(x, 4.9, 1.25, 0.09, 0.42, 0.7, 0.04)); // rear sight sits on the cover
  b.at(0.72, 2.75, -1.6, 0.05, 0, 0, () => { b.box(0, 0, 0, 0.08, 0.34, 4.0, 0.03); b.box(0.06, 0.02, 1.7, 0.16, 0.46, 0.46, 0.05); });
  b.paint(HOLE, 0.05, 1); b.box(0.65, 3.52, -4.6, 0.06, 0.44, 4.2, 0); mirror(b, 0.685, x => b.box(x, 2.35, -4.6, 0.02, 0.08, 3.4, 0));
  b.paint(DARK, 0.5); b.tube([[0, 1.5, -2.8, 0.13], [0, 0.9, -2.95, 0.13], [0, 0.65, -2.65, 0.1]], 6);
  trigger(b, 0.95, 2.75, 1.78, 1.15);
  b.paint(STEEL, 0.5); b.extrude([[6.9, 3.3], [8.4, 3.3], [8.4, 4.5], [7.9, 4.66], [6.9, 4.4]], -0.56, 0.56, 0.1); // front trunnion, where the gas tube goes in
  // Fat polymer fore-end with vents along the top edge, gas tube, carrying-handle stub.
  b.paint(POLY, 0.22, 1.5);
  b.hull([[8.2, 0.78, 0.8, 2.85], [8.6, 0.98, 0.98, 2.8], [10.0, 1.06, 1.06, 2.74], [13.6, 1.04, 1.04, 2.76], [15.0, 0.94, 0.94, 2.82], [15.4, 0.76, 0.78, 2.88]], 24, 0.7);
  b.paint(0x2a2a29, 0.2, 1.6); for (let i = 0; i < 6; i++) b.hull([[9.5 + i * 0.8, 1.05, 1.05, 2.74], [9.58 + i * 0.8, 1.11, 1.1, 2.74], [9.86 + i * 0.8, 1.11, 1.1, 2.74], [9.94 + i * 0.8, 1.05, 1.05, 2.74]], 24, 0.7, { caps: false });
  b.paint(STEEL, 0.55);
  b.lathe([[0, 8], [0.5, 8], [0.5, 16.6], [0.4, 16.8], [0, 16.8]], 0, 4.12, 14);
  b.lathe([[0, 15], [0.36, 15], [0.34, 17.5], [0.3, 17.7], [0.3, 21.4], [0, 21.4]], 0, 3.2, 14);
  b.extrude([[16.2, 2.8], [17.6, 2.8], [17.6, 3.7], [17.2, 4.55], [16.2, 4.55]], -0.42, 0.42, 0.1);
  mirror(b, 0.28, x => b.extrude([[16.4, 4.4], [17.1, 4.4], [17.0, 5.4], [16.5, 5.4]], x - 0.07, x + 0.07, 0.03)); b.at(0, 4.4, -16.75, Math.PI / 2, 0, 0, () => b.cyl(0, 0, 0, 0.8, 0.07, 6, 0.02));
  b.paint(DARK, 0.5);
  b.lathe([[0.3, 20.6], [0.42, 20.7], [0.42, 22.9], [0.36, 23.0], [0.2, 23.0]], 0, 3.2, 14); bore(b, 3.2, 22.98, 0.2);
  b.paint(HOLE, 0.05, 1); for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2 + 0.3; b.at(Math.cos(a) * 0.42, 3.2 + Math.sin(a) * 0.42, -21.9, 0, 0, a, () => b.box(0, 0, 0, 0.03, 0.13, 1.1, 0)); }
  // Folding stock of two tubes and a rubber butt.
  b.paint(DARK, 0.45);
  b.box(0, 2.6, 2.45, 1.2, 1.5, 0.7, 0.12); b.at(-0.62, 2.6, 2.7, Math.PI / 2, 0, 0, () => b.cyl(0, 0, -0.85, 0.85, 0.2, 10, 0.04)); // hinge
  b.tube([[0, 3.05, 2.6, 0.27], [0, 2.95, 7.0, 0.27], [0, 2.85, 11.3, 0.27]], 10); b.tube([[0, 2.1, 2.6, 0.24], [0, 1.3, 5.2, 0.24], [0, -0.9, 10.2, 0.24], [0, -1.1, 11.3, 0.24]], 10);
  b.tube([[0, 2.9, 7.4, 0.17], [0, 0.4, 7.4, 0.17]], 8);
  b.paint(BLACK, 0.14); b.extrude([[-11.1, 3.35], [-11.8, 3.2], [-12.0, -1.6], [-11.1, -1.7]], -0.56, 0.56, 0.18);
  b.paint(POLY, 0.24, 1.5); b.hull([[-6.0, 0.36, 0.36, 3.0], [-6.3, 0.46, 0.46, 3.0], [-9.9, 0.46, 0.46, 2.92], [-10.2, 0.36, 0.36, 2.9]], 16, 0.3); // cheek sleeve
  b.extrude([[-1.05, 1.85], [0.92, 1.85], [0.7, 0.9], [0.62, -0.6], [0.25, -2.0], [-0.05, -2.3], [-1.75, -2.1], [-1.8, -1.75], [-1.4, -0.3], [-1.25, 0.9]], -0.56, 0.56, 0.22, 'x', 0.5);
  mirror(b, 0.69, (x, s) => { for (const [f, y] of [[-1.6, 2.3], [2.6, 2.2], [7.6, 2.4]]) b.screw(x, y, f, s); });
  b.fine(() => {
    b.paint(0x2a2a29, 0.2, 1.4); mirror(b, 0.565, x => { for (let i = 0; i < 8; i++) b.box(x, 1.0 - i * 0.34, 0.16 + i * 0.09, 0.04, 0.12, 1.15, 0.015); });
    b.stamp(-0.688, 2.85, 7.6, 11, 0.16); b.stamp(-0.688, 2.55, 7.4, 6, 0.12); b.paint(SILVER, 0.5, 1.5); b.box(0, 3.62, 2.2, 0.28, 0.3, 0.14, 0.04);
    b.paint(DARK, 0.5, 1.8); b.at(-0.71, 2.3, 0.2, 0.3, 0, 0, () => b.box(0, 0, 0, 0.08, 0.18, 0.8, 0.04)); // second selector by the thumb
  });
  // Tall steel magazine, less curved than the AK's.
  const m = mag, outline = (from, to, depth, shift = 0) => curvedOutline(4.55, 2.0, 9.6, depth, 17, from, to, shift);
  m.paint(0x44443f, 0.45, 1.6); m.extrude(outline(0, 1, 2.45), -0.42, 0.42, 0.11);
  m.paint(0x4d4d48, 0.45, 1.6); for (const s of [-0.6, 0.6]) m.extrude(outline(0.2, 0.92, 0.42, s), -0.48, 0.48, 0.07);
  m.paint(DARK, 0.4); m.extrude(outline(0.97, 1.02, 2.7), -0.52, 0.52, 0.06);
  // Carrier, with a charging handle that turns up past the cover.
  bolt.paint(SILVER, 0.7);
  bolt.box(0.6, 3.54, -4.6, 0.16, 0.34, 3.8, 0.05); bolt.tube([[0.62, 3.5, -6.0, 0.16], [1.1, 3.6, -6.0, 0.15], [1.3, 4.35, -5.95, 0.17]], 8);
  return { muzzle: [0, 3.2, -23], eject: [0.8, 3.6, -4.2], gripL: [0, 2.7, -11.6], travel: 2.9, axisY: 3.2 };
}

const MAKERS = [ak, m4, awp, smg, deagle, usp, knife, grenade, flashbang, smoke];
MAKERS[W.NOVA] = nova; MAKERS[W.SCOUT] = scout; MAKERS[W.GLOCK] = glock; MAKERS[W.GALIL] = galil;
const cache = [];

/** Cached weapon parts: {body, mag|null, bolt|null, muzzle, eject, gripL, gripR, travel, axisY, manual, hold}.
 *  hold: the action locks open on an empty magazine.
 *  manual: worked by hand, so the bolt stays shut when it fires. The Nova's bolt is its pump and its magazine one shell.
 *  travel: bolt stroke in inches. axisY: height of the bore. The grenade's bolt is its pin. */
export function gunGeometry(w) {
  if (cache[w]) return cache[w];
  const parts = [new GunBuilder(), new GunBuilder(), new GunBuilder()];
  const info = MAKERS[w](...parts);
  const [body, mag, bolt] = parts.map((p, i) => (p.idx.length ? p.occlude(i ? 0.35 : 0.6, 0.26, 5).build() : null));
  return (cache[w] = { gripR: [0, 0, 0], ...info, body, mag, bolt, plain: parts.map(plain) });
}
/** The part without its first-person details, or null when it has none. */
function plain(p) {
  if (!p.skip) return null;
  const b = new MeshBuilder(), map = new Map();
  for (let i = 0; i < p.idx.length; i++) {
    if (p.skip.some(([from, to]) => i >= from && i < to)) continue;
    const v = p.idx[i];
    if (!map.has(v)) { map.set(v, map.size); for (const [k, n] of [['pos', 3], ['nor', 3], ['col', 3], ['gls', 1], ['mat', 1]]) for (let a = 0; a < n; a++) b[k].push(p[k][v * n + a]); }
    b.idx.push(map.get(v));
  }
  return b.build();
}

const merged = [];
/** Whole weapon as one geometry, for third person, drops and icons. */
export function gunMerged(w) {
  if (merged[w]) return merged[w];
  const g = gunGeometry(w), b = new MeshBuilder();
  [g.body, g.mag, g.bolt].forEach((part, i) => part && b.append(g.plain[i] ?? part));
  return (merged[w] = b.build());
}
