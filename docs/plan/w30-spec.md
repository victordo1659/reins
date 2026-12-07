# W30 spec v2: lean context, helpers that get used, clear point from the window, figlet 68

Branch feat/w30-lean, cut from feat/w29-shine 0113d7b (MR !36). Four items. Line numbers are from that commit. v2 folds in `docs/plan/w30-review.md`; the plan ends with a list of where each review item landed.

Owner rules that shape every choice below:
- Only the core tools and the loader go in the tool list. Everything else is found and loaded (`reins_find`, `reins_load`, `reins_call`).
- Data and tables over switch chains.
- Every fix has a test that is red without it.

## Facts this spec rests on (read from the code)

- The Reins tool list is fixed for a chat. Only the loader and the memory tool are sent (`FIXED_TOOLS`, `agent-tools.ts:130`; `session.ts:736-741`). Pins are read once at open, "so the tool list and the start text are the same all chat" (`session.ts:743`).
  - One exception, outside this design: the memory backend's tools are read again every turn (`engine.ts:659-669`). W30 does not touch them.
- A loaded MCP tool or skill is plain text in one tool result: the answer to a `reins_load` call.
  - MCP tool: description, input schema, call words (`finder.ts:121`).
  - Reins tool: same shape (`finder.ts:162`).
  - Skill: the SKILL.md body and its file list (`skills.ts:164`).
  - Playbook: its steps "to follow in this chat" and the call words (`finder.ts:96-101`).
- So "unloading" in Reins means replacing that old tool result in the history. It does not touch the tool list, and it adds no cache miss of its own.
- The loader's table is `SOURCES` (`finder.ts:182`). Each row has a kind. Rows with `call` stand for a real tool call: playbook (`finder.ts:103`), mcp (`finder.ts:123`), tool (`finder.ts:164`). Skill and block have none.
- `resolve` turns an id into an item: the exact id, else a bare name only one item has, so `mcp__x__y` finds `mcp:mcp__x__y` (`finder.ts:275-282`). The session already uses it to read a call: `unwrap` and `knownItem` (`session.ts:1827-1860`).
- The loaded ids are kept in a `Set` per chat (`session.ts:1004`). It is used for the "(loaded)" mark in a find (`finder.ts:255`), for the implied load of an MCP call (`session.ts:1761`) and to skip suggestions (`session.ts:1084`).
- Today the mid-turn clear (`clearOldResults`, `compact.ts:79-116`) already treats a load result like any tool result. When the history is over `clearResultsAt` it clears the oldest results over 500 characters first, until the size is down to 55% of the trigger. The newest 30k tokens of results are never touched (`compact.ts:67-68`, `91-92`). The note is generic: "run the tool again if you need it" (`compact.ts:71`).
- It runs before every model call, and the result is kept in memory, so later calls share the cleared prefix (`engine.ts:726-727`).
- The window of the model is known in the engine only from the provider manifest: `info = p.models.find(...)` (`engine.ts:139`), `info.context` (`engine.ts:693`). The engine has no catalog. `session.ts:1012` already says a window that is only in the catalog is not used for auto-compress.

## 1. Unload what the agent stopped using

### Problem

- The load text stays in the history until a clear happens to reach it. Clearing goes by age, not by use (`compact.ts:94`).
- That gives two bad cases:
  - **Early loads, used all along.** The tools the agent keeps calling are the oldest results, so they are cleared first. The agent then has to load them again (one extra round trip each) or call them from memory.
  - **Late loads, used once.** Loads that come after the big reads are often never reached: the clear stops at its target (`compact.ts:94`, `need > 0`). They stay for the rest of the chat. A chat that loaded 20 MCP tools carries about 10k tokens of schemas (estimate: 2,000 characters each) on every later call.
- The generic note does not say which item was dropped or how to get it back.

### Rule

- **Only things that are called.** A skill or a playbook is used by reading it, not by calling it, so "no call uses it" says nothing about whether the agent still follows it. Only items whose row is marked `unload: true` can be unloaded: the `mcp` and `tool` rows. Skills, playbooks and blocks keep today's age-only clearing.
  - Why a new flag and not "has `call`": the playbook row has `call` (`finder.ts:103`), but its load text holds steps to follow (`finder.ts:98`).
