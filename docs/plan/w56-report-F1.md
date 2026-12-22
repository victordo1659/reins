# W56 F1 report

All items are done. Nothing is committed.

## What changed

- **Blocking 1:** `milestone.reins.md` step 2 ends "Fix the plan and commit it."; step 4 says "Commit every change you made here yourself." before "Start the next wave". I read the whole playbook again: steps 1, 3 and 6 already commit, and step 5 only writes `.worktrees/review.diff` and the git exclude file, which are never committed.
- **Load text (`finder.ts`):** "or run it as a run" is gone and the last line is "Only when the user asks for a watched run: reins_call ...".
- **Smoke (`main.mjs`):** a smoke run always takes its own temp home, and a timer prints `SMOKE FAIL: timed out` and exits 1 after 80 s (`smoke.mjs` gives up at 90 s). The temp home in `smoke.mjs` is gone.
- **Stale mark (`loop/tools.ts`):** Read and `wrote` drop the refused Edit's pending mark.
- **Unknown field (`agent-tools.ts`):** the words are built from the allowed fields, so helpers list `skills`, with and without roles.
- **Prompt cuts:** the counts line ends at "None is loaded."; `30-parallel.md` lost the sentences the review names.
- **`steps` getter (`server.ts`):** for templates and saved playbooks.

## Done differently

- A playbook with no steps or know-how to follow keeps "Run it with reins_call ...". There running it is the only way, so "only when the user asks" would be wrong.
- `session.ts` `withWork` needed a change too: it spread the playbook, which reads the getter. It now copies the property descriptors.
- The getter saves only the parse for the steps. A saved playbook is still parsed at open for its purpose and diagnostics, as before W56.

## Tests

Run one file at a time, after the change. All pass.

| File | Tests | Seen failing first |
|---|---|---|
| templates | 18 | 1 |
| finder | 66 | 3 |
| loop-w29-tools | 123 | 2 (both wires) |
| agent-tools-pure | 41 | 1 |
| session-roles | 20 | 1 |
| session-loader | 43 | 2 |
| playbook-parses (new) | 1 | 1 (6 parses against 4) |
| test/desktop-tray | 29 | 3 |
| prompt-size | 3 | not (budget lowered after measuring) |
| guidance | 18 | not |
| session-skills | 6 | not |
| agent-tools | 22 | not |
| session-helpers | 12 | not |
| core no-kind-branch | 30 | not |

The new test "a playbook with no steps to follow still says to run it" guards old behaviour, so it passed before too.

- Typechecks (`-p .` and `-p packages/app`): clean.
- eslint on the changed files: clean.
- `no-kind-branch.allow.json`: no lines needed.
- No browser tests (no UI change), no build, no desktop smoke.

## Prompt size

8,901 tokens (chars/4), 104 under the 9,005 before. `BUDGET` is 8,941 (size plus 40), below the 9,005 asked.

## Open

- The lead's real smoke run and real skill check, as in the review.
- `playbook-parses.test.ts` is new and has LF line ends; git stores it the same as the others.
- The three modified `docs/plan/*-brief.md` files were already modified before this run; I did not touch them.
