#!/usr/bin/env node
// frametime.mjs -- how long each frame of a fixed workload TAKES, not just how many there are.
//
//   RIG=build/rig.json node tools/frametime.mjs "level=1 mode=walkf bench=300" [--out file.json] [--cmp other.json]
//   node tools/frametime.mjs "level=1 mode=walkf bench=300" --flags "ANGEL=0"     (builds its own rig)
//   RIG=... node tools/frametime.mjs "level=10 mode=spinf bench=98 ..." --open "9,3;7,7"   (cells broken first)
//
// Why: fps is a mean, and a mean hides the frame that stutters. A change that saves 50 cycles on
// most frames and adds 2,000 to the few near a corner can raise the fps and still make the game
// feel worse, because one late frame is what the player notices. So this reports the distribution:
// median, 95th and 98th percentile and the worst frame.
//
// How: three checkpoints per rendered frame, read with VICE's stopwatch (monitor stops do not
// advance it). In normal play the main loop waits in exactly ONE place, subFin's "jsr flipWait"
// (THE PIPELINE: everything before it renders into the back buffer, everything after draws into
// the one the last frame is leaving). So for frame k:
//   interval = mnext(k+1) - mnext(k)           the time between submitted frames: what you SEE,
//                                              quantised to whole raster frames by the flip
//   wait     = after the jsr - subFin entry    time spent waiting for the previous frame to go up
//   work     = interval - wait                 the CPU time the frame actually needed
// and, what the player actually sees, a fourth checkpoint at flShown in the top-of-frame IRQ, where
// each frame goes up: shown = flShown(k+1) - flShown(k), always whole raster frames. Its spread is
// the stutter -- 2,2,2,4,2 reads worse than 3,3,3,3 at a better mean.
// Falls, deaths and the like take fwait's constant-rate path instead; give a workload without
// fallnow and they are not in the record. IRQ time is counted in all three (it is real time).
import { writeFileSync, readFileSync, mkdtempSync } from 'fs';
import { tmpdir } from 'os'; import { join } from 'path';
import { freePort, launch, LAUNCH_FLAGS, textMonitor } from './vice.mjs';
import { mapOf } from '../src/levels.mjs';
import { buildRig, patchRig, rigFiles, parseSet } from './rig.mjs';

const args = process.argv.slice(2), SET = args[0] ?? '';
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const OUT = opt('--out', ''), CMP = opt('--cmp', ''), FLAGS = opt('--flags', ''), OPEN = opt('--open', '');
const params = parseSet(SET);
if (!params.bench) { console.error('needs a fixed workload: bench=n (with mode=spinf or mode=walkf)'); process.exit(1); }
if (params.fallnow) console.error('note: fallnow puts the fall in the record, which runs at fwait\'s fixed rate');
const RASTER = process.env.PAL === '1' ? 312 * 63 : 263 * 65;   // cycles per raster frame (see LAUNCH_FLAGS)
const PORT = await freePort();   // this run's own monitor port (see freePort)

let json = process.env.RIG;
if (!json) {
  try { json = buildRig(Object.fromEntries(FLAGS.split(/\s+/).filter(Boolean).map(a => a.split('=')))); }
  catch (e) { console.error(e.message); process.exit(1); }
}
const { syms: symPath } = rigFiles(json);
const SYMS = JSON.parse(readFileSync(symPath, 'utf8'));
const addrOf = n => { if (!(n in SYMS)) throw new Error(`no label ${n} in ${symPath}`); return SYMS[n]; };
const disk = join(mkdtempSync(join(tmpdir(), 'frametime-')), 'ft.d64');
try { patchRig(json, disk, params); } catch (e) { console.error(e.message); process.exit(1); }
const SHOWN = addrOf('flShown'), GO = addrOf('rgGo'), MNEXT = addrOf('mnext'), END = addrOf('benchEnd'), SUB = addrOf('subFin');
const AFTER = SUB + 3;   // subFin's first instruction is the jsr flipWait (no PROFILE in a rig)
launch([...LAUNCH_FLAGS, '-warp', '-remotemonitor', '-remotemonitoraddress', `ip4://127.0.0.1:${PORT}`,
  '-autostart', disk], { hardCapMs: 600000, label: 'frametime' });
