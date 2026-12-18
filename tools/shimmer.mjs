#!/usr/bin/env node
// shimmer.mjs [REV] -- do wall edges and panel lines hold steadier than REV's (default main), over
// MANY paths, not one?
//
//   node tools/shimmer.mjs                # main -> this tree, ~5 minutes (120 paths)
//   node tools/shimmer.mjs a279e17
//   BASE=build/a.json NEW=build/b.json node tools/shimmer.mjs
//   options: --per N (paths a level, default 12), --jobs N (emulators at once, default 3)
//
// WHY MANY PATHS (2026-12-17). regress's shimmer line counts one path per workload. Trying height
// lookups for PR #10, four variants that all draw within a pixel of the exact height scored 250,
// 464, 526 and 632 returns on the one level-4 strafe, in no order their design predicts: a single
// path's count is mostly where ITS rounding happens to beat against the pixel grid. A change tuned on
// such a path can win there by luck and lose elsewhere (PR #10's own lookup was chosen on that strafe).
// Over many paths the luck averages out and what is left is the lookup's.
//
// THE PATHS: per level, --per straight runs from the level's own map (src/levels.mjs), chosen by a
// fixed seed so every run of this tool, on any revision, walks the same ones: a start on a 1/16-cell
// grid in an open cell, a heading (half of them at random, half within 4 of an axis), and a move -- in pairs, one path for each half -- forward at running speed (walkf step 3, 80
// frames, 3.75 cells) or a strafe left or right (step 2, 100 frames, 3.1 cells), in turn. A run is
// kept only if the whole segment stays 0.3 cells clear of every wall (the player's radius is 0.25)
// and out of every exit cell. Angels frozen, level 9's sentries held and harmless (they move on the
// 60 Hz clock, so a faster build would meet them elsewhere).
//
// AGAINST TEACHING TO THE TEST (Goodhart): the paths are split in two, A and B, alternately. Tune on
// A if you must; B is held out. The verdict needs BOTH halves steadier, and it also counts paths
// (how many got steadier, how many worse), so one path with a huge swing can't carry it. Never
// re-pick the seed or the paths to make a change look better; if the paths must change, re-score
// both sides. And the owner judges by eye in the end: this says where to look, not what is right.
//
// WHAT IS COUNTED, per path, with frames.mjs (the displayed screen after every rendered frame):
// returns -- a cell that changes and comes back within 8 frames (frames.mjs's) -- split into WALL
// cells (any code but the seam glyphs) and SEAM cells (the 16 panel-line glyphs from seamC0); and
// seam jumps (frames.mjs's: a line holding still, then moving 2+ columns) and seam reversals (a line
// moving back the way it came, which on a straight path it never should: an oscillation).
// THE BUMP CHECK: a path whose last 10 frames are identical on either side stood still (a wall, an
// angel); it is reported and left out of the totals.
import { spawn, execFileSync } from 'child_process';
import { readFileSync, mkdtempSync, existsSync, symlinkSync, rmSync } from 'fs';
import { tmpdir } from 'os'; import { join } from 'path';
import { fileURLToPath } from 'url';
import { buildRig } from './rig.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const REV = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--'))) ?? 'main';
const PER = +opt('--per', 12), JOBS = +opt('--jobs', 3);
const lv = await import(new URL('../src/levels.mjs', import.meta.url).href);

// ---- the paths ----
const SEED = 0x1e57;   // fixed: see AGAINST TEACHING TO THE TEST
const rng = (s => () => { s = (s * 1103515245 + 12345) >>> 0; return s / 2 ** 32; })(SEED);
const hx = v => Math.round(v * 256).toString(16).padStart(4, '0');
const MOVES = [{ move: 'fwd', step: 3, bench: 80, turn: 0 }, { move: 'left', step: 2, bench: 100, turn: -64 },
  { move: 'right', step: 2, bench: 100, turn: 64 }];
