# W42 "everyday fixes": implementation plan (v2)

Inputs:
- `docs/plan/w42-plan-brief.md` (the owner's list, his shortcuts, the Roles bug);
- `docs/plan/w42-roadmap.md` (every item and its milestone);
- the audit `E:/bench/w42-audit-out/final.txt`;
- the review `E:/bench/w42-review-out/final.txt`;
- `docs/plan/w41-plan.md`, whose rules this plan keeps.

Base: main after feat/w41-look is merged. Line numbers below are at feat/w41-look 7a51090, re-checked for v2. A builder checks each one before editing, because the merge may move them.

v2 applied the review. v3 applies the owner's answers to the six choices. "Changes from v1" and "Changes in v3" at the end list what moved.

## The owner's choices (answered; v3)
1. **Ctrl+T** opens a new chat in the open chat's folder, with no folder window. With no chat open it asks for the folder. **Ctrl+O** stays "new chat in another folder".
   - **Plain browser keys.** The browser keeps Ctrl+T, Ctrl+Tab and Ctrl+1..9 for itself, so there the same actions are:
     - Alt+T (new chat);
     - Alt+] and Alt+[ (next and previous tab);
     - Alt+1..9 (a given tab).
   - Both forms are bound everywhere. The hints show the Ctrl form in the desktop app (`isDesktop`, `notify.ts`) and the Alt form in a browser.
2. **One word per thing**:
   - **chat** (never "session");
   - **Mods** for the place: the rail button, the dialog title and the Settings section. "Marketplace" never shows on screen.
   - **a mod** for one thing in it (never "add-on");
   - **reply** and **message** as today.
   - Code names (`openMarketplace`, `MarketplaceDialog`, the `open: 'marketplace'` command id) stay: they are not on screen.
3. **Close is Archive.**
   - "Close" in the title bar's More becomes **Archive**. It stops the chat's engine as today and hides the chat under an "Archived (n)" fold in Chats.
   - A new message, or **Unarchive**, brings it back.
   - **Delete** is permanent: it asks first, inside the menu.
4. **Delete a playbook** asks first and removes the file.
   - The confirm names the playbook and says it cannot be undone.
   - There is no trash.
5. **Five groups on the Mods page, nothing hidden.**
   - Every kind is in one of five groups: **Models**, **Tools**, **Skills**, **Playbooks**, **Reins itself** (T8 has the table).
   - There is no "built-in parts" switch: every mod stays addable and editable like any other.
   - Really merging the internal kinds is the next milestone, W43 "Fewer kinds" (roadmap).
6. **Edit replaces unsent text** in the box without asking.

## Rules for every builder
These are W41's rules (`w41-plan.md`, "Rules for every builder"), with these changes.

- **Your tree.** Work only in `E:/coding/reins-w42-<task>`, made by the lead. Never touch another tree, the main tree or another `dist`. Do not git add, commit, stash, checkout, reset or merge. Touch only your task's files; if you must touch another, stop and say why.
- **"At risk" tests are run-only.** A test listed under "Browser tests at risk" is one you run, never one you edit. You edit a test only if it is in your task's file list.
  - If an at-risk test fails because of your change and you do not own it, stop and report it with the failing line. The lead decides.
  - This keeps parallel tasks from sharing a test file.
- **Off limits.** Never read a home folder, `.env`, auth files or tokens. Make no paid model runs. Browser tests use the fake providers they already use (`live.browser.test.ts` and `horse.browser.test.ts` show how).
- **Features stay.** Every feature, route, label meaning and keyboard path stays, except what your task changes on purpose. Add no new dependency. Keep React and plain CSS files.
- **Tokens only.** Every CSS value comes from `tokens.css` or is a shape size, as in W41.
  - The token test (`packages/app/test/tokens.test.ts`) scans every `.css` under `src` recursively, and no `tokens: pending` marker is left, so a new CSS file is fully checked from its first line.
  - The test does not catch everything. Also hold yourself to these:
    - spacing from `--s*` where one fits, even when a raw px value is on the grid;
    - no colour in an inline TSX style (`no-style-literal` checks that).
- **No names out of place.** Run the guards in every task:
  ```
  npx vitest run packages/core/test/no-kind-branch.test.ts packages/core/test/no-style-literal.test.ts packages/server/test/no-memory-name.test.ts packages/server/test/no-provider-name.test.ts packages/server/test/no-emdash.test.ts
  ```
  - No block, condition, card, provider or memory name appears outside its mod's folder. Never edit `no-kind-branch.allow.json`. If a guard flags your line, rename or restructure it.
  - Kind ids (`provider`, `skill`, `delivery`, ...) are not mod names. The app still reads kinds only from the server's lists (`/api/mods` `kinds`), never from a list of its own.
- **Mods.**
  - A feature goes in `packages/server/src/mods/<name>/` when it is a thing a user could add or remove.
  - Nothing in W42 is: archive and delete are core session operations; the roles list and the kind groups are core seams of the mod list. So W42 adds no mod.
  - Do not add text to the core prompt.
- **Classes and names stay.** Tests find things by role and name. A new control gets a role and an accessible name, and tests use those, never a new class.
  - If you change visible text, a name or a control's place, and a test you own reads it, change that test in the same task, keeping what it checks.
  - Write each such change as `old -> new, why the meaning is the same`.
- **Tests fail first.** Write each new test before the change. Run it red and paste the failure line into the report, then make it green.
- **Runs**, in your worktree, in the foreground:
  1. vitest `--pool=threads --maxWorkers=2` on the tests you touched or added, always with `packages/app/test/tokens.test.ts` and the guards above;
  2. `tsc --noEmit -p .` in each package you touched;
  3. eslint on your changed files;
  4. `npm run build` (core, server, app);
  5. the browser tests your task names, owned or at risk (they run against your own `packages/app/dist`).
- **Line endings.** Check `git ls-files --eol <file>` and keep each file's endings. New files are CRLF.
- **Screenshots.** The harness is copied into your worktree as `packages/server/test/zz-shots.browser.test.ts`.
  - Before your first edit, run it with `SHOTS_TASK=<task> SHOTS_WHEN=before SHOTS_SCREENS=<yours>`. Run it again at the end with `SHOTS_WHEN=after`.
  - Shots go to `E:/bench/w42-shots/<task>/<when>/`.
  - Delete the harness file before you report.
- **Report** to `docs/plan/w42-report-<task>.md`, in short bullets:
  - what changed (file:line);
  - the tests, with the red line each showed first;
  - each test edit as `old -> new, why`;
  - the shot folder;
  - anything left.

## Worktrees (the lead runs these)
As in W41, with `w42` in place of `w41`:
- `git worktree add -b "w42/$t" "E:/coding/reins-w42-$t" $base`;
- `npm ci; npm run build`;
- copy `E:/bench/w42-shots/zz-shots.browser.test.ts` into `packages/server/test/`;
- commit each worktree, merge `--no-ff` at the end of the wave, run the whole build and vitest, then remove the worktrees.

Parallel tasks share no file, tests included. A merge conflict means a task touched a file it does not own: send it back.

## Order and files

```
Wave 0: T0  seams (shortcuts table, app events and toast tones, command list out of App.tsx), token test gaps, the W42 harness
Wave 1: T1 Roles | T2 send indicator | T3 archive and delete chat (server, title bar, Archived fold) | T4 panels collapse
Wave 2: T5 chat actions (Copy, Retry, Edit, Resend, Esc) | T6 composer (unsent text, uploads) | T7 open-chat tabs and keys | T8 Mods page in five groups
Wave 3: T9  right-click menus: the menu, chats, tabs, the page
Wave 4: T10 menus and Delete for playbooks, Schedule, Agents | T11 full command bar, shortcut list, errors shown
Wave 5: T12 plain-words sweep and Saved everywhere
```

Who owns which file. No file, test files included, has two owners in one wave.

| Wave | Task | Files |
| --- | --- | --- |
| 0 | T0 | `App.tsx`, `commandBar.ts`, new `shortcuts.ts`, new `appEvents.ts`, `app/test/tokens.test.ts`, `commandBar.test.ts`, new `shortcuts.test.ts`, `E:/bench/w42-shots/zz-shots.browser.test.ts` |
| 1 | T1 | `server/src/mods/actions.ts`, `settings/roles.tsx`, `app/test/roles-settings.browser.test.ts`, `server/test/settings.browser.test.ts`, new `server/test/roles-route.test.ts`, new `server/test/roles-real.browser.test.ts` |
| 1 | T2 | `feed.ts`, `FeedView.tsx`, `chat.css`, `Chat.tsx`, `Composer.tsx` (one prop), `app/test/feed.test.ts`, new `server/test/send-indicator.browser.test.ts` |
| 1 | T3 | `server/src/store.ts`, `server/src/server.ts`, `app/src/api.ts`, `state.ts`, `App.tsx`, `Rail.tsx`, `TitleBar.tsx`, `app/test/state.test.ts`, new `server/test/chat-archive.test.ts`, new `server/test/archive.browser.test.ts` |
| 1 | T4 | `app.css` (the `.shell` grid only), `Activity.tsx`, new `panels.ts`, `TextTab.tsx` (the `.canvaswrap` block, `:488-497`, only), `playbook.css` (`:60` and `:225` only), `shortcuts.ts`, new `app/test/panels.test.ts`, new `server/test/panels.browser.test.ts` |
| 2 | T5 | `rows.tsx`, `rows/engine.tsx`, `rows/message.tsx`, `rows/turn_failed.tsx`, `Md.tsx`, `Chat.tsx`, `FeedView.tsx` (the `stable.act` lines, `:157-161`, only), `chat.css`, new `copy.ts`, `app/test/m3-task-Z-rows.*` if they change, new `app/test/copy.test.ts`, new `server/test/chat-actions.browser.test.ts` |
| 2 | T6 | `Composer.tsx`, `chips.css`, new `unsent.ts`, new `app/test/unsent.test.ts`, new `server/test/unsent.browser.test.ts` |
| 2 | T7 | `App.tsx`, `shortcuts.ts`, new `tabs.ts`, new `ChatTabs.tsx`, new `tabs.css`, `desktop/main.mjs` (the smoke block and one `before-input-event` handler), `shortcuts.test.ts`, new `app/test/tabs.test.ts`, new `server/test/tabs.browser.test.ts`, and these tests at the lines named in T7: `background-chip.browser`, `canvas.browser`, `horse.browser`, `live.browser`, `smoke.browser`, `vibe.browser` |
| 2 | T8 | `server/src/mods/kinds.ts`, `server/src/mods/types.ts` (the `ModKind` type), `server/src/mods/actions.ts`, `app/src/store.ts`, `ModStore.tsx`, `modstore.css`, `app/test/store.test.ts`, new `server/test/kind-groups.test.ts`, and these tests: `settings.browser`, `firstrun.browser`, `p29c.browser`, `mcp.browser`, `skill-ui.browser` |
| 3 | T9 | `ContextMenu.tsx`, `CanvasView.tsx` (its one call, `:472`), `playbook.css` (the `.sx-menu` rules, `:141-146`), `main.tsx`, `Rail.tsx`, `ChatTabs.tsx`, new `server/test/menus.browser.test.ts` |
| 4 | T10 | `TextTab.tsx` (the playbook list, `:411-439`), `SchedulePage.tsx`, `AgentBoard.tsx`, `server/src/server.ts`, `server/src/workflow-files.ts`, `app/src/api.ts`, `app/test/schedule-page.test.ts`, new `server/test/playbook-delete.test.ts`, new `server/test/list-menus.browser.test.ts` |
| 4 | T11 | `App.tsx`, `commandBar.ts`, `CommandBox.tsx`, `shortcuts.ts`, new `Shortcuts.tsx`, `JobPrompt.tsx`, `commandBar.test.ts`, `palette.browser.test.ts`, new `server/test/command-bar.browser.test.ts` |
| 5 | T12 | the files in its list below (app, two server strings), `TitleBar.tsx`, `plainWords.test.ts`, `plain-words.browser.test.ts`, `settings.browser.test.ts`, and each test that reads a changed word |

One owner per wave also holds for these files, which several tasks touch:
- `App.tsx`: T0, T3, T7, T11;
- `shortcuts.ts`: T0, T4, T7, T11;
- `Composer.tsx`: T2, T6;
- `Chat.tsx`: T2, T5;
- `FeedView.tsx`: T2, T5;
- `Rail.tsx`: T3, T9, T12;
- `TextTab.tsx`: T4, T10;
- `playbook.css`: T4, T9;
- `actions.ts`: T1, T8;
- `server.ts`: T3, T10;
- `api.ts`: T3, T10;
- `chat.css`: T2, T5;
- `settings.browser.test.ts`: T1, T8, T12;
- `live.browser.test.ts` and `smoke.browser.test.ts`: T7 only. Other tasks run them.

---

## T0. Seams, token test gaps, and the harness. About 2.5 h, $4 to $6. Wave 0.
Files:
- `App.tsx`, `commandBar.ts`, new `shortcuts.ts`, new `appEvents.ts`;
- tests: `packages/app/test/tokens.test.ts`, `packages/app/test/commandBar.test.ts`, new `packages/app/test/shortcuts.test.ts`;
- `E:/bench/w42-shots/zz-shots.browser.test.ts` (outside the repo).

This is a pure move plus a few seams, so later tasks need not share `App.tsx`. Nothing on screen changes, except that a calm toast (none exists yet) is not red.

### `shortcuts.ts`
- `SHORTCUTS`: one table of the app-wide keys. Each row is `{ id, ctrl?, alt?, shift?, key?, code?, words }`, and an id may have several rows (its desktop form and its browser form).
  - A row with `alt` matches on `e.code` (`KeyT`, `BracketRight`, `Digit1`), because Mac Option and AltGr layouts change `e.key`.
  - A Ctrl row matches on `e.key`, as `keys.ts` does.
- Today's two rows: `new-other` (Ctrl+O, "New chat in another folder") and `bar` (Ctrl+K, "Command bar").
- `matchShortcut(e, rows): id | undefined`, pure. It is not `matchKey`, which is the canvas's (`keys.ts:41`).
- `hintOf(id, desktop): string`, giving the form for the hint (`Ctrl K`).
- `useShortcut(id, fn, on = true)`, a hook. It adds one window `keydown` listener per use. It ignores the event when `e.defaultPrevented`, and calls `preventDefault` when it acts.
  - `isTyping` (`keys.ts:6`) does not block Ctrl or Alt keys, as today: Ctrl+K works in the box.
  - `ponytail:` one listener per hook; a single dispatcher if the count passes about 20.
- `App.tsx:393-408` becomes two `useShortcut` calls. The `NEW_CHAT` listener stays.

### `appEvents.ts`
- `say(text, opts?)`, with `opts` as `{ action?: { label: string; run: () => void }; calm?: boolean }`. It dispatches `reins:say`, and App draws the toast it draws today (`App.tsx:506`).
  - A plain `say` is an error, as today: `.toast`, `color: var(--bad)` (`menus.css:10`).
  - A `calm` one adds the existing `.toast.calm` (`folder-wait.css:2`, already imported by `App.tsx:38`), so "Chat archived." is not red.
  - With an action, the toast draws one button named by `label` (for example `Undo`) and stays 8 s instead of 4. The timer pauses while the toast has hover or focus.
  - The toast keeps `role="alert"` for errors. A calm one uses `role="status"`. The toast sits outside `main.chat`, so the "one status in the chat" checks (`live.browser.test.ts:142,411,612`) do not see it.
  - `flash` in `App.tsx:237` becomes `say`.
- `EDIT_MESSAGE = 'reins:edit-message'`, a `CustomEvent<string>` name for T5 (send) and T6 (listen).
- `CHAT_GONE = 'reins:chat-gone'`, a `CustomEvent<string>` (the chat id) for T3, T9 and T10.

### `commandBar.ts`
- `appCommands(ctx): Cmd[]` holds the body of `commands()` (`App.tsx:436-445`), unchanged. `ctx` is a plain object of what it reads (the state, `sess`, `bar`, the handlers).
- `App.tsx` calls it.
- `commandBar.test.ts` gets one case: the same list for a fixed `ctx` as before the move (New chat, a chat, theme, Views).

### The token test (`tokens.test.ts`)
- **Named colours.** Today's check matches a fixed list of names, so `navy` or `teal` pass. Replace it in colour properties (`color`, `background*`, `border*-color`, `outline-color`, `fill`, `stroke`, `box-shadow`, `text-decoration-color`, `caret-color`, `accent-color`): any bare word that is not `var(...)`, `color-mix(...)` with token arguments, `transparent`, `currentColor`, `inherit`, `none` or a CSS keyword of that property fails.
  - Add planted cases: `.x { color: navy }` fails, and `.x { border: 1px solid teal }` fails.
- **New contrast pairs**, both themes, for the new surfaces:
  - `--t1` and `--t2` on `--bg` (the tab strip, T7);
  - `--t1` on `--pop` (the toast's button).
  If a pair fails, report it, and T7 or the toast use a pair that passes. T0 does not change `tokens.css`.
- Raw px spacing on the 4 px grid stays allowed, as W41 decided. See "Not applied".

### The harness
- Copy `E:/bench/w41-shots/zz-shots.browser.test.ts` to `E:/bench/w42-shots/`. Shots go to `E:/bench/w42-shots/<task>/<when>/`.
- New screens, each seeded with `store.appendLog` as W41's are:

| Screen | Seed and action |
| --- | --- |
| `sending` | chat A plus a user message, then `status: running`, and no engine row after it |
| `failed` | chat A plus a user message and a `turn_failed` row (`error: 'The provider closed the stream.'`) |
| `menu-chat` | right-click chat A's row in Chats |
| `tabs` | chats A, B and C opened in that order |
| `side-hidden` | chat A, then the side panel hidden (before T4: the same as `chat`) |
| `mods-groups` | the Mods dialog, Browse |
| `archived` | chat B closed (`POST /close`), Chats shown |
| `settings-roles` | Settings, Roles |

- A screen whose control does not exist yet is shot as it is: that is its "before".
- Prove the harness stable as in W41 (`before` against `before2`, byte-equal) for the new screens.

### Check
- The app vitest and every `*.browser.test.ts` stay green. The token test stays green on today's sheets; if the new colour rule flags a real use, report it rather than changing that sheet.
- Every W41 screen's `before` and `after` are byte-equal.

Shots: all screens.

---

## T1. Roles shows its controls. About 1.5 h, $3 to $5. Wave 1.
Files:
- `packages/server/src/mods/actions.ts`;
- `packages/app/src/settings/roles.tsx`;
- tests: `packages/app/test/roles-settings.browser.test.ts`, `packages/server/test/settings.browser.test.ts`, new `packages/server/test/roles-route.test.ts`, new `packages/server/test/roles-real.browser.test.ts`.

The cause:
- `summary()` sends `manifest` only for providers (`actions.ts:404`).
- `rolesFromRows` (`roles.tsx:16-29`) reads `r.manifest.roles` and finds none.
- The Roles section and the step role picker (`BlockPanel.tsx:88`, via `useRoleData`) are empty.
- The app test feeds fake rows that carry a manifest.

The fix, at the root: the server already merges the roles (`rolesOf`, `roles.ts:9`). Serve that, and stop doing it twice.
- `listMods` (`actions.ts:581-592`) adds `roles: rolesOf(env.mods.registry).map(({ id, label, for: f }) => ({ id, label, for: f }))` to the body. Check that `env.mods.registry` is what `rolesOf` takes in `server.ts:859`; `default` stays on the server.
  - Check that `registry.list('roles')` returns only enabled mods, which the app's filter on `enabled` did before. If it returns all, filter on `enabled` in `listMods`, and add a case for a disabled roles mod.
- `useRoleData` (`roles.tsx:66-73`) reads `mods.roles ?? []`.
- Delete `rolesFromRows`, and its cases in `roles-settings.browser.test.ts:34-56`. Those cases tested a copy of the server's rule; `roles-route.test.ts` tests the rule where it lives. The other cases build `roles` directly.

Tests (red first):
- `roles-route.test.ts`: a world as `catalog-mods.test.ts:202` makes, then `GET /api/mods`.
  - `body.roles` holds `orchestrator`, `plan`, `review`, `build`, `easy` and `judge` with their labels, in that order. These are data of the `roles-default` mod, read in the test from its `mod.json`, not typed out.
  - Red today: `roles` is undefined.
- `roles-real.browser.test.ts`: `startServer` with the built app, as `settings.browser.test.ts` does.
  - Open Settings > Roles. Expect a control named `<label> provider` for every role in that `mod.json`, by the role `Dropdown` actually has (read `Dropdown.tsx`).
  - With nothing set, each row has one dropdown. The model and effort dropdowns appear after a provider is picked.
  - Pick the first provider for the first role, reload, and expect the pick kept.
  - Red today: no control.
- The step role picker: in the same browser test, open a playbook's step panel and expect the `role` picker to list `Orchestrator` (the panel's own name, from `BlockPanel.tsx`). If reaching the panel takes more than about 30 lines, say so and leave it to the lead's run of `draft-roles.browser.test.ts`.
- `settings.browser.test.ts:125`: the one-screen check measures before the Roles rows load, so today it passes with nothing drawn.
  - Add `if (label === 'Roles') await sec.getByRole(<Dropdown's role>, { name: /provider$/ }).first().waitFor();` beside the Mods wait.
  - The check is the same; it now measures the real section. It goes red today (no row ever appears), and green after the fix.

Browser tests at risk (run only): `draft-roles.browser.test.ts`. If Roles now scrolls in `:128`, report the height; tighten gaps in the section only if it is a few px. Never loosen the test.

Shots: `settings-roles`.

---

## T2. The indicator appears at once after Send. About 2.5 h, $4 to $6. Wave 1.
Files:
- `feed.ts`, `FeedView.tsx`, `chat.css`, `Chat.tsx`;
- `Composer.tsx` (one prop, `onSend`);
- tests: `packages/app/test/feed.test.ts`, new `packages/server/test/send-indicator.browser.test.ts`.

The cause (W41 did not break it; it never showed this early):
- A plain turn's knot opens only at its first `engine` or `say` row (`feed.ts:289` `OPENS`, `:302`). `WorkingLine` is drawn only inside a running knot (`FeedView.tsx:40,93`).
- The run line shows only for playbook runs (`runState.ts:303`).
- So between Send and the first engine row (a cold engine start, a slow first token), nothing under the user's message moves.

Do:
- **From the log.** In `feed()` (`feed.ts:313-357`): when the session is busy, no playbook run is live (`!view.live`), and the newest piece is a user `message` note with no open plain knot after it, return `pending: true`.
  - `feed()` gets the busy flag as a fourth argument. `Chat.tsx:94` passes `busy`.
  - `Feed` draws one `WorkingLine` at the end of the list when `f.pending`. Reuse the component; do not copy it.
  - The `!view.live` gate matters: a message sent during a playbook run would otherwise draw a second working line. `live.browser.test.ts:293` (`log.locator('.sx-working .horse .body')`) then matches two.
- **Before the server answers.** `Composer` takes `onSend?: () => void`, called just before the post (`Composer.tsx:195`, the message path only).
  - `Chat` keeps `sent` (the `lastSeq` at that moment). While no row after that seq has arrived, for at most 10 s, it draws the same pending line, under the same `!run.live` gate.
  - If the post fails, the Composer's notice shows as today, and `sent` clears at the next status.
  - `ponytail:` a 10 s cap, not a request id; enough while one Send is in flight at a time (`sending`, `Composer.tsx:63`).
- **The look**: the existing line, `Horse state="gallop"` with the rotating phrase and the elapsed time, under the user's card. Its `role="status"` text stays `working…`. Motion follows the reduce rule, as `.sx-working` does today.
- Check that the follow-on-growth code (`Chat.tsx:177-182`) scrolls the pending line into view when the log was at the bottom. If not, the ResizeObserver there must also observe it.
- Delete no old path: a running knot still draws its own `WorkingLine`.

Tests (red first):
- `feed.test.ts`:
  - rows `[message user, status running]` with busy give `pending: true`;
  - adding an `engine` text row gives `pending: false` (the knot's own line takes over);
  - with a live run view, `pending: false`.
- `send-indicator.browser.test.ts`, with a fake provider whose first row is held 2 s (as the fake in `live.browser.test.ts` is scripted; if it has no delay, add one in this test's script only):
  - type, press Enter;
  - within 300 ms, `page.getByRole('status').filter({ hasText: 'working' })` is visible, `toBeInViewport()`, and below the last user message (compare `boundingBox().y`);
  - after the reply it is gone.
  - Red today: nothing until the first row.

Browser tests at risk (run only):
- `live.browser.test.ts` (the working line and its motion, `:292-297`, and the one-status checks `:142,411,612`);
- `horse.browser.test.ts`;
- `smoke.browser.test.ts:124`;
- `vibe.browser.test.ts`.

Shots: `sending`, `chat`.

---

## T3. Close that archives, and Delete for a chat (server). About 3.5 h, $6 to $9. Wave 1.
Files:
- server: `store.ts`, `server.ts`;
- app: `api.ts`, `state.ts`, `App.tsx`, `Rail.tsx`, `TitleBar.tsx`;
- tests: `packages/app/test/state.test.ts`, new `packages/server/test/chat-archive.test.ts`, new `packages/server/test/archive.browser.test.ts`.

The playbook delete moved to T10.

### Server
- **Archive.** `sessions` gets `archived_at integer`, added as the other late columns are (`store.ts:289-305`: `pragma table_info`, then `alter table ... add column`; the `hasCol` helper at `:303`).
  - The `close` action (`server.ts:328`) closes the engine as now and sets `archived_at`.
  - A new action `unarchive` clears it.
  - The `message` action clears it before it sends.
  - The session view in `/api/state` (`server.ts:1661`) carries `archived: true` when set.
- **Delete a chat.** `DELETE /api/sessions/:id`, next to the `m` routes (`server.ts:1835`):
  - 409 `Stop the chat first.` while running or waiting;
  - 409 `This chat is part of a parallel run. Use Forget run on the Agents board.` when `listParallel()` names it;
  - else close the engine, and delete in one transaction the rows that belong to the chat: `sessions` and `session_log`, plus any other table whose rows are the chat's own. List them in the report.
  - `drafts.session_id` (`store.ts:267`) is set to null, not deleted, so a folder's pending suggested drafts stay.
  - Then 200 `{ ok: true }`, and the session leaves `sessions` (the map). Scheduled runs that named it keep the id; W44 shows "chat deleted".
- `chat-archive.test.ts` (red first):
  - close sets `archived` in `/api/state`, unarchive clears it, and a message clears it;
  - delete is refused while running, refused for a parallel task, and removes the rows (a fresh `listSessions()` and `readLog` are empty);
  - a draft that named the chat is still listed, with no session id;
  - a database made before the column gets it on open.

### App
- `api.ts`: `archiveChat(id)` (the `close` post), `unarchiveChat(id)`, `deleteChat(id)`.
- `state.ts`:
  - `Sess.archived` comes from the view;
  - `railGroups` leaves archived chats out of `groups` and `waiting`, and returns `archived`, newest first.
  - `state.test.ts` gets these cases.
- `App.tsx`: listen to `CHAT_GONE` (from `appEvents.ts`). Drop the chat with `dropSessions`. If it was selected, select nothing and show the front door, as when no chat is open.
- `Rail.tsx`: under the groups, `<details className="sched"><summary>Archived (n)</summary>…` lists the archived chats, as the Scheduled fold does (`Rail.tsx:57`). Clicking one opens it.
- `TitleBar.tsx`. T3 does not own `Chat.tsx` (T2 does in this wave), so the title bar posts by itself:
  - `Close` (`:33`) becomes `Archive`, enabled unless already archived.
  - It calls `archiveChat(sess.id)`. Then it calls `say('Chat archived.', { calm: true, action: { label: 'Undo', run: () => unarchiveChat(sess.id) } })`, or `say(<message>)` on failure.
  - `onClose` stays in the props as optional and unused, so `Chat.tsx:194` still type-checks. Its confirm no longer runs. T12 deletes the dead prop and the confirm.
  - The swallowed errors, audit 15:
    - `:31` Export's `.catch(() => {})` becomes `say('Could not export the chat: <message>')`;
    - `<BgChip>` (`:19`) gets `onError={(m) => say(m)}`.

Tests: `archive.browser.test.ts`:
- open a chat, More > `Archive`; the row leaves Chats;
- `Archived (1)` opens and lists it;
- the toast's `Undo` brings it back.

Red first: there is no `Archive` menuitem.

Browser tests at risk (run only):
- tests that press More > `Close`: grep `name: 'Close'` in `packages/server/test`. If one exists, report it: the lead gives the edit to T3 if no other wave-1 task owns that file.
- `front-door.browser.test.ts` (no open chat shows the door: archived chats count as closed, as today).

Also grep the CLI for `/close` callers. They now archive; list them in the report.

Shots: `archived`, `chat`.

---

## T4. Panels that collapse. About 2.5 h, $4 to $6. Wave 1.
Files:
- `app.css` (the `.shell` grid rules only), `Activity.tsx`, new `panels.ts`, `shortcuts.ts`;
- `TextTab.tsx` (the `.canvaswrap` block, `:488-497`, only), `playbook.css` (`:60` and `:225` only);
- tests: new `packages/app/test/panels.test.ts`, new `packages/server/test/panels.browser.test.ts`.

Do:
- `panels.ts`:
  - `readPanels()` and `setPanel(name, open)`, with names `side` and `inspector`, kept in localStorage `reins-panels`;
  - each sets `document.documentElement.dataset.side` (or `.inspector`) to `hidden` or removes it;
  - `usePanel(name)` returns `[open, toggle]`;
  - the module applies the stored state when it is first imported, so the page never draws the panel and then hides it.
  - There is no App state: CSS reads the attribute.
- **Side panel**:
  - `app.css`: `[data-side='hidden'] .shell` drops the side column from the grid (`:22`, and the narrow form `:124`). The panel is not drawn (`display: none`), so it leaves the tab order.
  - The rail (`Activity.tsx`) gets an icon button above Settings: `aria-label="Hide side panel"` / `"Show side panel"`, with `aria-expanded`.
  - The side panel also holds the Settings sections and the Playbooks list, so hiding it hides those too. The button's title says so: `Hide side panel (Chats, the playbook list, Settings sections). Ctrl+B`.
  - The key: a `SHORTCUTS` row `side`, Ctrl+B. `useShortcut('side', toggle)` in `Activity.tsx`.
- **Inspector** (the Playbook's right column):
  - It is one of three asides (`TextTab.tsx:489-496`: the selection panel, the `Inspector`, the loose-block panel) inside `.canvaswrap`. A button inside it would hide with it.
  - So put one toggle outside the panel: an icon button in the `.canvaswrap` block, at its top-right corner, `aria-label="Hide inspector"` / `"Show inspector"`, with `aria-expanded`.
  - `playbook.css`:
    - `[data-inspector='hidden'] .canvaswrap > .bpanel { display: none }`, so the grid's `auto` column (`:60`) shrinks to 0;
    - in the stacked layout (`:225`), `[data-inspector='hidden'] .canvaswrap` drops the 220 px row.
- Both states survive a reload.
- `ponytail:` collapse only; drag widths come with W45's layout.

Tests (red first):
- `panels.test.ts`: set, read back, the attribute, and the attribute applied at import from a stored value.
- `panels.browser.test.ts`:
  - press `Hide side panel`; `navigation 'Chats'` is hidden and the main area is wider;
  - Ctrl+B shows it again;
  - reload keeps the state, with no frame showing the panel (check right after `goto`, before any click);
  - on a playbook, `Hide inspector` hides `complementary 'Inspector'` and the canvas is wider; `Show inspector` brings it back.

Browser tests at risk (run only):
- tests that count rail buttons (`navigation 'Views'`): grep `Views` and check counts;
- `settings.browser.test.ts` (T1 owns it this wave);
- `canvas.browser.test.ts` and `smoke.browser.test.ts:213-308` (the canvas grid).

Shots: `side-hidden`, `chat`, `playbook`.

---

## T5. Copy, Retry, Edit and resend, Esc to stop. About 3.5 h, $6 to $9. Wave 2.
Files:
- `rows.tsx` (the `Actions` type), `rows/engine.tsx`, `rows/message.tsx`, `rows/turn_failed.tsx`, `Md.tsx`, `Chat.tsx`;
- `FeedView.tsx` (the `stable.act` lines, `:157-161`, only);
- `chat.css`, new `copy.ts`;
- tests: new `packages/app/test/copy.test.ts`, new `packages/server/test/chat-actions.browser.test.ts`, and `packages/app/test/m3-task-Z-rows.*` only if a golden changes (say why).

Do:
- **Wire the new actions through.** `Actions` (`rows.tsx:13-15`) gets `retry?(seq)`, `resend?(seq)` and `edit?(text)`. `FeedView.tsx:157-161` builds `stable.act` by naming each method, so add the three there in the same form, or the rows never receive them.
- **`copy.ts`**: `copyText(text): Promise<boolean>`.
  - It uses `navigator.clipboard.writeText` when present.
  - Else (a plain http page on another host is not a secure context) it falls back to a hidden textarea and `document.execCommand('copy')`.
  - `CopyButton({ text, name })` adds no live region of its own: the "one status" checks (`live.browser.test.ts:142,411,612`) stay as they are.
  - Its accessible name becomes `Copied` for 1.5 s, and it calls `say('Copied.', { calm: true })`, whose toast sits outside the log. On failure: `say('Could not copy.')`.
- **Where**:
  - each agent reply (the text row, `rows/engine.tsx:81`): `Copy reply`;
  - each fenced code block in `Md.tsx`: `Copy code`;
  - each tool result: `Copy output`, inside the opened bead next to its `pre` (`rows/engine.tsx:40`). That part mounts only once the bead is opened;
  - each user message: `Copy message`.
  Each is a 24 px ghost icon button. It shows on `:hover` and `:focus-within` of its row, so a keyboard user sees it, and it is always in the tab order.
- **Retry** (`rows/turn_failed.tsx`):
  - the row gets `Retry` when `act.retry` is given and the chat is idle;
  - `act.retry` in `Chat.tsx` posts the newest user `message` row before it again, with its text, its media refs and its tags, as Composer sends them (`Composer.tsx:195`).
  - The row's words lose `turn failed:`: `The reply failed: <error>`.
- **Edit and Resend** (`rows/message.tsx`):
  - `Edit` dispatches `EDIT_MESSAGE` with the text (T6's composer fills the box and focuses it);
  - `Resend` posts the same body again.
  - Both appear only on the user's own messages, and are hidden while the chat is busy.
  - Edit does not rewrite history: the edited text is a new message. Say so in the button's title.
- **Esc stops.** In `Chat.tsx`: a window `keydown` listener in the **capture** phase (`addEventListener('keydown', fn, true)`).
  - It acts only when all of these hold:
    1. the key is Escape and the chat is busy;
    2. `tab === 'chat'`;
    3. `e.target` is `#chat-input` (`Composer.tsx:291`), inside the log region (`.sx-feed`), or `document.body`;
    4. the document has no open `[role="dialog"]`, `[role="menu"]`, `[role="listbox"]` or `dialog[open]`;
    5. the composer has no popup open (no `.composer .dd-menu`: the `/` list and `/help` use Escape to close).
  - Then it calls `stopSession(sess, onError)` (`RunLine.tsx:13`).
  - Why capture and a target check: these Escape handlers do not call `preventDefault`, and all are mounted while Chat is:
    - `Rail.tsx:18` (rename box);
    - `Pill.tsx:33`;
    - `TextTab.tsx:417`;
    - `OptionPicker.tsx:41`;
    - `BgChip.tsx:35`.
    Also, React flushes a popup's close in a microtask before a bubble-phase window listener runs, so checking for a dialog after the fact would miss it.
  - The Stop button's title says `Stop (Esc)`.
  - Esc gets no `SHORTCUTS` row: `shortcuts.ts` is T7's in this wave, and Esc is not a global key (it stops only a busy chat). T11 lists it in the shortcut list as a fixed line.

Tests (red first):
- `copy.test.ts`: the fallback path when `navigator.clipboard` is undefined.
- `chat-actions.browser.test.ts` (fake provider, as `live.browser.test.ts`):
  1. Grant `clipboard-read`/`clipboard-write` to the context. Press `Copy reply`, read the clipboard, and see the button named `Copied`.
  2. A seeded `turn_failed`: press `Retry`. A new user message with the same text appears, and a reply follows.
  3. `Resend` the same way.
  4. `Edit` puts the text in `getByRole('textbox', { name: <the composer's name> })`. This needs T6 merged; mark it `.skip` with the reason. The lead removes the skip after the wave-2 merge.
  5. While the fake holds a turn, press Escape with the focus in the box: the chat goes idle (the status bar or `Stop` gone).
  6. With the command bar open, Escape closes the bar and the turn goes on.
  7. While busy, double-click the chat's row to rename it and press Escape in the rename box: the rename closes and the turn goes on.

Browser tests at risk (run only):
- `smoke.browser.test.ts` (reply rows) and `live.browser.test.ts` (T7 owns both in this wave);
- `read-aloud.browser.test.ts` (the speaker beside the new Copy);
- `media` and `question-media` tests.

Shots: `chat`, `failed`.

---

## T6. The composer keeps unsent text per chat, and shows uploads. About 2 h, $3 to $5. Wave 2.
Files: `Composer.tsx`, `chips.css`, new `unsent.ts`, new `packages/app/test/unsent.test.ts`, new `packages/server/test/unsent.browser.test.ts`.

"Draft" already means a suggested playbook in Reins (`chat-draft.browser.test.ts`). So this is "unsent text": in names, files and words.

Do:
- `unsent.ts`: `readUnsent(id)`, `writeUnsent(id, text)` and `clearUnsent(id)`, kept in localStorage under `reins-unsent:<id>`.
  - Writes are debounced 300 ms.
  - The pending write is flushed on `pagehide` **and** when the Composer unmounts. A switch to another chat within 300 ms remounts the Composer (`Chat.tsx:212` `key={sess.id}`) and must not lose text.
  - Empty text removes the key.
  - Keys of chats no longer in the state are pruned at load (`pruneUnsent(ids)`).
  - `ponytail:` text only; chips, media and a template are not kept.
- `Composer.tsx:52`: `useState(() => readUnsent(id))`. Every change writes. `sent()` (`:172`) clears when the box empties.
- Listen to `EDIT_MESSAGE` (T0's `appEvents.ts`): set the text, put the caret at the end, focus the box.
- **Uploads** (audit 23): while `uploading > 0` (`:65,128-129`), each file being stored shows as a chip with its name, a spinner (`aria-busy="true"`) and the name `Uploading <file>`. It becomes the normal chip when stored.
  - `ponytail:` no percent; `uploadMedia` is one fetch.
- `Composer.tsx:269` words (`enforced` / `advised`) are T12's; leave them.

Tests (red first):
- `unsent.test.ts`: write, read, clear, prune, and a pending write flushed by the unmount flush.
- `unsent.browser.test.ts`:
  1. Type in chat A, open chat B at once (under 300 ms), type there, go back to A: A's text is there, and B's on return.
  2. Reload: both are kept.
  3. Send in A: A's box is empty after a reload.

Browser tests at risk (run only):
- `palette.browser.test.ts`;
- `start-panel.browser.test.ts` (the template chip);
- `voice-input.browser.test.ts` (text lands in the box);
- the media upload tests.

Shots: `chat-empty`, `palette`.

---

## T7. Open-chat tabs and the owner's keys. About 4 h, $7 to $10. Wave 2.
Files:
- `App.tsx`, `shortcuts.ts`, new `tabs.ts`, new `ChatTabs.tsx`, new `tabs.css`;
- `desktop/main.mjs` (the smoke block, and one `before-input-event` handler);
- tests: `shortcuts.test.ts`, new `packages/app/test/tabs.test.ts`, new `packages/server/test/tabs.browser.test.ts`;
- existing test lines it must edit (below): `background-chip.browser.test.ts:57`, `canvas.browser.test.ts:472,540`, `horse.browser.test.ts:67`, `live.browser.test.ts:109,132`, `smoke.browser.test.ts:224,565`, `vibe.browser.test.ts:95`.

Do:
- **`tabs.ts`**, pure:
  - `open(list, id)` adds the id after the current tab, or keeps it where it is if it is already open;
  - `close(list, id)` returns the list and the tab to show next (the right neighbour, else the left);
  - `next(list, id, step)` wraps around;
  - `nth(list, n)`: 1 to 8 by place, 9 is the last;
  - `prune(list, ids)`.
  - The list is kept in localStorage `reins-tabs`.
- **App**:
  - `select(id)` (`App.tsx:271`) also opens a tab;
  - closing the selected tab selects the next one, or nothing (front door);
  - `CHAT_GONE` and archive remove the tab (prune on each state change).
- **Where the strip goes.** `.shell` places its children by order in its grid (`app.css:22`), and `Chat.tsx` is T5's in this wave.
  - So in App's `sess ? <Chat …/>` branch only, wrap the two in `<div className="chatcol"><ChatTabs …/><Chat …/></div>`. `tabs.css` makes `.chatcol` one grid cell (a flex column, `min-width: 0`, `min-height: 0`) and lets `main.chat` take the rest.
  - The strip shows only in the Chat view. So Memory, Schedule, Agents and Settings keep no tablist: `memory-page.browser.test.ts:124,125,248` keep their meaning, run only.
  - The strip takes about 32 px from the log. Run `live.browser.test.ts:259-279` (overflow and scroll); never loosen them.
- **`ChatTabs.tsx`**:
  - `<div role="tablist" aria-label="Open chats">`, one `role="tab"` per chat, named by its title, `aria-selected` on the selected one;
  - each tab has the status dot (the Rail's `dot` classes) and a close button `aria-label="Close tab <title>"`;
  - a middle click closes;
  - arrow keys move between tabs, as a tablist does.
  - Colours are the pairs T0 checked (`--t1` and `--t2` on `--bg`).
  - A tab is a place to switch to, not a document: the `Chat` below stays one, keyed by the selected id as today. Its unsent text survives through T6.
- **Keys** (`SHORTCUTS` rows, with the hints of choice 1; the Alt forms match on `e.code`):

  | id | Desktop | Browser | What |
  | --- | --- | --- | --- |
  | `new` | Ctrl+T | Alt+T | New chat in this chat's folder (`start(sess.cwd)`); with no chat open, the folder window (`newSession`) |
  | `tab-next` | Ctrl+Tab | Alt+] | Next tab |
  | `tab-prev` | Ctrl+Shift+Tab | Alt+[ | Previous tab |
  | `tab-1`..`tab-9` | Ctrl+1..9 | Alt+1..9 | A given tab (9 is the last) |
  | `focus-box` | Ctrl+L | Alt+L | Focus the message box (audit 5) |

  - `ponytail:` Linux Chrome uses Alt+1..9 for its own tabs, and Firefox may open its Tools menu on Alt+T. The desktop app is the full answer there.
  - Ctrl+O and Ctrl+K stay. The New chat button's title says the key in the right form.
- **Electron** (`desktop/main.mjs`):
  - `main.mjs` sets no menu, so Electron's default menu applies (hidden by `autoHideMenuBar`, `:94`, but its accelerators stay). It binds none of the tab keys, so the page gets them.
  - It does bind Ctrl+W to close the window, which hides Reins to the tray. With tabs, Ctrl+W is a likely press. In `start()` add:
    ```
    win.webContents.on('before-input-event', (e, i) => { if (i.type === 'keyDown' && (i.control || i.meta) && !i.alt && !i.shift && i.key.toLowerCase() === 'w') e.preventDefault(); });
    ```
    Ctrl+W then does nothing. Binding it to close a tab is W49's app menu.
  - Prove the keys in the smoke run (`main.mjs:107-130`):
    - after the UI renders, `win.webContents.sendInputEvent` Ctrl+K (keyDown, keyUp);
    - check `document.querySelector('[role="dialog"][aria-label="Command bar"]')`;
    - send Escape;
    - print `SMOKE FAIL: keys` if the bar did not open.
    Ctrl+K and the tab keys go through the same `useShortcut` path.
  - The lead runs `npm run pack; npm run smoke` in `desktop/`. A builder does not: it is minutes of packing.
  - Then the lead, in the real app, presses Ctrl+T, Ctrl+Tab and Ctrl+2 once, and checks that Ctrl+W leaves the window open.
- **Existing tab queries.** The default chat title is `New chat` (`state.ts:159`), and Playwright's name match is a case-insensitive substring by default. So `getByRole('tab', { name: 'Chat' })` also finds a chat tab. Edit each line, keeping its check:
  - `background-chip:57`, `canvas:472,540`, `horse:67`, `smoke:565`, `vibe:95`: add `exact: true`;
  - `live:109`: the same, inside its `tab()` helper;
  - `live:132` (`locator('[role="tab"][aria-selected="true"]', { hasText: 'Chat' })`): scope to `header.titlebar`;
  - `smoke:224` (`getByRole('tab').allInnerTexts()` equals `['Chat','Playbook','Visual','Code']`): leave out the tabs inside `tablist 'Open chats'`. It is still the same four.

Tests (red first):
- `tabs.test.ts`: open order, close picks the neighbour, next wraps, `nth(9)` is the last, prune.
- `shortcuts.test.ts`:
  - each row matches its event;
  - the desktop and browser forms give the same id;
  - an Alt row matches by `code` when `key` is a layout's other character (`Alt+T` with `key: '†'`, `code: 'KeyT'`).
- `tabs.browser.test.ts`:
  1. Open chats A, B and C from Chats; `tablist 'Open chats'` has three tabs in that order.
  2. Alt+] (the browser form; Playwright can send Ctrl+Tab to the page, but a real browser never does) goes to the next one.
  3. Alt+1 goes to the first, Alt+9 to the last.
  4. `Close tab <title>` closes and selects the neighbour.
  5. Alt+T opens a new chat in the same folder, with no folder window (the pick-folder route is never called: count requests).
  6. Reload keeps the tabs.
  7. Dispatch `Control+Tab` too, and expect the same as Alt+], so the desktop form is covered.
  8. Open Memory: there is no `tablist 'Open chats'`.

Shots: `tabs`, `chat`.

---

## T8. The Mods page in five groups. About 2.5 h, $4 to $6. Wave 2.
Files:
- server: `server/src/mods/kinds.ts`, `server/src/mods/types.ts` (`ModKind`, `:567`), `server/src/mods/actions.ts`;
- app: `app/src/store.ts`, `ModStore.tsx`, `modstore.css`;
- tests: `app/test/store.test.ts`, new `server/test/kind-groups.test.ts`, and the Mods-page lines of `settings.browser.test.ts` (`:278-350`), `firstrun.browser.test.ts` (`:201-296`), `p29c.browser.test.ts` (`:70-108`), `mcp.browser.test.ts` (`:59-108`) and `skill-ui.browser.test.ts`.

Do (choice 5: five groups, nothing hidden):
- `ModKind` gets a **required** `group: 'models' | 'tools' | 'skills' | 'playbooks' | 'reins'`. It is required so that `tsc` refuses a new kind that picks none.
- Set it in each `registerKind` (`kinds.ts`). The table below covers the 25 kinds registered there at 7a51090 and the `skill` row `listMods` adds (`actions.ts:589`), checked against the kinds in `packages/server/src/mods/*/mod.json`.

  | Group (label) | Kinds |
  | --- | --- |
  | `models` (Models) | `provider`, `protocol` |
  | `tools` (Tools) | `tool`, `mcp-source`, `search`, `media`, `channel`, `delivery`, `command`, and **`mcp-server`** and **`hook`** |
  | `skills` (Skills) | `skill-source`, `guidance`, `agent-style`, `vibe`, and the **`skill`** row |
  | `playbooks` (Playbooks) | `template`, `block`, `condition`, `check`, `card`, `goal` |
  | `reins` (Reins itself) | `memory`, `scheduler`, `roles`, `runner` |

  - The owner named all but three kinds. **`mcp-server`** goes to Tools, beside `mcp-source`. **`hook`** goes to Tools: a command run on an event, like a tool. The **`skill`** row goes to Skills.
  - A kind added after 7a51090 must be placed by the builder and named in the report.
- `listMods` sends `group` on each kind (`actions.ts:589`, the `kinds` list).
- **`store.ts`**:
  - `GROUPS = [{ id: 'models', label: 'Models' }, { id: 'tools', label: 'Tools' }, { id: 'skills', label: 'Skills' }, { id: 'playbooks', label: 'Playbooks' }, { id: 'reins', label: 'Reins itself' }]`, in that order;
  - the group labels are the app's words; the server says only which group a kind is in;
  - `kindNav` (`:67`) becomes the group list, with a count per group, and leaves out a group with no mod in the current tab;
  - `grouped` (`:73`) returns, for the picked group, its kinds' sections in the server's kind order, each headed by the kind's label (`.mlist .sec`, as today).
- **`ModStore.tsx`**:
  - the left column lists the five groups; the page opens on the first group that has mods, as it opens on the first kind today;
  - search looks across all groups, as now;
  - every row keeps the actions it has today: `Add` on Browse; in the detail pane `Remove`, and the provider pane's `Customize`, `Edit`, `Export`, `Re-install` and `Trust` where they show now (`ModStore.tsx:58,99-100`). Nothing is hidden or made read-only, and no action is added;
  - `Add MCP server` (`:173`) shows in the Tools group;
  - the Welcome (providers only) is unchanged.
- There is no switch, no `reins-parts` key, and no "built-in" wording.
- No kind id is named in the app.

Tests (red first):
- `kind-groups.test.ts`:
  - `GET /api/mods` `kinds` carry `group` as in the table;
  - every kind has one of the five groups.
- `store.test.ts`:
  - the five groups in order, with counts;
  - a group with no mods in the tab is left out;
  - a group's kind sections come in the server's kind order;
  - a search hit shows across groups.
- In the five owned browser tests, a click on a left-column kind label becomes a click on its group, keeping what it checks. For example:
  - `mcp.browser.test.ts:98`: `button /^MCP servers/` -> `button /^Tools/`, then the `MCP servers` section;
  - `p29c.browser.test.ts:71`: Protocols -> `Models`, then the `Protocols` section.

Shots: `marketplace`, `mods-groups`, `settings-mods`.
---

## T9. Right-click menus: the menu, chats, tabs, the page. About 3 h, $5 to $7. Wave 3.
Files:
- `ContextMenu.tsx`, `CanvasView.tsx` (its one call, `:472`);
- `playbook.css` (the `.sx-menu` rules, `:141-146`; `menu.css` is the add menu's sheet, `AddMenu.tsx:6`);
- `main.tsx`, `Rail.tsx`, `ChatTabs.tsx`;
- new `packages/server/test/menus.browser.test.ts`.

Do:
- **One menu.** `ContextMenu.tsx` today takes canvas `ActName` items. Generalise it:
  - items are `{ label, run, hint?, danger?, disabled? } | '-'`;
  - `CanvasView.tsx:472`'s call maps its `Item[]` with `run: () => act[a]?.(…)` as it does through `onRun` today, so the canvas menu is unchanged;
  - add a `confirm` item, `{ label, confirm: { words, yes, run } }`. Pressing it replaces the menu's items with the words, the `yes` button (`danger`) and `Keep`, focused on `Keep`. This is the Providers' inline confirm pattern (`Providers.tsx:248`).
  - `role="menu"` and `menuitem` stay.
  - It is positioned with `putInside` as today, and fixed to the page when it is not on the canvas.
  - Opened from the keyboard (Shift+F10 or the menu key), the event's `clientX/Y` are 0. Place the menu at the target row's `getBoundingClientRect()` (bottom-left) instead.
  - Style it in `playbook.css`'s `.sx-menu` rules. Add a `.sx-menu.page` variant for `position: fixed` and the confirm's words.
- **The page** (`main.tsx`): one `contextmenu` listener on `document`. It calls `preventDefault` unless:
  - the target is in an `input`, a `textarea` or a `[contenteditable]`;
  - the target is in an `a[href]` or an `img` (Copy link and Save image stay);
  - or the selection is not empty (the native menu's Copy is what the user wants there).
  So the browser's menu never shows over the app's own surfaces, and a right-click with no menu of ours does nothing.
- **Chats** (`Rail.tsx`): `onContextMenu` on each chat row. Shift+F10 and the menu key fire the same event on the focused row. The items:
  - `Rename`;
  - `Archive`, or `Unarchive` in the fold;
  - `-`;
  - `Delete…`, confirming with `Delete "<title>"? Its messages are removed for good.` and `Delete`.
  - After a delete, dispatch `CHAT_GONE`, and move the focus to the next row (else the previous, else the New chat button), never to `body`.
  - A refusal (409) shows the server's words with `say`.
- **Tabs** (`ChatTabs.tsx`): `Close tab`, `Close other tabs`, `-`, `Archive`, `Delete…` (the same confirm).
- No "Open in new tab": every `select()` (`App.tsx:271`) already opens a tab, so the item would do what a click does.
- Keyboard and screen reader: the menu takes the focus, arrows move, Escape closes and returns the focus to the row (as today).

Tests (red first), `menus.browser.test.ts`:
1. Right-click chat A's row: `getByRole('menu')` shows `Rename`, `Archive` and `Delete…`.
2. `Delete…` then `Delete`: the row is gone and stays gone after a reload, and the focus is on the next row.
3. Delete on a running chat: the toast says `Stop the chat first.`.
4. Shift+F10 on a focused row opens the same menu, next to that row (not at the page's corner).
5. A right-click on the chat's empty log area: `page.evaluate` shows the `contextmenu` event was default-prevented, and no menu shows.
6. A right-click in the message box, and on a link in a reply, is not prevented.
7. The canvas menu: `canvas.browser.test.ts:199` still passes. Run it.

Browser tests at risk (run only): `canvas.browser.test.ts` (the canvas menu), `skill-ui.browser.test.ts:145-160`.

Shots: `menu-chat`, `tabs`, `playbook` (canvas menu open; add the action to your harness copy).

---

## T10. Menus and Delete for playbooks, Schedule and the Agents board. About 3 h, $5 to $7. Wave 4.
Files:
- app: `TextTab.tsx` (the playbook list, `:411-439`), `SchedulePage.tsx`, `AgentBoard.tsx`, `api.ts`;
- server: `server.ts`, `workflow-files.ts`;
- tests: `packages/app/test/schedule-page.test.ts`, new `packages/server/test/playbook-delete.test.ts`, new `packages/server/test/list-menus.browser.test.ts`.

### Delete a playbook (moved from T3)
- The function `deleteWorkflow(cwd, dir, p, skills)` goes in `workflow-files.ts`, beside `writeWorkflow` (`:80`):
  - the same path checks as `readWorkflow` (`:71`), so it stays inside the folder or the user's playbooks;
  - 404 when the file is gone;
  - 409 for a skill's playbook.
  - No trash (choice 4); the confirm names the playbook and says it cannot be undone.
- The route `DELETE /api/sessions/:id/workflow?path=` goes in `server.ts`, next to the GET and PUT `workflow` routes (`:1908-1918`).
- `api.ts`: `deletePlaybook(id, path)`.
- `playbook-delete.test.ts` (red first):
  - the file is removed;
  - `../x` is refused, an absolute path outside is refused, and a skill's playbook is refused;
  - a missing file gives 404.

### The menus
Use T9's `ContextMenu`, with the same confirm pattern. Every removable item and its menu:

| List | Items |
| --- | --- |
| Playbooks (`TextTab.tsx:428-434`) | `Open`; `Run` (when the chat is idle); `-`; `Delete…`: `Delete the playbook "<name>"? Its file <file> is removed from the folder. This cannot be undone.` -> `deletePlaybook`. After it, the list reloads, and an open editor on that file goes back to the list. A skill's playbook has no Delete. |
| Schedule jobs | `Run now`; `Pause` or `Resume`; `Edit`; `-`; `Delete…` (the existing `remove`, `SchedulePage.tsx:52`) |
| Agents board rows | `Open chat`; `Stop` (when busy); `Archive`; `Delete…` (as T9) |
| Agents board parallel runs | `Forget run…` (`POST /api/parallel/:id/forget`, which exists) |

Also in `SchedulePage.tsx`:
- the row's `Remove` button (`:80`) stays, so a mouse-only user sees it;
- audit 15: `:163`'s `.catch(() => {})` shows `Could not read the delivery list: <message>` under the field.

Already covered elsewhere, so not here: mods (Remove on the Mods page), providers (More > Remove), suggested drafts (`Discard`), learned rules (`Undo`), skill saves (`Undo`). Memory notes have no remove route today (W47, with the memory settings).

Tests (red first), `list-menus.browser.test.ts`:
- right-click a playbook > `Delete…` > `Delete`: it leaves the list, and the file is gone on disk;
- right-click a job > `Delete…` > `Delete`: it leaves Schedule;
- a board row's menu has `Open chat` and `Archive`.

Browser tests at risk (run only): `agents.browser.test.ts`, the schedule tests, `smoke.browser.test.ts` (the playbook list).

Shots: `playbook`, `schedule`, `agents`.

---

## T11. The full command bar, the shortcut list, errors shown. About 2 h, $3 to $5. Wave 4.
Files: `App.tsx`, `commandBar.ts`, `CommandBox.tsx`, `shortcuts.ts` (the `help` row), new `Shortcuts.tsx`, `JobPrompt.tsx`, `packages/app/test/commandBar.test.ts`, `packages/server/test/palette.browser.test.ts`, new `packages/server/test/command-bar.browser.test.ts`.

Do (audit 6):
- `appCommands(ctx)` adds the following. What does not apply is left out, as today.

  | Group | Commands |
  | --- | --- |
  | Actions | `New chat` (Ctrl+T); `New chat in another folder` (Ctrl+O); `Stop` (busy; Esc); `Rename`; `Archive`; `Export`; `Compress context` (disabled words as the title bar's) |
  | Views | `Chats`, `Playbooks`, `Agents`, `Memory`, `Schedule`, `Mods` |
  | Settings | one line per section: `Settings: Providers`, `Settings: Roles`, ... from `SECTIONS` |
  | Panels | `Hide side panel` / `Show side panel` (Ctrl+B) |
  | Tabs | `Close tab`, `Next tab`, `Previous tab` |
  | Help | `Keyboard shortcuts` |
  | Chats, Playbooks, Steps | as today |

  - There is no Delete, "Retry the last message" or "Copy the last reply". They would copy Chat's and the Rail's logic into App. Delete is in the chat's right-click menu, and Retry and Copy are on the rows.
- Each line's `hint` is its key from `hintOf` (T0), in the desktop or browser form.
- `CommandBox.tsx:26`'s placeholder: `Search chats, playbooks, steps and actions`.
- **`Shortcuts.tsx`**: a `dialog` named `Keyboard shortcuts`. It lists every `SHORTCUTS` row in the current form, plus fixed lines for Esc (stop), Enter and Shift+Enter (send, new line), and the Playbook's keys from `keys.ts`.
  - It opens from the command bar and from `?` when focus is not in a field (a `SHORTCUTS` row `help`).
- **Errors** (audit 15):
  - `App.tsx:389`: the command bar's playbook read shows `Could not read the playbooks: <message>` as its one line;
  - `App.tsx:78-80`: `readKinds` failing says `Could not read the blocks: <message>` once;
  - `JobPrompt.tsx:30`: a failed answer says `Could not answer: <message>` with `say`.

Tests (red first):
- `commandBar.test.ts`: the new groups appear for a busy chat, an idle chat and no chat.
- `command-bar.browser.test.ts`:
  - Ctrl+K, type `sched`, Enter: Schedule shows;
  - `Settings: Roles` opens that section;
  - `Keyboard shortcuts` opens the dialog, which lists `New chat` with its key;
  - a failing playbook read (stop the route with `page.route` returning 500) shows the words.
- `palette.browser.test.ts`: the placeholder, if it reads it.

Shots: `palette` (the command bar open; add the action).

---

## T12. Plain words and Saved everywhere. About 3 h, $5 to $8. Wave 5.
Files:
- app: each file in the table, plus `settings/mods.tsx`, `settings/providers.tsx`, `LearnedList.tsx`, `ModStore.tsx` (strings only), `Activity.tsx` (strings only), `Chat.tsx`, `TitleBar.tsx`, `CommandBox.tsx` (if a word is left);
- server strings: `packages/server/src/mcp/pool.ts:238`, `packages/server/src/mods/commands-core/mod.json:22`;
- tests: `packages/app/test/plainWords.test.ts`, `packages/server/test/plain-words.browser.test.ts`, and each test that reads a changed word. Found at 7a51090:
  - `firstrun.browser.test.ts:279-280`;
  - `mcp.browser.test.ts:59`;
  - `palette.browser.test.ts:97,99`;
  - `app/test/w5Settings.test.ts:84`;
  - `app/test/palette.test.ts:8`;
  - `server/test/palette.test.ts:11`;
  - `server/test/discord-interactions.test.ts:33`;
  - `server/test/mcp-pool.test.ts:149`.

**Words** (audit 21 and choice 2):

| Where | Now | Becomes |
| --- | --- | --- |
| `rows/engine.tsx:16` | `card delivered (channel)` | `Your note reached the agent` (`now`: `while it worked`; `next-turn`: `at the next reply`) |
| `rows/engine.tsx:36` | raw `Bash`, `Grep`, `Glob` in bold beside `e.plain` | when `e.plain` is a string, show only `e.plain`, with the tool name in the summary's `title`; else the tool name as today |
| `rows/engine.tsx:111` | `engine <type>` plus JSON | `Something the agent did that Reins cannot show yet`, JSON behind `details` |
| `rows/closed.tsx:2` | `session closed; the next message starts the engine again` | `Chat archived. A new message opens it again.` |
| `ParallelGroup.tsx:56,80` | `auto-approve: fence`, `Answer the card` | `Approves edits inside the folder`, `Answer the question` |
| `Composer.tsx:269` | `enforced` / `advised` | `always` / `suggested` |
| `RestoreSettings.tsx:79` | `like mcp:mcp__ledger__balance` | `like a tool's full name, for example mcp:server__tool` |
| `RestoreSettings.tsx:17` | `Most files in a folder` | `Most files kept per folder` (check the setting's meaning first) |
| `TitleBar.tsx`, `MemoryPage.tsx:326`, `ParallelStart.tsx:170`, `Rail.tsx:18` and every other on-screen "session" | session | chat |
| `Chat.tsx:194` and `TitleBar.tsx` props | the `Close this session?` confirm and the `onClose` prop T3 left unused | both removed: Archive is undoable and posts from the title bar (T3) |
| `Activity.tsx:28` | `aria-label="Marketplace"`, title `Marketplace: add and remove mods` (its visible word is already `Mods`) | `aria-label="Mods"`, title `Mods: add, change and remove mods`. The name now matches the visible word. |
| `ModStore.tsx:221` | dialog title `'Marketplace'` | `'Mods'` |
| `settings/mods.tsx:18` | `The Marketplace: every part Reins runs on, ...` | `Every part Reins runs on, and any you added. ...` The section stays `Mods`. |
| `mcp/pool.ts:238` | `Add it in the Marketplace.` | `Add it in Mods.` |
| `commands-core/mod.json:22` | `"line": "Open the Marketplace"` | `"line": "Open Mods"`. The `open: 'marketplace'` id stays. |
| on-screen "Marketplace", "add-on" or "add-ons" elsewhere | Marketplace, add-on | Mods, mod |

T12 greps for the rest:
```
git grep -n -i -E "['\">][^'\"<]*\b(sessions?|marketplace|add-ons?)\b" -- packages/app/src packages/server/src
```
Change only text a user reads (JSX text, `title`, `aria-label`, `placeholder`, toast words). Route paths, ids and code stay.

**Saved** (audit 19): Fallback and goal (`settings/providers.tsx:49-52`) and Learning (`LearnedList.tsx:60-64`) use `useSaved` and `mark()` as Safety does (`RestoreSettings.tsx:112,118`), showing `Saved.`.

**The guard** (`plainWords.test.ts`, red first):
- Built on the TypeScript compiler API (`typescript` is already a dev dependency through `tsc`), not a regex. A template string like `` `${n} sessions` `` slips past a regex.
- For every `packages/app/src/**/*.tsx`, take:
  - each `JsxText`;
  - string literals and template parts that are a JSX child (`{'...'}`, `` {`...`} ``);
  - the values (string literal or template) of the `title`, `aria-label`, `placeholder` and `label` attributes;
  - the first argument of `say(...)`.
- None may hold `\bsessions?\b`, `\bmarketplace\b`, `\badd-ons?\b`, `\bengine\b` or `\bfence\b`, case-insensitive. ("Mod" is the chosen word, so it is allowed. "Card" is not checked: whether it means a steer note cannot be told by a machine.)
- The test keeps an exact-text allow list, each with a reason. Expect at most 5 entries, for example a provider's own product name.

Test edits: each test reading a changed string, each as `old -> new`. For example `dialog { name: 'Marketplace' }` -> `{ name: 'Mods' }`, the same dialog. `settings.browser.test.ts:26` `SECTION_LABELS` keeps `'Mods'`.
- A page-wide `getByRole('button', { name: 'Mods' })` may now match both the rail button and the Settings section button. `firstrun.browser.test.ts:279` is scoped to `views` already. Scope any other such query, keeping its check.

Shots: all screens, both themes, into `E:/bench/w42-shots/T12/after/`. The lead compares them with T0's `before`.

---

## Risks the lead should watch
- **`App.tsx` churn.** It is touched in four waves (T0, T3, T7, T11). T0's seams keep each later edit small. Watch for a builder putting a feature's state in `App.tsx` when its own file could hold it.
- **Keys in a real browser.** Playwright can deliver Ctrl+Tab to a page, but Chrome never does, so a green test there proves nothing for the Ctrl form. T7 tests the Alt forms as the browser path. The desktop smoke (Ctrl+K) and the lead's manual presses prove the Ctrl forms and Ctrl+W in Electron.
  - Unverified: how the hidden default menu handles Ctrl+W in Electron 45, and Firefox's Alt+T. The lead's manual check covers the first; the second is the ponytail note.
- **Esc to stop.** T5 checks in the capture phase, by target and by the open roles, because five Escape handlers do not call `preventDefault`. A new control that uses Escape inside the log region or on `body` would also stop a run. T5's steps 6 and 7 cover the command bar and the rename box. The lead also tries BgChip's popup by hand.
  - Unverified: React's microtask flush order. The capture design does not depend on it.
- **Delete is permanent.**
  - Chats: refused while busy or in a parallel run. The confirm names the chat. Suggested drafts keep their folder; their chat link is cleared.
  - Playbooks: no trash, confirmed by the owner (choice 4). The confirm names the playbook and says it cannot be undone. Playbook files are often untracked by git, so the confirm is the only guard.
- **Archive changes `close`.** Every caller of the `close` action (`cli/` included) now archives. T3 lists the callers; the CLI's words may need a line.
- **Mods groups.**
  - A test that clicks a kind in the left column breaks; T8 owns those edits.
  - `group` is required, so a kind added later fails `tsc` until it picks a group.
  - The five groups follow today's kinds. W43 "Fewer kinds" merges kinds, and T8's table shrinks with it.
- **The send indicator's 10 s cap.** If the server takes longer than 10 s to log the message row (a cold start on a slow disk), the pending line drops until the row comes. Raise the cap rather than adding a request id.
- **Log height.** The tab strip takes about 32 px. `live.browser.test.ts:259-279` depends on overflow only, with room to spare. T7 runs it.
- **Light theme.** The selected tab on `--bg` and the toast's button on `--pop` are new pairs. T0's contrast cases guard them; check them by eye in T7's and T3's light shots.
- **Settings height.** Roles' one-screen check now really measures it (T1). Tighten gaps; never loosen the test.
- **Unsent text and Edit.** Edit replaces the box's text without asking (choice 6, confirmed), so unsent text in the box is lost.

---

## Not applied from the review
- **Raw px spacing on the grid** (the token test lets `12px` through). W41's rule allows grid values, and every sheet uses them. Failing them would mark every existing file. The rule line above asks builders for `--s*` where one fits.
- **A trash for deleted playbooks, and `memory`'s group.** The owner has since answered both. There is no trash (choice 4). `memory` moves to "Reins itself" (choice 5, v3).
- **The brief's leftover W41 checks** (Activity.tsx:24, drive.test.ts:102, tokens first). The review found they do not apply to this plan; nothing to change.

## Changes from v1
- **Rules**:
  - "at risk" tests are run-only;
  - every test file has one owner per wave;
  - the token-test notes.
- **T0**:
  - `say` with a calm tone (`.toast.calm`), an action button, and a timer paused on hover or focus;
  - `matchShortcut` (not `matchKey`), with Alt forms on `e.code`;
  - the token test catches every named colour and checks the new contrast pairs;
  - the `settings-roles` screen. Now $4 to $6.
- **T1**:
  - owns `settings.browser.test.ts` and waits for the Roles rows before measuring;
  - one dropdown per unset row;
  - checks that only enabled roles mods count;
  - `rolesOf` is at `roles.ts:9`.
- **T2**:
  - `pending` is gated on `!run.live`, so a playbook run never draws two working lines;
  - the test uses `toBeInViewport`;
  - checks the follow-on scroll.
- **T3**:
  - Archive posts from `TitleBar.tsx` with Undo, and `onClose` is left optional for T12 to delete;
  - the playbook delete moved to T10;
  - the migration pattern is at `store.ts:289-305`;
  - `drafts.session_id` is nulled, not deleted.
  - Re-sized to $6 to $9.
- **T4**:
  - the inspector toggle sits outside the panel, in the `.canvaswrap` block, with CSS in `playbook.css:60,225`;
  - `inspector.css` and `Inspector.tsx` are dropped, and `TextTab.tsx` and `playbook.css` are added;
  - the stored state is applied at import;
  - the button's title says what hiding the side hides.
  - $4 to $6.
- **T5**:
  - owns `FeedView.tsx`'s `stable.act` lines;
  - Esc listens in the capture phase with a target check, and has a test for the rename box;
  - Copy has no per-button status (its name becomes `Copied`, plus a calm `say`), and shows on `:focus-within`;
  - the tool output button sits inside the opened bead (`engine.tsx:40`).
  - $6 to $9.
- **T6**: flushes on unmount too.
- **T7**:
  - the strip shows in the Chat view only, in a `.chatcol` wrapper made in `App.tsx`;
  - owns and edits the nine `tab` query lines;
  - Alt keys match on `e.code`;
  - Ctrl+W is blocked in Electron with `before-input-event`;
  - the memory-page tablist counts keep their meaning.
  - $7 to $10.
- **T8**:
  - owns the five Marketplace browser tests by name;
  - the group labels are the app's words (the sentence saying they were the server's is gone).
- **T9**:
  - the styles are `playbook.css` `.sx-menu`, not `menu.css`;
  - the CanvasView call is at `:472`;
  - "Open in new tab" is cut;
  - the native menu stays on links and images;
  - a keyboard-opened menu is placed by the row;
  - the focus moves to the next row after a delete.
- **T10**:
  - takes the playbook delete (function, route, test, `api.ts`);
  - "Open in new tab" is cut.
  - $5 to $7.
- **T11**:
  - Delete, "Retry the last message" and "Copy the last reply" are cut.
  - $3 to $5.
- **T12**:
  - removes `onClose` and the confirm;
  - shows `e.plain` for tools;
  - the guard is built on the TypeScript AST;
  - the `card` rule is dropped.
- **Cost**: re-sized, about $70 to $105 in all.

## Changes in v3 (the owner's answers)
- **Choices** are renumbered as the owner answered them: the browser keys sit under choice 1, and choice 6 is Edit.
- **Words (choice 2).**
  - The place is **Mods**: the rail button, the dialog title and the Settings section. One item is **a mod**. "Marketplace" and "add-on" leave the screen.
  - T12's table, grep and guard follow this. The guard bans `marketplace` and `add-on`, and allows `mod`.
  - T12 gains the two server strings (`mcp/pool.ts:238`, `commands-core/mod.json:22`) and the tests that read "Marketplace".
  - T11's Views line says `Mods`. The harness screen `marketplace-groups` becomes `mods-groups`.
- **Groups (choice 5).** T8 now draws five groups with nothing hidden:
  - Models, Tools, Skills, Playbooks, Reins itself;
  - `group` is required on every kind;
  - the three kinds the owner did not name are placed: `mcp-server` and `hook` in Tools, and the `skill` row in Skills;
  - the switch, `reins-parts`, "Built-in parts" and their tests are gone;
  - every mod keeps its Add, Remove, Customize and Edit actions.
- **Playbook delete (choice 4).** The confirm names the playbook. There is no trash; the trash note left Risks.
- **Edit (choice 6).** Edit replaces unsent text without asking; the optional guard is gone.
- **Milestone numbers.** "Fewer kinds" is the new W43, so later milestones moved up by one: W44 run center, W45 split layout, W47 memory notes, W49 app menu.

---

## Waves and cost

```
Wave 0  T0   Seams, toast tones, token test gaps, harness            $4 to $6
Wave 1  T1   Roles shows its controls (server list + real tests)     $3 to $5
        T2   Indicator at once after Send                            $4 to $6
        T3   Close archives; Delete a chat (server + title bar)      $6 to $9
        T4   Panels collapse (side panel, inspector, Ctrl+B)         $4 to $6
Wave 2  T5   Copy, Retry, Edit and Resend, Esc to stop               $6 to $9
        T6   Unsent text per chat, upload chips                      $3 to $5
        T7   Open-chat tabs, keys, Electron Ctrl+W and smoke         $7 to $10
        T8   Mods page in five groups (server group per kind)        $4 to $6
Wave 3  T9   Right-click menus: menu, chats, tabs, page              $5 to $7
Wave 4  T10  Menus + Delete: playbooks (server too), Schedule, Agents $5 to $7
        T11  Full command bar, shortcut list, errors shown           $3 to $5
Wave 5  T12  Plain words sweep + Saved everywhere                    $5 to $8
```

Thirteen builder sessions: **$59 to $89**. Two review-and-fix rounds: about $11 to $16. That makes about **$70 to $105** in all.
