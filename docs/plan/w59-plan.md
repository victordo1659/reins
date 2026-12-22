# W59 "The small leftovers": plan

Branch feat/w59-leftovers from main. No code was changed and nothing was run: all facts come from reading the code at 7aae86db. Line numbers move as people edit, so find the named function, not the number. Paths are short: `server/` is packages/server/src, `app/` is packages/app/src, `server/test` and `app/test` are the test folders of the two packages.

## 1. What is there today

| # | Ask | State | Where |
|---|---|---|---|
| 1 | Limits in one place | **open**. The limits sit in three Settings sections, and eight have no page at all | section 2.1 |
| 2 | Several windows | **half there**. Chats, answers, titles and pins reach every window. Layout, drafts, alerts and archive do not work well, and the desktop app cannot open a second window | section 2.2 |
| 3 | `--no-app` | **done**: `reins serve` | section 2.3 |
| 4 | Live size and cost | **done in W55** | section 2.4 |
| 5a | "Earlier version" built on every draw | **open** | app/FeedView.tsx:198-207 |
| 5b | Hidden chat left out of the Inbox count | **open** | app/Panes.tsx:114, app/App.tsx:714 |
| 6 | Sizes of the first request | **open** | section 2.6 |

So points 3 and 4 need no builder.

## 2. Decisions

### 2.1 Limits

Every limit a person can set today. "None" is what is stored when nothing is set.

| Limit | Key (server/settings.ts line) | None is | Shown today |
|---|---|---|---|
| Dollars per chat | `chatCapUsd` (32) | 0 | Safety > More, RestoreSettings.tsx:65-75 |
| Model calls per reply | `maxCallsPerTurn` (46) | 0 | **no page**, though loop/engine.ts:827 says "the per-reply limit in Settings" |
| Goal rounds | `goal.rounds` (88) | 0 | Providers, settings/providers.tsx:91 |
| Fix rounds per parallel copy | `parallel.fixRounds` (79), **default 3** | 0 | Providers, settings/providers.tsx:93 |
| Fix tries per task | `jobs.fixTries` (74) | null | no page, only PUT /api/jobs/settings |
| New directions per failed task | `jobs.redirects` (75) | null | no page, same route |
| Dollars per scheduled run | `cron.capUsd` (154) | 0 | no page, no route |
| Dollars a day, all scheduled runs | `cron.dayUsd` (155) | 0 | no page, no route |
| Minutes per scheduled run | `cron.maxMinutes` (156) | 0 | no page, no route |
| Scheduled runs at once | `cron.maxRunning` (157) | 0 | no page, no route |
| Minutes per background command | `bg.maxMinutes` (198) | 0 | no page, no route |
| Lessons, lesson checks and dollars a day | `learn.dayMax`, `learn.dayPasses`, `learn.dayUsd` (58-60) | 0 | Memory > Learning, LearnedList.tsx:48-52 |

These 14 go on the new page. Not on it:

- **Limits of one item** stay where the item is made: `reins ask --cap`, the cap of one scheduled job, the cap of one parallel run, a playbook's budget.
- **Guards with their own default**: `jobs.stall`, `goal.stall`, `silence.stopSecs`, `autoResumes`, restore point sizes, `jobs.ceiling` and the other machine slots, memory file sizes. They are not "None unless you set one".
- **Helpers**: 2 to 6 per call is fixed in code (server/agent-tools.ts:19). There is no setting, so nothing to show.

The page:

