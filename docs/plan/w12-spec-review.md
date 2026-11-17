# W12 spec review (docs/plan/2026-11-16-w12-cli-spec.md)

Read-only review on feat/w12-cli (0fce5b9). Every file:line below was opened. Inputs: docs/plan/w12-evidence/ holds AGENTS.md, CLAUDE.md, research-summary.md and reins-today.md; there is no fresh-user report in that folder, so nothing below rests on one.

## Verdict: APPROVE WITH CHANGES

The two main decisions hold up against the code. The limit goes in the one place in `session.ts`, and the CLI is a client of the one server. But six spec defects would ship real bugs: 1, 2, 3, 4, 5 and 9. Fix those in the spec before builders start.

---

## Findings

### 1. HIGH: `chatHeld()` and the new `usdRoom` misread `run.usdRoom()` (check A)
`Run.usdRoom()` returns the room of an open block slice even when the playbook has no run-level `usd`: `packages/core/src/run.ts:683-689` takes the min of the workflow room and `t.openSlice` room. So with the spec's rule `run.usdRoom() === undefined` (spec 2, step 2), a `#tag` run, template or playbook that opens a `model`/`subagent` block with `usd:` stops being held by the chat limit for as long as the slice is open. Then `run?.usdRoom() ?? chatRoom()` hands the loop the slice room and drops the chat room.
**Change:** set held from the workflow, not the room. `execute()` has `wf` (`session.ts:974-976`), so keep `let ownUsd = wf.budget.usd` beside `runId`, and make held = `!deps.parallel?.fenced(id) && (run === undefined || ownUsd === undefined)`. `usdRoom` = held ? `min(run?.usdRoom() ?? Infinity, chatRoom())` : `run?.usdRoom()` (less `debit`). Add a test: a `#tag`-style playbook with a block `usd: 10` and no run `usd` stays held at a $0.01 chat limit.

### 2. HIGH: "allow $N more" must mean N more from now, as the run's does (check A)
The spec logs `capUsd: cap + N`. The run's allow is "n more from now, so the new limit clears what is spent" (`core/src/run.ts:855-859`). After an overshoot (spent $2.40 of $2.00), `cap + 1` leaves $0.60, not $1.
**Change:** `capUsd: max(cap, spent) + N`. Test: spent over the cap, allow $1, the room is $1.

### 3. HIGH: the default limit blocks every chat whose model has no price or whose spend is unknown (check A)
Under any `usdRoom`, Reins' loop refuses a call for an unpriced model (`loop/engine.ts:501`) and for an unknown total (`:502`, `USD_UNKNOWN`). Today a plain chat sends `undefined` (`session.ts:623-627`), so neither applies. With $2 on by default:
- every custom endpoint without a price fails on its first call, and the words say "remove the budget", which a chat user never set;
- one lost reply blocks an API chat for good, and "allow more" cannot fix an unknown total.

Risk 2 and Risk 3 in the spec accept this, but it breaks working setups.
**Change:** `chatRoom()` feeds the loop only when the spend is known and the model is priced. Otherwise return `undefined` and let `capCheck` hold by the known spend before each reply, as with the Claude Code CLI engine. Add a test that a chat on an unpriced fake-provider model still answers under the default limit.

### 4. HIGH: bare `reins <word>` breaks the pinned `cli.test.ts` and would start a real host on the developer's real home (checks E, C)
`packages/server/test/cli.test.ts:76-80` pins `reins frobnicate` -> exit 1 plus usage on stderr, and spec 8 says this file "must not change". Under the spec's rule (spec 3 and 8: anything else -> `ask`), the test would instead connect or start a host. `cli()` passes `process.env` with no `REINS_HOME` (`cli.test.ts:19`), so that is the developer's real `~/.reins`, and it sends "frobnicate" to their real provider.
**Change:** dispatch `ask` only when argv has two or more words, or the one argument holds a space. One unknown word (`/^-?-?[a-z][a-z-]*$/`) prints USAGE plus `To ask the AI, use reins ask "<words>".` and exits 1. Write the rule in spec 3, and add a case to `cli-registry.test.ts`.

