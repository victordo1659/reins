# W54 plan: the computer tool runs on Cua Driver, as a mod

Second version. The first plan (`w54-old-plan.md`) was a rebuild and is dropped. This one is an import: Cua Driver 0.76.3 does the reading, clicking and checking. Reins adds the download, one short tool, the card, and Stop.

Line numbers are for this branch. "Read" means read in the 0.76.3 source, not run. No acting tool was called.

## 1. The short answer

- **A plain `mod.json` is not enough.** It can start the driver, but it cannot download it, show plain steps, check saved keys, or stop a batch.
- **Pick: one small bundled `tool` mod, `cua-driver`.** It offers one tool, also named `computer`. It talks to the driver through the MCP client Reins already has.
- **Off until the owner adds it.** When on, it covers the old `computer` tool. Remove it, or let it fail to load, and the old one is back.
- **The agent sees about 580 tokens**, not 7,089 (five driver tools) or 39,252 (all 63).
- **Stop needs our code.** The driver cannot be told to stop in the middle of a batch. We end its process.
- **DeskDive is left out** (section 8).

## 2. The lead's facts, checked

| Fact | Result |
|---|---|
| MIT, over 36k stars, from Jan 2025 | Right: 36,738 stars, created 2025-01-31 |
| `run_steps`: 64 steps, wait and expect, stops at the first failure | Right (read). Also 60 s for a whole batch |
| "Over 50 tools" | 63 in 0.76.3 |
| Hermes' copy is the official one | Right: `cua-driver.exe` has the same hash as the one in the release |
| A running daemon is shared | **Not on Windows.** `cua-driver mcp --direct` runs everything in its own process: no daemon, no shared pipe (read) |
| Clicks land in the background | Mostly. Some apps refuse (Electron, LibreOffice). Then it needs the real mouse and keys |
| 0.76.3 is the version to use | Fine, but not the newest: 0.84.0 is out. GitHub marks every release as a prerelease |

One caveat to keep in mind: the authors of a rival tool, HCU, measured Cua Driver at 71.89% on 111 Windows tasks, and their own at 80.86%. Those are their numbers. Section 7 is our own check.

## 3. How far a plain mod.json gets

The `mcp-server` kind gives, with no code: starting the server, env switches, a list of allowed tools, trigger words, find and call.

| Missing | Why |
|---|---|
| The program | No download, no checksum |
| Quiet reads | Every MCP call asks, even a list of windows |
| Plain words | The card shows raw JSON |
| Saved key check, one chat at a time | MCP mods have no such hook. `PreToolUse` can block, but it cannot hold or clean up |
| Stop | Reins stops waiting, but the driver keeps clicking |
| Start only when used | `pool.open` starts every MCP server with each folder's chat |
| One computer tool | Old and new would sit side by side |

So the new mod is a `tool` mod. It reuses `openClient` (`mcp/client.ts`, as `memory-knowl` does), `spawnHeld` and `killTree` (`proc.ts`). The MCP pool does not change.

## 4. The design

### 4.1 Off until added

Today every bundled mod is on unless it is in `disabled-mods.json`. A new manifest field, `optIn: true`, for bundled mods only:

- The mod is off unless the file holds `+<id>`. Add writes that, Remove takes it out.
- It loads after the other mods of its kind, and may cover a **bundled** mod's tool name listed in its own `provides.tools`. The registry already does this and brings the old entry back when the cover goes.
- It shows under Browse in Settings > Mods with an Add button, as a removed mod does today. `reins mods add cua-driver` works too.

No mod is named in core.

### 4.2 The download

- **When:** as soon as the mod is on. `activate` starts it in the background and does not wait. The first call waits for it. A failed download is tried again on the next call.
- **From:** `https://github.com/trycua/cua/releases/download/cua-driver-rs-v0.76.3/cua-driver-rs-0.76.3-windows-x86_64.zip`
- **Checked before unpacking:** 33,423,121 bytes, SHA-256 `736550bb9a846580e5767a11ba3f1cb71890a08e944b3ea32346bbb2d10e6382`. I downloaded it and both match. It holds the MIT licence and third-party notices.
- **To:** `<Reins home>/tools/cua-driver-0.76.3/`, about 85 MB. Unpacked by Windows' own `System32\tar.exe` into a temp folder beside it, then renamed, so a half-done folder is never used.
- **Not in the npm package.** Hermes' copy is never used.
- **Remove keeps the folder**, so Add is quick next time. The README says it can be deleted.