- One entry in `SECTIONS` (app/settings/index.ts:25), after `safety`, group `Safety`: id `limits`, label `Limits`, line "Reins has no limit unless you set one here.", words `limit cap most stop budget dollars minutes rounds tries`. Do not use the words cost, spent, money, tokens, learning, lessons or corrections in it: settingsRegistry.test.ts expects those to find only Usage or Memory.
- Body in a new app/settings/limits.tsx: `Section` with one `Card` per group: Chats, Goals and parallel runs, Scheduled jobs, Background work, Learning. One table in code (`key, label, none, step`) draws all fields.
- A field is empty with the placeholder `None` when the value is its "none". Emptying it saves that value (0, or null for the two `jobs.` keys). For those two, a typed 0 is a real 0: no try at all. A refused value shows the server's words.
- `parallel.fixRounds` shows **3**, because that is its default today. We do not change the default. Its line: "3 unless you change it. Empty is no limit."
- When `jobs.fixTries` is set it is used in place of `parallel.fixRounds` (parallel-wave.ts:207-209). One hint says so.
- The old fields leave Safety, Providers and Memory. Each limit is in one place.

### 2.2 Several windows

What works with two windows now: each has its own stream, so new chats, rows, answers, status and titles reach both. Each keeps its own open chat, page and file in the address (app/viewHash.ts). A pin reaches both (server.ts:370, 2341, 2370).

| What goes wrong | Why | Fix |
|---|---|---|
| Layout saved over each other | one `reins-layout` in localStorage, written on load and on each change (App.tsx:92, 561-564). The last window wins, the other gets the wrong tabs on reload | each window keeps its own copy in sessionStorage |
| No way to open a chat in a new window | no menu item. In the desktop app every new window is refused and http links go to the browser (desktop/main.mjs:133-134) | menu item, and one allowed address in the desktop app |
| Alert though the person looks at Reins | `tell` asks only its own window for focus (App.tsx:144) | ask whether any window of this browser has focus |
| A sent text still stands in the other window | Composer reads the kept text only once (Composer.tsx:86), and the last writer wins (unsent.ts:8) | take the other window's change while this one has no focus |
| Archive, Unarchive and Delete do not reach the other window | only pin and unpin send the `chats` event (server.ts:367-371, 2136-2147) | send it there too |

Left as it is, on purpose:

- **Needs you**: each window counts the chats that are not on its own screen. That is right for that window.
- **Browser and desktop app together**: separate storage, so they do not share drafts, layout or focus. Both alert if the person turned alerts on in the browser too.
- **Two windows, none with focus**: both make the alert with the same `tag` (App.tsx:146), so one browser shows one. For the desktop app I have not checked this.
- **Playbook editor view** (camera and tab) is saved whole per folder: last writer wins. It holds no work of the person.
- A browser allows 6 connections to one address and each window holds one, so about 5 windows per browser. Goes into the README.

How a new window opens:

- Address: `/#token=<token>&s=<chat>&v=sessions&w=1`. `initToken` (app/api.ts:19) takes the token out at once. `writeView` keeps parts it does not know (viewHash.ts:23-24), so `w=1` stays.
- The new window shows the full app with only that chat open. The chat stays open in the first window too.
- `noopener` is needed: without it the browser copies sessionStorage, and with it the first window's layout.
- Desktop: the handler still answers `deny` always. For our own address with `w=1`, main.mjs makes a normal `BrowserWindow` and loads the address. That needs no special child window rules of Electron. Such a window really closes, it does not go to the tray. Quitting Reins, or closing the main window with the tray off, ends it too.

### 2.3 `--no-app`

Nothing to build. `reins serve [--port <n>]` starts only the server, prints the address and opens nothing (server/cli/serve.ts:76-83; `open` is passed only for the bare `reins`, line 70). opener.test.ts pins it and README.md:311 says it. The desktop app has `--hidden` (desktop/tray.mjs:119): tray and server, window made but not shown. A server without Electron is what `reins serve` is for.

### 2.4 Live size and cost

Nothing to build. After each model call the engine reports cost, size and window (loop/engine.ts:873-875). The server sends `event: call` (server.ts:2361-2364), and the status bar shows "Chat 12% full" and "$0.03 so far" (StatusBar.tsx:29-30, 253-265). Known edges:

- The bar shows the focused chat only, not the other split panes.
- Between two calls the size does not hold the newest tool results yet.
- A provider that sends no usage gives nothing to show.

