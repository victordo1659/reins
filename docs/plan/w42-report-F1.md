# W42 F1: the final review's non-blocking items

Branch feat/w42-fixes. Nothing committed or pushed.

## Done, by item

1. **Archive copy.** App.tsx's own `archive` is gone; the command bar uses `archiveWithUndo`. The `flash` alias is gone (`say` everywhere). `chatItems` uses module helpers `changed` and `fail` shared with `archiveWithUndo`.
2. **Unsent text.** Delete clears the chat's text (`clearUnsent` in `chatItems`' remove). `pruneUnsent` runs once when the state is ready.
3. **Tab pruning** uses `archived`, not the status. An archived chat opened from its fold gets no tab.
4. **server.ts delete:** the database delete first, then the map.
5. **"Session" on screen:** `(this chat)` in the picker labels, the regex in TextTab.tsx, and `No such chat.` on the delete route. The other `No such session.` texts are API errors a person does not see in the app, so I left them.
6. **Archive edge cases.** A message the person sent clears the archive from one row listener in server.ts (any way in: app, channel, CLI). A refused send writes no row, so it stays archived. The old line in the `message` action is removed. The scheduler only starts new chats, so it had nothing to unarchive.
7. **Roles** shows `Saved.` (`useSaved`; `save` now returns whether it worked).
8. **`/api/state` error** goes to `say`.
9. **Accessibility.** The menu is named `Actions`; while it asks, its words are the aria-label. After Close tab, Archive or a refused Delete the focus goes to the next tab or row (a confirmed Delete now returns focus to the row, so a refusal leaves it there). KeysDialog focuses once, has a Close button, and Tab moves between the dialog and Close. The Stop buttons say `Stop (Esc)`.
10. **growthRows test** asserts `['Copy message', 'Edit', 'Resend']` (the test's context now has edit and resend, so the buttons exist).
11. **Leftovers.** `InspectorToggle` is in TextTab.tsx. The Playbook keys in KeysDialog come from `keyWords` in keys.ts (same table as the keys). Some words changed because they are now exact: Delete shows `Delete, Backspace`, redo shows `Ctrl Shift Z, Ctrl Y`, zoom shows `Ctrl =, Ctrl Shift +, Ctrl -`.

Guard list: updated the `stop` entries for App.tsx, Composer.tsx and RunLine.tsx (lines changed for a real reason) and added one `done` entry for `archiveWithUndo(id, done?)` in ContextMenu.tsx. No code was renamed to dodge it.

## Files changed

- packages/app/src: App.tsx, ChatTabs.tsx, Chat.tsx, Composer.tsx, ContextMenu.tsx, KeysDialog.tsx, RunLine.tsx, TextTab.tsx, Activity.tsx, keys.ts, settings/roles.tsx
- packages/server/src/server.ts
- Tests: app/test/growthRows.test.ts, app/test/keys.test.ts, server/test/chat-archive.test.ts, menus.browser, chat-actions.browser, command-bar.browser, roles-real.browser, smoke.browser, canvas-chips.browser
- packages/core/test/no-kind-branch.allow.json
- docs/plan/w42-report-F1.md

## Tests (all green at the end)

- `npm run build` ok. `tsc --noEmit` for `.` and `packages/app`: clean. eslint on every changed file: clean.
- Red first, seen failing: growthRows (exact names), chat-archive (refused send stays archived, `No such chat.`).
- Guards: no-kind-branch 30 of 30 (core and core-copy), no-style-literal 10, no-cli 3, no-emdash 1, no-login 13, no-memory-name 4, no-provider-name 3.
- Browser, one file at a time: menus 1, tabs 1, archive 1, list-menus 1, chat-actions 7, command-bar 1, settings 2, roles-real 1, smoke 3, canvas-chips 3, front-door 3, unsent 1, plain-words 1, live 1, agents 1; app browser files: draft-roles 5, mcp-address 6, media-actions 4, media-settings 6, parallel-rerun 3, read-aloud 9, roles-settings 6, tool-media 3, voice-input 8.
- Other: chat-archive 7, login 24, keys 17.
- All app tests (not browser): 126 files, 1628 tests passed.

## Not done, and why

- **Not red first:** the browser checks (menu name and focus, unsent cleared on delete, Roles Saved, Stop title, KeysDialog Close) and `keyWords`. I had already edited the app code when I built it, so the new test lines were only seen green. They do assert the new behaviour.
- **Channel path for item 6** has no test of its own. A channel sends through the same `message` action and the same row, so the one listener covers it.
- Full server suite was not run (only the files above and the guards).
