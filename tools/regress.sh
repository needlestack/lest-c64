#!/bin/zsh
# regress.sh [REV] -- does the working tree DRAW the same as REV (default HEAD)? See docs/TESTING.md.
#
# For changes that move bytes on purpose but must not change the game: layout, space savings, code
# that does the same thing differently. (A change that must not move bytes at all is ship.sh's job;
# whether it still plays and how fast is fpsr.mjs's.)
#
# ON THE TEST RIG (2026-11-14). Each side builds ONE rig (TESTRIG=1, see build-iray.mjs) -- REV in its
# own git worktree (never `git stash`, which breaks this tree), this tree here, the two builds side by
# side -- and every workload is a PATCHED COPY of its own side's rig disk (tools/rig.mjs), run by this
# tree's tools on both sides. It used to be a build per workload per side, 24 builds of the ten-level
# game. SO REV MUST HAVE THE RIG: a revision from before 2026-11-14 cannot build TESTRIG=1 and this
# stops with that said. (For an older baseline, check out this script's previous version.)
# Each workload is a rig PARAMETER SET (rig.mjs's keys); a level other than 1 is entered by a real fall
# from level 1, and frame 0 is the first frame of play on it.
#   FRAMES  frames.mjs records the displayed screen after every rendered frame of a fixed mover
#           (walkf: forward a fixed step per rendered frame), compared by framecmp.mjs. Seven
#           workloads: a level-1 walk; level 1 with forced falls (fallnow), which is the drop, the
#           level load and level 2; the hub, level 4; and falls OUT of level 4 (4->5->4) and level 8
#           (8->9). Those two since 2026-11-13, when level 4's wall mark and level 8's orb shadow
#           became level code that puts the shared art back on the way out (lxBye): nothing else
#           leaves either level.
#           And a DOOR (2026-12-15): level 8's wall 0 toggled every 8 frames (wallat) while spinning in
#           front of it, so it collapses at many angles -- wallSink, and wsBeh's casts of what stands
#           behind it. No other workload ever opens a door: PR #6 changed those casts (wbCast) and
#           regress could not see them. angfreeze because the open door re-routes the angel, which
#           corners the player by frame ~145 otherwise.
#           And a STRAFE (2026-12-15): level 4's room, facing east at its walls (several depths), a
#           slow sideways step a frame (move=right step=2) from the north wall to the south, 6.2 cells.
#           Strafing parallel to a wall keeps its distance, so ideally its edges never change: what
#           does change and comes back is SHIMMER. When a workload's frames differ, regress prints
#           its "returns" (frames.mjs: a cell that changes and comes back within 8 frames), base ->
#           new, and flags MORE. PR #7's height lookup: 797 -> 1024 here, which the user saw in play
#           before any test did. A base REV from before 2026-12-15 has no move field: that workload
#           FAILS there.
#   STILLS  a screenshot at a fixed cycle count, compared pixel for pixel: levels 5, 6, 7, 8 and 9 at
#           their starts, a fall held mid-drop (fallhold), and the death scene's picture (dietest:
#           already cornered, then spin to face the angel). Level 8 since 2026-10-14, when its
#           flicker became LEVEL CODE (loaded with the level, reached through lxTick): the tube's
#           random sequence advances once per raster-locked tick, so the inks at a cycle count are
#           the same in any two rigs that reach the level in the same time.
# 2 builds and 28 emulator runs, each capped. Level 9 (2026-10-15) with svfreeze: its sentries glide and
# spark on the 60Hz clock, so its still is only comparable with them held. Exit 1 if anything differs.
# It never writes lest-c64.d64 (2026-11-14): its last step used to be a plain build "to leave the tree
# as a plain build leaves it", which overwrote the disk the user plays. The rigs are build/regress-rig.*.
cd "${0:A:h}/.."
REV=${1:-HEAD}
SHA=$(git rev-parse --short "$REV") || exit 2
# ONE WORKTREE PER RUN, REMOVED ON THE WAY OUT (2026-12-11): it used to be kept per SHA and never
# removed, and a sweep left 16 of them registered in `git worktree list`. The pid in the name keeps two
# runs against the same REV (two sweeps at once) from sharing, or removing, each other's tree.
# The output folder goes too, unless something differed: then its frames and stills are the evidence
# the DIFFERS/FAILED lines point at, and it is kept for a look.
WT=${TMPDIR:-/tmp}/lest-regress-$SHA-$$
OUT=$WT-out
TOOLS=$PWD/tools   # every emulator run uses this tree's tools, on either side
bad=0
cleanup() {
  git worktree remove --force "$WT" 2>/dev/null
  if (( bad )); then echo "(kept for a look: $OUT)"; else rm -rf "$OUT"; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM   # through EXIT, so an interrupted run cleans up too
# prune first: a worktree whose temp dir was cleaned is still registered, and `add` refuses it
git worktree prune
git worktree add -q --detach "$WT" "$SHA" || exit 2
[[ -e $WT/tools/node_modules ]] || ln -s "$PWD/tools/node_modules" "$WT/tools/node_modules"
mkdir -p $OUT

# ---- the two rigs, built at once (different trees, so nothing is shared) ----
# Always built, never reused: a reference is built now, not remembered (TESTING.md, Rules).
RIGD64=build/regress-rig.d64
rig() {   # root logfile: build the rig in root; the json's path on stdout, or the reason on the log
  node --input-type=module -e "
    import { buildRig } from '$TOOLS/rig.mjs';
    try { console.log(buildRig({}, process.argv[1], '$RIGD64')); }
    catch (e) { console.error(e.message); process.exit(1); }" "$1" 2>"$2"
}
rm -f $WT/$RIGD64 $PWD/$RIGD64 $OUT/rig-base.log $OUT/rig-new.log
rig $WT $OUT/rig-base.log > $OUT/rig-base.path & pb=$!
rig $PWD $OUT/rig-new.log > $OUT/rig-new.path & pn=$!
wait $pb; sb=$?; wait $pn; sn=$?
if (( sb )); then
  echo "REV $SHA CANNOT BUILD THE TEST RIG (TESTRIG=1): $(cat $OUT/rig-base.log)"
  echo "regress.sh compares rigs since 2026-11-14: REV must be a revision that has one."
  exit 2
fi
if (( sn )); then echo "THIS TREE CANNOT BUILD THE TEST RIG (TESTRIG=1): $(cat $OUT/rig-new.log)"; exit 2; fi
BASE=$(<$OUT/rig-base.path) NEW=$(<$OUT/rig-new.path)

FRAMES=(
  "level=1 mode=walkf bench=300"
  "level=1 mode=walkf bench=400 fallnow=128"
  "level=4 mode=walkf bench=300"
  "level=4 mode=walkf bench=400 fallnow=128"
  "level=8 mode=walkf bench=200 fallnow=128"
  "level=8 mode=spinf bench=300 px=0c80 py=0580 pa=00 angfreeze=1 wallat=0,8"
  "level=4 mode=walkf move=right step=2 bench=200 px=0380 py=0350 pa=00 angfreeze=1"
  # (2026-12-17) a SLOW strafe left from level 4's start: the panel lines ahead should slide one column at
  # a time. The user saw PR #9's lines hold and then jump here; the "seams" line counts those jumps.
  "level=4 mode=walkf move=left step=1 bench=200 px=0380 py=0680 pa=00 angfreeze=1"
)
# What each frames workload is called in the output: what it WALKS, not how the rig gets there
# (the user, 2026-12-17: a fall is how play reaches every level past 1, and it changes nothing about
# the rendering after it). fallnow=128 falls every 128 frames, so a 400-frame run walks three levels.
# The keys are the sets above, character for character.
typeset -A FNAME
FNAME=(
  "level=1 mode=walkf bench=300"                 "level 1 walk"
  "level=1 mode=walkf bench=400 fallnow=128"     "levels 1, 2, 3 walk"
  "level=4 mode=walkf bench=300"                 "level 4 walk"
  "level=4 mode=walkf bench=400 fallnow=128"     "levels 4, 5, 4 walk"
  "level=8 mode=walkf bench=200 fallnow=128"     "levels 8, 9 walk"
  "level=8 mode=spinf bench=300 px=0c80 py=0580 pa=00 angfreeze=1 wallat=0,8"   "level 8 door: spin as wall 0 opens and shuts"
  "level=4 mode=walkf move=right step=2 bench=200 px=0380 py=0350 pa=00 angfreeze=1"   "level 4 strafe right"
  "level=4 mode=walkf move=left step=1 bench=200 px=0380 py=0680 pa=00 angfreeze=1"    "level 4 slow strafe left"
)
# SEAM STEPS need the seam glyphs' codes, from the build's seamC0 label (2026-12-17). A REV from before
# it has none: read its frames with THIS build's codes, which holds while the seam codes haven't moved
# (they last moved in PR #8, 2026-12-16 -- a REV older than that reads wrong, so the line says so).
S0ARG=() S0NOTE=""
if ! grep -q '"seamC0"' "${BASE%.json}.syms.json" 2>/dev/null; then
  s0=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).seamC0 ?? "")' "${NEW%.json}.syms.json" 2>/dev/null)
  [[ -n $s0 ]] && S0ARG=(--seam0 $s0) S0NOTE="  (REV read with this build's seam codes)"
