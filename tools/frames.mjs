// frames.mjs -- the DISPLAYED screen after every rendered frame of a fixed workload, and how much
// of it OSCILLATES.
//
//   node tools/frames.mjs "level=1 mode=walkf bench=300" --out dir [--cmp otherdir]
//   RIG=build/rig.json node tools/frames.mjs "..." --out dir     a rig already built (no build at all)
//   node tools/frames.mjs "..." --flags "ANGEL=0" --out dir      build flags for the rig it builds
//
// Why: a change that moves a seam or an edge by one column is fine as a STEP and bad as a
// SHIMMER -- a cell that goes A, B, A on three consecutive frames while the player moves steadily
// one way. Stills cannot tell the two apart; a frame-by-frame record can. With a fixed workload
// (spinf/walkf + bench) frame k is the same view in every build, so two builds' counts compare.
//
// ON THE TEST RIG (2026-11-14). The workload is a rig PARAMETER SET (tools/rig.mjs: level, mode,
// bench, fallnow, angfreeze ...), not build flags: one rig build (TESTRIG=1 D64=build/rig.d64, or the
// json RIG= names), and each run is a patched copy of its disk. It used to be a whole build per
// workload (BOOTLVL=n WALKF=1 BENCHF=300 ...), ~2 minutes each for the ten-level game. The rig boots
// level 1 like the game and reaches any other level by a real fall, so recording starts at rgGo --
// the first frame of play on the level, frame 0 of the workload (bench and fallnow count from there
// too) -- and the frames of level 1, the drop and the landing before it are not part of the record.
//
// How: a breakpoint at the buffer flip -- `flShown` in the top-of-frame IRQ since THE PIPELINE
// (2026-11-24: the main loop no longer waits for the flip, so `mnext` comes BEFORE it and recorded
// the frame before), or `mnext`, the instruction after the main loop's own flip, in a build from
// before it. There the buffer just drawn is the one on display, and baseHi already names the OTHER
// one (the next to be drawn). Each stop
// saves the displayed buffer's 1000 visible bytes; the run ends at benchEnd (bench).
// Output: dir/frames.bin (n x 1000 bytes) and a report of A-B-A flips per frame and per cell.
// --cmp: also report flips present in this run and not in the other (same frames, cell by cell).
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, existsSync, unlinkSync, copyFileSync } from 'fs';
import { tmpdir } from 'os'; import { join } from 'path';
import { ROOT, freePort, launch, LAUNCH_FLAGS, textMonitor } from './vice.mjs';
import { buildRig, patchRig, rigFiles, parseSet } from './rig.mjs';

const args = process.argv.slice(2), SET = args[0] ?? '';
const opt = (k, d) => { const i = args.indexOf(k); return i < 0 ? d : args[i + 1]; };
const OUT = opt('--out', ''), CMP = opt('--cmp', ''), FLAGS = opt('--flags', '');
if (!OUT) { console.error('--out dir is required'); process.exit(1); }
// The old command lines were build flags; say so rather than read BOOTLVL=1 as a rig key and fail oddly.
if (/(?:^|\s)[A-Z][A-Z0-9]*=/.test(SET)) {
  console.error(`frames.mjs takes a RIG parameter set now (2026-11-14), e.g. "level=1 mode=walkf bench=300"; ` +
    `build flags go in --flags. Got: ${SET}`); process.exit(2);
}
const params = parseSet(SET);
if (!params.bench) { console.error('needs a fixed workload: bench=n (with mode=spinf or mode=walkf)'); process.exit(1); }
mkdirSync(OUT, { recursive: true });
const PORT = await freePort();   // this run's own monitor port (see freePort)

