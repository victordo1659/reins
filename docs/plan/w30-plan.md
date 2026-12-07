# W30 plan v2: tasks in order

The spec is `docs/plan/w30-spec.md` (v2). Each task has its files, the test that proves it (red without the change), and a size. v2 folds in `docs/plan/w30-review.md`; the list at the end maps each review item to where it landed.

Sizes:
- XS: under 20 lines.
- S: under 60 lines.
- M: under 200 lines.
- L: more.

Line counts do not include tests.

| # | Task | Size | Money |
|---|---|---|---|
| 0 | Figlet investigation | none (no code) | $0 to $1.6 |
| 1 | Token count per request (test helper) | XS | $0 |
| 2 | Clear point from the window, protected part scaled | XS | $0 |
| 3 | Unload stale loads at a clear | S to M | $0 |
| 4a | Helpers: spec, task limits, guidance, `Policy.writeOnly` | S | $0 |
| 4b | Helpers: `callHelpers` through `openSubagent`, the debit | S to M | $0 |
| 5 | xsv bench for helpers | none (bench folder) | about $15 to $25 |
| 6 | Report | none | $0 |

## Task 0: figlet investigation (spec 4)

- **Runs first, beside the code tasks.** It needs only WSL, touches no source, and may change what matters most after W30.
- **Files:**
  - New `docs/plan/w30-report-figlet.md`.
  - Scratch copies outside the repo.
  - A fake job folder for the patched tarball: `~/jobs-pb/cmatsuoka__figlet.202a0a8-reinsfix-<time>/x/verifier/submission.tar.gz`.
  - `bench/programbench/evaljob.sh` and `tests_passed.py` with no change. `evaljob.sh` reads the tarball from `~/jobs-pb/$job/*/verifier/` (`evaljob.sh:10`) and the task from `${job%%-*}` (`evaljob.sh:8`), so the fake job name works.
- **Verdict bars, written before the run:** patched score 80 or more confirms the lead; 72 or less rules it out; between is partial, and step 2 sorts the rest.
- **Steps:** as in spec 4.
  1. Patch `FIGLET_FONTDIR` into a copy of Reins' submission, put it in the fake job folder, run `evaljob.sh` on that job.
  2. Diff the failing tests against Claude Code and Hermes.
  3. Read the Reins conversation for how `figlet.6` was read.
  4. Run Reins on figlet 2 more times at 0113d7b. Of the 3 runs, 2 or more that read `FIGLET_FONTDIR` mean the miss was luck; 1 or fewer mean a habit.
- **Proof:** the patched copy's score against the bars. There is no test because no code changes.
- **Money:** step 1 is free (local eval). Step 4 is about $1.60.

## Task 1: token count per request (spec 1, "Measure")

- **Files:** `packages/server/test/loop-harness.ts`. Add `requestTokens(body)`: `Math.ceil(JSON.stringify(body).length / 4)` over the request body the fake provider saw (system, tools, messages).
- **Proof:** one test in `loop-clear.test.ts`. A request with a known system prompt, tool list and one message has the count you work out by hand, and it is larger than `tokens(body)` (`loop-clear.test.ts:146`), which counts tool results only.
- **Size:** XS.
- **Why first:** Tasks 2 and 3 use it.

## Task 2: clear point from the window (spec 3)

- **Files:**
  - `packages/server/src/loop/compact.ts`:
    - `CLEAR_WINDOW_SHARE = 0.75` and a pure `clearPoint(setting, window)` beside `tailBudget` (`compact.ts:33-34`).
    - `CLEAR_KEEP_SHARE = 0.2`. In `clearOldResults` (`compact.ts:87`): `keep = min(CLEAR_KEEP_TOKENS, floor(trigger x CLEAR_KEEP_SHARE)) x CHARS_PER_TOKEN`.
    - A `ponytail:` note at `keep`: the system prompt and tools count toward `seen.real` but are never cut, so a window where they alone pass about 40% still refires.
  - `packages/server/src/loop/engine.ts:727`: pass `clearPoint(setting, info?.context)` instead of the raw setting.
  - `packages/server/src/settings.ts:32-33`: the comment says "the smaller of this and 75% of the model's window".
