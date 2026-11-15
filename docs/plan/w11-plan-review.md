# Review of 2026-11-15-w11-ship-plan.md

Reviewed on `feat/w11-ship` at 5568708 against the revised spec (sections 7 and 8 binding) and the code. I opened every file each step edits, plus the tests that pin their text.

## Verdict: APPROVE WITH CHANGES

Every spec item and review finding (F1 to F15, decision 12) maps to a task, and the five file lists are disjoint. Four High findings would each make the whole-tree gate fail, or leave `POST /api/parallel/save` unsafe: 1, 2, 3 and 4. Fix them in the plan before the builders start. Everything else is a one-line plan edit.

---

## Findings

### 1. High: C's README rewrite breaks an existing test that is in no task's list
- Evidence: `packages/server/test/m3-fix-c-guide-examples.test.ts:556-563` reads the root `README.md`. It needs the rows `| **Steps** |`, `| **Conditions** |` and `| **Live cards** |`, each listing in backticks exactly the registered kinds, conditions and cards. Those rows are `README.md:57`, `:58` and `:61` ("The pieces", `:53-62`). The plan's README order (spec item 3 step 2) has no "The pieces" section, so `npm test` fails at O2.
- The same file already checks README and CHANGELOG for U+2014 (`:622-627`). C's new `no-emdash.test.ts` case would be a second copy of that guard.
- Also `m3-fix2-e3-guide.test.ts:175` pins `spends from that branch's share` in `CHANGELOG.md`.
- Plan edit, Task C:
  - step 4: add "Keep the `## The pieces` table (`README.md:53-62`) as it is; `m3-fix-c-guide-examples.test.ts:556-563` reads its Steps, Conditions and Live cards rows."
  - step 5: add "Add lines only; do not reword existing entries (`m3-fix2-e3-guide.test.ts:175`)."
  - Drop step 1 and remove `packages/server/test/no-emdash.test.ts` from C's files. The guard already exists at `m3-fix-c-guide-examples.test.ts:622-627`. Its break-it is the same: put U+2014 in `README.md`, and that test fails.
  - Unit command: replace `packages/server/test/no-emdash.test.ts` with `packages/server/test/m3-fix-c-guide-examples.test.ts packages/server/test/m3-fix2-e3-guide.test.ts`.

### 2. High: E's plain form breaks `agents.browser.test.ts` step 8
- Evidence: `packages/server/test/agents.browser.test.ts:281-282` opens "Run in parallel" and waits for `getByRole('textbox', { name: 'Tasks file' })`. After E's change the popover opens on the plain form, and that box only shows behind `Use a tasks file instead`. The spec protects step 13 only (spec section 5, "Must NOT change"), so step 8 may change, but no task owns the file.
- Plan edit:
  - Task E Files: add "`packages/server/test/agents.browser.test.ts` (lines 278-283 only: wait for `getByRole('textbox', { name: 'One task per line' })`)".
  - Task A Done keeps "untouched by A".
  - O7: that file goes in E's commit.

### 3. High: O2 runs the browser tests against a stale build
- Evidence: `npm test` is `vitest run` (`package.json:16`). The server project includes every `packages/server/test/**/*.test.ts` (`vitest.config.ts:22`), browser files included. A browser test skips only when `packages/app/dist/index.html` is missing (`agents.browser.test.ts:16`), and that file exists in this worktree (checked). So O2 runs `front-door.browser`, `notify.browser`, `parallel-plain.browser` and `agents.browser` against main's old bundle, and they fail before O3 builds.
- Plan edit: merge O2 and O3 as follows: `npm run typecheck`, `npm run lint`, `npm run build`, then `npm test` (this runs every browser test on the new build), then the flush-timer break-it. Drop the separate O3 `npx vitest run ...browser...` line. Rules for every builder, add: "Never run `npm test` or a vitest filter that matches a `*.browser.test.ts`: a stale `packages/app/dist` exists, so the browser tests run instead of skipping."

