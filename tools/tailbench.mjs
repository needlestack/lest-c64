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
// About 5 minutes for both builds. To refresh the poses: poses.mjs, viewscan.mjs per level, tailpick.mjs.
import { readFileSync, mkdtempSync, mkdirSync, existsSync } from 'fs';
import { execFileSync } from 'child_process';
import { tmpdir } from 'os'; import { join } from 'path';
import { fileURLToPath } from 'url';
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const [BR, NR] = args;
if (!NR) { console.error('usage: tailbench.mjs BASE_RIG NEW_RIG [--out DIR]'); process.exit(2); }
const DIR = opt('--out', '') || mkdtempSync(join(tmpdir(), 'tailbench-'));
mkdirSync(DIR, { recursive: true });   // a named --out that did not exist failed every run, silently
const HERE = fileURLToPath(new URL('.', import.meta.url));
const lines = readFileSync(join(HERE, 'tail-poses.txt'), 'utf8').trim().split('\n').map(l => l.split('\t')[0]);
const pool = { base: {}, new: {} }, shown = { base: {}, new: {} };
// A pose counts only if BOTH sides recorded it: one side's failed run must not leave the two pools
// over different frames, where a percentile comparison reads as a speed change that isn't one.
let dropped = 0;
lines.forEach((w, k) => {
  const lvl = /level=(\d+)/.exec(w)[1];
  const files = [['base', BR], ['new', NR]].map(([s, rig]) => {
    const f = join(DIR, `${s}-${k + 1}.json`);
    let why = '';   // a failed run's error line: with stdio ignored, a cause shared by every run was invisible
    for (let t = 0; t < 2 && !existsSync(f); t++)
      try { execFileSync(process.execPath, [join(HERE, 'frametime.mjs'), w, '--out', f], { env: { ...process.env, RIG: rig }, stdio: ['ignore', 'ignore', 'pipe'] }); }
      catch (e) { const ls = String(e.stderr ?? e.message).trim().split('\n'); why = ls.find(l => /error/i.test(l)) ?? ls.pop(); }
    if (!existsSync(f)) console.error(`${s}: no result for ${w}${why ? `\n    ${why}` : ''}`);
    return [s, f];
  });
  if (!files.every(([, f]) => existsSync(f))) { dropped++; return; }
  for (const [s, f] of files) {
    const r = JSON.parse(readFileSync(f, 'utf8'));
    (pool[s][lvl] ??= []).push(...r.frames.map(x => x.work));
    (shown[s][lvl] ??= []).push(...r.shownFrames);
  }
});
const q = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(p / 100 * s.length) - 1)]; };
const k = v => v === undefined ? '  -  ' : (v / 1000).toFixed(1).padStart(5);
const row = (name, a, b, sa, sb) => console.log(name.padEnd(6), [50, 95, 98, 100].map(n => `${k(a && q(a, n))}->${k(b && q(b, n))}`).join('  '),
  `   shown max ${sa ? Math.max(...sa) : '-'}->${sb ? Math.max(...sb) : '-'}`);
console.log('hard views (tools/tail-poses.txt), work in kcycles, base -> new');
console.log('level  p50            p95            p98            max');
for (const l of Object.keys(pool.base).sort((a, b) => a - b)) row(l, pool.base[l], pool.new[l], shown.base[l], shown.new[l]);
row('all', Object.values(pool.base).flat(), Object.values(pool.new).flat(), Object.values(shown.base).flat(), Object.values(shown.new).flat());
if (dropped) { console.log(`*** ${dropped} of ${lines.length} poses DROPPED from both sides (a run failed twice, above): the table is over the rest`); process.exitCode = 1; }
