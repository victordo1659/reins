# W31 spec v2: skills and playbooks work together, the agent saves and improves skills

v2 (2026-12-06): folds in the review `docs/plan/w31-review.md` (all 12 blocking fixes, fix 12 as the lead decided, and the non-blocking notes). What changed from v1 is listed at the end of `docs/plan/w31-plan.md`.

Base: branch feat/w30-lean at 1470dee. Owner decisions of 2026-12-06 are final (brief: `docs/plan/w31-plan-brief.md`).
Words: SKILL = a SKILL.md folder of know-how (scripts/, templates/, references/), readable as-is by Hermes, Claude Code and Codex. PLAYBOOK = what Reins runs (steps, blocks, gates, sub-agents, retries). The name "playbook" stays.

## 0. Facts this spec rests on (read from the code)

Skills today
- A skill is a folder with SKILL.md; Reins finds, lists and reads it, never runs it (`packages/server/src/skills.ts:1`).
- Order: `<home>/skills` first, then the sources the agent reads, then Browse-only sources; a later same-named skill is `shadowedBy` the first (`skills.ts:126-161`). The chat's skill list never scans Browse sources (`skills.ts:130-131`).
- At the top of `<home>/skills` a skill folder may be a link (`skills.ts:116`, `links` is true for home), and `readSkill` resolves the folder with realpath (`skills.ts:170`). So a home skill can point into `~/.claude/skills` or the Hermes folder.
- Sources: `skills-project` reads `.agents/skills` and `.claude/skills` in the project (`mods/skills-project/mod.json`, `read: true`); `.claude/skills` is Claude Code's folder (`mod.json:10`). `skills-hermes` (`~/AppData/Local/hermes/skills`, `~/.local/share/hermes/skills`), `skills-claude-code` (`~/.claude/skills`) and `skills-codex` are Browse only (`read: false`); Add copies one into `<home>/skills` with a temp folder then a rename, and refuses a name clash (`mods/actions.ts:478-488`).
- Front matter read: `name`, `description` (cut to 250 for display), `disable-model-invocation` (sets `userOnly`, which hides the skill from the agent, `finder.ts:88`), `triggers` (`skills.ts:86-104`). `readSkill` gives the body between begin/end marks plus the file list, redacted and capped at AGENTS_MAX 20,000 chars (`skills.ts:57-60`, `:167-189`, `loop/system.ts:7`). Dot names are skipped by the scan and the file list (`skills.ts:113`, `:184`).
- The agent sees a skill as `skill:<name>` in `reins_find` (`finder.ts:86-90`); the / and # popup lists skills under "Skills" (`packages/server/src/palette.ts:73`, fed by `server.ts:1055-1069`).

Playbooks today
- Saved playbooks are `*.reins.md` files directly in `<cwd>/.reins/workflows` (project) or `<home>/workflows` (user) (`server.ts:1044-1052`, `workflow-files.ts:21-55`). Their saved files sit in `<name>.files` next to them (`agent-tools.ts:240-244`). The Playbooks page lists `/api/workflows` and opens a file through `GET/PUT .../workflow` and `.../preview`, all checked by `resolveWorkflowPath` (`app/src/TextTab.tsx:120`, `:419-433`, `server.ts:1571-1582`).
- The chat's playbook list merges workflows and templates (`session.ts:1843`); a duplicate id makes `resolve` answer "More than one item" (`finder.ts:283-285`). A bare name also resolves (`finder.ts:284`).
- The shell refuses any command that names a `.reins` path (`loop/shell.ts:62`), so a playbook's files are copied to a private temp dir per chat before the agent sees their paths (`agent-tools.ts:246-254`, `session.ts:995-1006`).
- A playbook can already run another playbook: the `playbook` block reads `<name>.reins.md` from a `blocks/` folder next to the file (`run-cli.ts:318-334`), inline or `session: own`, with a self-run check (`mods/playbook/index.ts:239`), at most 8 levels (`:24`, `:229`, `:240`), and at most 2,000 steps and 2 M chars per outermost playbook (`:29-30`, `:297`). A chat that is running a playbook refuses another `reins_run_playbook` (`session.ts:1785`, `agent-tools.ts:28`). Run steps borrow the chat session (`session.ts:1307`, `session: lent`).
- A step cannot name a skill. Step attributes are the union of what the block kinds declare (`core/src/validate.ts:35`, `:80-89`); phase declares `mode` (`mods/phase/index.ts:17`), subagent `model, reasoning, usd, mode` (`mods/subagent/index.ts:15`). A step's turn text is built by `compileTurn` (`core/src/compile.ts:48-99`) at two places: a main-line turn (`core/src/run.ts:2011-2018`) and a subagent turn (`run.ts:1125-1127`). A subagent's engine gets no Reins agent tools, so it cannot `reins_load` a skill itself (`session.ts:909-929`: no `onAgentTool`, no `agentTools`). Both the chat and `reins run` build their run options with `runOptions` (`drive.ts:237`). A track's session can close and reopen (`run.ts:913`, `:1905`).

