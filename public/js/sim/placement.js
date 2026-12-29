// Where the clutter goes, for the maps that list it as `places`: [type, x, z, turn, { from, up, lean, tint }]. Kept against walls, on
// tables, by crates: never in the middle of a lane. Heights are found by looking down from `from` (default 60), so tables, platforms
// and wall tops need no numbers of their own. `up` adds height (things on things), `lean` tips a board against a wall by that angle.
export const WALL = { N: Math.PI / 2, S: -Math.PI / 2, E: 0, W: Math.PI }; // the side the wall is on, for leaning boards

// loose fruit, heaped in a tray: tray centre, how many, which kind
export const heap = (x, z, turn, n, tint, from) => {
  const spots = [[-6.2, -3.2], [-2.6, -3.4], [1.1, -3.1], [4.9, -3.3], [-6.4, .4], [-2.8, .2], [.9, .5], [4.6, .3], [-6.1, 3.7], [-2.4, 3.6], [1.3, 3.8], [5.0, 3.5], [-4.4, -1.5], [2.9, -1.4]], c = Math.cos(turn), s = Math.sin(turn);
  return spots.slice(0, n).map(([a, b], i) => ['fruit', x + a * c + b * s, z - a * s + b * c, i * 1.7, { from: from ?? 60, up: i < 12 ? .55 : 3.3, tint }]);
};
