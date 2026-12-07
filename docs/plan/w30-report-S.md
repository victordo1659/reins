# W30 S report: sub-agents that behave, and playbook suggestions

Branch feat/w30-lean, HEAD f556009 plus uncommitted edits. Nothing was added, committed, stashed or reset.

## What changed

- **Hint no longer offers reins_parallel.** `finder.ts`: `suggest` drops `tool:reins_parallel` (const `NEVER_SUGGESTED`). It is still found with `reins_find`. The tool list already holds `reins_helpers`.
- **Helper prompt.** `agent-tools.ts` has a new pure `helperPrompt(task, i, n)`. `callHelpers` in `session.ts` used to send `task prompt + "The whole job, for context: <all user messages>"`. That is why a helper said "I didn't write b.txt or c.txt". Now a helper gets: "You are helper i of N", do only your part, no helpers of your own, the files it may write (or "you only read"), reply in a few lines, then its own part (name and prompt). No chat text.
- **Terminal.** `callHelpers` logs two note lines per helper: `Helper 1 (a) started.` and `Helper 1 (a) done, $0.01.` `cli-terminal.ts` `watch` skips engine rows whose `step` starts with `helper-`. Their text and tool lines stay in the chat log under the step.
- **Wording.**
  - `reins_helpers` description: use it for 2+ independent parts that each take many tool calls, for a wide search across many files or areas, and always when the user asks for subagents or parallel work; do small or linked work yourself.
  - `30-parallel.md` first paragraph says the same, plus "each helper sees only its own part, so write that part out in full".
- **Playbook suggestion.** The "user said or showed that this kind of job comes back" condition is gone from the `reins_suggest_playbook` description (`agent-tools.ts`), from `40-save.md`, and from the big-job note (`session.ts`, now "If this was a large job and its steps fit the blocks ..."). Once per chat and the never-for-small rules are kept.

## Sources for the "use agents on your own" wording

I could not read them. Reads of the npm global `@anthropic-ai/claude-code` and of `C:/Users/Admin/AppData/Local/hermes` were not granted, and I did not go round that with the shell. So the wording follows the task's own summary (Claude Code: use agents proactively for broad searches and for independent parts; Hermes: delegate_task), not a quote. Please check it against the real texts if the exact spirit matters.

## Tests (new, in `session-helpers.test.ts` and `finder.test.ts`)

Red check: HEAD's version of one source file put back at a time (via `git show`), then restored.

- Hint never lists `tool:reins_parallel`, even when the message names it: red with HEAD `finder.ts`.
- Helper prompt holds its task, files, "helper 1 of 3", and not the user's message: red with HEAD `session.ts`.
- Terminal prints started and done per helper and none of the helper's text or tool lines: red with HEAD `session.ts` (no note lines) and red with HEAD `cli-terminal.ts` (text leaks).
- Big-job note offers `tool:reins_suggest_playbook` with no "again / comes back" condition; the suggest tool description and `40-save.md` have none: red with HEAD `session.ts` and with HEAD `40-save.md`. (HEAD `agent-tools.ts` also fails it, and fails others because `session.ts` imports `helperPrompt`.)
- The test rig got a `suggest` dep, a child text event, and a captured child prompt list.

Passing: session-helpers (11), finder (48), agent-tools-pure + session-loader + cli-ask + cli-media (99), agent-tools + mcp-trigger-e2e (20, 1 skipped). `tsc --noEmit` clean. eslint clean on the changed files. One earlier red run failed everything because I wrote HEAD files with Set-Content and mangled them; the files were restored from backup and the check redone with `cmd` redirects.

## Paid probe (claude-sub, `reins ask --yes`, scratch E:/bench/w30/probe-h2, after `npm run build`)

Cost $0.0529 (the earlier run was $0.053). The README was not committed in the scratch repo (a git add was refused by the tool layer; `git init` and the README are there).

```
Reins: working in E:\bench\w30\probe-h2
--yes: Reins says yes to reading and editing files in this folder and to a short list of check commands (...).
  Give these parts to helpers: a, b, c.
Helper 1 (a) started.
Helper 2 (b) started.
Helper 3 (c) started.
Memory started a store in E:\bench\w30\probe-h2\.knowl for this project.
Helper 1 (a) done, $0.01.
Helper 2 (b) done, $0.0047.
Helper 3 (c) done, $0.0047.
I had three subagents write the files in parallel: `a.txt` (waves), `b.txt` (night and moonlight) and `c.txt` (ships and sailors). Each helper reported success, but I haven't opened the files to check them.

The only poem text I saw is in the `b.txt` report:
> The moon lays a silver road across the sleeping tide,
> and the dark waves hush their secrets where the night ships glide.

For `a.txt`, the helper only described the idea (each wave is an unsigned letter from the moon). For `c.txt`, it only said the poem is about ships and sailors.
Changed 3 files. To put them back: reins undo r_c5d9c663
Cost: $0.0529
```

- No `Suggested: tool:reins_parallel.` line.
- One short line per helper, started and done with cost; no helper reply in the terminal.
- All three files exist (a.txt, b.txt, c.txt). No helper complained about missing files.
- Open: the lead's summary says it "saw only the b.txt report poem". Helpers reply in a few lines and the lead did not open the files. A line in the helper prompt like "include what you wrote" may help; not changed.
