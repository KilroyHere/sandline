// Frame-rate independent animation helpers. Nothing here allocates after construction.

/** Damped spring solved in closed form, so any dt gives the same trajectory. */
export class Spring {
  constructor(frequency, damping) { this.w = frequency; this.z = damping; this.x = 0; this.v = 0; }
  step(dt, goal = 0) {
    const { w, z } = this, d = this.x - goal, e = Math.exp(-z * w * dt);
    if (z < 0.999) {
      const wd = w * Math.sqrt(1 - z * z), c = Math.cos(wd * dt), s = Math.sin(wd * dt), k = (this.v + z * w * d) / wd;
      this.x = goal + e * (d * c + k * s);
      this.v = e * (this.v * c - (d * wd + k * z * w) * s);
    } else {
      const k = this.v + w * d;
      this.x = goal + e * (d + k * dt);
      this.v = e * (this.v - k * w * dt);
    }
    return this.x;
  }
  /** Kick that peaks at roughly `peak` when starting from rest. */
  kick(peak) { this.v += peak * this.w * (1 + this.z * 1.1); }
  reset(x = 0) { this.x = x; this.v = 0; }
}

/** Fraction to move towards a goal in dt at the given rate; the exponential makes it dt-independent. */
export const approach = (rate, dt) => 1 - Math.exp(-rate * dt);
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
/** Inches from one footfall to the next foot's. The legs, the footsteps you hear and the bob of your own gun all go by this.
 *  A run at 215 is 1.55 full strides a second, as for a real runner of that speed; a walk is short and nearly flat-footed. */
export const stepLength = speed => 20 + speed * 0.15 + 17 * clamp((speed - 70) / 150, 0, 1);
export const smooth = t => t * t * (3 - 2 * t);
export const angleDelta = a => { a = (a + Math.PI) % (Math.PI * 2); return (a < 0 ? a + Math.PI * 2 : a) - Math.PI; };

/** Flat keyframe track: rows of [time, ...values], eased between keys. */
export class Track {
  constructor(rows) {
    this.n = rows.length;
    this.stride = rows[0].length;
    this.data = new Float32Array(rows.flat());
  }
  sample(t, out) {
    const { data, stride, n } = this;
    let i = 0;
    while (i < n - 2 && t >= data[(i + 1) * stride]) i++;
    const a = i * stride, b = a + stride, u = smooth(clamp((t - data[a]) / (data[b] - data[a]), 0, 1));
    for (let k = 1; k < stride; k++) out[k - 1] = data[a + k] + (data[b + k] - data[a + k]) * u;
    return out;
  }
}
