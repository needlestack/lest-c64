# Testing LEST

These are THE tests. A change is checked with the tool below that answers its question, run the
way it says, and the result is reported as that tool printed it. Nothing else counts as a test:
not a workload made up for the occasion, not fps timed from the host, not a single-level build, not
"it looked fine". Each of those has produced a wrong answer at least once. The tools exist because
the obvious way to check something was misleading.

Thirteen questions, thirteen tools:

| question | tool | when |
|---|---|---|
| Does every level still play -- and does the ending still work? | `node tools/fpsr.mjs "" suite` (levels 1-10, then `endcheck.mjs`) | every change that reaches the engine |
| Is it FASTER, by enough to merge? | `node tools/cycles.mjs [REV]` (24 fixed workloads, cycles a frame, and the verdict against docs/MERGING.md's bar) | every change offered for speed |
| Are wall edges and panel lines STEADIER, over many paths, not one? | `node tools/shimmer.mjs [REV]` (120 seeded walks and strafes from the maps, split into a tuning half and a held-out half) | any change offered for how it looks while moving |
| Is the picture RIGHT -- walls and panel lines where the exact geometry puts them? | `RIG=... node tools/truth.mjs [--out DIR]` (2,000 fixed random views of level 1, each scored against an exact raycast, ~1 minute) | any change to how walls or seams are drawn; run it on the base too and compare |
| The ending alone: the end quote's hold and skip, the tree's clock, the restart, from disk and cart, NTSC and PAL | `node tools/endcheck.mjs` (the suite's last step) | a change to the ending, when the levels need no re-run |
| Does it still DRAW the same as before? | `tools/regress.sh [REV]` (REV must have the rig: 2026-11-14 on) | changes that move bytes but must not change the game: layout, space savings, rewrites |
| Are the shipped bytes unchanged? | `tools/ship.sh save`, then `tools/ship.sh` | cleanups that must emit the identical program |
| Did this routine get faster or slower, by how many cycles? | `tools/vprof.mjs "level=n mode=spinf bench=N" --until benchEnd` (a rig parameter set) | optimisation A/B, below fpsr's 1-frame resolution |
| Does the ray search (subdivision, pivot prediction) cast fewer rays, per kind of motion? | `node tools/pivlab.mjs "" "FLAG=x"` | any change to where rays are cast |
| Did the SLOW frames get slower -- the ones near walls and corners that a player feels? | `node tools/tailbench.mjs BASE_RIG NEW_RIG` (3 hard views a level, `tools/tail-poses.txt`, each spun and strafed) | renderer speed changes, beside fpsr: a mean can rise while the worst frames get worse |
| Do edges SHIMMER more -- flip a row and come back while the player moves? | `RIG=... node tools/frames.mjs "level=4 mode=walkf move=right step=2 bench=200 px=0380 py=0350 pa=00 angfreeze=1" --out DIR [--cmp OTHERDIR]` (its "returns" line; regress prints it whenever frames differ) | any change that alters the picture on purpose: heights, rounding, glyph choice |
| Do panel lines move EVENLY, or hold and then jump? | `RIG=... node tools/frames.mjs "level=4 mode=walkf move=left step=1 bench=200 px=0380 py=0680 pa=00 angfreeze=1" --out DIR` (its "seam jumps" line; regress prints `seams:` whenever frames differ) | any change to where seams are placed or held |
| Where did one slow frame's cycles go? | `RIG=... node tools/frameprof.mjs "<rig set>" FRAME` | after frametime/tailbench names a slow frame |

## The ending: `endcheck.mjs`

`node tools/endcheck.mjs` (2026-11-16) builds one test disk and cartridge (`ENDTEST=1`: level 1's exit
is the last hole, `FALLNOW=64` falls through it, `ENDAUTO=120` presses fire 2 s after the flute's clock runs out) to
`build/zz-end.*`, and runs it four times: disk and cart, NTSC and PAL. The disk runs time the end
quote's hold (6 s on both machines); the cart runs check its skip (a press held from the start skips
nothing, a fresh one does; the cart's hold is 11 s). Every run counts the tree's ticks through the
whole dissolve (1 a frame on NTSC, 1.2 on PAL), checks that no frame is lost and no gust starts
during it, that the first gust comes 5 s after it and the flute's clock runs out 8 s after it (2026-11-19), that
THE SWAY (src/end-warp.mjs, 2026-11-30) loses no frame while that gust crosses -- ticks against the
stopwatch, with the canopy's updates a second printed beside it -- then follows REBOOT to the game's
entry with the PAL flag intact. It waits for the game's `endGo` before setting any breakpoint on IEND
or ITRE: they load over memory the game runs code in, and until 2026-11-30 a breakpoint on one of
their addresses was now and then hit by the game first ("the hold is 255 s" on a disk run). And the
stop at `endGo` must itself be the game's: during the boot the loader runs code at whatever address it
likes, endGo's now and then, which gave "IEND read palF = 255" in most runs on 2026-12-14 (found by
tfisher98). A stop there counts only when the bytes at `endGo` are the ones this build emitted (read
from `build/iray.prg`); 50 stops without them fails the run. (Until 2026-11-16 gusts ran during the dissolve, and one at its
full-speed end overran frames: 2-8 of 387 lost on NTSC, 0-16 of 322 on PAL. The gusts now wait.) About 20-40 s; exit 1 on any failure.

## 1. Functionality and fps: `fpsr.mjs suite`

```
node tools/fpsr.mjs "" suite          # the game as shipped
node tools/fpsr.mjs "FLAG=x" suite    # the same with a build flag on every level
```

**From the cartridge** (2026-11-15): `CART=1 node tools/fpsr.mjs "" suite` runs every segment from the
rig's `.crt` instead of its `.d64` (the build writes both; `rig.json` carries each field's offsets in
both). Every level then arrives through the cart loader with the game's interrupts live, so this is
the cartridge's regression test. On 2026-11-15 its 18 figures were identical to the same rig's disk
suite, in 45 s against the disk's 74.

For each of levels 1-10, from one fixed pose (the level's start, or the rig's own pose for levels 2
and 7), and then the ending (`endcheck.mjs`, below, with the suite's flags):

- **spin**: turn through every cast angle, standing still.
- **walk**: a shuttle run. Run as far as the pose clears without meeting a wall, come straight back,
  and repeat for about 5 s. Level 6 runs backwards, because its forward run falls into an exit.
  Level 10 (2026-11-16) runs 5 cells forward from its start and back: its interesting parts (the big
  angel, the ball lightning, the final exit) are interactive, so its segments check that the level
  and its code load and run, and how fast it renders.

The build times the window itself (`MOVEAT`/`MOVEFOR`/`MOVELEGS`), so boot is excluded and a run
repeats exactly. It exits 1 on a level that fails to build or boot, or a walk that BUMPS. That makes
it the functionality check too: run it after every engine change. It takes ONE build and 18 emulator
runs, about 100 s (2026-11-15: 97 s, the build 5 s of it, its sub-builds out of `build/.cache/`; a
source edit makes that build ~25 s. 2026-11-14, before the cache: 173 s, the build 95 s of it).

**The sub-build cache (2026-11-15).** A build's 26 sub-builds (the other levels' tables, the wall
variants) are cached in `build/.cache/`, keyed on the bytes of src/, data/, art/, music/, krill/,
the build's environment, node and `magick -version`, so a cached dump is the one a fresh sub-build
would make; misses run in parallel. `NOSUBCACHE=1` bypasses it (not `NOCACHE`: that is the renderer's
run-cache poison). Clearing the directory is always safe.

**One build: the test rig (2026-11-14).** Every segment used to be a build of its own (the level,
pose, mover and window were all build flags), so the suite was 18 builds of the ten-level game,
about an hour. Now fpsr builds `TESTRIG=1 D64=build/rig.d64` once: the game with the test drivers
compiled in, reading their settings from a parameter block in IMG (`rgBlk`, 18 fields in 23 bytes since
stage 2, in four short data runs: the frames/regress/vprof settings joined fpsr's). The build
writes `build/rig.json` beside the disk (each parameter's byte offsets IN THE .d64 FILE, from IMG's
sector chain, and its default) and `build/rig.syms.json` (its own labels). Each segment is then a
copy of the disk patched by `tools/rig.mjs`, run by `probe.mjs` with `PROBESYMS=build/rig.syms.json`,
which builds nothing. The rig never touches `lest-c64.d64`.

- **Levels are entered by a real fall.** The rig boots like the game, into level 1; for another
  level it does what the `L`+digit select does (exit 0 now leads there, and the player stands on
  it), so `fallChk` runs the real transition. The pose lands with the level (`rgLand`, at the head
  of `lvlStart`), and `MOVEAT` counts from the first frame of play after the landing, not from boot.
- **The idle is the default:** level 1, standing still. `node tools/rig.mjs build/rig.json out.d64
  level=8 mode=walk at=60 for=85 legs=4 inset=21 px=0180 py=0580 pa=00 noshock=1` writes any
  workload's disk by hand (`mode` is idle, spin, walk or walkb -- timed -- or spinf, walkf: a fixed
  step per rendered frame). Stage 2 added `bench`, `fallnow`, `fallhold`, `angfreeze`, `svfreeze`,
  `angat`, `die` and `dietest` (the keys are listed at the head of rig.mjs).
- `RIG=build/rig.json node tools/fpsr.mjs "" suite` reuses a rig already built: 20 runs, about 4 s each (then the ending, which builds its own test disk).
- Flags in the first argument go into the rig build, so `fpsr.mjs "ANGEL=0" suite` still works. The
  compile-time movers and test switches (`SPIN`, `WALK`, `MOVEAT`, `PX`, `BENCHF`,
  `FALLNOW`, `ANGFREEZE`, `DIETEST`...) are refused with `TESTRIG`: they are the block's.
- **Where the rig's code lives** is a measured answer: readKeys goes (the rig plays no keys) and
  maStep and spinStep take its place in the code stream; rgPre, rgLand and the data are `@FLOAT`
  runs. Other placements shifted the pinned hot loops by up to 211 bytes of padding and no level
  slot fit (see "TESTRIG's drivers, IN readKeys' PLACE" in build-iray.mjs). With it, the stage-1 rig
  had 170 bytes spendable and its slot at $6200. Stage 2 (2026-11-14) adds no byte to the code stream (each
  hook replaces an instruction of its size: `jsr rgFrm`, `jsr rgAng`, `jsr rgFall`, rgIter's tail);
  its code is `@FLOAT` runs of 16 bytes or less, which fill the 16-byte page tails no other run fits
  (`RG_SPLIT`), maStep's record moved to low RAM, and lvKey's dead keys half is not emitted. The slot
  is now where the shipping build's is, at $6500 (the build log's `ILV1 ...@$6500`, 2026-11-15), with
  0 bytes spendable in the image's holes and 46 B of arena edge left over (shipping: 246 and 73).
- **Before the rig, levels 2 and 7 did not run from their poses.** From the switch to `BOOTLVL`
  builds (2026-11-14) a build's `PX` moved its `LVL`'s start, and `BOOTLVL` left `LVL` at 1, so the
  rig poses (fpsr's `POSE`) moved level 1's start, and levels 2 and 7 ran from their own -- and bumped.
  `LEVELSTART=1` runs every level from its own start, to compare with those suites.

**No bumps, asserted directly (2026-10-11).** The build counts every blocked move inside the window,
and the `blocked` column must read 0. Any count is BUMPED, even a glancing slide that loses no
distance. The two older signs stay as cross-checks: the first leg stopping short, and the shuttle
not ending where it should, within two frames of running. The counter's first run found two grazes
the end-point check had passed for days: level 7's run slid along the south wall (14 blocked), and
level 2's last frame touched (2 blocked). Both poses were fixed (see `CLEAR` and `POSE` in fpsr.mjs).

**Levels 2, 5 and 9 run inset legs.** Level 9's start is 0.4 cells off the west wall and level 2's
rig pose 0.11 off the south wall, so a return leg that overshot the start clipped them (found
2026-10-15 with a store watch on `maS+20`, the bump counter: `probe.mjs ... --until "maGo>=1" --watch
<maS+20>,<maS+20>` stops on the blocked move and reads the pose).
**Level 5:** Its start has a quarter cell behind it, and a tick-timed leg can
overshoot by a frame, about 0.23 cells at 11 fps. So every leg after the first runs 21 ticks (one
cell) short: 3.75 out, then 2.77 back and forth, ending a cell out from the start (`INSET`, and
`MOVEINSET` in the build).

Reading it:

- fps is a whole number of frames over ~5 s, so its resolution is the `+-1 frame` column, about
  1-2%. Smaller than that is noise. Use vprof for it.
- **Not a speed measure (2026-12-17).** Its runs move per 60th, so a faster build draws different
  views, and the figures move by several per cent on that alone: main -> PR #10 read level 7's spin
  +5.1% and level 9's walk -3.3%, where the cycles were +0.9% and 0.0%. Speed is `cycles.mjs`'s
  (section 7); this suite is the functionality check.
- Compare against the previous suite run on the commit you started from, not against memory. The
  last recorded results are at the end of this file. Update them when a change moves them on
  purpose.
- One level: `node tools/fpsr.mjs "" level n [spin|walk]`. To watch a walk at real speed:
  `DISK=build/x.d64 node tools/fpsr.mjs "" level n walk` writes that segment's patched disk.
- **An occasional `BUILD OR RUN FAILED`.** Twice in three suites (2026-10-11) one walk failed and
  passed when rerun alone; the rig now prints probe's reason after the message. On 2026-10-15 EVERY
  level failed this way: VICE had been upgraded and `tools/vice.mjs`/`tools/probe.mjs` named the old
  install's path. So: if every level fails, check the VICE path first; if one does, read the reason.

## 2. Draws the same: `regress.sh`

```
tools/regress.sh            # the working tree against HEAD
tools/regress.sh 8a9f6dc    # ...or against any revision THAT HAS THE RIG (2026-11-14 on)
```

Builds REV in its own git worktree (never `git stash`, which breaks this tree) and runs the same
fixed workloads on both sides. **On the test rig (2026-11-14):** each side builds ONE rig
(`TESTRIG=1 D64=build/regress-rig.d64`, REV's in its worktree and this tree's here, the two builds
at once), and every workload is a patched copy of its own side's rig disk (`tools/rig.mjs`), run by
this tree's tools. It used to be a build per workload per side, 24 builds of the ten-level game.
So REV must be a revision with the rig: an older one cannot build `TESTRIG=1`, and regress stops
with `REV ... CANNOT BUILD THE TEST RIG` (exit 2) rather than comparing something else. For a
baseline from before the rig, use regress.sh's own previous version (git history).

**Frames compare CHARACTER CODES, not pixels.** A change to the charset itself -- a regenerated
codebook, glyphs added, removed or renumbered -- shows as DIFFERS on nearly every frame even when the
game draws correctly. Regress is the wrong tool for those: judge them with the before/after cell
pictures (`tools/cellviews.mjs`) and the stills. (Against revisions from before 3801b77 the readout
glyphs shifted every code by 20; every revision with the rig is after that, so it no longer
arises.) Each workload's output folders are cleared before it runs, so a
missing result cannot hide behind an old one.

Each workload is a rig parameter set (see `tools/rig.mjs` for every key). A level other than 1 is
entered by a real fall from level 1, and **frame 0 is the first frame of play on it** (`rgGo`):
`bench` and `fallnow` count from there, so frame k means what it meant in a `BOOTLVL` build.

- **Frames**: `frames.mjs` records the displayed screen after every rendered frame of a mover
  that steps a fixed amount per rendered frame (`mode=walkf`), from frame 0 to `bench`, and
  `framecmp.mjs` compares the runs. Seven workloads:
  - a level-1 walk (`level=1 mode=walkf bench=300`)
  - levels 1→2 with two forced falls (`fallnow=128`): the drop, the level load, and level 2
  - the hub, level 4
  - falls out of level 4 (4→5→4) and out of level 8 (8→9): their wall mark and orb shadow are
    level code that restores the shared charset and orb ladder on the way out (`lxBye`), and no
    other workload leaves either level
  - a door (2026-12-15): level 8's wall 0 toggled every 8 frames (`wallat=0,8`, a rig parameter
    added for this) while spinning in front of it, so it collapses at many angles: `wallSink` and
    `wsBeh`'s casts of what stands behind it. No other workload opens a door, so PR #6's change to
    those casts was invisible to regress. `angfreeze=1`: the open door re-routes the angel, which
    otherwise corners the player around frame 145. (A profile of this run shows a root context
    `fce2`: no code runs there -- a breakpoint never fires -- it is VICE's profiler naming.)
  - a strafe (2026-12-15), the **shimmer** test: level 4's room facing east, where the walls ahead
    stand at several depths, stepping sideways from the north wall to the south (`mode=walkf
    move=right step=2 bench=200 px=0380 py=0350 pa=00 angfreeze=1`, 6.2 cells). See below.
- **Stills**: a patched rig disk run to a fixed cycle count (`vicerun.mjs -limitcycles -exitscreenshot`),
  compared pixel for pixel:
  - levels 5, 6, 7, 8 and 9 at their starts (`angfreeze=1`; level 9 with `svfreeze=1`: its sentries
    glide and spark on the 60Hz clock, so a still is only comparable with them held)
  - a fall parked mid-drop (`level=1 fallnow=2 fallhold=12`)
  - the death picture (`dietest=1 mode=spinf`: already cornered, then spin to face the angel)

`frameshot.mjs "<rig set>" DIR K[,K...]` (RIG=rig.json) draws the displayed screen after rendered frames K as PNGs, from the
screen, colour RAM, BOTH charsets (A above the raster split, B -- every glyph flipped -- below it) and the two background
colours read at the stop, cropped to the 24-row window VIC shows (320x192). Not a VICE screenshot: one grabbed at a
breakpoint shows whatever raster line the canvas reached, and two runs of one frame differed. Sprites are not drawn.

`framecmp` reports IDENTICAL, or IN ORDER. IN ORDER means every frame the reference drew appears,
in the same order, in the new run. That is the pass for a build that got faster: the movers repeat
exactly per rendered frame, but a fall and the death scene run on the raster clock, so a faster
build can show them in a different number of frames. A reference frame that is wrong or missing
in the new run fails. A frame the new run draws EXTRA is not checked at all: IN ORDER cannot tell a
legitimate in-between frame of a faster fall from a corrupt one (the outside review, 2026-11-16,
inserted a garbage frame and it passed). So IN ORDER is a weaker pass than IDENTICAL; for the changes
regress is for, which should not alter timing, expect IDENTICAL and look into an IN ORDER. It takes 2 builds and 28 emulator runs, about 5 minutes (2026-11-14,
the tree against itself: 272 s, the two rig builds at once about half of it).

**Shimmer (2026-12-15).** A change that alters the picture on purpose can make every single frame
as good or better and still look worse in motion: edges that flip a row and come back. No still and
no frame comparison shows that. PR #7's height lookup had a smaller mean height error and a smaller
worst error, and the user saw edges flicker while strafing on level 4: about 8 flips on one wall in
v1.0.1, about 20 with it. So:
- `frames.mjs` counts **returns**: a cell that changes and comes back to its old code within 8
  frames, binned by how long the excursion lasted (1, 2-3, 4-8 frames). A-B-A counts only the
  one-frame case, and the user: "it isn't always per frame, sometimes it's every few frames, but
  still reads as flickering edge". A steady change (an edge sliding one way) never returns.
- The strafe workload is built for it: strafing parallel to a wall keeps its distance, so ideally
  nothing on it changes at all.
- When a workload's frames differ, regress prints `shimmer: base -> new returns`, flagged `MORE`
  when it rose. On the strafe, main 797 (416 of them one frame), the height lookup 1024 (590).
- The strafe is the rig's walkf with its own operands patched (`step`, `move`: see walkFrm in
  build-iray.mjs and rig.mjs), so it costs the rig no code. A base REV from before 2026-12-15 has no
  `move` field, so that workload FAILS against it.
- **Seam steps (2026-12-17).** Returns miss a line that moves the right way but unevenly. PR #9's
  seams (SEAMLOG, tfisher98) held still and then jumped two columns on a slow strafe left from level
  4's start, and the user saw it as jumpy while every return count was unchanged. `frames.mjs` now
  also follows each seam on every text row from frame to frame (its column: cell * 4 + sub-column) and
  counts the moves of 2+ columns that come right after the line held still: "N seam jumps of 2+
  columns after holding still". A 2+ move by a line that was already moving is fast motion (walking
  forward, near the screen's edges) and is printed apart: a more accurate seam path can raise that one
  honestly. A move back the way the line came is counted as a reversal ("N seam reversals"): on a straight path a line should never reverse, and the user rates these worse than jumps (2026-12-17). Regress has the strafe as a workload and prints `seams: base -> new jumps`. On it: main 46,
  PR #9 as sent 199, as merged 55; level 4's walk 110, 173, 44. The count needs the build's
  `seamC0`/`seamCN` labels; for an older build pass `--seam0 N` (regress does it with this build's
  codes, and says so).
- The wobble that is left (the strafe's 797) shipped in v1.0. A fix that computes heights from each
  wall's plane took it to 221, but cost +3-6% on turns and +10% on the strafe. The user shelved it:
  see the `plane-heights` branch and its `docs/PLANE-HEIGHTS.md`, which also lists what else was tried.

It never writes `lest-c64.d64`. Until 2026-11-14 its last step was a plain build "to leave the tree
as a plain build leaves it", which overwrote the disk the user plays.

**Rig vs the old per-build way (2026-11-14, on one tree).** Every workload was run both ways: the
five frames workloads, IDENTICAL for levels 1 and 4 (all 300/400 frames); level 8's fall run
differs in frame 0 only (20 cells in two panel-line columns, glyph codes one apart), because a
BOOTLVL build drew frame 0 with no previous frame and the rig after the landing's renders of the
same view: `SEAMHYST` holds a panel line where it was last frame. Frames 1-199 are identical. Six of
the seven stills are the SAME; level 8's differs only in its INKS (the same lines, the tube dark):
the flicker's random sequence steps once per tick from boot, and the rig reaches level 8 later, by a
fall, so at 100M cycles the tube is in another phase. Two rigs reach it at the same time, so
rig-vs-rig compares.

Why each workload is there:

- **The level-1 walk is not enough on its own.** On 2026-10-10 it passed a zero-page change that
  broke the fall: `omEn`'s masked loop at a drop reaches four bytes no instruction names.
- **Falls and the death scene run on the raster clock.** Compare them as IN ORDER, or as stills of
  a scene that holds (a parked fall, the picture). Never a timed screenshot of a moving scene: it
  lands on a different frame every run.
- **Forced falls never start on frame 0.** `fallnow=n` falls on frames n-1, 2n-1, ... Until
  2026-10-10 it fell on frame 0, when nothing had been rendered: the drop snapshotted whatever the
  boot loader had left on screen, which varies with load timing, so the falls workload drew a
  different stray column on every run. It also used the per-frame tables (`cstepT`, `seamT`)
  before `rayAll` had ever cleared them. Real play can't fall before its first frame, so only the
  test was affected. `fallnow=1` (every frame) still includes frame 0, which is why the parked
  fall uses `fallnow=2`. (Off level 1, rig.mjs wants `fallnow` of 4 or more: level 1's frames 0 and
  1 come before the rig's level.) A forced fall always takes exit 0 (`hlv` is 0 whenever one can
  fire), and stops after sixteen.

## 3. Byte-identical: `ship.sh`

```
tools/ship.sh save     # before the change
tools/ship.sh          # after: IDENTICAL or DIFFERS (the one shipping disk; never writes lest-c64.d64)
```

For deletions of code no shipping build emits, and flag folds. They must leave the disk (and,
since 2026-11-15, the cartridge the build writes beside it)
IDENTICAL, and when they do, that is the whole proof. No emulator run is needed.

## 4. Cycles: `vprof.mjs`

```
node tools/vprof.mjs "level=1 mode=spinf bench=2000 angfreeze=1" --until benchEnd    # builds build/vprof-rig.d64
RIG=build/rig.json node tools/vprof.mjs "level=4 mode=walkf bench=600" --until benchEnd   # a rig already built
```

Only with a fixed workload (`mode=spinf` or `mode=walkf`, `bench=n`) and `--until benchEnd`. That run
is cycle-exact and deterministic. A timed spin drifts 33-71 cycles a frame between identical builds,
so it can't compare anything.

**On the test rig (2026-11-14):** the first argument is a rig parameter set (lowercase keys, see
`tools/rig.mjs`); build flags for the rig go in `--flags "X=1"`. The profile runs from `rgGo`, the
first frame of play on the level, to `benchEnd`: exactly n rendered frames, with boot, the loader
and the fall that reaches the level left out. Two runs of one rig agree to the cycle on every render
routine; the frame loop's own line (its raster wait) moves by a few thousand cycles in 2000 frames
with disk timing, so compare routines, not the grand total. For an A/B, build each side's rig (the
REV worktree's `build/regress-rig.json` from a regress run is one) and pass it as `RIG=`.
Build-flag mode is still there for flags the rig does not carry, on level 1 only (every disk boots
level 1): `node tools/vprof.mjs "SPINF=1 BENCHF=n ANGFREEZE=1 NOHUD=1" --until benchEnd` (window
from boot).

## 5. The ray search: `pivlab.mjs`

```
node tools/pivlab.mjs "" "PIVCOLD=1"                     # current vs no prediction, level 9's open room
PLBASE="LVL=9 NOSV=1 SEAMS=0 STAGE=1 NOSHOCK=1 MUSIC=0 PX=0x880 PY=0x180 PA=0x40" \
  node tools/pivlab.mjs ""                                 # the same in room 2's corridor
```

Each argument is a build variant. Every variant runs the same script of motions (still, turn, walk,
back, strafe, and combinations: `PLS`) at a fixed step per RENDERED frame (`PLDT`), so frame k is
the same view in every build. One emulator run per variant. Per segment it prints rays, the floor
(2 per boundary, what perfect prediction would cast), how many hints landed and how far the misses
were, and the cycles in the whole cast and in the prediction arithmetic, timed by the build itself
on CIA2's timers.

- **Judge on rays and cast cycles, not fps.** A hint can only change where rays are cast, never a
  pixel, so a broken prediction shows up only as extra rays.
- **Read the `ends at` column.** Shuttles must end where they began; a different end means a move
  bumped a wall and the segments are no longer the same frames.
- **Two views, because they disagree.** The open room has ~5 boundaries; the corridor has 14, where
  plain bisection is already cheap and prediction barely pays on strafes. A change that helps one
  can hurt the other.
- `PIVLAB` keeps its records in the death picture's RAM, so it needs `NOSHOCK=1` (the default base
  has it).
- **The level is reached by a fall (2026-11-15).** The build is the whole game, booting level 1;
  `LVL=9` makes the bench drop to level 9 through the level select's tail (`lkGo`, as the rig does)
  before its script starts, with `PX`/`PY`/`PA` and `STAGE` applying to level 9. It used to be `LAB=1`
  (level 9 alone on a disk). The full game with the bench's code came out ~290 B short of a level
  slot, so the base has `MUSIC=0`, which removes levels 2-7's songs (level 9 has none) and the
  player, where it had `SOUND=0`, a flag that no longer existed; an auto-mover build also drops
  lvKey's dead keys half now, as the rig does. Rays, hints, misses and end points came out identical to the `LAB=1` run in
  every segment; cast cycles moved by up to 0.3k and one segment's fps by 0.5 (layout, and no
  music IRQ). It writes `build/pivlab.d64`, never `lest-c64.d64`.

