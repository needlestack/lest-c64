#!/usr/bin/env node
// truth.mjs [LEVEL...] -- how CLOSE is the drawn picture to the exact one? Walls and panel lines,
// scored against an exact raycast of the same pose, over a fixed set of random views in ONE rig boot.
//
//   RIG=build/rig.json node tools/truth.mjs                  level 1: 500 positions x 4 angles, ~1 minute
//   RIG=build/rig.json node tools/truth.mjs --out DIR        also DIR/worst-N.png and DIR/shots.json
//   RIG=build/rig.json node tools/truth.mjs 4 --n 200        another level; fewer positions
//   (--angles N, --seed N, --settle N: angles a position, the pose seed, frames to settle after a move)
//
// WHY AGAINST TRUTH, NOT AGAINST A BUILD (2026-12-17): regress compares a build with its base, so a
// change that alters every frame on purpose (plane heights) hides one that is simply wrong among
// thousands of intended differences; shimmer.mjs counts edges that come back, and a ramp drawn where
// a step belongs may not come back at all. Plane heights cut shimmer by 70% and still drew a corner as
// a flat wall one frame and a steep ramp the next; the owner saw it within minutes, no tool did. So
// every build is scored against the same fixed reference: the exact picture. Here, on its 400-shot
// first version: main 8 glitch columns, worst shot 98.43%; plane heights 318, worst shot 94.19%, the
// ramp in 37 of 400 views.
//
// LEVEL 1 ONLY, BY DEFAULT: this tests how walls are drawn, which is the same code on every level;
// other levels' own features have their own tests (docs/TESTING.md). 500 x 4: the engine already shows
// single-column corner leaks in ~2% of views, so a new artifact has to rise above that; at 2,000 shots
// one in ~1% of views does (about 20 more on ~40), at 400 it would not. Plane heights' (9%) shows at any size.
//
// THE POSES: seeded random positions where the player can stand (the collision radius off any wall,
// never in an exit cell: an exit is a hole, and standing in it starts a fall) and random whole-unit
// angles, paF 0. Fixed by the seed, so every build is scored on the same views.
//
// THE REFERENCE is the build's own charset model (refShoot in src/build-iray.mjs) in floating point: per
// logical column c (160 of them), the first wall along the ray at pa + atan(camX(c)) through the LIVE
// map (mapT, read from RAM, so it is the level as drawn), and a half-height of 88 / (t * cos) pixels
// above and below the horizon.
//
// WALLS: the half above the horizon only (the 96 visible rows, 4..99), as a wall/not-wall mask. The
// lower half is the same picture mirrored (charset B is A flipped) plus the floor's own things (holes,
// pedestals), which are not walls. A pixel is "wall" when its char bits are not the background pair
// (00 in multicolour, 0 in hires): panel lines, doors and every wall colour count. Sprites are not in
// the capture (see frameshot.mjs), so they cost nothing.
//   accuracy      matching pixels / 160x96, per shot; the mean and the WORST shot are reported
//   glitch column a column 6+ pixels off (rounding never moves an edge that far)
//   worst 1%      the share of all wrong pixels that sit in the worst 1% of shots: an even rounding
//                 error spreads thin, a glitch in a few views concentrates
// The mean hardly moves for a glitch (plane heights 99.80% against main's 99.82%): read the other three.
//
// PANEL LINES: which boundaries get a line is a design rule (narrow or short faces get none, corner
// marks take precedence: see SEAMWIDE, SEAMPW, SEAMFAR in build-iray.mjs), so the drawn set is not
// scored, only where each line SITS. A seam glyph (seamC0.. seamC0+seamCN-1; its column is cell*4 +
// (code - seamC0) & 3, as frames.mjs reads it) must lie on a true boundary: a column where the exact
// ray's hit cell or face changes (the next cell along a wall, a corner, a wall's end against something
// behind it), found with 8 rays a column. Within 0.5 is on it (the boundary is inside the column); 1
// off is a rounding miss; 2+ off is misplaced.
//
// TELEPORTING (as viewscan.mjs): at mnext the pose is written to px/py/pa ($02-$06) and paF, then
// SETTLE frames run so caches and the seam hold follow the new view, and the shot is taken at the next
// flShown (the displayed buffer, as frameshot.mjs reads it). mode=idle: nothing moves the player.
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, existsSync, unlinkSync } from 'fs';
import { tmpdir } from 'os'; import { join } from 'path';
import { freePort, launch, LAUNCH_FLAGS, textMonitor } from './vice.mjs';
import { patchRig, rigFiles, parseSet } from './rig.mjs';
import { mapOf, exitsOf } from '../src/levels.mjs';
import { png } from '../src/png.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
const NPOS = +opt('--n', 500), NANG = +opt('--angles', 4), SEED = +opt('--seed', 0x7a11), OUT = opt('--out', null), SETTLE = +opt('--settle', 3);
const LEVELS = args.length ? args.map(Number) : [1];
const json = process.env.RIG ?? 'build/rig.json';
const SYMS = JSON.parse(readFileSync(rigFiles(json).syms, 'utf8'));
if (OUT) mkdirSync(OUT, { recursive: true });
const S0 = SYMS.seamC0, SN = SYMS.seamCN ?? 16;   // the seam glyphs (labels since 2026-12-17)
// panel lines: on the boundary (within 0.5), 1 off, 2+ off (misplaced)
const seamLine = rs => { const d = rs.flatMap(r => r.seams ?? []); if (!d.length) return S0 === undefined ? 'panel lines: n/a (no seamC0 label)' : 'panel lines: none drawn';
  const on = d.filter(e => e <= 0.5).length, one = d.filter(e => e > 0.5 && e <= 1.5).length, off = d.length - on - one;
  return `panel lines ${d.length}: on the boundary ${(on / d.length * 100).toFixed(1)}%, 1 off ${(one / d.length * 100).toFixed(1)}%, 2+ off ${off} (worst ${Math.max(...d).toFixed(1)} columns)`; };

