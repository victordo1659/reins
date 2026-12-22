# W55 final review brief

Read-only review of branch feat/w55-usage (worktree E:/coding/reins-wt-w55) against main 37801aa. Plan docs/plan/w55-plan.md (its "Lead fixes after the review" section wins), docs/plan/w55-extra-T3.md, reports docs/plan/w55-report-T1.md to T8.md, shots in docs/plan if T8 made them.

Owner asks: a usage page like the one in Hermes: models, tokens and cost over 7, 30 and 90 days, with a graph and counts. And the chat size and cost move while the agent works, not only when it ends.

Check hardest, reading the code and not the reports:
1. The four blocking points of the plan review are really fixed, each with a test that would fail without the fix.
2. Numbers are right: no call counted twice (live, saved log, backfill, retries, helpers, reviews, learning), none lost, days by local time, unknown cost shown as unknown and never as 0.
3. Speed: nothing slow at start, at chat open, or per message; the backfill cannot block the server or read every log again at each start.
4. No secret, message text or key goes into the table or the route.
5. Prices: cache reads for Opus 5.5 ($0.20) and Sonnet 5.5 ($0.10) in both mods; claude-opus-5-6 and claude-sonnet-5-6 get price, window and the 128,000 longest answer from the catalog.
6. T7 says these have no test: the catalog in limit checks and in `reins run`, the price refresh for an unknown model, playbook steps inside a chat. Say which can really break, and the smallest test.
7. The owner's rules: no default limits, no kind lists, no mod names outside their folder, plain words.

Known on main too: the removed-key subagent case in run-start-checks.test.ts. T7 reports session-learn (1), discord-outbound and discord-server failing on a clean copy as well.

Write: verdict, BLOCKING (file:line, what breaks, smallest fix, test), NON-BLOCKING, what can be deleted. Short and exact. Print it.
