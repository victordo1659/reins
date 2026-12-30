# Reins

**Let the AI code without fear.** Reins lets an AI work in a folder on your computer. You watch each step, see every change, and can put files back.

- **Undo.** Before each job, Reins saves your project folder. Put it back with one click, even after commands. It does not cover the contents of git-ignored files, `node_modules/` (by default), files over 20 MB (changeable in Settings), files outside the folder, folders over 20,000 files (changeable in Settings), a job whose save takes over 30 seconds (Reins goes on copying in the background, so later jobs are covered), saves older than 14 days, or parallel tasks (they work on copies).
- **Cost.** The cost is always shown. There is no dollar limit unless you set one in Settings > Limits; a chat then stops at it and asks before it spends more. A run can have its own limit. The reply in progress finishes, so the total can go a little over.
- **Asking.** Reins asks before it runs a shell command. The exceptions: Auto-approve is on; the commands of a playbook you trusted once; the tests of a "run several tasks" job (anything else there is refused); and the check commands of `reins --yes`.

## Install

Take the desktop app for Windows from the [latest release](https://github.com/victordo1659/reins/releases). It needs no Node. It is not signed yet, so Windows says "Windows protected your PC" on first run: click More info, then Run anyway. At start the app asks github.com once if a new version is out and shows a link; set `REINS_NO_UPDATE_CHECK=1` to turn that off.

Or from npm:

```
npm i -g reins-ai
reins                  # starts the app and opens your browser
```

It needs **Node 22.12+**. Run `reins doctor` to check.

Reins runs its own agent loop. Log in with your Claude subscription (Settings > Providers, or `reins login`), or add one of 11 other providers in Settings. Undo needs Git 2.26 or newer.

## What you see

`reins` opens a local web app with three views of a chat and its playbook:

- **Chat**: the live session, questions (approve a gate, trust a command), cards.
- **Blocks**: the steps as a nested list. Add from a palette, drag to move.
- **Text**: the file itself. The other views edit this text, nothing else.

The **Agents** board lists every chat and task with its state. **Several windows**: right-click a chat and pick "Open in new window". In a browser, about 5 windows work at once: each holds one connection, and a browser allows 6 to one address. **Notifications**: allow them and the app tells you when an AI needs you, when a job is done and when it failed (the desktop app asks for itself; in a browser a line offers it after your first message).

**Run several tasks at once**: in the Agents board, press Run in parallel, type one task per line, press Start. Each task works on its own copy of your project and the results are merged. This needs a git project. If your folder has changes that are not saved, Reins can save them in git for you with one click, after it shows the list; it cannot make the git project, and for that or a missing git name it says what to ask the AI for. Give the run a dollar limit before you start (the form fills in $5 for all tasks together).

## Schedule a job

A scheduled job is a prompt (or a playbook, or a script) that Reins runs for you on a timetable, in a folder you pick. Each run is a normal chat, titled `Scheduled: <name>`, so you can open it and read it. Open the **Schedule** view in the activity bar to add, run now, pause and remove jobs, or use `reins cron` in the terminal. You can also ask the agent in a chat ("every morning check the build"): it uses the `reins_cron` tool and asks you once before it saves the job.

A schedule is one of four forms, in this computer's local time:

- `30m`, `2h`, `1d`: once, that long from now.
- `every 30m`, `every 2h`, `every 1d`: again and again (at least every minute).
- `0 9 * * *`: a cron line of five fields.
- `2026-12-08T09:00`: once, at that date and time. A time that has passed is refused.

- **Missed runs.** If Reins was closed or the computer slept, a repeating job runs once when Reins is back, never a burst. A one-shot that was missed is not run; the page shows `missed x3` with the count.
- **One run at a time.** A job whose last run is still going is skipped, and the page says so.
- **Asking.** A scheduled run follows the one Auto-approve setting (below). With it off, the run stops at its first question, shows as `needs you`, and the app notifies you; answer it in the chat. With it on, the run has full permission and nobody is asked.
- **Deliveries.** When a run ends, Reins tells you: a note in the run's chat (the app notifies you), and a file `~/.reins/cron/output/<job>/<time>.md` with the answer. Each is sent at most once, and a skip or a miss is sent once per streak. Files older than 14 days are deleted. A job can add more places as `"<id>"` or `"<id>:<target>"` (`--deliver` or the form); a mod can add one (see `packages/server/src/mods/README.md`).
- **Discord.** `discord:<channel or thread id>` as a delivery sends each result to that place, for a channel you linked with `/project` or a thread in it. A long result is split, nobody is pinged, and the job's row says so when Discord is off or the channel is not linked.
- **Scripts.** A job can run a script file (`.sh`, `.py`, `.js`, `.mjs`, `.cjs` or `.ps1`) with no AI, no chat and no cost. It takes no arguments and runs in the job's folder, without the keys Reins knows in its environment, and is stopped with all it started after 10 minutes, or the minutes you set. What it prints is the result; if it prints nothing, nobody is told; an exit code other than 0 is a failure, told with the end of its output. On Windows a `.sh` file runs in Git Bash, never in WSL. A script runs without asking, so only you can make, change or start such a job, not the agent. It runs only as the file and the job were when you saved it: if the file or the job's settings change, the job pauses until you press Allow on it or run `reins cron allow <id>`. A job you paused stays paused until you resume it. Only that file is checked, not files it opens or starts.
- **Model and effort** are yours: you set them in the form or with `--model` and `--effort`. The agent cannot choose them, and a job it makes is checked for prompt-injection words before it is saved.
- **Keep Reins running.** Jobs run only while a Reins server runs. In the desktop app, Settings > Safety > "Keep Reins running in the tray" (on by default) hides the window when you close it, keeps a tray icon (Open and Quit), and starts Reins at login with no window. It starts at login on Windows and macOS only; on Linux the window still hides to the tray. With it off, closing the window stops Reins and jobs stop with it. If you use only the terminal, keep `reins serve` running (or start it at login yourself). A `reins ask` or `reins run` command also runs due jobs while it is up.

```
reins cron list
reins cron add "every 1d" "check the build and say what broke" --name build --folder . --cap 0.5
reins cron add "every 1h" --script ./check.sh --minutes 5 --deliver discord:<channel id>
reins cron pause|resume|remove|run|allow <id>
```

`add` also takes `--playbook <id or file>` (instead of the prompt), `--model`, `--engine`, `--effort` and `--deliver`.

Switching from Hermes: `reins import hermes --dry-run`, then without `--dry-run` (run it once). Its jobs arrive paused, each with the reason when it cannot come over. Script jobs keep their file in Hermes' `scripts` folder and get no keys of Hermes. A job that answered in Discord needs that channel linked in Reins first.

## Web search and pages

The agent has two tools in every new chat:

- **web_search** looks a question up and gives titles, addresses and a line each. It never asks; it sends only the query, and not if it holds one of your saved keys. It tries its backends in a fixed order and moves on when one fails or is limited:
  1. The model's own search, when your chat is on a Claude or ChatGPT login. It uses your plan quota and takes 5 to 15 seconds. The addresses are checked against the real search results.
  2. Brave, Tavily, Exa, Firecrawl, Perplexity or Parallel, for each one you gave a key (as `BRAVE_API_KEY` and so on, or saved with the mod's key route).
  3. Your own SearXNG, if you set one up.
  4. Free services with no key: Exa, Parallel and Keenable. They can be rate limited. The query goes to that service.
  5. DuckDuckGo, then Bing.

  `fetch.searchOrder` (a list of backend ids) puts your own order first. The backends are mods, so you can add or reorder them: see `packages/server/src/mods/README.md`.
- **web_fetch** reads one page or PDF and gives the text as Markdown. A page that needs JavaScript is read with Edge, Chrome or Chromium on your computer, when one is installed (`fetch.browser` sets which). A long page is saved to a file in full. With a `question`, or when a page is over 20,000 characters, a cheap model of your provider reads it and the agent gets the answer, the file path and the headings (`fetch.askModel` picks the model, `fetch.digest` false turns the long-page digest off). When a site refuses (401, 403, 429, a server error, a time-out) or the page is still empty after the browser, it tries the free reader of a search backend that has one, and says so (`Read with: ...`); that sends the page address to that service. It asks once for each site in a chat. It does not open local or private addresses (`localhost`, `192.168.x.x`, `169.254.x.x`) unless you list the host in `fetch.allowHosts`, and it refuses an address that holds a saved key.

The two tools add about 200 tokens to each request. Take them out of Settings > Safety > More > "Always loaded in a new chat" to make them loadable only on request. `reins doctor` shows the search backend and the browser it found.

## Background work

A command that takes a long time no longer blocks the chat.

- The shell tool takes `background: true` (start it and go on) and `workdir` (a folder in the project). A foreground command that passes its time limit (120 seconds, up to 600) is moved to the background instead of killed. The agent gets an id such as `b3` and a log file, and reads the log with Read.
- On Windows the shell is Windows PowerShell, or Git Bash when you choose it in Settings > Safety (`shell.windows`: `powershell` or `bash`). A chat keeps the shell it first opened with, its subagents and branches too. Reins looks for Git for Windows in its usual install folders only; when it is not there the agent is told so and nothing runs. A rule or a hook for the tool `PowerShell` holds for Git Bash too. The commands of a playbook and of hooks run as before, not in this shell. Stop and the time limit end what a Git Bash command started; a program given a cleared environment (`env -i`) whose parent has already ended can be left running.
- `reins_helpers` takes `background: true` too: the helpers run while the agent goes on. While they run, the agent cannot edit the files they own. Their questions to you stay open after the turn ends.
- Background work has no time limit unless you set one: `bg.maxMinutes` (0 means none).
- The wake: when an item ends and the chat is idle, Reins posts the result (exit, time, the end of the output, the log path) into the chat as a new turn, and the agent carries on by itself. If the chat is busy it waits for the turn to end. Several items that end together give one turn. A wake is never a steer. Stop the item yourself (or ask the agent to) and there is no wake. A chain of wakes, each starting more work, is bounded only by the chat's dollar cap. `bg.wake` false turns the wake off: the end is a note in the chat.
- You can see it: a chip in the chat header and the sidebar (`2 in background · 4m 12s`) opens a list with name, time, last output line and Stop. Each item is a row on the Agents board. In tray mode the tray icon shows the count, and Quit asks before it stops them.
- Closing a chat or Reins stops its items. After a crash, an item that was running is marked `Reins stopped`. Their cost is in the chat's spend.
- `reins ask` waits for background items and their wakes before it exits and prints each wake turn. With a dev server that never ends it waits until Ctrl-C, which stops the items and exits with 130.
- The agent can list and stop items with `reins_background`.

## The browser

The `browser` tool (loadable on request) drives a real browser: open a page, read it, take a screenshot the model sees, click, type, press keys, scroll, pick an option, wait, answer a dialog, and switch tabs.

- It starts its own Edge or Chrome, hidden, with one saved Reins profile in `<home>/browser/profile`, so a login you make there stays. Set `browser.show` to see the window. It closes after `browser.idleMinutes` (10) unused; a new call starts it again, and the answer says the tabs are gone if it crashed. Downloads go to `browser.downloads` (default a temp folder) and the chat is told.
- Attach mode: set `browser.cdpUrl` (for example `http://127.0.0.1:9222`) to drive a browser you started with a remote debugging port. Reins does not start or close it. Chrome 136 and later refuse the debugging port on your default profile, so start it with its own `--user-data-dir`. In this mode your own pages are open to the agent: it is for you to choose.
- Only `http` and `https` (and `about:blank`) open. In the browser Reins starts, private addresses are refused like `web_fetch` does (`fetch.allowHosts` allows one), and a saved key never goes into an address or typed text. A page's own scripts can still call other hosts.
- Open, click, type and the other acting calls ask once for each site in a chat. In a fenced chat with auto-approve off the browser cannot act.
- A long `read` goes through the same reader as `web_fetch` (`question`).

## The computer (Windows)

The `computer` tool lets the agent see and use your screen: a screenshot of a window or the whole screen, the list of windows and controls, click, drag, move, scroll, type and keys. Windows only for now; elsewhere it says so.

- Every acting call asks, and the card shows a screenshot with the click ringed. If the window changed after the card, the call is refused and the agent takes a new screenshot.
- Only one chat uses it at a time. A cursor shows where Reins clicks (`computer.cursor` false turns it off).
- Esc stops it. Esc ends the running action and the chat's turn, and the agent cannot act again until you write a new message (a wake does not count). If Esc does not reach Reins, the tray icon has a Stop item while the computer is held. Use it when an administrator window or the UAC prompt has focus: Windows does not let a normal program send input to those windows (UIPI), so Reins refuses the call and says so. Run Reins as administrator to act on them.
- Typing is one character at a time (about 40 seconds for 1,000 characters). `computer.maxWidth` (1366) is the widest screenshot sent.
- The first call takes about 3 seconds while the helper starts.

### Cua Driver (optional)

A mod puts another `computer` tool in place of the one above. It runs on [Cua Driver](https://github.com/trycua/cua) 0.76.3, made by Cua (MIT). It reads an app's controls by name, sends a whole list of steps in one call, and by default leaves your mouse and keys alone.

**Add it:** Settings > Mods, under Browse, press Add on `Computer (Cua Driver)`, or run `reins mods add cua-driver`.

**The download:** Reins downloads 33 MB from github.com. It starts as soon as the mod is on, and the first call of the tool waits for it. A short `reins` command does not wait for it: a download that is not done when the command ends is dropped. Reins checks its size and SHA-256 before unpacking, and keeps it in `<home>/tools/cua-driver-0.76.3/` (about 85 MB). It is not part of the npm package, and a Cua Driver you already have is not used. If the download fails, the answer says why and where to put the file yourself; the next call tries again.

**Telemetry and settings:** telemetry and the update check are off for the copy Reins runs, and its data is in `<home>/tools/cua-driver-home`. One file cannot be moved: `~/.cua-driver/config.json`, shared with any other Cua Driver on this computer. Reins does not change it.

**What asks:** listing windows, reading a window and zooming do not ask. Opening an app and each list of steps ask once, and the card names every step. A card that says `with your real mouse and keys` takes them over while it runs; the agent asks for that for a button that opens a dialog, or when an app ignores background input. A list too long for one card (1,000 characters) is refused. Reins does not stop typing into password boxes: read the card. Text the agent types, a password too, shows on the approval card and in the chat log. A saved key is never typed, and a fenced chat with auto-approve off cannot act. A click or drag at a point in a zoomed picture is refused unless this chat made the last zoom of that app, so zoom again after another chat has zoomed it.

**Limits:** Windows x64 only. One call takes up to 20 steps. A list of steps has 30 seconds plus 3 for each step, at most 90; any other call has 90. After that Reins ends the driver. Windows without a title are not listed. `computer.maxWidth` applies here too. `computer.cursor` applies the next time the driver starts.

**Stop:** the Stop button, the tray's Stop and Esc end Reins' own Cua Driver, so no later step starts. Apps it opened stay open. One click or key already on its way may still land, and a stop in the middle of a key chord may leave Ctrl, Alt or Shift down (press it once). The next call starts the driver again, and the agent has to read the window again first. After Esc the agent cannot act until you write a new message. If the Esc watch cannot start, Reins does not act.

**What the built-in tool does and this one does not:** a screenshot of the whole screen, moving the pointer, bringing a window to the front, middle click, a plain wait, numbered marks, a screenshot after an action, the picture on the card, and clear words about administrator windows.

**Go back:** press Remove on the mod (or `reins mods remove cua-driver`) and the built-in tool is back. It is also back if the mod fails to load. The downloaded folder is kept so that Add is quick; you can delete it.

Checked on the real 0.76.3 driver on 2026-12-22, with calls that only read: the list of windows gives each window a number for its id and its process; reading a window gives one block of text with the control tree and one PNG picture; a wrong window id comes back as an error; and the `.cua-driver` folder of another Cua Driver on that computer (Hermes') did not change.

Also checked on 2026-12-22 with calls that act, on a test window and on DirectX info: listing, reading and zooming; a click on a button by name and a click at x,y on a 10 pixel mark; setting and typing Vietnamese letters; 20 typing steps in 3.3 seconds; a password box reads as `password` and never shows its value; an app the driver opened stays open after Stop and after the chat closes; Stop in the middle of a list of steps ends it, and the next list is refused until the window is read again; background steps never moved the mouse, and a foreground step put it back.

Three limits found in that run:

- A button that opens a dialog, pressed in the background, can freeze the app (a Windows Forms app did; DirectX info did not). Reading it then shows no controls, and restarting the driver does not help. Press such a button with your real mouse and keys, where it works. The agent is told this, also when the freeze happens.
- A frozen app takes no typed text, in the background or in the foreground. A foreground click at x,y is still sent, so it can close the dialog.
- A background click on a list item by name can mark it on screen while the app does not notice. A click at x,y works, and so does the Down key after the click by name.

Not checked yet: a real press of Esc (the Esc watch ignores keys sent by a program, so only a person can test it), and that `config.json` stays unchanged when the driver acts. Taken from reading the driver's source or from estimates: that it ignores a cancel request (the reason Stop ends it), that `--direct` keeps it from sharing a running Cua Driver, and that the agent is sent about 500 tokens for this tool.

## Images, speech and transcripts

Three agent tools (loadable on request, none pinned): `make_image`, `speak` and `transcribe`. Each tries its ways in order and moves on when one fails; the answer says which one worked. The ways are mods, so you can add or reorder them: see `packages/server/src/mods/README.md`.

- **Images.** First the ChatGPT plan's own image tool (no extra cost; it works from a Claude chat too), then OpenAI or Gemini if you gave a key (`OPENAI_API_KEY`, `GEMINI_API_KEY`, about $0.04 an image). An image shows in the chat with Save and Attach, and the model sees it. Give `path` to save it in the project. Edit works on the ChatGPT plan and Gemini.
- **Speech.** Edge voices are free, with no key (`edge-tts`, or through `uvx`, which fetches it once). Microsoft's service gets the text. The voice is set for each language (Vietnamese and English in Settings > Safety > Media), and the language is guessed from the text. OpenAI and Fish are there for a key. Each reply has a Read aloud button.
- **Transcripts.** Local faster-whisper first (free; the first use downloads the model), then OpenAI. `srt: true` gives timings. The `ffmpeg` and `subtitles` skills cover cutting, converting and burning in subtitles.
- **Voice input.** The mic button in the chat box records, then puts the text in the box. It does not send it.
- **MCP media.** An image or sound from an MCP tool shows in the chat at once.
- **Cost.** A paid way is charged to the chat and the dollar cap is checked first; Read aloud and voice input show as a line in the chat. `media.order`, `media.rows` and `media.speed` are the settings. Reins never downloads a link a provider answers with.

The three tools add about 370 tokens to a request once loaded, and nothing before. A made image costs about 1,600 tokens each time the model sees it.

## Auto-approve

Auto-approve is one setting for all of Reins. Turn it on in any chat and it is on in every chat, every parallel task and every scheduled run, and in new chats, until you turn it off. `reins ask --auto` turns it on too, for every chat, and says so. Chats that had it on before this release start with it off. It is separate from `reins ask --yes`, which is for one job only.
## Goals, fallback models and roles (W34)

- **`/goal <text>`** sets a goal for the chat. After each turn a cheap model checks it and says `done`, `blocked` or `continue`; on `continue` the agent is sent on with what is missing. It stops on done, blocked, Stop, a pause after `goal.stall` (3) checks with no file change, or `goal.rounds` (0 = no cap). `/goal` alone shows the goal; `/goal clear` clears it. `reins ask --goal "<text>"` does it in the terminal. The words are a `goal` mod. `goal.judgeModel` picks the judge; with none it uses the `judge` role, then the provider's small model.
- **Fallback models.** `fallback.models` (Settings > Providers > More) is an ordered list of `provider:model`. When the chat's model hits a usage limit or the provider is overloaded, Reins moves to the first one that is ready, says so in the chat, and goes back after the wait. A new chat starts on your main model again.
- **MCP over HTTP.** An `mcp-server` mod can take a `url` (Streamable HTTP or SSE) with headers instead of a command. Keys go in the key store, never in the file. See `packages/server/src/mods/README.md`.
- **Run again.** A task of a parallel run that failed or did not land has a Run again button (`reins parallel --rerun <runId> <task>`). It keeps the work on the run branch and tries the task again from there. The fix loop has no fixed number of tries: it stops when the same failure comes back `jobs.stall` (3) times in a row. A task also fails if the main branch or the run branch moved under it.
- **The keep guard.** Files in the folder that you cannot read are kept: the agent is refused when a command or an edit would write to or remove them, and told once what to do instead.
- **Model roles.** A role is a kind of work (`orchestrator`, `plan`, `review`, `build`, `easy`, `judge`). You set the model of each role in Settings > Roles or with `reins roles set <role> <provider:model>`. With none set, nothing changes. A model you pinned is never overridden. A playbook step takes `role:`; the agent can give `role` to helpers and parallel tasks.
- **Not a sandbox.** A parallel task with auto-approve on runs shell commands with your permissions. Git is kept to saving work, and the run checks that main and the run branch did not move, but a task copy is not a sandbox.

## A playbook

A playbook is a `.reins.md` file. It is plain text, so it diffs, merges and lives in git. Prompt files (`CLAUDE.md`, rules, skills) have no control flow; in a playbook "repeat until the tests pass" is a `repeat`, and "don't start coding until I approve" is a `gate`.

```md
---
reins: 1
name: bug-fix
task: "fix: uploads over 5 GB fail"
budget: { turns: 80, minutes: 60, usd: 4.00 }
always:
  - Reproduce the bug before changing code.
---

## phase reproduce
> Write a test that reproduces the bug. It must fail for the right reason.

## gate
until: not tests pass

## repeat
until: tests pass
max: 4

### phase fix
> Make the smallest change that makes the test pass.

### run `npm test`

## if diff > 300 lines or touches src/core/**

### gate
until: you approve
```

Put playbooks in `<project>/.reins/workflows/` or `~/.reins/workflows/`. More in [`examples/`](https://github.com/victordo1659/reins/tree/main/examples).

### Job rules (opt-in)

A `job-rules` step protects one start, such as a render, behind a preview you approved for exact files. A playbook without the step is not touched.

```md
## job-rules
id: render
rules: stage/rules.json
inputs: stage/cue.json, stage/ref.png
preview: stage/preview.mp4
check: node tools/check.mjs
action: node tools/render.mjs
```

`stage/rules.json` is a list of rules with a stable `id`, a readable `instruction` and `appliesTo` labels:

```json
[
  {
    "id": "scare-card",
    "instruction": "Show the rule when the scare happens",
    "appliesTo": ["Scene", "Sound"],
    "check": { "file": "stage/cue.json", "fields": ["card", "hit"] }
  },
  {
    "id": "lighting",
    "instruction": "Match the reference lighting",
    "appliesTo": ["Scene"]
  }
]
```

A rule check compares two nonnegative frame numbers in a JSON file listed under `inputs:`. Use an actual assembly export, for example `{"card":267,"hit":297}`. A list check matches times across two input files: `"check": {"each": {"file": "stage/props_vi.json", "list": "mcards", "at": "start"}, "near": {"file": "stage/cues.json", "where": {"kind": "state"}, "at": "start"}, "fps": 30, "within": 1}` passes when every card time has a sound cue within one frame (`list` names a key of the file's object, or leave it out when the file is the list; `where` keeps only items with those exact values; `fps` turns seconds into frames). Missing or unmatched numbers block the action and appear on the card. Rules without a check say **Needs review**. To send rules to workers, add `rules: stage/rules.json` to their `subagent` steps: each worker gets only the rules whose `appliesTo` names its title (any case), and the run feed says which rule ids it got. A worker's reply is never taken as proof; the card checks the assembled files. Existing non-JSON rule files are still pinned and marked for review.

A sound rule is checked on the rendered file itself. This one listens to the preview's final mix:

```json
{
  "id": "not-silent",
  "instruction": "There is sound when each rule card shows",
  "appliesTo": ["Sound", "chat"],
  "check": { "heard": "stage/preview.mp4", "cues": { "file": "stage/cues.json", "where": { "kind": "state" }, "at": "start" }, "fps": 30, "within": 3, "floor": -45 }
}
```

**On the final mix, `heard` only catches near silence.** Voice and music at the cue keep the level up, so a missing effect still passes. To check that each effect is really there, point `heard` at the effects stem, the sound-effects track the render mixes in, and list it under `inputs:` like any other file (`inputs: stage/cues.json, stage/sfx_vi.wav`). There a missing effect is silence and fails:

```json
{
  "id": "card-whoosh",
  "instruction": "Each rule card has its whoosh",
  "appliesTo": ["Sound", "chat"],
  "check": { "heard": "stage/sfx_vi.wav", "cues": { "file": "stage/cues.json", "where": { "kind": "state" }, "at": "start" }, "fps": 30, "within": 3 }
}
```

`heard` names one of the step's `inputs:` or its `preview:`, any audio or video ffmpeg reads. For each cue, Reins measures a short window around it (`within` frames either side at `fps`) with ffmpeg: the loudest moment must reach `floor` (dBFS, -90 to 0, default -45). Cue times are in seconds, as for `each`; at most 300 per check. The file's name must be plain ASCII without spaces, like every path in the step. ffmpeg must be on PATH; without it the check says `Missing evidence: ffmpeg not found.` and the action does not start.

Project rules: put a `rules.json` list in `.reins/` of the chat's folder. Rules with `"chat"` in `appliesTo` go to every chat there, `"helper"` to its helpers. A step can name the same file in `rules:`.

All paths are plain paths inside the folder the run works in. Put the staged copy there; the step only reads files it is told about. The card shows a supported preview up to 16 MiB (including phone and ffmpeg MP4s), matched to the revision, and folds hashes under **Technical details**.

1. Reins reads the files, runs `check` (exit 0 is the evidence, not what an agent says) and pins one line of digests: the rules, each input, the preview and the action.
2. The approval question shows that line and only you can answer it. `reins run --yes`, auto-approve and a fence do not answer it; the terminal prints the line before it asks.
3. Your answer is saved before anything starts. Right before `action` runs, Reins reads the files again and spends the approval. The action starts only if the line is identical.
4. A changed or missing file, a failed check, or an answer that was already used means no start: the run says which file changed and asks again about the new line. A question left from before a restart is dead; Resume asks a fresh one for the same pinned line.
5. If the action fails, its approval is gone. Resume asks again; it never starts the action a second time on the old answer.

This is a check on the workflow, not a sandbox. It does not stop a shell, a browser or another tool from running the same command, and it cannot undo what the action already started: files that change while it runs are not caught, so stage a copy for the action to read. Only the app answers the question for a person; `reins run` supports it by typing the answer.

## The pieces

| | |
|---|---|
| **Steps** | `phase`, `say`, `run` (a shell command), `gate`, `verify`, `if` / `else`, `repeat`, `model` (switch the model, open a USD budget), `subagent` (a step in a session of its own), `end` (stops the playbook), `fork` (runs branches at the same time), `playbook` (runs another playbook file from the `blocks/` folder, with inputs), `job-rules` (opt-in: one preview you approve for an exact revision, then one protected action) |
| **Conditions** | `tests`, `cmd`, `diff`, `touches`, `same`, `attempts`, `drift`, `done`, `approve`, `llm`, `review`, joined with `and` / `or` / `not` |
| **Wires** | `next` from a `fork` starts a branch (only the fork has the `next` handle), `on-fail` goes back and retries (with a max) |
| **Auto cards** | `## whenever <condition>` fires a `now:` or `stop:` card by itself, e.g. `whenever attempts > 3` |
| **Live cards** | Drop onto a running session: `guard`, `stop`, `now` |
| **Budgets** | Every loop has a `max`; the run has turns, minutes and dollars. Each run ends with a receipt |

Reins checks a playbook before it runs (unknown steps, bad globs, dead wires, unreachable steps). A `verify` step or a judge passes only on a clear verdict. In a chat a model answers `llm says` and `reviewer approves`, and you are asked when it is not sure; `reins run` always asks you. Settings can give those two back to you; `you approve` is only ever answered by you.

## Command line

```
reins                          open the app
reins "fix the failing test"   one job in this folder, in the terminal
reins ask "<prompt>"           the same; use it for a one-word prompt or one that starts with a command word
  --yes        say yes to file edits here and to a short list of check commands; refuse the rest
  --cap <usd>  this chat's dollar limit (default: Settings > Limits)
reins history                  jobs with changes in this folder
reins undo [<id>]              put the files of a job back (the newest by default)
reins parallel <tasks.txt>     one task per line, each on its own copy, merged after its check
reins status                   what is running and what needs you
reins cron <list|add|pause|resume|remove|run|allow>   scheduled jobs
reins run <file>               run a playbook file
  --provider <id>  --model <m>  --effort <e>  --yes
reins run --resume <runId>     pick a playbook run back up
reins check <file>             validate a playbook
reins print <file> [--write]   print it in standard form
reins doctor [--no-probe]      check Node, SQLite and your AI
reins --version                print the version
reins <command> --help         the words and flags of one command; it runs nothing
reins serve [--port <n>]       the local server, without opening a browser
```

- Without a terminal (a pipe, CI) Reins never waits: it says no to what it would ask and prints what it answered.
- With the app open, jobs started here show on its Agents board.
- A chat stops at its dollar limit and asks before it spends more.
- Jobs you schedule need a running Reins server (see Schedule a job).

## Safety

- The server listens on `127.0.0.1` only and needs the token from the link `reins` prints.
- `run` commands need your OK the first time.
- The disaster guard stops a very short list of shell commands, also with Auto-approve on: deleting a whole drive, the Windows folder, a whole user folder or the folder of all users; deleting a project's `.git` folder (not in the temp folder); a force push to `main` or `master`; formatting or wiping a disk. You are never asked. The agent reads what was stopped and a safer way, and tells you if you did want it. Everything else runs as before. It is a seat belt against a slip, not a security wall: a command it cannot read runs, and so does the same thing done from a script or another program. Turn it off in Settings > Mods > Disaster guard.
- State (runs, sessions) is one SQLite file in `~/.reins/`.

## Limits

- The limits you can set are on one page, Settings > Limits. An empty box means no limit.
- Background work has no time or count limit unless you set one (`bg.maxMinutes`). A wake loop is bounded only by the chat's dollar cap.
- A scheduled job has no dollar, time or count limit unless you set one. A cap on the job itself (the form, `--cap`, or `cap_usd` from the agent) applies to that job. Four settings are read by the scheduler and are 0, meaning none: `cron.capUsd` (a default cap for each run, and the most an agent may set), `cron.dayUsd` (all scheduled runs in a day), `cron.maxMinutes` (one run's time, not counting time spent waiting for you) and `cron.maxRunning` (runs at once). All four are on Settings > Limits.
- A task started from "run several tasks" runs under a budget of 20 turns and 30 minutes. A longer task stops and waits for Resume all.
- Run several tasks at once needs a git project and a git name set up.
- The Windows app is unsigned. There is no macOS or Linux download in this release.
- Undo has the gaps listed above.

## Develop

```
git clone https://github.com/victordo1659/reins && cd reins
npm ci
npx playwright install chromium   # for the browser smoke test
npm run build && npm test
```

Three packages in `packages/`: `core` (format, engine), `server` (CLI, HTTP, provider adapters; published as `reins-ai`), `app` (the UI). Changes are listed in the [CHANGELOG](https://github.com/victordo1659/reins/blob/main/CHANGELOG.md).

## License

[MIT](LICENSE)