// ---- the exact picture (refShoot's model, in floats) ----
const NLOG = 160, FOV = 47, CT = (NLOG - 1) / 2, TH = Math.tan(FOV / 2 / 256 * 2 * Math.PI);
const camX = c => (c - CT) / CT * TH;
const OFF = [...Array(NLOG)].map((_, c) => Math.atan(camX(c)));
const COS = [...Array(NLOG)].map((_, c) => 1 / Math.sqrt(1 + camX(c) ** 2));
// Rays across one column's FULL width (see the scoring). The full width, not the middle: the engine
// rounds each column's ray to 1/1024 turn (rayOffQ), which puts it up to 0.43 of a column off centre.
const SUB = [-0.5, -0.375, -0.25, -0.125, 0, 0.125, 0.25, 0.375, 0.5];
const ROW0 = 4, ROWS = 96;                       // visible rows above the horizon: 4..99
// Amanatides & Woo through the map: [t, id], t = distance along the unit ray to the wall's face, id =
// which face of which cell it hit (cell * 2 + side), so a change of id between rays is a boundary.
const castT = (W, H, wall, px, py, a) => {
  const dx = Math.cos(a), dy = Math.sin(a);
  let cx = Math.floor(px), cy = Math.floor(py);
  const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1;
  const ddx = Math.abs(1 / dx), ddy = Math.abs(1 / dy);
  let tx = (dx > 0 ? cx + 1 - px : px - cx) * ddx, ty = (dy > 0 ? cy + 1 - py : py - cy) * ddy;
  for (let n = 0; n < 128; n++) {
    let t, side;
    if (tx <= ty) { t = tx; tx += ddx; cx += sx; side = 0; } else { t = ty; ty += ddy; cy += sy; side = 1; }
    if (cx < 0 || cy < 0 || cx >= W || cy >= H || wall[cy * W + cx]) return [t, (cy * W + cx) * 2 + side];
  }
  return [1e9, -1];
};
// Wall pixels in one column above the horizon, as the exact picture has them: row r (0..99) is wall
// when its centre r + 0.5 lies at or below the wall's top edge, 100 - h. Clipped to the visible rows.
const truthCol = h => Math.max(0, Math.min(ROWS, Math.round(Math.min(h, 100) - (100 - ROW0 - ROWS))));

