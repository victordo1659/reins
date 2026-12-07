# Reins

**Let the AI code without fear.** Reins lets an AI work in a folder on your computer. You watch each step, see every change, and can put files back.

- **Undo.** Before each job, Reins saves your project folder. Put it back with one click, even after commands. It does not cover the contents of git-ignored files, `node_modules/` (by default), files outside the folder, folders over 20,000 files (changeable in Settings), a job whose save takes over 30 seconds, saves older than 14 days, or parallel tasks (they work on copies).
- **Cost.** The cost is always shown. Every chat stops at a dollar limit ($2 unless you change it in Settings > Safety) and asks before it spends more; a run can have its own limit. The reply in progress finishes, so the total can go a little over.
- **Asking.** Reins asks before it runs a shell command. The exceptions: Auto-approve is on; the commands of a playbook you trusted once; the tests of a "run several tasks" job (anything else there is refused); and the check commands of `reins --yes`.

## Install

Take the desktop app for Windows from the [latest release](https://gitlab.com/dat999zx/reins/-/releases). It needs no Node. It is not signed yet, so Windows says "Windows protected your PC" on first run: click More info, then Run anyway. At start the app asks gitlab.com once if a new version is out and shows a link; set `REINS_NO_UPDATE_CHECK=1` to turn that off.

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

The **Agents** board lists every chat and task with its state. **Notifications**: allow them and the app tells you when an AI needs you, when a job is done and when it failed (the desktop app asks for itself; in a browser a line offers it after your first message).

**Run several tasks at once**: in the Agents board, press Run in parallel, type one task per line, press Start. Each task works on its own copy of your project and the results are merged. This needs a git project. If your folder has changes that are not saved, Reins can save them in git for you with one click, after it shows the list; it cannot make the git project, and for that or a missing git name it says what to ask the AI for. Give the run a dollar limit before you start (the form fills in $5 for all tasks together).

## Schedule a job

A scheduled job is a prompt (or a playbook) that Reins runs for you on a timetable, in a folder you pick. Each run is a normal chat, titled `Scheduled: <name>`, so you can open it and read it. Open the **Schedule** view in the activity bar to add, run now, pause and remove jobs, or use `reins cron` in the terminal. You can also ask the agent in a chat ("every morning check the build"): it uses the `reins_cron` tool and asks you once before it saves the job.

A schedule is one of four forms, in this computer's local time:

- `30m`, `2h`, `1d`: once, that long from now.
- `every 30m`, `every 2h`, `every 1d`: again and again (at least every minute).
- `0 9 * * *`: a cron line of five fields.
- `2026-12-08T09:00`: once, at that date and time. A time that has passed is refused.

- **Missed runs.** If Reins was closed or the computer slept, a repeating job runs once when Reins is back, never a burst. A one-shot that was missed is not run; the page shows `missed x3` with the count.
- **One run at a time.** A job whose last run is still going is skipped, and the page says so.
- **Asking.** A scheduled run follows the one Auto-approve setting (below). With it off, the run stops at its first question, shows as `needs you`, and the app notifies you; answer it in the chat. With it on, the run has full permission and nobody is asked.
- **Deliveries.** When a run ends, Reins tells you: a note in the run's chat (the app notifies you), and a file `~/.reins/cron/output/<job>/<time>.md` with the answer. Each is sent at most once, and a skip or a miss is sent once per streak. Files older than 14 days are deleted. A job can add more places as `"<id>"` or `"<id>:<target>"` (`--deliver` or the form); a mod can add one (see `packages/server/src/mods/README.md`).
- **Model and effort** are yours: you set them in the form or with `--model` and `--effort`. The agent cannot choose them, and a job it makes is checked for prompt-injection words before it is saved.
- **Keep Reins running.** Jobs run only while a Reins server runs. In the desktop app, Settings > Safety > "Keep Reins running in the tray" (on by default) hides the window when you close it, keeps a tray icon (Open and Quit), and starts Reins at login with no window. It starts at login on Windows and macOS only; on Linux the window still hides to the tray. With it off, closing the window stops Reins and jobs stop with it. If you use only the terminal, keep `reins serve` running (or start it at login yourself). A `reins ask` or `reins run` command also runs due jobs while it is up.

```
reins cron list
reins cron add "every 1d" "check the build and say what broke" --name build --folder . --cap 0.5
reins cron pause|resume|remove|run <id>
```

`add` also takes `--playbook <id or file>` (instead of the prompt), `--model`, `--engine`, `--effort` and `--deliver`.

## Web search and pages

The agent has two tools in every new chat:

- **web_search** looks a question up and gives titles, addresses and a line each. It needs no key: it uses DuckDuckGo, then Bing. Add a Brave, Tavily or Exa key (as the variable `BRAVE_API_KEY`, `TAVILY_API_KEY` or `EXA_API_KEY`, or saved with the mod's key route) or your own SearXNG to use that first. It never asks; it sends only the query, and not if it holds one of your saved keys.
- **web_fetch** reads one page or PDF and gives the text as Markdown. A page that needs JavaScript is read with Edge, Chrome or Chromium on your computer, when one is installed (`fetch.browser` sets which). A long page is saved to a file, and the agent reads the parts it needs. It asks once for each site in a chat. It does not open local or private addresses (`localhost`, `192.168.x.x`, `169.254.x.x`) unless you list the host in `fetch.allowHosts`, and it refuses an address that holds a saved key.

The two tools add about 200 tokens to each request. Take them out of Settings > Safety > More > "Always loaded in a new chat" to make them loadable only on request. `reins doctor` shows the search backend and the browser it found.

## Auto-approve

Auto-approve is one setting for all of Reins. Turn it on in any chat and it is on in every chat, every parallel task and every scheduled run, and in new chats, until you turn it off. `reins ask --auto` turns it on too, for every chat, and says so. Chats that had it on before this release start with it off. It is separate from `reins ask --yes`, which is for one job only.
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

Put playbooks in `<project>/.reins/workflows/` or `~/.reins/workflows/`. More in [`examples/`](https://gitlab.com/dat999zx/reins/-/tree/main/examples).

## The pieces

| | |
|---|---|
| **Steps** | `phase`, `say`, `run` (a shell command), `gate`, `verify`, `if` / `else`, `repeat`, `model` (switch the model, open a USD budget), `subagent` (a step in a session of its own), `end` (stops the playbook), `fork` (runs branches at the same time), `playbook` (runs another playbook file from the `blocks/` folder, with inputs) |
| **Conditions** | `tests`, `cmd`, `diff`, `touches`, `same`, `attempts`, `drift`, `done`, `approve`, `llm`, `review`, joined with `and` / `or` / `not` |
| **Wires** | `next` from a `fork` starts a branch (only the fork has the `next` handle), `on-fail` goes back and retries (with a max) |
| **Auto cards** | `## whenever <condition>` fires a `now:` or `stop:` card by itself, e.g. `whenever attempts > 3` |
| **Live cards** | Drop onto a running session: `guard`, `stop`, `now` |
| **Budgets** | Every loop has a `max`; the run has turns, minutes and dollars. Each run ends with a receipt |

Reins checks a playbook before it runs (unknown steps, bad globs, dead wires, unreachable steps).

## Command line

```
reins                          open the app
reins "fix the failing test"   one job in this folder, in the terminal
reins ask "<prompt>"           the same; use it for a one-word prompt or one that starts with a command word
  --yes        say yes to file edits here and to a short list of check commands; refuse the rest
  --cap <usd>  this chat's dollar limit (default: Settings > Safety, $2)
reins history                  jobs with changes in this folder
reins undo [<id>]              put the files of a job back (the newest by default)
reins parallel <tasks.txt>     one task per line, each on its own copy, merged after its check
reins status                   what is running and what needs you
reins cron <list|add|pause|resume|remove|run>   scheduled jobs
reins run <file>               run a playbook file
  --provider <id>  --model <m>  --effort <e>  --yes
reins run --resume <runId>     pick a playbook run back up
reins check <file>             validate a playbook
reins print <file> [--write]   print it in standard form
reins doctor [--no-probe]      check Node, SQLite and your AI
reins --version                print the version
reins serve [--port <n>]       the local server, without opening a browser
```

- Without a terminal (a pipe, CI) Reins never waits: it says no to what it would ask and prints what it answered.
- With the app open, jobs started here show on its Agents board.
- A chat stops at its dollar limit and asks before it spends more.
- Jobs you schedule need a running Reins server (see Schedule a job).

## Safety

- The server listens on `127.0.0.1` only and needs the token from the link `reins` prints.
- `run` commands need your OK the first time.
- State (runs, sessions) is one SQLite file in `~/.reins/`.

## Limits

- A scheduled job has no dollar, time or count limit unless you set one. A cap on the job itself (the form, `--cap`, or `cap_usd` from the agent) applies to that job. Four settings are read by the scheduler and are 0, meaning none: `cron.capUsd` (a default cap for each run, and the most an agent may set), `cron.dayUsd` (all scheduled runs in a day), `cron.maxMinutes` (one run's time, not counting time spent waiting for you) and `cron.maxRunning` (runs at once). There is no page or route for these four yet; they are saved settings in the Reins database.
- A task started from "run several tasks" runs under a budget of 20 turns and 30 minutes. A longer task stops and waits for Resume all.
- Run several tasks at once needs a git project and a git name set up.
- The Windows app is unsigned. There is no macOS or Linux download in this release.
- Undo has the gaps listed above.

## Develop

```
git clone https://gitlab.com/dat999zx/reins && cd reins
npm ci
npx playwright install chromium   # for the browser smoke test
npm run build && npm test
```

Three packages in `packages/`: `core` (format, engine), `server` (CLI, HTTP, provider adapters; published as `reins-ai`), `app` (the UI). Changes are listed in the [CHANGELOG](https://gitlab.com/dat999zx/reins/-/blob/main/CHANGELOG.md).

## License

[MIT](LICENSE)
