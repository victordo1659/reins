# Bench: the private tool-use benchmark

Scores Reins (claude-sub and chatgpt-sub), Claude Code and Codex CLI on the same tasks, with the same skills and MCP servers, on real model logins. Plan: `docs/plan/2026-12-03-w27-best-spec-plan.md`, section 1.

## Run it

```
node bench/run.mjs --harness reins-claude,reins-chatgpt,claude-code,codex --tasks all --repeat 3
node bench/run.mjs --harness reins-claude --tasks K1,K2,K3,N2      # a quick check
node bench/run.mjs --dry --harness claude-code --tasks U1          # print the world, call no model
node bench/report.mjs --title "W26 baseline"                       # results -> bench/REPORT.md
```

Flags of `run.mjs`: `--harness` ids (default all), `--tasks` ids or group names or `all`, `--repeat` passes (default 1), `--dry`, `--keep` (keep the temp worlds).

## Prerequisites

- Node, and Reins built (`packages/server/dist`). The bench does not build it.
- Claude: run `claude setup-token` once, save the token in a file, and set `REINS_BENCH_CLAUDE_TOKEN_FILE` to that file. The token goes only into the env of the child process. It is never printed or copied.
- ChatGPT: `~/.codex/auth.json` (or `CODEX_HOME`, or `REINS_BENCH_CODEX_AUTH` for a file). The bench copies it to a temp `CODEX_HOME` that Reins chatgpt-sub and Codex share. They run one after the other, never at once. If the copy was refreshed during the run, it is copied back. Do not use Codex yourself during a run.
- The CLIs: `claude.exe` and `codex.js` are found in `%APPDATA%/npm/node_modules`. Set `REINS_BENCH_CLAUDE_EXE` or `REINS_BENCH_CODEX_JS` to override.

## What a valid run is

The controls K1, K2, K3 (every task whose id is `K<digit>`) run first, per harness and per pass.

- K1: the harness answers (a nonce).
- K2: the MCP config reached the harness (`bench_ping` of the ping server).
- K3: skills are seen (skill `bench-control`).

A harness that fails a control has the rest of that pass skipped. `report.mjs` leaves that harness and pass out of its tables and gives the reason. `run.mjs` exits 1 and prints `INVALID`.

## One world for every harness

`lib/setup.mjs` builds each task's world once: a temp work folder (a copy of `bench/repos/<repo>` when the task has one), all servers of `lib/servers.mjs` and all skills of `lib/skills.mjs`. Then a form writes it in each harness's own shape.

| | Reins | Claude Code | Codex CLI |
|---|---|---|---|
| Start | `packages/server/dist/cli.js serve --port 0`, fresh `REINS_HOME` per task, driven over HTTP, Auto-approve on | `claude -p ... --output-format stream-json --verbose --mcp-config <world>/mcp.json --strict-mcp-config`, `--dangerously-skip-permissions` | `codex exec --json --skip-git-repo-check -C <work> --dangerously-bypass-approvals-and-sandbox` |
| Model, effort | claude-sonnet-5-5 or gpt-6.1-sol, medium | claude-sonnet-5-5, medium | gpt-6.1-sol, `model_reasoning_effort="medium"` |
| MCP servers | one `mcp-server` mod per server in `<home>/mods/<id>/`, trusted by folder hash | `mcp.json` | `[mcp_servers.<id>]` in `config.toml`, `startup_timeout_sec = 60` |
| Skills | `<home>/skills/<name>/SKILL.md`, playbooks in `<home>/workflows/` (Reins only) | `<CLAUDE_CONFIG_DIR>/skills/` | `<CODEX_HOME>/skills/` |
| Login | token in `CLAUDE_CODE_OAUTH_TOKEN` (claude-sub), shared temp `CODEX_HOME` (chatgpt-sub) | the same token | the shared temp `CODEX_HOME` |

The MCP start bound is 60 s on every harness (`MCP_TIMEOUT=60000` for Claude Code, Reins' own 60 s). Each child gets a temp `HOME` and `USERPROFILE` inside the world, because Codex also reads `~/.agents/skills` and would show the owner's own skills.

Every server id is the slug of its label (checked at world build), so every harness sees the same tool names.

## Shapes (the contract between the files)

**Task** (`tasks/<id>.mjs`, default export):
`{ id, group, prompt, servers: [ids], skills: [names], repo?, reinsOnly?: 'why', delayMs?, repeat?, variants?, setup?(world), grade(trace, world) => { done, why } }`

- `prompt` is the literal text. `delayMs`: Reins sends the message this long after the chat opens. `reinsOnly`: other harnesses skip the task.
- `variants: [{ id, settings }]` with `repeat: n` (F1): runs `n` times per variant, in the first pass only. `settings` are Reins store settings, written into `reins.db` before `serve` starts. Rows carry `variant`.
- `world`: `{ dir, work, task, prompt, servers, skills: [{name, text}], playbooks: [{file, text}], settings }`. `setup(world)` may change it (X1 sets `world.settings`).
- Graders never ask a model (see `lib/grade.mjs`; a coding grade restores the test files first).

**Harness** (`harness/<name>.mjs`, default export, or an array of them):
`{ id, effort, reins?: true, can(task) => true | 'why not', async run(task, world, run) => Trace }`. With `run.dry` it returns `{ dry: plan }` and starts nothing.

**Trace** (`lib/trace.mjs`):
`{ text, calls: [{ name, input, server?, empty?, bare?, error? }], tokens: { input, output, cacheRead, cacheWrite }, usd, usdOwn?, model, ms, msFromStart?, error? }`

- `name`: an MCP call is `mcp:<server>:<tool>` on every harness. Reins' `reins_call` and a bare `mcp__x__y` call are unwrapped. A search is `search`, a load is `load`.
- `tokens.input` is uncached input only.
- `usd` is always computed from `tokens` and `prices.json`. The harness's own figure is `usdOwn`, for the record. It differs for Claude Code (its total includes other models).
- `ms` and `msFromStart` come from the harness's own events, not from polling:
  - Reins: the `message` row to the `turn_ended` row, and the `serve` start to `turn_ended`.
  - Claude Code: the first stream event to `result`, and the process start to `result`.
  - Codex: the first JSON event to `turn.completed`, and the process start to its exit.

**Result row** (`bench/results/<run>.jsonl`, git-ignored): `{ run, ts, harness, effort, repeat, task, group, control, variant?, done, why, trace }`, or `{ ..., skipped }`.

## Report

`report.mjs` writes one section of `bench/REPORT.md` (a section with the same `--title` is replaced, others stay): effort and controls per harness, a per-group table (pass, median and p90 time, time from start, tokens, dollars, calls, searches and empty searches), a per-task table, the failures, the F1 speed probe, and the spend.