// ---- the poses: N seeded random positions on the floor, ANGLES random angles at each ----
// Fixed by the seed, so every build is scored on the same shots. Positions keep the collision radius
// off any wall (where the player can stand) and stay out of exit cells: an exit is a hole in the
// floor, and standing in it starts a fall. Angles are whole units (paF 0), so the pose is exact.
const COLL = 26 / 256;
const rng = (seed => () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 2 ** 32; })(SEED);
const posesOf = n => {
  const m = mapOf(n), H = m.length, W = m[0].length, solid = (x, y) => x < 0 || y < 0 || x >= W || y >= H || m[y][x] === '#';
  const exits = new Set(exitsOf(n).map(([x, y]) => y * W + x));
  const out = [];
  while (out.length < NPOS) {
    const X = rng() * W, Y = rng() * H, x = Math.floor(X), y = Math.floor(Y), fx = X - x, fy = Y - y;
    if (solid(x, y) || exits.has(y * W + x)) continue;
    if ((fx < COLL && solid(x - 1, y)) || (fx > 1 - COLL && solid(x + 1, y)) ||
        (fy < COLL && solid(x, y - 1)) || (fy > 1 - COLL && solid(x, y + 1))) continue;
    const pas = [...Array(NANG)].map(() => Math.floor(rng() * 256));
    out.push({ px: Math.round(X * 256), py: Math.round(Y * 256), pas });
  }
  return out;
};

