# W52 F1: fixes after the final review

Branch feat/w52-discovery, on top of 478cb8d. Not committed.

Each change got a test first. I watched each test fail on the old code, then pass with the fix.

## B1. A mid-turn review's `turn_ended` no longer hides a cut-off turn

- **Changed:** `packages/server/src/recover.ts:64`, exactly as the review wrote it. A `turn_ended` with `by: 'review'` or `by: 'learn'` no longer counts as the turn's end, so a restart in the middle of a turn adds `turn_failed 'server restarted'`.
- **Test:** `recover.test.ts`, "an untagged message with no later turn_ended or turn_failed is a turn that was in flight". It has three new cases:
  - a message, then `turn_ended {by:'review'}`: in flight.
  - a message, then `turn_ended {by:'learn'}`: in flight.
  - a review row, then a plain `turn_ended`: ended.
- **Result:** red before the fix (no `turn_failed`), green after.

## Non-blocking 1. One list at open feeds the counts line, the names block and the pins

- **Changed:**
  - `session.ts` open: `catalog` is built first. `countsLine` gets each row's count from it (`Object.fromEntries(SOURCES.map(...))`, plus `mcp: tools.mcpLabels()`), so no row is listed again.
  - Each pin resolves against `catalog`.
  - `resolve()` in `finder.ts` takes an optional third argument, `all` (default `items(ctx)`, so the other callers stay as they were).
- **Count of playbook and template file reads at open** (6 bundled templates, 2 pins):

  | | Reads |
  |---|---|
  | before | 144 |
  | after | 36 |

  36 is one listing.
- **Test:** `skills-index.test.ts`, "a chat open with two pins lists the playbooks once: half the playbook file reads of a reins_load turn (two listings)".
  - The open's reads must be half of a `reins_load` turn's. That turn lists twice on purpose: `loadItem` and the engine's `itemOf` each resolve the id, so a load sees an item added mid-chat.
  - The test also checks that the skill pin's body is in request 1 and that the counts line reads `Installed here: 23 skills, 6 playbooks, ...`.
  - Before: 144 vs 144, red. After: 36 vs 72, green.

## Non-blocking 2. `skillItem` reads no file on a tool result

- **Changed:** `session.ts` `skillItem` now calls `resolve(findCtx(), itemId, catalog)`. I also fixed the ponytail comment at the `onLive` call, which said hardIn lists playbook files.
- **Test:** `skills-index.test.ts`, "tool results after a reins_load read no playbook file". One turn with a `reins_load` and 4 `Read` calls must read as many playbook files as the same turn with no `Read`.
  - Before: 360 vs 216, red: each tool result added 36 reads.
  - After: equal, green.
- **Ponytail:** a skill created mid-chat and then loaded is not in `catalog`. Its load then does not count as "hard" for the review until the next open. The review's call count still applies.

## Non-blocking 3. `hasReplied` ignores rows with `by`

- **Changed:** `packages/app/src/usage.ts` `hasReplied`. A `turn_ended` with `by` (review, learn, cost) is neither a reply nor a turn end, so an error before it still belongs to its turn.
- **Test:** `usage.test.ts`, "a turn_ended with `by` (a mid-turn review, a learn pass, a cost row) is not a reply". Red before (`review: expected true to be false`), green after.

## The refusal for an imported skill

- **Changed:** `skill-save.ts:140`. The refusal now reads: `This skill is imported read-only from <skill dir>. Save the lesson as a new Reins skill (reins_skill create) or in memory.` The folder is the skill's own `dir`.
- **Test:** `skill-save.test.ts`, "refuses a missing skill, a shadowed or project skill, and a bad file path". The test pins the whole sentence with `toBe`. Red before (the old "Edit its files with your file tools"), green after.
- **Unsure, for the lead:** this branch covers every skill that is not in the Reins home, and that includes project skills (`.agents/skills`, `.claude/skills`). Those now also get "read-only". But `40-save.md` still tells the agent that a project skill is a file to edit with the file tools. If project skills should keep the file-tools route, split the check on `s.source`. I left it as asked.

## Checks run

- **Tests,** one file at a time (`CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=forks --maxWorkers=1`). Each passed: recover, skill-save, app usage, app subagentRows, skills-index, finder, session-pins, m3-task-p-pin, skills-hermes, prompt-size, session-review, session-loader, session-skills, discovery, tool-mods.
- **session-learn.test.ts:** 1 failure, "opens both calls with no tools, a spend cap and no instructions, and logs their cost as its own rows". It fails the same way with all my source changes stashed, so it was already failing before this work. I did not look into it.
- **Typechecks and lint:** `tsc --noEmit -p .` and `-p packages/app` are clean. eslint on the 9 changed files is clean.
- **Line endings:** the changed files keep CRLF in the working tree. `no-kind-branch.allow.json` is untouched.
- **Not done:** no build and no server restart. Every test server used its own temp home.
