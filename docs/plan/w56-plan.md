# W56 "Playbooks that do the work": plan

Branch feat/w56-playbooks from main 37801aa. File and line facts were read at 37801aa. Chat rows were read (read only) from the owner's `~/.reins/reins.db`. No code was changed.

## 1. What works today and what is only text

| Part | State | Where |
|---|---|---|
| `reins_load playbook:template-milestone` gives its steps and skill names | works | finder.ts playbook row; server.ts:890-898; template-load.test.ts |
| `reins_load skill:x` gives the skill's text | works | session.ts:2698-2703 |
| In a watched run, each step gets the text of its `skills:` | works | core/src/run.ts:1115-1121 |
| Helpers run at once, each held to its own `files` | works | session.ts:2846-2948 |
| The `always:` rules of a playbook followed in the chat | **lost**: `stepsIn` keeps only the `>` lines | agent-tools.ts:322-326 |
| Steps over 2,000 characters | **cut** (the new milestone has 2,158) | agent-tools.ts:321 |
| "Tell each builder to follow test-driven-development" | **only text**: a helper has no `reins_load` | session.ts:1194-1197 (tools only with a `kit`) |
| Milestone as a watched run | **cannot fan out**: helpers answer "Not now" in a run. Yet the guidance says to run a playbook "when it has several phases", which the milestone has | session.ts:2297; 20-playbook.md |
| Milestone build by `reins_parallel` | **stops the milestone**: the agent must end its turn, and only a copy the fix loop gave up on writes back to the chat | end of `callParallel`, session.ts; server.ts:618-625 |
| Builders in their own worktrees | **only text**: no step says how. `files: [".worktrees/t1/**"]` passes `checkTasks` (tried) | agent-tools.ts:189 |

What the real chats show:
- 69cc951c767d (B7): the agent named template-add-feature in its answer, with no `reins_load` at all.
- d8de79f3d3b8 (the fixes in a row): it did load test-driven-development (row 19), so the brief is not quite right there. It never called `reins_helpers`, although the fixes fall into groups with no shared file.

## 2. Decisions