const hex = a => a.toString(16);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const all = [];
for (const LV of LEVELS) {
  const poses = posesOf(LV), m = mapOf(LV), W = m[0].length, H = m.length;
  const shots = poses.length * NANG;
  const set = `level=${LV} mode=idle angfreeze=1 px=${hex(poses[0].px).padStart(4, '0')} py=${hex(poses[0].py).padStart(4, '0')}` +
    (LV === 9 ? ' svfreeze=1 noshock=1' : '');
  const tmp = mkdtempSync(join(tmpdir(), 'truth-')), disk = join(tmp, 't.d64');
  patchRig(json, disk, parseSet(set));
  const PORT = await freePort();
  const vice = launch([...LAUNCH_FLAGS, '-warp', '-remotemonitor', '-remotemonitoraddress', `ip4://127.0.0.1:${PORT}`, '-autostart', disk],
    { hardCapMs: 7200000, label: 'truth' });
  const mon = await textMonitor(PORT), cmd = mon.cmd;
  const pcOf = o => parseInt(/\(C:\$([0-9a-f]{4})\) $/.exec(o)[1], 16);
  const byte = async a => parseInt(/:[0-9a-f]{4}\s+([0-9a-f]{2})/i.exec(await cmd(`m ${hex(a)} ${hex(a)}`))[1], 16);
  const block = async (a, n) => { const f = join(tmp, 'blk.bin'); try { unlinkSync(f); } catch {}
    await cmd(`bsave "${f}" 0 ${hex(a)} ${hex(a + n - 1)}`);
    for (let t = 0; t < 200 && !existsSync(f); t++) await sleep(10);
    await sleep(5); return readFileSync(f); };
  await cmd(`break ${hex(SYMS.rgGo)}`);
  for (;;) if (pcOf(await cmd('x')) === SYMS.rgGo) break;
  await cmd('delete');
  // mapT: $00 a wall; an open cell holds its zone mask, never $00 (see ZN_BUILD in build-iray.mjs)
  const live = await block(SYMS.mapT, W * H), wall = [...live].map(v => v ? 0 : 1);
  const authored = m.join('').split('').map(c => c === '#' ? 1 : 0);
  const mapDiff = wall.filter((v, i) => v !== authored[i]).length;
  await cmd(`break ${hex(SYMS.mnext)}`);
  await cmd(`break ${hex(SYMS.flShown)}`);
  const chrCache = new Map();
  const charset = async a => { if (!chrCache.has(a)) chrCache.set(a, await block(a, 2048)); return chrCache.get(a); };
  const res = [];
  const t0 = Date.now();
  let lost = false;
  for (const p of poses) for (let k = 0; k < NANG && !lost; k++) {
    // to mnext (the top of the main loop), then the pose
    for (;;) { if (pcOf(await cmd('x')) === SYMS.mnext) break; }
    const pa = p.pas[k];
    await cmd(`> 0002 ${hex(p.px & 255)} ${hex(p.px >> 8)} ${hex(p.py & 255)} ${hex(p.py >> 8)} ${hex(pa)}`);
    await cmd(`> ${hex(SYMS.paF)} 0`);
    for (let s = 0; s < SETTLE; s++) for (;;) { if (pcOf(await cmd('x')) === SYMS.mnext) break; }
    for (;;) { if (pcOf(await cmd('x')) === SYMS.flShown) break; }
    // the pose must have held (nothing else moved the player)
    const got = await block(2, 5);
    if (got[0] + 256 * got[1] !== p.px || got[2] + 256 * got[3] !== p.py || got[4] !== pa) {
      // Something moved the player (a fall, a death): the game is no longer on this level's pose, so
      // every later shot would be scored against the wrong scene. Stop the level and say so.
      console.error(`level ${LV}: the pose moved (${hex(p.px)},${hex(p.py)},${hex(pa)} -> ${[...got].map(hex)}); level stopped`);
      lost = true; continue; }
    const hi = await byte(SYMS.baseHi), scr = hi === 0xe0 ? 0xe400 : 0xe000;
    const d016 = await byte(0xd016), dd00 = await byte(0xdd00), cbA = await byte(SYMS.irqC0 + 1);
    const bank = (3 - (dd00 & 3)) * 0x4000, chrA = bank + ((cbA >> 1) & 7) * 0x800;
    const S = await block(scr, 520), C = await block(0xd800, 520), CH = await charset(chrA);
    const mcm = !!(d016 & 16);
    // drawn: wall pixels per logical column, over the visible rows above the horizon (text rows 0..12)
    const drawn = new Array(NLOG).fill(0), mask = new Uint8Array(NLOG * ROWS);
    for (let y = ROW0; y < ROW0 + ROWS; y++) {
      const cy = y >> 3, r = y & 7;
      for (let cx = 0; cx < 40; cx++) {
        const code = S[cy * 40 + cx], mc = mcm && (C[cy * 40 + cx] & 15) >= 8, b = CH[code * 8 + r];
        for (let q = 0; q < 4; q++) {
          const on = mc ? ((b >> (6 - 2 * q)) & 3) !== 0 : ((b >> (7 - 2 * q)) & 3) !== 0;
          if (on) { drawn[cx * 4 + q]++; mask[(y - ROW0) * NLOG + cx * 4 + q] = 1; }
        }
      }
    }
    const a = pa / 256 * 2 * Math.PI, X = p.px / 256, Y = p.py / 256;
    // A column is a pixel WIDE: where an edge, a corner or a wall's end crosses it, the true height
    // changes inside it, and either side's value is an honest drawing. So truth is the RANGE of heights
    // over the column's width (rays at c-0.5 .. c+0.5), and a pixel is wrong only where every ray in the
    // column agrees and the drawing does not. (Scored at the centre ray alone, 45-degree views from cell
    // centres sent single rays exactly through grid corners and "found" 82-pixel errors that were a
    // knife edge, not a mistake.)
    let bad = 0, worst = 0, glitch = 0; const tcol = [];
    for (let c = 0; c < NLOG; c++) {
      let lo = ROWS, hi = 0, mid = 0;
      for (const k of SUB) {
        const cx = camX(c + k), [t] = castT(W, H, wall, X, Y, a + Math.atan(cx));
        const n = truthCol(88 / Math.max(t / Math.sqrt(1 + cx * cx), 0.02));
        if (n < lo) lo = n; if (n > hi) hi = n; if (k === 0) mid = n;
      }
      tcol.push(mid);
      for (let y = 0; y < ROWS; y++) {
        const d = mask[y * NLOG + c];
        if (y >= ROWS - lo ? !d : y < ROWS - hi ? d : false) bad++;
      }
      const e = drawn[c] < lo ? lo - drawn[c] : drawn[c] > hi ? drawn[c] - hi : 0;
      if (e > worst) worst = e; if (e >= 6) glitch++;
    }
    // panel lines: each drawn seam's distance to the nearest true boundary (8 rays a column)
    let seams = null;
    if (S0 !== undefined) {
      const bnd = []; let prev = null;
      for (let u = -0.5; u <= NLOG - 0.5; u += 0.125) {
        const [, id] = castT(W, H, wall, X, Y, a + Math.atan(camX(u)));
        if (prev !== null && id !== prev) bnd.push(u - 0.0625);
        prev = id;
      }
      const cols = new Set();
      for (let cy = 0; cy < 13; cy++) for (let cx = 0; cx < 40; cx++) {
        const v = S[cy * 40 + cx]; if (v >= S0 && v < S0 + SN) cols.add(cx * 4 + ((v - S0) & 3)); }
      seams = [...cols].map(x => bnd.reduce((m, b) => Math.min(m, Math.abs(x - b)), 99));
    }
    res.push({ level: LV, px: p.px, py: p.py, pa, acc: 1 - bad / (NLOG * ROWS), bad, worst, glitch, seams,
      drawn, truth: tcol, mask: OUT ? [...mask] : undefined });
  }
  // Kill THIS level's VICE now. Closing the monitor only lets it run on, free, at warp; launch() kills
  // it at process exit, which is ten levels away (2026-12-17: each finished level left one running, ten
  // at once by level 5 of three parallel runs).
  mon.close(); vice.kill();
  const secs = ((Date.now() - t0) / 1000).toFixed(0);
  const sumBad = res.reduce((s, r) => s + r.bad, 0), byBad = [...res].sort((x, y) => y.bad - x.bad);
  const top = Math.max(1, Math.round(res.length / 100)), topBad = byBad.slice(0, top).reduce((s, r) => s + r.bad, 0);
  const meanAcc = res.reduce((s, r) => s + r.acc, 0) / res.length;
  console.log(`level ${LV}: ${res.length}/${shots} shots in ${secs}s${mapDiff ? `  (live map differs from the authored one in ${mapDiff} cells)` : ''}`);
  console.log(`  accuracy mean ${(meanAcc * 100).toFixed(2)}%  worst shot ${(byBad[0].acc * 100).toFixed(2)}%` +
    `  worst column ${Math.max(...res.map(r => r.worst))} px  glitch columns ${res.reduce((s, r) => s + r.glitch, 0)}` +
    `  worst 1% of shots hold ${sumBad ? (topBad / sumBad * 100).toFixed(1) : 0}% of wrong pixels`);
  console.log(`  ${seamLine(res)}`);
  for (const r of byBad.slice(0, 3)) console.log(`    px=${hex(r.px).padStart(4, '0')} py=${hex(r.py).padStart(4, '0')} pa=${hex(r.pa).padStart(2, '0')}  ${(r.acc * 100).toFixed(2)}%  worst column ${r.worst} px`);
  all.push(...res);
}
const sumBad = all.reduce((s, r) => s + r.bad, 0), byBad = [...all].sort((x, y) => y.bad - x.bad);
const top = Math.max(1, Math.round(all.length / 100)), topBad = byBad.slice(0, top).reduce((s, r) => s + r.bad, 0);
console.log(`\nALL: ${all.length} shots  accuracy mean ${(all.reduce((s, r) => s + r.acc, 0) / all.length * 100).toFixed(2)}%` +
  `  worst shot ${(byBad[0].acc * 100).toFixed(2)}% (level ${byBad[0].level})  glitch columns ${all.reduce((s, r) => s + r.glitch, 0)}` +
  `  worst 1% of shots hold ${sumBad ? (topBad / sumBad * 100).toFixed(1) : 0}% of wrong pixels\n  ${seamLine(all)}`);
