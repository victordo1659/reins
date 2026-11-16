# Review of 2026-11-15-w11-ship-spec.md

Reviewed on `feat/w11-ship` at 5568708. I opened every `file:line` the spec cites, plus the callers. Section 8 is treated as binding.

## Verdict: APPROVE WITH CHANGES

The citations hold. Every cited line says what the spec claims, apart from the cases below. The plan's shape is right: reuse the `#tag` generator, keep one checker, ship a notify-only "Update available" check. But four High findings would ship a broken or untrue feature: F1, F2, F3 and F5. Fix all four in the spec before any builder starts.

---

## Findings

### F1. High: the fence words line is false. A fenced task never "asks you".
- Evidence: `packages/server/src/session.ts:339` gives `fenceAnswer(r, cwd, dir) ?? DENY_OFF`. `approve-fence.ts:9-10` says: "a fenced run never waits on a card. A request off the list is refused". `npm test` is not one of the allowed shapes (`approve-fence.ts:65-79`). The agent's own `npm test` is refused. Only Reins' gate (`checkIn`) runs the check.
- The spec copied stale words from `scripts/parallel.mjs:12` ("anything else stay cards").
- Change, item 2 step 3 "Always" line, to: `Tasks may read and edit files in their own copy and run tests, lint and type checks. Anything else is refused, and the task carries on without it.` Cite `approve-fence.ts:9-10, 65-79` and `session.ts:339`. Task B also fixes `scripts/parallel.mjs:12`, which B already owns.

### F2. High: the plain path has no install step, so a JS project's check fails in every copy.
- Evidence: worktrees are made at `<repo>/../.reins-par/<id>/<slug>` (`server.ts:639`, `parallel-run.ts:54`). Only `AGENTS.md`/`CLAUDE.md`/`CONTEXT.md`/`KNOWL.md`, `copy` and the playbook are copied in (`parallel-run.ts:23, 58`). The repo's `node_modules` is not on the copy's parent chain. `installAll`/`installIn` run only when `job.install` is set (`parallel-run.ts:105-106, 185-186`). `specFromLines` sets no `install`.
- Result: `npm test` fails in the run-branch copy (`parallel-wave.ts:231`). Every task becomes "check failed, undone", the fix loop and the planner spend the $5, and nothing lands.
- Change: add `install?: string` to the options of `specFromLines`. The plain form gets an `Install command` box, filled with `npm ci` when the repo has `package-lock.json` and empty otherwise. Add a `ponytail:` note: one lockfile rule, add more when asked. The words line names it when it is set. Add a browser or unit case: a spec with a gate and a lockfile carries `install: 'npm ci'`.

### F3. High: `desktop/update.mjs` will not be in the installer.
- Evidence: `desktop/package.json:25` reads `"files": ["main.mjs", "package.json", "stage/**"]`. A `main.mjs` that imports `./update.mjs` fails to start once packed. A preload file, if A's measure needs one, would fail the same way.
- Change: task D's ownership of `desktop/package.json` becomes "`artifactName` and `build.files` (add `update.mjs`, plus the preload if one is added); no version bump". `desktop-linux` smoke (`.gitlab-ci.yml:143-144`) is the proof. Say so in D's report.

### F4. High: do not read the app id from `package.json` at run time.
- Evidence: electron-builder rewrites the packed app's `package.json` and, to my knowledge, drops the `build` key. Not measured here (no `desktop/node_modules`). If it does, `build.appId` is `undefined` in the installed app. `setAppUserModelId(undefined)` would then either throw or leave toasts unnamed or not shown, and the dev run would still look fine.
- Change: `desktop/update.mjs` exports `APP_ID = 'ai.reins.desktop'`, and `main.mjs` calls `app.setAppUserModelId(APP_ID)` before `new BrowserWindow` (`main.mjs:23`). `test/desktop-update.test.ts` asserts `APP_ID === JSON.parse(desktop/package.json).build.appId`. That keeps one value, checked. Break-it: change either value and the test fails.

