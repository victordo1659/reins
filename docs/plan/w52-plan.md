# W52 "Finds what fits": plan

Branch feat/w52-discovery from main 45c4108. Worktree E:/coding/reins-wt-w52. Every file:line fact below was read at 45c4108. The Hermes sources were read in place (read only). The owner's home was read only: `~/.reins/reins.db` settings, `~/.reins/mods/skills-hermes/mod.json` (`"read": true`), and the SKILL.md heads under `C:/Users/Admin/AppData/Local/hermes/skills`.

## 0. What was measured, and the cause

### 0.1 The owner's catalog (read only, 2026-12-21)

| What | Count | Where |
|---|---|---|
| Hermes skills the agent reads (`.archive` and `node_modules` left out) | 166 | `skills-hermes` user copy says `"read": true` |
| Skills in `~/.reins/skills` | 0 | folder is empty |
| MCP servers active in Reins | 0 | no `~/.reins/mcp-cache` (server.ts pool `cacheDir`); `mcp-hermes` only offers on Browse |
| Playbooks the agent sees | 4 templates (blank, fix-tests, add-feature, explain) | `packages/server/src/mods/template-*` |
| Blocks | 13 | step mods with `provides.steps` |

### 0.2 Ranking on the real 166 skills

A scratch copy of `scan` (finder.ts:226-261, BM25 k1 1.2, b 0.75) was run over the real descriptions (`spike/tmp/w52-measure.mjs`, git-ignored, deleted after). Top 6 for **"plan and build feature X with tests"**:

| Variant | Top 6 |
|---|---|
| today's words | brainstorm-plan-delegate-execute, template-blank, template-fix-tests, claude-tier-delegation-pipeline, test-driven-development, template-add-feature |
| with a plural/-ing/-ed stem | brainstorm-plan-delegate-execute, template-add-feature, template-blank, claude-tier-delegation-pipeline, build-live-game, using-git-worktrees |
| stem plus the two new playbooks (section 4) | brainstorm-plan-delegate-execute, **template-milestone**, template-add-feature, **template-build-task**, template-blank, claude-tier-delegation-pipeline |
| stem, new playbooks, name words counted 3 times | same as above, writing-plans still out |

Why: the real descriptions share almost no words with the message. `writing-plans` is "Use when you have a spec or requirements for a multi-step task, before touching code" (no "plan", "build", "feature" or "test"). `test-driven-development` is "TDD: enforce RED-GREEN-REFACTOR, tests before code." Lexical ranking alone **cannot** put both in a top 6 for that message, on this home or in Hermes (its plugin is the same lexical BM25; `skill-retrieval/SKILL.md` "Limitations" says so). What makes Hermes reliable is the names list plus the MUST rule (prompt_builder.py `_render_skills_index`, the `## Skills` text), and the model reads the names.

So W52 does three things, in this order of weight: (1) every name plus the rule in the system prompt, (2) the playbook that fits names its skills on its own line, so the per-message block carries writing-plans and test-driven-development when the milestone playbook fits, (3) a light stem so "plan" meets "plans" and "tests" meets "test". The proof test (T3) checks exactly this path; it must not use a fixture where the two skills rank by luck.

Other results from the same run (stem plus new playbooks): "the login test fails, find the bug" gives template-fix-tests, dogfood, template-add-feature, systematic-debugging, test-driven-development, unity-blender-mcp-session. "run these 4 tasks in parallel" gives orchestrating-parallel-implementers, simplify-code, tool:reins_parallel, dispatching-parallel-agents, gws-tasks, systematic-debugging. "yo" and "thanks, looks good" give nothing (without the stem "looks" is not a stop word and "thanks, looks good" brought up media-use).

### 0.3 Root causes (checked in code)

