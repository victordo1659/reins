**Verdict: approve with fixes.** The design is sound: unloading rides on the clear, the tool list stays fixed, and the clear point is one pure function. But 8 issues block the build, and each has a small fix below. I checked every file:line claim against 0113d7b. The figlet facts in WSL (`~/jobs-pb`, `figlet.cpp`) I could not reach, so those are unchecked.

## Blocking

1. **Unloading drops skills and playbooks the agent is still following.**
   - A skill or playbook is used by reading it, not by calling it. Under the "stale" rule (spec 1, Rule), its body goes after 8 quiet assistant messages while the agent is still working from it.
   - The note says "load it again before you use it", but the agent never "uses" a skill through a call, so it will not know to reload.
   - Fix: pass 1 unloads only items that can be called (`mcp`, `tool`). Use the rows in `SOURCES` that have `call` (`finder.ts:103,123,164`) as the data. Skills, playbooks and blocks keep today's age-only clearing.

2. **The "use" rule writes tool names and id formats into the loop.**
   - It needs to know that `reins_call` is the caller and `id` is its argument. It also has to handle bare names: `resolve` accepts `mcp__x__y` for `mcp:mcp__x__y` (`finder.ts:278`), on the load side as well as the call side.
   - The engine cannot resolve ids, so either it hardcodes names or matches badly. That breaks "no tool name in the loop code" (spec 1).
   - Fix: add one host callback on `OpenOptions` (`fake-engine.ts:44-81`), for example `itemOf(tool, args) => { id, unloadable } | undefined`. The session implements it with `resolve` plus the `SOURCES` flag from issue 1, and `unwrap`/`knownItem` (`session.ts:1827-1860`) already do this resolving. The engine turns each call into an id once and passes plain data to `clearOldResults`, which stays pure.
   - Drop the `unloads` field from `AgentToolSpec`.

3. **The cache can break more than once per clear.**
   - When the clear cannot reach its 55% target, `real > trigger` holds again soon, and every later fire changes only a little in pass 2. Pass 1 then adds a new break each time a load turns stale.
   - Item 3 makes this happen for real (issue 4).
   - Fix:
     - Run pass 1 only on a call where pass 2 also cuts at least one block.
     - Add an assertion to `loop-unload.test.ts` that counts cache breaks with unloads on and requires the same count as the same run with unloads off. Reuse the prefix check from `loop-clear.test.ts:175`. The plan has no break-count test today; it checks only that `tools` is identical.

4. **The clear point misbehaves on windows under about 100k, not 55k.**
   - The target is 0.55 × 0.75 × W = 0.41W. The floor after a full clear is 30k of protected results (`compact.ts:67`) plus the system prompt and tools, which `seen.real` counts. Call that about 40k.
   - So for W under about 97k, the clear never reaches its target and fires again after every few k of growth, each time a full cache miss. Today it never fires on those windows, so "no worse" (spec 3) is wrong.
   - 128k chats can also hit this late in a long chat: the target is 52.8k, and stubs and call inputs pile up.
   - Fix: scale the protected part with the trigger, the same shape as `tailBudget`: `keep = min(CLEAR_KEEP_TOKENS, floor(trigger * 0.2))`. Add a test with a 64k window that asserts few breaks.

5. **A read-only helper cannot run tests.**
   - `mode: 'read-only'` blocks every shell command (`policy.ts:58-63`), but spec 2 says read-only helpers "run tests".
   - Fix: helpers without `files` only read (Read, Grep, Glob). Fixing a test group needs `files`. Correct the spec and the guidance text.

6. **"May write only there" is not what guards do.**
   - Guards set to the siblings' files leave every unlisted shared file (`Cargo.toml`, `main.rs`, module lists) open to all helpers at once, so their edits race.
   - Guards also refuse any shell word that names a sibling's path, reads included (`policy.ts:82-92`). The plan's risk "the shell is not fenced, a helper can rm a sibling's file" is wrong: only globs, variables and parent folders get through.
   - Fix:
     - Add `Policy.writeOnly?: string[]`, checked only in the `isWrite` branch (`policy.ts:73-80`), one line next to `guardHit`.
     - Keep the sibling guards for the shell.
     - The guidance says shared files belong to the parent after the join.

7. **Helpers would bypass approvals, hooks and logging.**
   - The cited `run.ts:1072-1075` is `ownSubagent`, the terminal fallback ("No host opener").
   - A raw `getEngine().open` from `session.ts` gets no `onApprove`, no hook members, no engine rows in the chat log, and no `fence()`.
   - Fix: open each helper through `openSubagent` (`session.ts:894-947`) with a made-up step and title. It already does `capCheck`, `subagentApprovals`, `hookMembers`, `fence(o.policy())` and logging under a step.

