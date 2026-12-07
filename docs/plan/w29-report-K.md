# W29 K: playbooks keep their code

## What changed
- `reins_save_playbook` takes optional `files` (relative path -> text). They are saved in `<dir>/workflows/<name>.files/`, next to `<name>.reins.md`.
- Why `<name>.files/` and not `<name>/`: the workflow list reads only `*.reins.md` in that folder, so the folder never shows as a playbook and no loader, resolver or Browse code had to change. `blocks/` already means something in that folder, so a bare `<name>/` could clash.
- Safety: every file path and text goes through the secret check (`KEY_IN_WORKFLOW`). Paths must be relative, with no `..`, `.`, empty part, backslash, colon, NUL or leading `/`. Caps (named in `agent-tools.ts`): `FILES_MAX` 30 files, `FILE_BYTES` 200 KB per file, `FILES_BYTES` 1 MB in all. Everything is checked before anything is written.
- A taken name still gives 409 (the playbook is written first with `wx`; the folder only after that). If writing the files fails, the playbook and folder are removed again. A leftover folder of a deleted playbook is cleared first.
- The tool description now tells the agent to save the code it wrote in `files`, and to say in the text which file to run.
- The agent sees absolute paths on reuse: in the `playbookFor` note, in `reins_load` of a playbook, and in the `reins_run_playbook` reply. They come from `savedFiles()`, which the server's playbook list now adds as `files`. A `run` block can call those paths.
- Old single-file playbooks: no `.files` folder, so no files lines, nothing else changes.

## Not touched, and why
- There is no delete, rename or export route for playbooks in `packages/server/src` (only list, GET and PUT of one file, and the mod import in `mods/actions.ts`, which writes one file). So there was nothing to adapt. If a delete or rename is added later, it must move or remove `<name>.files/` too.
- The paths are not added to the prompts of a run that `reins_run_playbook` starts (only to the agent's reply). A playbook's own text should name the files it uses.

## Tests
- `agent-tools.test.ts` 9b: save with files (content on disk, `savedFiles` list), key in a file refused, `../x` refused, `/etc/x` refused, file over the cap refused, no stray folder left, old playbook has no files.
- `session-loader.test.ts`: the paths reach the agent in the fitting-message note and in `reins_load`; an old playbook has no "Saved files" lines.
- Mutation checks (each red, then source restored):
  - path check turned off: 9b fails (`../x` saved).
  - secret check on files removed: 9b fails.
  - per-file cap removed: 9b fails.
  - files line removed from the `playbookFor` note: the session-loader test fails.
- Ran in full, all green: agent-tools, session-loader, agent-tools-pure, loop-agent-tools, guidance (117 tests). tsc and eslint clean on the changed files.
- Not tested: the `reins_run_playbook` reply line and the `reins_load` path were only covered through the stub list, not through a real saved folder end to end. No Docker, no benchmark, no paid runs.