### 5. HIGH: the in-process host serves no app, so "the app sees CLI jobs" is false (check B)
Spec 1 says the host runs "no `appDir`". With no `appDir`, every non-API path is a 404 JSON reply (`server.ts:1455-1456`). Opening the app while a CLI host runs makes `runServe` open the CLI's address (`serve.ts:56-62`), and the desktop does too (`desktop/main.mjs:79-85`). So the window or tab shows `{"error":"Not found."}`. The page never subscribes, so the lifetime rule does not keep the host up either.
**Change:** the host uses the same `appDir` lookup as `cli.ts:131-132`. Spec 3 item 2 should take it from a shared helper (finding 13).

### 6. HIGH: the lifetime rule as written never ends, and Ctrl-C contradicts it (check B)
- **Watchers never reach zero.** `subs` always holds the server's own subscriber, which kicks the wave lane (`server.ts:398-402`). "The count of `/api/stream` subscribers" read as `subs.size` is never 0.
  **Change:** count streams in `stream()` (`server.ts:1422-1438`): increment on open, decrement on close.
- **The second Ctrl-C hangs or loses the restore point.** Spec 3.4 says "the second leaves (with an own host, `release()` then closes it)". But `release()` waits while `active()` is above zero, and the CLI's own session is still busy stopping. If the code instead exits without awaiting `server.close()`, the `point` row is never logged: it is written only in `guarded()`'s finally (`session.ts:1150`, `:1175`). Then `reins undo` has no point for that job.
  **Change:**
  - first Ctrl-C: the stop card;
  - second Ctrl-C: `await server.close()`, which stops the job (`server.ts:1498`, `session.ts:1441-1458`) so the point is written; print `Stopping. Reins is saving the undo point first.`;
  - third Ctrl-C: `process.exit(130)` with `The last job may have no undo point.`
- **The host waits for automatic memory before it exits.** `close()` awaits `lanes.settle()` (`server.ts:1499`, `auto-memory.ts:249-256`). The lane sleeps `autoWaitMs` (2 s, `auto-memory.ts:94`) and then makes a paid extraction call (`:166-169`), so each cold `reins "..."` pays one call outside the chat limit and exits at least 2 s after the reply.
  **Change:** state this in spec 1. Add "time to exit" to the 6.4 measures, and have the packed smoke's fake script cover that call.
- **Long waits on other chats.** A parallel gate left open keeps a session `waiting` (`session.ts:1328-1330`), so the CLI can wait on another chat indefinitely.
  **Change:** while waiting, print what holds the host (the title and the state).

### 7. HIGH: lock race and an unreachable live lock are unhandled (check B)
- Between `runningLock` (none) and `takeLock`, the app or another CLI can win. `startServer` then throws `{ running }` (`server.ts:1472-1473`, `:1505-1510`).
- A live pid can also hold a lock whose port does not answer: a pid reused (the ponytail at `lock.ts:19-20`), or a host between `takeLock` (`:1506`) and listen-ready work. Sessions load at `:1515` and the probe runs at `:1518`, so a client can connect mid-boot.

**Change:** `connect()` catches `running` and becomes its client. On ECONNREFUSED it retries for about 3 s, then prints `Reins seems to be running (pid N) but does not answer. Close it, or delete ~/.reins/serve.lock.` and exits 1. `reins status` uses the same words.

Token handling:
- send it only as `authorization: Bearer` (allowed at `server.ts:1458`), never `?token=`;
- never print it;
- state that `mode: 0o600` (`lock.ts:24`) does nothing on Windows, where the profile folder's ACL is the only guard.

### 8. MEDIUM: the stream carries every chat, so the asker must filter, and replay is unbounded (check C)
`stream()` replays every session from seq 0 unless `after` names it (`server.ts:1424-1433`), and it sends live rows of every chat (`:1431`, `:1435`). A non-TTY CLI answering "n" to any question it sees would answer app chats' questions too. Every `reins "..."` would also replay the whole store first.
**Change (M, `server.ts`):** `GET /api/stream?only=<id,...>` filters both replay and live rows. The asker answers only questions whose `sessionId` it started, and `watch` passes `only`.

