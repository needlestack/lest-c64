#!/usr/bin/env node
// cycles.mjs [REV] -- is the working tree FASTER than REV (default main), by enough to merge?
//
//   node tools/cycles.mjs              # main -> this tree
//   node tools/cycles.mjs a279e17      # any revision with the test rig (2026-11-14 on)
//   BASE=build/a.json NEW=build/b.json node tools/cycles.mjs    # two rigs already built
//
// THE SPEED TEST FOR A MERGE (2026-12-17, the user). docs/MERGING.md says what is worth merging and
// why; this measures the speed half of it. fpsr's fps is a functionality check, not a speed measure:
// its runs move per 60th, so a faster build draws a different set of views, and its figures move by
// several per cent on noise alone (main -> PR #10: level 7's spin "+5.1%" was 0.9% of cycles, level
// 9's walk "-3.3%" was 0.0%). Here every workload is a FIXED one (spinf/walkf: a fixed step per
// rendered frame), so frame k is the same view in both builds, and frametime.mjs times each frame
// with VICE's stopwatch. Deterministic: a build against itself reads 0 to the cycle.
//
// WHAT IS MEASURED, PER WORKLOAD
//   work    the mean CPU cycles a frame needed (frametime's work: the frame's interval less its wait
//           in flipWait). IRQ time is in it; it is real time the renderer did not get.
//   fields  the mean raster frames (fields, 1/60 s) each picture stayed up: what the player sees.
//           Whole fields only, so it moves in steps; it is printed to show them, and the verdict is
//           taken on work, which has no steps.
//           With the pipeline (prep runs during the flip wait) a scene is a MIX of 1-, 2-, 3-field
//           pictures, not one rate, and the mix's mean moves with the cycles: fewer fields a frame
//           is the visible side of a cycle gain.
//
// THE WORKLOADS: each level 1-10 a spin and a walk, from fpsr's poses (its start, or the rig's own
// pose on levels 2 and 7), plus regress's two level-4 strafes.
//   spin   one whole turn: SPINF turns $0300 a rendered frame, so 86 frames is 360 degrees.
//   walk   forward at running speed (walkf's step 3 = 12/256 cell a frame) for fpsr's clear run,
//          CLEAR - 1/4 cell, and no further. Level 6 walks from its start facing south: fpsr runs it
//          backwards (walkb), which walkf does not do, and forward falls into an exit.
//   angels frozen (angfreeze) and level 9's sentries held (svfreeze): they move on the 60 Hz clock,
//          so a faster build would meet them in different places, and frames would differ for that.
// THE BUMP CHECK. A blocked player stands still and its frames come from the render cache, cheap
// for the wrong reason (fpsr's reason for its own). Each run records the player's position at its
// first and last frame (frametime's pos), and a walk or strafe that did not cover step*4/256 cells a
// frame is reported BUMPED and the run fails.
import { execFileSync } from 'child_process';
import { readFileSync, mkdtempSync, existsSync, symlinkSync, rmSync } from 'fs';
import { tmpdir } from 'os'; import { join } from 'path';
import { fileURLToPath } from 'url';
import { buildRig } from './rig.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const REV = process.argv[2] ?? 'main';

// ---- THE BAR (docs/MERGING.md; the user, 2026-12-17) ----
// The average saving over all workloads, the one-workload outlier that passes on its own, and the
// most any workload may slow down. Change them there and here together.
// The outlier counts only on a SLOW workload, one the base shows at SLOW_FIELDS fields a frame or
// more: that is where a player feels it (the user, 2026-12-17: "I'd take a 5% improvement on a bad
// part of the map"). At 3.2 fields a frame, 5% shows about one picture in six a field sooner; at 1.4,
// most pictures already take one field and 5% changes almost nothing.
const BAR_AVG = 5, BAR_OUTLIER = 5, BAR_SLOWER = 1;   // per cent of work cycles
const SLOW_FIELDS = 2.5;                               // base fields a frame

// fpsr.mjs's poses and clear runs (see the comments there: paced out in play, then measured).
const CLEAR = { 1: 3 * Math.SQRT2, 2: 6.75, 3: 4 * Math.SQRT2, 4: 5, 5: 2.95, 6: 3.15, 7: 7, 8: 5.25, 9: 4.25, 10: 5 };
const POSE = { 2: { px: '01ad', py: '09e5', pa: 'e0', paf: '80' }, 7: { px: '0b93', py: '0a80', pa: '7e', paf: 'c0' },
  6: { px: '0180', py: '0680', pa: '40' } };   // level 6's start, turned round (see above)
