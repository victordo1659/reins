# W47 "Rules that hold": build plan

Branch `feat/w47-rules` from main `e715a44`. Owner's question: "are those rules really work in reins? are those gonna block for real?"
Today: a rule in words lives only in the prompt (AGENTS.md, memory, learned rules) and the model can ignore it. A real block is only a
hook command the owner writes (`reins mods add-hook`). W47 adds a `rules` mod: words always in the prompt, plus an optional check that
Reins runs in code before a tool runs, through the same PreToolUse path the hooks use.

## 1. What the user sees

- **Settings > Rules** (a new section between Safety and Memory; it is about what the agent may do, so it sits by Safety, not in the Mods list).
  - A list: each rule's words, its scope ("All folders" or a folder), what it checks ("Shell command: `vitest run...`"), Block or Ask, an On switch.
  - Add rule / Edit: words (one line), scope, and an optional check: tool name, shell command pattern, file path pattern; Block or Ask.
    A bad pattern is shown next to its field and nothing is saved. Every save says "Saved."
  - Delete asks first, naming it: `Delete the rule "Run only the affected tests, never the whole suite"?`
  - **Try it**: a box for a shell command or a file path (and the folder). It says `Blocked by rule: <words>` or `Ask first: <words>`
    or `No rule stops this.` A path rule also says: `A path rule does not read paths inside a shell command.`
  - A line under the title: `Rules are saved in <home>/rules.json. The agent cannot change them.`
  - Rules mod turned off in Mods: the page says `The Rules mod is off, so no rule is checked. Turn it on in Mods.`
- **In the chat**: a blocked call is not run. Its row reads `Blocked by rule: Run only the affected tests, never the whole suite`,
  and the agent gets the same words as the tool result. An Ask rule shows the usual approval card with `Rule: <words>` as its reason,
  even with auto-approve on.
- **From a correction**: when the learn pass saves a rule from the owner's words, its "Learned ..." line gets **Make it a rule**. That opens a
  small draft (the words, the scope from the learned rule). **Save as rule** keeps it prompt only. **Save and block** appears only when Reins can
  make a check from the words (a command or path in backticks), and shows the check first. Nothing is checked until the owner clicks.

## 2. Code facts the tasks depend on (verified)

Hooks today
- `packages/server/src/hooks.ts:9-20` `Hook` = `{ event, label, command, matcher?, timeout?, dir? }`. `:48` CAN_BLOCK = PreToolUse, PostToolUse, UserPromptSubmit.
  `:53-61` `matches`: matcher is `^(?:m)$` on the tool name; a bad regex matches nothing. `:88-138` `runHooks`: one hook after another, the first
  block ends it; exit 2 or `decision:block`/`permissionDecision:deny` blocks; for PreToolUse a failing hook blocks (`:115`, fail closed);
  every text goes through `o.redactAll` (`:108`). It never throws.
- `packages/server/src/server.ts:517-526` `hookList()` reads every `hook` mod's `manifest.hooks`, in mod `order`; `:685` `deps.hooks = hookList`
  (always set in the app server).
- `packages/server/src/session.ts:415-425` `hookRun`: filters with `matches`, returns undefined when none match, sets `jobDirty = true` (`:418`;
  `:340-344`: "jobDirty" means something that may change the folder ran, so an after restore point is taken), notes non-blocking failures.
  `:427-439` `hookMembers()`: `preTool` unwraps `reins_call` to the inner tool (`innerOf`, `:2647-2650`) and returns `answer.block`; empty object
  when `deps.hooks` is undefined.
- `session.ts:922-927` SessionStart: `hookRun('SessionStart')` at every engine open; its `context` joins `guidance` with the job-rules text
  (`deps.projectRules`, `:925`; `server.ts:748-749`). So an in-process SessionStart answer is already the "one short block in the prompt" path.

Engine order (`packages/server/src/loop/engine.ts`)
- `:572-614` `prepare`: tool table, input, confinement (`:588`, the Reins home is always refused), `checkTool`, then `ask` only for the shell
  or a path outside the folder (`:601`); `parallel` = a read with no ask (`:603`). `:550-566` `hostPrep`: Reins agent tools and found MCP tools,
  always `ask`, never parallel. A call refused by `prepare` never reaches a hook.
