#!/usr/bin/env node
// tailpick.mjs DIR [N] > tools/tail-poses.txt -- from viewscan's DIR/vs-<level>.json, the N worst poses
// of each level (default 3, each in a different cell) as tailbench workloads: a spin starting 15
// frames before the worst angle (spinf turns pa by 3 a frame) for 100 frames, which is also enough
// bench for the rig to reach its level (a shorter one runs out in the fall). A tab and the frame the
// scan measured follow each line.
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
const [DIR, NN = '3'] = process.argv.slice(2);
if (!DIR) { console.error('usage: tailpick.mjs DIR [N]'); process.exit(2); }
for (let l = 1; l <= 10; l++) {
  const f = join(DIR, `vs-${l}.json`); if (!existsSync(f)) continue;
  const rs = JSON.parse(readFileSync(f, 'utf8')).sort((a, b) => b.max - a.max);
  const cells = new Set(); let n = 0;
  for (const r of rs) {
    const cell = `${parseInt(r.px, 16) >> 8},${parseInt(r.py, 16) >> 8}`;
    if (cells.has(cell)) continue; cells.add(cell);
    const pa = (r.ang[r.ft.indexOf(r.max)] - 45 + 256) & 255;   // 15 frames of 3
    console.log(`level=${l} mode=spinf bench=100 angfreeze=1 px=${r.px} py=${r.py} pa=${pa.toString(16).padStart(2, '0')}` +
      `${l === 9 ? ' svfreeze=1 noshock=1' : ''}\t${r.max}`);
    if (++n >= +NN) break;
  }
}