### 9. HIGH: version conflict with the binding owner decision 12.3 (check F)
Section 12.3 sets 0.3.0 for npm and desktop. Section 6 still says "0.2.x" (title, `:237`) and runs `npm version 0.2.1` and `reins-ai-0.2.1.tgz` (`:258`, `:264-268`). Section 11.3 still reads 0.2.1. `desktop/package.json:3` (0.2.0) has no step and no owner, yet `desktop/update.mjs` compares `app.getVersion()`.
**Change:** use 0.3.0 throughout section 6. Add `npm version 0.3.0 --no-git-tag-version` in `desktop/` to the publish steps (orchestrator).

### 10. MEDIUM: the publish script is not executable as written on Windows (check F)
- **Wrong install directory.** `npm i -g --prefix ...` runs from the workspace root. CI first moves to a clean folder and runs `npm init -y` (`.gitlab-ci.yml:94-95`).
  **Change:** add `Push-Location $tmp; npm init -y` before the install and `Pop-Location` after the smoke.
- **Missing playwright step.** `npm test` needs the browser (CI runs `npx playwright install --with-deps chromium`, `:86`).
  **Change:** add `npx playwright install chromium`, and the same gate CI runs: `typecheck`, `lint`, `selfcheck`, the dist-check `tsc`.
- **Stale README in the package.** The README line removal happens "after `npm view`" (spec `:272`). But `prepack` copies `README.md` into the package (`packages/server/pack.mjs:8`), so the published npm README would still say "The npm package is still the older 0.1.2".
  **Change:** remove `README.md:20` before `npm pack`.
- **Unchecked exit codes.** "Checking `$LASTEXITCODE` after each" is prose only.
  **Change:** write `; if ($LASTEXITCODE) { exit $LASTEXITCODE }` on each line, as CI does.

### 11. MEDIUM: the CI smoke line is wrong on Windows, and desktop smoke triggers miss the new files (check F, E)
- `$CI_PROJECT_DIR` in PowerShell is an unset PS variable, which expands to an empty string. The Windows job uses `$env:CI_PROJECT_DIR` (`.gitlab-ci.yml:103`).
  **Change:** `node "$env:CI_PROJECT_DIR\scripts\packed-smoke.mjs" $cliPath "$env:CI_PROJECT_DIR\packages\server\test\fake-claude.mjs"; if ($LASTEXITCODE) { exit $LASTEXITCODE }`, placed before `Pop-Location` (`:104`).
- The desktop jobs run only on changes to `packages/server/src/cli.ts` (`.gitlab-ci.yml:131`, `:151`). Later edits to `src/cli/*.ts` would skip the only test that loads discovery inside the packed app.
  **Change:** add `packages/server/src/cli/**/*` and `packages/server/src/cli-*.ts` to both `changes:` lists.

### 12. MEDIUM: the `--yes` words and the README are untrue to the fence table (check C, item 3)
`SHAPES` (`approve-fence.ts:65-79`) has no `npm test`, and git is read-only there (status, diff, log, rev-parse). "test, lint and git commands" (spec 3.4, README draft line `--yes ... tests, lint and git`) promises more than that. The refusal a `--yes` chat gets is `DENY_OFF`, "Not allowed in a fenced parallel run ..." (`approve-fence.ts:10`), which is wrong for a plain chat.
**Change:**
- the words become `--yes: Reins says yes to reading and editing files in this folder and to a short list of check commands (npx vitest run, npx eslint, npm run lint, npm run typecheck, git status, diff and log). Anything else is refused and the AI carries on without it.`;
- M adds a second refusal constant for a chat's own fence, used by `toolIo` when the fence is the session's own;
- D adds `reins --yes` to the exceptions on `README.md:7`.

Whether `npm test` should join the table is an owner question, because it would change W11 parallel runs too.