### 2.5 The two faults

- **5a**: `past()` calls `pastFeed` in the draw of `Feed`, so an open "Earlier version" is built again on each new row. Move it into a small component with `useMemo`. The key must be the chat id, the first and last `seq` and the row count, not the `Fold` object: folds are made new on every row (Chat.tsx:125).
- **5b**: `Panes` knows that it shows one pane (`small`, line 114) and App does not. Panes tells App, and `onScreen` then leaves out the panes without focus.

### 2.6 Sizes of the first request

What the 17,000 is made of cannot be read from the code: it depends on the owner's files and tools. W58's cut of the MCP names saved only 74 tokens with everything else, so the names of MCP tools are probably not the big part. Also, W58 counted characters / 4, and names and paths cost more tokens than that. The script must show both.

Two pieces:

1. **A hook in the engine**, off unless `REINS_SIZES=1`, in the way of server/trace.ts. For the first model call of a chat it writes lines to stderr that start with `size `. Numbers and fixed words only.
2. **scripts/prompt-sizes.mjs**, which the lead runs by hand. It first runs `status` of the built CLI and stops unless that says "Reins is not running" (cli/status.ts:17), so it never touches a running server. Then it runs `ask yo --no-review` in the current folder with `REINS_SIZES=1`. It prints only lines that match `^size [a-z0-9 .,:/%()-]+$` in any case, and drops everything else, the reply too. If none came it says so and exits 1.

The lines, each with characters and characters / 4:

- first line, work rules, each guidance text by number
- each project file by number, never its name
- the names block: one line per kind with size and number of names, the counts line, pinned texts
- memory block, trust note
- each fixed loop tool by name (Read, Write and so on), each other tool as `tool 1`, `tool 2` in the order sent, and all tools together
- all messages together (the message, and the suggestion note if there is one)
- the whole body as sent, in bytes
- the provider's own count: input + cache read + cache write, and its ratio to characters / 4

It makes one real, paid model call and leaves one chat "yo" in the list. The lead tells the owner before running it.

## 3. Tasks (one wave, three builders, no shared files)

Rules for all: headless only, temp homes, never `~/.reins`, no new dependency, keep CRLF. Do not edit no-kind-branch.allow.json: the lead does. Browser tests use the built app, so builders write them and the lead runs them after the build. The builder says which tests they saw fail first.

### T1. Limits page, and the server's `chats` event (builder A)

**Files**: server/server.ts, server/learn-words.ts, server/cli/ask.ts, app/settings/limits.tsx (new), app/settings/index.ts, app/settings/providers.tsx, app/RestoreSettings.tsx, app/LearnedList.tsx, README.md, and the tests below.

**Change**

1. server.ts:169 `RESTORE_KEYS`: add `maxCallsPerTurn`, `bg.maxMinutes`, `cron.capUsd`, `cron.dayUsd`, `cron.maxMinutes`, `cron.maxRunning`, `jobs.fixTries`, `jobs.redirects`. GET and PUT follow by themselves; the checks in settings.ts stay.
2. The page of section 2.1. Reuse `Section` and `useSaved` (settings/Section.tsx) and `Card` (app/parts.tsx:71).
3. Remove the moved fields: RestoreSettings.tsx:65-75; providers.tsx:91 and 93-94, and in the hint on line 92 the words about rounds; the `NUMBERS` of LearnedList.tsx:48-52 with the drafts that only they use.
4. Words: learn-words.ts:16 ends with "Change the limit in Settings > Limits." The `--cap` help in cli/ask.ts:22 says "(default: Settings > Limits)".
5. README: line 6 and line 298 say $2, but the default is no limit (settings.ts:32). Correct both and point to Settings > Limits. Line 328: the four `cron.` settings now have a page. Add "Open in new window" with the 5 window note.
6. server.ts:367-368: call `pinsChanged()` after `setArchived` in `close` and `unarchive`. In the DELETE route, after `sessions.delete`: `for (const f of pinSubs) f();`.

