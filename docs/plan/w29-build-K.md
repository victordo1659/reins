# W29 K: playbooks keep their code (files next to the playbook)

You are a builder in the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w29-shine). Do NOT git add, commit, stash, checkout or reset. Report to `docs/plan/w29-report-K.md` (plain words, short bullets, no em dashes).

## Why (measured, W29 EvoClawBench, 5 tasks x 3 harnesses, bench/evoclaw/results.jsonl)

A saved Claude Code skill is a folder: SKILL.md plus the script the agent wrote. Its rerun just runs the script: about 40% less time and 35% less cost than the first run, every task. A Reins playbook is one text file (`reins_save_playbook(name, text)` in packages/server/src/agent-tools.ts and `callSave` in session.ts write `<dir>/workflows/<name>.reins.md`). It keeps only the steps, so the rerun redoes the work: 5 to 30% gains, one rerun cost more. The owner: "playbooks are weaker than skills because they don't save the usable code, just instructions."

## Build (smallest change; copy how skills already do it: skill folders, readSkill, skills-project)

1. `reins_save_playbook` takes optional `files`: relative path -> text (scripts, templates, data the job needs). Saved in a folder next to the playbook (for example `<dir>/workflows/<name>/` with the .reins.md as its main file, or `<name>.files/`; pick what fits the existing workflow loader and say why). Same safety as today: saveCheck (secrets refused) on every file, names confined to the folder (no `..`, no absolute paths), a size cap per file and total (pick numbers, name them), 409 on a taken name as now. Update the tool's words so the agent knows to save the code it wrote and that a rerun should run that code instead of rewriting it.
2. When a playbook is given to the agent (playbookFor note, reins_load of a playbook, reins_run_playbook), the agent sees the absolute path of each saved file, so it can run them. `run` blocks in a playbook can call them.
3. The playbook list, Browse, export/import, delete and rename keep working with the folder (find every reader of workflows: `grep -rn "workflows" packages/server/src`). Old single-file playbooks keep working untouched.
4. Tests (vitest; `CI=1 /d/nodejs/node node_modules/vitest/vitest.mjs run <file>`): save with files, the paths reach the agent on reuse, secrets in a file are refused, `../x` refused, old playbooks still load. Each new test red without its fix (mutation check; say which). tsc `/d/nodejs/node node_modules/typescript/bin/tsc --noEmit -p .` and eslint `node node_modules/eslint/bin/eslint.js <files>` clean. Run the existing playbook/workflow/agent-tools/session tests that touch this.

Do not run Docker or any benchmark: a benchmark is running on this machine. No paid model runs.