| # | Cause | Where |
|---|---|---|
| 1 | The guidance tells the agent to search **playbooks only**: "Before you start a job, look for a saved playbook that fits: call reins_find with a few words and kind playbook". The Opus run did exactly this. | mods/guidance-claude-code/20-playbook.md:1 |
| 2 | The system prompt names no item: only counts ("Installed here: 166 skills, ... None is loaded. Find one with reins_find ..."). Tests pin "names none". | finder.ts:362-367; session.ts:962, 988; skills-hermes.test.ts "PIN: 400 skills"; session-skills.test.ts:83-89; agent-tools.test.ts:195-196, 472-474 |
| 3 | A find with a kind shows other kinds **only when the kind has zero hits**. kind=playbook had 3 template hits, so no skill was ever shown. | finder.ts:280-285 |
| 4 | The per-message hint is off by default (W49 F1), and when on it needs 2 rare words in the name and first line (`strong`), so a skill with one shared word never shows. | settings.ts:52-53; finder.ts:237-239, 258, 339 |
| 5 | The hint path lists items from disk on every message: `playbooks()` calls `workflows(cwd)`, which reads each playbook file (`readFileSync`, `loadWorkflow`, `savedFiles`), and `templates()` reads each template file. | session.ts:1377 (`items(findCtx())`), 2616; server.ts:784-790, 794-813 |
| 6 | The saved-playbook match sends a playbook's **steps** with the message (against brief item 4). | session.ts:1364-1372; agent-tools.ts:350 `playbookFor` |
| 7 | A loaded template shows no steps: templates carry no `steps` field, so `reins_load playbook:template-x` gives one header line and "Run it with". | server.ts:784-790; finder.ts:111 |
| 8 | The review starts only when a plain turn ends. | session.ts:1585 |
| 9 | Inside a playbook run, `reins_helpers` and `reins_parallel` answer "Not now: this chat is running a playbook. Do the job in this chat." A playbook cannot fan out while it runs; it can when its steps are followed in the chat. | session.ts:2281; agent-tools.ts:29 |

## 1. Decisions