**Tests that fail first**

- app/test/limits.test.ts (new): a value of 0, or null for the two `jobs.` keys, shows an empty field with placeholder `None`; `parallel.fixRounds: 3` shows 3; emptying a field saves 0 or null; a typed 0 in `jobs.fixTries` saves 0 and shows 0; a refusal shows the server's words.
- server/test/restore-routes.test.ts: the eight new keys are in the GET, with 0 or null in a new home, and the PUT saves each.
- server/test/chat-pin.test.ts: archive, unarchive and delete each send one `chats` event to an open stream.

**Tests to update**

- restore-routes.test.ts:176 (key list) and :180 (`jobs.fixTries` is taken now: use `jobs.stall` for the 400), kinds-w32.test.ts:242 (`cron.capUsd`: use `cron.deliver`), learn-words.test.ts:16.
- app: settingsRegistry.test.ts (ids and labels), learned.test.ts:121-134, w5Settings.test.ts:112-124 if it names the moved field.
- browser: chat-cap.browser.test.ts:85-103, goal-chip.browser.test.ts:119-123, settings.browser.test.ts:146 (page height, now with Limits) and :215-226.

**Done**: each of the 14 limits is on the Limits page and on no other Settings page. A new home shows None in all but fix rounds (3). No default in settings.ts changed.

### T2. Windows and the two faults (builder B)

**Files**: app/App.tsx, app/layout.ts, app/Panes.tsx, app/FeedView.tsx, app/Composer.tsx, app/unsent.ts, app/notify.ts, app/api.ts, app/ContextMenu.tsx, desktop/main.mjs, desktop/tray.mjs, and the tests below.

**Change**

1. **Layout.** layout.ts gets `windowStore(tab, shared, own)`, a `Store` over sessionStorage (`tab`) and localStorage (`shared`). `own` is the chat id when the address has `w=1`, else null.
   - Read: `tab` first. If it has nothing: `shared` when `own` is null, else for `LAYOUT_KEY` the text of `one([own], own)` and null for other keys.
   - Write: `tab` always, `shared` only when `own` is null.
   - App.tsx makes it once at load and uses it at lines 92 and 562 in place of localStorage.
2. **Menu.** api.ts: `openChatWindow(id)` builds the address of section 2.2 with `URLSearchParams` and calls `window.open(url, '_blank', 'popup,noopener,width=1100,height=800')`. ContextMenu.tsx:89 `chatItems`: "Open in new window" before Pin, not for an archived chat. The tabs, the chat list and the Agents board all use `chatItems`, so this is the only place.
3. **Desktop.** tray.mjs: pure `opensWindow(url, address)`: true only when both parse, the origins are equal and the hash has `w=1`. main.mjs: move the open handler, the `will-navigate` guard and the Ctrl+W line (133-139) into `guard(w)` and use it for `win` and for each new window. In the open handler: if `opensWindow(url, address)`, make a `BrowserWindow` with the same look, 1100 x 800, min 900 x 600, `guard` it and `loadURL(url)`; else `external(url)`. Always return deny. In smoke, make none. Never send an address of our own origin to `external`: it can hold the token.
4. **Alerts.** notify.ts: `holdFocus()` holds a shared Web Lock `reins-focus` from `focus` to `blur` (and at load when the page has focus). `otherFocused()` asks `navigator.locks.query()` and is true when more of these locks are held than this window's own. Without `navigator.locks` it is false, as today. In App.tsx:143 `tell` keeps its own check, calls `notes()` **at once** (the caller changes the state right after, line 153), and shows them only if `otherFocused()` is false.
5. **Drafts.** unsent.ts: `onUnsent(id, f)` listens to the `storage` event for that chat's key and returns the function that stops it. Composer: when it fires, the window has no focus and no edit is on, `setText` to the new text or empty. This cannot loop: writing the same value again sends no event.
6. **5a.** FeedView.tsx: a component `PastRows` holds `useMemo(() => pastFeed(sess, rows), [sess.id, rows.length, rows[0]?.seq, rows.at(-1)?.seq])` and draws the pieces as `past()` does now.
7. **5b.** Panes.tsx: new prop `onOne(small: boolean)`, called in an effect on `[small]`. App.tsx keeps it in a state `onePane`. Line 714: a pane that is not in focus counts only when `!onePane`.