fi
for w in $FRAMES; do
  t=${w//[^A-Za-z0-9]/_}
  rm -rf "$OUT/base-$t" "$OUT/new-$t"   # never compare a previous run's frames (the 2026-11-13 audit)
  RIG=$BASE perl -e 'alarm 180; exec @ARGV' node $TOOLS/frames.mjs "$w" --out $OUT/base-$t "${S0ARG[@]}" >$OUT/base-$t.log 2>&1
  RIG=$NEW perl -e 'alarm 180; exec @ARGV' node $TOOLS/frames.mjs "$w" --out $OUT/new-$t >$OUT/new-$t.log 2>&1
  if [[ ! -s $OUT/base-$t/frames.bin || ! -s $OUT/new-$t/frames.bin ]]; then
    echo "FAILED   frames: $w (no frames recorded: $(tail -1 $OUT/base-$t.log) | $(tail -1 $OUT/new-$t.log))"; bad=1; continue
  fi
  r=$(node $TOOLS/framecmp.mjs $OUT/base-$t/frames.bin $OUT/new-$t/frames.bin) || bad=1
  echo "${r%%$'\n'*}  -- ${FNAME[$w]:-frames}  ($w)"
  [[ $r == *$'\n'* ]] && echo "${r#*$'\n'}"
  # SHIMMER (2026-12-15): when the frames differ, say whether edges now wobble more -- cells that
  # change and come back within 8 frames (frames.mjs's "returns"). A picture change can be fine and
  # still add shimmer, which no single frame shows; the strafe workload above is the one built for it.
  if [[ $r != IDENTICAL* ]]; then
    rb=$(grep -o '^[0-9]* returns' $OUT/base-$t/report.txt) rn=$(grep -o '^[0-9]* returns' $OUT/new-$t/report.txt)
    echo "           shimmer: ${rb% returns} -> ${rn% returns} returns within 8 frames$( (( ${rn% returns} > ${rb% returns} )) && echo '  *** MORE ***')"
    # SEAM STEPS (2026-12-17): panel lines that hold still and then jump 2+ columns, which returns miss (frames.mjs)
    sb=$(grep -o '^[0-9]* seam jumps' $OUT/base-$t/report.txt) sn=$(grep -o '^[0-9]* seam jumps' $OUT/new-$t/report.txt)
    if [[ -n $sb && -n $sn ]]; then
      echo "           seams:   ${sb% seam jumps} -> ${sn% seam jumps} jumps of 2+ columns after a hold$( (( ${sn% seam jumps} > ${sb% seam jumps} )) && echo '  *** MORE ***')$S0NOTE"
    else echo "           seams:   n/a (a build without the seamC0 label)"; fi
  fi
done
# The forced falls start on frame n-1 of fallnow=n, never frame 0 (nothing rendered yet: the drop would
# snapshot boot's leftovers), hence fallnow=2 for the parked one.
# A still is taken at a cycle count, so it must be a scene that HOLDS: a static pose, a parked fall,
# or the death picture, which is up from ~35M to ~40M cycles (32M catches the fade, which runs on
# the raster clock and so lands differently in a faster build).
STILLS=(
  "level=5 angfreeze=1@100000000"
  "level=6 angfreeze=1@100000000"
  "level=7 angfreeze=1@100000000"
  "level=8 angfreeze=1@100000000"
  "level=9 svfreeze=1@100000000"
  "level=1 fallnow=2 fallhold=12 angfreeze=1@100000000"
  "dietest=1 mode=spinf@36000000"
)
shot() {   # rig.json params cycles png: a patched copy of that rig, run to the cycle count
  local d=${4%.png}.d64
  rm -f $d
  node $TOOLS/rig.mjs $1 $d ${=2} >/dev/null || { echo "PATCH FAILED: $2 on $1"; return 1 }
  node $TOOLS/vicerun.mjs 55 -warp -jamaction 1 -limitcycles $3 -exitscreenshot "$4" -autostart $d >/dev/null 2>&1
  rm -f $d
}
for s in $STILLS; do
  w=${s%@*}; cy=${s##*@}; t=${w//[^A-Za-z0-9]/_}
  rm -f $OUT/base-$t.png $OUT/new-$t.png
  shot $BASE "$w" $cy $OUT/base-$t.png; shot $NEW "$w" $cy $OUT/new-$t.png
  if [[ ! -s $OUT/base-$t.png || ! -s $OUT/new-$t.png ]]; then echo "FAILED   still: $w (no screenshot)"; bad=1
  elif cmp -s $OUT/base-$t.png $OUT/new-$t.png; then echo "SAME     still: $w @$cy"
  else echo "DIFFERS  still: $w @$cy  ($OUT/base-$t.png vs $OUT/new-$t.png)"; bad=1; fi
done
echo ${${bad/1/*** DIFFERENCES -- see above ***}/0/renders the same as $SHA}
exit $bad
