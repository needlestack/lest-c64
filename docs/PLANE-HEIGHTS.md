# Plane heights: tried and shelved (2026-12-15)

This branch computes each wall face's column heights from the face's plane and the player's pose,
instead of interpolating between the rounded heights of castRay's marched rays. It removes the edge
wobble you can see on a slow strafe past walls that face you square on. The user shelved it: the
wobble shipped in v1.0 and v1.0.1 and nobody has complained, and the fix costs speed on turns.

## How it works

- `PLANEH` in `src/build-iray.mjs` (on by default on this branch) swaps interpSpan for
  `planeSpan`.
- For an x-plane at X0: h(c) = 88 * (cos a - camX(c) * sin a) / (X0 - px). A y-plane uses
  sin a + camX * cos a over Y0 - py.
- `phFrame` works out the trig once a frame.
- Each face gets a start height and a slope in 8.8, then a fast fill.
- The 11 commits after `ac6a2dd` are an instruction-level optimization sweep of planeSpan.

## Results against main f58bcbc

Edge returns (a cell that changes and comes back within 8 frames, from `tools/frames.mjs`):

| workload | main | plane heights |
|---|---|---|
| level 4 strafe | 797 | 221 |
| level 4 walk | 633 | 310 |

Cycles a frame (`vprof`, all routines):

| workload | change |
|---|---|
| level 1 walk | +0.4% |
| level 4 walk | +1.7% |
| level 9 walk | -2.3% |
| level 1 spin | +5.6% |
| level 7 spin | +3.9% |
| level 9 spin | +2.6% |
| level 4 strafe | +9.9% |

The fill itself is cheaper than interpSpan's: about 14 cycles a column against 24. What costs is
the setup, about 790 cycles per face: three multiplies, a normalise and the signs.

## Tried and rejected along the way (JS model on captured frames, then the 6502)

- **Floor, ceil or pinning castRay's heights:** more wobble or more error.
- **Hysteresis**, holding a column's height when it would reverse by one row:
  - Per column, it kills the returns, but it costs about as much as this branch, dents straight
    wall tops and lags a row on turns.
  - On the face ends only, it is worse.
- **Error diffusion:** it turns a steady error into a dither that crawls as the view moves.
- **Dropping the saturation splits:** saves at most 140 cycles a frame, and panel seams on a wall
  you're right up against move by a whole cell.
- **Dropping castRay's height lookup:** its heights are still read at face boundaries (the
  cell-edge strength test), by planeSpan's choice of fill, and by the door casts.

## Not built

Using plane heights only on frames where the player moved, or only on a pure strafe. That would
take one jump target, set once a frame, and keep main's speed on turns.

## 2026-12-17: ported onto main, measured, and dropped

This branch (`ph-main`) is plane heights applied onto main at 8c82a5f, with two additions:

- **RCPY** (tfisher98's idea from ac8088f, ported to main's fold): castRay parks 163/d per column
  in `rcpT`, read from `rcpYT[y]`, in place of remLoT, remHiT and rcpDT. It frees about 180 bytes,
  which plane heights needed to fit, and draws identical frames.
- **SEAMX** (env `SEAMX=1`, off by default): exact seam columns. Each panel line's column is solved
  from the boundary point and 16-bit cos/sin of the drawing angle, offset = round(|x|·16K/z),
  in sixteenths of a column. Verified exact in VICE (the rest within 1/32 of a rounding edge).

Measured with tools/cycles.mjs and tools/shimmer.mjs (docs/MERGING.md):

| build | speed vs v1.0.1, average | range | wall shimmer vs v1.0.1 |
|---|---|---|---|
| plane heights on main | 17.0% faster | 11.7% to 22.5% faster, all 22 faster | -70.7% |
| plus SEAMX | 2.4% slower | 5.2% faster to 14.4% slower (level 8 spin) | -70.7% |

SEAMX against plane heights on main: seam jumps -30%, seam reversals only -6%, panel lines
-1.7%, at 23.6% more cycles (43% more on level 8's spin). The cost is the multiplies and the
divide, about 2.2k cycles a line solved.

**Both dropped.**

- **SEAMX on speed:** slower than v1.0.1, and it hardly touches reversals, which the user rates the
  worse seam problem.
- **Plane heights on a new artifact:** walking it, the user found a corner that draws as a flat
  facing wall one frame and a steep diagonal ramp the next, which reads as the wall changing
  shape. Confirmed in plane heights without SEAMX. Cause not found; not chased. The user's call:
  main as it was is fast and clean enough ("it all looked OK before").