Agent save tools today
- `reins_save_playbook` (loadable, asks a card unless auto-approve; `agent-tools.ts:87-96`, `session.ts:2056-2084`) writes `<home>/workflows/<name>.reins.md` plus `.files`, and keeps a `#!` script executable (`session.ts:2075`). Its text says "Call it only after the user said yes" (`agent-tools.ts:90`).
- `reins_suggest_playbook` (loadable, `readOnly`, never asks; `agent-tools.ts:138-144`, `session.ts:1916-1927`) makes a draft from the chat through the user's Save path; the draft is a rail card (`drafts.ts:158-177`, `app/src/SuggestedPlaybooks.tsx:6`).
- Fixed tools (always in the tool list): `reins_memory, reins_helpers, reins_find, reins_load, reins_call` (`agent-tools.ts:148`); the rest are loadable (`session.ts:742-745`).
- Approval: a tool that is not `readOnly` asks one card, unless the chat has auto-approve or its own fence (`session.ts:1741-1760`). This is already the owner rule of 2026-11-28.
- `CALLS` runs after `if (run) return BUSY_CHAT_WORDS` (`session.ts:1785`); `reins_memory` is handled before it (`session.ts:1777`).
- Key refusal: `redactor.has(text)` then `KEY_IN_WORKFLOW` (`secrets.ts:157`, used at `agent-tools.ts:289`, `:352`, `workflow-files.ts:69`).
- Windows device names (`con`, `nul`, ...) pass `SKILL_NAME`; `run-cli.ts:316` has `DEVICE_NAME` for them.

End-of-job note today
- `bigJobNote` (`session.ts:1804-1822`, its constants from `:1795`): on the final answer only. Big = 10+ tool calls and 3+ changed files in this job: offers `reins_suggest_playbook`. Finding = Knowl on, 5+ calls, 1+ file: asks for 1 to 3 Knowl findings. Each part once per chat; none after a draft row. It is wired only when `tools.suggest` exists (`session.ts:789`). Tests: `test/session-helpers.test.ts:204-259`, `test/loop-host-notes.test.ts`.
- Error tool results are kept in the log as `engine` rows (`session.ts:236` KEPT has `tool_result`; a failed result has `error: true`, `core/src/fake-engine.ts:93`). A shell exit that is not 0 is also `error: true` (`loop/shell.ts:192`, `loop/engine.ts:903`), so errors alone do not mean a job was hard.

Hermes (reference)
- Read from `hermes-agent/tools/skill_manager_tool.py` in the Hermes folder (`C:/Users/Admin/AppData/Local/hermes`). One tool, `skill_manage`, with actions create, patch (old/new string, fuzzy: `:548-551`), edit (full rewrite), delete, write_file and remove_file under the four folders references/, templates/, scripts/, assets/ (`:113`). Skills live in the user's Hermes home. Its guidance: after a hard or multi-step task, or a tricky fix, save the method as a skill. When a skill you use is outdated, incomplete or wrong, patch it at once, without being asked. A skill that is not kept up to date does harm.
- Its limits: description at most 1,024 chars (`:109`), SKILL.md at most 100k chars (`:110`), 1 MiB per file (`:111`), the resolved path must stay inside the skill folder (`:390-392`), and a file must be read before it is written (`:409-414`).
- Claude Code reads `name` and `description` from SKILL.md front matter and ignores keys and files it does not know. The open skill format limits are: name of 64 lowercase letters, digits and hyphens, the same as the folder name; description of 1,024 chars at most.

## 1. Decisions