**Tests that fail first**

- app/test/layout.test.ts: two windows (two `tab` stores, one `shared`) each read back their own layout; a window with `own` starts with that one chat and never writes `shared`; a new normal window starts from `shared`.
- app/test/notify.test.ts, with a fake `navigator.locks`: another window's lock gives true, only our own gives false, no `locks` gives false.
- app/test/unsent.test.ts: `onUnsent` fires for its own chat only, with the text and with empty.
- app/test/replaced.test.ts: with a fold open, drawing `Feed` again with new `Fold` objects of the same rows does not build the past feed again; one more row in the fold does.
- test/desktop-tray.test.ts: `opensWindow` is true for our address with `w=1`; false for our address without it, for another port, for another site with `w=1`, and for text that is no address. From the text of main.mjs: the handler has no `action: 'allow'`.
- server/test/windows.browser.test.ts (new, headless): two pages in one browser context. "Open in new window" gives a page with that chat only and no token in its address. After a layout change in each, a reload of both keeps each layout. A text sent in one empties the box in the other. With `document.hasFocus` stubbed as in notify.browser.test.ts, a question makes no alert in a page without focus while the other has it, and one when neither has.
- server/test/split-small.browser.test.ts: in the small window, a waiting chat in a hidden pane is in the Inbox count; in the big window it is not.

**Tests to update**: browser tests that write `reins-layout` into localStorage after the app was open once in that page. sessionStorage is read first now, so they must write both. They are park.browser.test.ts:61-90 and split-small.browser.test.ts:56 today. Any test with the full list of chat menu items.

**Done**: the tests above. Two things only a person can see, for the owner to try: the new window in the packaged desktop app, and alerts there with two windows.

### T3. Size script (builder C)

**Files**: server/loop/sizes.ts (new), server/loop/engine.ts, scripts/prompt-sizes.mjs (new), server/test/sizes.test.ts (new).

**Change**

1. loop/sizes.ts: `sizeLines(parts, req)`, pure, returns the lines of section 2.6. `parts` is the argument of `systemPrompt` (engine.ts:775) and `req` the `ModelRequest` (837). Work from the parts, not by cutting the finished system text: a project file can hold the same headings. In the names block, a kind's word is printed only when it equals a `group` of `SOURCES` (server/finder.ts:209); any other line counts to the kind above it. No list of kinds in this file.
2. engine.ts: read the environment once per chat when the engine opens. On the first call only, write the lines before line 847. In `watched.send` (375) write the length of the body. After line 874 write the provider's count. Retries do not write again. Off, nothing else runs.
3. scripts/prompt-sizes.mjs as in 2.6. It takes no arguments. Its first comment says: build first, close Reins, run it in the folder to measure, it costs one call.

**Tests that fail first** (server/test/sizes.test.ts, temp home, fake provider)

- Put a different marker word in each place a person's text can be: folder name, project file name and text, USER.md, project memory, a skill's name and text, an MCP server and tool name, the message. With `REINS_SIZES=1` no marker is in the output, and every line passes the script's pattern.
- The parts plus the joins add up to the length of system and tail.
- Two calls in one chat give one set of lines. Without the variable there is no line.
- The script, with a fake CLI file: when `status` says something runs, it exits 1 and never runs `ask`; text on stdout and other lines on stderr are not printed. For this the script exports its function with the CLI path as an argument.

**Done**: the tests, and prompt-size.test.ts gives the same number as before.

