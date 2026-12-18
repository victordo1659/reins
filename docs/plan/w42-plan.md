# W42 "everyday fixes": implementation plan

Inputs:
- `docs/plan/w42-plan-brief.md` (the owner's list, his shortcuts, the Roles bug);
- `docs/plan/w42-roadmap.md` (every item and its milestone);
- the audit `E:/bench/w42-audit-out/final.txt`;
- `docs/plan/w41-plan.md`, whose rules this plan keeps.

Base: main after feat/w41-look is merged. Line numbers below are at feat/w41-look 7a51090. A builder checks each one before editing, because the merge may move them.

## The owner's choices, made here (change them before wave 0 if you disagree)
1. **Ctrl+T** opens a new chat in the open chat's folder, with no folder window. With no chat open it asks for the folder. **Ctrl+O** stays "new chat in another folder".
2. **Plain browser keys.** The browser keeps Ctrl+T, Ctrl+Tab and Ctrl+1..9 for itself, so there the same actions are:
   - Alt+T (new chat);
   - Alt+] and Alt+[ (next and previous tab);
   - Alt+1..9 (a given tab).
   Both forms are bound everywhere. The hints show the Ctrl form in the desktop app (`isDesktop`, `notify.ts`) and the Alt form in a browser.
3. **One word per thing**:
   - **chat** (never "session");
   - **Marketplace** for the place, **add-on** for one thing in it (never "mod" on screen);
   - **reply** and **message** as today.
   Settings > Mods becomes Settings > Marketplace.
4. **Close is Archive.**
   - "Close" in the title bar's More becomes **Archive**. It stops the chat's engine as today and hides the chat under an "Archived (n)" fold in Chats.
   - A new message, or **Unarchive**, brings it back.
   - **Delete** is permanent: it asks first, inside the menu.
5. **Marketplace groups**:
   - AI models;
   - Tools and connections;
   - Skills;
   - Playbook templates.
   Everything else (blocks, conditions, cards, checks, protocols, goal words, and so on) is a **Built-in part**, shown only with the switch "Show built-in parts".
6. **Delete a playbook** asks first and removes the file. It does not go to a trash. The confirm says the file name and that it cannot be undone.

## Rules for every builder
These are W41's rules (`w41-plan.md`, "Rules for every builder"), with these changes.

- **Your tree.** Work only in `E:/coding/reins-w42-<task>`, made by the lead. Never touch another tree, the main tree or another `dist`. Do not git add, commit, stash, checkout, reset or merge. Touch only your task's files; if you must touch another, stop and say why.
- **Off limits.** Never read a home folder, `.env`, auth files or tokens. Make no paid model runs. Browser tests use the fake providers they already use (`live.browser.test.ts` and `horse.browser.test.ts` show how).
- **Features stay.** Every feature, route, label meaning and keyboard path stays, except what your task changes on purpose. Add no new dependency. Keep React and plain CSS files.
- **Tokens only.** Every CSS value comes from `tokens.css` or is a shape size, as in W41. The token test (`packages/app/test/tokens.test.ts`) enforces this. A new CSS file starts clean, with no pending marker.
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
  - If you change visible text, a name or a control's place, and a test reads it, change that test in the same task, keeping what it checks.
  - Write each such change as `old -> new, why the meaning is the same`.
- **Tests fail first.** Write each new test before the change. Run it red and paste the failure line into the report, then make it green.
- **Runs**, in your worktree, in the foreground:
  1. vitest `--pool=threads --maxWorkers=2` on the tests you touched or added, always with `packages/app/test/tokens.test.ts` and the guards above;
  2. `tsc --noEmit -p .` in each package you touched;
  3. eslint on your changed files;
  4. `npm run build` (core, server, app);
  5. the browser tests your task names (they run against your own `packages/app/dist`).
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

Parallel tasks share no file. A merge conflict means a task touched a file it does not own: send it back.

## Order and files

```
Wave 0: T0  seams (shortcuts table, app events, command list out of App.tsx) + the W42 screenshot harness
Wave 1: T1 Roles | T2 send indicator | T3 archive and delete (server, title bar, Archived fold) | T4 panels collapse
Wave 2: T5 chat actions (Copy, Retry, Edit, Resend, Esc) | T6 composer (unsent text, uploads) | T7 open-chat tabs and keys | T8 Marketplace groups
Wave 3: T9  right-click menus: the menu, chats, tabs, the page
Wave 4: T10 menus for playbooks, Schedule, Agents | T11 full command bar, shortcut list, errors shown
Wave 5: T12 plain-words sweep and Saved everywhere
```

Who owns which file. No file has two owners in one wave.

| Wave | Task | Files |
| --- | --- | --- |
| 0 | T0 | `App.tsx`, `commandBar.ts`, new `shortcuts.ts`, new `appEvents.ts`, `commandBar.test.ts`, new `shortcuts.test.ts`, `E:/bench/w42-shots/zz-shots.browser.test.ts` |
| 1 | T1 | `server/src/mods/actions.ts`, `settings/roles.tsx`, `app/test/roles-settings.browser.test.ts`, new `server/test/roles-route.test.ts`, new `server/test/roles-real.browser.test.ts` |
| 1 | T2 | `feed.ts`, `FeedView.tsx`, `chat.css`, `Chat.tsx`, `Composer.tsx` (one prop), `app/test/feed.test.ts`, new `server/test/send-indicator.browser.test.ts` |
| 1 | T3 | `server/src/store.ts`, `server/src/server.ts`, `server/src/workflow-files.ts`, `app/src/api.ts`, `state.ts`, `App.tsx`, `Rail.tsx`, `TitleBar.tsx`, `app/test/state.test.ts`, new `server/test/chat-archive.test.ts`, new `server/test/archive.browser.test.ts` |
| 1 | T4 | `app.css` (the `.shell` grid only), `Activity.tsx`, new `panels.ts`, `inspector.css`, `Inspector.tsx`, `shortcuts.ts`, new `app/test/panels.test.ts`, new `server/test/panels.browser.test.ts` |
| 2 | T5 | `rows.tsx`, `rows/engine.tsx`, `rows/message.tsx`, `rows/turn_failed.tsx`, `Md.tsx`, `Chat.tsx`, `chat.css`, new `copy.ts`, `app/test/m3-task-Z-rows.*` if they change, new `app/test/copy.test.ts`, new `server/test/chat-actions.browser.test.ts` |
| 2 | T6 | `Composer.tsx`, `chips.css`, new `unsent.ts`, new `app/test/unsent.test.ts`, new `server/test/unsent.browser.test.ts` |
| 2 | T7 | `App.tsx`, `shortcuts.ts`, new `tabs.ts`, new `ChatTabs.tsx`, new `tabs.css`, `desktop/main.mjs` (the smoke block only), `shortcuts.test.ts`, new `app/test/tabs.test.ts`, new `server/test/tabs.browser.test.ts` |
| 2 | T8 | `server/src/mods/kinds.ts`, `server/src/mods/types.ts` (the `ModKind` type), `server/src/mods/actions.ts`, `app/src/store.ts`, `ModStore.tsx`, `modstore.css`, `app/test/store.test.ts`, new `server/test/kind-groups.test.ts`, and the browser tests that name a kind in the Marketplace's left column (T8 lists them) |
| 3 | T9 | `ContextMenu.tsx`, `CanvasView.tsx` (its one call), `menu.css`, `main.tsx`, `Rail.tsx`, `ChatTabs.tsx`, new `server/test/menus.browser.test.ts` |
| 4 | T10 | `TextTab.tsx` (the playbook list), `SchedulePage.tsx`, `AgentBoard.tsx`, `app/test/schedule-page.test.ts`, new `server/test/list-menus.browser.test.ts` |
| 4 | T11 | `App.tsx`, `commandBar.ts`, `CommandBox.tsx`, `shortcuts.ts`, new `Shortcuts.tsx`, `JobPrompt.tsx`, `commandBar.test.ts`, `palette.browser.test.ts`, new `server/test/command-bar.browser.test.ts` |
| 5 | T12 | the files in its list below, `plainWords.test.ts`, `plain-words.browser.test.ts`, `settings.browser.test.ts`, and each test that reads a changed word |

`App.tsx` has one owner per wave: T0, then T3, then T7, then T11. The same holds for:
- `shortcuts.ts`: T0, T4, T7, T11;
- `Composer.tsx`: T2, T6;
- `Chat.tsx`: T2, T5;
- `Rail.tsx`: T3, T9, T12;
- `actions.ts`: T1, T8;
- `chat.css`: T2, T5.

---

## T0. Seams and the harness. About 2 h, $3 to $5. Wave 0.
Files: `App.tsx`, `commandBar.ts`, new `shortcuts.ts`, new `appEvents.ts`, `packages/app/test/commandBar.test.ts`, new `packages/app/test/shortcuts.test.ts`, `E:/bench/w42-shots/zz-shots.browser.test.ts` (outside the repo).

This is a pure move plus three seams, so later tasks need not share `App.tsx`. Nothing on screen changes.

### `shortcuts.ts`
- `SHORTCUTS`: one table of the app-wide keys. Each row is `{ id, ctrl?, alt?, shift?, key, words }`, and an id may have several rows (its desktop form and its browser form).
- Today's two rows: `new-other` (Ctrl+O, "New chat in another folder") and `bar` (Ctrl+K, "Command bar").
- `matchKey(e, rows): id | undefined`, pure.
- `hintOf(id, desktop): string`, giving the form for the hint (`Ctrl K`).
- `useShortcut(id, fn, on = true)`, a hook. It adds one window `keydown` listener per use. It ignores the event when `e.defaultPrevented`, and calls `preventDefault` when it acts.
  - `isTyping` (`keys.ts:6`) does not block Ctrl or Alt keys, as today: Ctrl+K works in the box.
  - `ponytail:` one listener per hook; a single dispatcher if the count passes about 20.
- `App.tsx:393-408` becomes two `useShortcut` calls. The `NEW_CHAT` listener stays.

### `appEvents.ts`
- `say(text, action?: { label: string; run: () => void })` dispatches `reins:say`. App listens and shows the toast it shows today (`App.tsx:506`). With an action, the toast draws one button, and stays 8 s instead of 4.
  - `flash` in `App.tsx:237` becomes `say`.
  - The toast keeps `role="alert"`. Its button is named by `label` (for example `Undo`).
- `EDIT_MESSAGE = 'reins:edit-message'`, a `CustomEvent<string>` name for T5 (send) and T6 (listen).
- `CHAT_GONE = 'reins:chat-gone'`, a `CustomEvent<string>` (the chat id) for T3, T9 and T10.

### `commandBar.ts`
- `appCommands(ctx): Cmd[]` holds the body of `commands()` (`App.tsx:436-445`), unchanged. `ctx` is a plain object of what it reads (the state, `sess`, `bar`, the handlers).
- `App.tsx` calls it.
- `commandBar.test.ts` gets one case: the same list for a fixed `ctx` as before the move (New chat, a chat, theme, Views).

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
| `marketplace-groups` | the Marketplace dialog, Browse |
| `archived` | chat B closed (`POST /close`), Chats shown |

- A screen whose control does not exist yet is shot as it is: that is its "before".
- Prove the harness stable as in W41 (`before` against `before2`, byte-equal) for the new screens.

### Check
- The app vitest and every `*.browser.test.ts` stay green.
- Every W41 screen's `before` and `after` are byte-equal.

Shots: all screens.

---

## T1. Roles shows its controls. About 1.5 h, $3 to $5. Wave 1.
Files:
- `packages/server/src/mods/actions.ts`;
- `packages/app/src/settings/roles.tsx`;
- `packages/app/test/roles-settings.browser.test.ts`;
- new `packages/server/test/roles-route.test.ts`;
- new `packages/server/test/roles-real.browser.test.ts`.

The cause:
- `summary()` sends `manifest` only for providers (`actions.ts:404`).
- `rolesFromRows` (`roles.tsx:16-29`) reads `r.manifest.roles` and finds none.
- The Roles section and the step role picker (`BlockPanel.tsx:88`, via `useRoleData`) are empty.
- The app test feeds fake rows that carry a manifest.

The fix, at the root: the server already merges the roles (`rolesOf`, `roles.ts:8`). Serve that, and stop doing it twice.
- `listMods` (`actions.ts:581-592`) adds `roles: rolesOf(env.mods.registry).map(({ id, label, for: f }) => ({ id, label, for: f }))` to the body. Check that `env.mods.registry` is what `rolesOf` takes in `server.ts:859`; `default` stays on the server.
- `useRoleData` (`roles.tsx:66-73`) reads `mods.roles ?? []`.
- Delete `rolesFromRows`, and its cases in `roles-settings.browser.test.ts:34-56`. Those cases tested a copy of the server's rule; `roles-route.test.ts` tests the rule where it lives. The other cases build `roles` directly.

Tests (red first):
- `roles-route.test.ts`: a world as `catalog-mods.test.ts:202` makes, then `GET /api/mods`.
  - `body.roles` holds `orchestrator`, `plan`, `review`, `build`, `easy` and `judge` with their labels, in that order. These are data of the `roles-default` mod, read in the test from its `mod.json`, not typed out.
  - Red today: `roles` is undefined.
- `roles-real.browser.test.ts`: `startServer` with the built app, as `settings.browser.test.ts` does.
  - Open Settings > Roles. Expect `getByRole('combobox' or 'button', { name: '<label> provider' })` for every role in that `mod.json`. Use the role `Dropdown` actually has; read `Dropdown.tsx`.
  - Pick the first provider for the first role, reload, and expect the pick kept.
  - Red today: no control.
- The step role picker: in the same browser test, open a playbook's step panel and expect the `role` picker to list `Orchestrator` (the panel's own name, from `BlockPanel.tsx`). If reaching the panel takes more than about 30 lines, say so and leave this to T10's run of `draft-roles.browser.test.ts`.

