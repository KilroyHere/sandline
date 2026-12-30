// Keeps frames evenly spaced. It learns the display's refresh rate, counts missed refreshes, and trades detail for steadiness.
// Order of what it gives up: resolution, then (on 100 Hz and faster displays) every other refresh, then more resolution, then model detail.
// An even 60 looks smoother than a 120 that keeps missing. Detail only comes back in calm moments, because a resize costs a frame.
// Not every slow stretch is the game's fault: a display can drop to 60 Hz on battery, a browser holds hidden pages back, another program can
// be busy for a minute. So what was given up is tried again later, each time after a longer wait, at most three times.
export class Pacer {
  // limits() -> [lowest, highest] scale; apply(scale); lighten() -> false when models cannot get any lighter
  // enrich(): models back to full detail
  constructor({ limits, apply, lighten, enrich = () => {}, scale = 1 }) {
    Object.assign(this, { limits, apply, lighten, enrich, scale }); this.best = scale; this.smooth = this.trial = false; this.calmFor = 0; this.tries = 0; this.refresh = 1 / 60; this.every = 1; this.turn = 0; this.dts = new Float64Array(512); this.sorted = new Float64Array(512); this.n = 0; this.sum = 0; this.late = 0; this.wait = 1.5; this.good = 0; this.ceiling = 9; this.patience = 20; this.last = null; this.stuck = 0; this.seen = false;
  }
  hold(s) { this.wait = Math.max(this.wait, s); this.n = this.sum = 0; }
  // Call once per display refresh; true means leave this one out.
  skip() { if (this.every === 1) return false; this.turn ^= 1; return this.turn === 1; }
  frame(dt, calm) {
    if (dt > .4) { this.hold(1); return; } // tab was hidden
    if (this.smooth && dt > .09) { this.hold(.3); return; } // from smooth to a slide show: the browser is holding the page back
    if (this.wait > 0) { this.wait -= dt; return; }
    if (this.n < 512) this.dts[this.n++] = dt; this.sum += dt; if (this.sum < 1 || this.n < 12) return;
    const n = this.n, s = this.sorted; s.set(this.dts); s.subarray(0, n).sort(); this.n = this.sum = 0;
    if (this.every === 1) { const fast = Math.max(1 / 250, s[n * .1 | 0]); if (!this.seen || fast < this.refresh * .9) { const was = this.seen; this.refresh = Math.min(1 / 58, fast); this.seen = true; if (was) return; } } // a faster display than thought: judge by that from now on
    const goal = this.refresh * this.every, fast = s[n * .1 | 0];
    this.even = fast > goal * 1.7 && fast < .0215 * this.every && s[n * .9 | 0] < fast * 1.2 ? fast : 0; // steady, but at about 60 instead of 120
    if (this.even && this.every === 2) { this.every = 1; this.refresh = Math.min(1 / 58, fast / 2); this.hold(.5); return; } // the display slowed down: leave nothing out any more
    let late = 0; for (let i = 0; i < n; i++) if (s[i] > goal * 1.4) late++; late /= n; this.late = late;
    if (late < .02) { this.smooth = true; this.best = this.scale; }
    if (late > .06) this.slower(late); else if (late < .02) this.faster(calm); else this.good = 0;
  }
  slower(late) {
    const [lo, hi] = this.limits(), quick = this.refresh < .0102, floor = this.every === 1 && quick ? Math.min(hi, Math.max(lo, 1.2)) : lo; this.good = this.calmFor = 0; if (this.trial) { this.trial = false; return this.halve(); }
    if (this.last && this.last.late - late < .12 && ++this.stuck >= 2) { this.stuck = 0; if (this.even) return this.settle(); this.last = null; if (this.lighten()) { this.wait = .5; return; } if (quick && this.every === 1) return this.halve(); } // pixels are not what holds it back
    if (this.scale > floor + .01) { this.ceiling = this.scale; this.last = { late }; this.set(Math.max(floor, this.scale * (late > .5 ? .74 : .86))); return; }
    if (this.even) return this.settle();
    if (quick && this.every === 1) return this.halve();
    this.lighten(); this.wait = .5;
  }
  // Fewer pixels changed nothing and every frame takes the same: that is the rate of this display now, and what was given up for it comes back.
  settle() { this.refresh = Math.min(1 / 58, this.even); this.last = null; this.stuck = 0; this.ceiling = 9; this.enrich(); this.set(Math.min(this.limits()[1], this.best)); }
  halve() { this.every = 2; this.last = null; this.stuck = 0; this.ceiling = 9; this.hold(.5); }
  faster(calm) {
    if (this.trial && this.good >= 4) { this.trial = false; this.ceiling = 9; this.patience = 20; this.enrich(); } // whatever it was has gone
    if (++this.calmFor > 30 * 3 ** this.tries && calm && !this.trial && this.tries < 3 && (this.every === 2 || this.ceiling < 9)) { this.calmFor = 0; this.tries++; this.ceiling = 9; if (this.every === 2) { this.every = 1; this.trial = true; this.good = 0; this.hold(.2); return; } }
    this.last = null; this.stuck = 0; const hi = this.limits()[1], next = Math.min(hi, this.scale * 1.15);
    if (++this.good < this.patience || !calm || next <= this.scale + .01 || next >= this.ceiling - .01) return;
    this.good = 0; this.patience *= 2; this.set(next);
  }
  set(v) { this.scale = v; this.apply(v); this.hold(.5); }
}
