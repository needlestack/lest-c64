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
`tools/cycles.mjs` (at least 5% on average, or 10% in one place), or a visible improvement in how
the game looks while moving, which the owner has walked in VICE. Read it before starting a speed
sweep or sending a PR.