const PATHS = [];
for (const id of lv.SHIP_LEVEL_IDS) {
  const M = lv.mapOf(id), rows = Array.isArray(M) ? M : String(M).split('\n');
  const H = rows.length, W = rows[0].length;
  const wall = (x, y) => y < 0 || y >= H || x < 0 || x >= W || rows[y][x] === '#';
  const exits = new Set((lv.exitsOf(id) ?? []).map(([x, y]) => `${Math.floor(x)},${Math.floor(y)}`));
  // clear: no wall cell within 0.3 of (x, y), and not in an exit cell
  const clear = (x, y) => {
    if (exits.has(`${Math.floor(x)},${Math.floor(y)}`)) return false;
    for (let cy = Math.floor(y - 1); cy <= Math.floor(y + 1); cy++) for (let cx = Math.floor(x - 1); cx <= Math.floor(x + 1); cx++) {
      if (!wall(cx, cy)) continue;
      const dx = Math.max(cx - x, 0, x - cx - 1), dy = Math.max(cy - y, 0, y - cy - 1);
      if (Math.hypot(dx, dy) < 0.3) return false;
    }
    return true;
  };
  let got = 0, tries = 0;
  while (got < PER && tries++ < 20000) {
    // in pairs: paths 2k (half A) and 2k+1 (half B) make the same move, so each half has the same mix
    const mv = MOVES[(got >> 1) % MOVES.length];
    const x = Math.round((1 + rng() * (W - 2)) * 16) / 16, y = Math.round((1 + rng() * (H - 2)) * 16) / 16;
    // half the headings near an axis (within 4 of a cardinal direction): play mostly runs along
    // corridors, and a level of one-cell corridors (8) has almost no clear run at a random heading
    const pa = (rng() < 0.5 ? Math.floor(rng() * 256) : (Math.floor(rng() * 4) * 64 + Math.floor(rng() * 9) - 4 + 256) % 256), a = (pa + mv.turn) / 256 * 2 * Math.PI;   // y grows south; pa 0 east, $40 south
    const len = mv.bench * mv.step * 4 / 256;
    let ok = true;
    for (let t = 0; t <= len + 0.05 && ok; t += 1 / 16) ok = clear(x + t * Math.cos(a), y + t * Math.sin(a));
    if (!ok) continue;
    const set = `level=${id} mode=walkf${mv.move === 'fwd' ? '' : ' move=' + mv.move} step=${mv.step} bench=${mv.bench} ` +
      `px=${hx(x)} py=${hx(y)} pa=${pa.toString(16).padStart(2, '0')} angfreeze=1${id === 9 ? ' svfreeze=1 noshock=1' : ''}`;
    PATHS.push({ id, set, half: got % 2 ? 'B' : 'A', move: mv.move });
    got++;
  }
  if (got < PER) { console.error(`level ${id}: only ${got} clear paths found`); }
}

// ---- the two rigs (as cycles.mjs: one after the other, never at once) ----
let base = process.env.BASE, neu = process.env.NEW, wt = null;
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim();
process.on('exit', () => { if (wt) { try { git('worktree', 'remove', '--force', wt); } catch {} } });
process.on('SIGINT', () => process.exit(130));
if (!base || !neu) {
  const sha = git('rev-parse', '--short', REV);
  wt = join(tmpdir(), `lest-shimmer-${sha}-${process.pid}`);
  git('worktree', 'prune');
  git('worktree', 'add', '-q', '--detach', wt, sha);
  if (!existsSync(join(wt, 'tools/node_modules'))) symlinkSync(join(ROOT, 'tools/node_modules'), join(wt, 'tools/node_modules'));
  const rig = (root, what) => {
    process.stderr.write(`building ${what}'s rig...\n`);
    try { return buildRig({}, root, 'build/shimmer-rig.d64'); }
    catch (e) { console.error(`${what} CANNOT BUILD THE TEST RIG: ${e.message}`); process.exit(2); }
  };
  base = rig(wt, `${REV} (${sha})`);
  neu = rig(ROOT, 'this tree');
  try { git('checkout', '-q', 'build/iray.asm'); } catch {}
}
// the seam glyphs' codes, from each build's own labels (a build from before seamC0, 2026-12-17, uses
// this tree's, which holds while the codes haven't moved: they last did in PR #8)
const seamOf = json => { const s = JSON.parse(readFileSync(json.replace(/\.json$/, '.syms.json'), 'utf8'));
  return s.seamC0 !== undefined ? [s.seamC0, s.seamCN] : null; };
const SNEW = seamOf(neu) ?? [200, 16], SBASE = seamOf(base) ?? SNEW;