## 6. Frame-time tails: `frametime.mjs`, `tailbench.mjs`, `frameprof.mjs`

(Contributed by tfisher98, 2026-12.) fpsr counts frames, and a count is a mean: a change can save 50
cycles on most frames and add 2,000 on the few near a corner, raise the fps, and still feel worse.
These tools time EACH frame.

```
RIG=build/rig.json node tools/frametime.mjs "level=1 mode=walkf bench=300" [--out a.json] [--cmp b.json]
node tools/tailbench.mjs ../base/build/rig.json build/rig.json       # base -> new, ~5 minutes
RIG=build/rig.json node tools/frameprof.mjs "level=4 mode=spinf bench=100 angfreeze=1 px=044d py=0a80 pa=b6" 5
```

- **frametime** times a fixed workload (`mode=spinf`/`walkf`, `bench=n`) frame by frame with VICE's
  stopwatch, from `rgGo`: per frame the **work** (CPU cycles the frame needed: the interval between
  frames minus the time spent in subFin's `flipWait`) and **shown** (whole raster frames each picture
  stayed up, read at `flShown` in the IRQ). It prints p50/p95/p98/max. Shown's spread is the stutter:
  2,2,2,4,2 reads worse than 3,3,3,3 at a better mean. Leave `fallnow` out: a fall runs at `fwait`'s
  fixed rate and says nothing about the renderer.
