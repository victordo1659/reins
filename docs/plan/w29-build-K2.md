# W29 K2: a saved playbook's files must be runnable (the shell blocks `.reins`)

You are a builder in the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w29-shine). Do NOT git add, commit, stash, checkout or reset. Report to `docs/plan/w29-report-K2.md` (plain words, short bullets, no em dashes).

## The bug (real run, EvoClaw task 47, Reins, W29 K build 789068f)

W29 K (read `docs/plan/w29-report-K.md`) saves a playbook's files in `<dir>/workflows/<name>.files/` and shows their absolute paths on reuse. In the rerun the agent ran `python3 .reins/workflows/<name>.files/scripts/solve.py` and got "Blocked by Reins: this command names the Reins home, which Reins keeps closed." (`namesHome` in packages/server/src/loop/shell.ts: any `.reins` path in a command is refused). It then read the script with Read, rewrote it to /tmp, and ran that: the saved code never ran, so the rerun gained almost nothing (Claude Code's skill rerun: 2 tool calls, about 40% less time).

## Fix (keep the shell guard as it is; do not weaken namesHome)

When a playbook with saved files is given to the agent (the three places K added: the playbookFor note, reins_load of a playbook, the reins_run_playbook reply), Reins copies that playbook's `.files` folder to a work folder outside every Reins home and outside the project, for example `<os.tmpdir()>/reins-playbooks/<chat or run id>/<name>/` (pick; say why), and shows THOSE paths. The saved originals stay closed, so the agent cannot change a saved playbook by accident. Copy once per chat per playbook; a later copy in the same chat reuses it. Clean up: remove the chat's copies when the chat closes if there is an existing close hook, else rely on the tmp dir and say so. The note should tell the agent to run the copied entry script directly.

Check the runs side too: a playbook run (reins_run_playbook, runs in its own copy of the project) must get usable paths the same way.

## Tests

- Reuse shows paths outside `.reins` and outside the project, the files exist there with the saved contents, and a shell command naming the shown path is NOT refused by namesHome (call the real refuse/namesHome with the real home).
- The saved originals are unchanged after the agent writes to the copy.
- Each test red without its fix (mutation check; say which). tsc `/d/nodejs/node node_modules/typescript/bin/tsc --noEmit -p .`, eslint on changed files, and the K tests (`agent-tools`, `session-loader`, `finder`) plus shell/tools tests that touch namesHome: `CI=1 /d/nodejs/node node_modules/vitest/vitest.mjs run <files>`.

No Docker, no benchmark, no paid runs: a benchmark is running on this machine.