### F5. High: the target user is refused by the git preconditions, and the words use jargon.
- Evidence: a non-git folder gets `This folder is not in a git repository.` (`server.ts:609`) from preview, before any dirty list. Plain chat never commits, because restore uses a shadow repo (`restore.ts:1`). So a non-coder's folder is almost always either not a repo or dirty. Accepted playbooks are also written untracked into `<cwd>/.reins/workflows` (`drafts.ts:44`). The race path shows raw porcelain (`parallel-run.ts:42`).
- Change: item 2 must say what the form shows for each case, in plain words:
  - not a repo: `Running tasks at once needs this folder to be a git project. Reins can't do that yet; ask the AI in a chat to "set up git and save everything".`
  - dirty: replace "commit them first" with `save them in git first (ask the AI in a chat: "commit all my changes")`.
  - Add one browser case for the not-a-repo words.
- Owner question to add to section 7: a one-click "Save these changes in git first" button (shows the file list, then `git add -A` + commit) is the real fix. It is a new write to the user's git, so the owner decides. Without it, add the git requirement to README limits (task C).

### F6. Medium: preview must take `spec` as well as `file`, not "instead".
- Evidence: item 2 step 8 says "accepts `spec` instead of `file`". But the tasks-file form stays (`ParallelStart.tsx:47-50`), and the spec's own browser test reads a missing file through it.
- Change: "accepts exactly one of `file` or `spec`; both, or neither, is a 400 with words". `api.ts:64` becomes `previewRun(cwd, { file } | { spec })`.

### F7. Medium: decision 8.7 says fence is editable, but the form has no control for it.
- Change: add a checkbox to the plain form, `Let tasks work without asking (only file edits in their copy and tests)`, ticked by default. Unticked drops `approve`. The words line then becomes: `Each tool request asks you in the task's chat.` (`session.ts:296-320`). Auto-land needs the fence (`parallel-wave.ts:55`), so the check line drops "Reins puts them back into your project" when it is unticked.
- Defaults live in one place: `parallelPlain.ts` exports `PLAIN_CAP_USD = 5`, used by the form and the test. `approve: 'fence'` in that file is a `no-kind-branch` hit (`approve` is a condition name, `no-kind-branch.allow.json:2`), so it needs an exact allow-list entry (see F15).

### F8. Medium: the "needs you" rule is still duplicated in `App.tsx`.
- Evidence: `App.tsx:406` passes `needs={... s.status === 'waiting' || s.open.length > 0}`. That is the same rule as `stateOf`, copied a second time.
- Change, item 1 step 1: `App.tsx:406` becomes `needs={Object.values(st.sessions).some((s) => stateOf(s) === 'need')}`. Task A owns `App.tsx`.

### F9. Medium: a plain job after an ended run sends the old run's note.
- Evidence: `runState.ts:247-248`. Once a session has an ended run, a plain message makes the phase `busy`. When the job ends, the phase goes back to the old run's `done`/`failed`. `PHASE[...].ended` flips false to true, so `notify.ts:20` fires the old run's words. The new dedupe would then suppress the correct `Done`/`Failed`.
- Change, item 1 step 2: the run-ended test also requires `before.phase !== 'busy'`. New unit case: a session with an ended run, then a plain job running to idle, gives `Done`, not the old run's words. Break-it: drop the `busy` guard and it fails.
- Also: "newest turn row is `turn_failed`" is wrong when a paid compaction logs `turn_ended` after it (`session.ts:922-925`). Use "a `turn_failed` row after the last `message` row", and cut the error to 120 characters.
- Also: `stateOf(s) === 'over'` includes `closed`. Require `s.status === 'idle'`, so closing a running chat does not toast `Done`.

### F10. Medium: the first-send offer has no hook in A's files.
- Evidence: sends happen in `Chat.tsx`, which A does not own. `App.tsx` only sees rows, in `commit` (`App.tsx:96`).
- Change: "first send" = the first `message` row with `role: 'user'` that `commit` sees after `replayed` in this page load. State this so A does not edit `Chat.tsx`.
- Item 1 step 6 also contradicts itself ("options stay `{ body, tag }`" and "pass `silent: true`"). Pick `{ body, tag, silent: true }`.