// ---- the rig: RIG=<json>, or build one here (never lest-c64.d64: someone may be playing it) ----
let json = process.env.RIG;
if (!json) {
  try { json = buildRig(Object.fromEntries(FLAGS.split(/\s+/).filter(Boolean).map(a => a.split('=')))); }
  catch (e) { console.error(e.message); process.exit(1); }
}
const { syms: symPath } = rigFiles(json);
const SYMS = JSON.parse(readFileSync(symPath, 'utf8'));
const addrOf = n => { if (!(n in SYMS)) throw new Error(`no label ${n} in ${symPath}`); return SYMS[n]; };
const tmp = mkdtempSync(join(tmpdir(), 'frames-'));
const disk = join(tmp, 'frames.d64');
try { patchRig(json, disk, params); } catch (e) { console.error(e.message); process.exit(1); }
copyFileSync(disk, join(OUT, 'frames.d64'));   // the exact disk recorded, to watch or rerun
const PIPE = 'flShown' in SYMS;                         // a build with THE PIPELINE (see How, above)
const MNEXT = PIPE ? SYMS.flShown : addrOf('mnext'), END = addrOf('benchEnd'), BASEHI = addrOf('baseHi'), GO = addrOf('rgGo');
// launch() owns the emulator's lifetime: its whole process group dies on exit, Ctrl-C, an error, or the cap.
// (No build inside the cap any more: 240 s is the run alone, which takes well under a minute.)
launch([...LAUNCH_FLAGS, '-warp', '-remotemonitor', '-remotemonitoraddress', `ip4://127.0.0.1:${PORT}`,
  '-autostart', disk], { hardCapMs: 240000, label: 'frames' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const mon = await textMonitor(PORT), cmd = mon.cmd;
const PR = /\(C:\$([0-9a-f]{4})\) $/;
// (VICE's text monitor sends nothing on connect: the first prompt arrives with the first reply)
// First to rgGo, frame 0 of play on the rig's level; only then the per-frame stops.
await cmd(`break ${GO.toString(16)}`);
for (;;) { const o = await cmd('x'); if (parseInt(PR.exec(o)[1], 16) === GO) break; }
await cmd('delete');                                    // (no argument: every checkpoint)
await cmd(`break ${MNEXT.toString(16)}`);
await cmd(`break ${END.toString(16)}`);
const frames = [];
let lastFlip = false;
const tmpf = join(tmp, 'scr.bin');
for (;;) {
  const o = await cmd('x');                             // run to the next stop
  const pc = parseInt(PR.exec(o)[1], 16);
  if (pc === END) {
    // THE PIPELINE: benchEnd comes right after the last frame is SUBMITTED, before the IRQ puts it up
    // (the old loop reached benchEnd after its flip). Run on to that flip and record it too, so both
    // kinds of build record the same frames.
    if (!PIPE || lastFlip) break;
    // ...but only if one IS waiting: a fall or death frame (mvs) waits for its own flip, so a bench
    // that ends on one has nothing left to go up, and a breakpoint would wait for ever
    const q = await cmd(`m ${SYMS.flipReq.toString(16)} ${SYMS.flipReq.toString(16)}`);
    if (parseInt(/:[0-9a-f]{4}\s+([0-9a-f]{2})/i.exec(q)[1], 16) === 0) break;
    lastFlip = true; await cmd('delete'); await cmd(`break ${MNEXT.toString(16)}`); continue; }
  if (pc !== MNEXT) continue;
  const m = await cmd(`m ${BASEHI.toString(16)} ${BASEHI.toString(16)}`);
  const hi = parseInt(/:[0-9a-f]{4}\s+([0-9a-f]{2})/i.exec(m)[1], 16);
  const shown = (hi === 0xe0 ? 0xe400 : 0xe000);       // baseHi = next to DRAW; the other is on screen
  try { unlinkSync(tmpf); } catch {}
  await cmd(`bsave "${tmpf}" 0 ${shown.toString(16)} ${(shown + 999).toString(16)}`);
  for (let k = 0; k < 50 && !existsSync(tmpf); k++) await sleep(20);
  frames.push(readFileSync(tmpf));
  if (lastFlip) break;
}
mon.close();
writeFileSync(join(OUT, 'frames.bin'), Buffer.concat(frames));

// ---- A-B-A: a cell that changes and changes straight back ----
const aba = fr => { const hits = [];
  for (let k = 1; k + 1 < fr.length; k++) for (let i = 0; i < 1000; i++)
    if (fr[k][i] !== fr[k - 1][i] && fr[k + 1][i] === fr[k - 1][i]) hits.push([k, i]);
  return hits; };
const load = d => { const b = readFileSync(join(d, 'frames.bin')), n = b.length / 1000;
  return [...Array(n)].map((_, k) => b.subarray(k * 1000, k * 1000 + 1000)); };
// ---- RETURNS (2026-12-15): X, then Y for 1-8 frames, then X again ----
// A-B-A counts only a one-frame excursion. A wall edge that wobbles while the player moves steadily
// often holds the wrong row for a few frames before it comes back -- the user: "it isn't always per
// frame, sometimes it's every few frames, but still reads as flickering edge". So count every run of
// a cell that is bracketed by the same code on both sides, by how long it lasted. A steady change
// (an edge sliding one way) never comes back, so it is not counted. RET_W is the longest run counted.
const RET_W = 8;
const returns = fr => { const by = [0, 0, 0];   // run length 1, 2-3, 4-8
  for (let i = 0; i < 1000; i++) {
    let prev = -1, cur = fr[0][i], len = 1;
    for (let k = 1; k < fr.length; k++) {
      const v = fr[k][i];
      if (v === cur) { len++; continue; }
      if (prev === v && len <= RET_W) by[len === 1 ? 0 : len <= 3 ? 1 : 2]++;
      prev = cur; cur = v; len = 1;
    }
  }
  return by; };
const retLine = by => `${by[0] + by[1] + by[2]} returns within ${RET_W} frames (held 1: ${by[0]}, 2-3: ${by[1]}, 4-${RET_W}: ${by[2]})`;
// ---- SEAM STEPS (2026-12-17): how evenly the panel lines move ----
// Returns miss a line that moves the right way but unevenly: held still, then two columns at once.
// The user saw it strafing slowly on level 4 (PR #9's SEAMLOG as sent), and it reads as jumpy while
// every return count stayed the same. So: on every text row, each seam's column (its cell * 4 + its
// sub-column, (code - seamC0) & 3) against the nearest seam on that row the frame before, within 4
// columns. A move of 2+ right after the line HELD STILL is a JUMP: that's the look. A move of 2+ by a
// line that was already moving is fast motion (walking forward, lines near the screen's edge), and
// counted apart -- a more accurate seam path can raise that one honestly. A seam that appears or
// vanishes has no partner and is not counted. Needs the build's seamC0/seamCN labels (from 2026-12-17),
// or --seam0 N (seamCN 16) for an older build.
const S0 = opt('--seam0', null) !== null ? +opt('--seam0') : SYMS.seamC0, SN = SYMS.seamCN ?? 16;
const seamSteps = fr => { if (S0 === undefined) return null; const h = { jump: 0, fast: 0, osc: 0, moves: 0 };
  const pos = f => [...Array(25)].map((_, r) => { const xs = [];
    for (let c = 0; c < 40; c++) { const v = f[r * 40 + c]; if (v >= S0 && v < S0 + SN) xs.push(c * 4 + ((v - S0) & 3)); }
    return xs; });
  // per row: column -> { d: the move that brought the line there (0 = it held), dir: its last nonzero direction }
  let prev = pos(fr[0]), came = [...Array(25)].map(() => new Map());
  for (let k = 1; k < fr.length; k++) { const now = pos(fr[k]), next = [...Array(25)].map(() => new Map());
    for (let r = 0; r < 25; r++) for (const x of now[r]) {
      let p = null; for (const q of prev[r]) if (Math.abs(q - x) <= 4 && (p === null || Math.abs(q - x) < Math.abs(p - x))) p = q;
      if (p === null) continue;
      const d = Math.abs(x - p), sx = Math.sign(x - p), was = came[r].get(p);
      h.moves++; next[r].set(x, { d, dir: sx || (was?.dir ?? 0) });
      if (d >= 2 && was) { if (was.d === 0) h.jump++; else h.fast++; }
      // OSCILLATION (2026-12-17): a line that moves back the way it came. On a straight walk, strafe or
      // turn every panel line's bearing changes one way only, so ANY reversal is the rendering's, and
      // it reads worse than a jump (the user): the line wobbles in place.
      if (sx && was?.dir && sx !== was.dir) h.osc++; }
    prev = now; came = next; }
  return h; };
const seamLine = h => h ? `${h.jump} seam jumps of 2+ columns after holding still (${h.fast} more by lines already moving; ${h.moves} seam moves); ${h.osc} seam reversals` : 'seam steps: n/a (no seamC0 label: pass --seam0)';
const mine = aba(frames), myRet = returns(frames);
const changed = frames.slice(1).reduce((n, f, k) => n + f.reduce((m, v, i) => m + (v !== frames[k][i]), 0), 0);
let rep = `${SET}${FLAGS ? `  [rig flags: ${FLAGS}]` : ''}\n${frames.length} displayed frames; ${changed} cell changes; ${mine.length} A-B-A flips\n${retLine(myRet)}\n${seamLine(seamSteps(frames))}\n`;
if (CMP) {
  const other = load(CMP), theirs = new Set(aba(other).map(([k, i]) => `${k}:${i}`));
  const only = mine.filter(([k, i]) => !theirs.has(`${k}:${i}`));
  const mineS = new Set(mine.map(([k, i]) => `${k}:${i}`));
  const gone = [...theirs].filter(s => !mineS.has(s)).length;
  const sameN = Math.min(other.length, frames.length);
  let diffFrames = 0; for (let k = 0; k < sameN; k++) if (Buffer.compare(other[k], frames[k])) diffFrames++;
  rep += `vs ${CMP}: ${retLine(returns(other))} there\n`;
  rep += `vs ${CMP}: ${seamLine(seamSteps(other))} there\n`;
  rep += `vs ${CMP}: ${theirs.size} flips there; ${only.length} flips ONLY here, ${gone} only there; ` +
         `${diffFrames} of ${sameN} frames differ\n`;
  for (const [k, i] of only.slice(0, 20)) rep += `  frame ${k} row ${Math.floor(i / 40)} col ${i % 40}: ` +
    `${frames[k - 1][i]} -> ${frames[k][i]} -> ${frames[k + 1][i]}\n`;
}
writeFileSync(join(OUT, 'report.txt'), rep);
console.log(rep);
process.exit(0);
