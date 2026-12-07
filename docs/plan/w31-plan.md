# W31 plan v2: tasks for builders

v2 (2026-12-06): folds in the review `docs/plan/w31-review.md`. What changed from v1 is at the end.

Spec: `docs/plan/w31-spec.md` v2 (read it first; section numbers below point into it). Base: feat/w30-lean at 1470dee.

## Rules for every builder
- Work in E:/coding/reins-wt-w29. Do NOT git add, commit, stash, checkout or reset. Do not list processes. Touch only the files your task names (other builders work in the same tree). If you must touch another file, stop and say why in the report.
- Each change gets a test that is red without it. Check it by putting back HEAD's version of the source file, running the test, seeing it fail, and restoring your version. Name the red tests in the report.
- Tests: `CI=1 /d/nodejs/node node_modules/vitest/vitest.mjs run --pool=threads --maxWorkers=2 <files>` (keep groups small; big groups crash vitest on Windows). Then `/d/nodejs/node node_modules/typescript/bin/tsc --noEmit -p .` and eslint on changed files. Run everything in the foreground with a long timeout; never end a turn while something runs.
- Line endings: the source files are LF in git and CRLF in this working tree (`git ls-files --eol`: `i/lf w/crlf`). Keep each file's working endings as they are; do not convert a file. `test/session-helpers.test.ts` is LF in the tree; keep it LF.
- All user- and agent-facing text: plain short words, no em dashes. Match the code around you: comment density, `ponytail:` notes for a known ceiling.
- Report to `docs/plan/w31-report-<task>.md` in short bullets: what changed (file:line), tests and which went red, anything left.

## Order
```
Wave A (parallel):  T1 core skills attr  |  T2 skill-folder playbooks
Wave B:             T3 save module (needs T2), then T4 reins_skill in the chat (needs T2, T3)
Wave C:             T5 step skills wired in the server (needs T1, T4)
Wave D:             T6 end-of-job note (needs T4; after T5 because both edit session.ts)
Wave E:             T7 paid check and report (needs all)
```
Why this order: T2, T4, T5 and T6 all edit `packages/server/src/session.ts`, so they run one after the other. T1 is core plus two block mods, so it touches no file of T2. T3 needs two `skills.ts` exports that T2 adds (`skillTextProblem`, `homeSkillDir`), so it starts when T2 is in, and T4 starts when T3 is in.

---

