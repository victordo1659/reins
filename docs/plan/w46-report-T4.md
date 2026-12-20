# W46 T4 report

## Files changed
- `packages/app/src/FrontDoor.tsx`: `newestChatIn(sessions, cwd, liveOnly = false)` and a small `PickFolder` component (the folder buttons, or "No folders yet." and **Open a project folder**).
- `packages/app/src/Rail.tsx`: prop `recent`; the "Recent folders" button (`down` icon, `.ibtn`, so no css change) opens the row menu: one item per folder, a rule, "Choose another folder" (Ctrl+O).
- `packages/app/src/App.tsx`: `recentList`, `pickFolder`; `recent` passed to Rail; Playbooks with no chat shows `PickFolder`; Memory with no open chat shows `PickFolder` (lead fix 1, app only, no server edits).
- `packages/app/test/frontDoor.test.ts`: `newestChatIn` cases.
- `packages/server/test/recent-folders.browser.test.ts`: new.
- `menus.css` not touched.

## Tests run
- `frontDoor.test.ts`: 23 passed (2 new).
- `recent-folders.browser.test.ts`: 2 passed.
- `tabs.browser` 1, `front-door.browser` 3, `command-bar.browser` 1: all passed.
- Guards: `no-kind-branch` 30 (core + server projects), `no-style-literal` 10, `no-cli` 3, `no-emdash` 1, `no-login` 13, `no-memory-name` 4, `no-provider-name` 3, `tokens.test.ts` 51: all passed. The kind-branch allow list needed no change.
- All app tests: 138 files, 1728 passed.
- `tsc -p .` and `tsc -p packages/app`: clean. eslint on the changed files: clean.
- Failed before my change: not shown. I wrote the tests first but did not run them red, since the helper did not exist yet (the unit test would only fail on the import). The browser test failed on its first run for test reasons (below), not for a missing feature.

## Done differently
- After a Playbooks pick the app also sets the `blocks` tab (as `goSide` does). With only `setSide('playbooks')` (the plan text) the playbook list did not show.
- `liveOnly` means not archived and not closed. Playbooks uses the plan's rule (newest not archived, else newest archived); Memory uses `liveOnly`, so a folder with only archived chats starts a new chat.
- Memory with no open chat is hard to reach in a browser (a closed tab still has a live chat). The test archives the only chat of a folder, picks the folder in Memory, checks one `POST /api/sessions`, and checks no non-GET `/api/memory*` or `/api/check` request is sent. The "newest live chat is selected" branch of Memory is covered by the `newestChatIn` unit test only.
- The test adds the per-folder + chat in folder A (not B), so B's newest chat stays the one seeded.
