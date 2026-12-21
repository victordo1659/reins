# W49 final review brief

Read-only review of branch fix/w49-first-day (worktree E:/coding/reins-wt-w49) against its base 2988337 (`git diff 2988337 HEAD`). Plan: docs/plan/w49-plan.md (its "Lead fixes after the review" section wins), plus docs/plan/w49-build-F1.md and w49-build-T9.md. Task reports: docs/plan/w49-report-*.md.

Owner rules to check the diff against:
- Skills, playbooks and memory are read only when the agent calls them (reins_find, reins_load, memory tool) or a person opens a page. Nothing scans skills on a message. No keyword hints or auto playbook match by default; no automatic memory lookup by default; the agent's own reasoning decides tool use (no "short message gets no tools" rule).
- No default limits (0 = no limit); per-call safety caps are fine.
- Nothing fails silently: a crash or a silent call is told to both the person and the agent.
- Plain words, no em dashes, one shared mechanism over copies, registry over switch chains, no mod name outside its mod folder.

Measured on the owner's PC after F1 (lead): "yo" 1.6 to 1.9 s message to reply (was 24 s), worst server ping during a new chat 0.06 s (was 8.8 s).

Known failing tests after the wave 2 merge (affected run, 2 lanes):
1. packages/server/test/server.test.ts "sends a \": heartbeat\" comment every heartbeatMs": T9 replaced the comment with `event: beat` (server.ts:2115). Decide: update the test, or is anything else (app, Discord, CLI follow) still waiting for the old comment?
2. packages/server/test/cli-ask-run.test.ts "one Ctrl-C during the follow": fails every time on the branch (also on the T7 worktree, i.e. before T8), passes on main 2988337. Output: all three tasks print "Getting the folder ready: the latest run branch." then "Stopped before it started.", so 0 run_stopped. Find which W49 change made task start slower or changed the order (wave 1 or F1), and whether it is a real slowdown for the owner.
3. packages/server/test/skills-index.test.ts loop-wait check: 762 ms under 2 lanes, passes alone. Say if the 150 ms check is sound or measures load.

Write: verdict, BLOCKING (file:line, what breaks, the smallest fix), NON-BLOCKING, and for each of the three failures the cause and the fix. Keep it short and exact. Write it to docs/plan/w49-final-review.md and also print it.