Words:

| Case | Words |
|---|---|
| Offline or blocked | `Reins could not download Cua Driver (33 MB from github.com): <reason>. Check the internet connection or the firewall. Or download <address> yourself and put it in <folder>. Then try again.` |
| Wrong size or checksum | `The Cua Driver download is not the file Reins expects, so it was deleted and not opened. Try again.` |
| Not Windows x64 | `The computer tool works on Windows (x64) for now.` |

A zip the owner puts there gets the same check.

### 4.3 Ours and Hermes' stay apart

Command: `cua-driver.exe mcp --direct`, plus `--no-overlay` when the setting `computer.cursor` is off. These go only into our child's env, on top of `ctx.env()`:

| Env | Does |
|---|---|
| `DO_NOT_TRACK=1`, `CUA_DRIVER_RS_TELEMETRY_ENABLED=0` | Telemetry off. Both win over the saved setting, so Hermes' setting is not touched |
| `CUA_DRIVER_RS_UPDATE_CHECK=false` | No update check |
| `CUA_DRIVER_RS_HOME`, `CUA_DRIVER_TELEMETRY_HOME` = `<Reins home>/tools/cua-driver-home` | Our own packages, history and ids |

- **Daemon and sessions:** nothing shared. Our driver is one process, started on the first call and ended when the last chat that used it closes.
- **Config: one file is shared.** `~/.cua-driver/config.json` cannot be moved by a switch. Moving `HOME` would also move it for every app we launch, so we do not. Instead we never offer `set_config`, and we send the image and list limits with each read, so Hermes' values do not matter.

### 4.4 The one tool

`computer`, with five actions:

| Action | Driver tool | Asks? |
|---|---|---|
| `windows` | `list_windows` | No |
| `read` (window, query, image) | `get_window_state` | No |
| `zoom` (window, box) | `zoom` | No |
| `open` (app) | `launch_app` | Yes |
| `do` (window, steps, foreground) | `run_steps` | Yes, one card for all steps |

Tokens, by Reins' own count (characters of the JSON / 4):

| Set | Tokens |
|---|---|
| All 63 driver tools | 39,252 |
| The five driver tools, as they are | 7,089 (`get_window_state` 3,052, `run_steps` 1,812, `launch_app` 1,189, `zoom` 552, `list_windows` 484) |
| Our draft of the new tool, with the text of section 6 | 576 |
| Today's `computer` tool | 582 |

Left out: `kill_app`, `run_script`, the clipboard, install, config, recording and browser tools. No strong reason for any.

Rules for `do`:

- 1 to 20 steps. Tools: `click`, `double_click`, `right_click`, `set_value`, `type_text`, `press_key`, `hotkey`, `scroll`, `drag`, `wait_for`, `expect`.
- A step targets by `role`, `name` and `nth`, or by `x,y`. An unknown tool or field is refused, so nothing runs that the card did not show.
- `window` must be an id this chat got from `windows`, `read` or `open`. We send its pid and window id with the batch. No whole-desktop target.
- We never send `foreground_fallback`: the driver would then take the real mouse without the card saying so. The agent asks again with `foreground: true`, and that card says it.
- We always ask for `observe`, so the answer already holds what changed.

## 5. Safety

