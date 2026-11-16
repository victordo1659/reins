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

The npm package is still the older 0.1.2: it has no notifications, no plain "run several tasks" form and no update check. It needs **Node 22.12+**. Run `reins doctor` to check.

Reins uses [Claude Code](https://claude.com/claude-code) with your own login by default; 11 other providers can be added in Settings. Undo needs Git 2.26 or newer (Claude Code on Windows already needs Git).

## What you see

`reins` opens a local web app with three views of a chat and its playbook:

- **Chat**: the live session, questions (approve a gate, trust a command), cards.
- **Blocks**: the steps as a nested list. Add from a palette, drag to move.
- **Text**: the file itself. The other views edit this text, nothing else.

The **Agents** board lists every chat and task with its state. **Notifications**: allow them and the app tells you when an AI needs you, when a job is done and when it failed (the desktop app asks for itself; in a browser a line offers it after your first message).

**Run several tasks at once**: in the Agents board, press Run in parallel, type one task per line, press Start. Each task works on its own copy of your project and the results are merged. This needs a git project. If your folder has changes that are not saved, Reins can save them in git for you with one click, after it shows the list; it cannot make the git project, and for that or a missing git name it says what to ask the AI for. Give the run a dollar limit before you start (the form fills in $5 for all tasks together).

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

## Safety

- The server listens on `127.0.0.1` only and needs the token from the link `reins` prints.
- `run` commands need your OK the first time. A change to the project's `.claude/` hooks or MCP config asks again.
- State (runs, sessions) is one SQLite file in `~/.reins/`.

## Limits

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
