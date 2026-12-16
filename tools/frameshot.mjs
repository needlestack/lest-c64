#!/usr/bin/env node
// frameshot.mjs "<rig set>" OUTDIR K[,K...] -- the DISPLAYED screen after rendered frames K (counted from rgGo, as
// frames.mjs counts them) as PNGs, OUTDIR/f<K>.png: 320x192 (the 24-row window), drawn from memory (screen, colour RAM, BOTH charsets, the split line and the two
// background colours read at the stop), not from VICE's canvas -- a screenshot grabbed at a breakpoint shows whatever raster
// line the canvas reached, and two runs of one frame differed. RIG=<rig json>. Also OUTDIR/f<K>.json: the raw bytes.
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, existsSync, unlinkSync } from 'fs';
import { tmpdir } from 'os'; import { join } from 'path';
import { freePort, launch, LAUNCH_FLAGS, textMonitor } from './vice.mjs';
import { patchRig, rigFiles, parseSet } from './rig.mjs';
import { png } from '../src/png.mjs';
const [SET, OUT, KS] = process.argv.slice(2);
if (!KS) { console.error('usage: frameshot.mjs "<rig set>" OUTDIR K[,K...]  (RIG=rig.json)'); process.exit(2); }
const want = new Set(KS.split(',').map(Number)), last = Math.max(...want);
const json = process.env.RIG ?? 'build/rig.json';
const SYMS = JSON.parse(readFileSync(rigFiles(json).syms, 'utf8'));
mkdirSync(OUT, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'fshot-')), disk = join(tmp, 'fs.d64');
patchRig(json, disk, parseSet(SET));
const PORT = await freePort();
launch([...LAUNCH_FLAGS, '-warp', '-remotemonitor', '-remotemonitoraddress', `ip4://127.0.0.1:${PORT}`, '-autostart', disk],
  { hardCapMs: 240000, label: 'frameshot' });
const mon = await textMonitor(PORT), cmd = mon.cmd, PR = /\(C:\$([0-9a-f]{4})\) $/;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hex = a => a.toString(16);
const byte = async a => parseInt(/:[0-9a-f]{4}\s+([0-9a-f]{2})/i.exec(await cmd(`m ${hex(a)} ${hex(a)}`))[1], 16);
const block = async (a, n) => { const f = join(tmp, 'blk.bin'); try { unlinkSync(f); } catch {}
  await cmd(`bsave "${f.split(String.fromCharCode(92)).join('/')}" 0 ${hex(a)} ${hex(a + n - 1)}`);
  for (let t = 0; t < 100 && !existsSync(f); t++) await sleep(20);
  return readFileSync(f); };
const PAL = ['000000', 'ffffff', '813338', '75cec8', '8e3c97', '56ac4d', '2e2c9b', 'edf171',
             '8e5029', '553800', 'c46c71', '4a4a4a', '7b7b7b', 'a9ff9f', '706deb', 'b2b2b2']
  .map(h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)));
await cmd(`break ${SYMS.rgGo.toString(16)}`);
for (;;) { const o = await cmd('x'); if (parseInt(PR.exec(o)[1], 16) === SYMS.rgGo) break; }
await cmd('delete');
await cmd(`break ${('flShown' in SYMS ? SYMS.flShown : SYMS.mnext).toString(16)}`);
for (let k = 0; k <= last; k++) {
  await cmd('x');
  if (!want.has(k)) continue;
  const hi = await byte(SYMS.baseHi), scr = hi === 0xe0 ? 0xe400 : 0xe000;   // baseHi = next to draw; the other is up
  // THE SCREEN IS TWO CHARSETS: the top-of-frame IRQ selects charset A and the ceiling colour, the split IRQ (at the line
  // irqCmp compares against, 150 unless a drop moved it) selects charset B -- every glyph flipped, for the mirrored half
  // below the horizon -- and the ground colour. Their immediates are the live values.
  const [d016, dd00, d022, d023] = [await byte(0xd016), await byte(0xdd00), await byte(0xd022), await byte(0xd023)];
  const sl = await byte(SYMS.irqCmp + 1), bgA = await byte(SYMS.irqB0 + 1) & 15, bgB = await byte(SYMS.irqB1 + 1) & 15;
  const cbA = await byte(SYMS.irqC0 + 1), cbB = await byte(SYMS.irqC1 + 1);
  const bank = (3 - (dd00 & 3)) * 0x4000, chrA = bank + ((cbA >> 1) & 7) * 0x800, chrB = bank + ((cbB >> 1) & 7) * 0x800;
  const S = await block(scr, 1000), C = await block(0xd800, 1000), CHA = await block(chrA, 2048), CHB = await block(chrB, 2048);
  // 24-row screen, YSCROLL 3: text row 0 starts at raster line 51, and lines 55..246 are shown, so pixel rows 4..195.
  const W = 320, H = 192, rgb = new Uint8Array(W * H * 3), mcm = !!(d016 & 16), splitY = sl - 51;
  for (let cy = 0; cy < 25; cy++) for (let cx = 0; cx < 40; cx++) {
    const code = S[cy * 40 + cx], col = C[cy * 40 + cx] & 15, mc = mcm && col >= 8;
    for (let r = 0; r < 8; r++) { const y = cy * 8 + r - 4; if (y < 0 || y >= H) continue;
      const low = cy * 8 + r >= splitY, CH = low ? CHB : CHA, bg = low ? bgB : bgA, b = CH[code * 8 + r];
      for (let p = 0; p < 8; p++) {
        let c;
        if (mc) c = [bg, d022 & 15, d023 & 15, col & 7][(b >> (6 - (p & ~1))) & 3];
        else c = (b >> (7 - p)) & 1 ? col : bg;
        const o = (y * W + cx * 8 + p) * 3, q = PAL[c]; rgb[o] = q[0]; rgb[o + 1] = q[1]; rgb[o + 2] = q[2]; } } }
  writeFileSync(join(OUT, `f${k}.png`), png(W, H, rgb));
  writeFileSync(join(OUT, `f${k}.json`), JSON.stringify({ k, scr: hex(scr), split: sl, bgA, bgB, chrA: hex(chrA), chrB: hex(chrB), d016, d022, d023, screen: [...S] }));
  console.log(`f${k}.png  screen ${hex(scr)} split line ${sl} charsets ${hex(chrA)}/${hex(chrB)} bg ${bgA}/${bgB} mcm=${mcm}`);
}
mon.close(); process.exit(0);