| Need | Who gives it | How |
|---|---|---|
| Card with every step in plain words | Small code | `preview` returns numbered lines built from the same checked steps that are sent |
| Card for each batch | Reins has it | No `askKey`, so each `do` and `open` asks unless auto-approve is on |
| Saved keys never typed | Reins hook plus small code | `ctx.has` on each `text`, `value`, `key` and app name, and on all typed text joined in order, so a key cannot be split over steps |
| One chat at a time | Reins has it | `ctx.hold('computer', ...)`, freed 60 s after the last action |
| Stop and tray Stop | Small code | End our driver's process tree |
| Esc | Small code | The driver has none (read). A small `esc.ps1` runs while the hold is held |
| Fenced chats, `--yes` | Small code | Acting is refused with today's words, unless auto-approve is on |
| Password boxes | Cua Driver marks them | Reins does not block typing there. The card shows the text |

The card:

```
Computer do
In "Untitled - Notepad", in the background:
1. Click button "File"
2. Type "Hello"
3. Check that text "Hello" is there
```

- With `foreground: true` the first line ends `with your real mouse and keys`.
- The whole text is at most 1,000 characters, because Discord cuts a card at 1,200. Over that, the call is refused: `Too much for one card. Send fewer steps.` Hidden and direction characters are refused too.
- A call that fails these checks opens no card. It is refused before anything runs.
- The app's card style joins lines today (`.qprompt` has no line breaks), so one CSS line is needed.

**Stop cannot halt a batch by asking.** In MCP mode the driver reads one request, waits for it to end, and ignores every cancel message (read: `proxy.rs`, `run_direct`). Closing its input does not help either. A batch may run 60 s. The smallest answer is `killTree` on our own driver: all steps run inside it, so no later step can start. Three effects:

- One input already on its way may still land.
- The next call starts a new driver, and the agent must read the window again. It is told: `Stopped. Some steps may have run. Read the window again.`
- A stop in the middle of a real-keys hotkey could leave Ctrl or Shift down. Owner check O3 looks at this.

**Esc** keeps today's behaviour: the driver ends, the chat stops, and the tool is locked until the user writes again. The helper sees every real Esc, ignores the driver's own keys, and lets the key through to the app. If it does not start, `do` and `open` are refused: Reins must not act without a working Esc.

## 6. The text for the agent

This is the tool's whole description. No separate guide.