- `:976-987` `hookWait`/`preHook`: raced with Stop; a throw is `Blocked by Reins: internal error (...)` (fail closed).
- `:1005-1025` parallel read batch: PreToolUse is asked for every call first, in model order (`:1009-1013`), then the unblocked ones run together.
- `:1026-1069` everything else, one by one: `preHook` (`:1032-1039`) BEFORE the card (`:1040-1060`), then run. A block goes to
  `settle(c, why, true, true)` (`:943-951`), which emits `refusal` and `hook pre-tool deny` with the redacted reason.
- `packages/server/src/mods/types.ts:64-68` `EngineHost.preTool` returns `Promise<string | undefined>`.
- The app shows a refusal as `refused: <reason>` (`packages/app/src/rows/engine.tsx:84`).

Approvals
- `packages/core/src/fake-engine.ts:17-26` `ToolRequest { tool, input, id?, reason?, agent? }`. `packages/server/src/drive.ts:207-222` `askTool`
  builds the `tool` question; `drive.ts:26` questions already have `human?: true`.
- `session.ts:486-512` `ask()`: a fence answer (`:495`) and auto-approve for `tool` (`:499`) answer before any card; `autoAnswer` (`:475-476`)
  already skips `q.human`. `:547-551` `toolIo` gives the fence answer. `run-cli.ts:125-129` `--yes` answers gate and judge only.

Who runs the loop and gets PreToolUse
- Every provider runs on Reins' own loop: `claude-sub` is `protocol: anthropic-messages` (`mods/claude-sub/mod.json:10`); there is no separate
  CLI engine in the app. Chats: `session.ts:563-573` `getEngine` spreads `hookMembers()` (`:572`). Subagents and helpers: `session.ts:1134-1150`,
  `...(kit ? { preTool: kit.preTool } : hookMembers())` (`:1147`): **a kit replaces the hooks**. The review kit (`:2320-2323`) allows only its tools.
  One-off ask engines (`:2132`, `:2398`) deny every tool.
- **Gap**: `reins run` (terminal) builds its engine with no `preTool` at all: `cli/run.ts:80-81` passes only `onApprove`/`onLive`
  (`run-cli.ts:25`, `:204`). Hooks never run there today.

Prompt
- `loop/system.ts:36-49` `systemPrompt`: who, work rules, `guidance[]`, project files, counts, memory. `engine.ts:728-738` builds it each turn from
  `opts.guidance` (set at open, `session.ts:968-973`). Words taken at open keep the prompt cache; a rule added mid-chat is in the next chat's prompt.

Learn (W40)
- `learn-pass.ts:51-53` a `do: 'rule'` action (`target: user|project`, one line); `:109-113` saved through `reins_memory`.
  `session.ts:2521-2534` `applyLesson`; `:2724` `callMemory`; `:2740-2741` the chat note row `{ text, learn: id }` then the `learned.jsonl` line
  `kind: 'memory'` (`learn-log.ts:9-22`). The app draws that row with `LearnLine.tsx` (`rows/note.tsx:13`).

Mods, routes, pages
- Bundled mods are found by folder; a tool mod may list `provides.routes` and call `api.registerRoute` (`mods/loader.ts:535-543`,
  `mod-kinds/tool.ts:5-17`, `toolProblems(raw, id, ['tools','routes'])`). Route host: `{ dir, chat, findText, redact, has }`; the reply goes through
  the key hider; token, Host and Origin checks run first (`mods/README.md:529-533`). Examples: `mods/files/index.ts`, `mods/chat-search/index.ts:29`
  (`host.has(q)` refuses a key). `api.core` has `globMatcher`, `isValidGlob`, `relPath` (`loader.ts:545`).
- There is no registrar for an in-process hook yet (`types.ts:443-468`).
- Settings sections are a list: `packages/app/src/settings/index.ts:16-22`; a section uses `Section.tsx` (its `saved` shows "Saved.", `:21`).
  Errors: `say` from `appEvents.ts`. Tokens: `app/test/tokens.test.ts`.
