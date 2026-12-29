// Original weapon silhouettes and interface glyphs, drawn facing right so a kill feed reads killer -> victim.
// Each entry is [width, height, svg inner markup]; everything paints with currentColor.
import { W } from './weapons.js';
const p = d => `<path fill-rule="evenodd" d="${d}"/>`;

export const WEAPON_ICONS = [
  // 0 AK-47: slanted wood stock, long curved magazine, gas tube over the barrel
  [142, 47, p('M2 15.5 5 13l30-1.5V22h-6L7 32H3Z') + p('M36.5 11 41 8.5h32l3 3V22H63l-1 6.5q-6 1.5-11 0L49.5 22 46 35.500q-4 1.5-8.5 0L41 22h-4.500ZM52 23.500l1.3 3.500h6.200l.8-3.500Z') +
    p('M61.5 24H75q1 9 11 17l-8 6q-14-9-16.5-23Z') + p('M77.5 13.500H102V22H77.500Z') + p('M76 7.500h4.500L82 9h24l3 5h16l1.5-9h3l1 9H133l1-1.500h5l2 6h-7l-1-1h-28.500V12H76Z')],
  // 1 M4: telescoping stock, flat top rail and red-dot, straight magazine, railed handguard
  [142, 47, p('M2 13h5l2 1.500h12V13h4v9h-5L9 26l-1 6H3Z') + p('M25 15h8v4.500h-8Z') + p('M34 12h42v11H62l-1 6h-9l-2.5-6-3.5 13q-4 1.5-8 0l4-13h-8ZM52.5 24.5 54 27.500h5.500l.7-3Z') +
    p('M61.5 24.500h13q0 9 4 18l-11 3q-6-10-6-21Z') + p('M46 3.500h15l1.5 1.500v5.500H46V8h-2V5Z') + p('M77.5 11.500h2.500v-1.500h3v1.500h3v-1.500h3v1.500h3v-1.500h3v1.500h3v-1.500h3v1.500h4V22H77.500ZM82 15v1.800h7V15Zm11 0v1.800h7V15Z') + p('M106.5 14.500h6l2-7h3l1.5 7H130V13h10v7h-10v-1.500h-23.500Z')],
  // 2 AWP: thumbhole stock, tall scope, heavy fluted barrel and brake
  [176, 47, p('M2 15h6l26 1 5-2h42v11H66l-2 5.500H54.500L51 27l-4.5 9q-5 1-9.5-1.500L33 27 9 33H3ZM35 20.500l-1 3 7 6.5 4-9.500Zm20.5 6 1.7 2h5l1-2Z') + p('M67.5 26.500h13.500v11H69Z') +
    p('M37 2.500h10l3 2h22l4-2.500h12v9H76l-4-2.500h-4V13h-4V8.500h-9V13h-4V8.500h-1l-3 1.500H37Z') + p('M82.5 14.500h28V25h-28Z') + p('M112 15h48v-2h4v2h2.500v-2h7v8.500h-7v-2H164v2h-4v-2h-48Z') + p('M59 19h8l3 5-2 1.5-3-4h-6Z')],
  // 3 MP9: boxy receiver, side-folded stock, stick magazine through the grip, foregrip, fat short muzzle
  [104, 47, p('M3 10h4l2 2.500h20V16H9.500l-1 15H4Z') + p('M29.5 8.5 32 6h9l1.5-2.500h3L47 6h29l2.5 2.500V20h-7l-1 9.500q-3.5 1.5-7.5 0L62 20H52l-1.5 6.500h-7L44.5 45q-5.5 1.5-10.5 0V20h-4.500ZM44.5 21l.7 3.500h4l1-3.500Zm-8-10v2h24v-2Z') + p('M80 9.500h20.500l1.5 1.500v6l-1.5 1.500H80Z')],
  // 4 Deagle: heavy triangular slide, broad raked grip
  [72, 47, p('M6 6h5l1.5-2.500h4L18 6h42l1-2h3l.5 2H68l1.5 2v10L68 19.500H40.500L38 28H28.500L25 45q-9 2-17-.5L13 22 7 17.500Zm9 3v6.500h2V9Zm4 0v6.500h2V9Zm4 0v6.500h2V9Zm7 11.5-.8 5h6l1.5-5ZM36 9v2.500h27V9Z')],
  // 5 USP: slim slide with a long suppressor
  [112, 47, p('M7 7h3l1-2h3.500L16 7h38l.5-1.500h3L58 7h1v13.500H40.500L38 29h-9l-2.5 15.500q-7.5 1.5-14.5-.5L15 22l-7-3ZM30 22l-.8 4.500h6L36.8 22ZM15 10v5.500h1.800V10Zm3.6 0v5.500h1.800V10Zm3.6 0v5.500H24V10Z') + p('M60.5 7.500H107l1.5 1.500v9L107 19.500H60.500ZM66 10v1.800h36V10Z')],
  // 6 Knife: clip-point blade and ringed handle
  [120, 47, p('M46 17h46q14 1.5 25 12-22 6-46 3.500l-3-3-3 2.5-3-3-3 2-3-3H46Z') + p('M39.5 12.500h4.500v21l-4.5 1Z') + p('M37.5 17.500v12.500q-6 3.5-11.5 2-5 3-11 2.500Q3 33 3 24t12.5-9.500q12 0 22 3ZM14 19.500a4.5 4.5 0 1 0 .1 0Z')],
  // 7 HE grenade
  [48, 47, p('M16 8.500V4q0-1.5 1.5-1.500H27l13 7q2 1 2 3.500v14h-3.500V14L31 10.500v3.500H16Z') + p('M23.5 15.500a14.5 14.5 0 1 1-.1 0ZM11 28v2.500h25V28Z') + p('M9.5 4a5 5 0 1 0 .1 0Zm0 2.300a2.7 2.7 0 1 1-.1 0Z')],
  // 8 Flashbang: vented tube between two hex caps
  [48, 47, p('M17 9V4.5Q17 3 18.5 3H27l12 6.500q2 1 2 3.500v15h-3.5V14.500L31 11v2.500H17Z') + p('M12 15h23l2 2v4H10v-4Z') + p('M12.5 22.500h22v15h-22ZM16.5 26a2.3 2.3 0 1 0 .1 0Zm7 0a2.3 2.3 0 1 0 .1 0Zm7 0a2.3 2.3 0 1 0 .1 0Zm-10.5 5.500a2.3 2.3 0 1 0 .1 0Zm7 0a2.3 2.3 0 1 0 .1 0Z') + p('M10 39h27v4l-2 2H12l-2-2Z') + p('M10 4a5 5 0 1 0 .1 0Zm0 2.300a2.7 2.7 0 1 1-.1 0Z')],
  // 9 Smoke: plain canister with a wide band and a drifting plume
  [56, 47, p('M9 11V6.500Q9 5 10.5 5H19l11 6q2 1 2 3.500V27h-3.500V16L23 13v2H9Z') + p('M7 16.500h20l1.5 1.500v6h-23v-6ZM5.5 26h23v9h-23Zm0 11h23v6l-2 2h-19l-2-2Z') + p('M37 40q-5.5 0-5.5-5.5 0-4.5 4.5-5.2-1-8.3 7-8.3 6 0 7 5.5 5 .5 5 6.5 0 7-6.5 7Z')],
];
// 14 Nova: pistol grip, long tube under the barrel, ribbed pump
WEAPON_ICONS[W.NOVA] = [160, 47, p('M2 14.5 26 11.500h9V22H28.500L6 33H3Z') + p('M34 10h32v14h-6.500l-1.500 6H49l-2-6-3.500 11.500q-4.500 1.500-9 0L38.500 23 34 22ZM49.500 25.500l1 2.500h5.700l.6-2.500ZM52 13v4h11v-4Z') + p('M38 5.500h20V8h2v2H36V8h2Z') +
  p('M67.500 11H157V7.500h2V16H124v-1.500h-4V16H67.500Z') + p('M67.500 17.500H76v6h-8.500Z') + p('M77.500 17h29l2 1.500v7l-2 1.500h-29l-2-1.500v-7ZM82 19v6h1.800v-6Zm5.500 0v6h1.800v-6Zm5.500 0v6h1.800v-6Zm5.500 0v6h1.800v-6Z') + p('M110 17.500h13v6h-13Z')];
