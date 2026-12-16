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
