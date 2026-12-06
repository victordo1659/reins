# W31 T2 report: a skill folder that is also a playbook

Done. tsc is clean, eslint is clean on all changed files. No git add, commit, stash, checkout or reset.

## What changed
- `packages/server/src/skills.ts`
  - `Skill.playbook` is the absolute path of `playbook.reins.md` when it is a plain file (`skillAt`).
  - `skillTextProblem(text, folder)` is the pure front matter check; `skillAt` calls it through one shared `readText`.
  - `homeSkillDir(home, name)` gives the real folder of `<home>/skills/<name>` only when it is a real folder (lstat, not a link) under the real `<home>/skills`. It gives undefined for a dot name, a path, a link or a miss.
- `packages/server/src/finder.ts`
  - The skill row leaves out a skill with `playbook` when a good (not broken) playbook marked `skill` has its name. A broken file, or a name a workflow or template holds, keeps the `skill:` item.
  - The playbook load of a skill-folder playbook gives the `readSkill` body (20,000 cap), with the folder file list cut off (those paths are in `.reins`, the shell refuses them; the temp copies come from the files note). The run line stays.
- `packages/server/src/server.ts`
  - `plainWorkflows(cwd)` (the old list), `skillPlaybooks(cwd, plain?)` (skills with `playbook`, minus names of workflows in both folders and template ids), `workflows(cwd)` adds them as `{ path, name, scope, skill: true, diagnostics }` (user for a home skill, project for others), `userOnly` ones too.
  - `agentTools.workflows` adds them minus `userOnly`: id is the skill name, path is the playbook file, purpose is the description, triggers, files (folder files except the two top files), `broken`, `usd`, and `skill: true`.
  - `palette()` leaves these skills out of Skills, so one entry shows under Playbooks.
  - The GET/PUT `workflow` and `preview` routes pass `skillPlaybooks(cwd)` paths.
- `packages/server/src/workflow-files.ts`: `resolveWorkflowPath` takes `skills` (paths) and `create`. A listed path resolves for read and preview. A write needs a home skill with `homeSkillDir` set and `real(abs)` equal to `<homeSkillDir>/playbook.reins.md`; else `400 This playbook is in a skill folder Reins does not write; edit the file itself.` `create: true` gets the same refusal. Other paths are unchanged. `readWorkflow`, `writeWorkflow`, `previewWorkflow` take the list as a last argument.
- `packages/server/src/agent-tools.ts`: `filesDirOf` gives the folder for a `playbook.reins.md`; `savedFiles` and `copyFilesTo` leave out the top-level `SKILL.md` and `playbook.reins.md` (the copy still holds them). I also added `skill?: true` to the `Playbook` interface (needed by the finder; one field, not in the "only" list, so flagging it).
- `packages/server/src/session.ts` `fileWork`: roots also take `<home>/skills`; the refusal words name it.
- `packages/server/src/cli/skills.ts`: marks `(playbook)`. The skill rows come from `/api/mods` (`actions.ts`, not mine), so it also reads `/api/workflows` and marks names with `skill: true`.
- `packages/server/src/mods/README.md`: one sentence on `playbook.reins.md`.
- `packages/app/src/TextTab.tsx`: `Listed.skill?: true`; a small exported `WorkflowName` row shows `runs steps` after the name of a skill item (`<small className="hint">`). No css file touched.

## Tests (all green)
- `skills.test.ts` (3 new): `playbook` set, a folder named that is not a file; `skillTextProblem` words equal `findSkills`'; `homeSkillDir` (real, junction link gives undefined, dot, `../`, `a/b`, `a\b`, miss).
- `finder.test.ts` (6 new): one `playbook:` item and no `skill:`, counts line 1 playbook; load body past 3,000 chars with no folder file list, temp files, run line; plain playbook steps unchanged; broken file keeps `skill:`; a same-named workflow keeps both ids; `userOnly` is neither.
- `skill-playbook.test.ts` (new, 7, real server): `/api/workflows` has `skill: true` with scope user and project; palette has one entry under Playbooks and `plain-one` under Skills; same-named workflow and template hide it; GET and preview read it and a `SKILL.md` path is refused; PUT writes a home one and `create: true` is refused; PUT on a linked home skill and on a project skill is refused with the exact words and bytes stay; a bad `playbook.reins.md` lists with an error.
- `agent-tools.test.ts` (2 new): 8c `reins_run_playbook` on a skill folder starts (run row), the reply has a `reins-playbooks-...run.py` temp path and no `SKILL.md` or `playbook.reins.md`; counts line has one more playbook and no skill; `disable-model-invocation` gives "There is no playbook" and the same count as a plain home. 8d the file lists (skill folder, `copyFilesTo`, an old `.files` folder unchanged, with a `SKILL.md` kept in it).
- `packages/app/test/workflowName.test.ts` (new, 2): the tag shows for a skill item only; the error dot stays.
- Also run and green: `server.test.ts`, `workflow-files.test.ts`, `server-palette.test.ts`, `palette.test.ts`, `agent-tools-pure.test.ts`, `session-loader.test.ts`, `p29a-http.test.ts`, `nodeFace.test.ts`, and all of `agent-tools.test.ts`.

## Red checks (HEAD's version put back, then my version restored; `git diff --stat` matched after each)
- `finder.ts`: the "one playbook item" and the "load past 2,000 chars" tests fail.
- `skills.ts`: all 3 new skills tests fail.
- `TextTab.tsx`: both `workflowName` tests fail.
- `server.ts`: 6 of 7 `skill-playbook` tests fail (list has no `skill`, palette, GET, PUT, linked, bad playbook).
- `workflow-files.ts`: GET/preview, PUT and the PUT-refusal tests fail.
- `session.ts` (`fileWork`): 8c fails (run refused, "must be under the session folder").
- `agent-tools.ts`: 8c (no files) and 8d fail.
- Not red on purpose: the "broken file", "same-named workflow" and `userOnly` finder cases, which describe where nothing changes from today. They guard the new hide rule from going too far.

## Notes for T3 and T4
- `skillTextProblem` and `homeSkillDir` are exported from `skills.ts`.
- The taken-name set is the ids of `deps.agentTools.workflows(cwd)` that are not `skill` plus `deps.agentTools.templates()` (what `skillPlaybooks` drops by). `skillPlaybooks` lives inside `startServer` and is not exported; the `agentTools` type in `session.ts` is T4's, so I did not add a member there. If T4 wants a direct list, add one `taken(cwd)` member that returns `[...plain names, ...template ids]`.
- `server.ts` has a lone CR in HEAD (git calls it `-text`), and it is LF in the tree; I kept it LF. Other edited files stayed CRLF.
- Left out on purpose: a skill nested deeper than the top of `<home>/skills` (`group/x`) lists and reads, but a Playbooks page save is refused (`homeSkillDir` is top level only).
- `cpSync` of the whole skill folder to the temp dir has no size cap (the listed files are capped at 30). A big `scripts/` tree is copied whole. `ponytail`: add a filter or a size cap if a real skill is large.
