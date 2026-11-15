# W11 Task C report: front door, README, CHANGELOG

## Files changed (all CRLF kept; checked, 0 bare LF; no U+2014 or U+2013)
`git status --short` limited to my files:
```
 M CHANGELOG.md
 M README.md
 M packages/app/src/FrontDoor.tsx
 M packages/app/src/front-door.css
 M packages/app/test/frontDoor.test.ts
 M packages/server/test/front-door.browser.test.ts
```
`git diff --stat` on them: CHANGELOG +6, README 55 (+/-), FrontDoor.tsx 8, front-door.css +2, frontDoor.test.ts 4, front-door.browser.test.ts 9; 57 insertions, 27 deletions.

Not changed: `packages/server/test/no-emdash.test.ts`. Review finding 1 drops plan step 1 (the guard is `m3-fix-c-guide-examples.test.ts:622-627`).

## Commands and results
| Command | Result |
|---|---|
| `vitest run packages/app/test/frontDoor.test.ts` (before the code) | FAIL: `Tests 1 failed \| 20 passed (21)`; `expected '<main ...' to contain 'Let the AI code without fear.'` |
| same, after `FrontDoor.tsx` | with the m3 guide tests, no-emdash, no-provider-name: `Test Files 5 passed (5)  Tests 59 passed (59)` |
| `npm run typecheck` | 3 errors, all `packages/server/src/server.ts(646,26)`, `(646,39)`, `(650,48)`: `Property 'files' does not exist on type 'Body'`. That is B's file, in progress; not mine, not fixed. None in my files. |
| `npm run lint` | clean (no output after the script header) |
| `vitest run` the 5 guard files | `Test Files 2 failed \| 5 passed`; the only failing test is `no-kind-branch` (project `core` and `core-copy`). All hits are in B's files (`parallel.ts`, `parallel-run.ts`, `store.ts`, `server.ts`) and E's files (`parallelPlain.ts`, `ParallelStart.tsx`, app `parallel.ts`), plus stale entries for lines they changed. 0 hits mention `FrontDoor`, `front-door`, README or CHANGELOG. `no-style-literal`, `no-memory-name`, `no-provider-name`, `no-emdash` pass. The orchestrator handles the allow list (O1). |
| `vitest run ... m3-fix-c-guide-examples.test.ts m3-fix2-e3-guide.test.ts` (in the 5-file run above) | pass: README "The pieces" rows and the CHANGELOG `spends from that branch's share` line are intact |

## Tests I saw fail first
- `frontDoor.test.ts > FrontDoor > says what Reins is ...` (new heading and list absent).

## Break-it results
- U+2014 put in `README.md` (`# Reins` became `# Reins <U+2014>`): `m3-fix-c-guide-examples.test.ts > no guide, README or changelog holds the long dash` FAILED (`../../../README.md: expected true to be false`). README restored byte-identical (hash checked).
- Old front-door line put back in `FrontDoor.tsx`: `frontDoor.test.ts > FrontDoor > says what Reins is ...` FAILED. File restored byte-identical (hash checked).

## Browser test change (orchestrator runs it at the gate)
`packages/server/test/front-door.browser.test.ts` step 1 (about `:73-79`): waits for the text `Let the AI code without fear.`, then reads `door.getByRole('list').first().getByRole('listitem')` and expects the three proof lines in order. It is not run by me. Note: `.fd-proofs` has `list-style: none`; Chromium still exposes the `list` role, so the locator should hold, but this is the one thing to watch.

## What I changed, short
- `FrontDoor.tsx`: `<p className="fd-lead">Let the AI code without fear.</p>` plus `<ul className="fd-proofs">` with the three lines of the spec. I used a `p`, not a heading, because the old file styles `p` and `h2` the same way and a heading would add a document-outline change; say so if you want an `h1`.
- `front-door.css`: `.fdoor .fd-lead` (20px) and `.fdoor ul.fd-proofs` (muted token colour, centred, 34em). Tokens only.
- `README.md`: new order: promise, three proofs with limits, Install, What you see, A playbook (example kept as is), The pieces (kept as is, all rows), Command line (kept), Safety (kept), Limits, Develop, License. Canvas bullet removed ("three views"). "Works with Claude Code only" and the Codex line removed. GitHub links moved to gitlab.com. "The pieces" is unchanged so `m3-fix-c-guide-examples.test.ts:556-563` still reads it.
- `CHANGELOG.md`: six new lines added at the top of `## Unreleased`; no existing line reworded.

## Claims table (every README claim and where it is true)
Line numbers were opened on this tree (not the built one).