// 15 Scout: open skeleton butt, slim scope, thin barrel
WEAPON_ICONS[W.SCOUT] = [168, 47, p('M2 14.500 8 13h31v6h-7Q22 20 14 34H3ZM9 17v12q6-9 14-12Z') + p('M38 13h45v9H67l-1.500 5.500H54L52 22l-2.500.5L46 35.500q-4.500 1.500-9 0L41 22h-3ZM54.500 23.500l.9 2.500h7.200l.6-2.500Z') + p('M67.500 23.500H81V31H68.500Z') +
  p('M40 3.500h8l2.500 1.500h17l4-2.500h11v8H71.500l-4-2.500h-2V11h-3.500V8h-9v3H50V8h-2l-1 1.500h-7Z') + p('M84.500 13h26l2 2v5l-2 2h-26ZM90 16v1.800h6V16Zm9 0v1.800h6V16Z') + p('M114 14.500h43V13h9v6.500h-9V18h-43Z') + p('M58 17.500h8l3 5-2 1.500-3-4h-6Z')];
// 16 Glock: slab slide, square guard, stepped grip
WEAPON_ICONS[W.GLOCK] = [68, 47, p('M7 5h2l1-1.500h4L15 5h44l1-1.500h3l.5 1.500H65v12.500H8L6.500 16ZM11 7.500v6h1.800v-6Zm3.600 0v6h1.800v-6Zm3.600 0v6H20v-6Zm19.300-.5v3H51V7Z') + p('M8 19h57v3.500H42V29l-2 2H29.500l-1.500 4 .5 1.500-2 2 .5 1.500L25 45.500q-8 1.500-16-.5L13 28Zm23.500 4-1 5H39v-5Z')];
// 17 Galil: folding tube stock, upright sights, tall magazine
WEAPON_ICONS[W.GALIL] = [146, 47, p('M2 11h5l1 2h27v4H15l12 5.500h8V26h-9L8 17.500V33H3Z') + p('M36.500 11 40 8h3V4.500h4V8h26l3 3V22H63l-1 6.500H50.500L49 22 46 35.500q-4 1.500-8.500 0L41 22h-4.500ZM52 23.500l1 3h7l.6-3Z') + p('M62 24h14q0 9 5 18l-10 3.500q-8-10-9-21.500Z') +
  p('M77.500 13h26l2 2v7l-2 2h-26ZM82 15.500v6h1.800v-6Zm5.500 0v6h1.800v-6Zm5.500 0v6h1.800v-6Zm5.500 0v6h1.800v-6Z') + p('M77.500 7.500H108V2h4v6l2 5h17v-1h11v7h-11v-1h-24.500v-6H77.500Z')];

