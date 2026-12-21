# W48 final review brief

Read-only review of branch feat/w48-park (worktree E:/coding/reins-wt-w48) against main 45c4108's merge base (`git diff 1a5b064 HEAD`, plus wave 1 already on the branch). Plan docs/plan/w48-plan.md (its "Lead fixes after the review" section wins), review docs/plan/w48-review.md, reports docs/plan/w48-report-*.md. T4 and T5 were built by a Reins agent (Opus) with two background helpers, on top of an earlier agent's untested WIP (60cd54a).

Owner asks: when he parks or restarts the PC, nothing is lost; running chats pause (never killed) and resume nicely after a restart, a chat cut mid-turn asks before resuming; a stable address; start at login; missed scheduled jobs follow the per-job choice. Rules: plain words, no em dashes, nothing fails silently, no default limits, one shared mechanism (one cutKey table), the agent can't do what only a person may.

Check especially: every turn starter honours the parked state (the WIP review said withTurn alone does not cover runFile, resume, templates, compress, idle card flows); the kill test really kills; resume never runs a cut turn without asking; parallel runs give one item; the desktop parks by itself on shutdown/sleep without driving the real desktop in tests; the Resume card and park note row in the app.

Write: verdict, BLOCKING (file:line, what breaks, smallest fix), NON-BLOCKING. Short and exact. Print it.
