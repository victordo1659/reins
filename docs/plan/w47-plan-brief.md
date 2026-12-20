# W47 "Rules that hold": write the build plan

You are the planner. Repo E:/coding/reins-wt-w47 (branch feat/w47-rules, from main e715a44: W42 to W46 merged). Read-only except one file you write: docs/plan/w47-plan.md. Do not run npm install/ci.

Why: the owner asked "are those rules really work in reins? are those gonna block for real? like block by prompt and block by code too?" Today a rule in plain words lives only in the prompt (AGENTS.md, memory, learned rules from the W40 `learn` mod) and the model can ignore it. A real block exists only as a hook (`packages/server/src/hooks.ts`, PreToolUse exit 2 blocks, fails closed; `engine.ts` ~1007), which needs a script the owner writes by hand (`reins mods add-hook`). Close that gap.

Scope:
- A `rules` mod: one rule = plain words (always sent in the prompt, one short block) plus an optional check that Reins enforces in code before a tool runs: a tool name, a shell command pattern (regex on the command), a path pattern (glob on files a tool writes or reads). A blocked call is not run; the agent gets the rule's words as the reason; the chat shows "Blocked by rule: <words>". Reuse the hook path in hooks.ts/engine.ts (an in-process PreToolUse check, not a new mechanism) and the existing approval card where a rule says "ask" instead of "block".
- Scopes: global (Reins home) and per folder; stored as data files the user can read and edit; no rule can stop the user's own messages or the Stop button.
- A Rules page (under Mods or Settings, pick what fits the W42 groups) to add, edit, turn off and delete a rule (delete asks, naming it), with a "Try it" box: paste a command or path and see which rule would block it.
- From a correction: when the `learn` mod saves a rule from the owner's words, offer it as a draft rule (prompt only by default; a one-click "also block" when a check can be made). The owner approves; nothing is enforced without approval.
- Example to test end to end: rule "Run only the affected tests, never the whole suite" with check shell pattern matching `vitest run` with no file or a whole folder; a real loop turn (fake provider) that tries it gets blocked; one with a file path runs.

House rules (follow them in the plan):
- Every feature is a mod in packages/server/src/mods/<name>/; no mod name outside its folder (no-memory-name test). Registry/data-driven, one file per type, no switch chains. Read packages/server/src/mods/README.md for what kinds exist (W43 has 18).
- Plain short words on screen ("chat", never "session"; "Mods"), no em dashes. Use the W41 tokens (tokens.css); the token test fails on raw sizes or colours. Every setting says "Saved.". Errors are shown (appEvents `say`), never swallowed.
- Guard packages/core/test/no-kind-branch.test.ts uses an exact per-line allow list; builders update entries for real changes (`E:/bench/allow-sync.py` reads the guard output from stdin), never rename code to dodge it.
- Tests are written first and seen failing. Browser tests (Playwright, headless) live in packages/server/test/*.browser.test.ts. Windows, node at /d/nodejs/node; tests one file at a time.
- Builders are Sonnet sessions, about $1 each, one task each, each in its own worktree; waves run in parallel and the lead merges per wave. Two tasks in one wave must not edit the same file: give a file table per task. App files like App.tsx, Rail.tsx, api.ts and server.ts are the usual collisions.

Write docs/plan/w47-plan.md, short and exact (aim under 350 lines):
1. What the user sees (the Rules page, a blocked call in the chat, the Try it box, a draft rule from a correction), one short list.
2. Code facts with file:line that the tasks depend on (verify each in code: hooks.ts run and block path, engine.ts PreToolUse order with approvals and the parallel read batch, how the CLI providers (claude-sub) get PreToolUse (session.ts ~431), the system prompt build in loop/system.ts, the learn mod's saved rules, where Mods/Settings pages live, the secrets/redaction rules for anything shown).
3. Tasks in waves: goal, files (table), the test first, steps, done-when. About 4 to 6 tasks.
4. Risks and the test that catches each (a rule that blocks everything, including reading the rules file; a bad regex hanging the loop; a rule bypassed by a CLI provider or a subagent or a parallel batch; a mod or the agent editing rules to free itself (the agent must not be able to write or turn off rules); rules text leaking keys; prompt size).
No cost estimates. End your final message with a 10-line summary.
