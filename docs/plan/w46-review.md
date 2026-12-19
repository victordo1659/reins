**Verdict: build after fixes.** I found 4 blocking issues; the rest is sound. Every line number I checked in the plan's section 2 is right: server.ts `:1652-1671`, `:1886-1926`, `:2036`, `:2068`, `:2095-2123`, `:2128`, `:2444`; loader.ts `:357`, `:369`, `:469`, `:511-534`; shared.ts `:60-84`, `:131-148`; paths.ts `:164-213`; fileio.ts `:51`, `:133-141`; store.ts `:144-181`, `:250-254`, `:457`; and the app lines (FileViewer `:64`, CommandBox `:6` and `:26`, commandBar `:37`, `:47`, `:51-52`, App `:383-391`, `:415-455`, `:576`, `:617`, `:647`, `:684`, Chat `:61`, `:189-195`, `:231`, FeedView `:25`, `:116`, `:130`, Rail `:57`, `:64`, FrontDoor `:24-31`, ContextMenu `:10`, `:58`, viewHash, Activity). One fact is incomplete, see B1.

The core-route guard and the auth checks are right (checked in code). Mod routes run only at the last 404 (`server.ts:2036`), after Host, Origin and token (`:2098-2111`). Every core first segment is a quoted literal or a `\/api\/x` regex in server.ts, so the exact-list test can find them all. None of them is `search` or `files`. The wave file tables do not collide; the shared allow list is covered by the lead re-sync rule.

## BLOCKING

**1. T5 opens far more than Memory reads.** Checked in code.
- `isOpenFolder` (`server.ts:1434`) also guards `PUT /api/memory/folder` (`:1483`) and `GET` and `PUT /api/check` (`:1788`, `:1797`). The `PUT /api/check` route saves a check command for a folder.
- `memory.ts` `isOpen` (`:231`) guards every write: `refusal` `:357`, `route` `:364` (items, edit, hide, undo, actions), `callTool` `:538`, and auto at `:779`.
- `auto-jobs.ts:9` and `:70`, `:88` read the "open session" refusal as "chat closed, stop". With T5, auto jobs would keep writing notes for archived chats.
- `view` (`:556`, `:567`) would start a memory backend for an archived folder, and `release` (`:546`) stops it again, over and over.
- Drafts keep their own `openCwds` check (`drafts.ts:44`), so tidy and the ledger still refuse that folder. The page would half work.
- **Fix:** drop the server.ts and memory.ts edits from T5. Do Memory like Playbooks, in the app only. With no open chat, show the recent folders. A pick selects that folder's newest live chat, else runs `start(cwd)`. Reuse `newestChatIn` with a live-only flag. Move this into T4, which already has the folder pick and App.tsx in wave 1. In the browser test, check that no `PUT /api/check` or memory write is sent.

**2. The `.env` refusal can be bypassed through a link inside the folder.** Checked in code for `confine`; the bypass itself is from reading only.
- `confine` gives back the real path (`paths.ts:209`, `:213`), and the plan says "a link that stays inside the folder reads". So `notes.txt -> .env` would read `.env`, because the secret table only looks at the name that was asked for.
- **Fix:** test the secret table against the requested name and against `basename(c.abs)`. Compare without case on win32 (`.ENV`, `ID_RSA`).
- Add `.git-credentials` and `.pypirc` to the table.
- Tests: a link `notes.txt` pointing to `.env` gives 400; `.ENV` gives 400.

**3. Esc in the file view stops a running chat.** Checked in code.
- Chat's Esc listener (`Chat.tsx:156-169`) sits on the window, in the capture phase, and is active whenever the chat is busy and on the Chat tab. It fires before the file view's own Esc handler. If the focus is on the page body, Esc closes the file and also stops the chat.
- **Fix:** in T7, add `file != null` to that effect's early return and to its deps.
- Browser test: with a busy chat (testEngine holding a turn), open a file, press Esc. The file closes, no `/stop` request is sent, and the chat is still running.