Browser tests at risk: `draft-roles.browser.test.ts` and `settings.browser.test.ts` (Roles fits one screen, `:128`). Six rows of three dropdowns may scroll. If it does, report the height and leave the test alone; the lead decides.

Shots: `settings-roles` (add it to your copy of the harness; T0's has `settings-safety` to copy from).

---

## T2. The indicator appears at once after Send. About 2.5 h, $4 to $6. Wave 1.
Files:
- `feed.ts`, `FeedView.tsx`, `chat.css`, `Chat.tsx`;
- `Composer.tsx` (one prop, `onSend`);
- `packages/app/test/feed.test.ts`;
- new `packages/server/test/send-indicator.browser.test.ts`.

The cause (W41 did not break it; it never showed this early):
- A plain turn's knot opens only at its first `engine` or `say` row (`feed.ts:289` `OPENS`, `:302`). `WorkingLine` is drawn only inside a running knot (`FeedView.tsx:40,93`).
- The run line shows only for playbook runs (`runState.ts:303`).
- So between Send and the first engine row (a cold engine start, a slow first token), nothing under the user's message moves.

Do:
- **From the log.** In `feed()` (`feed.ts:313-357`): when the session is busy and the newest piece is a user `message` note with no open plain knot after it, return `pending: true`.
  - `feed()` gets the busy flag as a fourth argument. `Chat.tsx:94` passes `busy`.
  - `Feed` draws one `WorkingLine` at the end of the list when `f.pending`. Reuse the component; do not copy it.
- **Before the server answers.** `Composer` takes `onSend?: () => void`, called just before the post (`Composer.tsx:195`, the message path only).
  - `Chat` keeps `sent` (the `lastSeq` at that moment) and draws the same pending line while no row after that seq has arrived, for at most 10 s.
  - If the post fails, the Composer's notice shows as today, and `sent` clears at the next status.
  - `ponytail:` a 10 s cap, not a request id; enough while one Send is in flight at a time (`sending`, `Composer.tsx:63`).
- **The look**: the existing line, `Horse state="gallop"` with the rotating phrase and the elapsed time, under the user's card. Its `role="status"` text stays `working…`. Motion follows the reduce rule, as `.sx-working` does today.
- Delete no old path: a running knot still draws its own `WorkingLine`.

Tests (red first):
- `feed.test.ts`: rows `[message user, status running]` with busy give `pending: true`. Adding an `engine` text row gives `pending: false` (the knot's own line takes over).
- `send-indicator.browser.test.ts`, with a fake provider whose first row is held 2 s (as the fake in `live.browser.test.ts` is scripted; if it has no delay, add one in this test's script only):
  - type, press Enter;
  - within 300 ms, `page.getByRole('status').filter({ hasText: 'working' })` is visible and sits below the last user message (compare `boundingBox().y`);
  - after the reply it is gone.
  - Red today: nothing until the first row.

Browser tests at risk:
- `live.browser.test.ts` (the working line, `:292-297` motion);
- `horse.browser.test.ts`;
- `smoke.browser.test.ts:124`;
- `vibe.browser.test.ts`.
Run them.

Shots: `sending`, `chat`.

---

## T3. Close that archives, and Delete for chats and playbooks (server). About 3 h, $5 to $8. Wave 1.
Files:
- server: `store.ts`, `server.ts`, `workflow-files.ts`;
- app: `api.ts`, `state.ts`, `App.tsx`, `Rail.tsx`, `TitleBar.tsx`;
- tests: `packages/app/test/state.test.ts`, new `packages/server/test/chat-archive.test.ts`, new `packages/server/test/archive.browser.test.ts`.

### Server
- **Archive.** `sessions` gets `archived_at integer`, added the way `store.ts` adds columns today (read `store.ts:233-265` and follow its migration pattern).
  - The `close` action (`server.ts:328`) closes the engine as now and sets `archived_at`.
  - A new action `unarchive` clears it.
  - The `message` action clears it before it sends.
  - The session view in `/api/state` (`server.ts:1661`) carries `archived: true` when set.
- **Delete a chat.** `DELETE /api/sessions/:id`, next to the `m` routes (`server.ts:1835`):
  - 409 `Stop the chat first.` while running or waiting;
  - 409 `This chat is part of a parallel run. Use Forget run on the Agents board.` when `listParallel()` names it;
  - else close the engine, and delete every row keyed by the session id in one transaction: `sessions`, `session_log`, and any other table with a session column. List them in the report.
  - Then 200 `{ ok: true }`, and the session leaves `sessions` (the map). Scheduled runs that named it keep the id; W43 shows "chat deleted".
- **Delete a playbook.** `DELETE /api/sessions/:id/workflow?path=` in `workflow-files.ts`, beside `writeWorkflow` (`:80`):
  - the same path checks as `readWorkflow` (`:71`), so it stays inside the folder or the user's playbooks;
  - 404 when the file is gone;
  - 409 for a skill's playbook.
  - `ponytail:` no trash; the confirm says it cannot be undone.
- `chat-archive.test.ts` (red first):
  - close sets `archived` in `/api/state`, unarchive clears it, and a message clears it;
  - delete is refused while running, refused for a parallel task, and removes the rows (a fresh `listSessions()` and `readLog` are empty);
  - the playbook delete removes the file, and refuses `../x`, an absolute path outside, and a skill's playbook.

### App
- `api.ts`: `archiveChat(id)` (the `close` post), `unarchiveChat(id)`, `deleteChat(id)` and `deletePlaybook(id, path)`.
- `state.ts`:
  - `Sess.archived` comes from the view;
  - `railGroups` leaves archived chats out of `groups` and `waiting`, and returns `archived`, newest first.
  - `state.test.ts` gets these cases.
- `App.tsx`: listen to `CHAT_GONE` (from `appEvents.ts`). Drop the chat with `dropSessions`. If it was selected, select nothing and show the front door, as when no chat is open.
- `Rail.tsx`: under the groups, `<details className="sched"><summary>Archived (n)</summary>…` lists the archived chats, as the Scheduled fold does (`Rail.tsx:57`). Clicking one opens it.
- `TitleBar.tsx`:
  - `Close` (`:33`) becomes `Archive`, enabled unless already archived. `Chat.tsx:194`'s confirm stays until T12 changes its words; Archive is undoable, so T12 removes that confirm.
  - After Archive, `say('Chat archived.', { label: 'Undo', run: () => unarchiveChat(id) })`.
  - The swallowed errors, audit 15:
    - `:31` Export's `.catch(() => {})` becomes `say('Could not export the chat: <message>')`;
    - `<BgChip>` (`:19`) gets `onError={say}`.

Tests: `archive.browser.test.ts`:
- open a chat, More > `Archive`; the row leaves Chats;
- `Archived (1)` opens and lists it;
- the toast's `Undo` brings it back.

Red first: there is no `Archive` menuitem.

Browser tests at risk:
- tests that press More > `Close`: grep `name: 'Close'` in `packages/server/test`. Change each to `Archive`; the same action plus the fold.
- `front-door.browser.test.ts` (no open chat shows the door: archived chats count as closed, as today).

Shots: `archived`, `chat`.

---

## T4. Panels that collapse. About 2 h, $3 to $5. Wave 1.
Files:
- `app.css` (the `.shell` grid rules only);
- `Activity.tsx`, new `panels.ts`, `inspector.css`, `Inspector.tsx`, `shortcuts.ts`;
- new `packages/app/test/panels.test.ts`, new `packages/server/test/panels.browser.test.ts`.

Do:
- `panels.ts`:
  - `readPanels()` and `setPanel(name, open)`, with names `side` and `inspector`, kept in localStorage `reins-panels`;
  - each sets `document.documentElement.dataset.side` (or `.inspector`) to `hidden` or removes it;
  - `usePanel(name)` returns `[open, toggle]`.
  - No App state: CSS reads the attribute.
- **Side panel**:
  - `app.css`: `[data-side='hidden'] .shell` drops the side column from the grid, and the panel is not drawn (`display: none`), so it leaves the tab order.
  - The rail (`Activity.tsx`) gets an icon button above Settings: `aria-label="Hide side panel"` / `"Show side panel"`, with `aria-expanded`. Its title has the key.
  - The key: a `SHORTCUTS` row `side`, Ctrl+B. `useShortcut('side', toggle)` in `Activity.tsx`.
- **Inspector** (the Playbook's right panel): a button in its head, `aria-label="Hide inspector"` / `"Show inspector"`. `inspector.css` hides it, and the canvas takes the width.
- Both states survive a reload.
- `ponytail:` collapse only; drag widths come with W44's layout.

Tests (red first):
- `panels.test.ts`: set, read back, and the attribute.
- `panels.browser.test.ts`:
  - press `Hide side panel`; `navigation 'Chats'` is hidden and the main area is wider;
  - Ctrl+B shows it again;
  - reload keeps the state;
  - the same for the inspector on a playbook.

Browser tests at risk:
- tests that count rail buttons (`navigation 'Views'`): grep `Views` and check counts.
- `settings.browser.test.ts` (Settings draws its own side panel; hiding applies to it too, since it is the same column).

Shots: `side-hidden`, `chat`, `playbook`.

---

## T5. Copy, Retry, Edit and resend, Esc to stop. About 3 h, $5 to $7. Wave 2.
Files:
- `rows.tsx` (the `Actions` type), `rows/engine.tsx`, `rows/message.tsx`, `rows/turn_failed.tsx`, `Md.tsx`, `Chat.tsx`, `chat.css`, new `copy.ts`;
- tests: new `packages/app/test/copy.test.ts`, new `packages/server/test/chat-actions.browser.test.ts`, and `packages/app/test/m3-task-Z-rows.*` only if a golden changes (say why).

Do:
- **`copy.ts`**: `copyText(text): Promise<boolean>`.
  - It uses `navigator.clipboard.writeText` when present.
  - Else (a plain http page on another host is not a secure context) it falls back to a hidden textarea and `document.execCommand('copy')`.
  - `CopyButton({ text, name })` shows `Copied` for 1.5 s, and says it in a `role="status"`.
- **Where**:
  - each agent reply (the text row in `rows/engine.tsx`): `Copy reply`;
  - each fenced code block in `Md.tsx`: `Copy code`;
  - each tool result (`rows/engine.tsx:81`, the `pre.result`): `Copy output`;
  - each user message: `Copy message`.
  Each is a 24 px ghost icon button. It shows on hover and focus of its row, and is always in the tab order.
- **Retry** (`rows/turn_failed.tsx`):
  - the row gets `Retry` when `act.retry` is given and the chat is idle;
  - `act.retry` in `Chat.tsx` posts the newest user `message` row before it again, with its text, its media refs and its tags, as Composer sends them (`Composer.tsx:195`).
  - The row's words lose `turn failed:`: `The reply failed: <error>`.
- **Edit and Resend** (`rows/message.tsx`):
  - `Edit` dispatches `EDIT_MESSAGE` with the text (T6's composer fills the box and focuses it);
  - `Resend` posts the same body again.
  - Both appear only on the user's own messages, and are hidden while the chat is busy.
  - Edit does not rewrite history: the edited text is a new message. Say so in the button's title.
- **Esc stops.** In `Chat.tsx`, while busy: a window `keydown` Escape (bubble phase) calls `stopSession(sess, onError)` (`RunLine.tsx:13`). It does nothing when:
  - `e.defaultPrevented`;
  - or the document has an open `[role="dialog"]`, `[role="menu"]`, `[role="listbox"]` or `dialog[open]`.
  This covers BgChip's popup, which closes on Escape without `preventDefault` (`BgChip.tsx:35`).
  - The Stop button's title says `Stop (Esc)`.
  - Esc gets no `SHORTCUTS` row: `shortcuts.ts` is T7's in this wave, and Esc is not a global key (it stops only a busy chat). T11 lists it in the shortcut list as a fixed line.

Tests (red first):
- `copy.test.ts`: the fallback path when `navigator.clipboard` is undefined.
- `chat-actions.browser.test.ts` (fake provider, as `live.browser.test.ts`):
  1. Grant `clipboard-read`/`clipboard-write` to the context. Press `Copy reply` and read the clipboard.
  2. A seeded `turn_failed`: press `Retry`. A new user message with the same text appears, and a reply follows.
  3. `Resend` the same way.
  4. `Edit` puts the text in `getByRole('textbox', { name: <the composer's name> })`. This needs T6 merged; mark it `.skip` with the reason. The lead removes the skip after the wave-2 merge.
  5. While the fake holds a turn, press Escape with the focus in the box: the chat goes idle (the status bar or `Stop` gone).
  6. With the command bar open, Escape closes the bar and the turn goes on.

Browser tests at risk:
- `smoke.browser.test.ts` (reply rows);
- `read-aloud.browser.test.ts` (the speaker beside the new Copy);
- `media` and `question-media` tests;
- `live.browser.test.ts`.

Shots: `chat`, `failed`.

---

## T6. The composer keeps unsent text per chat, and shows uploads. About 2 h, $3 to $5. Wave 2.
Files: `Composer.tsx`, `chips.css`, new `unsent.ts`, new `packages/app/test/unsent.test.ts`, new `packages/server/test/unsent.browser.test.ts`.

"Draft" already means a suggested playbook in Reins (`chat-draft.browser.test.ts`). So this is "unsent text": in names, files and words.

Do:
- `unsent.ts`: `readUnsent(id)`, `writeUnsent(id, text)` and `clearUnsent(id)`, kept in localStorage under `reins-unsent:<id>`.
  - Writes are debounced 300 ms, and flushed on `pagehide`.
  - Empty text removes the key.
  - Keys of chats no longer in the state are pruned at load (`pruneUnsent(ids)`).
  - `ponytail:` text only; chips, media and a template are not kept.
- `Composer.tsx:52`: `useState(() => readUnsent(id))`. Every change writes. `sent()` (`:172`) clears when the box empties.
- Listen to `EDIT_MESSAGE` (T0's `appEvents.ts`): set the text, put the caret at the end, focus the box.
- **Uploads** (audit 23): while `uploading > 0` (`:65,128-129`), each file being stored shows as a chip with its name, a spinner (`aria-busy="true"`) and the name `Uploading <file>`. It becomes the normal chip when stored.
  - `ponytail:` no percent; `uploadMedia` is one fetch.
- `Composer.tsx:269` words (`enforced` / `advised`) are T12's; leave them.

Tests (red first):
- `unsent.test.ts`: write, read, clear, prune.
- `unsent.browser.test.ts`:
  1. Type in chat A, open chat B, type there, go back to A: A's text is there, and B's on return.
  2. Reload: both are kept.
  3. Send in A: A's box is empty after a reload.

Browser tests at risk:
- `palette.browser.test.ts`;
- `start-panel.browser.test.ts` (the template chip);
- `voice-input.browser.test.ts` (text lands in the box);
- the media upload tests.

Shots: `chat-empty`, `palette`.

---

## T7. Open-chat tabs and the owner's keys. About 3.5 h, $5 to $8. Wave 2.
Files:
- `App.tsx`, `shortcuts.ts`, new `tabs.ts`, new `ChatTabs.tsx`, new `tabs.css`;
- `desktop/main.mjs` (the smoke block only);
- tests: `shortcuts.test.ts`, new `packages/app/test/tabs.test.ts`, new `packages/server/test/tabs.browser.test.ts`.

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
- **`ChatTabs.tsx`**, above the title bar inside the main area:
  - `<div role="tablist" aria-label="Open chats">`, one `role="tab"` per chat, named by its title, `aria-selected` on the selected one;
  - each tab has the status dot (the Rail's `dot` classes) and a close button `aria-label="Close tab <title>"`;
  - a middle click closes;
  - arrow keys move between tabs, as a tablist does.
  - A tab is a place to switch to, not a document: the `Chat` below stays one, keyed by the selected id as today. Its unsent text survives through T6.
- **Keys** (`SHORTCUTS` rows, with the hints of choice 2):

  | id | Desktop | Browser | What |
  | --- | --- | --- | --- |
  | `new` | Ctrl+T | Alt+T | New chat in this chat's folder (`start(sess.cwd)`); with no chat open, the folder window (`newSession`) |
  | `tab-next` | Ctrl+Tab | Alt+] | Next tab |
  | `tab-prev` | Ctrl+Shift+Tab | Alt+[ | Previous tab |
  | `tab-1`..`tab-9` | Ctrl+1..9 | Alt+1..9 | A given tab (9 is the last) |
  | `focus-box` | Ctrl+L | Alt+L | Focus the message box (audit 5) |

  - `ponytail:` Linux Chrome uses Alt+1..9 for its own tabs; the desktop app is the full answer there.
  - Ctrl+O and Ctrl+K stay. The New chat button's title says the key in the right form.
- **Electron** (`desktop/main.mjs`). Electron's default menu binds none of these keys, and `main.mjs` sets no menu, so the page gets them. Prove it in the smoke run (`main.mjs:107-130`):
  - after the UI renders, `win.webContents.sendInputEvent` Ctrl+K (keyDown, keyUp);
  - check `document.querySelector('[role="dialog"][aria-label="Command bar"]')`;
  - send Escape;
  - print `SMOKE FAIL: keys` if the bar did not open.
  - Ctrl+K and the tab keys go through the same `useShortcut` path.
  - The lead runs `npm run pack; npm run smoke` in `desktop/`. A builder does not: it is minutes of packing.
  - Then the lead presses Ctrl+T, Ctrl+Tab and Ctrl+2 in the real app once.

Tests (red first):
- `tabs.test.ts`: open order, close picks the neighbour, next wraps, `nth(9)` is the last, prune.
- `shortcuts.test.ts`: each row matches its event, and the desktop and browser forms give the same id.
- `tabs.browser.test.ts`:
  1. Open chats A, B and C from Chats; `tablist 'Open chats'` has three tabs in that order.
  2. Alt+] (the browser form; Playwright can send Ctrl+Tab to the page, but a real browser never does) goes to the next one.
  3. Alt+1 goes to the first, Alt+9 to the last.
  4. `Close tab <title>` closes and selects the neighbour.
  5. Alt+T opens a new chat in the same folder, with no folder window (the pick-folder route is never called: count requests).
  6. Reload keeps the tabs.
  7. Dispatch `Control+Tab` too, and expect the same as Alt+], so the desktop form is covered.

Browser tests at risk: page-wide `getByRole('tab', …)` queries find the new tabs too. Grep `getByRole('tab'` in both test folders. Scope each one to its tablist (`Open chats`, or the title bar's tablist) only where a test breaks, keeping what it checks.

Shots: `tabs`, `chat`.

---

## T8. The Marketplace in a few groups. About 2.5 h, $4 to $6. Wave 2.
Files:
- `server/src/mods/kinds.ts`, `server/src/mods/types.ts` (`ModKind`), `server/src/mods/actions.ts`;
- `app/src/store.ts`, `ModStore.tsx`, `modstore.css`;
- tests: `app/test/store.test.ts`, new `server/test/kind-groups.test.ts`, and the browser tests that name a kind in the left column.

Do:
- `ModKind` gets `group?: 'models' | 'tools' | 'skills' | 'templates'`. A kind with no group is a built-in part.
- Set it in each `registerKind` (`kinds.ts`). Read each kind's `label` there and check this table against it:

  | Group | Kinds |
  | --- | --- |
  | `models` | `provider` |
  | `tools` | `mcp-server`, `tool`, `search`, `media`, `channel`, `delivery`, `hook`, `memory` |
  | `skills` | the `skill` row `listMods` adds (`actions.ts:589`) |
  | `templates` | `template` |
  | no group | `protocol`, `condition`, `card`, `runner`, `check`, `block`, `scheduler`, `agent-style`, `guidance`, `command`, `skill-source`, `mcp-source`, `vibe`, `goal`, `roles` |

  A kind not in this table (added since) gets no group. Say so in the report.
- `listMods` sends `group` on each kind.
- **`store.ts`**:
  - `GROUPS = [{ id: 'models', label: 'AI models' }, { id: 'tools', label: 'Tools and connections' }, { id: 'skills', label: 'Skills' }, { id: 'templates', label: 'Playbook templates' }]`, with `{ id: 'parts', label: 'Built-in parts' }` last;
  - `kindNav` (`:67`) and `grouped` (`:73`) work by group, with a count per group. They take `parts: boolean`; without it, cards of kinds with no group are left out.
  - The kind label stays on each card's detail (`Detail`'s `kindLabel`) and as a small `--t3` word on the row when the parts are shown.
- **`ModStore.tsx`**:
  - a switch `<label><input type="checkbox" role="switch"> Show built-in parts</label>` at the foot of the left column, kept in localStorage `reins-parts`;
  - search still finds a built-in part when the switch is off, and shows it under `Built-in parts` with a line `Shown because it matches your search.`;
  - the Welcome (providers only) is unchanged.
- No kind id is named in the app. The groups are the server's words for its kinds, and the app reads them.

Tests (red first):
- `kind-groups.test.ts`: `GET /api/mods` `kinds` carry `group` as in the table. No kind has a group outside the four.
- `store.test.ts`: parts off leaves out no-group cards, parts on adds `Built-in parts` last, counts per group, and a search hit on a part.
- Grep `packages/server/test` for left-column kind labels (`Providers`, `Blocks`, `Conditions`, ... inside the Marketplace's nav) and move each to its group label or turn the switch on first, keeping what it checks:
  - `settings.browser.test.ts:278-350`;
  - `firstrun.browser.test.ts:201-296`;
  - `p29c.browser.test.ts:70-108`;
  - `mcp.browser.test.ts:59-108`;
  - `skill-ui.browser.test.ts`.

Shots: `marketplace`, `marketplace-groups`, `settings-mods`.

---

## T9. Right-click menus: the menu, chats, tabs, the page. About 3 h, $5 to $7. Wave 3.
Files:
- `ContextMenu.tsx`, `CanvasView.tsx` (its one call), `menu.css`, `main.tsx`, `Rail.tsx`, `ChatTabs.tsx`;
- new `packages/server/test/menus.browser.test.ts`.

Do:
- **One menu.** `ContextMenu.tsx` today takes canvas `ActName` items. Generalise it:
  - items are `{ label, run, hint?, danger?, disabled? } | '-'`;
  - `CanvasView.tsx:452`'s call maps its `Item[]` with `run: () => onRun(it.act)`, so the canvas menu is unchanged;
  - add a `confirm` item, `{ label, confirm: { words, yes, run } }`. Pressing it replaces the menu's items with the words, the `yes` button (`danger`) and `Keep`, focused on `Keep`. This is the Providers' inline confirm pattern (`Providers.tsx:248`).
  - `role="menu"` and `menuitem` stay. It is positioned with `putInside` as today, and is fixed to the page when it is not on the canvas.
- **The page** (`main.tsx`): one `contextmenu` listener on `document`. It calls `preventDefault` unless:
  - the target is in an `input`, a `textarea` or a `[contenteditable]`;
  - or the selection is not empty (the native menu's Copy is what the user wants there).
  So the browser's menu never shows over the app's own surfaces, and a right-click with no menu of ours does nothing.
- **Chats** (`Rail.tsx`): `onContextMenu` on each chat row. Shift+F10 and the menu key fire the same event on the focused row. The items:
  - `Open in new tab`;
  - `Rename`;
  - `Archive`, or `Unarchive` in the fold;
  - `-`;
  - `Delete…`, confirming with `Delete "<title>"? Its messages are removed for good.` and `Delete`.
  After a delete, dispatch `CHAT_GONE`. A refusal (409) shows the server's words with `say`.
- **Tabs** (`ChatTabs.tsx`): `Close tab`, `Close other tabs`, `-`, `Archive`, `Delete…` (the same confirm).
- Keyboard and screen reader: the menu takes the focus, arrows move, Escape closes and returns the focus to the row (as today).

Tests (red first), `menus.browser.test.ts`:
1. Right-click chat A's row: `getByRole('menu')` shows `Open in new tab`, `Rename`, `Archive` and `Delete…`.
2. `Delete…` then `Delete`: the row is gone and stays gone after a reload.
3. Delete on a running chat: the toast says `Stop the chat first.`.
4. Shift+F10 on a focused row opens the same menu.
5. A right-click on the chat's empty log area: `page.evaluate` shows the `contextmenu` event was default-prevented, and no menu shows.
6. A right-click in the message box is not prevented.
7. The canvas menu: `canvas.browser.test.ts:199` still passes. Run it.

Browser tests at risk: `canvas.browser.test.ts` (the canvas menu), `skill-ui.browser.test.ts:145-160`.

Shots: `menu-chat`, `tabs`, `playbook` (canvas menu open; add the action to your harness copy).

---

## T10. Menus for playbooks, Schedule and the Agents board. About 2.5 h, $4 to $6. Wave 4.
Files: `TextTab.tsx` (the playbook list, `:411-439`), `SchedulePage.tsx`, `AgentBoard.tsx`, `packages/app/test/schedule-page.test.ts`, new `packages/server/test/list-menus.browser.test.ts`.

Use T9's `ContextMenu`, with the same confirm pattern. Every removable item and its menu:

| List | Items |
| --- | --- |
| Playbooks (`TextTab.tsx:428-434`) | `Open`; `Run` (when the chat is idle); `-`; `Delete…`: `Delete <file>? The file is removed from the folder. This cannot be undone.` -> `deletePlaybook` (T3). After it, the list reloads, and an open editor on that file goes back to the list. A skill's playbook has no Delete. |
| Schedule jobs | `Run now`; `Pause` or `Resume`; `Edit`; `-`; `Delete…` (the existing `remove`, `SchedulePage.tsx:52`) |
| Agents board rows | `Open chat`; `Open in new tab`; `Stop` (when busy); `Archive`; `Delete…` (as T9) |
| Agents board parallel runs | `Forget run…` (`POST /api/parallel/:id/forget`, which exists) |

Also in `SchedulePage.tsx`:
- the row's `Remove` button (`:80`) stays, so a mouse-only user sees it;
- audit 15: `:163`'s `.catch(() => {})` shows `Could not read the delivery list: <message>` under the field.

Already covered elsewhere, so not here: add-ons (Remove in the Marketplace), providers (More > Remove), suggested drafts (`Discard`), learned rules (`Undo`), skill saves (`Undo`). Memory notes have no remove route today (W46, with the memory settings).

Tests (red first), `list-menus.browser.test.ts`:
- right-click a playbook > `Delete…` > `Delete`: it leaves the list, and the file is gone on disk;
- right-click a job > `Delete…` > `Delete`: it leaves Schedule;
- a board row's menu has `Open in new tab`.

Browser tests at risk: `agents.browser.test.ts`, `schedule` tests, `smoke.browser.test.ts` (the playbook list).

Shots: `playbook`, `schedule`, `agents`.

---

## T11. The full command bar, the shortcut list, errors shown. About 2.5 h, $4 to $6. Wave 4.
Files: `App.tsx`, `commandBar.ts`, `CommandBox.tsx`, `shortcuts.ts` (the `help` row), new `Shortcuts.tsx`, `JobPrompt.tsx`, `packages/app/test/commandBar.test.ts`, `packages/server/test/palette.browser.test.ts`, new `packages/server/test/command-bar.browser.test.ts`.

Do (audit 6):
- `appCommands(ctx)` adds the following. What does not apply is left out, as today.

  | Group | Commands |
  | --- | --- |
  | Actions | `New chat` (Ctrl+T); `New chat in another folder` (Ctrl+O); `Stop` (busy; Esc); `Retry the last message` (when the newest turn failed); `Copy the last reply`; `Rename`; `Archive`; `Delete…` (opens the Rail's menu confirm for this chat); `Export`; `Compress context` (disabled words as the title bar's) |
  | Views | `Chats`, `Playbooks`, `Agents`, `Memory`, `Schedule`, `Marketplace` |
  | Settings | one line per section: `Settings: Providers`, `Settings: Roles`, ... from `SECTIONS` |
  | Panels | `Hide side panel` / `Show side panel` (Ctrl+B) |
  | Tabs | `Close tab`, `Next tab`, `Previous tab` |
  | Help | `Keyboard shortcuts` |
  | Chats, Playbooks, Steps | as today |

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
Files: each file in the table, plus `settings/index.ts`, `settings/mods.tsx`, `settings/providers.tsx`, `LearnedList.tsx`, `ModStore.tsx` (strings only), `Activity.tsx` (strings only), `Chat.tsx`, `CommandBox.tsx` (if a word is left), `packages/app/test/plainWords.test.ts`, `packages/server/test/plain-words.browser.test.ts`, `settings.browser.test.ts`, and each test that reads a changed word.

**Words** (audit 21 and choice 3):

| Where | Now | Becomes |
| --- | --- | --- |
| `rows/engine.tsx:16` | `card delivered (channel)` | `Your note reached the agent` (`now`: `while it worked`; `next-turn`: `at the next reply`) |
| `rows/engine.tsx:36` | raw `Bash`, `Grep`, `Glob` in bold | the verbs `feed.ts:99` already has (`Ran a command`, `Searched`, `Read`), tool name in the title |
| `rows/engine.tsx:111` | `engine <type>` plus JSON | `Something the agent did that Reins cannot show yet`, JSON behind `details` |
| `rows/closed.tsx:2` | `session closed; the next message starts the engine again` | `Chat archived. A new message opens it again.` |
| `ParallelGroup.tsx:56,80` | `auto-approve: fence`, `Answer the card` | `Approves edits inside the folder`, `Answer the question` |
| `Composer.tsx:269` | `enforced` / `advised` | `always` / `suggested` |
| `RestoreSettings.tsx:79` | `like mcp:mcp__ledger__balance` | `like a tool's full name, for example mcp:server__tool` |
| `RestoreSettings.tsx:17` | `Most files in a folder` | `Most files kept per folder` (check the setting's meaning first) |
| `TitleBar.tsx`, `MemoryPage.tsx:326`, `ParallelStart.tsx:170`, `Rail.tsx:18` and every other on-screen "session" | session | chat |
| `Chat.tsx:194` | `Close this session?` confirm | removed: Archive is undoable (T3) |
| `Activity.tsx:28` | `Marketplace: add and remove mods` | `Marketplace: add and remove add-ons` |
| `settings/index.ts:21`, `settings/mods.tsx:18` | `Mods` | `Marketplace` (section id `mods` stays: the address `set=mods` keeps working) |
| on-screen "mod" or "mods" elsewhere | mod | add-on |

T12 greps for the rest:
```
git grep -n -i -E "['\">][^'\"<]*\b(sessions?|mods?)\b" -- packages/app/src
```
Change only text a user reads (JSX text, `title`, `aria-label`, `placeholder`, toast words). Route paths, ids and code stay.

**Saved** (audit 19): Fallback and goal (`settings/providers.tsx:49-52`) and Learning (`LearnedList.tsx:60-64`) use `useSaved` and `mark()` as Safety does (`RestoreSettings.tsx:112,118`), showing `Saved.`.

**The guard** (`plainWords.test.ts`, red first):
- For every `packages/app/src/**/*.tsx`, take the JSX text and the values of `title`, `aria-label`, `placeholder` and `label` props.
- They must not hold `\bsessions?\b`, `\bmods?\b`, `\bengine\b`, `\bcard\b` (as a word for a steer note) or `\bfence\b`.
- The test keeps an exact-line allow list, each line with a reason. Expect at most 5 lines, for example a provider's own product name.

Test edits: `settings.browser.test.ts:26` `SECTION_LABELS` `'Mods'` -> `'Marketplace'` (the same section), and every test reading a changed string, each as `old -> new`.

Shots: all screens, both themes, into `E:/bench/w42-shots/T12/after/`. The lead compares them with T0's `before`.

---

## Risks the lead should watch
- **`App.tsx` churn.** It is touched in four waves (T0, T3, T7, T11). T0's seams keep each later edit small. Watch for a builder putting a feature's state in `App.tsx` when its own file could hold it.
- **Keys in a real browser.** Playwright can deliver Ctrl+Tab to a page, but Chrome never does, so a green test there proves nothing for the Ctrl form. T7 tests the Alt forms as the browser path. The desktop smoke (Ctrl+K) and the lead's one manual press prove the Ctrl forms in Electron.
- **Esc to stop** must not fire under an open popover. T5's guard checks the open roles at keydown. A new popover that neither sets a role nor calls `preventDefault` would stop a run by mistake. T5's browser test covers the command bar. The lead also tries BgChip's popup by hand.
- **Delete is permanent.**
  - Chats: refused while busy or in a parallel run. The confirm names the chat.
  - Playbooks: no trash, by choice 6. If the owner wants a trash, it is a rename into `.reins/trash/` in `workflow-files.ts` plus Undo in the toast: one more task.
- **Archive changes `close`.** Every caller of the `close` action (`cli/` included: grep `/close`) now archives. The CLI's words may need a line. T3 lists the callers.
- **Marketplace groups.** A test that clicks a kind in the left column breaks; T8 owns those edits. A kind added later with no `group` lands in Built-in parts, which is the safe default.
- **The send indicator's 10 s cap.** If the server takes longer than 10 s to log the message row (a cold start on a slow disk), the pending line drops until the row comes. Raise the cap rather than adding a request id.
- **Settings height.** Roles with six rows may scroll (`settings.browser.test.ts:128`). Tighten gaps; never loosen the test.
- **Unsent text and Edit.** As planned, Edit replaces the box's text, so unsent text in the box is lost. T6 does not ask first. If the lead wants a guard, it is an inline `Replace the text in the box?` with `Replace` and `Keep` above the box, about 10 lines in T6.

---

## Waves and cost

```
Wave 0  T0   Seams (keys table, app events, command list) + harness  $3 to $5
Wave 1  T1   Roles shows its controls (server list + real-route test) $3 to $5
        T2   Indicator at once after Send                            $4 to $6
        T3   Close archives; Delete chat and playbook (server)       $5 to $8
        T4   Panels collapse (side panel, inspector, Ctrl+B)         $3 to $5
Wave 2  T5   Copy, Retry, Edit and Resend, Esc to stop               $5 to $7
        T6   Unsent text per chat, upload chips                      $3 to $5
        T7   Open-chat tabs, Ctrl+T / Ctrl+Tab / Ctrl+1..9, smoke    $5 to $8
        T8   Marketplace groups + Show built-in parts                $4 to $6
Wave 3  T9   Right-click menus: menu, chats, tabs, page              $5 to $7
Wave 4  T10  Menus for playbooks, Schedule, Agents                   $4 to $6
        T11  Full command bar, shortcut list, errors shown           $4 to $6
Wave 5  T12  Plain words sweep + Saved everywhere                    $5 to $8
```

Thirteen builder sessions: **$53 to $82**. Two review-and-fix rounds: about $8 to $15. That makes about **$61 to $97** in all.