// ---- run every path on both rigs, JOBS emulators at once ----
const out = mkdtempSync(join(tmpdir(), 'shimmer-'));
const runFrames = (rig, set, dir, seam0) => new Promise(res => {
  const ch = spawn(process.execPath, [join(ROOT, 'tools/frames.mjs'), set, '--out', dir, '--seam0', String(seam0)],
    { cwd: ROOT, env: { ...process.env, RIG: rig }, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = ''; ch.stderr.on('data', d => err += d);
  ch.on('close', code => res(code === 0 ? null : (err.trim().split('\n').pop() || `exit ${code}`)));
});
const score = (dir, [s0, sn]) => {
  const b = readFileSync(join(dir, 'frames.bin')), n = b.length / 1000;
  const seam = v => v >= s0 && v < s0 + sn;
  let wall = 0, sm = 0;
  for (let i = 0; i < 1000; i++) { let prev = -1, cur = b[i], len = 1;
    for (let k = 1; k < n; k++) { const v = b[k * 1000 + i]; if (v === cur) { len++; continue; }
      if (prev === v && len <= 8) { if (seam(v) || seam(cur)) sm++; else wall++; }
      prev = cur; cur = v; len = 1; } }
  const still = n > 10 && b.subarray((n - 10) * 1000).every((v, i) => v === b[(n - 10) * 1000 + (i % 1000)]);
  const rep = readFileSync(join(dir, 'report.txt'), 'utf8');
  const jumps = +(/^(\d+) seam jumps/m.exec(rep)?.[1] ?? NaN), osc = +(/(\d+) seam reversals/.exec(rep)?.[1] ?? NaN);
  return { wall, seam: sm, jumps, osc, still };
};
const jobs = [];
PATHS.forEach((p, i) => { for (const side of ['base', 'new']) jobs.push({ p, i, side }); });
let next = 0, done = 0;
const worker = async () => {
  while (next < jobs.length) {
    const j = jobs[next++], dir = join(out, `${j.side}-${j.i}`);
    const err = await runFrames(j.side === 'base' ? base : neu, j.p.set, dir, (j.side === 'base' ? SBASE : SNEW)[0]);
    j.p[j.side] = err ? { failed: err } : score(dir, j.side === 'base' ? SBASE : SNEW);
    rmSync(dir, { recursive: true, force: true });
    process.stderr.write(`  ${++done}/${jobs.length}\r`);
  }
};
await Promise.all([...Array(JOBS)].map(worker));
rmSync(out, { recursive: true, force: true });

// ---- the report ----
const sum = (ps, side, k) => ps.reduce((a, p) => a + p[side][k], 0);
const pc = (b, n) => b ? `${((n - b) / b * 100 >= 0 ? '+' : '')}${((n - b) / b * 100).toFixed(1)}%` : 'n/a';
const ok = PATHS.filter(p => !p.base.failed && !p.new.failed && !p.base.still && !p.new.still);
for (const p of PATHS.filter(p => !ok.includes(p)))
  console.log(`LEFT OUT  ${p.set}: ${p.base.failed ?? p.new.failed ?? 'stood still (a bump)'}`);
console.log(`shimmer: ${REV} -> this tree, ${ok.length} paths (${PATHS.length - ok.length} left out); returns within 8 frames, fewer is steadier\n`);
console.log('              wall edges                 panel lines               seam jumps      seam reversals');
const line = (lab, ps) => console.log(`${lab.padEnd(12)}  ${String(sum(ps, 'base', 'wall')).padStart(5)} -> ${String(sum(ps, 'new', 'wall')).padEnd(5)} ${pc(sum(ps, 'base', 'wall'), sum(ps, 'new', 'wall')).padStart(7)}` +
  `    ${String(sum(ps, 'base', 'seam')).padStart(5)} -> ${String(sum(ps, 'new', 'seam')).padEnd(5)} ${pc(sum(ps, 'base', 'seam'), sum(ps, 'new', 'seam')).padStart(7)}` +
  `    ${String(sum(ps, 'base', 'jumps')).padStart(5)} -> ${String(sum(ps, 'new', 'jumps')).padEnd(5)}` +
  `   ${String(sum(ps, 'base', 'osc')).padStart(5)} -> ${String(sum(ps, 'new', 'osc')).padEnd(5)} ${pc(sum(ps, 'base', 'osc'), sum(ps, 'new', 'osc')).padStart(7)}`);
for (const id of lv.SHIP_LEVEL_IDS) line(`level ${id}`, ok.filter(p => p.id === id));
console.log('');
for (const mv of ['fwd', 'left', 'right']) line(mv === 'fwd' ? 'walks' : `strafes ${mv}`, ok.filter(p => p.move === mv));
console.log('');
const A = ok.filter(p => p.half === 'A'), B = ok.filter(p => p.half === 'B');
line('half A', A); line('half B (held out)', B); line('ALL', ok);
// paths: how many got steadier or worse on wall edges, by more than 5% (smaller is the path's own noise)
const moved = k => { let better = 0, worse = 0;
  for (const p of ok) { const b = p.base[k], n = p.new[k]; if (n < b * 0.95) better++; else if (n > b * 1.05) worse++; }
  return [better, worse]; };
const [wb, ww] = moved('wall'), [sb, sw] = moved('seam');
console.log(`\npaths steadier / worse by 5%+:  wall edges ${wb} / ${ww}    panel lines ${sb} / ${sw}`);
const down = ps => sum(ps, 'new', 'wall') < sum(ps, 'base', 'wall');
const verdict = !ok.length ? 'NO VERDICT: no path ran'
  : down(A) && down(B) && wb > ww ? 'WALL EDGES STEADIER: both halves, and more paths steadier than worse'
  : !down(A) && !down(B) && ww > wb ? 'WALL EDGES LESS STEADY: both halves, and more paths worse than steadier'
  : 'WALL EDGES MIXED: the halves or the path counts disagree -- no clear change';
console.log(verdict);