- **tailbench** runs frametime on both rigs at each line of `tools/tail-poses.txt`: three hard views a
  level, each a 100-frame spin through its worst angle, and (2026-12) from the same point a 100-frame
  strafe left and one right facing that worst angle (`mode=walkf move=left|right`; forward would only
  press into a wall 0.3 cells away). It pools the frames per level and overall, spins and strafes in
  two tables: the strafes carry the translation terms, seams and boundary predictions a spin has none
  of, and run at 60-110k cycles a frame where the spins' median is 30k. `--spin-only` is the old
  5-minute run; with the strafes it is about 15. The strafes need a rig built since 2026-12-15.
  Deterministic: a build against itself gives the same numbers to the cycle. A pose is counted only
  if both sides recorded it; any dropped pose is printed and the run exits 1.
- **frameprof** profiles ONE frame (mnext to mnext, frame numbers as frametime counts them): VICE's
  flat profile by self cycles, named from the rig's symbols. For the frame a tails run says is slow;
  vprof's window profile loses one bad frame among the easy ones.
- **Where the poses come from:** `poses.mjs` lists candidates from the maps (0.3 cells off walls, in
  inside corners, past convex corners: as close as the collision radius lets play get);
  `viewscan.mjs` times a full turn at every candidate in one rig boot per level (~25 minutes for all
  ten); `tailpick.mjs` keeps the 3 worst per level, each spin starting 15 frames before its worst
  angle. The worst ANGLE was found on the renderer of 2026-12 and moves when the renderer changes;
  the poses themselves come from the maps. Rescan after a large renderer change, not every time.

