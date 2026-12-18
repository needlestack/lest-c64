# What's worth merging

Thanks to many rounds of tweaks and optimisations, from the owner and from contributors, the engine
is now highly efficient. Its features are done, so it no longer needs room or speed for anything
new. Further speed work has diminishing returns, so from 2026-12-17 a change has to clear one of the
bars below (raised the same day, see "Why these numbers"). They keep what we merge to changes a player could notice, and spare everyone the work
of reviewing changes they couldn't.

## The bars

**Speed.** Measured in cycles with `node tools/cycles.mjs` (docs/TESTING.md, section 7), never in
fps. It runs a spin and a walk on each of the 10 levels, plus two strafes, and gives the rendering
cycles a frame for each. A change passes if:

- the average gain over all workloads is at least **5%**; or
- one SLOW workload, at 2.5 or more fields a frame on the base, gains at least **5%** and the average
  is not negative (a hard spot fixed);

and in both cases no workload gets more than **1%** slower. The tool prints the verdict; paste its
output in the PR.

**Appearance.** Less shimmer, fewer seam jumps, or more exact edges, ramps or steps while moving.
Measured with `node tools/shimmer.mjs` over 120 paths (TESTING.md, section 8): it must be steadier
on both halves, the held-out one included. Show its output, and the stills or frames. An improvement in one place
must not make another workload clearly worse (more than about 3%) without saying so.
And it must not draw more wrongly: `tools/truth.mjs` (TESTING.md, section 9) on the base and on the
change, with no clear rise in glitch columns or drop in the worst shot.

Then the owner plays it. shimmer.mjs measures steadiness, not correctness: a change can be much
steadier and still draw something wrong. **An appearance change merges only after the owner has
walked it in VICE** and seen no new artifact.

**Below both bars:** please don't send it on its own. Bundle it with a change that clears one, or
leave it.

**Freed space** is not a reason by itself. It counts when something needs the bytes.

**Cost.** A gain near the bar that adds new layout rules or fragile tricks may be declined. The
owner decides mixed cases, such as faster but more shimmer.

## Why these numbers

This is the reasoning behind the bars, so they can be changed for the right reasons.

**Why cycles, not fps.** `fpsr.mjs` moves the player per 60th of a second, so a faster build draws
a different set of views, and its figures move by several per cent on that alone. Main -> PR #10
read +5.1% on level 7's spin and -3.3% on level 9's walk; the cycles said +0.9% and 0.0%. A gain
of 1-2% can't be seen through that, in either direction. `cycles.mjs` uses fixed steps per rendered
frame, so both builds draw the same frames, and the difference is the code's alone, to the cycle.

**What the player sees.** The screen is double-buffered, and each picture stays up a whole number
of fields (1/60 s): 60, 30, 20 or 15 fps per picture. But a scene doesn't sit on one of those rates.
The next frame's casting and setup run while the last one waits for its flip, so pictures come in a
mix: on level 1's walk, 156 frames stayed up 1 field, 103 stayed 2 and 39 stayed 3. The mix's
average moves with the total cycles, so a saving of s% shows up as roughly s% fewer fields over a
walk. `cycles.mjs` prints that too (fields a frame, base -> new).

**What that means at 1-2%.** PR #10 averaged +1.4%. On level 5's walk, the slowest, it took the mix
from 3.20 to 3.09 fields a frame: about one picture in nine shown a field sooner. On most workloads
the change was under 0.05 fields a frame. Nobody would see that, and every such change still costs
a review, a regress run and a playtest. So the average bar was set at 2%, not 1%.

**Why it was raised to 5% (2026-12-17).** At the usual 2-3 fields a frame, 2% moves the mix by
about 0.05 fields: still too little to see. 5% is about 0.1-0.15 fields a frame, roughly where a
speedup starts to be felt in play. The owner judged the engine fast and clean enough as it stands,
so only changes of that size are worth a review.

**Why the outlier rule.** The places a player feels are the slow ones: a corner, a wide room, a
strafe at 3+ fields a frame. A change that makes one of those 5% faster while leaving the rest alone
is worth more than its average says: on level 5's walk, at 3.2 fields a frame, 5% shows about one
picture in six a field sooner. The same 5% on a workload at 1.4 fields a frame changes almost nothing,
so the outlier has to be a slow one (the owner, 2026-12-17, lowering it from 10%: "I'd take a 5%
improvement on a bad part of the map"). On main, 10 of the 24 workloads are that slow: the walks on
levels 2, 3, 4, 5, 8 and 10, both strafes, and level 10 opened (its spin and walk).

**Why the slowdown limit is looser than the bar (1%).** So that a change can trade a little in one
place for a gain elsewhere. Any more than that and the workload that got slower has to be argued
for.

**Why the walkthrough.** Plane heights (2026-12-17, branch `ph-main`, docs/PLANE-HEIGHTS.md there)
cut wall shimmer by 70% on shimmer.mjs and ran 17% faster than v1.0.1. Within minutes of play the
owner found a corner that flipped between a flat wall and a steep ramp from one frame to the next.
No tool caught it: regress compares against the base build, and shimmer.mjs counts returns of any
size the same. So it was dropped, and the owner's eye is now part of the bar.

**Why freed space doesn't count.** Space mattered while features still needed room: for a while the
owner argued for every saving for exactly that reason. The features are done. Bytes freed now buy
nothing until something new needs them, and then that change can make the room.

**Not settled.** 5% is a judgement, not a measured threshold of what a player can see. If it needs
settling, the way is a blind A/B on the owner's eye: main against a copy slowed by a known
percentage, chosen at random, in VICE.
