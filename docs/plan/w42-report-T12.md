# W42 T12 report: plain words and Saved everywhere

## What changed
- **One archive function.** `ContextMenu.tsx` now exports `archiveWithUndo(id)`. `chatItems` and `TitleBar.tsx` both call it. The copy in `TitleBar.tsx` is gone.
- **Dead close removed.** `onClose` is out of `TitleBar` (prop and type). The `Close this session?` confirm is out of `Chat.tsx`.
- **Words** (app):
  - `rows/engine.tsx`: a delivered note says `Your note reached the agent while it worked` or `... at the next reply`. A tool with a plain line shows only that line, with the tool name in the summary `title`. An unknown engine row says `Something the agent did that Reins cannot show yet`, with the JSON behind details.
  - `rows/closed.tsx`: `Chat archived. A new message opens it again.`
  - `ParallelGroup.tsx`: `Approves edits inside the folder`. The `Answer the question` line was already in the source.
  - `Composer.tsx`: `always` / `suggested`, and `wait until the chat is idle`.
  - `RestoreSettings.tsx`: `like a tool's full name, for example mcp:server__tool`.
  - `Activity.tsx`: `aria-label="Mods"`, title `Mods: add, change and remove mods`.
  - `ModStore.tsx`: dialog title `Mods`.
  - `settings/mods.tsx`: the Marketplace lead-in is gone.
  - `session` to `chat` in: `TitleBar`, `MemoryPage` (Open chat), `ParallelStart`, `Rail` (Chat title), `ImportSummary`, `Providers` (consent text), `MemorySettings`, `providersStatus` (AGENTS line), `shell` (Chat cost), `usage` (idle and paused words), `App.tsx` (`Open a chat first.`).
- **Server strings:** `mcp/pool.ts:238` (`Add it in Mods.`) and `commands-core/mod.json:22` (`Open Mods`).
- **Saved:** `settings/providers.tsx` (Fallback and goal) and `LearnedList.tsx` (Learning) use `useSaved` and `mark()`, and show `Saved.`. The sign is a plain `hint` under the legend, not `.ssaved`, which is placed at the top right of a whole Settings section.
- **Guard:** `plainWords.test.ts` has a new describe built on the TypeScript parser. It reads every `packages/app/src/**/*.tsx` and checks JSX text, JSX string and template children, `title`, `aria-label`, `placeholder` and `label` values, and the first argument of `say()`. It bans session, marketplace, add-on, engine and fence. The allow list is empty (0 entries).
- **no-kind-branch.allow.json**, 2 entries changed in place (word change and prop removal):
  - `ParallelGroup.tsx`: `...auto-approve: fence</p>}` -> `...Approves edits inside the folder</p>}`.
  - `TitleBar.tsx` (`run` key): the signature line lost `onClose: () => void;`.

## Tests
Red first:
- The guard went red with 11 hits (`expected [ …(11) ] to deeply equal []`: Activity, Composer, ImportSummary, MemoryPage, ParallelGroup, ParallelStart, Providers, Rail, closed, TitleBar). It went green after the word changes.
- The new engine and closed-row test in `plainWords.test.ts` was written after the change, so it was not red first.
- The `settings.browser` Saved check: its first run was against the old build and timed out. That timeout was not at a line that proves the missing Saved sign (the fill hit a folded `More`). After a rebuild and an `unfold` fix it passes. Treat it as not strictly red-first.