| Thing | Decision |
|---|---|
| Names list | In the `skills` slot of the system prompt (system.ts:46, after project files, before memory), built once per engine open from the same item list the counts line reads. Every item of every row of `SOURCES`, grouped by row, names only, sorted by name, no cut. Cache: the slot is taken once at open (session.ts:988) and never changes in the chat, so the prefix stays the same across turns. |
| Group words | A new `group` field on each row of the table (`Skills`, `Playbooks`, `MCP tools`, `Reins tools`, `Blocks`). No switch on kind anywhere. A row with no item has no line. |
| Rule | One copy, at the top of the names block. 20-playbook.md loses its "kind playbook" search line (cause 1) so nothing contradicts it. 40-save.md already says patch and save, so the rule does not repeat it. |
| Per-message block | New `fits()` in finder.ts: the same `scan`, no `strong` floor, a hit needs a trigger, an exact name, or a BM25 score above 0 from words that are not stop words. Best 6. Skips loaded and attached items only (no "already suggested" skip: the block is this message's best fit). Same guards as today: path words dropped (finder.ts:337), block names never "named" (256), `tool:reins_parallel` never offered (327). `suggest()` stays as it is for its two other callers (learn-pass.ts:176, session.ts:2536). |
| Its list | A catalog snapshot `catalog: Item[]` taken in `openEngine` right after `tools.ready` (session.ts:960-962) and used by the names block and by `fits()` on every message. No disk read on a message. ponytail: an item added mid-chat shows in the names and the block from the next engine open; `reins_find` sees it at once. |
| Stem | In `scan` only (docs, query, `rare`, `short`): strip a final `ies` to `y`, `ing`, `ed`, or `s` (not `ss`), then one of a doubled last consonant. `stands()` (names and triggers) keeps whole words, so finder.test.ts:211 still holds. In a message (`whole` false) stop words do not score. ponytail comment: English suffixes only; a real stemmer if users write in other languages. |
| Playbook skills | A playbook item gets `uses?: string[]` from its file's `skills:` lines (new `skillsIn(text)` next to `stepsIn`, agent-tools.ts:322). Its block line and its load name them. A name that is not installed is said, never dropped. |
| Setting | `suggest.onMessage` stays the key; default becomes `true`. A checkbox on Settings > Safety next to "Always loaded in a new chat". Off: no block and no `Suggested` row; the names list stays (it is not per message). |
| Saved-playbook match | Deleted (`playbookFor` and its call). A saved playbook now shows in the names and the block like any item; its steps come only from `reins_load`. learn-signals.ts:67 keeps reading the old note rows. |
| Find with a kind | One more line when other kinds match too: best 3 of the other rows, ids only. |
| Mid-turn review | `onLive` (session.ts:576) calls the review check after each tool result of the chat's own line, plain turn only, not held by `reins ask`. Only the review starts there, never the learn pass. Same bar (`reviewEvery`), same slot (one at a time), its own engine, its own `loaded` set (session.ts:2339), so it never touches the running turn. |
| Built-in playbooks | Two template mods, bundled like the other four: `template-build-task` (order 35) and `template-milestone` (order 45). Templates get `steps` and `uses` (cause 7). The milestone says what to do when Reins answers "Not now" inside a run (cause 9). |
| Engines | Only the loop engine reads the `skills` slot (loop/engine.ts:752); the fake engine records it. Unchanged. |
| Clients | The block is made in `turnReply` (session.ts:1364-1383). The app route and the channel host both send through the `message` action (server.ts:259, `s.message`), and `reins ask` drives the same server, so one code path serves app, CLI and Discord. |

## 2. Words in the prompt and on screen

No em dashes anywhere.

**Names block** (system prompt, after the counts line, one blank line between):

```
Before you reply, scan the installed names below. If a skill, playbook, tool or mod fits the job even in part, load it with reins_load and use it: follow a skill, follow or run a playbook, call a tool with reins_call. Lean toward using one, even for a job you already know how to do: it holds how the owner wants that job done. Go on without one only when nothing here fits. Load by the name shown, or kind:name when two share a name.
<installed>
Skills: <name>, <name>, ...
Playbooks: <name>, ...
MCP tools: <name>, ...
Reins tools: <name>, ...
Blocks: <name>, ...
</installed>
```

The counts line stays word for word (finder.ts:366), so the `^Installed here:` tests hold.

**Per-message block** (in front of the user's text, `---` between, as today at session.ts:1380):

```
[Reins note, not from the user] The installed items that best fit this message, best first. If one fits even in part, load it with reins_load and use it.
- <id>: <one line, cut at 100 characters as today>
- playbook:template-milestone: <one line>. Uses skills: writing-plans, test-driven-development, dispatching-parallel-agents, using-git-worktrees, requesting-code-review.
```

A used skill that is not installed: `Uses skills: writing-plans, test-driven-development (not installed here)`. The chat row stays `Suggested: <id>, <id>.` (finder.ts:348).

**Find with a kind**, one more last line before the state notes: `Other kinds that match: skill:writing-plans, skill:test-driven-development, tool:reins_parallel.` No line when none match.

**Playbook load** (finder.ts:109-114), one line after the header when `uses` is set: `Skills its steps use: writing-plans, test-driven-development. Load each with reins_load before its step.` A missing one gets ` (not installed here)` after its name.

**20-playbook.md**, whole new text: `A playbook is a saved way to do a large job. Load one with reins_load to read its steps. If it fits, follow its steps in this chat. Run it as a watched run only when it has several phases: call reins_call with id playbook:<name> (that runs it with reins_run_playbook).`

**Review prompt**, first sentence when mid-turn (review.ts:74): `You are a background reviewer. The chat below is still in a long turn; review what it has done so far.` The rest is unchanged.

**Settings > Safety** checkbox: `Suggest installed items that fit each message`.

## 3. Cost: tokens and time

| What | Before | After (estimate; T3 and the lead measure) |
|---|---|---|
| Owner "yo", input tokens (usage row) | 15,376 (W49) | about 16,400: names of 166 skills, 6 playbooks, 13 blocks and the Reins tools are 3,550 characters (about 890 tokens), the rule about 110 |
| prompt-size.test.ts "yo" (168 generated skills) | 8,175 (BUDGET 8300, prompt-size.test.ts:18) | measured by T3; BUDGET becomes that number plus 100, and the comment says both numbers |
| Per-message block | none (off) | 0 on "yo"; about 170 tokens on a message that matches 6 items |
| New chat first reply, owner PC | 2.0 to 2.5 s (W49) | same: the names come from the list `countsLine` already walks at open (session.ts:962), and one BM25 pass over about 190 items in memory per message |

The lead measures on the owner's PC after merge: a new chat, "yo", the usage row's input tokens, and the time from the message row to the first reply row in session_log (the W49 method, w49-plan.md:7-13). Then a new chat with "plan and build feature X with tests": the first request carries the names block and the block names writing-plans and test-driven-development, and the agent loads at least one item before it edits a file.

## 4. The two playbooks (real format)

Format checked in code: front matter `reins: 1`, `name:`, `always:` as a block list (templates.test.ts:78 wants that for bundled templates); `## phase <title>`; `skills: a, b` on its own line under the heading, at most 5 lower-case names (core/src/nodes/turn.ts:14-30); prompt lines start with `> ` (`stepsIn`, agent-tools.ts:322-326, shows only those). In a run, each named skill's text joins that step's turn, and a missing one says "The skill <name> is not installed here." (core/src/run.ts:1119). The prompts also name the skills so a chat that follows the steps loads them.

`packages/server/src/mods/template-build-task/mod.json`:
```json
{ "reins": 1, "id": "template-build-task", "kind": "template", "version": "1.0.0", "label": "Build a task",
  "description": "Builds one task: tests first, then the code, then the affected tests and the typecheck, then a short report.",
  "order": 35, "file": "build-task.reins.md" }
```
`build-task.reins.md`:
```
---
reins: 1
name: build-task
always:
  - Tests first. Run only the tests the change touches, never the whole suite.
---

## phase tests first
skills: test-driven-development
> Load the test-driven-development skill if this chat has not. Write the tests for this task first and run them: each must fail, for the reason the task names.

## phase build
> Write the least code that makes the new tests pass.

## phase check
> Run the affected tests and the typecheck. Fix what fails, then run them again.

## phase report
> Report in a few lines: the files changed, the tests added, what passed, and anything left open.
```

`packages/server/src/mods/template-milestone/mod.json`:
```json
{ "reins": 1, "id": "template-milestone", "kind": "template", "version": "1.0.0", "label": "Milestone",
  "description": "Plans a milestone with writing-plans, reviews the plan once, builds each task in its own copy with tests first, merges, runs the affected tests, reviews and fixes once.",
  "order": 45, "file": "milestone.reins.md" }
```
`milestone.reins.md`:
```
---
reins: 1
name: milestone
always:
  - Plain words. Run only the tests the change touches, never the whole suite.
---

## phase plan
skills: writing-plans
> Load the writing-plans skill and follow it. Write the plan: tasks in waves, the exact files of each task, and the tests that fail first. Save it in the project.

## phase review the plan
> Review the plan once as a strict reviewer: wrong facts, missing tests, two tasks that change the same file. Fix the plan.

## phase build
skills: test-driven-development, dispatching-parallel-agents, using-git-worktrees
> Build the tasks of each wave. Give each task to a builder in its own copy: reins_parallel for 3 or more big tasks in different folders, else reins_helpers with each task's files. Tell each builder to follow test-driven-development: the failing test first, then the code, then only the affected tests and the typecheck. If Reins answers "Not now", build the tasks one at a time in this chat, the same way.

## phase merge
> Merge the builders' work and settle any conflict. Run only the tests the merged change touches, and the typecheck.

## phase final review
skills: requesting-code-review
> Review the whole diff once as a strict reviewer. List real problems only, each with its file and line.

## phase fix
> Fix the problems from the review in one round. Run the affected tests again. Report what changed, what passed and anything left open.
```

Neither sets `needs: check`: `playbookLookup` refuses the **load** without a test command (agent-tools.ts:331-340, finder.ts:103-104), which would hide the steps. Both show on the new-chat start panel as template buttons, like the other four.

## 5. Tasks

Two waves. Builders work in their own worktree from the wave base. Gate: `node scripts/test-affected.mjs` (affected tests only) and `npm run typecheck`. Each test below is written first and seen failing, and the report says which ones were seen failing.

### Wave 1 (T1, T2, T4 at once; no file is shared)

#### T1. The finder: stem, `fits`, names block, other kinds, playbook skills

Files: `packages/server/src/finder.ts`, `packages/server/src/agent-tools.ts` (line 260 only: the `Playbook` type gets `skills?: string[]`), `packages/server/test/finder.test.ts`.

Facts: `Source` (finder.ts:46-64); rows (85-195); `SOURCES` map (198); `scan` (226-261); `byRank` (264-265); `find` and the zero-hit fallback (268-290); `suggest` (334-341); `hintOf` (344-345); `countsLine` (362-367); playbook row `list` and `load` (101-114); `Playbook` type (agent-tools.ts:260).

Build:
1. `group: string` on each row (section 1 words). `Item` gets `uses?: string[]`; the playbook row's `list` copies `p.skills`.
2. `stem(w)` and a `terms(s)` = `wordsOf(s).map(stem)` used for `docs`, `q`, `rare` and `short` in `scan`; `stands` keeps `wordsOf`. In `scan` with `whole` false, a word in `STOP` adds no score.
3. `export function fits(text, list, skip): Item[]`: path filter as `suggest` (337), `scan(list, words, false, true)`, keep `trigger || named || score > 0`, drop `skip` and `NEVER_SUGGESTED`, `byRank`, first 6 (`FIT_MAX = 6`).
4. `hintOf(list, installed)` gets the section 2 words; a line with `uses` ends `Uses skills: ...`, a name not in `installed` (a `Set` of skill names) gets ` (not installed here)` after the list as section 2 shows.
5. `export function namesBlock(list: Item[]): string`: section 2 text, rows in table order, names sorted, empty string when `list` is empty.
6. `find` with a kind and hits: score the other rows (no `wait`, as at 281), keep `score > 0`, best 3 by `byRank`, add the "Other kinds that match" line.
7. Playbook `load`: the "Skills its steps use" line when `p.skills?.length`, missing ones marked by `ctx.skills()`.

Tests first (finder.test.ts unless said):
- `fits('plan and build feature X with tests', list)` over 40 filler items, a `writing-plans` skill with its real description, `test-driven-development` with its real description, and a playbook `template-milestone` with `uses: ['writing-plans', 'test-driven-development']`: the milestone is in the result, and `hintOf(result, new Set(['writing-plans','test-driven-development']))` contains `Uses skills: writing-plans, test-driven-development.` Fails today (no `fits`).
- `fits('yo', ...)` and `fits('thanks, looks good', filler(400))` are `[]`.
- `fits` returns at most 6 and never `tool:reins_parallel`; a path word does not match (reuse the 251-256 cases).
- stem: `find(ctx, 'plan')` finds `skill:writing-plans`; `find(ctx, 'tests')` finds a skill whose words say "test". Fails today.
- `find(ctx, 'plan feature tests', 'playbook')` with a matching playbook and the two skills ends with `Other kinds that match: skill:writing-plans, skill:test-driven-development.` Fails today (finder.ts:282 only on zero hits).
- `namesBlock(items(ctx))` for the ctx at finder.test.ts:35 holds `Skills: chart, deploy, pdf` and the rule's first sentence, and no `Blocks:` line when there is no block; `namesBlock([])` is `''`.
- 400 skills: `namesBlock` holds all 400 names (no cut).
- playbook load with `skills: ['writing-plans', 'nope']` holds `Skills its steps use: writing-plans, nope (not installed here).`
- The existing `suggest` tests (191-299) pass unchanged except the `hintOf` words test (294-298), which takes the new words.

#### T2. The two playbooks, and templates that carry steps and skills

Files: `packages/server/src/mods/template-build-task/{mod.json,build-task.reins.md}`, `packages/server/src/mods/template-milestone/{mod.json,milestone.reins.md}` (text exactly as section 4), `packages/server/src/agent-tools.ts` (new `skillsIn` right after `stepsIn`, 322-326; T1 edits only line 260, so the hunks do not meet), `packages/server/src/server.ts` (784-790 templates, 794-813 workflows only), `packages/server/test/templates.test.ts`, `packages/server/test/restore-routes.test.ts` (161 only), `packages/server/test/agent-tools-pure.test.ts` (one new `skillsIn` case), new `packages/server/test/template-load.test.ts`.

Facts: templates map (server.ts:784-790) reads `templateText` but sets no `steps`; workflows set `steps: stepsIn(text)` (800) and skill playbooks none (806-812); `listTemplates` order list (templates.test.ts:43-53); bundled id lists (templates.test.ts:73, 78, 114); restore-routes.test.ts:161 lists the four template ids; agent-tools.test.ts's world has `templates: () => []` (238), so it cannot see real templates.

Build: `skillsIn(text)`: every line `^skills:\s*(.+)$`, split on commas, trimmed, deduped, in order. Templates get `steps: stepsIn(text.text)` and `skills: skillsIn(text.text)` when not empty; workflows and skill playbooks get `skills` the same way from the text they already read. The `skills` field on `Playbook` is T1's; until T1 merges, the builder may cast, and the lead drops the cast at merge (say so in the report).

Tests first:
- templates.test.ts: the order list holds `['template-build-task', 35, true, undefined]` and `['template-milestone', 45, true, undefined]` between add-feature and explain; the parse, block-list and fill loops include both ids. Fails today (no such mods).
- templates.test.ts: `parseWorkflow(text('template-milestone'))` has a step whose `attrs.skills` is `writing-plans`, and every `skills:` name matches `/^[a-z0-9][a-z0-9-]{0,63}$/` with at most 5 per step.
- restore-routes.test.ts:161: the six ids.
- agent-tools-pure.test.ts: `skillsIn('## phase a\nskills: x, y\n> go\n## phase b\nskills: y, z\n')` is `['x','y','z']`; `skillsIn('> no skills')` is `[]`.
- template-load.test.ts, on `bootLoop` (skills-index.test.ts:48 style, real bundled templates): a fake turn calls `reins_load { id: "playbook:template-milestone" }`; its result holds `Steps of template-milestone` and `Load the writing-plans skill`. Fails today (cause 7: no steps on a template).

#### T4. The review may also start inside a long turn

Files: `packages/server/src/session.ts` (576 `onLive`, 2315-2325 `reviewSoon`, 2330-2339 `runReview` signature only), `packages/server/src/review.ts` (72-83 `reviewPrompt`), `packages/server/test/session-review.test.ts`, `packages/server/test/review-lessons.test.ts` only if it pins the prompt's first sentence.

Facts: `onLive` logs each engine event (576); `reviewDue` refuses in a run, while one runs, when closed or stopping, for a fenced task, with `review` off (2308); `dueOf` counts the chat's own `tool_call` rows since the mark (review.ts:18-24, `mine` at 14); `reviewSoon` also starts the learn pass when no review is due (2320-2323); the turn-end call (1585) checks `reviewHold`.

Build: `reviewSoon(mid = false)`; with `mid` it starts only a due review and never the learn pass. In `onLive`, after the log: `if (e.type === 'tool_result' && !run && !reviewHold) reviewSoon(true)`. `runReview(due, mid)` passes `mid` to `reviewPrompt`, which picks the section 2 first sentence. ponytail comment at the `onLive` call: one log read per tool result; a counter if it ever shows in a trace.

Tests first (session-review.test.ts):
- `reviewEvery` 2, one plain turn with 3 tool calls: the review's request (its prompt starts "You are a background reviewer. The chat below is still in a long turn") reaches the fake before that turn's `turn_ended` row. Fails today.
- The same turn inside a playbook run: no review request before the run ends.
- The turn's own requests and replies are the same as with `review` off (the review never adds to the turn's messages).
- With `reviewHold` (the `reins ask` path, cli-ask-review.test.ts): no review starts mid-turn.
- At the turn end right after a mid-turn review, no second review starts unless `reviewEvery` more calls came.

Run also: cli-ask-review.test.ts, session-rule-ask.test.ts (both set `reviewEvery: 1`; a fake queue may now be read by the review mid-turn; report any change and why).

### Wave 2 (after wave 1 is merged)

#### T3. The session: names at open, the block on each message, the setting, and the proof

Files: `packages/server/src/session.ts` (960-988 open, 1243 `givenPlaybooks`, 1364-1383 message, 2606-2624 `findCtx` unchanged), `packages/server/src/agent-tools.ts` (delete `playbookFor`, 350 on), `packages/server/src/settings.ts` (52-53), `packages/server/src/server.ts` (144 `RESTORE_KEYS`), `packages/app/src/RestoreSettings.tsx` (87-90 flags), `packages/server/src/mods/guidance-claude-code/20-playbook.md`, and the tests below.

Facts: counts line built at open (session.ts:962) and put in the `skills` slot with pins (988); hint and playbook match (1364-1383); skip set (1376); settings comment and default (settings.ts:52-53); the restore GET returns every `RESTORE_KEYS` key (server.ts:1831-1835) and PUT takes only those (1841).

Build:
1. At open, after `mark('skills ready')`: `catalog = tools ? items(findCtx()) : []`; the slot becomes `[counts, namesBlock(catalog), ...pinTexts]` (empty parts dropped).
2. Message: delete the `playbookFor` block (1364-1372) and `givenPlaybooks`. The hint: `fits(text, catalog, new Set([...loaded, ...attach.map((k) => \`skill:${k.name}\`)]))`, `hintOf(hits, new Set(catalog.filter((i) => i.kind === 'skill').map((i) => i.name)))`. Keep the `Suggested` row and the `!reinsWrote` and `hints` guards. Drop `suggested` if nothing else reads it.
3. `suggest.onMessage` default `true`, comment: "W52 (owner 2026-12-21): on, the 6 installed items that best fit a message go in a note before it, ranked over the list taken at open (no disk read on a message)." Add the key to `RESTORE_KEYS` and the checkbox (section 2 words).
4. 20-playbook.md: section 2 text.

Tests first:
- New `packages/server/test/discovery.test.ts`, on `bootLoop` as skills-index.test.ts:46-73 (real server, bundled templates, fake model): a home with 160 generated skills (skills-index.test.ts:17-31 style, no plan or test words) plus `writing-plans`, `test-driven-development`, `dispatching-parallel-agents`, `systematic-debugging`, `using-git-worktrees`, `requesting-code-review` with their real descriptions (section 0.2). Chat: "plan and build feature X with tests". Request 1: the system text holds `Before you reply, scan the installed names below.` and a `Skills:` line holding `writing-plans` and `test-driven-development`; the user message holds `[Reins note, not from the user]`, a line `- playbook:template-milestone:` and on it `writing-plans` and `test-driven-development`. Second fake turn calls `reins_find { query: "plan build feature tests", kind: "playbook" }`: its result holds `playbook:template-milestone` and `Other kinds that match:` with `skill:writing-plans`. A second chat with "yo": no `[Reins note` in its request. The system text of request 1 and request 2 of one chat are equal (cache-stable). All fail today.
- skills-index.test.ts:47-73: unchanged, and now runs with the hint on by default: still no SKILL.md read after the first reply. Add the same spy for `.reins.md` files: no playbook or template file read on the second message. Fails today with the hint on (cause 5).
- skills-index.test.ts:75-86: flip: on by default (`Suggested: skill:zq-report` on the first message), none after `putSetting('suggest.onMessage', false)`.
- prompt-size.test.ts: print the table, set BUDGET to the measured total plus 100, comment with the old 8,175 and the new number.
- Flip the "names none" pins: skills-hermes.test.ts "PIN" (400 names are in the slot; the counts line itself stays one line, so test `countsLine` as now and add `namesBlock` holds `pinned-skill-399`); session-skills.test.ts:88 (now contains `release-notes`; 89 `hidden-one` still absent, it is `userOnly`); agent-tools.test.ts:195-196 (`small` now present), 473-474 (drop the 1024-byte cap, `ppp` now present; keep 471, 475-476); session-loader.test.ts:585 (drop the 2048-byte growth cap, assert the names block holds `playbook-11`).
- session-loader.test.ts:503-510 (saved-playbook match): delete; agent-tools-pure.test.ts:223-233 `playbookFor`: delete, and drop it from the import at line 3.
- session-loader.test.ts "suggestions on each message" (592 on): new hint words; an item already suggested is suggested again when it still fits; a loaded one is not.
- restore-routes.test.ts:176: the GET holds `'suggest.onMessage': true`.
- One CLI check: in cli-ask-review.test.ts's job (or a new case beside it), the first request of `reins ask` holds `<installed>`.

## 6. What is not done

- No semantic search. The names list is what makes a skill with other words findable; the block helps when words meet.
- No per-category grouping of skills (Hermes groups by folder): Reins groups by kind, as the brief says.
- A playbook run still refuses helpers and parallel (cause 9); the milestone says what to do instead. Letting a run fan out is its own milestone.
- The block does not wait for an MCP server that starts after the chat opened; `reins_find` does (finder.ts:161-169).

## 7. Merge order and the lead's check

Wave 1: T1, T2, T4 merge in any order (T2's cast on `Playbook.skills` goes at the T1 merge; T1 and T2 touch agent-tools.ts in different hunks). Wave 2: T3. After the merge: the affected tests, the typecheck, then the live check on the owner's PC in section 3.

## Lead fixes after the review (these win over the rest of the plan)

Apply BLOCKING B1 to B5 exactly as the review below says, each in the task it names. NON-BLOCKING: 1 accepted (the proof is the names block plus the milestone playbook's Uses skills line; T3's discovery test must also assert writing-plans and test-driven-development appear by name in the first request); 2 yes (the Uses skills list goes after the 100-char cut); 3 fine, say it in the report; 4 yes, add those tests to T3's run list; 5 yes, add the CLI [Reins note assert and the Discord note in the report; 6 yes, T4 reads the one list taken at open, no workflows(cwd) per tool result; 7 say it in T4's report; 8 the lead measures before/after itself; 9 yes, one list taken at open feeds both countsLine and namesBlock. Builders leave no-kind-branch.allow.json to the lead.

The review, verbatim:

## BLOCKING

**B1. The wave 1 gate fails if T1 changes the note's words.** T1 step 4 rewrites `hintOf` (new words, new `installed` argument). But session.ts:1380 still calls `hintOf(hits)`, and two tests outside T1's files pin the old words: session-loader.test.ts:595, 601 and tool-mods.test.ts:227.
- **Fix:** in T1, make `installed?: ReadonlySet<string>` optional and keep the old first sentence. Move the new note words, and the edits to those 3 test lines and finder.test.ts:296, into T3.

**B2. T3's test list misses tests that break when `playbookFor` goes.**
- session-loader.test.ts:516-559 (four tests) read the saved-file paths from the deleted note in `w.sent[0]`. **Fix:** take the paths from `call(w, 'reins_load', { id: 'playbook:add-endpoint' })` instead. The test at 516 then only checks the load.
- :627 says `opens[0].skills` does not contain `zq-report`, but the names block now holds it. **Fix:** check `guidance` only.
- :630-639 ("an item is suggested once") goes against the new "suggested again" rule. **Fix:** flip it as T3 already says for 592, and name these lines.

**B3. Brief item 4 (bodies only through load) has no test that fails today.** The plan only deletes tests.
- **Fix:** replace session-loader.test.ts:503-514 with this: same playbook, same message. `w.sent[0]` holds `- playbook:add-endpoint:` and does not hold `1. Route in src/app.js.`, and there is no `Saved playbook ... fits` note. This fails today.

**B4. No test checks the prompt is stable from one message to the next.** In discovery.test, "request 1 and request 2" are both inside the first turn (request 2 is the `reins_find` tool round).
- **Fix:** send a second user message in the same chat. Assert that its first request has the same system text and tool list as request 1.

**B5. The stem rule is not exact, and it changes `find`, `suggest` and both other callers of `suggest`.**
- With "strip a final `s`", `this` becomes `thi`, `is` becomes `i`, `does` becomes `doe` and `thanks` becomes `thank`.
- T1 step 2 does not say whether STOP is checked before or after stemming. Checked after, `thank` and `thi` score in `fits`, which breaks section 0.2's claim that "thanks, looks good" gives nothing.
- **Fix:** stem only words of 5 or more letters, and keep a stem of at least 3 letters. Check STOP on the raw word. Add this test: `fits('thanks, looks good', [...filler(40), one('skill:ty', 'Write thank-you notes')])` is `[]`.

## NON-BLOCKING

1. **The proof is not the brief's.** The brief wants a top-6 that includes writing-plans and test-driven-development. The plan delivers both names on the milestone's `Uses skills:` line, and section 0.2 argues well why. List it in section 6 as a change from the brief that the lead accepts.
2. **The `Uses skills:` list could be cut off.** The milestone's description is about 170 characters and `lineOf` cuts at 100. T1 step 4 should say the list goes after that cut.
3. **Almost every message will get a block.** STOP holds only words of 4+ letters, so `the`, `and`, `a`, `to` and `x` score above 0. Hermes does the same, so this matches the brief. But section 3's "about 170 tokens on a message that matches" really means nearly every message. Also, the finder.test.ts:247 case (words deep inside a long MCP text) is not carried over to `fits`. Either say both plainly, or let words under 3 letters score nothing.
4. **Default on: other exact `sent` checks may now get a note.** These are session-mcp.test.ts, wave-fix.test.ts and session-loader.test.ts:588 (`['go']`). Add them to T3's "run also". The stem also changes `suggest` for learn-pass.ts:176 and session.ts:2536, so add the learn-pass tests to T1's "run also".
5. **CLI and Discord.** The CLI check covers only `<installed>`. Also assert `[Reins note` for a fitting `reins ask` message. Discord relies on reading the code (server.ts:2309 goes to the `message` action). That holds, but say so.
6. **T4's comment says "one log read per tool result", but it reads more.** Once the turn holds a `reins_load` or `reins_call`, `reviewDue` → `hardIn` → `skillItem` → `resolve(findCtx())` also runs `workflows(cwd)`, which reads every playbook file. Fix the comment, or point `skillItem` at the T3 item list.
7. **A mid-turn review can patch a skill the running turn has loaded** (via `reins_skill`). "Never touches the running turn" holds for the turn's messages, not for files. Say so.
8. **The one wrong fact: the "before" numbers.** w49-plan.md:7-13 holds the numbers from before W49 (17,125 tokens, 23.7 s), not 15,376 tokens and 2.0-2.5 s. The lead should measure "yo" tokens and first-reply time on 45c4108 before merging, and run prompt-size.test.ts there to confirm 8,175. Otherwise the W50 changes blur the difference.
9. **Small:** `countsLine` and `namesBlock` each walk the rows. Both could read the one list taken at open.

Plan mode is on and the tools to write a plan file or exit plan mode aren't available in this session, so the review is printed only. Nothing was edited.