## 4. After the wave (lead)

1. Merge A, B and C. No file is in two of them.
2. One after the other, never together: typecheck, the touched unit tests, no-kind-branch.test.ts (add to the allow list only for plain words in the changed lines), then the build, then the touched browser tests and the headless desktop smoke.
3. CHANGELOG: Limits page, open in new window, the two faults, archive and delete reach every window.
4. Tell the owner about the one paid call, ask them to close Reins, and run `node scripts/prompt-sizes.mjs` in the folder where "yo" was measured. Check that the provider's count is near 17,000. If it is not, `ask` sends something else than the app does, and the table must not be used. The next cut is its own piece of work.

## 5. Open choices

| Choice | Pick | Other way |
|---|---|---|
| Fix rounds has a default of 3, but "None" is the rule | Show 3, change no default | Default 0. That changes how parallel runs end, so the owner decides |
| `jobs.fixTries` and `jobs.redirects` on the page | Yes: they exist and are None by default | Leave them to the API. Two fields fewer, and fix tries is close to fix rounds |
| Old places of the moved fields | Gone, the search box finds Limits | One line there that points to Limits |
| Open in new window | The chat stays open in the first window | Close its tab there (move) |
| What the new window shows | The full app with one chat | Only the chat, with no side list. More work |
| Closing the main desktop window with the tray off | Ends Reins and the other windows, as closing does today | Stay until the last window closes |
| Browser and desktop app both alert | Leave it: alerts in the browser are off unless turned on | The server picks one window. Needs a new route |
| `reins --no-app` | Do not add it | Another name for `reins serve` |
| Size and cost in the other split panes | Leave it | A small line in each pane |
| Names of tools in the size output | Only the fixed loop tools, others by number | Print all names. Easier to read, but they can be the person's own |

---

## Lead fixes after the review (these win over everything above)

The whole review is in docs/plan/w59-review.md. Read the points of your task there.

**T1**
1. The page's line is "Empty means no limit." Not "Reins has no limit unless you set one here."
2. `jobs.redirects`, hint: "Empty: no new directions while Fix rounds is the limit, else no limit." The hint at `jobs.fixTries` says that setting it also lifts that. No engine change.
3. `max` 10 on `jobs.fixTries`, `jobs.redirects` and `parallel.fixRounds`, with the range in words.
4. `jobs.groups` stays off the page: it is a map, not one number. Name it in the report.
5. `chat-pin.test.ts:58` becomes 2 events. `settings.browser.test.ts:26-27` gets Limits too.
6. Look: big, round, few things at once. If 14 fields make one long wall, fold the last groups with the shared parts. Take a picture at 1600x900, dark and light, into docs/plan/w59-shots/, and look at it.

**T2**
1. App.tsx:300: test and use `view.current.selected` instead of `id` in the `gone` branch. Browser check: delete an open archived chat, and the front door shows in both windows.
2. 5a: the test goes in a new file with the small hook store of learned.test.ts:15-26 and a keyed `useMemo`, and counts calls to a mocked `feed`.
3. park.browser.test.ts and split-small.browser.test.ts need no storage change; split-small only gets the Inbox check.
4. windows.browser.test.ts stubs `document.hasFocus` for the draft check too; for "neither has focus" it also fires `blur`.
5. The "no `action: 'allow'`" check is a guard, not a test that fails first.
6. Never start the desktop app or its smoke. `node --check` and the pure test only.
7. The token never stays in an address, a log or an error text.

**T3**
1. A head in the names block is a line that starts with `<group>:` or `<group> (`. Test with an MCP server and a playbook, and check both sizes.
2. Also: `agent-tools.test.ts` failed once on 2026-12-23 and passed on its rerun. Run it ten times, one after the other. If it fails, find the cause and fix it; if not, say so.

**All:** `--no-app` and live size and cost are done already: build nothing. Leave `no-kind-branch.allow.json` to the lead: put the exact lines in the report.
