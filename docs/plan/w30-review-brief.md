# W30 plan review (read-only, once, adversarial)

Review `docs/plan/w30-spec.md` and `docs/plan/w30-plan.md` in the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w30-lean, HEAD 0113d7b). The brief they answer: `docs/plan/w30-plan-brief.md`. Change no files; your reply is the review (plain words, short bullets, no em dashes).

Check every claim about the code against the code (file:line). Look for: wrong facts, a design that breaks the prompt cache more than once per clear, unload that loses something the model still needs or breaks resume/subagents, a parallel-helpers change that forces splitting or spends more for no gain, a clear-point rule that misbehaves on unknown windows or 1M models, a figlet investigation that cannot reach a verdict, tests that would pass without the fix, tasks too big for one builder, and anything that violates "only core tools + one loader in the prompt" or registry/data-driven style.

Verdict: approve / approve with fixes / rework. Blocking issues first, each with the concrete fix; then non-blocking.
