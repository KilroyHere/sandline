// Mouse and keys, with stand-ins for the page.
import test from 'node:test'; import assert from 'node:assert/strict';

test('a click that is over before the next picture still counts, once', async () => {
  const on = {}, listen = (t, f) => { (on[t] ??= []).push(f); }, go = (t, e = {}) => { for (const f of on[t] || []) f({ preventDefault() {}, ...e }); }, el = { addEventListener: listen };
  globalThis.addEventListener = listen; globalThis.document = { addEventListener: listen, pointerLockElement: el }; const { Input } = await import('../public/js/input.js'), I = new Input(el);
  go('mousedown', { button: 0 }); assert.equal(I.tap, 0, 'not while the mouse is free'); go('pointerlockchange');
  go('mousedown', { button: 0 }); go('mouseup', { button: 0 }); assert.ok(!I.fire && I.tap === 1); I.tap = 0;
  go('mousedown', { button: 2 }); go('mouseup', { button: 2 }); assert.ok(!I.fire2 && I.tap === 2);
  document.pointerLockElement = null; go('pointerlockchange'); assert.equal(I.tap, 0, 'nothing goes off after a pause');
});
