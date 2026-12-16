#!/usr/bin/env node
// tailbench.mjs BASE_RIG NEW_RIG [--out DIR] -- the HARD-VIEW benchmark: frame-time tails over the
// worst viewpoints the view scan found (tools/tail-poses.txt, 3 a level), base -> new.
//
//   node tools/tailbench.mjs ../base/build/rig.json build/rig.json
//
// fps and the walk/spin suites measure mostly easy frames; the frames a player notices are the slow
// ones, close to walls and corners (see poses.mjs). Each workload is a 100-frame spin through the
// worst angle at one such pose; the frames are pooled per level and over everything, and the table
// gives work (CPU cycles a frame needed) p50/p95/p98/max in kcycles and the most raster frames any
// one frame stayed up. Deterministic: one build against itself gives the same numbers to the cycle.
// About 5 minutes for both builds with --spin-only, 15 with the walks. To refresh the poses: poses.mjs, viewscan.mjs per level, tailpick.mjs.
import { readFileSync, mkdtempSync, mkdirSync, existsSync } from 'fs';
import { execFileSync } from 'child_process';
import { tmpdir } from 'os'; import { join } from 'path';
import { fileURLToPath } from 'url';
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const [BR, NR] = args;
if (!NR) { console.error('usage: tailbench.mjs BASE_RIG NEW_RIG [--out DIR] [--spin-only]'); process.exit(2); }
const WALKS = !args.includes('--spin-only');
const DIR = opt('--out', '') || mkdtempSync(join(tmpdir(), 'tailbench-'));
mkdirSync(DIR, { recursive: true });   // a named --out that did not exist failed every run, silently
const HERE = fileURLToPath(new URL('.', import.meta.url));
const lines = readFileSync(join(HERE, 'tail-poses.txt'), 'utf8').trim().split('\n').map(l => l.split('\t')[0]);
// Each pose is run twice over: the spin above, and WALKS from the same point -- a strafe left and a strafe
// right (walkf, move=, 3 ticks a rendered frame, 100 frames) facing the spin's worst angle, which is the
// spin's start plus its 15 frames of 3 (tailpick's 45). The hard views are 0.3 cells off a wall or in a
// corner, so the strafes run along the wall at the collision limit: the motion a player makes there
// (forward would only press into the wall). Their own table: translation terms, seams and boundary
// predictions, none of which a spin has.
const work = [];
lines.forEach((w, i) => {
  work.push({ w, kind: 'spin', id: String(i + 1) });
  if (!WALKS) return;
  const pa = ((parseInt(/pa=([0-9a-f]+)/.exec(w)[1], 16) + 45) & 255).toString(16).padStart(2, '0');
  for (const mv of ['left', 'right'])
    work.push({ w: w.replace('mode=spinf', 'mode=walkf').replace(/pa=[0-9a-f]+/, 'pa=' + pa) + ' move=' + mv, kind: 'walk', id: `w${i + 1}${mv[0]}` });
});
const pool = { spin: { base: {}, new: {} }, walk: { base: {}, new: {} } }, shown = { spin: { base: {}, new: {} }, walk: { base: {}, new: {} } };
// A pose counts only if BOTH sides recorded it: one side's failed run must not leave the two pools
// over different frames, where a percentile comparison reads as a speed change that isn't one.
let dropped = 0;
const STALL = 400000, cuts = [];   // 400k cycles is 23 raster frames: no render takes that long
work.forEach(({ w, kind, id }) => {
  const lvl = /level=(\d+)/.exec(w)[1];
  const files = [['base', BR], ['new', NR]].map(([s, rig]) => {
    const f = join(DIR, `${s}-${id}.json`);
    let why = '';   // a failed run's error line: with stdio ignored, a cause shared by every run was invisible
    for (let t = 0; t < 2 && !existsSync(f); t++)
      try { execFileSync(process.execPath, [join(HERE, 'frametime.mjs'), w, '--out', f], { env: { ...process.env, RIG: rig }, stdio: ['ignore', 'ignore', 'pipe'] }); }
      catch (e) { const ls = String(e.stderr ?? e.message).trim().split('\n'); why = ls.find(l => /error/i.test(l)) ?? ls.pop(); }
    if (!existsSync(f)) console.error(`${s}: no result for ${w}${why ? `\n    ${why}` : ''}`);
    return [s, f];
  });
  if (!files.every(([, f]) => existsSync(f))) { dropped++; return; }
  // A strafe along a wall can run into a hole or an exit, and the fall that follows (a level change: 2.8M
  // cycles, 165 raster frames, on level 4's third view going right) is not the renderer. The frames from a
  // stall on are cut -- at the same frame on both sides, so the pools stay over the same views.
  const rs = files.map(([s, f]) => [s, JSON.parse(readFileSync(f, 'utf8'))]);
  const cut = Math.min(...rs.map(([, r]) => { const i = r.frames.findIndex(x => x.work > STALL); return i < 0 ? Infinity : i; }));
  if (cut < Infinity) cuts.push(`${w}: a stall at frame ${cut} (a fall or level change), the frames from it dropped`);
  for (const [s, r] of rs) {
    (pool[kind][s][lvl] ??= []).push(...r.frames.slice(0, cut).map(x => x.work));
    (shown[kind][s][lvl] ??= []).push(...r.shownFrames.slice(0, cut === Infinity ? undefined : Math.max(0, cut - 1)));
  }
});
const q = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(p / 100 * s.length) - 1)]; };
const k = v => v === undefined ? '  -  ' : (v / 1000).toFixed(1).padStart(5);
const row = (name, a, b, sa, sb) => console.log(name.padEnd(6), [50, 95, 98, 100].map(n => `${k(a && q(a, n))}->${k(b && q(b, n))}`).join('  '),
  `   shown max ${sa ? Math.max(...sa) : '-'}->${sb ? Math.max(...sb) : '-'}`);
const report = (kind, title) => {
  const P = pool[kind], S = shown[kind];
  if (!Object.keys(P.base).length) return;
  console.log(title);
  console.log('level  p50            p95            p98            max');
  for (const l of Object.keys(P.base).sort((a, b) => a - b)) row(l, P.base[l], P.new[l], S.base[l], S.new[l]);
  row('all', Object.values(P.base).flat(), Object.values(P.new).flat(), Object.values(S.base).flat(), Object.values(S.new).flat());
};
report('spin', 'hard views, spun through the worst angle (tools/tail-poses.txt), work in kcycles, base -> new');
if (WALKS) console.log('');
report('walk', 'the same points, strafed left and right facing the worst angle, work in kcycles, base -> new');
for (const c of cuts) console.log('note: ' + c);
if (dropped) { console.log(`*** ${dropped} of ${work.length} workloads DROPPED from both sides (a run failed twice, above): the table is over the rest`); process.exitCode = 1; }
