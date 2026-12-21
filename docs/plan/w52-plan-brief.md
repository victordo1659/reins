# W52 "Finds what fits": plan brief

You are the planner. Write docs/plan/w52-plan.md: a build plan in tasks and waves, each task with exact files, file:line facts you checked, words on screen or in the prompt, and tests that fail first. Base: main 45c4108. Worktree E:/coding/reins-wt-w52, branch feat/w52-discovery. Do not write code.

Goal (owner, 2026-12-21): Reins' agent must find and use the owner's skills, playbooks, mods and tools as reliably as Hermes does. Today a real 15-minute Opus run used none: it searched once with reins_find kind=playbook, got 3 templates, and never saw writing-plans, test-driven-development, dispatching-parallel-agents, systematic-debugging (all installed via skills-hermes, 168 skills). The owner says Reins is "mad stupid" next to Hermes; fix the cause, not a symptom.

How Hermes does it (read the source, it is on this machine, read-only):
- C:/Users/Admin/AppData/Local/hermes/hermes-agent/agent/prompt_builder.py ~1290-1360: every skill NAME grouped by category in <available_skills>, plus the rule text ("Before replying, scan the skills below. If a skill matches or is even partially relevant to your task, you MUST load it ... Err on the side of loading ... load them even for tasks you already know how to do ... After difficult tasks offer to save as a skill; patch a skill that had wrong steps").
- C:/Users/Admin/AppData/Local/hermes/plugins/skill-retrieval/__init__.py (215 lines) and SKILL.md: names-only list in the system prompt, and per turn a BM25 top-6 of skill descriptions injected above the user message as "Retrieved Skills".
- Background review every 10 tool calls / 10 user turns (Reins already has it: review.ts, W31 T6), but Reins runs it only at turn end.

Build in Reins (all four kinds reins_find knows: skills, playbooks, MCP and mod tools, helpers/agents):
1. System prompt: every item NAME grouped by kind (names only; measure tokens for the owner's home: 168 skills plus the rest), plus a must-use rule worded for all kinds ("if a skill, playbook, tool or mod fits even partly, load or run it; lean toward using it; skip only when nothing fits"). One place, cached (the prompt must stay stable across turns for the provider's cache).
2. Per message: top-6 across all kinds, one line each with kind and description, ranked by BM25 (or the existing finder ranking if equal) over the W49 F1 in-memory index (no disk reads on a message; the skills-index test's zero-SKILL.md-reads rule must still hold). Injected as a short block on that message only. A setting turns it off; default on. Same code path for app, CLI and Discord.
3. reins_find with a kind also returns, in one line, the best 3 of the other kinds.
4. Bodies, playbook steps and tool schemas still load only via reins_load / reins_call / reins_run_playbook.
5. Mid-turn review: the background review may also fire after N tool calls inside one long turn (it never touches the running turn); N is the existing reviewEvery.
6. Two built-in playbooks shipped in the default pack: "milestone" (plan with writing-plans, one review, builders in per-task worktrees via reins_parallel or reins_helpers with test-driven-development, merge, affected tests only, final review, one fix round) and "build task" (tests first, affected tests only, typechecks, report). Their steps name their skills (skills: ...). Check the playbook format in the code before writing them.

This reverses the owner's 2026-12-20 "no per-message hints" choice for names and one-liners only; he asked for it on 2026-12-21. Keep the W49 speed: measure "yo" input tokens and a new chat's first-reply time before and after (W49: 15,376 tokens, 2.0-2.5 s).

Proof the owner cares about: a fake-model test where the first request of a chat for "plan and build feature X with tests" carries the names list, the rule and a top-6 that includes writing-plans and test-driven-development; reins_find kind=playbook shows skills too; and a live check the lead will run on the owner's PC after merge.

Owner rules: plain words, no em dashes; one shared mechanism (the finder index), a kind table not a switch; no default limits; nothing fails silently. Builders are Sonnet; about 2 waves, 4 to 6 tasks; gate is affected tests only.
