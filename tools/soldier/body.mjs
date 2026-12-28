// Loads the MakeHuman base mesh (CC0, see CREDITS.md), morphs it into an average fit man and measures his joints.
// Output units are inches, feet at y = 0, facing -Z.
import { readFileSync } from 'node:fs';

export function loadBody(dir, { stature = 70.4 } = {}) {
  const read = p => readFileSync(`${dir}/${p}`, 'utf8');
  const raw = [], faces = [], groups = {};
  let group = '';
  for (const line of read('3dobjs/base.obj').split('\n')) {
    const t = line.trim().split(/\s+/);
    if (t[0] === 'v') raw.push(+t[1], +t[2], +t[3]);
    else if (t[0] === 'g') group = t[1];
    else if (t[0] === 'f') {
      const f = t.slice(1).map(s => parseInt(s) - 1);
      (groups[group] ||= []).push(f);
      if (group === 'body') faces.push(f);
    }
  }
  const pos = Float64Array.from(raw);
  const target = (name, weight) => {
    for (const line of read(`targets/${name}.target`).split('\n')) {
      if (!line || line[0] === '#') continue;
      const [i, x, y, z] = line.split(/\s+/).map(Number);
      pos[i * 3] += x * weight; pos[i * 3 + 1] += y * weight; pos[i * 3 + 2] += z * weight;
    }
  };
  const muscle = 0.55; // between average and athletic
  for (const race of ['caucasian', 'african', 'asian']) target(`macrodetails/${race}-male-young`, { caucasian: 0.6, african: 0.2, asian: 0.2 }[race]);
  target('macrodetails/universal-male-young-averagemuscle-averageweight', 1 - muscle);
  target('macrodetails/universal-male-young-maxmuscle-averageweight', muscle);
  target('macrodetails/proportions/male-young-averagemuscle-averageweight-idealproportions', 0.35);

  const rig = JSON.parse(read('rigs/default.mhskel')), weights = JSON.parse(read('rigs/default_weights.mhw')).weights;
  // MakeHuman faces +Z in decimetres: turn round and scale to the wanted stature.
  let lo = Infinity, hi = -Infinity;
  for (const f of faces) for (const i of f) { lo = Math.min(lo, pos[i * 3 + 1]); hi = Math.max(hi, pos[i * 3 + 1]); }
  const k = stature / (hi - lo);
  for (let i = 0; i < pos.length; i += 3) { pos[i] *= -k; pos[i + 1] = (pos[i + 1] - lo) * k; pos[i + 2] *= -k; }
  const joint = name => {
    const ids = rig.joints[name], out = [0, 0, 0];
    for (const i of ids) for (let a = 0; a < 3; a++) out[a] += pos[i * 3 + a] / ids.length;
    return out;
  };
  const bones = {};
  for (const [name, b] of Object.entries(rig.bones)) bones[name] = { parent: b.parent, head: joint(b.head), tail: joint(b.tail), weights: weights[name] || [] };
  return { pos, faces, groups, bones };
}