### 4. High: `POST /api/parallel/save` is missing four guards
What the plan has: it runs only `status`, `config user.email`, `add -A` and `commit`. It never pushes (confirmed). `git add -A` respects `.gitignore`. The gaps:
- a. **Wide folders.** No folder check. `startRun` refuses a repo at a drive root or the home folder (`server.ts:637-638`, `folderWords`, `:485-490`), but save does not. A home folder that is a dotfiles repo would get `git add -A` at `~`.
- b. **Repo busy.** No `claim`. A run that is auto-landing or merging into the same repo (`mergeInOrder`, `parallel-run.ts:87-101`) races with `git add -A`: an `index.lock` clash, or half a merge committed. `startRun` takes `claim(repo)` (`server.ts:653-654`, `:338-344`).
- c. **List not enforced.** The server does not check that the list the user saw is what it commits. A chat agent can still be editing the folder between the preview and the click.
- d. **Secrets and bulk.** No refusal of secret-like or bulky paths. A folder with no `.gitignore` commits `.env` and `node_modules/`. The commit is local but stays in history, and the next push publishes it.

Plan edit, Task B step 4 and the API contract, `POST /api/parallel/save` body `{ cwd, files: string[] }` (`files` = the `dirty` list the form showed):
1. `repoFor(cwd)`, then `folderWords(repo)`: 400 with those words.
2. `claim(repo)`: 409 `busyWords` when it is held; `release()` in `finally`.
3. Re-read the dirty paths; if they differ from `files` (sorted), 409 `The changes moved since you looked. Check the list and try again.`
4. Refuse when a path matches `/(^|\/)(\.env(\.(?!example$|sample$|template$)[^/]*)?|[^/]*\.(pem|key|p12|pfx)|id_(rsa|ed25519)|node_modules\/?)$/i`: 409 `Some of these should not go into git: <first 5 paths>. Ask the AI in a chat to "add a .gitignore for secrets and node_modules", then come back.`
5. Also refuse with the merge words when `git rev-parse --git-path MERGE_HEAD`, `rebase-merge`, `rebase-apply` or `CHERRY_PICK_HEAD` exists. Without this, a commit lands in the middle of a rebase.

Then the plan's unmerged, `user.email`, `add -A` and `commit` steps. Add B test cases: a `.env` file gives the 409 and the tree is unchanged; a stale `files` list gives the 409. E: `saveWork(cwd, files)` sends the list it rendered. The words go in spec item 2's words list (orchestrator).

### 5. Medium: the B/E contract leaves four things open
- `install`: say "top-level `install` is a suggestion from the lockfile; `spec.install` is what the form sent. E fills the box from the first preview for a folder only, and never overwrites a user edit or an emptied box."
- `dirty`: say "paths from `git -c core.quotePath=false status --porcelain`, `line.slice(3)`, the new name for a rename". Without it, Windows and non-ASCII names come back quoted and escaped.
- Preview with `spec` also gives 400 `KEY_IN_IDENTITY` when the checked spec holds a key (same as `server.ts:628`).
- The order in `previewRun` with `spec`: `cwd must be an absolute path.` and the Reins-folder words stay 400; only the not-a-repo case becomes `{ notRepo: true }`.

### 6. Medium: `docs/release.md` is git-ignored, so O7's `git add` fails
- Evidence: `.gitignore:12` is `docs/`. `git check-ignore -v docs/release.md` matches it. Other docs files are tracked, so they were force-added.
- Plan edit, O7: "D's commit: `git add -f docs/release.md`."

### 7. Medium: lint fails on `AbortSignal` in `desktop/main.mjs`
- Evidence: the `.mjs` globals list (`eslint.config.mjs:14`) has no `AbortSignal`. Probe: `export const f = () => AbortSignal.timeout(5000);` linted as `desktop/probe.mjs` gives `'AbortSignal' is not defined  no-undef`. `main.mjs:54` already uses `globalThis.fetch` for this reason.
- Plan edit, Task D step 5: `net.fetch(LATEST, { signal: globalThis.AbortSignal.timeout(5000) })`; import `fs` from `node:fs`.

### 8. Medium: `URL` in D step 5 clashes with an existing import
- Evidence: `main.mjs:5` is `import { URL } from 'node:url'`. A constant named `URL`, as the plan writes it, is a SyntaxError at load.
- Plan edit: D step 3, `update.mjs` also exports `LATEST = 'https://gitlab.com/api/v4/projects/dat999zx%2Freins/releases/permalink/latest'`; step 1 test pins that exact string; step 5 uses `LATEST`.

