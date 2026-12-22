# W53 T8: front door and Welcome

## What changed

- `FrontDoor.tsx`: built from the page parts.
  - The sentence is the one `h1`, and "Open a project folder" is its main action at the right. It goes under the title when the page is under 640 px.
  - Recent folders are one card with a row per folder: name, path, chats and age, chevron.
  - The three promises are a short bulleted list. The logo, No AI line, path box and suggestions stay. The page is left aligned in the 880 px column, no longer centred.
- `front-door.css`: rewritten to only what the page adds to `parts.css`.
- `PickFolder`, `recentFolders`, `newestChatIn` and `aiLine` are unchanged.
- "Open Settings" already landed on Providers (T1b). No change was needed.

## Tests

Seen failing first, on the old code:

- `frontDoor.test.ts`: the 2 new or rewritten cases (one `h1` with the main action; recent folders in one card).
- `front-door.browser.test.ts`: the new 1100x760 case (no `h1`), and the first case with its new row locator.

"Open Settings lands on Providers" was not seen failing: it already worked.

Final results, one file at a time:

| File | Passed |
|---|---|
| `packages/app/test/frontDoor.test.ts` | 24 |
| `packages/app/test/login.test.ts` | 11 |
| `packages/app/test/tokens.test.ts` | 54 |
| `packages/app/test/plainWords.test.ts` | 15 |
| `packages/core/test/no-kind-branch.test.ts` (run with `--pool=forks`) | pass (the output tail shows 30 tests in 2 files) |
| `packages/server/test/front-door.browser.test.ts` | 4 |
| `packages/server/test/folder-box.browser.test.ts` | 1 |
| `packages/server/test/firstrun.browser.test.ts` | 1 |
| `packages/server/test/recent-folders.browser.test.ts` | 2 |
| `packages/server/test/start-panel.browser.test.ts` | 5 |

Both typechecks and eslint on the changed files are clean. After those browser runs, one CSS line changed (the bullets); only the front door browser test and `tokens.test.ts` were run again.

Test updates:

- `front-door.browser` and `folder-box.browser`: a recent folder's button is now named by the folder name only. The path and words sit beside it in the row.
- `recent-folders.browser`: it failed because the menu beside New chat now ends with "Start page" (added by T1b, plan 3.1). I added that item to the expected list.

## Done differently or not done

- `Welcome.tsx` and `start-panel.css` are unchanged. The new text and control sizes reach them through the tokens, and the Welcome rules live in `modstore.css`, which T8 may not edit. I did not take a screenshot of the Welcome or the start panel to check this by eye.
- I looked at dark screenshots of the front door at 1100x760 and 1280x720, taken before the bullets were added. Light theme was not looked at. I did not open the Hermes images; the sizes follow the plan's lead fixes.
- `front-door.css` was written with LF line endings in the working copy. Git stores it as LF either way, so the commit is not affected.
- No lines needed for `no-kind-branch.allow.json`.
- `docs/plan/w53-plan-brief.md` and `w53-review-brief.md` were already modified when I started. I did not touch them.