const mon = await textMonitor(PORT), cmd = mon.cmd;
const PR = /\(C:\$([0-9a-f]{4})\) $/;
const pcOf = o => parseInt(PR.exec(o)[1], 16);
const sw = async () => +/Stopwatch:\s*(\d+)/.exec(await cmd('sw'))[1];
// to rgGo, frame 0 of play on the rig's level, with no limit on the stops on the way (the boot
// can take a varying number: see vprof's)
await cmd(`break ${GO.toString(16)}`);
await cmd(`break ${END.toString(16)}`);
for (;;) {
  const pc = pcOf(await cmd('x'));
  if (pc === GO) break;
  // the bench counts every rendered frame, the rig's boot level and fall included, so a short one
  // parks at benchEnd before play on the level begins -- and rgGo never comes
  // (only if the game is really parked there: during the boot other code -- the loader -- runs at
  // that address before the image is in, and stops there too)
  if (pc === END && (await mon.mem(END, 3)).join() === [0x4c, END & 255, END >> 8].join()) {
    console.error(`bench=${params.bench} ran out before play began on the level: give a longer bench (100 is enough)`); mon.close(); process.exit(1); }
}
await cmd('delete');
// ---- --open "x,y;x,y": blocks broken before the timing starts (level 10's breakable walls) ----
// (2026-12-18) Level 10 in play gets slower as the ball breaks its pillars: with a dozen gone it ran
// 3.4-3.6 fields a frame, the slowest place in the game, while its plain workloads run 1.7 and 2.7.
// So a workload can open cells first, through the game's OWN break: brPnd is the cell the ball broke
// this frame, and brGo (the level code, run from lxDot each frame) takes it out -- mapT, blkT, the runs
// rebuilt (brMk), the angel's fill redone -- exactly as a ball strike does. One cell a frame, from
// frame 0 of play, with the pose put back at each mnext so the workload starts where its set says;
// the bench must count these frames too (cycles.mjs adds them). Each break frame's interval is
// recorded apart (res.breaks): a break is one long frame, ~10 fields on main, which is a hitch and
// not a frame rate, so it is not mixed into the workload's figures.
// brPnd is level code, so it is not in the main build's labels: it is found by brGo's own bytes,
// "lda #$ff / sta mapT,y" with "sta brPnd" before it and "ldy brPnd" before that, and the run stops
// unless exactly one address answers.
const breaks = [];
if (OPEN) {
  const W = mapOf(+params.level)[0].length, MAPT = addrOf('mapT');
  const cells = OPEN.split(';').map(c => { const [x, y] = c.split(',').map(Number); return y * W + x; });
  const h = await cmd(`hunt 4000 ffff a9 ff 99 ${(MAPT & 255).toString(16).padStart(2, '0')} ${(MAPT >> 8).toString(16)}`);
  const found = new Set();
  for (const a of [...h.matchAll(/([0-9a-f]{4})/gi)].map(x => parseInt(x[1], 16))) {
    const b = await mon.mem(a - 20, 20);
    for (let i = 10; i + 2 < 20; i++) if (b[i] === 0x8d) { const t = b[i + 1] + 256 * b[i + 2];
      for (let j = 0; j + 2 < i; j++) if (b[j] === 0xac && b[j + 1] + 256 * b[j + 2] === t) found.add(t); }
  }
  if (found.size !== 1) { console.error(`--open: brGo's brPnd not found exactly once (${[...found].map(x => x.toString(16)).join(' ') || 'none'}): is this level ${params.level} with breakable walls?`); mon.close(); process.exit(1); }
  const BRPND = [...found][0], PXA = addrOf('px'), PAF = addrOf('paF');
  const pose = await mon.mem(PXA, 5), paf = await mon.mem(PAF, 1);
  const hx = v => v.toString(16);
  await cmd(`break ${hx(MNEXT)}`);
  let t0 = await sw();
  for (const c of cells) {
    await cmd(`> ${hx(BRPND)} ${hx(c)}`);
    if (pcOf(await cmd('x')) !== MNEXT) { console.error('--open: the break frame did not reach mnext'); mon.close(); process.exit(1); }
    const t = await sw(); breaks.push(t - t0);
    await cmd(`> ${hx(PXA)} ${pose.map(hx).join(' ')}`); await cmd(`> ${hx(PAF)} ${hx(paf[0])}`);
    if (!(await mon.mem(MAPT + c, 1))[0]) { console.error(`--open: cell ${c % W},${(c / W) | 0} is still a wall (not breakable, or the run ids ran out)`); mon.close(); process.exit(1); }
    t0 = await sw();
  }
  await cmd('delete');
}
// The player's position (px, py: 8.8 cells) at frame 0 and at benchEnd, for a caller to check that
// a walk went the distance it should -- a bump stops the player, and a standing player's frames come
// from the render cache, cheap for the wrong reason (cycles.mjs's bump check; 2026-12-17).
const PXY = addrOf('px'), PYY = addrOf('py');
const pos = async () => { const [a, b] = [await mon.mem(PXY, 2), await mon.mem(PYY, 2)]; return [(a[0] + 256 * a[1]) / 256, (b[0] + 256 * b[1]) / 256]; };
const pos0 = await pos();
for (const a of [MNEXT, SUB, AFTER, END, SHOWN]) await cmd(`break ${a.toString(16)}`);
const ev = [];                                            // [pc, stopwatch]
for (;;) {
  const pc = pcOf(await cmd('x'));
  ev.push([pc, await sw()]);
  if (pc === END) break;
}
const pos1 = await pos();
mon.close();

