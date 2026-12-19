# W44 final review (read-only)

Review the whole W44 "Run center and Schedule" change on branch feat/w44-run in E:/coding/reins-wt-w44: `git diff eca3198 HEAD -- packages`. You can only Read, Glob and Grep: do not run commands, change files or fetch URLs. Your final message is the review.

Context: docs/plan/w44-plan.md (the "Lead fixes after the review" section at the end wins), docs/plan/w44-review.md, the builders' reports docs/plan/w44-report-T*.md.

Check, with file:line, marking each "checked in code" or "from reading only":
- Safety first: a job's `autoApprove` applies only to the scheduler's own message in that job's chat; any message, answer, card, run, resume, template or goal from HTTP or a channel clears it; the run ending clears it; a restart keeps it cleared; trust questions (playbook trust, provider consent) never follow it; parallel runs started from that chat; the agent cannot create, edit or run a job that approves everything (tool and HTTP paths with `by`).
- `/api/running` and the log route: auth like other routes, no task prompts, keys or full logs, reads only live chats, the log path comes from the item, 64 KB tail.
- The Running page and Schedule: every live thing with time and cost, why jobs wait, finished background history, Stop, Take back control, Open log, Open as tab, Watch, Run now "Started.", "chat deleted" from the server, "Saved.", errors shown, no "session" or em dash on screen, tokens only.
- Tests whose meaning weakened, guard dodges (code renamed to pass no-kind-branch), dead code, duplicated helpers.
Output: verdict (merge / merge after fixes / do not merge), BLOCKING (numbered, evidence, exact fix), non-blocking, unverified. Short. Plain words, no em dashes.