const EXTRA = { 9: 'svfreeze=1' };
const set = o => Object.entries(o).map(([k, v]) => `${k}=${v}`).join(' ');
const WORKLOADS = [];
for (let n = 1; n <= 10; n++) {
  const pose = { level: n, angfreeze: 1, ...(POSE[n] ?? {}) };
  const ex = EXTRA[n] ? ' ' + EXTRA[n] : '';
  WORKLOADS.push({ name: `${n} spin`, set: set({ ...pose, mode: 'spinf', bench: 86 }) + ex });
  const frames = Math.floor((CLEAR[n] - 0.25) * 256 / 12);
  WORKLOADS.push({ name: `${n} walk`, set: set({ ...pose, mode: 'walkf', bench: frames }) + ex, step: 3 });
}
WORKLOADS.push({ name: '4 strafe R', set: 'level=4 mode=walkf move=right step=2 bench=200 px=0380 py=0350 pa=00 angfreeze=1', step: 2 });
WORKLOADS.push({ name: '4 strafe L', set: 'level=4 mode=walkf move=left step=1 bench=200 px=0380 py=0680 pa=00 angfreeze=1', step: 1 });
// LEVEL 10 OPENED (2026-12-18): the owner's playthrough, recorded in VICE and replayed frame by frame.
// As the ball breaks pillars the room opens and the frames get slower: with these 12 gone (in the
// order he broke them) it ran 3.4-3.6 fields a frame, the slowest place in the game, where the plain
// level 10 workloads run 1.7 and 2.7. frametime's --open breaks them first, through the game's own
// break (see there), and the bench counts those frames too. The spin stands where his slowest frames
// were, looking east across the opened pillars; the walk runs east along row 5, clear of the corner
// exit at (7, 8), whose four cells are among the twelve (it is open, and walking near it falls).
const L10_OPEN = '9,3;7,7;6,7;5,14;7,8;4,7;1,5;6,8;3,7;1,6;3,8;12,10', L10_N = L10_OPEN.split(';').length;
WORKLOADS.push({ name: '10 open spin', set: `level=10 mode=spinf bench=${86 + L10_N} px=0233 py=05fd pa=0d angfreeze=1`, open: L10_OPEN });
WORKLOADS.push({ name: '10 open walk', set: `level=10 mode=walkf bench=${160 + L10_N} px=0180 py=0580 pa=00 angfreeze=1`, open: L10_OPEN, step: 3 });

// ---- the two rigs: BASE/NEW given, or REV built in its own worktree and this tree built here ----
// One after the other, never at once (parallel builds have hung).
let base = process.env.BASE, neu = process.env.NEW, wt = null;
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim();
const cleanup = () => { if (wt) { try { git('worktree', 'remove', '--force', wt); } catch {} } };
process.on('exit', cleanup);
process.on('SIGINT', () => process.exit(130));
if (!base || !neu) {
  const sha = git('rev-parse', '--short', REV);
  wt = join(tmpdir(), `lest-cycles-${sha}-${process.pid}`);
  git('worktree', 'prune');
  git('worktree', 'add', '-q', '--detach', wt, sha);
  if (!existsSync(join(wt, 'tools/node_modules'))) symlinkSync(join(ROOT, 'tools/node_modules'), join(wt, 'tools/node_modules'));
  const rig = (root, what) => {
    process.stderr.write(`building ${what}'s rig...\n`);
    try { return buildRig({}, root, 'build/cycles-rig.d64'); }
    catch (e) { console.error(`${what} CANNOT BUILD THE TEST RIG: ${e.message}`); process.exit(2); }
  };
  base = rig(wt, `${REV} (${sha})`);
  neu = rig(ROOT, 'this tree');
  // a build rewrites the tracked build/iray.asm (and a plain build the carts); the rig's go to
  // build/cycles-rig.*, but put iray.asm back as git has it
  try { git('checkout', '-q', 'build/iray.asm'); } catch {}
}

