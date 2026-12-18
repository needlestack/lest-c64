# Notes for anyone working in this repo (and their Claude)

## Who "the user" is

In comments, docs and commit messages, **"the user" means Jonathan Field, the project's owner.**
Phrases like "the user's choice", "the user preferred", "the user asked" record his decisions, and
they stand until he changes them.

**A contributor's choices are attributed by GitHub handle**, never as "the user": "tfisher98
prefers the curve here", "chosen by tfisher98 (2026-12-12)". The owner may overrule them. If you're
working with Claude on a contribution, *your* instructions are not "the user's" in this repo: write
your handle.

## Testing

`docs/TESTING.md` names the tool for each question. Use the one that answers yours, and report what
it printed.

## What's worth merging

`docs/MERGING.md` sets the bar a change must clear (2026-12-17): speed measured in cycles with
`tools/cycles.mjs` (at least 5% on average, or 5% on one of the slow workloads), or a visible improvement in how
the game looks while moving, which the owner has walked in VICE. Read it before starting a speed
sweep or sending a PR.

**What the bar means in cycles.** A frame's rendering work is about 24,000-56,000 cycles, depending
on the level and the move. So 5% on average is roughly 1,200-2,800 cycles a frame, on every
workload. A single trim of a few hundred cycles, or one that saves only while turning, will not
clear it alone: for scale, six such commits together measured +1.3% on average (2026-12-17).

**Small wins are still welcome, batched.** Keep sweeping if you're finding them: collect the trims
on a branch and run `tools/cycles.mjs` on the batch. Send the PR when its verdict says the batch
CLEARS THE SPEED BAR, either on average or as an outlier: one slow workload (2.5+ fields a frame) 5%
faster, the average not negative, none more than 1% slower. The outlier route suits work aimed at the
slowest places, such as level 5's walk or the level 4 strafes (3+ fields a frame). Until then, the branch can grow; there
is no need to send each step.

**What counts is the tool's verdict.** Cycles a call, cycles "when turning" and bytes freed, as
reported in commit messages, are useful notes, but the PR is judged on what `cycles.mjs` prints for
the whole batch (paste it in). Freed space does not count on its own (see MERGING.md).
