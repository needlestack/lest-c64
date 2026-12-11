#!/usr/bin/env node
// viewscan.mjs LEVEL poses.json out.json -- every candidate pose of a level (poses.mjs), a full turn
// at each, timed frame by frame -- in ONE rig boot.
//
//   RIG=build/rig.json node tools/viewscan.mjs 4 build/poses.json build/vs-4.json
//
// At mnext the player is moved (px/py, $02-$05, written through the monitor), 4 frames let the run
// caches settle into the new view, then the 86 frames of a full turn (spinf turns pa:paF by $0300 a
// frame) are timed mnext to mnext with the stopwatch. ~90 frames a pose and one monitor stop each:
// all ten levels' ~1,800 poses take about 25 minutes, where a rig boot per pose would take hours.
// Records per pose the frame times and the angle (pa) at each frame; prints the level's tails and its
// five worst poses. tailpick.mjs turns the results into tailbench's workloads.
// A teleport is not quite the rig's own start (per-cell state may lag a frame); tailbench re-measures
// every pose it keeps with the rig's real pose parameters, so the benchmark itself does not depend on it.
import { readFileSync, writeFileSync, mkdtempSync } from 'fs';
import { tmpdir } from 'os'; import { join } from 'path';
import { portHeld, launch, LAUNCH_FLAGS, textMonitor } from './vice.mjs';
import { patchRig, rigFiles, parseSet } from './rig.mjs';
const [LV, PF, OUT] = process.argv.slice(2);
if (!OUT) { console.error('usage: viewscan.mjs LEVEL poses.json out.json (RIG=rig.json)'); process.exit(2); }
const poses = JSON.parse(readFileSync(PF, 'utf8'))[LV];
const json = process.env.RIG ?? 'build/rig.json';
const SYMS = JSON.parse(readFileSync(rigFiles(json).syms, 'utf8'));
const settle = 4, turn = 86;
// the bench must outlast every pose (the +100 covers the rig's boot level and fall, which it counts)
const set = `level=${LV} mode=spinf bench=${Math.min(65000, poses.length * (settle + turn + 1) + 100)} angfreeze=1 ` +
  `px=${poses[0].px} py=${poses[0].py}${LV === '9' ? ' svfreeze=1 noshock=1' : ''}`;
const disk = join(mkdtempSync(join(tmpdir(), 'vscan-')), 'vs.d64');
patchRig(json, disk, parseSet(set));
const held = portHeld(6510);
if (held) { console.error(`port 6510 is held by pid ${held}`); process.exit(2); }
launch([...LAUNCH_FLAGS, '-warp', '-remotemonitor', '-remotemonitoraddress', 'ip4://127.0.0.1:6510',
  '-autostart', disk], { hardCapMs: 3600000, label: 'viewscan' });
const m = await textMonitor(6510), cmd = m.cmd;
const pcOf = o => parseInt(/\(C:\$([0-9a-f]{4})\) $/.exec(o)[1], 16);
const sw = async () => +/Stopwatch:\s*(\d+)/.exec(await cmd('sw'))[1];
const rd = async a => parseInt(/:[0-9a-f]{4}\s+([0-9a-f]{2})/i.exec(await cmd(`m ${a.toString(16)} ${a.toString(16)}`))[1], 16);
await cmd(`break ${SYMS.rgGo.toString(16)}`);
for (;;) if (pcOf(await cmd('x')) === SYMS.rgGo) break;
await cmd('delete');
await cmd(`break ${SYMS.mnext.toString(16)}`);
await cmd(`break ${SYMS.benchEnd.toString(16)}`);
const res = [];
let ended = false;
for (const p of poses) {
  let o = await cmd('x'); if (pcOf(o) === SYMS.benchEnd) { ended = true; break; }
  const x = parseInt(p.px, 16), y = parseInt(p.py, 16);
  await cmd(`> 0002 ${(x & 255).toString(16)} ${(x >> 8).toString(16)} ${(y & 255).toString(16)} ${(y >> 8).toString(16)}`);
  for (let k = 0; k < settle; k++) await cmd('x');
  let t0 = await sw(); const ft = [], ang = [];
  for (let k = 0; k < turn; k++) {
    ang.push(await rd(SYMS.pa ?? 6));
    o = await cmd('x'); if (pcOf(o) === SYMS.benchEnd) { ended = true; break; }
    const t = await sw(); ft.push(t - t0); t0 = t;
  }
  if (ft.length) res.push({ ...p, ft, ang, max: Math.max(...ft) });
  if (ended) break;
}
m.close();
writeFileSync(OUT, JSON.stringify(res));
const all = res.flatMap(r => r.ft).sort((a, b) => a - b), q = f => all[Math.min(all.length - 1, Math.floor(f * all.length))];
console.log(`level ${LV}: ${res.length}/${poses.length} poses, ${all.length} frames; p50 ${q(.5)} p95 ${q(.95)} p98 ${q(.98)} max ${all.at(-1)}`);
for (const r of [...res].sort((a, b) => b.max - a.max).slice(0, 5))
  console.log(`  ${r.kind.padEnd(6)} px=${r.px} py=${r.py}  worst ${r.max} at pa=${r.ang[r.ft.indexOf(r.max)].toString(16)}`);
process.exit(0);