8. **The helper spend plan has no place to land, and the parent's spend guard misses it during the turn.**
   - Folding helper cost into the parent's `TurnResult.cost` breaks the per-engine totals (`putEngineTotal`, `session.ts:973`).
   - `openSubagent` drops `maxUsd` on the live loop (`session.ts:923-925`), so `maxUsd = left/n` does nothing there.
   - Fix:
     - Reuse the `debit` pattern (`session.ts:279, 791, 1102-1123`). Add each helper's cost to `debit` as it lands, so the parent's `usdRoom` sees it live. Log it in `turn_ended` the way `pre.cost` is logged.
     - Cap each helper through `usdRoom`, not `maxUsd`.
     - This also removes the plan's risk "parent sees helper cost only at turn end".

## Non-blocking

**Facts to correct**
- "The tool list never changes during a chat" is not quite true: the memory backend's tools are read again every turn (`engine.ts:659-669`). It does not affect the design.
- Playbook subagents get no loader (`openSubagent` passes no `agentTools`/`onAgentTool`, and the backend tools are `'off'`, `session.ts:918-925`). So "the same rule applies inside each" (spec 1, Subagents) has nothing to act on there.
- `mods/README.md:460` is really `packages/server/src/mods/README.md:460`.

**Tests**
- Task 3, S2 compares against a constant recorded at 0113d7b. That breaks on any prompt change and is not a red/green test inside the code.
  - Fix: run a control in the same test with the host callback off (today's behavior) and compare the two.
- Add a test that a loaded skill is still whole after a clear (follows issue 1).

**Helpers on xsv may cost more for no gain**
- One Rust crate in one folder means one `target/`. Cargo makes builds wait on its lock, a sibling's half-written file breaks everyone's build, and the box has 2 CPUs and 3 GB.
- Fixes:
  - Write helpers are told not to run the whole build; the parent builds after the join.
  - The bench report counts how long helpers waited on builds.
- Before spending $15 to $25:
  - Check that the xsv image can build with only `api.anthropic.com` reachable (`task.toml` allowlist): `cargo build --offline` with the crates it needs.
  - Check the default of `subagentApprovals`. A deny default would stop helpers' writes in the bench.

**Figlet investigation (the plan reaches a verdict with these fixes)**
- `evaljob.sh` cannot take a patched tarball: it copies from `~/jobs-pb/$job/*/verifier/submission.tar.gz` (`evaljob.sh:10-11`), yet the plan uses it "as it is".
  - Fix, no code: put the patched tar in a fake job folder, `~/jobs-pb/cmatsuoka__figlet.202a0a8-reinsfix-<t>/x/verifier/submission.tar.gz`. `task=${job%%-*}` still works.
- Write the verdict bars down before running:
  - Patched score 80 or more: the lead is confirmed.
  - 72 or less: ruled out.
  - Between: partial, and step 2 sorts the rest.
- The noise rule "1 run of 3" is unclear. Say: of 3 runs, 2 or more with the `FIGLET_FONTDIR` read means luck; 1 or fewer means a habit.

**Style and size**
- `agentCall` routes tools through an if chain (`session.ts:1768-1771`). Since Task 4 touches it, make it a name-to-handler table.
- Fold the helpers paragraph into the rewrite of `30-parallel.md` rather than adding `35-helpers.md`, so every chat's prompt grows by one paragraph, not two.
- Task 4 is too big for one builder after these fixes. Split it:
  - 4a: the spec, `checkTasks` limits, guidance, the find test, and `Policy.writeOnly` with its pure test.
  - 4b: `callHelpers` through `openSubagent`, the debit, and `session-helpers.test.ts`.
- Clear point, an open question only: the trigger counts input tokens only. Some providers refuse a request when input plus `maxOutput` is over the window, and today's 150k default on 200k models already has that edge. Note it; do not change it in W30.
- Claude Code was not checked on disk (spec 1 says so). Fine, since nothing in the design depends on it.

**Confirmed against the code**
- `compact.ts`: 67-68, 71, 79-116, 91-94
- `engine.ts`: 139, 153, 693, 726-727
- `session.ts`: 725, 736-743, 1004, 1012, 1084, 1761, 1917, 1928, 1942
- `agent-tools.ts`: 16, 51, 108-113, 130, 150-191
- `finder.ts`: 121, 162, 255, 285-297
- `fake-engine.ts:34-42`, `settings.ts:32-34`, `claude-sub/mod.json:47-50` (1M windows), `loop-clear.test.ts:132,146`
- `spawns.py` already unwraps `reins_call`, so adding `reins_helpers` to its `SPAWN` set is one word.
- xsv's hidden tests are grouped by subcommand (`tests.json`).
- Hermes: `tool_search.py:273` and `context_compressor_prune.py:33`.