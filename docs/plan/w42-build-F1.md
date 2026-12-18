# W42 F1: the final review's non-blocking items

Work in E:/coding/reins-wt-w42 (branch feat/w42-fixes; you are the only builder). The review is E:/bench/w42-final-out/final.txt; the blocking items and the guard renames are already fixed by the lead (do not redo them). Fix every item of its "Non-blocking" section, with the review's suggested fix unless the code shows a better one:

1. App.tsx's own archive copy: use `archiveWithUndo` from ContextMenu.tsx; drop the `flash` alias if nothing else needs it; `chatItems` reuses `archiveWithUndo`'s helpers instead of repeating them.
2. Unsent text: clear a chat's unsent text when the chat is deleted, and prune once when the state loads (`pruneUnsent`).
3. Tab pruning uses the archived flag, not the status.
4. server.ts chat delete: database delete first, then drop the chat from the map.
5. "session" on screen: `Chat.tsx:71,76` `(session)` labels together with the regex at `TextTab.tsx:501`; the 404 text `No such session.` -> `No such chat.`
6. Archive edge cases: a refused send does not clear the archive; a message that arrives by a channel or the scheduler unarchives the chat (same place a normal message does, one shared path).
7. Roles section shows `Saved.` like the other settings (useSaved).
8. `App.tsx:255` swallowed `/api/state` error goes to `say` (red).
9. Accessibility: the page menu has a name; while a menu asks to confirm, its words are in the menu's aria-label; after Close tab, Archive or a refused Delete from a menu, focus goes to the next tab or row (never body); KeysDialog focuses once on open and has a Close button; the Stop buttons' title says `Stop (Esc)`.
10. `growthRows.test.ts:52-56`: assert the exact list of button names for a user message.
11. Leftovers: move `InspectorToggle` out of Activity.tsx to its own file or TextTab.tsx; KeysDialog's playbook keys read from the same source as the shortcuts (no hand copy).

Rules: write each test first and see it fail where the item is a behaviour. If packages/core/test/no-kind-branch.test.ts flags a line you changed for a real reason, update that exact entry in packages/core/test/no-kind-branch.allow.json (never rename code to dodge it). Do not commit, push or run npm ci/install. Runs in the foreground, one file at a time: `npm run build` then browser tests with `CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=threads --maxWorkers=1`, other tests `--pool=forks --maxWorkers=1`. Run every test file you touch, the guard tests (packages/core/test/no-*.test.ts, packages/server/test/no-*.test.ts), menus/tabs/chat-actions/archive/settings browser tests, and all app tests once at the end. Headless only. Typecheck `node node_modules/typescript/bin/tsc --noEmit -p .` and `-p packages/app`; eslint on changed files. Plain short words on screen, no em dashes. Never read a home folder, `.env`, auth files or tokens. Write docs/plan/w42-report-F1.md and end with files changed, tests with counts, anything not done and why.
