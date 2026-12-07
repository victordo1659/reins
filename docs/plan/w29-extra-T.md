## Lead notes (resume)

The first T run stopped because writing to E:/bench/w29/probe/ was denied. Write the probe script inside the worktree instead: `docs/plan/probe/thinking-probe.mjs` (docs/ is gitignored, so it never gets committed). Reading `~/.claude/.credentials.json` (claudeAiOauth) in code is approved, as you planned: never print the token, never put it on a command line, never write it anywhere. Run the probe, then do Step 2 only if a variant is accepted.