### F11. Medium: README and front-door wording go past the code.
- The front-door line `Give a run a dollar limit and it stops there.` is not what the code does. A USD budget pauses, not stops (`runState.ts:271`). The parallel cap only blocks the next model call (`parallel.ts:35`, `session.ts:643-646`), so the call already running finishes and can go over.
  - Front door: `Give a run a dollar limit and it pauses when the limit is reached.`
  - Claims-table row: "Runs pause at their dollar limit and stop at their turn limit; the model call in progress finishes, so the total can go a little over."
- `It asks you before it runs a command.` and the claims-table row "Asks before every shell command unless Auto-approve is on" are incomplete:
  - commands in a trusted playbook run without asking after the first OK (`session.ts:1035-1049`);
  - a fenced parallel task runs tests without asking and is refused the rest (F1).
  - Claims-table row: "Asks before a shell command, except: Auto-approve on; a playbook's commands after you trusted it once; tests in a 'run several tasks' job." The front-door line may stay short, but C's claims table must carry the exceptions.
- Section 0 restore limits are missing four items, and each one belongs in README limits:
  - `node_modules/` is skipped by default (`settings.ts:96`, `restore.ts:148`);
  - points are kept 14 days (`settings.ts:92`, `restore.ts:292`);
  - no point if taking one passes 30 s (`settings.ts:94`, `restore.ts:159`);
  - parallel tasks take no point, because they work on copies (`session.ts:1142`).
- README install: npm stays at 0.1.2 (decision 8.4). The npm route therefore has no notifications, no plain parallel form and no update check. The README must either say "npm has the older 0.1.2" or drop npm from install. Section 0 #1 ("(b) a plain chat job that ends sends no note") needs the F9 caveat.

### F12. Medium: the release commands are not executable as written.
- Order: build and check the installer first, then tag and push. As written, a failed build leaves a pushed `vX.Y.Z` with no release.
- `npm ci; npm run build; cd desktop; ...; npm run dist`: in PowerShell 5.1, `;` keeps going after a failure, so `dist` can package a stale `dist/`. Use the CI form: `npm ci; if ($LASTEXITCODE) { exit $LASTEXITCODE }` after each command (`.gitlab-ci.yml:156-161`).
- Version bump:
  - use `npm version X.Y.Z --no-git-tag-version -w packages/server` in the root (updates `package-lock.json:7655`);
  - and `npm version X.Y.Z --no-git-tag-version` in `desktop/` (updates `desktop/package-lock.json:3,9`).
  - Hand edits leave the locks at 0.1.2.
- Put `artifactName` under `build.nsis`, not at the top level, and name the exact file (`desktop/release/Reins-Setup-X.Y.Z.exe`). `release/*.exe` can also match the uninstaller stub.
- Upload: `curl.exe --fail -H "PRIVATE-TOKEN: $env:GITLAB_TOKEN" --upload-file desktop\release\Reins-Setup-X.Y.Z.exe "https://gitlab.com/api/v4/projects/dat999zx%2Freins/packages/generic/reins/X.Y.Z/Reins-Setup-X.Y.Z.exe"`.
- Release: inline JSON passed to a native exe loses its inner quotes in PS 5.1. `Invoke-RestMethod` with a string body sends it as ISO-8859-1. Use glab, which takes key=value fields:
  - `glab release create vX.Y.Z --name "Reins X.Y.Z for Windows" --notes-file notes.md`
  - then `glab api --method POST projects/dat999zx%2Freins/releases/vX.Y.Z/assets/links -f name=Reins-Setup.exe -f url=<package URL> -f direct_asset_path=/Reins-Setup.exe -f link_type=package`.
  - Do not use `glab release upload`: it is a project attachment, which has the 100 MB cap.
- `git push origin vX.Y.Z` is correct: `origin` is GitLab, and the `github` remote is separate. Add "never push to `github`".
- The CHANGELOG has no owner. Give `CHANGELOG.md` (Unreleased entries) to task C, which merges last.

### F13. Medium: the update check needs a few safety details.
- `newer`: only `/^v?\d+\.\d+\.\d+$/` on both sides compares; anything else (`v0.3.0-rc.1`) is `false`. Add the test `newer('0.2.0', 'v0.3.0-rc.1') === false`.
- `latestOf`: return `undefined` unless `url` starts with `https://gitlab.com/dat999zx/reins/-/releases/`. `shell.openExternal` must never get another scheme or host. Add a test with a `file://` URL.
- Keep the main-process `Notification` in a module-level variable until it is clicked or closed. A collected toast loses its `click` handler on Windows.
- Use Electron's `net.fetch` with `AbortSignal.timeout(5000)`, not Node `fetch`. `net.fetch` honours the system proxy.
- The env check is `process.env.REINS_NO_UPDATE_CHECK === '1'`.
- No download and no exec: confirmed, as specced. Keep it that way.

