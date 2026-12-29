// The bomb and the painted site letters. Simple geometry on the shared actor material, so no new shader is compiled.
import * as THREE from './vendor/three.module.min.js';
import { MeshBuilder } from './models/mesh.js';
import { B } from './rounds.js';

const PAINT = 0xe9dcc0, W = 9;
// A flat painted stroke on the ground.
const stroke = (b, x0, z0, x1, z1, w = W) => {
  const l = Math.hypot(x1 - x0, z1 - z0) || 1, ux = (x1 - x0) / l * w / 2, uz = (z1 - z0) / l * w / 2, v = (x, z) => b.vertex(x, 0, z, 0, 1, 0);
  b.quad(v(x0 - ux + uz, z0 - uz - ux), v(x0 - ux - uz, z0 - uz + ux), v(x1 + ux - uz, z1 + uz + ux), v(x1 + ux + uz, z1 + uz - ux));
};
const LETTER = [[[-34, 40, 0, -40], [0, -40, 34, 40], [-19, 12, 19, 12]], [[-26, -40, -26, 40], [-26, -40, 12, -40], [12, -40, 24, -28], [24, -28, 24, -12], [24, -12, 12, 0], [-26, 0, 14, 0], [14, 0, 28, 12], [28, 12, 28, 28], [28, 28, 14, 40], [14, 40, -26, 40]]];
function siteGeometry(i, s) {
  const b = new MeshBuilder(), hx = (s.x1 - s.x0) / 2, hz = (s.z1 - s.z0) / 2; b.paint(PAINT, .05);
  for (const [x0, z0, x1, z1] of LETTER[i]) stroke(b, x0, z0, x1, z1, 11);
  for (const x of [-1, 1]) for (const z of [-1, 1]) { stroke(b, x * hx, z * hz, x * (hx - 60), z * hz, 6); stroke(b, x * hx, z * hz, x * hx, z * (hz - 60), 6); }
  return b.build();
}
function bombGeometry() {
  const b = new MeshBuilder(); b.paint(0x3b4038, .3).box(0, 1.6, 0, 13, 3.2, 8, .3);
  b.paint(0xb8432a, .35); for (const z of [-2.4, 0, 2.4]) b.box(-2.4, 4.1, z, 7.4, 2, 2, .7);
  b.paint(0x20262a, .5).box(3.8, 4.3, 0, 4.4, 2.4, 6.4, .25); b.paint(0x9ab08a, .7).box(3.8, 5.6, -1.6, 3.4, .3, 2.2, .1);
  b.paint(0x8d949a, .6); for (let i = 0; i < 9; i++) b.box(2.7 + (i % 3) * 1.1, 5.6, .5 + (i / 3 | 0) * 1, .7, .3, .6, .1);
  b.paint(0xd8b23a, .3).box(-2.4, 5.2, 0, 1, .3, 6.6, .1); return b.build();
}
export class BombView {
  constructor(R, sites) {
    this.R = R; this.group = new THREE.Group(); this.light = { sun: 1, r: .4, g: .4, b: .4 }; this.lightAt = 0; const add = (g, light) => { const m = new THREE.Mesh(g, R.actorMaterial); m.userData.light = light; m.visible = false; this.group.add(m); return m; };
    this.sites = sites.map((s, i) => { const L = { sun: 1, r: .4, g: .4, b: .4 }, m = add(siteGeometry(i, s), L); m.position.set(s.x, (s.y || 0) + .5, s.z); m.renderOrder = 1; R.sampleLight(s.x, (s.y || 0) + 6, s.z, L); return m; });
    this.bomb = add(bombGeometry(), this.light); const led = new MeshBuilder(); led.paint(0xff2a10, 1).ball(3.8, 7, 2.6, 1.3, 1.3, 1.3, 8, 6); this.led = add(led.build(), { sun: 0, r: 9, g: 5, b: 5 }); R.scene.add(this.group);
  }
  dispose() { this.group.removeFromParent(); for (const m of this.group.children) m.geometry.dispose(); }
  hide() { this.group.visible = false; }
  draw(b, carrier, mine, blink, now) {
    const m = this.bomb, on = b.state === B.dropped || b.state === B.planted || b.state === B.defused, worn = carrier && !mine && carrier.alive; this.group.visible = true; for (const s of this.sites) s.visible = true; m.visible = on || !!worn; this.led.visible = on && b.state === B.planted && blink; if (!m.visible) return;
    if (worn) { const s = Math.sin(carrier.yaw), c = Math.cos(carrier.yaw), k = carrier.duckAmt || 0; m.position.set((carrier.rx ?? carrier.x) + s * 13 + s * k * 3, (carrier.ry ?? carrier.y) + 50 - 17 * k, (carrier.rz ?? carrier.z) + c * 13 + c * k * 3); m.rotation.set(Math.PI / 2, carrier.yaw, Math.PI / 2, 'YXZ'); }
    else { m.position.set(b.x, b.y + .3, b.z); m.rotation.set(0, .5, 0, 'YXZ'); }
    this.led.position.copy(m.position); this.led.quaternion.copy(m.quaternion);
    if (now > this.lightAt) { this.lightAt = now + .25; this.R.sampleLight(m.position.x, m.position.y + 8, m.position.z, this.light); }
  }
}
