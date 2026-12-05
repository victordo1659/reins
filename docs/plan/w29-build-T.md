# W29 T: drop old thinking blocks in a long turn, if the real API accepts it

You are a builder in the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w29-shine). Do NOT git add, commit, stash, checkout or reset. Report to `docs/plan/w29-report-T.md` (plain words, short bullets, no em dashes).

## Why

Read `docs/plan/w29-report-C3.md`. After W29 C/C2/C3, the biggest part of a long headless turn's context is thinking blocks (jq run: 50 blocks, signatures about 250k characters, and the hidden thinking tokens behind them count as input on every call). The anthropic-messages wire (packages/server/src/mods/anthropic-messages/index.ts) already drops thinking from earlier TURNS (flagged `[needs key]: confirm against the real API`) but keeps all thinking of the current turn.

## Step 1: real probe (paid, tiny; budget about $0.20)

Use the Claude subscription (OAuth) the way Reins' claude-sub provider sends it, from a small node script under `E:/bench/w29/probe/` (not in the repo). The token: read it from the file `C:/Users/Admin/.reins-bench/claude-token` if it exists, else find how Reins' claude-sub provider gets its credential on this machine and use that path in code. NEVER print the token, never put it on a command line, never write it to any file. Model claude-sonnet-5-5 with thinking on (as Reins sends it), a fake tool, and a 4-step tool loop inside ONE user turn. Then replay the same conversation in variants and record the API's answer (200 or the exact error text):
1. all thinking kept (control);
2. thinking removed from every assistant message except the LAST one;
3. thinking removed from all assistant messages;
4. thinking of older steps replaced by nothing but the last two kept.
Also confirm the earlier-turn rule the wire relies on (thinking from a previous user turn dropped) and clear the `[needs key]` flag if it is confirmed.

## Step 2: build only if a variant is accepted

If variant 2 (or 4) is accepted: when the mid-turn clearing (W29 C, `clearOldResults`, setting `clearResultsAt`) cuts, also drop the thinking blocks of the cleared old rounds on the anthropic-messages wire, keeping the thinking of the newest rounds; persist like C (cleared prefix reused so the cache breaks once per cut). If no variant is accepted, change nothing and report the exact API errors.

Tests: fake-provider turn proves old thinking is dropped only at a cut and only for cleared rounds, the newest kept, red without the change; existing loop-clear and wire tests green; tsc and eslint on changed files; `--maxWorkers=2`.

Do not touch packages/server/src/loop/tools.ts or system.ts (another builder is changing them). No Docker, no benchmark.