### 13. MEDIUM: contract gap, `src/serve.ts` has no owner and the host needs its body (check E, task split)
"Same options as `runServe`" (spec 1) means the store, catalog, `makeEngineFrom`, `probeFrom`, `memory: 'mods'`, `autoMemory` and lock (`serve.ts:39-46`, `cli.ts:142-152`). No task owns `src/serve.ts`, so H would copy those 20 lines, which is the drift finding 2 warns about.
**Change:** give `src/serve.ts` to H. Split `runServe` into `hostServer(o): Promise<{ server; close }>`, used by `runServe` and `cli-host.ts`. S's `cli/serve.ts` exports the options builder (`appDir` lookup, `makeEngine`, `probe`), and H imports it. Name both in section 9.

### 14. MEDIUM: the chat's own fence persists silently on the chat (check C)
`approve: 'fence'` "logged in the `settings` row like `capUsd`" (spec 3.1) stays on that chat forever. Opened later in the app, it keeps refusing commands, and the app shows nothing.
**Change:** keep the own fence in session memory (`let ownFence`). Set it via the settings action and clear it in `start()`'s `.finally` (`session.ts:1199-1207`), so it lasts one job. Then no log row and no app change are needed.

### 15. MEDIUM: the stop words point to a setting that no longer applies (check A)
`chatCap()` takes the newest `capUsd` row first. Once `--cap` or one "allow" has logged a row, Settings > Safety no longer applies to that chat, yet the stop words say "raise the limit in Settings > Safety".
**Change:** `Stopped at this chat's $Y.YY limit. Send a message and answer allow $<amount> more to go on.` (115 chars). In a run, call `run.stop()` before throwing, so the user is not asked a second `resume / stop` question after answering `stop`.

### 16. MEDIUM: `reins parallel` ends too early (item 4)
Task sessions going idle is not the end of a wave run:
- the lane starts on the idle row (`server.ts:398-402`);
- fix turns restart a task with `s.message(..., 'reins')` (`server.ts:360-365`).

`watch` resolving on idle (spec 3.3) would ask "Merge now?" while fixes still run.
**Change:** after the sessions go idle, poll the run by id (`GET /api/parallel`) until its phase waits for Merge, has failed or is done. Ask only then.

### 17. LOW: overshoot is understated (check A)
- `capCheck` runs once before an auto-compaction plus reply (`session.ts:761`, then `:777`, `:808`), so the overshoot is a compaction plus a reply, not one reply.
- Fork tracks and subagents under the chat limit get no live room: their room comes only from the run (`session.ts:689-692`, `core/src/run.ts:551-555`), so N tracks can each finish one reply past the limit.

**Change:** say both in "Overshoot, stated plainly". Optionally pass `chatRoom` as a held track's `usdRoom`.

Per-call cost, as asked (no change needed, but say it in the spec):
- The Claude Code CLI reports a turn's dollars only at its result (`claude-code-cli/engine.ts:232`, cumulative across resume at `:42`, `:195`). An interrupted turn logs no cost and lands in the next counted turn (`:284`), so `spentOf` under-counts until then (`parallel.ts:18`).
- API providers are priced per call in the loop.

### 18. LOW: `folderKey` already exists
Spec 4 has M export `folderKey` from `server.ts:119-123`. Those lines are `editorKey`. `folderKey` is already exported from `growth-types.ts:9` and used by `create` (`server.ts:467`) and by auto-memory.
**Change:** U imports it from `growth-types.js`, and M drops that item.

### 19. LOW: `reins undo` with no id picks an already-undone point
**Change:** "newest point" means the newest with no `point_choice { to: 'restored' }`. Undone is the newest `point_choice` of that point being `restored` (an app `to: 'undo'` reverts it).

### 20. LOW: the break-it for `cli-status` does not fail (spec 5, tests)
A host that starts and closes releases `serve.lock` (`server.ts:1502`), so "no `serve.lock` left behind" passes either way.
**Change:** assert `~/.reins/reins.db` does not exist in a fresh `REINS_HOME` after `reins status` (only `openStore` creates it), and that the output is exactly the not-running words.

