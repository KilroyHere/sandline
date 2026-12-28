// The game skeleton, derived from the MakeHuman rig: which source bones drive which game bone, joint
// positions and bind orientation. Limb bones point -Y at their child; spine bones +Y; feet -Z at the toes.
const SIDES = ['L', 'R'];
export const BONES = [ // [name, parent, source joint, source joint the bone points at]
  ['pelvis', null, null, 'spine04'], ['spine', 'pelvis', 'spine04', 'spine02'], ['chest', 'spine', 'spine02', 'neck01'],
  ['neck', 'chest', 'neck01', 'head'], ['head', 'neck', 'head', null],
  ...SIDES.flatMap(s => [
    ['clav' + s, 'chest', `clavicle.${s}`, `upperarm01.${s}`], ['upperArm' + s, 'clav' + s, `upperarm01.${s}`, `lowerarm01.${s}`],
    ['foreArm' + s, 'upperArm' + s, `lowerarm01.${s}`, `wrist.${s}`], ['twist' + s, 'foreArm' + s, `lowerarm02.${s}`, `wrist.${s}`],
    ['hand' + s, 'foreArm' + s, `wrist.${s}`, `finger3-1.${s}`],
    ['index1' + s, 'hand' + s, `finger2-1.${s}`, `finger2-2.${s}`], ['index2' + s, 'index1' + s, `finger2-2.${s}`, `finger2-3.${s}`],
    ['grip1' + s, 'hand' + s, `finger3-1.${s}`, `finger3-2.${s}`], ['grip2' + s, 'grip1' + s, `finger3-2.${s}`, `finger3-3.${s}`],
    ['thumb1' + s, 'hand' + s, `finger1-1.${s}`, `finger1-2.${s}`], ['thumb2' + s, 'thumb1' + s, `finger1-2.${s}`, `finger1-3.${s}`],
  ]),
  ...SIDES.flatMap(s => [['thigh' + s, 'pelvis', `upperleg01.${s}`, `lowerleg01.${s}`], ['shin' + s, 'thigh' + s, `lowerleg01.${s}`, `foot.${s}`], ['foot' + s, 'shin' + s, `foot.${s}`, null]]),
];

/** Game bone that owns a MakeHuman bone's weights. */
export function owner(source) {
  const [base, side = ''] = source.split('.');
  if (/^(root|spine05|pelvis)$/.test(base)) return 'pelvis';
  if (/^spine0[34]$/.test(base)) return 'spine';
  if (/^(spine0[12]|breast)$/.test(base)) return 'chest';
  if (/^neck/.test(base)) return 'neck';
  if (/^(clavicle|shoulder)/.test(base)) return 'clav' + side;
  if (/^upperarm/.test(base)) return 'upperArm' + side;
  if (base === 'lowerarm01') return 'foreArm' + side;
  if (base === 'lowerarm02') return 'twist' + side;
  if (/^(wrist|metacarpal)/.test(base)) return 'hand' + side;
  const f = /^finger(\d)-(\d)$/.exec(base);
  if (f) return (f[1] === '1' ? 'thumb' : f[1] === '2' ? 'index' : 'grip') + (f[2] === '1' ? 1 : 2) + side;
  if (/^upperleg/.test(base)) return 'thigh' + side;
  if (/^lowerleg/.test(base)) return 'shin' + side;
  if (/^(foot|toe)/.test(base)) return 'foot' + side;
  return 'head';
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** [{name, parent, p, x, y, z}]: joint position and bind axes in model space. */
export function buildRig(body) {
  const at = n => body.bones[n].head;
  return BONES.map(([name, parent, joint, toward]) => {
    const side = name.slice(-1);
    const p = joint ? at(joint).slice() : [0, (at('upperleg01.L')[1] + at('upperleg01.R')[1]) / 2, at('upperleg01.L')[2]];
    if (!/[LR]$/.test(name)) p[0] = 0;
    let y = [0, 1, 0], front = [0, 0, 1];
    if (toward) {
      const d = unit(sub(at(toward), p));
      y = /^(pelvis|spine|chest|neck)$/.test(name) ? d : [-d[0], -d[1], -d[2]];
      if (/^(upperArm|foreArm|twist)/.test(name)) { // +Z towards the point of the elbow
        const s = at(`upperarm01.${side}`), e = at(`lowerarm01.${side}`), w = at(`wrist.${side}`), a = unit(sub(w, s)), v = sub(e, s), k = dot(v, a);
        front = [v[0] - a[0] * k, v[1] - a[1] * k, v[2] - a[2] * k];
      } else if (/^(hand|index|grip|thumb)/.test(name)) { // +Z out of the back of the hand
        const w = at(`wrist.${side}`);
        front = cross(sub(at(`finger2-1.${side}`), w), sub(at(`finger5-1.${side}`), w));
        if (side === 'R') front = front.map(v => -v);
      }
    }
    const z = unit(sub(front, y.map(v => v * dot(front, y)))), x = cross(y, z);
    return { name, parent, p, x, y, z };
  });
}