if (OUT) {
  // the worst shots, drawn over truth: black both, red drawn only (wall where there is none), blue truth only (missing wall)
  byBad.slice(0, 12).forEach((r, i) => {
    const S = 2, w = NLOG * 2 * S, h = ROWS * S, rgb = new Uint8Array(w * h * 3).fill(255);
    for (let y = 0; y < ROWS; y++) for (let c = 0; c < NLOG; c++) {
      const d = r.mask[y * NLOG + c], t = y >= ROWS - r.truth[c] ? 1 : 0;
      const col = d && t ? [0, 0, 0] : d ? [220, 40, 40] : t ? [40, 80, 220] : [255, 255, 255];
      for (let yy = 0; yy < S; yy++) for (let xx = 0; xx < 2 * S; xx++) {
        const o = ((y * S + yy) * w + c * 2 * S + xx) * 3; rgb[o] = col[0]; rgb[o + 1] = col[1]; rgb[o + 2] = col[2]; }
    }
    writeFileSync(join(OUT, `worst-${i + 1}-L${r.level}-${hex(r.px)}-${hex(r.py)}-${hex(r.pa)}.png`), png(w, h, rgb));
  });
  writeFileSync(join(OUT, 'shots.json'), JSON.stringify(all.map(({ mask, ...r }) => r)));
}
process.exit(0);