- W38 already has `.reins/rules.json` in the project folder (job-rules mod, `mods/job-rules/project.ts:7`): prompt only, and the agent can write it.
  W47 does not touch it and does not reuse that name inside the project.

Where the rules live, and why the agent cannot change them
- `<home>/rules.json`. The file tools refuse the home always (`engine.ts:588`, README `:118`); the shell refuses a command naming the home or
  `secrets.json` by a word scan (README `:123`, can be got around) and asks first unless auto-approve; the shell env has no `REINS_*` variable,
  so no token for `/api/rules`. No agent tool writes rules. A code mod you trusted can do anything (README `:109`); a data mod cannot.

## 3. Shapes (shared by the tasks; build to these)

```ts
// hooks.ts
interface Hook { ...; command?: string; check?: (o: HookCall) => HookVerdict | Promise<HookVerdict> }  // exactly one of command / check
interface HookVerdict { block?: string; ask?: string; context?: string }
interface HookAnswer { ...; ask?: string }   // PreToolUse only; a block beats an ask
// mods/types.ts
EngineHost.preTool: (...) => Promise<string | { ask: string } | undefined>
ModApi.registerHook(h: { event: 'PreToolUse' | 'SessionStart'; check: (host: RouteHost) => Hook['check'] }): () => void  // tool mods, provides.hooks
// core ToolRequest
human?: true   // a card a person must answer: no auto-approve, no fence, no --yes
```

`<home>/rules.json` (the user may edit it by hand):

```json
{ "v": 1, "rules": [
  { "id": "r_1a2b3c", "words": "Run only the affected tests, never the whole suite", "on": true, "do": "block",
    "folder": "E:/coding/reins",
    "check": { "command": "\\bvitest run\\b(?!.*\\.(test|spec)\\.[cm]?[jt]sx?\\b)" } } ] }
```

- `words`: one line, 1 to 200 characters. `do`: `block` or `ask`. `folder`: none = all folders; else the rule holds in that folder and below
  (`folderKey` compare). `check` (optional; none = prompt only): `tool` (regex on the whole tool name, as `matches`), `command` (regex on
  `input.command` when it is a string), `path` (glob on `input.file_path ?? input.path`, made relative with `relPath`). All given fields must match.
  Each pattern at most 300 characters. At most 100 rules. A text that holds a known key is refused (`host.has`).
- The example check blocks `npx vitest run` and `vitest run packages/server/test`, and lets `vitest run packages/server/test/hooks.test.ts` run.

## 4. Tasks

Waves: 1 = T1, T2. 2 = T3, T4. 3 = T5, T6. Every task: tests first and seen failing; one test file at a time
(`/d/nodejs/node node_modules/vitest/vitest.mjs run <file>`); no npm install. A task that edits a line the guard
`packages/core/test/no-kind-branch.test.ts` reads runs it and syncs with `E:/bench/allow-sync.py` (guard output on stdin); never rename to dodge it.
Also run `no-emdash`, `no-memory-name` and (app tasks) `tokens` before done.

### T1. In-process hooks (wave 1)

Goal: a mod's code can be a PreToolUse or SessionStart hook in the same `runHooks` path; `reins run` gets PreToolUse too.

| Files | |
|---|---|
| `server/src/hooks.ts`, `server/src/mods/types.ts`, `server/src/mods/loader.ts`, `server/src/mod-kinds/tool.ts`, `server/src/mod-kinds/shared.ts`, `server/src/server.ts`, `server/src/cli/run.ts`, `server/src/mods/README.md` (hook section) | edit |
| `server/test/hooks.test.ts` | edit |
| `server/test/hook-impl.test.ts` | new |

Tests first:
- `runHooks` with a `check` hook: block, ask, context; a check that throws blocks for PreToolUse (`The rule check failed: ...`), is a note for
  SessionStart; block text is redacted; a block in hook 1 stops hook 2; a command hook after a check still runs when the check passes.
