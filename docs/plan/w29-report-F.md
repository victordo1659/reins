# W29 F: file work goes through the file tools

## Changed
- `packages/server/src/loop/tools.ts`: the shell tool description (Bash and PowerShell) now says to use it for programs, builds, tests and git, and to use Read, Write, Edit, Glob and Grep, not cat, head, tail, sed, awk, echo or heredocs, to read, create, change or find files.
- `packages/server/src/loop/system.ts`: one sentence added to the opening "who" line, only when Write is among the offered tools (so read-only subagents do not get it). No new section; the prompt grows by about one line.

## Wires and modes
- Both wires (anthropic-messages and openai-responses) build the request from the same `TOOLS` table and the same `systemPrompt()`, so both get the text. No wire code changed.
- Chat and headless `reins ask` both go through the engine's `systemPrompt()` call, so both get it.

## Tests
- Added to `packages/server/test/loop-system.test.ts`: the prompt has the guidance when Write is offered and not otherwise; both shell descriptions have it.
- No snapshot or byte-identical prompt test pinned the old text, so none were updated. Existing checks on "You have these tools: ..." still pass (the sentence follows it).
- I did not run the new tests against the old code to see them red; they assert strings that only exist after the change.
- Run from the repo root (vitest fails from packages/server): loop-system, loop-tools, loop-approvals, loop-memory with `--maxWorkers=2`: 197 passed, 1 skipped (POSIX FIFO test, expected on Windows).
- `tsc --noEmit` clean. eslint on the three changed files clean.

## Not done
- No benchmark or paid run, so whether the agent now stops writing files with heredocs is unmeasured.
