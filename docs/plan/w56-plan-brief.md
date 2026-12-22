# W56 plan brief: built-in work playbooks and the bugs seen in real runs

Write docs/plan/w56-plan.md in this worktree (E:/coding/reins-wt-w56, branch feat/w56-playbooks, from main 37801aa). Plan only, no code changes. Keep it small.

## Why
The owner wants Reins to work on its own the way the lead works from outside: plan, one review, builders side by side, merge, tests, final review, fixes. W52 added first versions of a milestone and a build-task template that name their skills. In a real run afterwards the agent named the right skills but did not load them, and did six independent fixes one after another without helpers.

## Do
1. Read what W52 shipped (templates, their steps and skills, reins_load, reins_helpers, reins_parallel) and docs/plan/w52-*.md. Say what works end to end today and what is only text. Then make these two playbooks real: "milestone" (plan, one review, builders in their own worktrees, merge, affected tests, final review, one fix round) and "build task" (failing test first, smallest change, affected tests, report). Each step says which skill to load, and independent items go to helpers.
2. Rules both playbooks carry: never open a real desktop window or drive the real mouse in a test; never run npm ci or npm install unless asked; never build and typecheck at the same time; read a file before editing it.
3. B6: the desktop smoke opens a real window (desktop/main.mjs, about line 116: `if (smoke || !process.argv.includes('--hidden')) win.show()`). Make smoke check rendering with the window never shown.
4. B2: when an edit is refused because the file was not read in this chat, the refusal should let the next try work without another round trip, if that is safe. Look at how the guard works, then say whether to send the file text (with a size limit) or keep the refusal.
5. B5: check whether the wake-up after background helpers costs an extra turn when the agent has already read their results. Fix only if real; show the log rows.
6. A check that the agent really loads a skill it names: a scripted test with the fake provider for the wiring, and one real run that the lead does later, with its exact prompt and what to look for.

## Rules
- Mods stay mods; no mod name outside its folder; no kind lists (guard: packages/core/test/no-kind-branch.test.ts).
- The prompt must not grow by more than 200 tokens; say the measured size before and after.
- No default limits on the agent. Hermes folders are read-only.
- Headless tests, temp homes. Plain short words, no em dashes, keep CRLF. No new dependencies.
- Tasks for parallel builders with no shared files: files, exact changes, tests that fail first, done check.
- W53 (app look), W54 (computer tool) and W55 (usage) run at the same time: list any file you share with packages/app, mods/computer or loop/engine.ts.
- List open choices with your pick; do not stop to ask.