1. **The playbooks are followed in the chat**, not as a run. Guidance and steps say so. In a run they still work, one task at a time.
2. **Builders are `reins_helpers` in worktrees under `.worktrees/`**, all of a wave in one call. Not `reins_parallel`.
3. **A helper task takes `skills`.** Reins puts those skill texts in front of the helper's prompt, so a builder really gets test-driven-development.
4. **`always:` rules show when a playbook is loaded**, and the steps limit goes from 2,000 to 8,000 characters. Both hold for saved playbooks too.
5. **Reviews go to two read-only helpers.** The helpers call takes 2 to 6 tasks, and a read-only helper runs no commands, so the lead writes the diff to a file with `git diff --output=` (PowerShell's `>` writes UTF-16, which Read refuses).
6. **B6:** smoke never shows the window. Tried, see T2.
7. **B2:** for Edit, send the lines around the match, not the whole file. For Write, keep the refusal. See T3.
8. **B5 is real.** Give the result in the running turn. See T4.

### Prompt size

`prompt-size.test.ts` today: **8,905** (chars/4, budget 9,005). Computed from the exact texts below:

| Change | Tokens |
|---|---|
| 20-playbook.md | +6 |
| 30-parallel.md | +28 |
| Names rule | +20 |
| `skills` field on `reins_helpers` | +40 |
| **After, about** | **9,000 (+94, limit +200)** |

T5 measures the real number. The playbook texts cost nothing until loaded (milestone about 620 tokens, build task about 270).

## 3. Texts

Same `always:` block in both files (front matter as today):

```
always:
  - Never open a real desktop window or move the real mouse in a test.
  - Never run npm ci or npm install unless the user asked for it.
  - Never run a build and a typecheck at the same time.
  - Read a file in this chat before you edit it.
  - Run only the tests the change touches, never the whole suite.
```

**milestone.reins.md**

```
## phase plan
skills: writing-plans
> 1. Plan. Load skill:writing-plans with reins_load now and follow it. Write the plan to a file in the project: the tasks in waves, the exact files of each task (no file in two tasks of a wave), and the test that fails first. Commit it on a branch of its own, never on main, and never push.

## phase review the plan
skills: requesting-code-review
> 2. Review the plan, once. Load skill:requesting-code-review with reins_load now. Give the plan's path to two helpers that only read (one reins_helpers call, no files): one checks every file and line it names, one looks for missed asks, missing tests and a file in two tasks. Fix the plan.

## phase build
skills: dispatching-parallel-agents, using-git-worktrees, test-driven-development
> 3. Build. Load skill:dispatching-parallel-agents and skill:using-git-worktrees with reins_load now. For each task run git worktree add .worktrees/<task> -b <branch>-<task>, and put .worktrees/ in the file that git rev-parse --git-path info/exclude names. Skip the install step of that skill. Then give all tasks of the wave to reins_helpers in ONE call. Each gets files [".worktrees/<task>/**"], skills ["test-driven-development"], and a prompt with its folder, the whole task text and the rules above. Build a wave of one task yourself. If Reins answers "Not now", build the tasks here one at a time: load skill:test-driven-development first.

## phase merge
> 4. Merge. No skill. Read the diff of each worktree and commit it there, then merge the branches into yours one by one. Run the tests the merged change touches, then the typecheck. Start the next wave from the merged branch.

## phase final review
skills: requesting-code-review
> 5. Final review, once. Load skill:requesting-code-review if this chat has not. Run git diff --output=.worktrees/review.diff <start>...HEAD. Give that file and the plan to two helpers that only read: one looks for bugs, one for missed asks and broken rules. They list real problems only, each with its file and line.

## phase fix
skills: test-driven-development
> 6. Fix, one round. Load skill:test-driven-development with reins_load now. Group the problems by file. Give the groups that share no file to reins_helpers in one call, with their files and skills ["test-driven-development"]; fix the rest here. Each fix starts with a failing test. Run the touched tests, then the typecheck. Remove the worktrees. Report what changed, what passed and what is open.
```

**build-task.reins.md**

```
## phase tests first
skills: test-driven-development
> 1. Load skill:test-driven-development with reins_load now and follow it. If the task is a list of separate fixes, group them by file and give the groups that share no file to reins_helpers in ONE call: each with its files, skills ["test-driven-development"], and a prompt with the whole fix text and the rules above. Do the rest here. Write the test first, run it, and see it fail for the reason the task names.

## phase build
> 2. Make the smallest change that passes the test. No new skill.

## phase check
> 3. Run the tests the change touches, then the typecheck. When one fails and the cause is not plain, load skill:systematic-debugging with reins_load before you try a fix.

## phase report
> 4. Report in a few lines: the files changed, the tests added and seen failing, what passed, and what is open.
```

**template-build-task/mod.json** description: `Builds one task or a list of separate fixes: a failing test first, the smallest change, the affected tests, a short report.`

**20-playbook.md**, whole: `A playbook is a saved way to do a large job. Load one with reins_load to read its steps, then follow them in this chat. Run it as a watched run (reins_call with id playbook:<name>, which runs it with reins_run_playbook) only when the user asks for a run: inside a run Reins refuses helpers.`

**30-parallel.md**, after "...asks for subagents, helpers or parallel work.": ` A list of separate fixes or review findings counts: group them by file and hand out the groups that share none.`

**Names rule**, `namesBlock` (finder.ts:399), after "call a tool with reins_call.": ` Naming one is not using it: load it before you start, also when you only plan.`

## 4. Tasks

Each test is written first and seen failing; the report says so. Gate per task: its test files, then `npm run typecheck`, one after the other. Keep CRLF. Leave `no-kind-branch.allow.json` to the lead: run the guard and list the lines it names.

### Wave 1: T1, T2, T3, T4 together (no shared file)

#### T1. The two playbooks

**Files:** `mods/template-milestone/milestone.reins.md`, `mods/template-build-task/{build-task.reins.md,mod.json}`, `mods/guidance-claude-code/{20-playbook,30-parallel}.md`, `finder.ts` (rule text only), `agent-tools.ts` (321-326 only), all in packages/server/src. Tests in packages/server/test: `templates`, `template-load`, `agent-tools-pure`, `finder`, `guidance`.

**Change:** the texts of section 3. In `stepsIn`: no `>` line still gives `undefined` (skill-save.ts:101 relies on it). Else, when `parseWorkflow(text).workflow?.always` has entries, put `Rules for every step:\n- ...\n\n` in front. `STEPS_MAX = 8000`.

**Tests that fail first:**
- agent-tools-pure: `stepsIn` of a file with two `always` entries starts with `Rules for every step:`; with `always: []` it is as today; no `>` line gives `undefined`. The cut test (219) moves to 8,100 characters.
- template-load: loading each playbook shows all five rules, its last step (`Remove the worktrees`; `4. Report`) and no `(cut)`. Line 15 takes the new words `Load skill:writing-plans`.
- templates: both files parse with no error and hold the same five `always` entries; every `skills:` name also stands in its step as `skill:<name>` or `"<name>"`.
- finder: `namesBlock` holds `Naming one is not using it`. guidance: the text holds `inside a run Reins refuses helpers`.

**Done:** those five files, session-loader, discovery and skill-save tests pass.

#### T2. Desktop smoke never shows a window (B6)

**Files:** `desktop/main.mjs`, `desktop/tray.mjs`, `test/desktop-tray.test.ts`.

**Tried** in a temp copy of a packed app, with a temp home and the first three changes below:
- The page rendered with `isVisible()` false and no `show` event. Ctrl+K, Escape and Ctrl+W reached the hidden page, so the key check still works.
- 3 runs: 2 gave SMOKE OK. The first one, on a fresh copy, gave `SMOKE FAIL: memory`. The cause was not proven; a slow cold start is likely.

**Change:**
1. tray.mjs: `export const showAtStart = (argv) => !argv.includes('--smoke') && !argv.includes('--hidden');`. main.mjs:116 becomes `if (showAtStart(process.argv)) win.show();`.
2. `show()` (main.mjs:29) does nothing when `smoke`: `second-instance` and `activate` call it too.
3. Before `requestSingleInstanceLock` (18): when `smoke`, `app.setPath('userData', path.join(process.env.REINS_HOME ?? fs.mkdtempSync(path.join(os.tmpdir(), 'reins-smoke-')), 'electron'))`, with `import os from 'node:os'`. Today smoke shares the lock of the owner's running Reins: it would quit, and the owner's real window would pop up.
4. Smoke counts `show` events and reads `win.isVisible()` at the end. Either one prints `SMOKE FAIL: the window was shown` and exits 1.

**Tests that fail first:** `showAtStart` is false for `--smoke`, `--hidden` and both, true for neither; the text of main.mjs has `win.show()` only in `show` and behind `showAtStart`.

**Done:** desktop-tray and desktop-update tests pass. No builder runs smoke or npm. The lead (or the Desktop CI job) runs `npm run pack` and `npm run smoke` after the merge: SMOKE OK, no window.

#### T3. A refused Edit shows the lines (B2)

**Files:** `packages/server/src/loop/tools.ts`, `packages/server/test/loop-w29-tools.test.ts`.

**How the guard works:** `mustRead` (tools.ts:151-163) compares the file's time with the time Read saw. Any Read counts, even of a few lines. The real log has 6 "not read" refusals, all Edits. In 5 of them the agent read the file and sent the same `old_string` again, and it worked. So the extra round trip bought little.

**Pick:** Edit shows the lines. It is safe because:
- nothing is written on the refused call;
- the path, home, hard link, size and approval checks have already passed;
- `old_string` must match exactly one place, so the agent already knows that text;
- the lines are redacted as Read's are.

Write keeps the refusal: it replaces a whole file, so the agent must really read it.

**Change:** in Edit, where `mustRead` gives words (407):
- If the file is plain UTF-8 and `old_string` is found exactly once (line ends compared as `\n`), answer with an error that holds the numbered lines from 60 before to 60 after the match, through `ctx.redactAll`. Then set `ctx.reads` to the time of the bytes just read (`got.st`).
- Words: `<file> has not been read in this chat (or: changed since you read it), so nothing was changed. The lines around old_string are below and count as a read. If the edit is still right, send the same call again.`
- No match, more than one, not UTF-8, or over 12,000 characters: today's refusal, and the file is not marked. 12,000 stays under `SPILL_AT` (20,000, engine.ts:42), so the answer is never cut.

**Known limits, for a comment:** a second Edit of that file in the same reply now runs, as an Edit after a Read in the same reply does today. A user rule that blocks only Read does not see these lines, as with Grep today.

**Tests that fail first:** an unread file gives the numbered lines, stays unchanged, and the same Edit then works; the same for a file changed after the read; CRLF works. Tests that guard the rest: no match, two matches and a very long line keep `Read it first` and stay unread; a saved key in the lines is redacted; Write is still refused after a refusal with no lines. Lines 217 and 242 take the new words.

**Done:** loop-w29-tools and the other `loop-*tools*` tests pass.

#### T4. Results of background work reach a running turn (B5)

**Files:** `packages/server/src/server.ts` (666-679, 703), `packages/server/src/session.ts` (`SessionDeps` near 161; the engine open near 1026), `packages/server/test/background-wake.test.ts`.

**It is real.** Chat e0d9178dc6ee:

| Row | Time | What |
|---|---|---|
| 518 | 17:27:40 | `bg_started` b5, two helpers |
| 747 | 17:29:30 | `bg_ended` b5; the chat is still in its turn |
| 784 | 17:31:44 | agent: "Helpers are still writing. I'll wait for their report." |
| 785, 793 | 17:31:44, 17:32:49 | `Start-Sleep` 60 s, then 90 s |
| 1030 | 17:55:36 | `turn_ended` |
| 1035 | 17:55:39 | the wake message with b5's results |
| 1044 | 17:55:45 | `turn_ended`: "Both helpers had already finished ... So this changes nothing", $0.068 |

The agent had checked the helpers' files, not their log, so "skip the wake if the log was read" would not have helped. The real fault is that nothing told it b5 had ended: one extra turn and 150 s of sleep. The other helpers set in the log (b2, chat 7f56a7c33040) ended after its turn, so that wake was needed.

**Change:** the engine already asks the host for notes after each tool round (`hostNotes`, engine.ts:1164), and session.ts does not use it. No engine edit.
- SessionDeps: `endedWork?(id: string): string[]`.
- Engine open: `hostNotes: (final) => (final || run ? [] : deps.endedWork?.(id) ?? [])`. Not on the final answer: that costs a round, the same as a wake.
- server.ts: `endedWork` takes this chat's `pendingWakes` entry, deletes it, writes the row `Background b5 ended. Its result went to the agent in this turn.`, and returns the redacted `wakeText`. It returns nothing while closing, parked, or with an open park item (the test in `flushWakes`). Build the text in one function that both use.
- It holds for shell jobs too: same queue, same waste.

**Tests that fail first:** job b1 runs; the second turn calls a command that ends b1 and stays 1.5 s more, then answers. The next request holds `[Reins: background job b1 ended`; no `by: 'reins'` message comes in the next second; the new row is there once. The same with two jobs gives one text. All existing wake tests pass unchanged: their turns end with no tool round after the job ends.

**Done:** background-wake, helpers-background, ask-wake, park-api and loop-host-notes tests pass.

### Wave 2, after the merge of wave 1

#### T5. Helpers get skill texts, and the loading check

**Files:** `packages/server/src/agent-tools.ts` (72-77, 148, `checkTasks`), `packages/server/src/session.ts` (`callHelpers`), `packages/server/test/{agent-tools-pure,session-helpers,prompt-size}.test.ts`, new `packages/server/test/playbook-wiring.test.ts`.

**Change:**
- `reins_helpers` task field: `skills: { type: 'array', items: { type: 'string' }, description: 'Skills whose text this helper gets, like test-driven-development. It cannot load one itself.' }`. `AgentTask.skills?: string[]`. `checkTasks` takes it only with `HELPERS_LIMITS` (also when roles are on): a list of texts, a leading `skill:` dropped, doubles dropped. `reins_parallel` still refuses it.
- `callHelpers`: before the helper's prompt, after the project rules, put each skill's text (`findCtx().skills()` and its `readSkill`, so a user-only skill is never sent). One that is missing gives `The skill <name> is not installed here.`, as a run does. The start note gets ` Skills sent (<names>).`

**Tests that fail first:**
- agent-tools-pure: `skills` is kept for helpers, refused for parallel, refused when it is not a list of texts.
- session-helpers: the child's prompt holds the skill's text before `You are helper 1 of`; a missing one gives the sentence; the note names it.
- playbook-wiring (`bootLoop`, temp home with a `test-driven-development` skill whose body holds a marker). Turn 1 loads `playbook:template-build-task`, then `skill:test-driven-development`: the next request holds the five rules, then the marker. Turn 2 calls `reins_helpers` with two tasks and `skills`: both helper requests hold the marker, and a task without `skills` does not.
- prompt-size: `BUDGET` is the measured total plus 100, with old and new number in the comment. Stop and tell the lead if the growth is over 200.

**Done:** those files plus session-roles, helpers-overlap and fake-engine-agent tests pass.

A scripted model cannot prove that a real one chooses to load. That is the lead's run.

## 5. The lead's real run

After the merge and a build. Set up a scratch project: an empty folder, `git init`, a `package.json` with `{"type":"module","scripts":{"test":"node --test"}}`, one commit, a branch `work`. New chat there, auto-approve on, owner's usual model. Exact prompt:

> Plan and build this as a milestone, with tests. A small notes tool in plain Node, no packages: src/store.mjs saves and loads notes as JSON in a file; src/search.mjs finds notes by word, best match first; src/export.mjs turns notes into Markdown; then src/cli.mjs with add, find and export on top of them. Work on your own to the end and report.

It names no skill and no playbook on purpose. List the rows (read only):

```
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(require('os').homedir()+'/.reins/reins.db',{readOnly:true});for(const r of db.prepare('select seq,type,data from session_log where session_id=? order by seq').all(process.argv[1])){const d=JSON.parse(r.data||'{}');if(d.type==='tool_call'&&!d.step&&/reins_|PowerShell|Bash/.test(d.tool)||r.type==='note'||r.type==='message'||r.type==='turn_ended')console.log(r.seq,r.type,d.tool||'',JSON.stringify(d.input||d.text||'').slice(0,200))}" CHAT_ID
```

Look for, in this order:
1. `reins_load playbook:template-milestone`, then `skill:writing-plans` before the plan file is written.
2. One `reins_helpers` call with two tasks and no `files` (plan review).
3. `git worktree add` three times, then ONE `reins_helpers` call with three tasks, `.worktrees/` files and `skills`. Notes say `Skills sent (test-driven-development)`.
4. Merge commits, the tests, a second review by two readers, one fix round, the worktrees gone.
5. Every skill the final answer names has a `reins_load` row or a `Skills sent` note.
6. No `npm ci`, `npm install`, push, or commit on main. No turn that says "this changes nothing".

Fail: item 1, 3 or 5 is missing. Write down which step, and fix the words of that step first.

## 6. Files shared with W53, W54, W55

- `packages/app`, `mods/computer`, `loop/engine.ts`: **none touched**.
- `server.ts` (T4) and `session.ts` (T4, T5): W55 will likely edit both for its route and live figures. Its plan did not exist yet when this was written. Our parts are the wake queue, one `SessionDeps` line, one line at the engine open, and `callHelpers`.
- W54's plan names none of our source files as its own.

## 7. Open choices, with my pick

| Choice | Pick |
|---|---|
| Let helpers run inside a watched run | No. It touches the run's money and stop rules; a milestone of its own. |
| Milestone commits, though the general guidance says "Do not commit unless asked" | Yes, on its own branch, never pushed. Merging worktrees needs commits. |
| Allow one helper alone (today 2 to 6) | No. Reviews use two readers with different eyes. |
| Refuse `npm ci` and `npm install` in the shell (from the B6 notes) | Not now. The rule is in the playbooks; a hard block needs a way to know the user asked. The owner can add it on the Rules page. |
| Reins loads the first step's skill by itself with the playbook | No. Try the words first; do it if the real run fails at item 1. |
| Tests in a worktree with no `node_modules` | Node finds the main folder's packages above it. In a workspace repo such as Reins, linked packages can point at the main folder's code, so the merge step's tests are the ones that count. |


## Lead fixes after the review (these win over the rest of the plan)

- BLOCKING 1 (T1), 2 (T5) and 3 (T1): do each fix exactly as the review says, with its test.
- NON-BLOCKING: all accepted. T2 sets `process.env.REINS_HOME` itself to the temp folder, and leaves out the show-event counter. T3: set the read mark only after the tool batch, so a later Write in the same reply is still refused.
- T2 must not run the smoke, old or new: it opens a real window today. Prove it with a unit test on the start options; the lead runs the smoke later when the owner is there.
- The lead does the real run (section 5) after the merge, not a builder.
- Tests: only the files your task names or touches.

The review, verbatim:

**Verdict: fix 3 blocking points, then build.** The task split is sound: no two tasks in a wave share a file. The B2, B5 and B6 designs match the code. No builder task opens a window or moves the mouse. This was a read-only review and I ran no tests.

## BLOCKING

**1. `docs/plan/w56-plan.md:75` and `:86`: work the lead does itself is never committed.**
- Step 3 says "Build a wave of one task yourself", and the "Not now" path also builds here. Step 4 only commits inside worktrees.
- The next wave's `git worktree add` starts from HEAD, so it misses that work. Step 5's `git diff <start>...HEAD` misses it too, so the final review never sees it.
- The lead's own real run hits this, because `src/cli.mjs` is a wave of one.
- **Fix:** in step 3, after both "build it here" cases, add "commit it on your branch". In step 6, add "Commit the fixes" before the report.

**2. `docs/plan/w56-plan.md:213`: user-only skills would be sent to helpers.**
- The plan says `findCtx().skills()` never returns one. It does: `usableSkills` (`agent-tools.ts:347`) checks only `read`, `problem` and `shadowedBy`.
- The `!s.userOnly` filter is in the finder's skill row (`finder.ts:98`), which this path skips.
- `readSkill` (`session.ts:2628`) also uses `find(...)!`, so a missing name throws instead of giving the "not installed" sentence.
- **Fix:** in `callHelpers`, first look up `skills().find((s) => s.name === n && !s.userOnly)`. If there is none, use the sentence. Add a user-only case to the session-helpers test.

**3. `docs/plan/w56-plan.md:108`: T1's done check cannot pass.**
- `guidance.test.ts:219-221` needs `reins_find` in `20-playbook.md`. The new text does not have it.
- Today's file does not have it either, so by reading, this test is already red on main.
- **Fix:** start the text with "Find one with reins_find, load it with reins_load to read its steps, ...". Count the extra tokens.

## NON-BLOCKING

**Playbook texts**
- **`:82`, missing folder:** `git diff --output=.worktrees/review.diff` fails if `.worktrees/` does not exist, which happens when every wave had one task. Tell the agent to make and exclude the folder before step 5.
- **`:78` and `:86`, late cleanup:** worktrees stay until step 6, so root test runs (`node --test`, vitest name filters) can also pick up the copies' tests. Remove each worktree right after its merge, and delete `review.diff` at the end.

**T2 (smoke)**
- **`:145`, half isolated:** if `REINS_HOME` is unset, only `userData` moves. The server still uses the real home (`cli.ts:39`). `smoke.mjs:7` always sets it, so only a direct `Reins.exe --smoke` is affected. Setting `process.env.REINS_HOME` itself to the temp folder covers both.
- **`:140`, unexplained failure:** 1 of 3 trial runs gave `SMOKE FAIL: memory`. Run the old build a few times on fresh copies too, so a new flake is not blamed on a cold start.

**T3 (refused Edit)**
- **`:171`, limit understated:** a Write of that file later in the same reply also runs now, not only a second Edit. Today both are refused. Name it in the comment, or set the read mark only after the tool batch.

**T5 and tests**
- **`:218`, not fail-first:** turn 1 of playbook-wiring already passes once T1 is merged. Only turn 2 (`skills` on helpers) fails first. Say so, so the builder does not report a false red.
- **`:219`, not fail-first:** the prompt-size change is a budget update, not a failing test.

**The lead's real run**
- **`:234`, script hides what it should show:** the filter drops `Write` rows, so "before the plan file is written" cannot be checked. The 200-character cut will usually hide `files` and `skills` on `reins_helpers`. Add `Write|Edit` to the filter and print about 2,000 characters.

**Can be left out**
- **`:146`, the show-event counter:** `showAtStart` plus the guard in `show()` already cover it. Keep only the final `win.isVisible()` check if you want a smaller change.

**Owner asks**
- All six items in the brief are covered. Item 1 is only half done until blocking point 1 is fixed.
- No existing feature is lost. Watched runs still work, one task at a time.
- I could not check the claim about W54 (`:251`), because no W53 to W55 plan is in this worktree.