### 9. Medium: B's regression list misses the files the `session.ts` refactor and the wave touch
- Evidence: step 5 moves the tag branch of `message()` (`session.ts:1243-1262`). `tags.test.ts`, `session.test.ts` and the wave end-to-end tests (`wave-run.test.ts` and the other `wave-*.test.ts` files) are not in B's command.
- Plan edit, B's second unit command, add: `packages/server/test/tags.test.ts packages/server/test/session.test.ts packages/server/test/wave-run.test.ts packages/server/test/wave-gaps.test.ts packages/server/test/wave-check.test.ts packages/server/test/wave-fix.test.ts packages/server/test/recover.test.ts packages/server/test/parallel-approve.test.ts packages/server/test/parallel-close.test.ts`.
- E's command, add: `packages/app/test/parallel-wave.test.ts packages/app/test/parallel-polish.test.ts packages/app/test/parallel-fix.test.ts`. They import `RunSpec` and `PreviewLines`.

### 10. Medium: B's test template and save test are under-specified, and one break-it is flaky
- Template: point B at `packages/server/test/wave-run.test.ts:32-80` (`repoWith`, `begin`, `ceiling`), not `parallel-land.test.ts`, which tests the git functions directly.
  - Install measure: call `ceiling(w, n)`, which sets `jobs.fixTries` and `jobs.redirects` to 0. Without it, a failing check starts the fix loop and the planner on the fake engine.
  - A prompt task has no commands, so there is no trust question: do not wait for one (unlike `finish`, `:77`).
- No-identity save case: pass the env through `boot([], { env: { ...process.env, GIT_CONFIG_GLOBAL: <file>, GIT_CONFIG_NOSYSTEM: '1', EMAIL: '', GIT_AUTHOR_EMAIL: '', GIT_COMMITTER_EMAIL: '' } })` (`http-helpers.ts:123`, `:164`). Never mutate `process.env`.
  - The global file contains `[user]\n\tuseConfigOnly = true`. Without it, git may build `user@host` itself, and then the "skip the `user.email` check" break-it does not fail.
  - The repo for that case gets no local `user.email`; its first commit uses `-c` flags.
- The "remove `install`" break-it changes the test's input, not B's code. Relabel it "measure (both halves in the test)" and do not count it as a proof of B's code.

### 11. Medium: E's browser test needs a repo-local git identity and an open chat
- Evidence: `agents.browser.test.ts:49` passes the identity with `-c user.email=...` on each command. Save reads `git config user.email`, so on CI, which has no global identity, `Save them in git now` returns the name words.
- `GET /api/check` refuses a folder with no open chat (`server.ts:1177`).
- Plan edit, E step 7: "Set `git config user.name` and `user.email` in the temp repo (as `wave-run.test.ts:37`). Create a session there with `POST /api/sessions` and `PUT /api/check { cwd, command }` before opening the form."

### 12. Medium: R step 6 cannot read the release, because the API permalink redirects
- Evidence: GitLab's `GET /projects/:id/releases/permalink/latest` answers with a redirect to `/projects/<numeric id>/releases/<tag>`. This comes from the GitLab API as I know it; it was not run here. `curl.exe -s` without `-L` prints no JSON. `net.fetch` follows redirects, so the app is fine.
- Plan edit: `curl.exe -sL https://gitlab.com/api/v4/projects/dat999zx%2Freins/releases/permalink/latest`. Same in `docs/release.md`.

### 13. Low: the release commands need small fixes
- `npm run smoke` makes its temp home from `RUNNER_TEMP ?? TMPDIR ?? '/tmp'` (`desktop/smoke.mjs:6`). On Windows without those variables that is `C:\tmp`, which exists on this machine but not on every one. CI sets it (`.gitlab-ci.yml:156-157`). Add `$env:RUNNER_TEMP = $env:TEMP` before `npm run smoke` in O5, R step 2 and `docs/release.md`.
- `glab api ... projects/dat999zx%2Freins/...`: use `projects/:id/releases/v0.2.0/assets/links` (glab fills `:id` from the remote), and add `-R dat999zx/reins` to `glab release create`. That removes any doubt about `%2F` being encoded twice and which remote is picked (`github` is also a remote).
- `git push origin main`: main normally takes merge requests ("Merge branch ... into 'main'"). Add "if main is protected against pushes, put the release commit through an MR, then tag the merged commit".
- Add the installer's SHA-256 to the notes: `(Get-FileHash $exe -Algorithm SHA256).Hash`. It costs nothing and lets users check an unsigned download.
- Generic package: gitlab.com allows up to 5 GB per file, against about 131 MB here, and `curl --upload-file` is the PUT the API wants. The attachment cap (100 MB) is avoided. The plan's "re-check limits" stays.

