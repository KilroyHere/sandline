// Keyboard, mouse and pointer lock. Movement deltas are consumed once per frame; keys are sampled per tick.
export class Input {
  constructor(el) {
    this.el = el; this.keys = new Set(); this.locked = false; this.enabled = false; this.dx = this.dy = 0; this.fire = this.fire2 = false; this.tap = 0; this.wheel = 0; // tap: clicks no tick has seen yet, 1 left, 2 right. A tap on a trackpad is over before the next picture
    this.wheelJump = 0; this.onKey = () => {}; this.onLock = () => {}; this.scale = 1;
    addEventListener('keydown', e => {
      if (!this.enabled) return;
      if (e.metaKey) return; // leave Cmd shortcuts to the browser
      if (e.code !== 'F5' && e.code !== 'F11' && e.code !== 'F12') e.preventDefault();
      if (!e.repeat) { this.keys.add(e.code); this.onKey(e.code); }
    });
    addEventListener('keyup', e => { this.keys.delete(e.code); if (e.key === 'Meta') this.keys.clear(); });
    addEventListener('blur', () => this.clear());
    el.addEventListener('mousedown', e => {
      if (!this.locked) return; e.preventDefault();
      if (e.button === 0 || (e.button === 2 && e.ctrlKey)) this.fire = true, this.tap |= 1; // Ctrl+click arrives as a right click on macOS
      else if (e.button === 2) this.fire2 = true, this.tap |= 2;
    });
    addEventListener('mouseup', e => { if (e.button === 0 || e.button === 2 && e.ctrlKey) this.fire = false; if (e.button === 2) this.fire2 = this.fire && e.ctrlKey ? this.fire2 : false; });
    addEventListener('contextmenu', e => { if (this.enabled) e.preventDefault(); });
    addEventListener('mousemove', e => {
      if (!this.locked) return; const x = e.movementX, y = e.movementY;
      if (Math.abs(x) > 700 || Math.abs(y) > 700) return; // some browsers emit a bogus jump after locking
      this.dx += x; this.dy += y;
    });
    el.addEventListener('wheel', e => { if (!this.locked) return; e.preventDefault(); const t = performance.now(); if (Math.abs(e.deltaY) > 3 && t - (this.wt || 0) > 130) { this.wheel = Math.sign(e.deltaY); this.wt = t; } }, { passive: false });
    document.addEventListener('pointerlockchange', () => { this.locked = document.pointerLockElement === el; if (!this.locked) this.clear(); this.onLock(this.locked); });
  }
  async lock() { // raw input first, plain lock where unsupported
    try { await this.el.requestPointerLock({ unadjustedMovement: true }); }
    catch (e) { if (e?.name === 'NotSupportedError') try { await this.el.requestPointerLock(); } catch { this.onLock(false); } else this.onLock(false); }
  }
  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }
  clear() { this.keys.clear(); this.fire = this.fire2 = false; this.tap = 0; this.dx = this.dy = 0; }
  down(...c) { for (const k of c) if (this.keys.has(k)) return true; return false; }
}
