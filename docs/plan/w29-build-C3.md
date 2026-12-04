# W29 C3: mid-turn clearing must also clear big old tool CALL inputs

You are a builder in the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w29-shine). Do NOT git add, commit, stash, checkout or reset. Report to `docs/plan/w29-report-C3.md` (plain words, short bullets, no em dashes).

## Why (real run, ProgramBench jq, Reins build c445ffe with W29 C + C2)

Read `docs/plan/w29-report-C.md` and `w29-report-C2.md`. The real context still grew to 201k over 61 calls and never dropped. The conversation (about 561 KB) holds, in chars/4: Bash call inputs 42.6k (the agent writes whole Go files with `cat > x.go <<EOF` heredocs), Write inputs 8.3k, tool RESULTS only 11.2k, plus 50 thinking blocks whose signatures are about 250k chars. C clears only tool result bodies, so there was almost nothing to clear. Anthropic's own context editing has the same split: `clear_tool_uses` with an option `clear_tool_inputs`.

## Fix (extend `clearOldResults` in compact.ts; same trigger, same keep window, same persistence)

When over the trigger, for old tool rounds outside the newest-30k window, also replace long string fields in tool CALL args (any string field over the STUB_OVER size) with a short stub that keeps the first line and the size, for example `[cleared by Reins, was 12,400 characters; first line: cat > main.go <<'EOF']`. Keep args a valid object with the same keys, keep ids and pairing, never touch the newest window, the user's messages, assistant text, or thinking/reasoning blocks (signatures must be sent back unchanged). Clear the oldest rounds first until under the target, results and inputs together.

Also check, from the code and the Anthropic docs you can read in the repo or wire code, whether old thinking blocks from EARLIER tool rounds of the same turn may be dropped safely on the anthropic-messages wire; do NOT implement dropping them; just report what you find with evidence.

## Tests

- A fake turn where the context is mostly big Bash heredoc inputs: clearing brings it under the target; inputs stubbed, keys kept, pairing intact, newest window untouched; red without the fix.
- Existing `loop-clear.test.ts` tests stay green. tsc, eslint on changed files, loop tests with `--maxWorkers=2`.

No Docker, no benchmark, no paid runs: a benchmark is running.