| README claim | Path |
|---|---|
| Before each job Reins saves the project folder; undo covers shell commands | `packages/server/src/restore.ts:1` (shadow repo of the folder), `:152-170` (`takeIn`: `git add -A` of the whole folder); job flow `packages/server/src/session.ts:1140-1143` (`guarded`) |
| Not covered: git-ignored contents | `restore.ts:160` (`ls-files --exclude-standard`), `:167-170` (ignored paths only recorded as names) |
| Not covered: `node_modules/` by default | `packages/server/src/settings.ts:95-96` (`restore.skip` default `['node_modules/']`), `restore.ts:148` (written to `info/exclude`) |
| Not covered: folders over 20,000 files, changeable in Settings | `settings.ts:93` (`restore.maxFiles` 20_000), `restore.ts:163-165` |
| A save that takes over 30 s is skipped | `settings.ts:94` (`restore.waitMs` 30_000), `restore.ts:158-159`, `:162` |
| Saves older than 14 days go | `settings.ts:92` (`restore.keepDays` 14), `restore.ts:292-293` |
| Not covered: files outside the folder | `restore.ts:1` (folder-scoped shadow repo, the folder's `.git` is never touched) |
| Not covered: parallel tasks (they work on copies) | `session.ts:1142` (`!deps.parallel?.fenced(id)`: a fenced task takes no point) |
| Undo needs Git 2.26+ | `restore.ts:19` |
| Pauses at the dollar limit, stops at the turn limit, a model call in progress finishes | `packages/app/src/runState.ts:268-272` (`OVER`: "turn budget used: the run stops", "USD budget used: the run pauses"); `packages/server/src/parallel.ts:30-36` (`capWords`: no new model call starts after the cap); `session.ts:641-646` (`capCheck`, runs before a new call) |
| Plain chat has no dollar limit; cost always shown | `session.ts:623-626` (`usdRoom` is `undefined` with no run) |
| Asks before a shell command | `packages/server/src/drive.ts:197-208` (`askTool`, a `tool` question) |
| Exception: Auto-approve | `drive.ts`/`session.ts` policy (`PLAIN`, `run?.policy()`, `session.ts:621`) |
| Exception: a playbook's commands once you trusted them | `session.ts:1035-1049` (`trustedCommands`, `store.isTrusted`), `packages/server/src/trust.ts` |
| Exception: tests in a "run several tasks" job; anything else there is refused | `session.ts:337-340` (`toolIo`: fenced run answers from the rule table, off-list is `DENY_OFF`); `packages/server/src/approve-fence.ts:8-10` |
| Run several tasks needs a git project; one-click save; Reins never makes the git project | spec item 2; `packages/server/src/server.ts` `previewRun` (the not-a-repo answer) and `POST /api/parallel/save` are B's work, in progress. UNCHECKED on the final tree |
| Task budget 20 turns, 30 minutes | `packages/server/src/tags.ts:16` (`budget: { turns: 20, minutes: 30 }`). The prompt task goes through the tag path (review finding 16); that is B's `runPrompt`, not built when I wrote this. UNCHECKED on the final tree |
| Default AI is Claude Code with your own login | `packages/server/src/mods/claude-code/mod.json` (`"id": "claude-code"`, `"kind": "provider"`) |
| "11 other providers can be added" | `packages/server/catalog/` holds 11 entries: anthropic, deepseek, fireworks, gemini, lm-studio, minimax, ollama, ollama-cloud, openai, openrouter, zai |
| Views: Chat, Blocks, Text | `packages/app/src/editorState.ts:12-13` (`Tab = 'chat' \| 'blocks' \| 'text'`) |
| Desktop app for Windows, unsigned | `desktop/package.json` (`"win": { "target": "nsis" }`, no signing config) |
| Installer is `Reins-Setup-<version>.exe` | `desktop/package.json` `build.nsis.artifactName` (D has already written it: `"Reins-Setup-${version}.${ext}"`) |
| App asks gitlab.com once at start; `REINS_NO_UPDATE_CHECK=1` turns it off | D's `desktop/main.mjs` and `desktop/update.mjs`, not checked by me |
| Notifications (needs you, done, failed; desktop asks itself; a browser gets a line after the first message) | A's `notify.ts`, `App.tsx`, `StatusBar.tsx`; not checked by me, to be checked on the built tree (O6) |
| Run in parallel form: one task per line, $5 for all tasks together, Agents board | E's `ParallelStart.tsx` and `parallelPlain.ts` (`PLAIN_CAP_USD`); not checked by me |

## Deviations from the plan
- No `no-emdash.test.ts` change (finding 1).
- Plan said "heading": I used a styled `p` (above).
- Provider names appear in `README.md` (Claude Code, and the 11 provider count without names); `FrontDoor.tsx` has none.
- The README does not say the run's minute limit stops a run: `runState.ts:270` reads "over (not enforced)" for minutes, so I wrote only turns and dollars, as the spec says. The README budget example (`minutes: 60`) is the playbook format and is kept.

## Could not check
- The browser test (not run, by order).
- Claims that depend on A, B, D, E (rows marked above): their code was half done. The reviewer should open them at O6.
- Whether the Windows SmartScreen wording ("Windows protected your PC", More info, Run anyway) matches the screen on the machine; it is the standard text.
- `git diff` of `FrontDoor.tsx` was not rendered on the built app; the `fd-lead`/`fd-proofs` look is unseen.

ready for gate
