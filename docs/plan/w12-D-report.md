# W12 Task D report (docs and packing)

## Deviations
- The task text names `docs/plan/2026-11-15-w12-ship-plan.md`, `2026-11-15-w12-ship-spec.md` and branch `feat/w12-ship`. Those files do not exist here; the worktree has `2026-11-16-w12-cli-plan.md`, `2026-11-16-w12-cli-spec.md` and branch `feat/w12-cli`. I used those. Plan-review findings naming D: only 11 (the plan's D break-it line 129 is dropped; it is orchestrator work in O3 anyway). I did not run any D break-it.
- `bash` paths (`/d/nodejs/node`) do not exist in this PowerShell; I used `D:\nodejs\node.exe` and put `D:\nodejs` on PATH for npm.
- A scripted PowerShell edit was denied by the permission layer, so I used the Edit tool; it kept CRLF (checked).
- Failing-first: I wrote `scripts/packed-smoke.mjs` in one go, so I did not see a red run before it existed. The only check of its argument path is the green one below.

## Files changed (mine only)
```
 M .gitlab-ci.yml
 M CHANGELOG.md
 M README.md
 M docs/release.md
 M packages/server/package.json
?? scripts/packed-smoke.mjs
?? docs/plan/w12-D-report.md
```
`git diff --stat` (tracked files):
```
 .gitlab-ci.yml               |  6 ++++--
 CHANGELOG.md                 |  4 ++++
 README.md                    | 35 +++++++++++++++++++++++------------
 docs/release.md              | 25 +++++++++++++++++++++++++
 packages/server/package.json |  2 +-
```
Line endings: all five existing files stay CRLF (crlf count = lf count); the new script is CRLF like `scripts/parallel.mjs`. No U+2014 or U+2013 in any of them.

## What changed
- `scripts/packed-smoke.mjs <cliPath> <fakeClaude>`: temp `REINS_HOME` and project; `REINS_CLAUDE`, `FAKE_CLAUDE_SCRIPT` (reply turn plus one memory turn); runs `--version` (equals the version in the package.json next to `dist/`), `doctor --no-probe`, `ask hi` with stdin ignored (exit 0 and the reply text in stdout); prints `first line`, `reply`, `exit` in ms; 60 s kill; exit 1 on failure, 2 on bad args.
- `.gitlab-ci.yml`: the two smoke lines (Linux after the `check` line; Windows after it with the exit check, before `Pop-Location`); both desktop `changes:` lists add `packages/server/src/cli/**/*` and `packages/server/src/cli-*.ts` (quoted, because of `*`).
- `package.json` description per spec 6.1.
- `README.md`: cost bullet (`:6`), asking bullet (`:7`), the command block of spec 7 with its three lines (`--engine claude` is gone), the Limits sentence dropped. `:20` untouched (task R).
- `CHANGELOG.md`: three bullets under Unreleased (CLI commands, the $2 chat limit, `--yes`).
- `docs/release.md`: new "npm package (reins-ai)" section with `X.Y.Z`.

## Commands and results
- `node scripts/packed-smoke.mjs` -> prints `usage: node scripts/packed-smoke.mjs <cliPath> <fakeClaude>`, exit 2.
- `node --check scripts/packed-smoke.mjs` -> exit 0.
- YAML: `require('yaml').parse(.gitlab-ci.yml)` -> `yaml ok`.
- Em/en dash scan of README, CHANGELOG, release.md, the script, CI, package.json: none.
- `npm run lint` -> exit 0.
- `npm run typecheck` -> exit 2, only in a sibling file: `packages/server/test/chat-cap.test.ts(124,29)` and `(129,30)`: `capUsd` not in the create-options type (task M's code not there yet). None in my files.
- Guards (`vitest run` no-emdash, no-kind-branch, no-style-literal, no-memory-name, no-provider-name): 46 passed, 2 failed. Both failures are the same test, "no file looks a block up by name, and every other hit of a plain word is an exact line of the list" in `no-kind-branch.test.ts` (it runs in two projects, core and core-copy). D has no file under `packages/*/src`, so none of its lines can be a hit; the hits come from siblings' new or changed src (`cli.ts`, `cli-command.ts`, `cli/`, `session.ts`). I did not list the exact lines. No-emdash, no-style-literal, no-memory-name, no-provider-name are green.
- `no-kind-branch` hits in D's files: none (no src file).

## For the orchestrator
- Browser tests: none owned by D.
- The packed smoke cannot pass until H lands (`ask`). Run it in O3 as the plan says. The break-it for packing (remove `dist/cli` from a copy of the packed folder, smoke must exit 1 at `doctor --no-probe`, since `--version` is a fast path) is O3's, per finding 11.
- Not checked: the smoke script's `--version`, `doctor` and `ask` steps against a real build (no build allowed, `ask` not there yet); the Windows CI lines were not run; README lines were not compared against the built tree (O3).

ready for gate