> See and use the apps on this computer. Use it only for app windows; for web pages use the browser tool.
> 1. windows, then read one window once. 2. Plan the whole job and send it as one do: steps run in order and stop at the first failure. Target by role and name from the read; x,y (pixels of that window's picture) only when there is no name. 3. End with an expect that proves the result. 4. For a small target, zoom first and use its x,y with zoomed: true. After a failure or a stop, read again before you act.
> Steps: click, double_click, right_click, set_value (value), type_text (text), press_key (key), hotkey (keys), scroll (direction, amount), drag (from, to), wait_for, expect (gone, value, value_contains, enabled, selected).

## 7. Old against new

Run later by the lead, only with the owner's go-ahead: it opens a real window and costs money. The window is a small test form that writes its state to a file. Success is read from that file, never from the agent's words.

| # | Task | Tests |
|---|---|---|
| 1 | Press "Add" | The simplest step |
| 2 | Fill three boxes and save | A batch |
| 3 | Open a dialog, type a name, press OK | Waiting |
| 4 | Pick row 150 of 200 | Scrolling and search |
| 5 | Click a 10 by 10 pixel mark on a drawn area | Zoom and pixels |

- Same build, model and effort. Three runs of each task on each side, taking turns.
- Counted: success, `computer` calls, input and output tokens, seconds.
- Each side has its own `REINS_HOME`, and only the new side has the mod added. The script refuses to start if a Reins server already runs in either home.

**Goal:** success at least as good as old, and fewer calls. If success is worse, the mod stays opt-in and the old tool stays.

## 8. DeskDive: left out

It would not be manifest-only. It has no Stop, card or key check of its own, so it needs the same code again. It also moves the real mouse, does not read Windows controls by name, and does one action per call. This rests on the lead's reading; I did not check its code myself.

## 9. Tasks

T1, T2 and T4 run at the same time. T3 starts when T1 and T2 are merged. No file is in two tasks.

For all:

- Automated tests never move the mouse or keyboard, open a window, run `cua-driver.exe` or `esc.ps1`, or reach the internet. Never set `REINS_REAL_DESKTOP`.
- No new npm dependency. Keep CRLF. Leave `no-kind-branch.allow.json` to the lead; no change to it is expected.
- Run one test file at a time: `CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=forks --maxWorkers=1`, then `npm run typecheck` and `packages/core/test/no-kind-branch.test.ts`.

### T1. Off until added

**Files:** `packages/server/src/mods/types.ts`, `loader.ts`, `actions.ts`, `README.md` (all in `mods/`), `packages/app/src/chat.css`, new `packages/server/test/mods-opt-in.test.ts`. If a check in `mods-api.test.ts` lists the api's members, update it.

**Changes:**

1. `types.ts`: `Manifest.optIn?: true` and `ModApi.home: string` (the Reins home).
2. `loader.ts`:
   - `commonProblems`: refuse `optIn` in a user mod, as `pack` and `required` are. In a bundled mod it must be `true` or left out, and not together with `required`.
   - Off check (660): also off when a bundled mod has `optIn` and `o.disabled` lacks `+<id>`.
   - Load order (791): within a kind, bundled `optIn` mods come after the other bundled mods and before user mods.
   - `may`: a bundled `optIn` mod may cover a `tool-impl` that is in its own `provides.tools` and held by a bundled mod. Nothing else.
   - `buildApi` gets `o.home` for `api.home`.
3. `actions.ts`: one helper that turns an id on in the set (delete `<id>`, and add `+<id>` when its manifest has `optIn`). Use it in both places of `installMods`. `removeMod` deletes `+<id>` and adds `<id>`.
4. `chat.css`: `.qcard .qprompt` gets `white-space: pre-line`.
5. `mods/README.md`: `optIn` and `api.home`, two rows.

**Tests that fail first** (two toy bundled mods with the same tool name):

- A new home: the `optIn` mod is off, and the plain mod answers.
- After Add: the `optIn` mod answers, and there is one tool of that name.
- After Remove: the plain mod answers again.
- Its `activate` throws: the plain mod answers and the row shows the problem.
- A user mod with `optIn` is refused. A bundled mod without it still cannot take a held name.

**Done:** the new file, `mods-loader`, `mods-api` and `mods-firstrun` tests pass.

### T2. The download

**Files:** new `packages/server/src/mods/cua-driver/download.ts`, new `packages/server/test/cua-driver-download.test.ts`.

**Changes:** `ensureDriver(home, signal?, o?): Promise<string>` returns the path of `cua-driver.exe`.

- The address, size, checksum and folder name are constants. `o` lets tests pass their own address, size, checksum, unpack function and platform.
- Order: the folder is there, return. A zip is there, check it. Else fetch to a `.part` file, counting bytes and stopping past the expected size. Check, unpack with `System32\tar.exe -xf <zip> --strip-components=1 -C <temp folder>`, check `cua-driver.exe` is in it, rename, delete the zip.
- One download per home at a time, kept at module level so a mod reload does not start a second. `signal` ends only that caller's wait. A failure is forgotten, so the next call tries again.
- A download with no new bytes for 30 s fails.

**Tests that fail first** (a local `http` server, small made-up bytes, a fake unpack):

- A good file is unpacked once for two callers at the same time.
- A wrong checksum, and a file that is too long: the words, no folder, no file left.
- Server closed: the offline words with the address and folder. The next call works.
- A zip already there is used with no request, and refused if its checksum is wrong.
- Unpack fails: no final folder.
- Not Windows x64: the words, and no request.

**Done:** the new file passes.

### T3. The mod

**Files:** in `packages/server/src/mods/cua-driver/`: new `mod.json`, `index.ts`, `steps.ts`, `esc.ps1`. New `packages/server/test/cua-driver.test.ts` and `packages/server/test/fixtures/cua-fake.mjs`.

**Changes:**

1. `mod.json`: kind `tool`, label `Computer (Cua Driver)`, `optIn: true`, `provides.tools: ["computer"]`, order 112, the old mod's triggers. The description says it downloads 33 MB from GitHub, is made by Cua (MIT), and replaces the built-in computer tool while it is on.
2. `steps.ts`, no I/O: `parse(input)` returns the checked call or throws plain words, `words(call, title)` returns the card text, and `toDriver(call, window)` returns the driver tool and its arguments. The card and the driver get the same parsed value. Take the driver's field names from `cua-driver describe <tool>`.
3. `index.ts`:
   - `activate`: start `ensureDriver(api.home)` without waiting, catch its error, and register the tool.
   - `quiet`: true for `windows`, `read` and `zoom`, and for input that `parse` refuses (it can only be refused).
   - Start the driver on the first call, with 4.3's args and env, through `spawnHeld` and `openClient`. One driver for all chats.
   - `read` sends `max_image_dimension` from `computer.maxWidth` and `max_elements` 300. Leave the picture out when the model takes no images.
   - `do` and `open`: fence, saved keys, lock and window id first, then the hold, then `esc.ps1` ready, then the call.
   - Stop, tray Stop and Esc all go to one `halt()`: kill the driver tree, end `esc.ps1`, free the hold. Kill first and at once, not through `stopHeld`, which waits 3 s.
   - Copy the hold, lock and `onClose` pattern and the words from `mods/computer/index.ts`. Import nothing from it: that folder will be deleted.
4. `esc.ps1`: about 40 lines. The low-level keyboard hook from `computer/Native.cs` (`OnKey`). Prints `ready`, then `esc` when a real Esc is pressed.

The mod takes its driver command, its Esc command and `ensureDriver` as optional arguments, so tests use fakes. `cua-fake.mjs` is a small MCP server that logs each call and, for `run_steps`, writes one line per step with a delay and ignores cancel, as the real one does.

**Tests that fail first:**

- The tool list has one `computer`, of at most 700 tokens.
- Each step kind gives its line, and the arguments sent match the card.
- Refused with no call sent: unknown tool or field, 21 steps, over 1,000 characters, hidden characters, unknown window, a saved key, a key split over two steps, a fenced chat.
- `foreground` is on the card, and `foreground_fallback` is never sent.
- **Stop in the middle of a batch:** the fake's step log stops growing, the process is gone, and the next call works with a new one. The same for tray Stop and Esc.
- After Esc the tool is locked until a new user message.
- A second chat is refused while the first holds the computer.
- The child's env has the switches of 4.3. `HOME` and `USERPROFILE` are not changed.
- The driver dies by itself: plain words, and the next call starts it again.

**Done:** the new file, `computer-tool` and `holds` tests pass, and a build has `esc.ps1` in `dist/mods/cua-driver/`.

### T4. Words and the comparison

**Files:** `README.md`, `CHANGELOG.md`, new `packages/server/test/fixtures/compare-form.ps1`, new `packages/server/test/computer-compare.mjs`, new `packages/server/test/computer-compare.test.ts`.

**Changes:**

1. README, "The computer (Windows)": how to add the mod, the download, where it is kept, telemetry off, how to stop it, how to go back. Take out the old `computer.overlay` words, which are no longer true. CHANGELOG: one entry.
2. `compare-form.ps1`: a WinForms window with the five tasks of section 7. It writes its state to the file it is given.
3. `computer-compare.mjs`: `--old-home`, `--new-home`, `--model`, `--engine`, `--cap`, `--go`. For each run it opens a new form, runs `reins ask --auto`, reads the state file, calls and usage, closes the form and prints one table. Without `--go` it only prints what it would do. It checks that both homes are free, and that the mod is on only in the new one.

**Tests that fail first:** without `--go` nothing is started; the same home twice is refused; a home with a running server is refused; a made-up log gives the right row.

**Done:** the new test passes. The script has not been run with `--go`, and the report says so.

## 10. Owner checks after the build

None of this can be tested without a real desktop.

| # | Check |
|---|---|
| O1 | Add the mod. The download ends and `windows` answers |
| O2 | Stop, tray Stop and Esc in the middle of a long batch in Notepad: no more text appears |
| O3 | Stop during a batch of real-keys hotkeys: Ctrl, Shift and Alt are not stuck. If one is, `halt()` must also release those keys |
| O4 | `~/.cua-driver/config.json` is the same before and after, and Hermes still works while Reins uses the computer |
| O5 | A click by `x,y`, and one after `zoom`, land in the right place on a scaled screen |
| O6 | The comparison of section 7 |

## 11. Open choices, with my pick

| Choice | Pick | Why |
|---|---|---|
| 0.76.3 or 0.84.0 | 0.76.3 | It is the one tried and read. Moving on is three constants and a new read of `run_steps` |
| Download at Add or at first use | At Add, in the background | It is what the owner asked for. The first call then rarely waits |
| Same tool name or a new one | Same, `computer` | The chip, settings, words and hold work as they are, and the agent sees one tool |
| Picture on the card | No | The step words name window and control. Add it if the owner misses the ring |
| Mac and Linux | Not now | The driver has builds, but our Esc helper is Windows only |
| Delete the old tool | A later change | After O1 to O6 are good. Then `optIn` comes off this mod |


## Lead fixes after the review (these win over the rest of the plan)

- BLOCKING 1 to 4 and 6 (T3): do each fix exactly as the review says, with the test it names. In 1, the driver never dies through a tree kill: apps the owner opened through it must survive Stop, Esc, chat close and a server restart.
- BLOCKING 5: T1 and T2 are built first and merged into feat/w54-computer. T3 and T4 then start from that branch. Until T3 is in, the five "no mod problems" tests may be red; T3 must turn them green.
- NON-BLOCKING: all accepted. Keep the driver and chat state at module level. Lost features go in the README.
- One long `type_text`: the agent text says to split it. The refusal says so too, with the limit.
- Facts about the driver that nobody could check from its source (cancel, `--direct`, token counts) stay marked "not checked" in the README and are on the owner's list.
- No builder starts the real cua-driver for anything but `--version`, `list-tools` and `describe`. No real download in a test: use a local fake server. Hermes' copy, its config and its running daemon are never touched.
- Tests: only the files your task names or touches.

The review, verbatim:

**Verdict: not ready to build, but close.** The approach holds: one bundled `tool` mod, `optIn`, and a cover over the old tool all fit the real loader and registry. Fix the six points below first.

I ran nothing. The Cua Driver source isn't on this PC, so I couldn't check its claims about `run_steps`, `--direct`, ignored cancels, token counts or the checksum. I did find three of the env names in `cua-driver.exe`: `CUA_DRIVER_RS_HOME`, `CUA_DRIVER_TELEMETRY_HOME` and `CUA_DRIVER_RS_UPDATE_CHECK`.

## BLOCKING

1. **Stop, Esc or closing the chat can kill the owner's apps, with unsaved work.** (plan:128, 149, 257, 260; `proc.ts:20`, `proc.ts:65`)
   - `killTree` and the `spawnHeld` holder both run `taskkill /T /F`, which ends every descendant.
   - The driver's guide says `launch_app` can start programs through `ShellExecuteEx`. Those normally become the driver's children, so an app started by `open` dies with it.
   - **Fix:** start the driver directly with `spawn`, without the holder, and stop it with `child.kill()`, which ends only that process. A hard kill of the server still ends direct children (`proc.ts:5`).
   - **Test:** the fake driver starts a harmless Node child, and that child survives Stop and chat close.

2. **A Stop in one chat can kill another chat's batch.** (plan:257, 260)
   - All chats share one driver, and every Stop goes to `halt()`. Chat B only reads, waits behind A's batch, and presses Stop: A's batch dies.
   - **Fix:** an aborted call runs `halt()` only if its chat holds the computer. Otherwise it just stops waiting.
   - **Test:** B aborts a read during A's batch, and A's batch finishes.

3. **The agent never gets "Stopped. Some steps may have run."** (plan:152; `engine.ts:921`, `engine.ts:952-953`)
   - After a Stop the engine drops the tool's answer. The window ids stay valid, so the agent can send the half-run batch again without reading.
   - **Fix:** `halt()` clears that chat's known windows, and its next `do` is refused with those words until it reads again.
   - **Test:** stop, then `do` with the old window: refused, and nothing is sent.

4. **Typing more than one line is refused, and a window title can fake a card line.** (plan:145, 147, 270; `display.ts:10`)
   - The hidden-character class includes line breaks and tabs, so multi-line `type_text` is lost. Today's tool can do it.
   - Titles come from other apps and are not covered by the rule. With `pre-line`, a title with a line break can look like an extra step.
   - **Fix:** don't refuse. Pass every title, name and text through the existing `showText`, which shows a line break as `\n` and other hidden characters as `<U+XXXX>`. Send the original text.
   - **Test:** two-line text gives one card line, and a title with a line break or U+202E stays on one line.

5. **Merging T2 before T3 breaks existing tests.** (plan:189, 226)
   - `mods/cua-driver/` would hold `download.ts` but no `mod.json`. The loader scans every folder there and reports the file missing (`loader.ts:135`, `loader.ts:150-159`).
   - These expect no mod problems: `mods-keys.test.ts:97`, `provider-switch.test.ts:71`, `run-start-checks.test.ts:120`, `w2-pack-views.test.ts:27`, `pack-customize.test.ts:423`.
   - **Fix:** T3 builds on T2's branch, and the two merge together.

6. **The zoom instructions contradict the step rules.** (plan:116 against plan:162)
   - The agent is told to send `zoomed: true`, but the listed fields don't include it, and unknown fields are refused. Every click after a zoom would fail.
   - **Fix:** add `zoomed` to the allowed fields and to the card words. Test that it reaches the driver.

## NON-BLOCKING

**Safety**
- **"Opens no card" is only partly true** (plan:146). `quiet` gets no chat context (`types.ts:310`), so a saved key, a fenced chat with a rule that asks, or an unknown window can still open a card. If `preview` throws, the card opens without the steps (`session.ts:2241`). `run` still refuses, so correct the sentence.
- **No time limit on a driver call.** Today's helper gives up after 60 s (`helper.ts:14`), but `openClient` has no limit. One frozen app could block every chat. End the driver after about 90 s.
- **Keys typed one press at a time.** Include `press_key` keys in the joined saved-key check (plan:127).

**Behaviour**
- **Reloads:** any mod change runs `activate` again, so a second driver can start and the Esc lock is lost. Keep the driver and chat state at module level.
- **Esc helper start:** today's compiled helper takes about 3 s to start, by the old plan. Starting `esc.ps1` for each hold repeats that. Keep it until the last chat closes and arm it only while held.
- **Lost features the plan doesn't list:** whole-screen screenshot, pointer move, focus, middle click, plain wait, `marks`, `capture_after`, the picture on the card, and the clear words for admin windows. Put them in the README. The old tool stays as the fallback.
- **Long text:** the 1,000-character card limit also refuses one long `type_text`. Tell the agent to split it.
- **Size of a `read`:** say what is returned. Send the text tree once, not the structured copy too.
- **Image type:** the driver's guide says its pictures are PNG, so check `accepts` with the returned type, not `image/jpeg`.

**Accuracy**
- **Kind guard:** a `run:` key in the new `index.ts` needs an allow-list entry, as the old one has (`no-kind-branch.allow.json:1449-1450`). Write `run(input, ctx) { ... }` and plan:194 stays true.
- **Comparison:** if the driver isn't downloaded yet, the first new-side run includes a 33 MB download. Refuse `--go` until it is there.

**Can be left out**
- The `<id>` entry that Remove writes for an `optIn` mod. Deleting `+<id>` is enough, unless you want the removal to last after `optIn` is dropped.

**Checked and fine**
- No file is in two tasks.
- The listed tests would fail first.
- No automated test opens a window or moves the mouse. The form opens only with `--go`.
- Covering `computer` works: `registry.ts` stacks entries and restores the old one.
- `copy-mods.mjs` will copy `esc.ps1` into the build.
- Leaving DeskDive out follows the brief.

I had no tool to write the plan file or exit plan mode, so this message is the whole review.