**4. A test written first cannot fail for the right reason.** Checked in code.
- `fileViewer.test.ts` renders with `renderToStaticMarkup` (`:15`), and the app tests have no DOM. The `FileViewer` effect never runs there, so "a rejected read shows the alert line" cannot be unit tested.
- **Fix:** add an `{ error: string }` reply to `FileReply` and draw the alert in `FileBody`. Unit-test `FileBody`. The browser 500 case covers the effect.

## Non-blocking (fix in the plan text)

- **`toolProblems` is shared** by `scheduler.ts:10` and `channel.ts:13`. If routes go into it, scheduler and channel mods pass the check and then fail in `registerRoute`. Also:
  - `:134` loops over `.tools!`, which throws for a routes-only mod;
  - `providesProblems` takes one `need`, so a routes-only mod gets "lists nothing".
  
  Fix: give `toolProblems` a `keys` argument, and only tool.ts passes `['tools','routes']`. Test that a scheduler mod listing `routes` is refused. (checked in code)
- **Route names:** `NAME` (`shared.ts:42`) allows capitals and `_`, but the URL pattern is `[a-z][a-z0-9-]`. A name like `Toy_x` loads and can never be reached. Check route names with the URL pattern. (checked in code)
- **`dir=''`:** `confine('')` refuses an empty path (`paths.ts:41`). Map `''` to `'.'`. (checked in code)
- **Back for files:** `newEntry` (`viewHash.ts:33`) must compare `f` too, or Back will not close the file. Also, `show()` (`App.tsx:315-323`) must clear `f` the way it clears `changed`, or a search hit opens behind a file. (checked in code)
- **Refusals vs. errors:** say which layer handles what. A 400 refusal goes to the toast and back to the chat; any other failure shows the alert line. As written, both hook the same promise. (from reading only)
- **Search cost test:** 20,000 small rows do not show the real cost. `json_extract` parses every engine row, including big tool results, and `node:sqlite` blocks the server while it runs. Add about 2,000 rows of 100 KB `tool_result` to the cost test. (from reading only)
- **Case and snippet position:** SQLite `lower()` folds ASCII only, and JS `toLowerCase` can change the length of a string, so `at` can drift on non-ASCII text. Work out `at` from the found text itself. (from reading only)
- **"In chats" heading:** `CommandBox` shows no group headings, only `hint ?? group` (`:31`), so "In chats" never shows. Either add one heading row or drop the claim. Also hide "Nothing matches." (`:34`) while a search is waiting. (checked in code)
- **Guards to run:** add `no-emdash.test.ts` (it covers `.md` and `.json` under src, so the README and mod.json) and `no-style-literal.test.ts` (it reads every `mod.json`) to the run list. (checked in code)
- **mod.json shape:** copy `"reins": 1`, `version` and `description` from `mods/fetch/mod.json`. The plan's tables leave them out. (checked in code)
- **Mods page:** the two new mods will show under the tool group's label "Agent tools" (`tool.ts:7`), though they add no agent tools. Accept it or say so. (checked in code)
- **"Saved.":** W46 adds no setting, so the rule does not apply. Say that in the plan so a builder does not invent one.

## Summary

1. Verdict: build after fixes.
2. Code facts: true at every line I checked; one is incomplete (the other `isOpenFolder` users, B1).
3. The route seam is safe: core wins, auth runs first, core names are refused at load.
4. B1: T5 widens memory writes, `/api/check` and auto jobs. Make it app-only and fold it into T4.
5. B2: a link inside the folder gets past the `.env` table. Check the real path's name too, without case.
6. B3: Esc in the file view stops a running chat. Guard the Esc effect.
7. B4: the FileViewer test cannot fail. Move the error into `FileBody`.
8. Waves: no file collisions; the allow list is the lead's.
9. Builder traps: shared `toolProblems`, route-name pattern, `dir=''`, `newEntry` and `f`, the heading claim.
10. Add `no-emdash` and `no-style-literal` to every task's runs, and big rows to the search cost test.