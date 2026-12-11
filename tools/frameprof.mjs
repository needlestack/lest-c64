#!/usr/bin/env node
// frameprof.mjs "<rig set>" FRAME [TOP] -- VICE's profile of ONE frame: the main loop's iteration
// from mnext to mnext, frame FRAME counted from rgGo as frametime.mjs counts them.
//
//   RIG=build/rig.json node tools/frameprof.mjs "level=4 mode=spinf bench=100 angfreeze=1 px=044d py=0a80 pa=b6" 5
//
// For the frame a frametime/tailbench run says is slow: which routines its cycles went to. vprof
// profiles a whole window, where one bad frame is lost among the easy ones. TOP (default 40) rows of
// VICE's flat profile, by self cycles, routines named from the rig's symbols.
import { readFileSync, writeFileSync, mkdtempSync } from 'fs';
import { tmpdir } from 'os'; import { join } from 'path';
import { portHeld, launch, LAUNCH_FLAGS, textMonitor } from './vice.mjs';
import { patchRig, rigFiles, parseSet } from './rig.mjs';
const [SET, FR, TOP = '40'] = process.argv.slice(2);
if (FR === undefined) { console.error('usage: frameprof.mjs "<rig set>" FRAME [TOP] (RIG=rig.json)'); process.exit(2); }
const json = process.env.RIG ?? 'build/rig.json';
const SYMS = JSON.parse(readFileSync(rigFiles(json).syms, 'utf8'));
const tmp = mkdtempSync(join(tmpdir(), 'fprof-'));
const disk = join(tmp, 'fp.d64'), lbl = join(tmp, 'l.lbl');
patchRig(json, disk, parseSet(SET));
writeFileSync(lbl, Object.entries(SYMS).filter(([n, a]) => typeof a === 'number' && /^[A-Za-z_]\w*$/.test(n))
  .map(([n, a]) => `al C:${a.toString(16).padStart(4, '0')} .${n}`).join('\n') + '\n');
const held = portHeld(6510);
if (held) { console.error(`port 6510 is held by pid ${held}`); process.exit(2); }
launch([...LAUNCH_FLAGS, '-warp', '-remotemonitor', '-remotemonitoraddress', 'ip4://127.0.0.1:6510',
  '-moncommands', lbl, '-autostart', disk], { hardCapMs: 300000, label: 'frameprof' });
const m = await textMonitor(6510), cmd = m.cmd;
const pc = o => parseInt(/\(C:\$([0-9a-f]{4})\) $/.exec(o)[1], 16);
await cmd(`break ${SYMS.rgGo.toString(16)}`);
await cmd(`break ${SYMS.benchEnd.toString(16)}`);
for (;;) {
  const p = pc(await cmd('x'));
  if (p === SYMS.rgGo) break;
  // (only if the game is really parked there: during the boot other code -- the loader -- runs at
  // that address before the image is in, and stops there too)
  const E = SYMS.benchEnd;
  if (p === E && (await m.mem(E, 3)).join() === [0x4c, E & 255, E >> 8].join()) {
    console.error('the bench ran out before play began on the level: give a longer bench (100 is enough)'); m.close(); process.exit(1); }
}
await cmd('delete');
await cmd(`break ${SYMS.mnext.toString(16)}`);
for (let k = 0; k <= +FR; k++) await cmd('x');          // now at the mnext that starts frame FR
await cmd('prof on');
await cmd('x');                                           // ...to the one that ends it
await cmd('prof off');
console.log((await cmd(`prof flat ${TOP}`)).replace(/\(C:\$[0-9a-f]{4}\) $/, ''));
// COUNT=a,b,c: how many times each routine was entered in the frame (marchCol = rays cast,
// pivOne = boundary hints predicted, pivPush = spans pushed, ...)
for (const n of (process.env.COUNT ?? '').split(',').filter(Boolean)) {
  const d = await cmd(`prof disass .${n}`);
  console.log(`${n.padEnd(10)} entered ${/Entered\s+([\d,]+)/.exec(d)?.[1] ?? '0'} times`);
}
// DIS=a,b: VICE's per-instruction listing of those routines over the frame (cycles and times each
// instruction ran), for which branch went which way
for (const n of (process.env.DIS ?? '').split(',').filter(Boolean))
  console.log(`==== .${n}\n${(await cmd(`prof disass .${n}`)).replace(/\(C:\$[0-9a-f]{4}\) $/, '')}`);
m.close();
process.exit(0);