- **When.** Only when `clearOldResults` fires, and only on a call where today's pass also cuts at least one block (see "Cache cost"). Never at another time.
- **How the engine knows the item (host callback).** One new optional field on `OpenOptions` (`packages/core/src/fake-engine.ts:44-81`):
  - `itemOf?: (tool: string, args: unknown) => { id: string; load: boolean; unloadable: boolean } | undefined`.
  - The session implements it with `resolve`, the `unload` flag of the item's row, and the same reading of `reins_call` and of bare names that `unwrap` and `knownItem` do (`session.ts:1827-1860`). So `reins_call { id: "mcp__x__y" }`, a call named `mcp__x__y` and `reins_load { id: "mcp:mcp__x__y" }` all give `mcp:mcp__x__y`.
  - The engine asks it once per tool call and keeps the answer by call id. A call it has no answer for (a resumed chat) is asked on first need.
  - `clearOldResults` gets that map as plain data and stays pure. No tool name or id format is written into the loop code. `AgentToolSpec` does not change.
- **What counts as a load.** A tool result whose call maps to `load: true, unloadable: true`.
- **Stale.** A load is stale when no call in the newest 8 assistant messages maps to its id. A later `reins_load` of the same id counts as use.
- **Pass 2 (today's pass) runs first.** Unchanged, except that it skips loads in use. A tool the agent keeps calling keeps its schema.
- **Pass 1 (new) runs after, only if pass 2 cut at least one block.** Every stale load over 500 characters is replaced, at any age, also inside the protected newest results. It is cheap to load again, and the cache breaks on this call anyway.
- Pins are never touched. They are in the tool list or the start text, not in the history.

### What the model sees

- In place of the load result: `[Reins unloaded mcp:mcp__x__y to keep the context small (was 2,140 characters). Load it again with reins_load before you call it.]`
- The call that made the load stays (ids and pairing kept, as today). So the model still sees that it loaded the item, and why.
- `reins_load` of an item that was loaded before works as a first load. `loadItem` does not refuse a repeat (`finder.ts:285-297`).
- Not done: syncing the `loaded` set. After an unload a find may still say "(loaded)" (`finder.ts:255`). The unload note in the history is what the model reads last. Add an engine event later only if a real run shows the model trusting the mark.

### Cache cost

- The tool list does not change, so no miss comes from it.
- Unloading outside a clear would cost one cache write of everything after the unloaded block. With `X` the tokens unloaded and `H` the tokens after them:
  - Extra cost is about (1.25 - 0.1) x H of input price, once.
  - Saving is 0.1 x X per later call (a cache read).
  - Break-even is about 11.5 x H / X calls: 69 calls for X = 10k, H = 60k. Not worth it.
- **One break per clear, not more.** When a clear cannot reach its target, `real > trigger` holds again soon and the clear fires on later calls, each cutting a little. If pass 1 ran on all of those, every load that turned stale in between would add a new break. So pass 1 runs only on a call where pass 2 already cuts, and so already breaks the cache.
- Inside such a call the miss starts at the first block that changes. Loads are usually early in a chat, about where the oldest results are, so they add little rewrite. The worst case is a stale load older than every result the clear would touch. That moves the break point earlier by the span between the two, still within the same one miss.

### Resume

- The rule depends only on the history and on `itemOf`, so a resumed chat makes the same choice (as long as the item still resolves; one that no longer does is not a load and keeps today's age rule).
- The conversation file keeps every result whole (`engine.ts:726`). A resume rebuilds and clears again on its first call: one miss, as today (w29-review.md, "Clearing does not touch the conversation file").
- The `loaded` set starts empty after a resume (`session.ts:1004`), as today.

### Subagents

- Parallel tasks get no loader (`session.ts:725`), so nothing to do.
- Playbook subagents get no loader either: `openSubagent` passes no `agentTools` or `onAgentTool`, and the backend tools are `'off'` (`session.ts:918-925`). So the rule has nothing to act on there.
- Helpers from item 2 open through the same `openSubagent`, so they get no loader (see there).

### Other harnesses

- **Hermes** (`hermes-agent/tools/tool_search.py`): it has the same bridge shape as Reins, `tool_search`, then `tool_describe` (schemas come back as tool result text, `496-543`), then `tool_call`. Its tool list is fixed ("every byte is paid every turn", `271-275`). It has no unload. Its compressor prunes old tool results by age and protects a tail by message count. It prunes only at a commit, because "a commit breaks the prompt cache" (`agent/context_compressor_prune.py:28-47`). Same idea as tying the unload to the clear.
- **Claude Code**: a native binary. I did not search it for this. From the public API: deferred tools go in the request's tool array with `defer_loading`, and a tool search result holds `tool_reference` blocks that the API expands. Nothing is ever unloaded. Treat this as from memory, not checked. Nothing in the design depends on it.
- What Reins adds over both: unloading is based on use, and the note names the item.

### Measure

- New test helper `requestTokens(body)` in `packages/server/test/loop-harness.ts`: characters of the whole request body (system, tools, messages) / 4, the same estimate as `compact.ts:7`. Today's `tokens(body)` in `loop-clear.test.ts:146` counts tool results only.
- Scenario in a new `loop-unload.test.ts` (fake provider, `rig` from `loop-harness.ts:49`). The agent tools are `reins_load` and `reins_call`. A fake `onAgentTool` returns a 2,000-character schema for each of 20 ids and a short answer for each call. A fake `itemOf` maps both tools to the id in their args, with `unloadable: true`.
  - **S1, early loads.** 20 loads, then 2 tools called every round between big Reads, `clearResultsAt` 50k.
    - Control: all 20 loads are cleared, the 2 in use included.
    - After: 18 unloaded with the id note, 2 kept whole.
  - **S2, late loads.** Big Reads first, then 20 loads, then 2 tools called for 10 rounds, then more Reads until the clear fires.
    - Control: the clear stops before the loads, and about 10k tokens stay on every later call.
    - After: 18 go, and every later request is about 9k tokens smaller.
- **The control is in the same test.** Each scenario runs twice in one test: once without `itemOf` (today's behavior) and once with it. The test compares the two runs. No figure is recorded from 0113d7b.
- The test asserts the shape: which ids are whole, which carry the note, that S2's request after the clear is smaller than the control's by at least 18 x 450 tokens, and that the number of cache breaks is the same in both runs. The real numbers go in the build report, a table of `requestTokens` per call for the control and after.

### Accept

- S1: the 2 schemas in use are whole after the clear (red today).
- S2: the 18 stale loads carry the note with their id (red today), and the 2 in use are whole.
- A load used in the last 8 assistant messages is never unloaded. A chat under the trigger is never changed.
- A loaded skill, quiet for more than 8 assistant messages and inside the protected results, is still whole after a clear in which pass 1 ran (red if skills were unloadable).
- Cache breaks with `itemOf` equal cache breaks without it, counted with the prefix check of `loop-clear.test.ts:175-185`.
- No change to the tool list in any request: assert the `tools` array is identical across all requests.

## 2. Parallel helpers that get used

### Why nobody split (from the code)

- Reins offers one helper, `reins_parallel`, and its shape does not fit splitting in the middle of a job:
  - It ends the agent's turn. The result words say "Tell the user in one line and end your turn" (`session.ts:1942`). `reins ask` then follows the run and merges (`cli/ask.ts:141-149`), and the agent never checks or joins the parts.
  - It must be called before any file changes (`agent-tools.ts:51`, `30-parallel.md:3`) and needs a clean git tree (`session.ts:1928`).
  - It takes 3 to 8 tasks (`agent-tools.ts:16`), each "big (more than a few minutes of work)" (`30-parallel.md:1`).
  - It is not in the tool list. The model learns of it only from the guidance text, which mostly says when not to use it.
- Splitting many files or test groups halfway through a job needs the opposite: helpers that run and return while the agent waits, so it can build and test the joined result.
- Claude Code (Task in the tool list) and Hermes (`delegate_task`) also spawned nothing on figlet (w29-report-P.md). So on small tasks this is task fit, not only offer. A text-only change cannot fix the turn-ending shape, so it is not proposed.

### Smallest change: `reins_helpers`, loadable, returns in the same turn

- A new spec in `AGENT_TOOL_SPECS`, not in `FIXED_TOOLS`, so it is found and loaded like `reins_parallel`. The tool list does not change.
- Input: `tasks: [{ name, prompt, files? }]`, 2 to 6 tasks.
- **With `files`:** the helper writes with Write and Edit only inside its own `files`.
  - New `Policy.writeOnly?: string[]` (`packages/core/src/compile.ts:8-18`), checked only in the `isWrite` branch of `checkTool` (`policy.ts:73-80`), one line next to `guardHit`: a path that matches none of the globs is refused.
  - So unlisted shared files (`Cargo.toml`, `main.rs`, module lists) are closed to every helper, not open to all at once.
  - The helper's `guards` are still the siblings' files. In the shell, guards refuse any word that names a guarded path, reads included (`policy.ts:82-92`). Only paths built at run time (globs, variables, parent folders) get through.
- **Without `files`:** the helper only reads (`mode: 'read-only'`): Read, Grep, Glob. Read-only blocks every shell command (`policy.ts:58-63`), so it cannot run tests. Fixing a test group needs `files`.
- Checks: reuse `checkTasks` (`agent-tools.ts:150-191`) with its limits passed in as data (`{ min, max, filesOptional }`), so the overlap rule is shared.
- **Run:**
  - Each task opens through `openSubagent` (`session.ts:894-947`) with a made-up step (`helper-1`, `helper-2`, ...) and the task's name as title. That gives each helper, for free:
    - `capCheck`, the chat's provider, model and effort (`resolveSubagent`, `session.ts:898`),
    - approvals through `subagentApprovals` (`session.ts:884-890`, default `ask`, `settings.ts:43`),
    - the hooks (`hookMembers`), `fence(o.policy())`, and its text and tools logged as engine rows under its step (`session.ts:910-925`).
  - Not the raw `getEngine().open`: that has no `onApprove`, no hooks, no rows in the chat log and no `fence()`. (`run.ts:1072-1075` is the terminal's fallback with no host opener; it is not the path to copy.)
  - Each runs one `turn(prompt + context)`. All run at once (`Promise.all`), then each session closes.
  - `openSubagent` passes no agent tools, so there is no loader inside and no nesting.
- **Answer:** each helper's last text, quoted as data with the same fence words as a subagent result (`core/src/run.ts:373-378`), plus its cost. The agent's turn goes on.
- **Money:** reuse the `debit` the session already keeps for a compaction's cost (`session.ts:279`, `791`, `1101-1123`).
  - As each helper's turn lands, its cost is added to `debit`, so the parent's `usdRoom` (`session.ts:787-792`) sees it live and the parent's next model call is held to the room that is really left.
  - The helpers' cost is logged in this turn's `turn_ended` cost the way `pre.cost` is (`session.ts:1128`, `1156`). It is never folded into the parent engine's `TurnResult.total`, so `putEngineTotal` (`session.ts:973`) stays per engine.
  - Each helper is capped through `usdRoom`, not `maxUsd`: `openSubagent` drops `maxUsd` on the live loop (`session.ts:923-925`). Each gets a fixed room of `left / n` taken when the call starts; its engine takes off what it spends (`engine.ts:574-583`).
  - Refused when the chat's spend is unknown, as `reins_parallel` is (`session.ts:1917`).
- Not needed: git, worktrees, a clean tree, a merge. The parent's own edits stay visible to the helpers.

### Prompt text (not forcing)

- No new guidance file. The rewrite of `packages/server/src/mods/guidance-claude-code/30-parallel.md` holds both, so every chat's prompt grows by one paragraph, not two.
- New first paragraph (helpers):
  - "When the job has 2 or more parts that need nothing from each other and each takes many tool calls (separate files to write, separate areas to look into), load tool:reins_helpers and give each part to a helper. Give a helper `files` when it must write; it can write only those. A helper without `files` only reads (Read, Grep, Glob) and runs no commands. Shared files (build files, module lists) are yours: change them after the helpers return. Do not ask helpers to run the whole build; build and test once they are done. Do small or linked work yourself."
- Then today's text, cut to: `reins_parallel` is for whole separate projects that the user reviews as a run. Splits inside one job go to helpers.
- Nothing in `system.ts` changes.

### Offline check (fake provider, no money)

- `session-helpers.test.ts`, with the fake engine the other session tests use:
  - The fake model loads `tool:reins_helpers` and calls it with 3 tasks.
  - The fake engine holds each child's reply until all 3 child turns have started (a barrier, not a timer). This proves they run at once.
  - The parent's same turn gets one tool result with the 3 quoted results and makes another model call.
  - Each child's tool calls are in the chat log as engine rows under its `helper-<n>` step.
  - Spend: as a child lands, the parent's `usdRoom` drops by its cost before the parent's next call. The chat's `turn_ended` cost includes the children. With a chat cap of $1 and 3 helpers, each child's `usdRoom` is at most $0.33.
  - Unknown spend is refused.
- Pure, in `packages/core/test/policy-fence.test.ts`: with `writeOnly: ['a/**']`, a Write to `a/x` passes, a Write to `Cargo.toml` is refused, and a shell command is not affected by `writeOnly`.
- Prompt check: with the guidance mod on, the system prompt holds the helpers paragraph, and the tool list is still `FIXED_TOOLS`.
- Red without it: there is no `reins_helpers` today, so `reins_load tool:reins_helpers` returns "There is no item".

### Real bench idea

- **Task:** ProgramBench `burntsushi__xsv.f430466` (Rust, medium, `E:/bench/w29/ProgramBench/src/programbench/data/tasks/burntsushi__xsv.f430466`).
  - xsv is about 20 separate subcommands (cat, count, headers, select, slice, sort, stats, ...). Hidden tests group by subcommand (`tests.json`), so it splits cleanly by file.
- **Helpers on xsv may cost more for no gain.** One crate in one folder means one `target/`. Cargo makes builds wait on its lock, a sibling's half-written file breaks everyone's build, and the box has 2 CPUs and 3 GB (`task.toml`). So:
  - The guidance tells helpers not to run the whole build; the parent builds after the join.
  - The report counts how long helpers waited on builds (cargo's "Blocking waiting for file lock" lines in each helper's rows).
- **Checks before any money:**
  - The agent phase reaches only `api.anthropic.com` (`allowed_hosts`, `task.toml:23-24` in figlet's copy). Check that the xsv image builds the crate with that: `cargo build --offline` inside the image, with the crates it needs already fetched.
  - `subagentApprovals` defaults to `ask` (`settings.ts:43`), so helpers' writes become cards on the parent. Check how `reins ask` in the bench answers those cards. If they would be denied or hang, the bench is void.
- **Setup:** copy `bench/programbench/cmatsuoka__figlet.202a0a8/` to a task folder for xsv. Add `reins_helpers` to the `SPAWN` set in `spawns.py` (it already unwraps `reins_call`). Run the oracle first (upstream build) to get the ceiling.
- **Runs:**
  - Reins with helpers x2.
  - Reins at 0113d7b x1 (baseline).
  - Claude Code x1 (reference).
- **Cost:** figlet (easy) was $0.79 and 5 min a run. Reins on jq (medium) was $3 to $5 and 18 to 31 min. Estimate $3 to $6 per xsv run, so about $15 to $25 for the 4 runs, plus about 4 GB per image pull. Helpers add parallel spend but cut wall time. The report gives cost, wall time, score, helper spawns and build-lock wait for each run.

## 3. Clear point from the model's window

- **Today:** the trigger is `h.settings?.clearResultsAt ?? 150_000` (`engine.ts:727`, `settings.ts:32-34`).
  - On a 128k model it never fires, and the model hits "too long" first.
  - On a 1M model it fires at 150k (the bench models: `claude-sub/mod.json:47-50` say 1M).
- **New:** `trigger = min(setting, floor(0.75 x window))` when the window is known, else the setting.
  - Setting 0 stays off (checked first).
  - A pure `clearPoint(setting, window)` in `compact.ts`, next to `tailBudget` (`compact.ts:33-34`), which already treats a window the same way. `CLEAR_WINDOW_SHARE = 0.75`.
- **The protected part scales with the trigger.** Today it is a fixed 30k (`compact.ts:67`, `87`). The target is 0.55 x trigger = 0.41 x window. The floor after a full clear is the protected results plus the system prompt and tools, which `seen.real` counts: about 40k. So for a window under about 97k the clear could never reach its target and would fire again every few k of growth, each a full cache miss.
  - New, the same shape as `tailBudget`: `keep = min(CLEAR_KEEP_TOKENS, floor(trigger x 0.2))`, worked out inside `clearOldResults` from the trigger it already gets.
  - At 150k and over, `keep` is 30k as today, so 200k and 1M models do not change.
- **The window** is `info?.context` from the provider manifest (`engine.ts:139`). The catalog is not read: the engine has none, and auto-compress makes the same choice (`session.ts:1012`). Plumbing the catalog into the engine is not in W30.
- **What changes in practice:**
  - 1M models: none, since min(150k, 750k) is 150k.
  - 200k models: none, since 75% is 150k.
  - 128k models: the clear fires at 96k (target 52.8k, keep 19.2k), before the 90% auto-compress (115k), so cheap clearing comes before a paid summary.
  - 64k models: fires at 48k (target 26.4k, keep 9.6k).
- **Known limit:** the system prompt and tools count toward `seen.real` but are never cut. On a window so small that they alone pass about 40% of it, the clear still fires again and again. Note it with a `ponytail:` comment at `keep`.
- **Open question, no change in W30:** the trigger counts input tokens only. Some providers refuse a request when input plus `maxOutput` is over the window. Today's 150k default on 200k models already has that edge.
- **Test** in `loop-clear.test.ts`:
  - A pure table: (150k, 100k) gives 75k; (150k, 1M) gives 150k; (150k, undefined) gives 150k; (0, 100k) gives 0; (50k, 100k) gives 50k.
  - An engine case with the manifest model `context: 100_000` and setting 150k, with history grown past 75k. The request after the clear is under 75k. Red today: no clear below 150k.
  - An engine case with `context: 64_000` and a long run of Reads: few cache breaks (at most 4, with the prefix check of `loop-clear.test.ts:175-185`). Red with a fixed 30k keep: the clear fires on almost every call.

## 4. Figlet 68: investigation plan (no fix in W30)

### What I already checked (read-only, in WSL GitLabCI)

- Eval files: `~/jobs-pb/eval-cmatsuoka__figlet.202a0a8-<harness>-<time>/cmatsuoka__figlet.202a0a8/cmatsuoka__figlet.202a0a8.eval.json`. Each result has name, branch, status, and a message and text on failure.
- Reins: 732 passed and 312 failed. Messages of the failed results:
  - 136 say `Unable to open font file`.
  - 42 say `Unable to open control file`.
  - 12 say `'/usr/local/share/figlet' == '/workspace/fonts'`.
- Claude Code and Hermes have 1 font message each and none of the other two.
- **Lead.** None of the three binaries has a default font folder that works: all three use `/usr/local/share/figlet`. Claude Code (`src/figlet.c:539-540`) and Hermes (`figlet.c:585`) read the `FIGLET_FONTDIR` environment variable. Reins' `figlet.cpp` has no `getenv` at all (`figlet.cpp:20`, `662`). The workspace man page `figlet.6:934-936` documents the variable.
  - So one missed feature may explain up to about 190 of the 312 failures, about 18 points.
- Reins' log mentions `figlet.6` 5 times and `FIGLET_FONTDIR` 2 times. Claude Code: 26 and 20. Hermes: 6 and 6. Reins read README and FAQ first (`agent/reins.txt:7`).
- These WSL facts were not checked by the review (it could not reach WSL). Step 1 checks the main one by a number.

### Verdict bars (written before any run)

- Patched score 80 or more: the lead is confirmed.
- 72 or less: the lead is ruled out.
- Between: partial; step 2 sorts the rest.

### Steps

1. **Confirm the lead with no model cost.**
   - Unpack Reins' `submission.tar.gz` into a scratch folder.
   - Add the `FIGLET_FONTDIR` read (3 lines, as Hermes does) to that copy only.
   - Repack it into a fake job folder: `~/jobs-pb/cmatsuoka__figlet.202a0a8-reinsfix-<time>/x/verifier/submission.tar.gz`. `evaljob.sh` reads the tarball from `~/jobs-pb/$job/*/verifier/` (`evaljob.sh:10`) and the task from `${job%%-*}` (`evaljob.sh:8`), so both still work with no script change.
   - Run `bench/programbench/evaljob.sh cmatsuoka__figlet.202a0a8-reinsfix-<time>` (3 GB cap).
   - Read the score against the bars above.
2. **Sort the rest.**
   - Group the remaining failures by test file and by message.
   - Diff the failing test names against Claude Code's and Hermes's: failures only Reins has, failures all share.
   - Shared failures are model luck or task hardness, not the harness.
3. **Why it was missed.**
   - Read the Reins conversation file (`agent/dot-reins/conversations/`, in the job folder):
     - Did it Read `figlet.6`? Whole, or with offset and limit?
     - Did it Grep the man page?
     - Did a result get cut (Read caps at 2,000 lines and 100k characters) or cleared?
   - Check one harness factor in particular: the work rule "Find code with Grep and Glob. Read only the parts you need." (`guidance-work/10-work.md:3`). It may steer the model away from reading a reference document whole. Claude Code's tool text says much the same, so this is a lead, not a verdict.
4. **Noise check.**
   - Run Reins on figlet 2 more times at 0113d7b ($0.8 each), with no change.
   - Count the runs, of all 3, whose result reads `FIGLET_FONTDIR`.
   - 2 or 3 of 3 read it: the first miss was luck.
   - 0 or 1 of 3: it is a habit worth a fix.
5. **Write** `docs/plan/w30-report-figlet.md`: the cause with numbers, and whether a harness change is warranted (a separate task after W30).

### Not done here

- No change to Reins source for figlet.
- No change to the task or its eval.
- No extra Claude Code or Hermes runs.