## 7. Speed for a merge: `cycles.mjs`

```
node tools/cycles.mjs              # main -> this tree, ~3 minutes
node tools/cycles.mjs a279e17      # any revision with the rig
BASE=a.json NEW=b.json node tools/cycles.mjs    # two rigs already built
```

(2026-12-17.) Builds REV's rig in a worktree and this tree's, one after the other, then runs
frametime on 24 FIXED workloads on each: per level 1-10 a whole turn (spinf, 86 frames) and a walk
along fpsr's clear run (walkf at running speed, stopping a quarter cell short), regress's two
level-4 strafes, and level 10 OPENED (2026-12-18): a spin and a walk after 12 pillars are broken. Angels frozen, level 9's sentries held: they move on the 60 Hz clock, so a faster
build would meet them elsewhere. Frame k is the same view in both builds, so the difference is the
code's alone, to the cycle.

Per workload it prints the mean **work** (cycles a frame, IRQ time included), the gain, and the
mean **fields** each picture stayed up, base -> new: the visible side of the gain. Then the average,
best and worst gain, and the verdict against `docs/MERGING.md`'s bar (`BAR_AVG`, `BAR_OUTLIER`,
`BAR_SLOWER` at the top of the tool). **The bump check:** frametime records the player's position at
the first and last frame, and a walk or strafe that did not cover its distance is BUMPED (a blocked
player's frames come from the render cache, cheap for the wrong reason); the run then gives no
verdict and exits 1.

**Level 10 opened.** In play, level 10 slows as the ball breaks its pillars: the owner's recorded
playthrough (VICE event recording, replayed frame by frame) ran 3.4-3.6 fields a frame with a dozen
gone, the slowest place in the game, while the plain level 10 workloads run 1.7 and 2.7. The two
`10 open` workloads break his twelve cells first, in his order, through the game's own break
(`frametime.mjs --open "x,y;..."`: brPnd, which brGo takes out on the next frame as for a ball
strike), then time the spin or walk. The break frames are reported on their own line, `block
breaks`: one frame each, ~10 fields on main, which is a skip in the view while moving. It is not in
the average or the verdict; shortening it is an appearance change. Its corner exit (7, 8) is open
after these breaks, so a new workload there must keep half a cell from it or it falls.

First run, main -> PR #10 rebased (2026-12-17): average +1.4%, best +4.1% (level 7 spin), worst -0.1%
(level 1 spin); walks +1.3% to +3.1% except level 9's 0.0%, spins mostly flat. Level 5's walk, the
slowest, 3.20 -> 3.09 fields a frame.

## 8. Shimmer over many paths: `shimmer.mjs`

```
node tools/shimmer.mjs              # main -> this tree, ~5 minutes
node tools/shimmer.mjs --per 4      # fewer paths a level, for a quick look
```

(2026-12-17.) regress's `shimmer:` line is ONE path per workload, and one path's count is mostly
where its own rounding beats against the pixel grid: four height lookups for PR #10, all within a
pixel of exact, scored 250 to 632 on the level-4 strafe in no order their design predicts. This runs
12 seeded paths a level from the maps (walks at running speed, strafes left and right; half the
headings within 4 of an axis, as play runs along corridors), each kept only if it stays 0.3 cells
clear of walls and exits, on both builds. It counts returns split into wall edges and panel lines,
and seam jumps and reversals, per level, per kind of move and per half.

**Against teaching to the test:** the paths alternate between half A and half B, with the same moves
in each. Tune on A if you must; B is held out. The verdict needs both halves steadier and more
paths steadier than worse. Never re-pick the seed or the paths to flatter a change. And the owner
judges by eye in the end.

A path whose last 10 frames are identical stood still (a bump) and is left out, with its line
printed. The generator knows only the map's walls, so an angel or the like can still stop one.

First run, main -> PR #10 (2026-12-17): wall edges -9.4% (A -11.8%, B -6.6%), 50 paths steadier and
42 worse; walks +3.3%, strafes left -27%, right -1%.

## 9. Against the exact picture: `truth.mjs`

```
RIG=build/rig.json node tools/truth.mjs              # level 1, 500 positions x 4 angles, ~1 minute
RIG=build/rig.json node tools/truth.mjs --out DIR    # also the 12 worst views as PNGs, and shots.json
```

(2026-12-17.) regress and shimmer.mjs compare a build with its base or with itself, so neither can
say whether a picture is RIGHT. Plane heights drew a corner as a flat wall one frame and a steep ramp
the next; both tools passed it, and the owner saw it within minutes. This one boots the rig once,
moves the player through 500 seeded random positions on level 1 at 4 random angles each, reads every
displayed screen from memory, and scores it against an exact float raycast of the same pose:

- **Walls**, above the horizon, as a wall/not-wall mask: the mean accuracy, the WORST shot's, the
  glitch columns (6+ pixels off) and the share of wrong pixels in the worst 1% of shots. A column is
  scored against the range of true heights across its width, so an edge inside it is never an error.
- **Panel lines**, by where they sit: each drawn seam's distance to the nearest true boundary (the
  next cell along a wall, a corner, a wall's end). Which boundaries get a line is a design rule, not
  geometry, so the drawn set is not scored.

Read the worst shot and the glitch columns, not the mean: the mean hardly moves for a glitch. Level 1
only, because walls are drawn by the same code on every level. The worst views' PNGs draw the drawn
picture over the exact one: black both, red drawn where there is no wall, blue wall missing.

First runs (2026-12-17):

| build | mean | worst shot | glitch columns | worst 1% hold | panel lines on / 1 off / 2+ off |
|---|---|---|---|---|---|
| v1.0.1 | 99.83% | 98.49% | 52 | 6.4% | 55.3% / 40.8% / 290 |
| main | 99.82% | 97.87% | 37 | 6.5% | 65.1% / 34.3% / 47 |
| plane heights | 99.79% | 91.22% | 1,932 | 26.7% | 65.0% / 34.4% / 49 |

Main's glitch columns are real: single columns at corners where a ray slips past, or stops short of,
the corner (the engine rounds each column's ray to 1/1024 turn). The panel lines one column off sit
mostly just past the boundary (0.5-0.75 of a column), to the left two to one: the ~0.4-column
placement error SEAMHYST's note in build-iray.mjs describes.

## Rules

- **Cap every emulator run.** The tools carry their own caps. A run you start by hand gets
  `perl -e 'alarm 60; exec @ARGV' ...`. Never `pkill` VICE: the user may have one open.
- **Monitor ports come from the OS (2026-12, `freePort` in vice.mjs).** No tool uses a fixed port, so
  two runs can go side by side, and beside an interactive VICE with its monitor on. The price: an
  emulator leaked by an earlier run no longer blocks the next one, so nothing announces it. If runs
  slow down, `pgrep -fl x64sc`, and kill only the pids you started.
- **Windows: test VICEs run on a hidden desktop** (`tools/deskspawn.cs`, built on first use with
  .NET Framework 4's compiler) so they can't take the keyboard focus mid-suite. `VICESHOW=1` shows
  them. Elsewhere, VICE starts as before.
- **Build the reference, don't remember it.** A baseline is a run of the same tool on the
  reference revision, made now: a worktree for regress.sh, a save for ship.sh, a suite run for
  fpsr.
- **There is one kind of disk: the whole game (2026-11-15).** `CHAIN`, `BOOTLVL` and `LAB` are gone
  (the build refuses them); a level other than 1 is reached by a real fall, on the rig.
- **New mechanics get a workload here.** If a change adds something none of the workloads above
  reaches, add one to regress.sh and say why it is there.

- **PAL: the same tools with `PAL=1`.** The VICE tools launch a PAL machine; the disk is the same
  one (since 2026-11-15 the game detects PAL at boot from the KERNAL's `$02a6` and ticks twice every
  fifth raster frame). `PAL=1 node tools/fpsr.mjs "" suite`. fps is counted against the game's 60
  ticks a second, so it compares directly with NTSC: a `ticks` or `travelled` column that differs
  from NTSC's means the PAL clock is wrong. First one-disk PAL suite (2026-11-15): level 1 spin
  19.34 fps, level 9 spin 18.22, all clean, ~300 ticks a segment like NTSC. NTSC stays the reference.

## Last recorded `fpsr.mjs "" suite`

2026-11-24, THE PIPELINE (the flip moved into the top-of-frame IRQ; the next frame's input, move and
cast overlap the wait for it, see flSub in src/build-iray.mjs): spin +25% and walk +15% on average.
All clean but level 9's walk, flagged BUMPED with 0 blocked: it ends 0.70 cells from its start against
a 0.98 slack, the end point's quantisation at the higher fps, not a wall. PAL suite clean. The ending
clean, disk and cart, NTSC and PAL. 153 s in all. `was` = the 2026-11-14/16 suite below it in git
history (the rig, the engine before the pipeline).

| level | spin fps | was | walk fps | was |
|---|---:|---:|---:|---:|
| 1 | 26.51 | 23.12 | 19.19 | 16.22 |
| 2 | 36.08 | 31.89 | 15.64 | 13.72 |
| 3 | 34.00 | 24.32 | 17.77 | 15.78 |
| 4 | 27.42 | 21.80 | 18.35 | 15.80 |
| 5 | 32.80 | 27.91 | 13.44 | 11.89 |
| 6 | 34.00 | 24.80 | 16.21 | 14.76 |
| 7 | 41.40 | 33.00 | 18.62 | 16.25 |
| 8 | 28.70 | 22.85 | 18.33 | 15.56 |
| 9 | 25.12 | 20.66 | 23.87 BUMPED | 19.93 |
| 10 | 36.00 | 27.20 | 15.96 | 14.41 |
