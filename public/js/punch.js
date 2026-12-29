// What a shot does to your head: a short jolt of the camera on top of the climb of the spray. Looks only: bullets never read it.
import { W } from './weapons.js';
import { Spring } from './models/anim.js';

const RAD = Math.PI / 180;
export const JOLT = [.6, .5, 1.7, .32, 1.3, .5]; // degrees upwards at the peak, per weapon
JOLT[W.NOVA] = 1.9; JOLT[W.SCOUT] = 1.1; JOLT[W.GLOCK] = .42; JOLT[W.GALIL] = .55;

export class Punch {
  constructor(rng = Math.random) { this.rng = rng; this.up = new Spring(30, .7); this.side = new Spring(26, .6); this.tilt = new Spring(22, .5); this.pitch = this.yaw = this.roll = 0; }
  shot(w) { const k = (JOLT[w] || 0) * RAD, r = () => this.rng() * 2 - 1; this.up.kick(k * (.9 + this.rng() * .2)); this.side.kick(k * .3 * r()); this.tilt.kick(k * .55 * r()); }
  step(dt) { this.pitch = this.up.step(dt); this.yaw = this.side.step(dt); this.roll = this.tilt.step(dt); }
  reset() { for (const s of [this.up, this.side, this.tilt]) s.reset(); this.pitch = this.yaw = this.roll = 0; }
}