// ---- run every workload on both rigs ----
const out = mkdtempSync(join(tmpdir(), 'cycles-'));
const run = (rig, w, tag) => {
  const f = join(out, `${tag}-${w.name.replace(/\W+/g, '_')}.json`);
  try {
    execFileSync(process.execPath, [join(ROOT, 'tools/frametime.mjs'), w.set, '--out', f, ...(w.open ? ['--open', w.open] : [])],
      { cwd: ROOT, env: { ...process.env, RIG: rig }, stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (e) { return { failed: String(e.stderr ?? e.message).trim().split('\n').slice(-2).join(' | ') }; }
  const j = JSON.parse(readFileSync(f, 'utf8'));
  const fields = j.shownFrames.reduce((a, b) => a + b, 0) / j.shownFrames.length;
  let bumped = null;
  if (w.step) {
    const [[x0, y0], [x1, y1]] = j.pos, went = Math.hypot(x1 - x0, y1 - y0), want = j.n * w.step * 4 / 256;
    if (Math.abs(went - want) > w.step * 4 / 256) bumped = `went ${went.toFixed(2)} of ${want.toFixed(2)} cells`;
  }
  return { work: j.work.mean, fields, n: j.n, bumped, breaks: j.breaks ?? [] };
};
const pct = (b, n) => (b - n) / b * 100;   // + is faster
const rows = [];
let bad = 0;
for (const w of WORKLOADS) {
  process.stderr.write(`  ${w.name}...\r`);
  const b = run(base, w, 'base'), n = run(neu, w, 'new');
  if (b.failed || n.failed) { rows.push({ w, fail: b.failed ?? n.failed }); bad++; continue; }
  if (b.bumped || n.bumped) bad++;
  rows.push({ w, b, n, gain: pct(b.work, n.work) });
}

// ---- the table and the verdict ----
const f1 = x => (x >= 0 ? '+' : '') + x.toFixed(1) + '%';
const pad = (s, k) => String(s).padStart(k);
console.log(`cycles: ${process.env.BASE ? `${process.env.BASE} -> ${process.env.NEW}` : `${REV} -> this tree`} (${WORKLOADS.length} workloads, fixed steps; + is faster)\n`);
console.log(`workload       frames   base work    new work     gain    fields/frame`);
for (const r of rows) {
  if (r.fail) { console.log(`${r.w.name.padEnd(13)}  FAILED: ${r.fail}`); continue; }
  const bump = r.b.bumped || r.n.bumped ? `  *** BUMPED: ${r.b.bumped ?? r.n.bumped} ***` : '';
  console.log(`${r.w.name.padEnd(13)} ${pad(r.n.n, 6)} ${pad(r.b.work, 11)} ${pad(r.n.work, 11)} ${pad(f1(r.gain), 8)}    ` +
    `${r.b.fields.toFixed(2)} -> ${r.n.fields.toFixed(2)}${bump}`);
}
const ok = rows.filter(r => !r.fail);
const gains = ok.map(r => r.gain);
const avg = gains.reduce((a, b) => a + b, 0) / gains.length, best = Math.max(...gains), worst = Math.min(...gains);
const bestOf = ok[gains.indexOf(best)]?.w.name, worstOf = ok[gains.indexOf(worst)]?.w.name;
console.log(`\naverage ${f1(avg)}   best ${f1(best)} (${bestOf})   worst ${f1(worst)} (${worstOf})`);
// THE BREAK HITCH, apart from the verdict: each block the ball breaks costs one long frame (~10 fields
// on main, 2026-12-18), a skip in the view if the player is moving. Not a frame rate, so not in the
// average; a change that shortens it is an appearance change (docs/MERGING.md).
const brk = ok.filter(r => r.b.breaks?.length && r.n.breaks?.length);
if (brk.length) {
  const all = k => brk.flatMap(r => r[k].breaks), mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
  const bm = mean(all('b')), nm = mean(all('n')), R = 263 * 65;
  console.log(`block breaks: one frame each, base ${(bm / R).toFixed(2)} -> new ${(nm / R).toFixed(2)} fields (${f1(pct(bm, nm))}; ${all('b').length} breaks, not in the verdict)`);
}
const slowOk = ok.filter(r => r.b.fields >= SLOW_FIELDS);
const outR = slowOk.reduce((m, r) => !m || r.gain > m.gain ? r : m, null);
const passAvg = avg >= BAR_AVG, passOut = !!outR && outR.gain >= BAR_OUTLIER && avg >= 0, slow = worst < -BAR_SLOWER;
const verdict = bad ? 'NO VERDICT: a run failed or bumped (see above)'
  : slow ? `BELOW THE BAR: ${worstOf} is ${f1(worst)}, slower than the ${BAR_SLOWER}% allowed`
  : passAvg ? `CLEARS THE SPEED BAR: average ${f1(avg)} >= ${BAR_AVG}%`
  : passOut ? `CLEARS THE SPEED BAR as an outlier: ${outR.w.name} (${outR.b.fields.toFixed(2)} fields a frame) ${f1(outR.gain)} >= ${BAR_OUTLIER}%, average not negative`
  : `BELOW THE SPEED BAR: average ${f1(avg)} < ${BAR_AVG}% and no slow workload (${SLOW_FIELDS}+ fields a frame) >= ${BAR_OUTLIER}%` +
    `${outR ? ` (best of those: ${outR.w.name} ${f1(outR.gain)})` : ''} (see docs/MERGING.md)`;
console.log(verdict);
rmSync(out, { recursive: true, force: true });
process.exit(bad ? 1 : 0);