- loader: `registerHook` from a tool mod with `provides.hooks: ['PreToolUse']` lands in the registry (`hook-impl`); an event not listed, or
  `UserPromptSubmit`, `Stop`, `PostToolUse`, is refused with words; a non-tool mod is refused.
- `hookList()` puts the in-process hooks first, then the command hooks (server test through `startServer` with a fixture tool mod).
- `reins run` with a fixture PreToolUse hook mod: the blocked shell call is not run (today it runs: the test fails first).

Steps:
1. `Hook.command` optional, `check` optional; `runHooks` calls `check` (awaited, raced with `o.signal`) instead of `run` when set. `ask` lands in
   `HookAnswer.ask` for PreToolUse only. Every text through `say`.
2. `registerHook` in `loader.ts` next to `registerRoute`, same `has('hooks', ...)` and `may` rules; allowed events: `PreToolUse`, `SessionStart` only
   (so no rule can stop a message or Stop). `toolProblems(raw, id, ['tools','routes','hooks'])`; trust line `It checks tool calls before they run.`
3. `server.ts`: `hookList` = registry `hook-impl` entries (`{ event, label, check: factory(routeHost) }`, factory called once) then the command
   hooks. Export the builder so `cli/run.ts` uses the same list.
4. `cli/run.ts:80-81`: pass `preTool` (PreToolUse `runHooks`, `.block`; an `ask` is a block on the terminal for now: T3 makes it a question)
   to both `makeEngine` and `subagentEngine`.

Done when: the tests pass; `hooks.test.ts`, `loop-hooks.test.ts` and `toy-provider.test.ts` still pass.

### T2. The rules: file, matcher, prompt block (wave 1)

Goal: pure functions in the mod folder, no registrar.

| Files | |
|---|---|
| `server/src/mods/rules/rules.ts` | new |
| `server/test/rules-match.test.ts` | new |

Tests first:
- `readRules(home)`: no file = none; bad JSON or a bad rule = `{ error }` with the line in words (`rules.json: rule 3 has no words.`).
- `checkRules(rules, { tool, input, cwd })`: the example rule blocks `npx vitest run` and `vitest run packages/server/test`, passes
  `vitest run packages/server/test/hooks.test.ts`; `do: ask` gives `{ ask }`; off rules and other folders' rules are skipped; a folder rule
  holds in a sub folder; `path` glob on `file_path`, made relative; a prompt-only rule never blocks.
- A catastrophic pattern (`(a+)+$` on 40 `a` and a `b`) returns within 1 s as a block: `Reins could not check the rule "<words>" in time, so the call was blocked. Fix its pattern on the Rules page.`
- `validate(rule)`: a bad regex, a glob `isValidGlob` refuses, words over 200 or with a line break, a pattern over 300, a text with a key
  (`has`) are refused with words; `tool: ".*"` saves with the warning `This rule stops every tool.`
- `promptBlock(rules, cwd)`: `## Rules from the owner` and one `- words` line per rule that is on and in scope; at most 4,000 characters,
  then `- (more rules on the Rules page)`. Empty when none.
- `suggestCheck(words)`: a backticked command gives a `command` pattern (escaped, `\b` at the ends); a backticked text with `/` or `*` gives a `path`;
  else none.
- `writeRules(home, rules)` writes a temp file and renames it (no torn file).

Steps: one regex test per call through `vm.runInNewContext('r.test(s)', { r, s }, { timeout: 50 })` (stdlib; a timeout is a block, fail closed).
The command text tested is cut to 10,000 characters. `relPath` and `globMatcher` come from `@reins/core`'s helpers the way `api.core` gives them
(the mod gets them in `activate`; the pure functions take them as arguments).

Done when: the tests pass. `ponytail:` note on the 50 ms vm timer per pattern.

### T3. Ask, and no way around (wave 2; needs T1)

Goal: an `ask` verdict always shows a card; a kit never drops the rules; an in-process hook does not mark the job dirty.