### F14. Low: test paths and the app-side checks.
- App tests cannot import `@reins/server/...` at run time. Vitest has no alias for it (`vitest.config.ts:7`), and the package is `reins-ai`. Use `../../server/src/parallel-wave.js`, as `answers.test.ts:3` does.
- "Two identical lines give two different slugs" cannot be checked in the app, because `slug` is private (`parallel.ts:103`). Run the server's `checkSpec` on `specFromLines(...)` from the app test (relative import). That also proves the app's output passes the one checker.
- `specFromLines` cannot return `RunSpec`: `slug` and `copy` are computed by `checkSpec`. Return the raw body type.
- `test/` does not exist yet, and root `tsconfig.json:6-9` does not typecheck it. Say so, or add `test/**/*` to D's ownership note. Do not edit `tsconfig.json`; it has no owner.
- Item 2 step 4: `runPrompt` also needs the `closingP` and `providerGone()` checks from `message()` (`session.ts:1244-1246`). "Move only `:1247-1260`" misses them.
- Start flow: say when preview runs. The test expects Start to be disabled while the tree is dirty, so preview must run when the form has lines and a folder (debounced), not only on the Start click.
- `GET /api/check` refuses a folder with no open chat (`server.ts:1177`). Treat that 400 as "no check". Read `saved.command`, else `found.command` only when nothing is saved (a saved `{at}` with no command means the user chose "no check").

### F15. Low: guard instructions are too narrow.
- `no-kind-branch` hits in B's new and changed lines will include `approve` (`approve: 'fence'`), `gate` (`gate?:`, `gate:`), `playbook`, `model`, `run` and possibly `done`/`stop`/`end`. Change the sentence to "every non-hard hit the guard prints in B's files gets an exact entry under its word".
- A and C cannot edit the list. State: "A and C add no new hit. If one is unavoidable, rename; a guard failure is the builder's bug". A's merge must be green on its own, so B cannot excuse A's lines.
- `no-style-literal` does not scan `desktop/` (`no-style-literal.test.ts:13`). `notify.css` and `parallel-plain.css` must still not use an agent-style palette value (rule 2).

---

## Checked and true (no change)
- Section 0 citations: `notify.ts:11-37`, `App.tsx:83-103/:218/:144/:456`, `StatusBar.tsx:36`, `agents.browser.test.ts:104-114, 380-410`, `parallel.ts:31-35, 101, 108-201, 145-146`, `session.ts:623-626, 643-646, 1022-1033, 1247-1260`, `settings.ts:26, 93`, `restore.ts:1, 19, 160, 164, 167-170`, `parallel-run.ts:40-43, 47, 56-60, 212-234, 246-277, 292, 311-317`, `parallel-wave.ts:13, 52-57, 111-124`, `recover.ts:3`, `server.ts:593, 609, 614-721`, `.gitlab-ci.yml:4-5, 25-28, 125-162`, `desktop/package.json`, `desktop.yml:8-9, 38-53`, `scripts/parallel.mjs:11`, 11 catalog providers.
- The `#tag` route ends in `run_finished`: `taggedRun` goes through `execute` like `runFile`. The slot, the wave catch-up and the install all sit in `start()` via `deps.parallel.hold` (`session.ts:1193`), so a prompt task gets them. The break-it test (plain-chat path gives "never ran", `parallel-run.ts:216`) really fails.
- `files: []` turns on wave mode (`parallel-wave.ts:13`), and `forTask` passes `files: []` safely.
- `unstarted` returning the task fixes `server.ts:354` (truthiness) as a side effect, and TS forces `:593`.
- Task split is disjoint across source and tests. Merge order D, A, B, C is sound. `agents.browser.test.ts` step 13 stays green under the new rules (`works` stays running, and waiting to idle gives no note).
- The spec has no em dash.