- **Proof** in `loop-clear.test.ts`:
  - The pure table from spec 3.
  - A pure case: at trigger 48k the protected part is 9.6k, at 150k it is 30k (unchanged).
  - An engine case with the manifest model `context: 100_000`, the setting at 150k, and Reads past 75k. The first request after the clear is under 75k by `requestTokens`. Red today: nothing is cleared below 150k.
  - An engine case with `context: 64_000` and a long run of Reads: at most 4 cache breaks, with the prefix check of `loop-clear.test.ts:175-185`. Red with a fixed 30k keep: the clear fires on almost every call.
  - The existing engine cases use `context: 200_000` (`loop-clear.test.ts:132`), so 75% is 150k, keep is 30k, and they must pass unchanged.
- **Size:** XS.

## Task 3: unload stale loads at a clear (spec 1)

- **Files:**
  - `packages/core/src/fake-engine.ts:44-81`: `OpenOptions.itemOf?: (tool: string, args: unknown) => { id: string; load: boolean; unloadable: boolean } | undefined`. `AgentToolSpec` does not change.
  - `packages/server/src/finder.ts`:
    - `Source.unload?: true` (`finder.ts:46-62`), set on the `mcp` row (`finder.ts:106`) and the `tool` row (`finder.ts:158`). Not on playbook: it has `call` (`finder.ts:103`) but its load holds steps to follow.
    - `unloadable(item)` reads the flag through `rowOf`, next to `callOf` (`finder.ts:300`).
  - `packages/server/src/session.ts`: `itemOf` beside `unwrap` (`session.ts:1849`), passed in the open at `session.ts:772` where `known` is.
    - `reins_load { id }`: `resolve` the id, `load: true`.
    - `reins_call { id }`: `resolve` the id, `load: false`. A fixed or hosted tool in the id is not an item (as `unwrap` does, `session.ts:1855-1856`).
    - Any other name: `knownItem(name)` (`session.ts:1827`), `load: false`.
    - `unloadable` from the item's row.
  - `packages/server/src/loop/engine.ts`: a `Map` of call id to `itemOf`'s answer, filled once per tool call (asked on first need for a call it has none for, after a resume). Passed to `clearOldResults` at `engine.ts:727`.
  - `packages/server/src/loop/compact.ts`:
    - `STALE_MESSAGES = 8`.
    - `unloadedText(id, chars)`.
    - `clearOldResults(msgs, trigger, seen, dropThinking, items?)`, where `items` is the map as plain data. Stays pure.
    - Pass 2 (today's walk) first, skipping loads in use. If it cut nothing, return as today.
    - If it cut at least one block, pass 1 replaces every stale load over 500 characters, at any age.
    - No tool name or id format in this file.
- **Proof:**
  - `loop-clear.test.ts`, pure (a hand-made `items` map):
    - In S1 shape, the 2 loads in use stay whole. Red today: oldest-first clears them.
    - In S2 shape, the 18 stale loads carry `unloadedText` with their id. Red today: they are untouched or carry the generic note.
    - A load used 3 assistant messages ago is never unloaded, even when it is the oldest result.
    - A stale load with `unloadable: false` (a skill) inside the protected results is whole after a clear where pass 1 ran.
    - A call where pass 2 cuts nothing leaves stale loads as they are (same object back).
    - Under the trigger, nothing changes (same object back).
  - `session-loader.test.ts`: `itemOf` gives the same id for `reins_load { id: "mcp:mcp__x__y" }`, `reins_call { id: "mcp__x__y" }` and a call named `mcp__x__y`; `unloadable` is true for mcp and tool items, false for skill and playbook items.
  - New `loop-unload.test.ts`, through the engine with the fake provider:
    - The 20-tool chat from spec 1, both scenarios. Each test runs a control without `itemOf` (today's behavior) and the run with it, and compares the two.
    - S2: the request after the clear is at least 18 x 450 tokens under the control's (`requestTokens`).
    - Cache breaks with `itemOf` equal the control's, counted with the prefix check of `loop-clear.test.ts:175-185`.
    - A loaded skill is still whole after a clear (the end-to-end form of the pure case).
    - The `tools` array is identical in every request.
  - The build report gives the `requestTokens` table for both scenarios, control and after.
- **Size:** S to M (about 60 to 80 lines in `compact.ts`, 10 in `engine.ts`, 20 in `session.ts`, 4 in `finder.ts`, 2 in the core type).

## Task 4a: helpers, the parts with no session (spec 2)

- **Files:**
  - `packages/core/src/compile.ts:8-18`: `Policy.writeOnly?: string[]`.
  - `packages/core/src/policy.ts:78`: in the `isWrite` branch only, one line next to `guardHit`: a path that matches none of `writeOnly` is refused ("Blocked by Reins: this helper may write only its own files ..."). The shell branch does not read it.
  - `packages/server/src/agent-tools.ts`:
    - A new spec `reins_helpers`: words, description, schema with tasks 2 to 6 and `files` optional. It is not in `FIXED_TOOLS`.
    - `checkTasks` takes its limits as data, `{ min, max, filesOptional }`. `reins_parallel` keeps `{ 3, 8, false }`.
    - Refusal words in the same style as `countWords` (`agent-tools.ts:16`).
  - `packages/server/src/mods/guidance-claude-code/30-parallel.md`: rewritten to hold the helpers paragraph first (spec 2, "Prompt text"), then the cut `reins_parallel` text. No new guidance file.
- **Proof:**
  - `packages/core/test/policy-fence.test.ts`: with `writeOnly: ['a/**']`, a Write to `a/x` passes, a Write to `Cargo.toml` is refused, and a shell command is not affected by `writeOnly`. Red today: there is no such field.
  - `agent-tools-pure.test.ts`: `checkTasks` with the helpers limits (2 ok, 7 refused, no files ok) and with the parallel limits (unchanged).
  - `session-loader.test.ts`: `reins_find` "split work" lists `tool:reins_helpers`, the system prompt holds the helpers paragraph, and the tool list is still `FIXED_TOOLS`.
- **Size:** S (about 40 lines and one guidance file).

## Task 4b: helpers, the run (spec 2)

- **After 4a.**
- **Files:** `packages/server/src/session.ts`:
  - `agentCall`'s if chain (`session.ts:1768-1771`) becomes a name-to-handler table, with `reins_helpers` as one more row.
  - `callHelpers` next to `callParallel` (`session.ts:1910`):
    - Refuse when the spend is unknown (as `session.ts:1917`), and when the room is used up (`session.ts:1918`).
    - `checkTasks` with the helpers limits.
    - For each task, `openSubagent` (`session.ts:894`) with step `helper-<n>`, the task name as title, and a policy:
      - with `files`: `{ ...PLAIN, guards: siblings' files, writeOnly: own files }` (`PLAIN`, `session.ts:168`);
      - without: `{ mode: 'read-only', guards: [], allowShell: false }`.
    - Under a cap, `usdRoom: () => share`, where `share = left / n` is taken when the call starts. No `maxUsd`.
    - `Promise.all` the turns. As each lands, add its cost to `debit` (`session.ts:279`) and to a turn-scoped `helpersCost`. Close each session in a `finally`.
    - Quote each result as data (the words of `core/src/run.ts:377`), with its cost.
  - Where this reply's `turn_ended` cost is written, add `helpersCost` the way `pre.cost` is added (`session.ts:1128`, `1156`). Never into `TurnResult.total`, so `putEngineTotal` (`session.ts:973`) stays per engine.
- **Proof:** new `session-helpers.test.ts` (fake engine):
  - 3 children all start before any answers (barrier).
  - The parent's same turn gets the quoted results and calls the model again.
  - Each child's tool calls are in the chat log under its `helper-<n>` step, and a child's write request goes through `subagentApprovals` (with `deny` set, it is refused).
  - A child's Write into a sibling's files is refused, and so is a Write to an unlisted shared file.
  - Spend: the parent's `usdRoom` is lower by the children's cost before its next call; `turn_ended` holds the children's cost; with a $1 cap and 3 helpers each child's `usdRoom` is at most $0.33.
  - Unknown spend is refused.
  - Red today: the tool does not exist.
- **Size:** S to M (about 80 lines in `session.ts`).

## Task 5: xsv bench for helpers (spec 2, "Real bench idea")

- **Only after Task 4b is merged into the branch and its tests pass.**
- **Pre-checks, before any money:**
  - Build: inside the xsv image, with only `api.anthropic.com` reachable (`allowed_hosts`, as `task.toml:23-24` of figlet), `cargo build --offline` works with the crates it needs. If not, fix the image's install step (it keeps the open network) or drop xsv.
  - Approvals: `subagentApprovals` defaults to `ask` (`settings.ts:43`), so helpers' writes are cards on the parent. Check what `reins ask` in the bench does with them (one short fake-provider run is enough). If they are denied or hang, the bench is void until that is settled.
- **Files** under `bench/programbench/`:
  - A new `burntsushi__xsv.f430466/` task folder, copied from figlet's, with the same `instruction.md` source and caps.
  - `spawns.py`: add `reins_helpers` to the `SPAWN` set (it already unwraps `reins_call`).
  - An `oracle-xsv.sh` like `oracle-figlet.sh`.
- **Runs**, one container at a time, as in W29:
  1. The oracle.
  2. Reins with helpers x2.
  3. Reins at 0113d7b x1.
  4. Claude Code x1.
- **Proof:**
  - The score, cost, wall time, helper spawns and build-lock wait (cargo's "Blocking waiting for file lock" lines) for each run, in the report.
  - The test of interest is whether Reins spawns helpers at all on a task that splits. 0 of 2 runs means the text or the shape still does not fit, and that is a finding too.
- **Money:** about $15 to $25. Ask the owner before starting, and stop if the first Reins run tops $8.

## Task 6: report

- `docs/plan/w30-report.md`:
  - What changed, with commits.
  - The `requestTokens` control and after table.
  - The figlet finding.
  - The xsv numbers.
  - What is open (including the input plus `maxOutput` question from spec 3).

## Order and what can run at the same time

- Task 0 runs at any time (WSL only).
- Tasks 1, then 2, then 3 run in order: same files (`compact.ts`, `engine.ts:727`, `loop-clear.test.ts`).
- Task 4a runs beside 1 to 3. Its files are core `policy.ts` and `compile.ts`, `agent-tools.ts` and the guidance file.
- Task 4b runs after 4a. It touches `session.ts`, as Task 3 does (`itemOf` near `unwrap`, the open at `session.ts:772`); different spots, so rebase.
- Task 5 runs after 4b. Task 6 runs last.

## Risks

- **Unload hides a tool the agent would come back to.** After 8 quiet assistant messages the agent must load it again: one extra call. The note says how. If real runs show reload churn, raise `STALE_MESSAGES`. Do not add a setting until then.
- **The "uses" match goes through `resolve`.** A `reins_call` with an id that does not resolve does not count as use. That is acceptable: the call fails anyway.
- **Unload moves the cache break earlier** when a stale load is older than the first result the clear would touch. The cost is bounded by that span, and it rides on a call that breaks anyway (spec 1, "Cache cost").
- **Helpers share one folder.** Write and Edit are held to each helper's own `files` (`writeOnly`). In the shell, the sibling guards refuse any word naming a sibling's path, reads included. Only paths built at run time (globs, variables, parent folders) get through, and a command like `cargo build` can still write `target/`. The guidance keeps builds with the parent. Worktrees would be a hard wall, but that is `reins_parallel`'s job and its cost.
- **Helpers on one crate may wait on each other** (cargo's lock, a half-written sibling file). The bench counts it.
- **The model may still not split.** Claude Code did not either, on figlet. The xsv bench is the test. Forcing (for example a planner step) is out of scope.
- **The figlet lead may be only part of the gap.** Step 2 of Task 0 sorts out the rest.

## What I would NOT do

- **Change the tool list when items are loaded or unloaded.** It costs a full cache miss each time, and it breaks the W26 rule that the tool list is fixed for the chat.
- **Unload outside a clear,** by timer or by turn count alone. Break-even is about 70 calls (spec 1).
- **Unload skills or playbooks.** They are followed by reading, so "not called" does not mean "not used".
- **Add settings for `STALE_MESSAGES`, the window share, the keep share or the helper count.** These are constants until a run says otherwise.
- **Sync the `loaded` set with unloads** through a new engine event. It is cosmetic ("(loaded)" in a find). Do it only if a run shows harm.
- **Read the model catalog in the engine** for the clear point. Auto-compress does not either (`session.ts:1012`). Do it for both at once, later.
- **Count `maxOutput` in the clear point.** Open question only (spec 3).
- **Rework `reins_parallel`** (an in-turn wait mode, auto-commit for a dirty tree). It is a different job, a reviewed run with a merge, and the helpers cover the in-turn case.
- **Give helpers the loader or nesting.**
- **Fix figlet in W30,** or tune prompts for one benchmark task before Task 0 says what the cause is.
- **Change ProgramBench tasks or the eval.**

## Review fixes

Blocking:
1. Unload drops skills and playbooks in use: only `mcp` and `tool` rows (`unload: true`) unload. Spec 1 "Rule"; Task 3 (`finder.ts`); skill test in Task 3.
2. Tool names in the loop: `OpenOptions.itemOf` host callback, `unloads` field dropped. Spec 1 "Rule"; Task 3 (`fake-engine.ts`, `session.ts`, `engine.ts`).
3. More than one cache break per clear: pass 1 only when pass 2 cuts; break-count equal to control. Spec 1 "Cache cost" and "Accept"; Task 3 proof.
4. Clear point misbehaves under about 100k: `keep` scales with the trigger; 64k test. Spec 3; Task 2.
5. Read-only helper cannot run tests: helpers without `files` only read; spec and guidance fixed. Spec 2 "Smallest change" and "Prompt text".
6. Guards are not "write only there": `Policy.writeOnly` in the `isWrite` branch, sibling guards kept for the shell, shared files go to the parent; risk text corrected. Spec 2; Task 4a; Risks.
7. Helpers bypass approvals, hooks, logging: open through `openSubagent`. Spec 2 "Run"; Task 4b.
8. Helper spend: added to `debit` live, logged in `turn_ended` like `pre.cost`, capped by `usdRoom` not `maxUsd`; old risk line removed. Spec 2 "Money"; Task 4b.

Non-blocking:
- Tool list fact (memory backend tools each turn): spec "Facts".
- Playbook subagents get no loader: spec 1 "Subagents".
- `mods/README.md:460` path: the reference is gone from v2 (the bare-name rule now goes through `itemOf`); the right path is `packages/server/src/mods/README.md:460`.
- Recorded 0113d7b constant: replaced by a control in the same test. Spec 1 "Measure"; Task 3 proof.
- Skill still whole after a clear: spec 1 "Accept"; Task 3 proof (pure and engine).
- xsv cost for no gain: no whole build in helpers, build-lock wait in the report. Spec 2 "Real bench idea"; Task 5.
- xsv offline-build and `subagentApprovals` pre-checks: Task 5 "Pre-checks"; spec 2.
- Figlet fake job path: spec 4 step 1; Task 0 files.
- Figlet verdict bars: spec 4 "Verdict bars"; Task 0.
- Noise rule (2 or more of 3 means luck): spec 4 step 4; Task 0 step 4.
- `agentCall` if chain to a table: Task 4b.
- Helpers paragraph folded into `30-parallel.md`, no `35-helpers.md`: spec 2 "Prompt text"; Task 4a.
- Task 4 split into 4a and 4b: table, Task 4a, Task 4b, "Order".
- Input plus `maxOutput` open question: spec 3; Task 6; "What I would NOT do".
- Claude Code not checked on disk: spec 1 "Other harnesses" says nothing depends on it.