| Files | |
|---|---|
| `server/src/loop/engine.ts`, `core/src/fake-engine.ts`, `server/src/drive.ts`, `server/src/session.ts`, `server/src/run-cli.ts`, `server/src/cli/run.ts` | edit |
| `server/test/loop-hooks.test.ts` | edit |
| `server/test/session-rule-ask.test.ts` | new |

Tests first:
- loop: `preTool` gives `{ ask: 'Rule: x' }` on a Read (no card today) and on a shell call: `onApprove` gets `reason: 'Rule: x'`, `human: true`;
  yes runs it, no settles the user's no. In the parallel read batch, the ask call is asked in model order before the batch runs; the others still run.
- session: with auto-approve on, a fence on, and a `human` tool question, the card waits for a person (today it is answered `y`).
- session: a subagent opened with a kit (the review kit and a test kit) still gets a PreToolUse block from `deps.hooks` first, then the kit's own.
- session: a chat whose only hooks are in-process runs a Read and `jobDirty` stays false (no after point for a read-only turn).
- `reins run --yes` with an ask rule: the question is put on the terminal, never answered by `--yes`; with no terminal it is a no.

Steps:
1. `engine.ts`: `preHook` result `{ ask }` → `askUser(c, { ...(r.ask ?? { tool, input, id }), reason: ask, human: true })`; serial path at
   `:1032-1060` (keep the "judge again" step for a request that had `r.ask`), parallel path after `:1013`.