export const GLYPHS = {
  health: [24, 24, p('M9 3h6v6h6v6h-6v6H9v-6H3V9h6Z')],
  armor: [24, 24, p('M12 2 21 5v7q0 7-9 10.500Q3 19 3 12V5Zm0 3.200v13.900Q18 16.5 18 11.700V7.200Z')],
  head: [28, 28, p('M14 3q9 0 9 9v5l-3 2v4h-4v-2.500h-1V23h-2v-2.500h-1V23H8v-4l-3-2v-5q0-9 9-9Zm-4.2 8.500a2.6 2.6 0 1 0 .1 0Zm8.4 0a2.6 2.6 0 1 0 .1 0Z')],
  helmet: [28, 24, p('M14 2q11 0 12 12l1 5h-8l-3-5H3v-1Q4 2 14 2ZM3 16h11l2 3.500H5Z')],
  kit: [28, 24, p('M4 2h3l6 9 6-9h3v4l-6 8 6 5v3h-3l-6-5-6 5H4v-3l6-5-6-8Zm9 9.500a1.800 1.800 0 1 0 .1 0Z')],
  bomb: [30, 24, p('M3 6h24v14H3Zm3 3v8h9V9Zm12 0v3h6V9Zm0 5v3h2v-3Zm4 0v3h2v-3Z') + p('M8 2h5v3H8Zm8 0h5v3h-5Z')],
  close: [20, 20, '<path d="M4 4 16 16M16 4 4 16" fill="none" stroke="currentColor" stroke-width="2.4"/>'],
  mouse: [24, 34, '<path d="M12 2q9 0 9 9v11q0 9.5-9 9.500T3 22V11q0-9 9-9ZM12 2v11M3 13h18" fill="none" stroke="currentColor" stroke-width="2"/>'],
};

const NS = 'http://www.w3.org/2000/svg';
const def = id => typeof id === 'number' ? WEAPON_ICONS[id] : GLYPHS[id];

// Static markup for templates.
export const iconHTML = (id, cls = '') => { const d = def(id); return `<svg class="ic ${cls}" viewBox="0 0 ${d[0]} ${d[1]}" aria-hidden="true">${d[2]}</svg>`; };

// Hidden sprite; dynamic icons then swap by changing one attribute rather than reparsing markup.
export function installSprite(parent) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('aria-hidden', 'true'); s.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
  s.innerHTML = WEAPON_ICONS.map((d, i) => `<g id="sl-w${i}">${d[2]}</g>`).join('');
  parent.appendChild(s);
}
export function weaponIcon(cls) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('class', 'ic ' + (cls || '')); s.setAttribute('aria-hidden', 'true');
  s.appendChild(document.createElementNS(NS, 'use'));
  return s;
}
export function setWeaponIcon(svg, w) {
  if (svg._w === w) return; svg._w = w;
  const d = WEAPON_ICONS[w]; if (!d) { svg.style.visibility = 'hidden'; return; }
  svg.style.visibility = ''; svg.setAttribute('viewBox', `0 0 ${d[0]} ${d[1]}`);
  svg.style.setProperty('--r', (d[0] / d[1]).toFixed(3));
  svg.firstChild.setAttribute('href', '#sl-w' + w);
}

// The wordmark: block letters split along a horizon, the lower part slipped sideways.
export const WORDMARK_LETTERS =
  '<path fill-rule="evenodd" d="M12 0H54V18H19V41H42L54 53V88L42 100H0V82H35V59H12L0 47V12ZM76 0H106L118 12V100H99V66H83V100H64V12ZM83 18V49H99V18ZM128 0H146L163 50V0H182V100H165L147 49V100H128ZM192 0H234L246 12V88L234 100H192ZM211 18V82H227V18ZM256 0H275V82H302V100H256ZM310 0H329V100H310ZM339 0H357L374 50V0H393V100H376L358 49V100H339ZM403 0H451V18H422V41H446V58H422V82H451V100H403Z"/>';
export const wordmarkHTML = cls => `<svg class="wm ${cls || ''}" viewBox="0 0 458 100" role="img" aria-label="Sandline"><svg width="458" height="69" viewBox="0 0 458 69" class="wm-a">${WORDMARK_LETTERS}</svg><svg y="74" width="458" height="26" viewBox="-7 74 458 26" class="wm-b">${WORDMARK_LETTERS}</svg></svg>`;