Runs (counts):
- `plainWords.test.ts`: 19 passed (after the edits).
- All of `packages/app/test`: 135 files. First run 9 failed, from my word changes (listed under Test edits). After the fixes, the second run had 2 failing (`palette.test`, `usage.test`), then fixed. Both re-ran green (48 tests). The other 133 files passed in the second run (1673 of 1675 tests).
- Guards plus tokens test (8 files, 99 tests): pass.
- Server unit: `palette.test`, `discord-interactions.test`, `mcp-pool.test`, `mods-loader.test`: 4 files, 169 tests, pass.
- Browser, all pass: `settings`, `firstrun`, `mcp`, `palette`, `memory-page`, `smoke` (3), `chat-actions` (6), `archive`, `menus`, `p29c`, `skill-ui` (3), `chatgpt-sub` (2), `providers`, `live`.
- **`plain-words.browser.test.ts` fails at `:109`** (`details.toolrun` never shows). It fails the same way with `engine.tsx` put back to HEAD, so it is not from my change. My selector edits at `:113,116` are therefore not proven by a run.
- tsc `-p .` and `-p packages/app`: clean. eslint on changed `.ts` and `.tsx`: clean.

## Test edits (`old -> new, why the meaning is the same`)
- `chatEffort.test`: `Session title` -> `Chat title`, `Session cost` -> `Chat cost`. Same controls.
- `parallel-approve.test`: `auto-approve: fence` -> `Approves edits inside the folder`. Same badge.
- `parallel-polish.test`: `Answer the card, or...` -> `Answer the question, or...`. Same line.
- `providersStatus.test`: `Sessions on API providers` -> `Chats on API providers`.
- `shell.test`: label `Session cost` -> `Chat cost`.
- `usage.test`: `session` -> `chat` in 4 words.
- `w5Settings.test`: dialog `aria-label="Marketplace"` -> `"Mods"`. Same dialog.
- `palette.test`: fixture line `Open the Marketplace` -> `Open Mods`. `/MARKETPLACE` -> `/MODS`: still a case-blind match, now on the name, since the description no longer has the old word.
- `plainWords.test`: the bead test reads `<summary title="Edit">` with no `<b>`, instead of `<b>Edit</b>`.
- `server/palette.test` and `discord-interactions.test`: fixture lines -> `Open Mods`.
- `mcp-pool.test`: `Add it in the Marketplace.` -> `Add it in Mods.`
- `mcp.browser`, `firstrun.browser`, `palette.browser`: dialog and rail button name `Marketplace` -> `Mods`. Same dialog.
- `providers.browser`: `files in sessions` -> `files in chats`; AGENTS line likewise.
- `chat-actions.browser`: `Session title` -> `Chat title`.
- `chatgpt-sub.browser`, `live.browser`: `Session cost` -> `Chat cost`.
- `memory-page.browser`: `Open session` -> `Open chat`.
- `smoke.browser`: `summary b` `Edit` / `Read` -> `summary[title="Edit"]` / `["Read"]`. Same bead.
- `plain-words.browser`: same selector change.
- `settings.browser`: new Saved checks for Fallback and goal and for Learning.

## Screenshots
`spike/tmp/w42-shots/T12/before/` and `.../after/`, both themes (7 screens, 14 images each): chat, menu, settings-providers, settings-safety, settings-mods, marketplace (the Mods dialog), agents. The harness button name was changed from `Marketplace` to `Mods` for the after run. The harness file is deleted.

## Done differently, and what is left
- **`Most files in a folder` kept** (`RestoreSettings.tsx:17`). The setting is the file count above which a folder gets no restore point (`restore.ts:164`). The plan's `Most files kept per folder` would be wrong. The tests that read the label are unchanged.
- **`(session)` in `Chat.tsx:71,76` kept.** `TextTab.tsx:501` strips ` (session)` with a regex, and `TextTab.tsx` is not in T12's file table. Changing the label alone broke the smoke test (the Start disc). To finish it, change the label and that regex together.
- **Files outside the plan's named list:** `App.tsx`, `MemorySettings.tsx`, `providersStatus.ts`, `shell.ts` and `usage.ts` were touched, only for on-screen words the grep found. `App.tsx` is one string.
- **Server error words still say "session":** `session.ts` (`when the session is idle`) and the `loop-*` messages. T12 owns only two server strings. The app's `usage.ts` now says chat where the server's 409 text still says session.
- `packages/server/src/mods/README.md:39` still has the old consent sentence (docs, not touched).
- `docs/plan/w42-extra-T12.md` was already modified before this task; I did not touch it.