## T1. `skills:` on phase and subagent steps (core) - spec D1. About 2 h.
Files: `packages/core/src/compile.ts`, `packages/core/src/run.ts`, `packages/core/src/nodes/turn.ts`, the `api.core` type that exposes `checkMode` (find it from `mods/phase/index.ts:14`), `packages/server/src/mods/phase/index.ts`, `mods/phase/mod.json`, `packages/server/src/mods/subagent/index.ts`, `mods/subagent/mod.json`, core and mod tests.
Do:
1. `nodes/turn.ts`: `skillNames(step): string[]` (split `step.attrs.skills` on commas, trim, drop empty) and `checkSkills(step, ctx)`: error when more than 5, or a name not matching `/^[a-z0-9][a-z0-9-]{0,63}$/` (the `SKILL_NAME` rule of `server/src/skills.ts:13`; core cannot import server, so copy it and say so in a comment). Expose `checkSkills` on `api.core` next to `checkMode`.
2. phase: `attrs: ['mode', 'skills']` (`phase/index.ts:17`), call `checkSkills` in `early` with `checkMode`. subagent: add `'skills'` (`subagent/index.ts:15`) and the same check. Both `mod.json`: add `"skills"` to `provides.attrs` and a field `{ "key": "skills", "label": "Skills", "input": "text", "ph": "skill names, separated by commas" }` (the view check needs the attr listed, `core/src/viewShape.ts:164`).
3. `compile.ts` (`compileTurn`, `:48-99`): `CompileTurnContext.skills?: string[]`. When non-empty, a section after "Always": `Skills for this step (know-how; follow them where they fit):` then the texts, blank line between.
4. `run.ts`: `RunOptions.skillText?: (name: string) => Promise<string | undefined>` (next to `recall`, `run.ts:197`). On the main TURN (`run.ts:2011`): for each name of the step not yet sent in this session, get the text (undefined gives `The skill <name> is not installed here.`), mark it sent, pass the texts as `skills`. The sent set is keyed by `t.sessionId` (a track's session can close and reopen, `run.ts:913`, `:1905`), and is not in the snapshot (`ponytail:` a resumed run sends a skill once more). On a subagent turn (`run.ts:1125`): all names, every time (fresh session).
Tests (core, fake engine): turn text has the section with the text; a `until:` gate loop of 3 turns sends it once; two steps naming the same skill send it once; a new session on the same track sends it again; a subagent step gets it on each turn; unknown name gives the one line; 6 names or `Bad_Name` is a load error; `printWorkflow` keeps `skills:` on a round trip (`format/print.ts:105-110` prints unknown attrs already: test it).
Red: revert `compile.ts` (section test fails), `run.ts` (once, new-session and subagent tests fail). For the attr: `validate` accepts the union of all kinds' attrs (`validate.ts:35`), so putting back phase alone still accepts `skills:`. Put back both `phase/index.ts` and `subagent/index.ts` (attr becomes "Unknown attribute", `validate.ts:85`), and put back phase alone for the `early` check (6 names on a phase is no longer an error).

## T2. A skill folder that is also a playbook - spec D2. About 3-4 h.
Files: `packages/server/src/skills.ts`, `packages/server/src/finder.ts`, `packages/server/src/server.ts`, `packages/server/src/workflow-files.ts`, `packages/server/src/agent-tools.ts` (only `filesDirOf`, `savedFiles`, `copyFilesTo`), `packages/server/src/session.ts` (only `fileWork`, `session.ts:1398-1399`), `packages/server/src/cli/skills.ts`, `packages/server/src/mods/README.md` (the skill-source paragraph, line 431), `packages/app/src/TextTab.tsx` (the list only), tests (server and one app test).
Do:
1. `skills.ts`:
   - `Skill.playbook?: string` (absolute path) when `<dir>/playbook.reins.md` is a plain file (`isFile`, `skills.ts:42`).
   - Export `skillTextProblem(text, folder): string | undefined`, the pure front matter check carved out of `skillAt` (`skills.ts:89-102`); `skillAt` calls it. T3 uses it.
   - Export `homeSkillDir(home, name): string | undefined`: the real folder when `<home>/skills/<name>` is a real folder (`lstatSync`, not a link) and its realpath is under `real(<home>/skills)`. T3 and the editor rule (step 6) use it.
2. `finder.ts`:
   - The skill row (`:88`) leaves out skills with `playbook`, unless that skill is not in the playbook list (broken file, `finder.ts:93`, or a name a workflow or template has): then it stays a `skill:` item.
   - The playbook row's load (`:94-104`): for a skill-folder playbook, the know-how is the `readSkill` body (20,000 cap), not `steps` (STEPS_MAX 2,000). The files stay the temp-copy list.
3. `server.ts`: one helper `skillPlaybooks(cwd)` from `skillsFor(cwd)` (`server.ts:1055`): skills with `playbook`, minus names a workflow in either folder already has and minus template ids (the chat merges both lists, `session.ts:1843`; a duplicate id breaks `resolve`, `finder.ts:283-285`). Export the name set it drops by, or the helper itself, so T3/T4 use the same set for taken names.
   - `agentTools.workflows` (`server.ts:596-607`): add them, minus `userOnly` ones (`disable-model-invocation`). id = skill name, path = the playbook file, purpose = description, triggers = the skill's, files = the folder's files except top-level `SKILL.md` and `playbook.reins.md`, broken = the file's first error, and a mark that tells the finder to load the know-how through `readSkill` (step 2).
   - `workflows(cwd)` (`server.ts:1044-1052`, what `/api/workflows` and `palette()` read): add them, `userOnly` ones too, as `{ path, name, scope, skill: true, diagnostics }`; scope `user` for a home skill, `project` for one under the cwd. `palette()` then gets them under Playbooks from that list; leave these skills out of `skills` so one entry shows.
4. `workflow-files.ts` `resolveWorkflowPath`: takes an optional list of skill playbook paths (server passes `skillPlaybooks(cwd)`'s paths at the GET/PUT `workflow` and `preview` routes, `server.ts:1571-1590`). A path in that list resolves (read and preview). For a write it must also be a home skill with `homeSkillDir` set and `real(abs)` equal to `path.join(homeSkillDir, 'playbook.reins.md')`; else `400 This playbook is in a skill folder Reins does not write; edit the file itself.` `create: true` is refused for it. Everything else is unchanged.
5. `TextTab.tsx`: `Listed` gets `skill?: true`; an item with it shows a small `runs steps` tag after its name. `scopeGroups` needs no change.
6. `agent-tools.ts`: `filesDirOf(p)` gives `path.dirname(p)` when `path.basename(p) === 'playbook.reins.md'`. `copyFilesTo` and `savedFiles` leave out the two top-level files from the list they return (copying them is harmless).
7. `session.ts` `fileWork`: roots also take `path.join(dir, 'skills')`.
8. `cli/skills.ts`: mark such a skill `(playbook)`. README: one sentence on `playbook.reins.md`.
Tests: `findSkills` sets `playbook`; `skillTextProblem` and `homeSkillDir` (a linked home skill gives undefined); `find(ctx, 'csv', undefined)` shows `playbook:<name>` and no `skill:<name>`, and `countsLine` counts it once (`finder.test.ts`); its load has a body past 2,000 chars; a broken `playbook.reins.md` keeps `skill:<name>`; a `userOnly` one is not a `playbook:` item for the agent; palette has one item under Playbooks; a same-named `<home>/workflows/<name>.reins.md`, and a same-named template, hide it; `reins_run_playbook` on it starts (session test, fake engine, as the existing run-playbook tests do); its `scripts/run.py` reaches the agent as a temp path, and `SKILL.md` is not in that list; a plain `.reins.md` with `.files` is unchanged. Playbooks page (`server.test.ts`, near `:476`): `/api/workflows` lists it with `skill: true`; GET `workflow` reads it; PUT writes a home one; PUT on a linked home skill or a project skill is refused. App: the list shows `runs steps` on a skill item only (a render test, as `packages/app/test/*.test.ts` do).
Red: revert `finder.ts` (the find test shows both ids; the load is cut at 2,000), `server.ts` (palette shows both, or no playbook; list has no `skill`), `workflow-files.ts` (GET refused: "must be directly in"), `session.ts` (run refused: "must be under the session folder"), `agent-tools.ts` (no files), `TextTab.tsx` (no tag).

## T3. The save module - spec D3 (checks and writes only, no chat wiring). About 3 h. Wave B, after T2.
Files: new `packages/server/src/skill-save.ts`, `packages/server/src/secrets.ts` (only add `KEY_IN_SKILL` next to `KEY_IN_WORKFLOW`, `secrets.ts:157`), `packages/server/src/run-cli.ts` (only `export` on `DEVICE_NAME`, `:316`), new `packages/server/test/skill-save.test.ts`.
First: read Hermes' `hermes-agent/tools/skill_manager_tool.py` under `C:/Users/Admin/AppData/Local/hermes`. Spec section 0 now lists what the review found there; in the report, name anything else that differs. Do not change the D3 decisions.
Do: one function, fully sync
```ts
saveSkill(input: unknown, o: { home: string; skills: Skill[]; playbookNames: string[]; has(s: string): boolean }):
  { refused: string } | { done: string; name: string; action: string }
```
- Read `action` (`create`, `patch`, `file`, `playbook`) and the fields of the spec. An unknown field or action is refused in words, as `reins_memory` does.
- Key check first, over every string (name, description, text, old_text, file, every file name and text): `KEY_IN_SKILL`.
- Names and paths: `SKILL_NAME` and not `DEVICE_NAME`; every part of a file path not `DEVICE_NAME`.
- create and playbook: name free (no found skill with it, usable or shadowed; no name in `playbookNames`, which the caller fills with workflows of both scopes and template ids, T2's set). Write a dot-named temp folder in `<home>/skills`, then one rename (`mods/actions.ts:488`). SKILL.md is `yaml.stringify({ name, description }, { lineWidth: 0 })` front matter, then the body; checked with `skillTextProblem` and the AGENTS_MAX 20,000 cap before writing. playbook: the body starts with the line in spec D2, then the plain steps (`stepsIn(text)` when `text` is a whole `.reins.md`, else `text`); `playbook.reins.md` = `playbookFile(name, text)` that passes `saveCheck` (`agent-tools.ts:344-355`); files through `filesCheck` (`agent-tools.ts:275-293`) plus "only under references/, templates/, scripts/ or assets/".
- patch: the skill must be in `o.skills`, usable, `source === 'home'`, and `homeSkillDir(home, name)` set (not a link, under `real(<home>/skills)`). `file` defaults to SKILL.md, else a relative path inside the folder (`readSkill`'s rules, `skills.ts:172-175`); the realpath of its parent folder is under the real skill folder, and the target is a plain file (`lstat().isFile()`). `old_text` once exactly; CRLF rule and BOM of spec D3. Build the new text and check it in memory: SKILL.md with `skillTextProblem` and the 20,000 cap, `playbook.reins.md` with `saveCheck`; a failure refuses with the reason and writes nothing. Write a dot-named temp file in the target's folder; read the target again and refuse with `The skill changed meanwhile; load it again.` if it differs from what was matched; else rename.
- file: same skill and path rules; path under the four folders; 1 MiB a file and the folder caps.
- Every written file whose text starts with `#!` gets mode 0o755 off Windows (`session.ts:2075`).
- `done` words for the agent, short: `Saved the skill <name> (<action>). It is in <dir>.`
- No read-before-write guard (spec D3, section 3 Q11).
Tests: each action writes the right bytes; front matter round-trips through `findSkills` with no `problem` and the description is one line; a `.reins.md` text gives plain steps in SKILL.md; a key in each field refuses and writes nothing; 0 and 2 matches refuse; a CRLF file with an LF `old_text` patches and stays CRLF, BOM kept; a patch that breaks the YAML, or `playbook.reins.md`, refuses and the bytes stay equal; a change between check and rename refuses (a `vi.spyOn(fs, 'writeFileSync')` that changes the target after the temp write); taken name refuses (skill, workflow, template); `../x`, `C:x`, `a\b`, `con`, `scripts/nul.txt` refuse; a project skill refuses; a linked home skill refuses; a `references` link that points out refuses; SKILL.md past 20,000 chars refuses; a file past 1 MiB refuses; a `#!` script is executable (skip the mode check on Windows). Red: stub each check out in turn and see its test fail (say which).

## T4. `reins_skill` in the chat; the two old tools go - spec D3. About 2-3 h. Wave B, after T3.
Files: `packages/server/src/agent-tools.ts`, `packages/server/src/session.ts`, `packages/server/src/finder.ts` (skill load line), `packages/server/src/mods/guidance-claude-code/40-save.md`, tests: `agent-tools-pure.test.ts`, `agent-tools.test.ts`, `loop-agent-tools.test.ts`, `guidance.test.ts`, `session-helpers.test.ts` (only the assertions that break when the old tools go: `:213`, `:218`, `:236`, `:254`).
Do:
1. `agent-tools.ts`: add the `reins_skill` spec (description and words from spec D3; schema: action enum, name, description, text, old_text, file, files; field descriptions a few words each). Add it to `FIXED_TOOLS` (`:148`). Remove the `reins_save_playbook` and `reins_suggest_playbook` specs and the words only they use (`NAME_TAKEN_WORDS` if unused). Keep `playbookFile`, `saveCheck`, `filesCheck`, `stepsIn` (T3 uses them).
2. `session.ts`: handle `reins_skill` in `agentCall` before the busy check, next to `reins_memory` (`session.ts:1777`), so it works during a playbook run. It calls `saveSkill` with `home: dir`, the found skills, the taken playbook names (workflows of both scopes and template ids, the T2 set) and `deps.redactor`. On success it logs `note` `{ text: done, skill: name }`. Remove `callSave`, `callSuggest`, their `CALLS` entries, and the `reins_suggest_playbook` clause of the spec filter (`:742`). Update the approval comment at `:1741` ("a save writes inside the folder" no longer holds for `reins_skill`, which writes `<home>/skills`). Leave the `suggest` member (`:135`), `server.ts:609-612`, the wiring at `:789` and `bigJobNote` to T6.
3. `finder.ts` skill row `load`: with no `file` and a home skill (`source === 'home'`), add the line from spec D3.
4. `40-save.md`: rewrite to D3 and D4 in at most 5 sentences. Use `reins_skill`: patch a loaded home skill that was wrong at once (a project skill: edit the file), save a method or pitfall that lasts, and save a playbook only for a large job that fits the blocks; it then shows on the Playbooks page. Never save for a question, a small fix or a one-off change. Keep the no "comes back" rule (`session-helpers.test.ts:219`).
Tests: the tool lists (`agent-tools-pure.test.ts:257-260`) now show `reins_skill` fixed and the two gone. The spec is at most 1,500 chars as JSON. A chat call with auto-approve off asks one card and with it on asks none (as the existing save tests do, `agent-tools.test.ts`). A save logs one note row with `skill`. A call while a playbook runs saves (not `BUSY_CHAT_WORDS`). The skill load text has the patch line for a home skill and not for a project one. Guidance names only tools that exist.
Red: revert `agent-tools.ts` (list test fails), the `reins_skill` branch (call gives "There is no tool reins_skill."), its place before the busy check (the run test gets the busy words), `finder.ts` (load line test fails).
Write the token count (chars of description + schema JSON, and tokens if a tokenizer is at hand) in the report.

## T5. Step skills reach the agent (server) - spec D1. About 1-2 h.
Files: `packages/server/src/drive.ts` (`runOptions`, `:237`), `packages/server/src/session.ts` (`execute`, `session.ts:1301-1315`, only the `runOptions` call), `packages/server/src/run-cli.ts` (only its `runOptions` call for `reins run`), tests.
Do: `runOptions` takes the skill inputs (`home`, `sources`, `env`, the caller's `redact`) and sets `skillText: async (n) => ...` once: find the usable, not shadowed skill named `n` and return its `readSkill` text (redacted, as `skillText` at `session.ts:1825`), or undefined. Both callers pass those inputs. No start-of-run refusal: the run-time "not installed" line covers it.
Tests (fake engine, session level): a playbook whose phase names a home skill sends its body in the turn. An unknown name gives the "not installed" line and the run goes on. A secret in the skill text is redacted in the turn. `reins run` gets the same text (run-cli test, fake engine).
Red: revert `drive.ts` (the turn has the "not installed" line, test fails), each caller (its test fails).

## T6. One end-of-job note - spec D4. About 1-2 h.
Files: `packages/server/src/session.ts` (`bigJobNote` `:1795-1822`, the wiring at `:789`, the `suggest` member at `:135`), `packages/server/src/server.ts` (remove `agentTools.suggest`, `server.ts:609-612`), `packages/server/test/session-helpers.test.ts`.
Do: the big and hard signals and texts of D4.
- Return `[]` while `run` is set.
- hard: a `tool_call` row whose `data.tool` is `reins_load` or `reins_call` and whose `data.input.id` resolves through `resolve()` to a skill or a skill-folder playbook, then 1+ `tool_result` with `error: true` after it. No call minimum. No "2+ errors" branch.
- Skill words at most once per chat and none after a `note` row with `skill`. A `ponytail:` comment: the flags live in memory, so after a restart the skill part can fire once more in the same chat.
- The Knowl part as it is. Still at most one note per final answer. Drop the draft-row check (`:1807`), since agent drafts are gone; keep it if a test shows user drafts need it, and say why.
- Wire `hostNotes: bigJobNote` when `tools` is set (`:789`), and remove the `suggest` member and `server.ts:609-612`.
Tests: replace the suggest-based cases at `session-helpers.test.ts:204-238` with these. Big gets `reins_skill` and `action playbook`, once per chat. Hard by a `reins_load` of `skill:x` then 1 error result (3 calls, 0 files) gets the patch words and no `playbook`. A bare name `x` in the load also counts. An error before the load does not. 2 error results with no skill load (5 calls) get no skill words. Small (4 calls, no error, no skill) gets no skill words. After a skill note row, no skill words. While a playbook runs, no note. Knowl on adds the Knowl words in the same note. No text matches `/again|comes back/`.
Red: revert `bigJobNote` and each new case fails (name them).

## T7. Paid real check and report. About 1-2 h, about $0.20.
Needs T1 to T6 in. Build first: `/d/nodejs/npm run build`. Use `reins ask --yes` with `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` unset, as W30 K5 did (`docs/plan/w30-run-K5.md`). The skills land in the real `~/.reins/skills`. Before the first run, list `~/.reins/skills`. Name the probe skill you make `w31-probe-*`; the agent picks B's name.
A. Pitfall, then patch (about $0.06):
- Make a fresh git repo `E:/bench/w31/probe-a`. `data.csv` uses `;` as its separator. `report.py` takes `--sep` (default `,`) and on the wrong separator exits 1 with `expected 3 columns, got 1`.
- Make the home skill `~/.reins/skills/w31-probe-csv-report/SKILL.md` with description `Make the sales report from a CSV file with report.py`, triggers `[sales report]`, and body `Run python report.py <file> and give the total.` (no `--sep`).
- Ask: `Make the sales report for data.csv and give me the total.`
- Pass: the skill was loaded, the error was hit, the job finished, and `reins_skill` action patch ran. SKILL.md now names `--sep`, and the chat log has one note row with `skill`. Say which nudge fired: the load line or the end note (this job may take fewer than 5 calls; the hard note has no call minimum).
- Then one more fresh chat with the same ask (about $0.02). Show it ran with `--sep` the first time.
B. Repeatable job, saved as a skill folder (about $0.12):
- Make a fresh git repo `E:/bench/w31/probe-b`, a small node project. `lib/a.js`, `lib/b.js` and `lib/c.js` each export a function. `npm test` uses `node:test`.
- Ask: `Every new module in lib/ gets the same treatment: a TypeError check when the input is not a number, and a test. Do it for a.js, b.js and c.js and make npm test pass; new modules will need the same.`
- Pass: the job took 10+ calls and 3+ files, the note fired, and the agent called `reins_skill` action playbook. `~/.reins/skills/<name>/` has SKILL.md and playbook.reins.md. `reins check` passes on the playbook. `reins skills` marks it `(playbook)`. `/api/workflows` (or the Playbooks page) lists it with `skill: true`.
- Also show it is one item for the agent: a node one-off script that calls `findSkills` and the finder (`find`) shows `playbook:<name>` and no `skill:<name>`.
- Hermes: the front matter has name equal to the folder name, a description of 1 to 1,024 chars on one line, and valid YAML. If a `hermes` CLI is on PATH, copy the folder into a temp Hermes home and show Hermes lists it. Otherwise say it was not run.
- If the agent does not save after the note, run it once more in a fresh repo. If it still does not save, the check fails. Report the note text it got and its last reply; do not change the prompt to force it.
Cleanup: list `~/.reins/skills` again, remove every folder the runs added (the probe skill and B's), and name them in the report.
Report `docs/plan/w31-report-T7.md`: costs per run, calls, the patch diff, the folder tree, the checks above, the removed folders, and anything that went wrong.

## Not in W31
- Delete and remove_file actions. Project-scope create. Writing project skills from `reins_skill`. Fuzzy patch. A read-before-write guard. A `skills:` on verify. Skill-folder playbooks as `blocks/`. Creating a skill-folder playbook from the Playbooks page. See spec section 3 for the defaults.

## What changed from v1
- Writes: home skills only (`Skill.writable` dropped); refused when the skill folder is a link, leaves `<home>/skills`, or the target's parent leads out of the skill; existing target must be a plain file (fixes 1, 2).
- `reins_skill` works during a playbook run (handled before the busy check); no end note while a run is on (fix 3).
- "Hard" = a skill or skill-folder playbook loaded, then 1+ error; no call minimum, no "2+ errors" branch; loads read from `data.tool` and `data.input.id` through `resolve()` (fix 4).
- CRLF and BOM kept on patch (fix 5).
- Check in memory before writing, no roll-back; changed-meanwhile refusal; temp file or folder with a dot name in the target's own folder; `saveSkill` fully sync; `skillTextProblem` exported by T2 (fix 6).
- Skill-folder playbooks drop names held by workflows (both scopes) and templates; the same set is the taken-name check (fix 7).
- T3 moved to Wave B before T4; Wave A is T1 and T2 (fix 8).
- T1 red check puts back both phase and subagent, or tests phase's `early` check (fix 9).
- Paid B asks a repeatable job; cleanup lists `~/.reins/skills` before and after and removes every added folder (fixes 10, 11).
- Fix 12, as the lead decided: the Playbooks page lists skill-folder playbooks with a `runs steps` tag and opens them in the editor; it saves only a home one (T2, with server and app tests). Q10 answered.
- Notes applied: Hermes facts read from the real file; SKILL.md cap 20,000 chars, 1 MiB per supporting file, resolved path stays inside; `DEVICE_NAME` on names and path parts; `yaml` `lineWidth: 0`; `#!` scripts executable; plain steps (`stepsIn`) in SKILL.md; skill-folder playbook know-how from `readSkill` (20,000); skill row kept when `playbook.reins.md` is broken; `disable-model-invocation` respected; D1 start-of-run refusal dropped and `skillText` set once in `runOptions` (`drive.ts` added to T5); sent set keyed by `t.sessionId`; `ponytail:` on the in-memory note flags; T6 owns the note wiring, `bigJobNote` and the `suggest` removal, T4 only fixes broken assertions; Browse dropped from the taken-name check; `session.ts:1741` comment updated; short field descriptions.
- Read-before-write guard skipped (the changed-meanwhile check covers the race; no code reason found). Spec Q11.
- Line references fixed: `bigJobNote` `session.ts:1804-1822` (constants from `:1795`), `compileTurn` `compile.ts:48-99`, `packages/server/src/palette.ts:73`.
