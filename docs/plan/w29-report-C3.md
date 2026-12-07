# W29 C3: mid-turn clearing also clears big old tool call inputs

## What changed
- `loop/compact.ts`, `clearOldResults`: same trigger, same 55% target, same persistence (the cleared prefix is kept in `history` by the engine; the file keeps the full text).
- Old tool CALL inputs are now cleared too: every top-level string field over `STUB_OVER` (500 chars) in a `tool_call` becomes `[cleared by Reins, was 12,400 characters; first line: cat > main.go <<'EOF']` (first line cut to 80 chars; new exported `clearedArg`).
- The args stay an object with the same keys; short fields (like `description`) stay as they are. Ids, names, pairing unchanged.
- Oldest first, results and inputs together, walking messages in order until the estimate is under the target.
- The newest-30k window now counts results AND call inputs. Before, only results counted, so a turn with tiny results had a "window" that covered the whole history and nothing was cleared. Existing tests unchanged by this (calls there are tiny).
- Never touched: user messages, assistant text, thinking blocks (signatures go back unchanged), the newest window.
- Limit: only top-level string fields. A big string nested inside an object or array in args is not stubbed (Bash and Write are top-level; add nesting if a tool needs it).

## Tests (`loop-clear.test.ts`, 17 now)
- New: 20 Bash heredoc rounds (42k chars each, results 20 chars), trigger 150k. Under the target afterwards; first round's `command` is the exact stub; keys kept; `description` kept; ids and block types identical; newest 3 inputs whole; thinking block with signature equal to the original; the input messages not mutated.
- Not run red against the old code (no stash allowed). Without the change the inputs are never touched and 200k stays 200k, so it cannot pass.
- The 16 earlier tests (pure and engine, both wires) stay green.

## Checks
- `tsc --noEmit` clean. eslint clean on compact.ts and loop-clear.test.ts.
- `loop-clear.test.ts` 17 passed (`--maxWorkers=2`). I did not run the wider loop suite; only this file and tsc/eslint.

## Can old thinking blocks of earlier rounds in the same turn be dropped? (not implemented)
Short answer: not safe to assume. Treat as no unless tested against the real API.
- Our wire code (`mods/anthropic-messages/index.ts:7-8, 90-95`): thinking blocks are sent back only for assistant messages after the last plain user message, i.e. inside the current turn. Older turns' thinking is already dropped by us, with the flag `THINKING_ONLY_IN_THE_TURN`, marked "[needs key]: confirm against the real API in Task 29". So that rule is unconfirmed by us too.
- `assistantPart` (line 80) already skips a thinking block with no signature, so dropping is mechanically easy. A part left empty is omitted (line 96).
- Anthropic's documented rule, from memory (no Anthropic docs are in the repo, I could not check them here): during a tool use loop the thinking blocks must be passed back unmodified, and the API checks the signature; a modified or missing block in the continuing turn can be rejected, and the sequence of the assistant turn must match the original output. Older-turn thinking may be stripped and the API ignores it. For the current turn the docs say to keep it.
- Anthropic's own context editing has `clear_thinking` with a `keep` setting (default keeps only the latest assistant turn's thinking), which suggests dropping older thinking is supported by the API. But that is a server-side strategy; a client-side drop in a same-turn tool loop is the case the docs warn about.
- Weight: the run had 50 thinking blocks, about 250k chars of signatures, so it is the biggest part of the 201k. Worth a real-API test of "drop all but the last round's thinking" with a key before building it. Expect a 400 ("thinking blocks ... cannot be modified") as the failure mode; if it works, the same one-line rule can drop them in `toMessages`.