### D1. A step can use skills: a `skills:` attribute (link 1)
- New attribute `skills: name, name` on `phase` and `subagent` steps (the two kinds that send a turn of their own). At most 5 names, each matching `SKILL_NAME` (`skills.ts:13`).
- The turn gets a section after "Always": `Skills for this step (know-how; follow them where they fit):` then each skill's text as `readSkill` gives it (body, folder, file list; redacted, capped). An unknown name at run time gives one line: `The skill <name> is not installed here.`
- Once per session: on the main line a skill's text is sent the first time a step names it, not again on a retry or a later step (the session already holds it). The "already sent" set is keyed by the session (`t.sessionId`), not by the track, so a track whose session closed and reopened gets the text again. A subagent opens a fresh session for each turn, so it always gets the text.
- No start-of-run refusal: the run-time "not installed" line covers an unknown name, and a refusal would need code in two places (the chat and `reins run`).
- The text comes from one `skillText` option, set once in `runOptions` (`drive.ts:237`), which both the chat and `reins run` use.
- No nesting is added: a skill is text, it cannot start a playbook, so there is no loop to guard. Playbook-in-playbook already has its guards (section 0). Nothing else is built for link 1.
- Why inline text and not "load skill:x": a subagent step has no loader (section 0), and one path for both kinds is less code.