// frames: from one mnext to the next, with the subFin wait inside
const shownAt = ev.filter(([pc]) => pc === SHOWN).map(([, t]) => t);
const shown = shownAt.slice(1).map((t, k) => Math.round((t - shownAt[k]) / RASTER));
const frames = [];
let start = -1, wStart = -1, wait = 0;
for (const [pc, t] of ev) {
  if (pc === MNEXT || pc === END) {
    if (start >= 0) frames.push({ interval: t - start, wait, work: t - start - wait });
    start = t; wait = 0; wStart = -1;
  } else if (pc === SUB) wStart = t;
  else if (pc === AFTER && wStart >= 0) { wait += t - wStart; wStart = -1; }
}
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(p / 100 * s.length) - 1)]; };
const stats = xs => ({ p50: pct(xs, 50), p95: pct(xs, 95), p98: pct(xs, 98), max: Math.max(...xs), mean: Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) });
const res = { set: SET, rig: json, raster: RASTER, n: frames.length,
  work: stats(frames.map(f => f.work)), interval: stats(frames.map(f => f.interval)),
  shown: { ...stats(shown), hist: Object.fromEntries([...shown.reduce((m, r) => m.set(r, (m.get(r) || 0) + 1), new Map())].sort((a, b) => a[0] - b[0])) },
  pos: [pos0, pos1], frames, shownFrames: shown, breaks };
const fps = RASTER_HZ => (RASTER_HZ * shown.length / shown.reduce((a, b) => a + b, 0)).toFixed(2);
const fmt = s => `p50 ${s.p50}  p95 ${s.p95}  p98 ${s.p98}  max ${s.max}  (mean ${s.mean})`;
let rep = `${SET}${OPEN ? ` (opened first: ${OPEN})` : ''}: ${frames.length} frames\n  work     ${fmt(res.work)}\n  interval ${fmt(res.interval)}\n` +
  `  shown    raster frames each frame stayed up: p50 ${res.shown.p50}  p95 ${res.shown.p95}  p98 ${res.shown.p98}  max ${res.shown.max}` +
  `  (${fps(1022727 / RASTER)} fps)\n           ${Object.entries(res.shown.hist).map(([r, n]) => `${r}: ${n}`).join(', ')}\n` +
  (breaks.length ? `  breaks   ${breaks.length} block breaks before timing, each frame (raster frames): ${breaks.map(b => (b / RASTER).toFixed(2)).join(' ')}\n` : '');
if (CMP) {
  const o = JSON.parse(readFileSync(CMP, 'utf8'));
  const d = k => ['p50', 'p95', 'p98', 'max'].map(p => `${p} ${res[k][p] - o[k][p] >= 0 ? '+' : ''}${res[k][p] - o[k][p]}`).join('  ');
  rep += `  vs ${CMP}:\n    work     ${d('work')}\n    interval ${d('interval')}\n    shown    ${d('shown')}\n`;
}
if (OUT) writeFileSync(OUT, JSON.stringify(res));
console.log(rep.trimEnd());
process.exit(0);
