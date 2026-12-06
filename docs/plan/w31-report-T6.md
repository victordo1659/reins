# W31 T6 report: background review of skills and memory

Done. tsc clean, eslint clean on every changed file. Tests green: session-review (19), cli-ask-review (3), session-helpers, agent-tools, agent-tools-pure, loop-agent-tools, guidance, finder, loop-host-notes, settings, cli-ask, cli-ask-run, cli-ask-slash, toy-ask, m3-task-f-cli. No git add, commit, stash, checkout or reset. No paid run.

## Read this first
- The Hermes file `background_review.py` could not be read: the tool asked for a permission that was not granted, and I did not go around it. The prompt is written from the owner's description (preference order, "do not capture" rules, "Nothing to save."). Compare it with Hermes' `_SKILL_REVIEW_PROMPT` and `_MEMORY_REVIEW_PROMPT` when you can; it is one constant block each in `review.ts`.
- Files touched beyond the task's named ones: new `packages/server/src/review.ts` (the pure parts), `packages/server/src/cli/ask.ts` (task item 6), new tests. `packages/server/src/server.ts` has the new `review` route.

## What changed
- Removed: `bigJobNote`, its constants and wiring (`session.ts`), the `suggest` member of `agentTools`, `agentTools.suggest` in `server.ts`, and the three note tests in `session-helpers.test.ts` (one small test stays: no "comes back" in the `reins_skill` text and the guidance). `40-save.md` is as it was. The engine's `hostNotes` feature and its own tests stay (the review does not use them).
- `review.ts` (new): `dueOf`, `hardIn`, `transcript` (the chat as plain text: user words, answers, one line per tool call and result; whole text redacted, newest 24,000 chars kept), `reviewPrompt`, the tool lists, `NO_SAVE_WORDS`.
- `session.ts`: `reviewDue`, `reviewSoon`, `runReview`; `openSubagent` takes an optional second argument (the review kit: its own tool specs and `onAgentTool`, its own approve and `preTool` allow list, optional Knowl `hostConfig`; no memory recall in its prompt, no user hooks). `callLoader` takes an optional ctx (the review reads skills with its own loaded set, so it never marks anything loaded in the chat). `plainTurn` calls `reviewSoon()` after a good, non-compaction turn. Close and server stop abort the review.
- `settings.ts`: `review` (true), `reviewEvery` (10), `reviewModel` ('' = the chat's model, else `provider:model`).
- `server.ts`: action `review` on `/api/sessions/:id/review`: `{off}`, `{hold}`, `{wait}`, or `{}` (starts one when due, answers `{running}`).
- `cli/ask.ts`: `--no-review`. Ask sends `hold` after it makes the chat (so the review does not start by itself), and after the answer (and any run it follows) asks the server to start a due review. If one runs, it prints `Reviewing for skills and memory. Ctrl-C to skip.` and waits. Ctrl-C leaves at once (the server stops the review when it closes).

## How it works
- Due, after a plain turn ends (not a compaction, not while a run is set, not in a parallel task chat): tool calls of the chat's own line since the last review >= `reviewEvery`, or the hard signal (a skill or skill-folder playbook was loaded this job and an error result came after it), or, with Knowl on, user turns >= 10. Rows with a `step` (helpers, the review itself) are not counted. Both due give one combined prompt.
- Counters are a mark (a log sequence number) in memory, set at open: a restart counts from the reopen (`ponytail:` comment).
- One at a time per chat; the review is not awaited, so a new message starts at once.
- Tools of the review agent: `reins_find`, `reins_load`, `reins_skill`, plus `knowl_query`, `knowl_store`, `knowl_update` when Knowl is on and a memory review is due (the backend's other tools are cut from its tool list). Every other call is refused by a `preTool` allow list and by its approve (`reins_call` too: the prompt says to call by name). The loop engine still lists its own file and shell tools to the model; they are refused when called, not hidden. If you want them hidden, the engine needs an allow list option (not built).
- Saves: `reins_skill` in a review runs `callSkill` with no card, only when the chat has auto-approve or `--yes`. Otherwise it answers `Not saved: ...` and the prompt says to write the change as text; the result row then shows that text (cut to 800 chars). The T4 note rows for each save stay.
- Result row (type note, with `review: true`, `saved`, `knowl`): `Reins reviewed this chat: saved the skill csv-report (create); stored 1 Knowl finding.` or `... nothing to save.` or `... not saved, because saving needs your yes. It would change: <text>`. A failed review gives `Reins could not review this chat: <why>` (once per review, so a hit chat limit repeats it every 10 calls; say if you want it silent).
- Cost: after the review a `turn_ended` row `{ text: '', cost }` (unknown when the engine gave no cost), as the failed-turn paths do, so it is on the chat's cost.
- The review runs as step `review` through `openSubagent`: its rows are in the log with `step: 'review'`, like a helper's.

## Prompt size
- Fixed words: 1,581 chars (skill review), 927 (memory review), 1,877 (both), about 400 to 470 tokens (estimate, no tokenizer run). The chat part is capped at 24,000 chars, about 6,000 tokens. The three tool specs add about 450 tokens. Worst case is about 7,000 input tokens for one review.

## Tests and red checks
`session-review.test.ts` (fake engine): due by 10 calls and not at 9; `reviewEvery` moves the bar; hard with 3 calls (full id, bare name), not when the error came first, not with no error, not with no skill, not for an unknown id; memory only with Knowl on and 10 user turns; not during a run; not in a parallel task chat; setting off = never; counts restart after a review; one at a time and a new message does not wait; tools offered are exactly the three, every other refused; Knowl tools filtered to the three; prompt has no em dash and carries the chat; a save logs the T4 note, one review row naming it, and the cost; a Knowl save counted; auto-approve off saves nothing and shows the proposal, no card; a failed review says so; the review does not mark skills loaded. Pure: `dueOf`, `transcript` (redacted, bounded, newest kept).
`cli-ask-review.test.ts` (real loop on the fake provider): the line is printed and the review's model call happens; `--no-review` skips both; setting off skips; not due prints nothing.

Red (the source put back or broken, the test run, restored):
- `session.ts` at HEAD: 17 of 19 session-review tests red (all but the two pure ones).
- `|| run` removed: "none while a playbook runs". `fenced` check removed: "none in a chat that is a parallel task". `review` setting guard removed: "the setting off means never". `reviewing ||` removed: "only one at a time". `preTool` allow list removed: "offers exactly reins_find...". `canSave` forced true: "with auto-approve off it saves nothing".
- `review.ts`: hard flag removed: "a loaded skill and then an error is hard" and the `dueOf` test. Knowl condition removed: "a memory review needs Knowl on" and `dueOf`. Em dash put in the prompt: "the prompt has no em dash". Helper rows counted: the `dueOf` test. A fourth tool added: the tools test. "Saving is off" words removed: two tests red.
- `cli/ask.ts` at HEAD: "a due review runs before the exit" and "the review setting off" red (no `--no-review`, no line).

## Left for others
- T8 (app): the review row has `review: true`; show it as a note. Its `saved` list holds text like `the skill csv-report (create)`.
- The window `hold` is per chat in memory, set only by `reins ask`. A chat made by ask against an older server gets a 404 on the review calls and just exits as before.
- T7 (paid): the real loop engine on a real model has not run a review yet. Check there that the model calls its three tools by name and that the refused file tools do not waste turns.
- The T4 report's leftover `.red/` folder is not in `git status` now.