### D2. A reusable playbook saved as a skill folder (link 2)
Folder format (one place, readable by every harness):
```
<skills root>/<name>/
  SKILL.md            front matter: name, description. Body: the know-how and the steps in plain Markdown.
  playbook.reins.md   the steps Reins runs (same format as any saved playbook)
  scripts/ templates/ references/ assets/   optional, the code and files the job needs
```
- A skill folder is a playbook when it holds a plain file `playbook.reins.md` at its top. No front matter key. Other harnesses ignore the extra file.
- SKILL.md body starts with one line for other agents: `Reins runs this as a playbook (playbook.reins.md). Other agents: follow the steps below.` The body holds plain steps, never raw playbook syntax.
- Loaded once, from `findSkills`: the skill gets `playbook: <abs path>`. Then:
  - `reins_find` and the counts line: such a skill is NOT a `skill:` item. It is ONE `playbook:<name>` item. Its purpose is the skill description. Loading it gives the know-how from the `readSkill` body (up to 20,000 chars, not STEPS_MAX 2,000) and the run line, as a playbook load does today (`finder.ts:94-104`). Its files are the folder's files except SKILL.md and playbook.reins.md, as temp-copy paths.
  - A broken `playbook.reins.md` is dropped from the playbook list (`finder.ts:93`), so then the skill row keeps the skill: it stays a `skill:<name>` item.
  - `disable-model-invocation: true` (`userOnly`) is respected: the agent sees no `playbook:<name>` item for it; the user still sees it in the popup and on the Playbooks page.
  - Names: a skill-folder playbook whose name a workflow (either scope) or a template already has is left out of the playbook list, so ids stay unique (section 0, `finder.ts:283-285`). It shows nowhere as a playbook then, as a shadowed skill.
  - The / and # popup: one entry under Playbooks (it runs the file). It is not also under Skills.
  - The Playbooks page (lead's decision, review fix 12): it lists skill-folder playbooks with a `runs steps` tag, in "Mine" for a home skill and "This project" for a project skill, and opens them in the editor. So a playbook the agent saved stays visible where `reins_save_playbook`'s did. The editor saves only a home skill whose folder is a real folder under `<home>/skills` (the D3 rule); any other is read-only there and a save is refused with words. New playbooks from the page still go to the workflows folders.
  - Running: `fileWork` also accepts files under `<home>/skills` (`session.ts:1398-1399` today allows only the cwd and `<home>/workflows`). Project skill folders are under the cwd already.
  - Files: a skill folder in `<home>/skills` is under `.reins`, so the shell refuses its paths. Its files go through the same per-chat temp copy as `.files` (`filesDirOf` gives the skill folder for a `playbook.reins.md` path).
- Old single-file playbooks and `.files` folders keep working unchanged.

### D3. One save tool: `reins_skill` (link 3)
- Name: `reins_skill`. Like Hermes' `skill_manage`, with only the actions W31 needs:
  - `create`: name, description, text (the SKILL.md body). Writes a new skill folder.
  - `patch`: name, old_text, text, optional file (default SKILL.md; else a path the skill lists, including `playbook.reins.md`). `old_text` must occur exactly once (refusal words say "not found" or "found N times", as `reins_memory` does). CRLF: when the file has `\r\n` and `old_text` has none, the match uses `old_text` with `\n` turned into `\r\n`, and `text` is written the same way. A leading BOM is kept.
  - `file`: name, file, text. Adds or replaces one file under `references/`, `templates/`, `scripts/` or `assets/`.
  - `playbook`: name, description, text (the steps in plain Markdown, or a whole `.reins.md`), optional files (as `reins_save_playbook` takes them, but under those four folders). Writes the D2 folder: SKILL.md from description and the plain steps (`stepsIn(text)` when `text` is a whole `.reins.md`, else `text`), `playbook.reins.md` from `playbookFile(name, text)` (`agent-tools.ts:344-348`), and the files.
  - Not built: delete, remove_file, full rewrite. Patch and file cover fixes. A user removes a skill on the Add-ons page.
- It REPLACES `reins_save_playbook` and `reins_suggest_playbook` (both specs, their calls and `callSuggest`/`callSave` in session.ts). `reins_run_playbook` stays (the call behind every `playbook:` item).
  - Why replace and not wrap: the owner wants one save tool, and the approval card already does what the suggestion did. Auto-approve on means it just saves. Off means one card. Keeping suggest would give the agent two ways to do one thing and keep a "call only after the user said yes" rule that goes against the 2026-11-28 decision. The user's own "Save as playbook" draft path (`drafts.ts`) is not touched.
- Approval: not `readOnly`, so it asks one card unless auto-approve or the chat's own fence says yes (`session.ts:1752`). Card words: `Save to the skill {name} ({action}).` The comment at `session.ts:1741` ("a save writes inside the folder") is updated: `reins_skill` writes `<home>/skills`.
- During a playbook run: `reins_skill` is handled before the busy check, as `reins_memory` is (`session.ts:1777`), so a step skill that turns out wrong can be patched in the run where it fails.
- Secrets: refuse the call when `redactor.has` is true for the name, description, text, old_text, any file name or file text. Same check as today. The words come from a new constant `KEY_IN_SKILL = 'That text contains a saved key, so it was not saved. Keys never go in a skill.'` placed next to `KEY_IN_WORKFLOW` in `secrets.ts`.
- Checks before any write:
  - name `SKILL_NAME` and not a Windows device name (`DEVICE_NAME`, `run-cli.ts:316`, exported for this); the same device check on every part of a file path.
  - description one line, 1 to 1,024 chars.
  - SKILL.md text at most AGENTS_MAX 20,000 chars after the change, so a saved skill is never cut when loaded (`skills.ts:57-60`).
  - every file path relative, no `..`, no colon, no backslash (`filesCheck` rules, `agent-tools.ts:283`); each supporting file at most 1 MiB (Hermes' cap); the `playbook` action's files also pass `filesCheck` (FILE_BYTES 200 KB a file, FILES_BYTES 1 MB, FILES_MAX 30, `agent-tools.ts:39-41`).
  - Write safety (patch and file): the skill is a home skill (`source === 'home'`); `fs.lstatSync(skill.dir)` is a real folder, not a link; `real(skill.dir)` is under `real(<home>/skills)`; the realpath of the target's parent folder is under `real(skill.dir)` (so a `references/` link that leads out is refused); an existing target is a plain file (`lstat().isFile()`).
  - The new bytes are built and checked in memory before anything is written: SKILL.md must read with no `problem` (`skillTextProblem(text, folder)`, a pure part carved out of `skillAt`, `skills.ts:89-102`), and `playbook.reins.md` must pass `saveCheck` (`agent-tools.ts:350-355`). A failure refuses with the reason and writes nothing. No write-then-roll-back.
- Writes are whole-or-nothing and fully sync:
  - create and playbook write a dot-named temp folder in `<home>/skills`, then rename it (the Add pattern, `actions.ts:488`).
  - patch and file write a dot-named temp file in the target's own folder, then rename it (a rename across drives fails, and dot names are skipped by the scan and the file list). Just before the rename, the target is read again; if it changed since the check, the call is refused: `The skill changed meanwhile; load it again.` This covers two sessions sharing a home.
  - A written file whose text starts with `#!` is kept executable (mode 0o755 off Windows, as `session.ts:2075`).
  - Front matter is `yaml.stringify({ name, description }, { lineWidth: 0 })`, so the description stays one line for simple parsers.
  - No read-before-write guard as in Hermes: `patch` needs `old_text` the agent must have seen, and the changed-meanwhile check covers the race. Nothing in the code needs more.
- Where skills are written: only `<home>/skills` (the user folder). Why: (1) `<home>/skills` is read first and wins over a same-named skill (`skills.ts:143`). (2) The agent must not add or change files in the user's project without asking; the memory guidance already keeps agent notes out of project files people review (`mods/guidance-claude-code/50-memory.md`). (3) Facts about one project go to Knowl, not skills. (4) Add already writes there, so the Add-ons page lists and removes it.
  - A project skill (`.agents/skills`, `.claude/skills`) is never written by `reins_skill`: the agent edits it with its normal file tools and normal approval. With the link checks, Reins never writes into another app's folder.
  - A name that a found skill (usable or shadowed; Browse sources are not scanned, and Add already refuses a clash) or a playbook (either workflows scope, or a template) already has is refused: `A skill or playbook named <name> exists. Patch it, or pick another name.`
- After a save, one `note` row with `{ text, skill: name }`, for example `Saved the skill csv-report (patch).` The app already shows notes, and D4 reads the `skill` field.
- Fixed, not loadable. Why: the patch case comes up mid-job, right after a skill load. The D4 note and the skill-load line (below) must point at a tool the agent can call at once, without a find and load round. Hermes also keeps `skill_manage` always on.
  - Token cost: the description is about 600 chars; the schema must stay small, with short field descriptions (`reins_save_playbook`'s schema alone is about 700 chars). It is cached after the first: at $3 per M input about $0.001 for an uncached turn and about $0.0001 for a cached one.
  - The loadable list loses 2 entries (`reins_save_playbook`, `reins_suggest_playbook`). Acceptance: a test caps `JSON.stringify({description, schema})` at 1,500 chars. The builder reports the real count.
- One line is added to a skill's load text (in `finder.ts` skill row, no `file`, home skill only): `If this skill turns out wrong or misses a step, fix it with reins_skill (action patch).`
- Description (agent-facing, final wording may be cut, never lengthened past the cap):
  `Save know-how as a skill so later chats and other agents can use it. create: a new skill (name, description, text is the SKILL.md body). patch: fix a skill in place (old_text is a unique part of the file, text replaces it; file for another file of the skill). file: add or replace a file under references/, templates/, scripts/ or assets/. playbook: save a large job whose steps fit the blocks as a skill Reins can also run (text is the steps in plain Markdown, files the scripts you wrote). Save only what lasts: a method that worked, a pitfall and its fix. When a skill you loaded was wrong or missed a step, patch it. No secrets.`

### D4. One end-of-job note (link 4)
`bigJobNote` keeps its shape: final answer only, at most one note per answer, one extra round. Changes:
- Wired whenever the chat has the agent tools (`session.ts:789` reads `tools?.suggest` today; it becomes `tools`).
- No note while a playbook runs (`run` is set): run steps borrow the chat session, so today the note can fire at a step's final answer.
- Signals for this job (rows since the last user message, as today):
  - big = 10+ tool calls and 3+ changed files (unchanged).
  - hard = a skill or skill-folder playbook was loaded in this job, and at least 1 `tool_result` row with `error: true` came after that load. No call minimum. "Loaded" is an `engine` `tool_call` row whose `data.tool` is `reins_load` or `reins_call` and whose `data.input.id`, resolved through `resolve()` (a bare name also resolves), is a skill or a skill-folder playbook. The row's own `id` is the call id, not the item. Errors with no skill loaded are not "hard": such a pitfall goes to Knowl (D3 reason 3).
- Skill part, once per chat, not after a `note` row with a `skill` field in this chat (the agent already saved):
  - big: `This job took {calls} tool calls and changed {files} files. If you found a method worth keeping, or hit a pitfall a skill should warn about (above all when a skill you loaded was wrong or missed a step), save or fix it with reins_skill before you finish. If the job was large and its steps fit the blocks (find them with reins_find, kind block), you may save it with reins_skill, action playbook. If none of this fits, ignore this note.`
  - hard and not big: `Before you finish: if a skill you loaded was wrong or missed a step, fix it with reins_skill, action patch. If you hit a pitfall a skill should warn about, save it with reins_skill. Not for a one-off fix; if nothing lasts, ignore this note.` (no playbook words)
- `bigNoted` and the skill flag live in memory only, so after a restart the skill part can fire once more in the same chat (`ponytail:` comment).
- The Knowl part is unchanged (W30 K5) and joins the same note.
- Small one-off work (not big, and no skill loaded with an error after it) gets no skill words.
- No text says "comes back" or "again" (kept from the W20 rule; `session-helpers.test.ts:217`).
- The guidance file `mods/guidance-claude-code/40-save.md` is rewritten to match. Use `reins_skill`, do not offer it for small work, patch a wrong home skill at once (a project skill: edit the file), and save a playbook only for a large job that fits the blocks; a saved playbook shows on the Playbooks page. `20-playbook.md` stays.

## 2. Acceptance checks
Offline (vitest, fake engine, no money). Every check is red with the change taken out:
1. A phase step with `skills: a` sends skill a's text in its turn once across a gate retry; a new session on the same track gets it again. A subagent step with `skills: a` gets it every turn. An unknown name gives the "not installed" line in the turn. More than 5 names, or a bad name, is a load error.
2. A home skill folder with `playbook.reins.md` shows as exactly one item: `playbook:<name>` in `reins_find`, none as `skill:<name>`, and one popup entry under Playbooks. Its load gives the `readSkill` body (past 2,000 chars). It runs through `reins_run_playbook`. Its scripts reach the agent as temp-copy paths. A same-named workflow or template wins. A broken `playbook.reins.md` keeps the `skill:<name>` item. A `userOnly` one is not shown to the agent. The Playbooks page lists it with `runs steps`, opens it, and saves a home one; a save on a linked home skill is refused.
3. `reins_skill` create, patch, file and playbook each write what they should and log one `note` row with `skill`. A key in any text field refuses with `KEY_IN_SKILL` and writes nothing. A patch with 0 or 2 matches refuses. A patch on a CRLF file with an LF `old_text` works and keeps CRLF. A patch that would break the front matter or the playbook refuses and writes nothing. A file changed between check and rename refuses. A taken name refuses. A path with `..`, a device name, a linked home skill, a `references` link that leads out, and a project skill refuse. A SKILL.md past 20,000 chars refuses. Auto-approve off gives one card; on gives none. It works while a playbook runs.
4. `reins_save_playbook` and `reins_suggest_playbook` are gone from the specs. `FIXED_TOOLS` has `reins_skill`. The spec is at most 1,500 chars.
5. Note: a big job gets the big text, once per chat. A hard job (a skill load, then 1 error result, any number of calls) gets the hard text. A job with errors but no skill load gets no skill words. A small fix gets no skill words. No skill words after a skill save in the chat. No note while a playbook runs. Knowl words are unchanged.
6. Old single-file playbooks with `.files` still list, load and run (existing tests stay green).

Paid (about $0.20 in all, `reins ask --yes`, see plan T7):
- A. A chat loads a home skill that misses a step, hits the error, finishes, and patches the skill. SKILL.md now holds the missing step.
- B. A repeatable job ("every new module in lib/ gets the same treatment") ends with `reins_skill` action playbook. The folder has SKILL.md and playbook.reins.md. `reins check` passes on the playbook. `reins_find` shows one item. The SKILL.md front matter passes the format check (name equals the folder name, description 1 to 1,024 chars, valid YAML), and Hermes lists it if the `hermes` CLI is installed.
- Cleanup: every folder the runs added to `~/.reins/skills` (a before/after list) is removed and named in the report.

## 3. Open questions (default in brackets; work goes ahead on the default)
1. Should `create` take `where: project` to write `.agents/skills/<name>` when the user asks? [No in W31. User folder only. Add it when a user asks for team skills.]
2. Should patch use fuzzy matching like Hermes (whitespace and indent tolerant)? [No. Exact unique match with clear refusal words, as `reins_memory`, plus the CRLF rule. Add a whitespace-collapsed second try if real runs show misses.]
3. Delete and remove_file actions? [No. The Add-ons page removes a skill. Add them if agents ask for them in real runs.]
4. Should a skill-folder playbook also be attachable with # as know-how? [No. One entry, under Playbooks. Loading it via reins_find gives the know-how.]
5. May a `playbook` block (playbook in a playbook) name a skill-folder playbook? [No. The block reads `blocks/` only. Copy the file there.]
6. Should `skills:` also go on `verify` and other turn blocks? [No. Only phase and subagent send their own prompt.]
7. Should the agent's old drafts path (agent-made draft rows) be kept for users who liked the card? [No. Auto-approve off already gives one card. The user's own Save as playbook stays.]
8. Reserved words in names (Claude.ai upload refuses "anthropic", "claude")? [Not enforced. Claude Code and Hermes do not refuse them.]
9. Hermes compatibility beyond the front matter (metadata.hermes tags)? [Not written. Hermes reads name and description.]
10. Skill-folder playbooks on the Playbooks page and in the editor? [Decided by the lead: yes, listed with a `runs steps` tag and opened in the editor; only a home one is saved from there (D2). The page's "New playbook" still writes the workflows folders.]
11. A read-before-write guard as Hermes has? [No. The changed-meanwhile check covers the race (D3). Add it if real runs show the agent writing files it never read.]