### 21. LOW: guard traps the spec misses (task split rules)
- Expected non-hard no-kind-branch hits also include:
  - `'say'` (block name) in `cli-terminal.ts` when it prints `say` rows;
  - `'gate'` where it answers gate questions;
  - `approve:` in `cli/ask.ts`.
- Write each command as `async run(c) {}`, not `run: async`. `run:` is a hit in every command file (`no-kind-branch.test.ts:30`).
- The allow-list lines move from `packages/server/src/cli.ts` to `cli-command.ts` (`stop?: Promise<void>;`) and `cli/serve.ts` (`stop: io.stop ?? ...`).
- The em-dash guard scans only `packages/*/src` (`packages/server/test/no-emdash.test.ts:18-21`), not README. Spec 7 says "the guard scans README".
  **Change:** either D adds `README.md` to that test or the orchestrator's README check covers it; drop the claim.

### 22. LOW: discovery and packaging details (check E)
- Use `fileURLToPath(new URL('./cli/', import.meta.url))` for `readdirSync`, and `pathToFileURL` for `import()`, so Windows paths and the desktop stage behave the same.
- Desktop `asar: false` (`desktop/package.json:23`) and `stage.mjs:13`, which copies all of `dist`, mean `dist/cli/` ships.
- Export `loadCommands(dir)` so `cli-registry.test.ts` can point it at a temp copy (the planted-duplicate and `--version` cases need that).
- Linux CI may be off (12.4), and the Windows desktop job needs `RUN_WINDOWS`. The orchestrator gate must name a local `npm run pack; npm run smoke` on Windows.

### 23. LOW: the TTY check under Git Bash (check C)
Under mintty (Git Bash), `process.stdin.isTTY` is usually not `true`, so `reins "..."` would treat a person as no terminal and never ask. Ctrl-C there kills node without SIGINT, so there is no point row (finding 6).
**Change:** add Git Bash to the 6.4 measure on the owner's machine. If it reads as non-TTY, the one-line answer words should add `(Git Bash: run through winpty, or use Windows Terminal)`.

### 24. LOW: test files missing from the task list
`restore-routes.test.ts` and `app/test/safety.test.ts` are "M updates" (spec 9) but are not in M's file list. The GET `/api/restore/settings` body must also add `chatCapUsd` (`server.ts:1230-1233`); the spec implies this but does not say it.
**Change:** list both files under M, and write the GET change.

---

## Section 0 findings checked
1. True. `capCheck` sits at `session.ts:643-646` with calls at `:664`, `:698`, `:761`, `:867`. `usdRoom` is at `:624-627`, and the loop reads it at `loop/engine.ts:494-506`. Auto-memory has its own daily cap (`auto-memory.ts:141-150`, `:167`). The `llm` and `review` judges ask the user (`drive.ts:214-219`, `:275`), not a model. `reins run` (`cli.ts:161-230`) stays outside the chat limit; README line 6 must not say "every" for it.
2. True. The lock, busy state, queue, claim and stream are in-process (`lock.ts`, `server.ts:327-344`, `:1422-1438`, `session.ts:1148`, `restore-flow.ts:38-39`).
3. True (`run-cli.ts:93-119`, `terminal: false` at `:97`, so process SIGINT works).
4. True (`session.ts:287`, `:308-311`, `:339`, `:1042`).

## Checks with no finding
- D: undo and history go through the app's own routes (`server.ts:1368-1375`, `restore-flow.ts:9-10`, `:38-39`, `:63-68`), so the busy and clobber refusals are the app's exactly.
- `run-cli*.test.ts`, `serve.test.ts`, `m3-task-f-cli.test.ts` and the app `agents*` and `parallelPlain` tests: nothing pins text the spec changes. Two exceptions: the `cli.test.ts` item in finding 4, and `fileWords` being imported only by app source, not tests.
- Merge order: wave 1 S, M, H, then U, P, D. This holds once finding 13 gives `serve.ts` an owner. Expect `no-kind-branch` to be red in every wave-1 branch until the orchestrator updates the list.
