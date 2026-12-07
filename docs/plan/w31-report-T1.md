# W31 T1 report: skills: on phase and subagent steps (core)

## What changed
- `packages/core/src/nodes/turn.ts`: `skillNames(step)` and `checkSkills(step, ctx)` (more than 5 names, or a name that fails the SKILL_NAME rule, is an error; the rule is copied from `server/src/skills.ts`, with a comment). Exported through `nodes/index.ts`.
- `packages/core/src/compile.ts`: `CompileTurnContext.skills`; the section `Skills for this step (know-how; follow them where they fit):` goes after "Always".
- `packages/core/src/run.ts`: `RunOptions.skillText`; `skillTexts()` helper; main TURN sends only names not yet sent to this `session.sessionId` (set in memory, `ponytail:` a resumed run sends once more); a subagent turn sends all names every time (not on a resumed subagent, its session holds them). An unknown name or no `skillText` gives `The skill <name> is not installed here.` `Run.restore` passes `skillText` through.
- `mods/phase/index.ts`, `mods/subagent/index.ts`: attr `skills`, `early` runs `checkMode` then `checkSkills`. Both `mod.json`: `provides.attrs` and a `skills` text field.
- `api.core` gets `checkSkills`: `mods/types.ts`, `mods/loader.ts` (the files "the api.core type" lives in).

## Files outside the list that I had to touch (all follow from adding `checkSkills` to `api.core` and the attr)
- `packages/core/test/pack.ts` (test api.core), `packages/server/test/toy-block.test.ts` (exact key list), `packages/server/test/m3-fix-c-guide-examples.test.ts` (9 became 10 functions), `packages/core/test/m3-fix-d-view-data.test.ts` (subagent attrs list).
- `packages/server/src/mods/README.md`: the api.core table and the "nine functions" line (line 234-239 only). The T2 builder edits line 431 of the same file; my edits were small string replaces, so check the file once both are in.

## Tests
- New `packages/core/test/step-skills.test.ts` (12 tests, run in both core projects): section text and place; no section without `skills:`; retry loop of 3 turns sends once; two steps with the same skill send once, a new name is sent; a new session (restore) sends again; unknown name line; no `skillText` line; subagent gets it on both of two steps; 6 names error on phase and subagent; Bad_Name error; print round trip keeps `skills:`.
- Red checks (HEAD file put back, test run, mine restored):
  - `compile.ts`: 7 red (section, retry once, two steps once, new session, both unknown-name lines, subagent).
  - `run.ts`: 7 red (the same 7).
  - `phase` + `subagent` index both back: 11 red ("Unknown attribute skills" at parse, as the plan said).
  - `phase/index.ts` alone: 2 red (6 names, Bad_Name early check).
- Green: step-skills, registry, toy-block, subagent-node, subagent-run, check-mode, validate, phase2, m3-fix-c-guide-examples, m3-fix-d-view-data. `tsc --noEmit` clean; eslint clean on the changed source files and the two core tests.

## Left / notes
- The "new session on the same track" test uses `Run.restore` (a new Run, new session). The key is `sessionId`, but no cheap test closes and reopens a main-line session, so a test that would go red if the key ignored the session id is not there. The code path is one line (`skillsSent` key).
- `packages/core/test/no-kind-branch.test.ts` is red right now. The cause is not mine: T2's new `playbook?: string` in `packages/server/src/skills.ts` hits its word list. The T2 builder must add that line to the list in that test.
- T5 still has to set `skillText` in `runOptions` (`drive.ts`); until then a step naming a skill gets the "not installed" line.