2. `fake-engine.ts`: `ToolRequest.human?: true`. `drive.ts` `askTool`: `...(req.human ? { human: true } : {})`.
3. `session.ts`: `hookMembers` returns `a.ask ? { ask: a.ask } : a.block`; `ask()` skips the fence answer and the tool auto-approve when `q.human`;
   `toolIo` gives no fence answer for `r.human`; `hookRun` sets `jobDirty` only when a matched hook has a `command`; `:1147` becomes rules
   then kit (`preTool` of the hooks first; a block there wins; else the kit's).
4. `run-cli.ts`/`cli/run.ts`: the `ask` from T1's terminal path becomes a `human` question.

Done when: the tests pass and `loop-hooks`, `session-learn`, `toy-provider`, `run-cli` tests still pass.

### T4. The rules mod and its routes, end to end (wave 2; needs T1, T2)

| Files | |
|---|---|
| `server/src/mods/rules/mod.json`, `server/src/mods/rules/index.ts` | new |
| `server/src/mods/rules/rules.ts` | edit (T2's) |
| `server/src/mods/README.md` | edit (a "Rules" section; T1 edited the hook section in wave 1) |
| `server/test/rules-mod.test.ts`, `server/test/rules-e2e.test.ts` | new |

`mod.json`: `kind: tool`, `main: index.js`, `order: 125`, `provides: { routes: ['rules'], hooks: ['PreToolUse', 'SessionStart'] }`.

Tests first (`rules-mod.test.ts`, real server, HTTP):
- `GET /api/rules` lists; `POST` adds (answers the rule with its id); `PUT /api/rules/<id>` edits and turns on/off; `DELETE` removes;
  a bad pattern is 400 with the words; a key in any text is 400 `That rule holds a saved key.`; a bad `rules.json` makes `GET` answer
  `{ rules: [], error }` (the page shows it) and every tool call is blocked with `rules.json cannot be read: <why>. Fix it on the Rules page.`
- `POST /api/rules/try { command | path, cwd }` answers `{ rule, do }` or `{}`; a key in it is 400.
- `POST /api/rules/suggest { text }` answers `{ check }` or `{}`.
- A rule with `tool: ".*"` is on: the routes still work (the page is not a tool call).

Tests first (`rules-e2e.test.ts`, `startServer` + `makeEngineFrom` + `startFakeProvider`, auto-approve on so only the rule can stop it):
- The example rule saved through `POST /api/rules`. Turn 1: the fake model calls the shell with `npx vitest run`: the command is not run
  (a marker file is not made), the tool result sent back to the model is `Blocked by rule: Run only the affected tests, never the whole suite`,
  the chat log has the `refusal` row. Turn 2: `npx vitest run test/a.test.ts` (a fake `vitest` script on PATH writes the marker) runs.
- The first request's system text holds `## Rules from the owner` and the words once.
- A subagent step that calls the same command is blocked too. A `reins_call` of an MCP tool is checked as the inner tool.
- The agent's `Write` to `<home>/rules.json` is refused (the home guard) and the file is unchanged.

Steps: `activate(api)`: `registerHook({ event: 'PreToolUse', check: (host) => (o) => verdict(readRules(host.dir), o) })` (read fresh each call:
a turn-off on the page holds at the next call), `registerHook({ event: 'SessionStart', check: ... promptBlock })`, `registerRoute('rules', ...)`.
Block words: `Blocked by rule: <words>`; ask words: `Rule: <words>`. Every write through `writeRules`; every reply text through `host.redact`.

Done when: both tests pass; `toy-provider.test.ts` passes.

### T5. The Rules page (wave 3; needs T4)

| Files | |
|---|---|
| `app/src/settings/rules.tsx`, `server/test/rules.browser.test.ts` | new |
| `app/src/settings/index.ts`, `app/src/settings/settings.css`, `app/src/rows/engine.tsx` | edit |

Test first (`rules.browser.test.ts`, headless, real server and real loop with the fake provider, like `rules-e2e`):
- Settings > Rules: add the example rule (scope a folder, shell pattern, Block); "Saved." shows; the list shows it.
- A bad regex shows its error by the field and nothing is saved. A failed save shows the error (`say`), never nothing.
- Try it: `npx vitest run` says `Blocked by rule: ...`; `npx vitest run test/a.test.ts` says `No rule stops this.`
- Turn off, then on: "Saved." each time. Delete asks `Delete the rule "Run only the affected tests, never the whole suite"?`; Cancel keeps it.
- In a chat, a blocked call's row reads `Blocked by rule: ...` (not `refused: Blocked ...`). An Ask rule shows the approval card with
  `Rule: ...` while auto-approve is on.
- The page uses only tokens (`tokens.test.ts` passes); no em dash.

Steps: add `{ id: 'rules', label: 'Rules', Body: RulesBody }` after Safety in `SECTIONS`. The body uses `Section`, `get/post/put/del` from
`api.ts`, the folders from `SectionProps.folders`. A 404 from `/api/rules` shows the "Rules mod is off" line. `rows/engine.tsx:84`: a reason that
starts with `Blocked by` is shown as it is.

### T6. A draft rule from a correction (wave 3; needs T4)

| Files | |
|---|---|
| `server/src/session.ts` | edit (`:2740` only) |
| `app/src/LearnLine.tsx` | edit |
| `server/test/learn-rule-draft.browser.test.ts` | new |
| `server/test/session-learn-log.test.ts` | edit |

Tests first:
- session: a learn pass that saves a `do: 'rule'` lesson logs the note row with `rule: <text>` and `scope: 'user' | 'project'` (and `cwd` for project);
  a skill lesson has no `rule`. Nothing is added to `rules.json` by the pass.
- browser: the learned line shows **Make it a rule**; the draft has the words; for words with `` `npx vitest run` `` it offers **Save and block**
  with the check shown; Save as rule makes a prompt-only rule (scope: All folders for `user`, the chat's folder for `project`); "Saved." shows;
  a failed save shows the error. Without backticks only **Save as rule** is offered.

Steps: `session.ts:2740` adds `rule: c.text, scope: c.target` when `lesson` and the op is a rule. `LearnLine.tsx`: the button, the inline draft,
`post('/api/rules/suggest')` then `post('/api/rules')`. `ponytail:` the words then stand in memory and in the rules block both; the owner can Undo
the memory one.

## 5. Risks and the test that catches each

| Risk | What holds it | Test |
|---|---|---|
| A rule blocks everything, even fixing the rules | The page and its routes are not tool calls; rules live in the home, not behind a tool | T4 `rules-mod`: `tool: ".*"` on, routes still work; T2 save warning |
| A broken `rules.json` frees the agent | Fail closed: every tool call blocked with words; the page shows the error | T4 `rules-mod` bad file |
| A bad regex hangs the loop | Each test in `vm` with a 50 ms timer; a timeout blocks; patterns at most 300, input cut at 10,000 | T2 catastrophic pattern under 1 s |
| Bypass by provider | Every provider is on Reins' loop; `claude-sub` included | T4 e2e on the `anthropic-messages` fake |
| Bypass by `reins run` | T1 gives the CLI `preTool` (it had none) | T1 CLI test |
| Bypass by a subagent or a kit | `hookMembers` for subagents; T3 puts the rules before any kit | T3 kit test; T4 e2e subagent |
| Bypass in the parallel read batch | PreToolUse is asked for every call first (`engine.ts:1009`); T3 adds ask there | T3 parallel ask; `loop-hooks` parallel block |
| Bypass through `reins_call` / a found MCP tool | `innerOf` unwraps to the inner tool | T4 e2e `reins_call` |
| Ask answered by auto-approve, a fence or `--yes` | `human: true` on the card | T3 session and CLI tests |
| The agent edits or turns off a rule | File in the home: file tools refuse it; no agent tool writes it; no token in the shell env; routes need the token | T4 `Write` refused, file unchanged. Limit: the shell word scan can be got around by a determined command the user approved (README `:123`) |
| A mod frees itself | Hook events limited to PreToolUse and SessionStart; a data mod cannot register; replacing the bundled `rules` needs the owner's import and trust | T1 loader refusals. Limit: trusted code can do anything (README `:109`) |
| A rule stops the user's message or Stop | No `UserPromptSubmit` or `Stop` rule; checks race the Stop signal | T1 loader refuses those events; T1 a slow check returns at once on Stop |
| Rules text leaks a key | Saves refuse a key (`host.has`); prompt block and block words through `redactAll`; route replies through the key hider | T2 validate; T4 key 400 |
| Prompt size | One block, at most 4,000 characters, taken at open (cache holds); checks have no cap | T2 `promptBlock` cut |
| Every tool call now looks dirty | `jobDirty` only for command hooks | T3 jobDirty test |

Out of scope, said once: rule words do not reach a subagent's prompt (its calls are still checked); a path rule does not read paths inside a
shell command; W38's `.reins/rules.json` stays prompt only and is not listed on the page.

## Lead fixes after the review (these win over the text above)

The review is docs/plan/w47-review.md. Each task does the review's BLOCKING fix named for it, exactly as the review states it, with its test, plus the non-blocking items that touch its own files.

1. **(T4) The agent cannot turn the rules off.** A fixed check, not in rules.json and not switchable: any shell command matching `\breins(\.cmd|\.exe)?\s+mods\b` or naming `/api/(rules|mods)` gets a `human` ask, even with auto-approve on. Also the `rules` mod cannot be removed or turned off through `/api/mods` by anything but the app with a person's click (it may be marked core like the other must-have mods if that already exists; check `actions.ts`). E2E test: auto-approve on, `reins mods remove rules` gets a card and the mod stays on.
2. **(T3) Ask means a person.** When `r.human` is set, skip `agentApprove` and `kit.approve` and call `askTool(io, r, ...)` with plain `io`. Test: an ask rule on a `reins_call` MCP tool with auto-approve on waits for a person.
3. **(T3) One-off helper engines get the check too** (session.ts ~2132 and ~2398 take `hookMembers().preTool`). Test: a path rule on `secret/**` blocks a Read made by that helper.
4. **(T2) Paths are matched after resolving:** `path.resolve(cwd, p)`, then `relPath`, forward slashes, lower case on win32. Tests for `./a/../secret/x`, `.\secret\x`, `SECRET/x` (win32), and an absolute path. A path outside the folder is matched as absolute.
5. **(T4) No network in tests:** `rules-e2e` uses plain `vitest run ...` with a fake `vitest.cmd` shim on PATH; `npx vitest run` stays only in T2 matcher tests.
6. **allow.json** is the lead's; builders may run `E:/bench/allow-sync.py` to pass their own guard.
7. **Test scope:** run only the tests your task touches (your new tests, the tests of the files you changed, the guards), never the whole suite.