### 14. Low: the update check is safe as planned (confirmed)
- No download and no exec.
- `openExternal` only gets a `https://gitlab.com/dat999zx/reins/-/releases/` URL (`latestOf`).
- Offline it does nothing: the whole check is in `try`, with a 5 s timeout.
- The opt-out is `REINS_NO_UPDATE_CHECK === '1'`, and the check is skipped under `--smoke`.
- `newer` is strict `x.y.z` on both sides.
- `build.files` gains `update.mjs`, and the test checks every `./*.mjs` import.
- One addition to D step 5: `if (!r.ok) return;` before `r.json()`.

### 15. Low: A's tests need their rows and setup pinned
- Unit, "a playbook run that ends gives exactly one note": `prev` has `status: running` plus `run_started`; `next` adds `run_finished` plus `status: idle` in the same `then(...)`. Otherwise the dedupe break-it cannot fail: the current case `notify.test.ts:24-31` never sets `running`.
- Browser case 1: seed the user `message` row with `store.appendLog`, then force the reconnect as `agents.browser.test.ts:389-390` does (or use the fake engine).
- Browser case 3: the init script sets `localStorage['reins-notify'] = '1'`, the stub's `permission = 'granted'`, and `document.hasFocus = () => false`.
- Keep `notify.ts:28` (`failedOf`) byte-identical, and add no `run:`/`run?:`/`done:` keys. `notify.ts` lines are in the allow list, and A cannot edit it.

### 16. Low: smaller plan wording fixes
- Rule 13: `packages/server/test/helpers.js` is `helpers.ts` (import path `./helpers.js`).
- O7: commit `no-kind-branch.allow.json` with whichever of B or E is committed last (or alone, last). In B's commit it would carry entries for E's lines that do not exist yet.
- O5/README: also confirm the `desktop-linux` job (`.gitlab-ci.yml:124-144`) is green on the MR. It runs on `desktop/**` changes and is the spec's proof that `update.mjs` is packed.
- Spec risk not listed: a prompt task runs under the chat budget `{ turns: 20, minutes: 30 }` (`tags.ts:16`), so a long task stops at 30 minutes and waits on Resume all. Add it to the README limits through C, or accept it in the report.

## Checked, no change
- File lists are disjoint, source and tests. No step needs a file it does not own, apart from finding 2.
- All cited line areas hold: `App.tsx:92/:96/:144/:406/:456`, `agents.ts:37`, `notify.ts:11-23`, `StatusBar.tsx:17-36`, `server.ts:354/:591-593/:606-630/:702/:715-721/:1153`, `session.ts:1243-1265`, `parallel-wave.ts:114-118`, `parallel-run.ts:50-56`, `store.ts:21`, `scripts/parallel.mjs:11/:13`, `FrontDoor.tsx:57-58`, `frontDoor.test.ts:100-101`, `front-door.browser.test.ts:73-74`, `desktop/main.mjs:23/:28`, `desktop/package.json:25/:28`.
- `buildTagged(text, [])` builds a valid one-turn playbook (`tags.ts:25-65`), so `runPrompt` through the shared helper works. `addWorktrees` skips `playbook: ''` (`parallel-run.ts:58-60`).
- Break-its hold: A's four, B's first, third and fourth, D's four, E's three, and the O3 flush timer. `notify.browser` case 3 depends on `:144`.
- Gate test files all exist; `packages/core/test/no-emdash.test.ts` does not, as the plan says.
- `plain-words.browser`, `start-panel.browser` and `live.browser` pin no changed words. A's offer line adds `Turn on`/`No thanks`, and no test uses those names. `pop-title.test.ts` and `parallel-phase.test.ts:157-162` (the closed `Parallel run` button) stay green if E keeps the no-`inPop` branch.
- Allow list: B's and E's changed lines (`store.ts:21`, `parallel.ts:101/:143/:158`, `parallel-run.ts:50/:56`, app `parallel.ts:28`) have exact entries today. O1's "remove entries for lines that left the code" covers them going stale.
- The README and CHANGELOG have no U+2014 today.
