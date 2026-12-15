#!/usr/bin/env node
// poses.mjs [level...] > poses.json -- candidate HARD viewpoints from each level's map, for viewscan.mjs.
//
// The frames that stutter are not the ones a walk down a clear corridor shows: they are the views
// close to a wall, in a corner, past a convex corner -- short sight lines with many face edges in
// them, where the boundary search casts most of its probes. So the candidates are:
//   wall    0.3 cells off a wall, centred along it
//   corner  0.3 cells off both walls of an inside corner
//   convex  0.3 cells off the tip of a convex corner (a wall only diagonally adjacent)
// (the player's collision radius is a quarter cell, so 0.3 is as close as play gets). Exit cells
// are skipped: standing in one is a fall. Output: { level: [{ px, py, kind }, ...] }, px/py 8.8 hex
// as the rig takes them.
import { fileURLToPath } from 'url';
const m = await import(new URL('../src/levels.mjs', import.meta.url).href);
const ids = process.argv.slice(2).map(Number);
const out = {};
const hx = v => Math.round(v * 256).toString(16).padStart(4, '0');
for (const id of (ids.length ? ids : m.SHIP_LEVEL_IDS)) {
  const M = m.mapOf(id), rows = Array.isArray(M) ? M : String(M).split('\n');
  const wall = (x, y) => y < 0 || y >= rows.length || x < 0 || x >= rows[0].length || rows[y][x] === '#';
  const exits = new Set((m.exitsOf(id) ?? []).map(([x, y]) => `${Math.floor(x)},${Math.floor(y)}`));
  const set = new Map(), D = 0.3;
  const add = (x, y, kind) => { const k = `${hx(x)},${hx(y)}`; if (!set.has(k)) set.set(k, { px: hx(x), py: hx(y), kind }); };
  for (let y = 0; y < rows.length; y++) for (let x = 0; x < rows[0].length; x++) {
    if (wall(x, y) || exits.has(`${x},${y}`)) continue;
    const n = wall(x, y - 1), s = wall(x, y + 1), w = wall(x - 1, y), e = wall(x + 1, y);
    if (n) add(x + 0.5, y + D, 'wall'); if (s) add(x + 0.5, y + 1 - D, 'wall');
    if (w) add(x + D, y + 0.5, 'wall'); if (e) add(x + 1 - D, y + 0.5, 'wall');
    if (n && w) add(x + D, y + D, 'corner'); if (n && e) add(x + 1 - D, y + D, 'corner');
    if (s && w) add(x + D, y + 1 - D, 'corner'); if (s && e) add(x + 1 - D, y + 1 - D, 'corner');
    for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]])
      if (wall(x + dx, y + dy) && !wall(x + dx, y) && !wall(x, y + dy))
        add(x + (dx < 0 ? D : 1 - D), y + (dy < 0 ? D : 1 - D), 'convex');
  }
  out[id] = [...set.values()];
}
console.log(JSON.stringify(out));
