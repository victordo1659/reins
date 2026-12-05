# W30 plan brief: spec + implementation plan (read-only except the two docs)

You are the planner for Reins W30 (worktree E:/coding/reins-wt-w29, branch feat/w30-lean, cut from feat/w29-shine 0113d7b, which is MR !36). Write two files only: `docs/plan/w30-spec.md` and `docs/plan/w30-plan.md`. Change no source. Plain words, short bullets, no em dashes. Read the code before you claim anything about it; cite file:line.

Context: docs/plan/w29-report.md (benchmarks), docs/plan/w29-tools-audit.md, docs/plan/w29-review.md. Owner rules: only core tools + one loader in the prompt; everything else is searched and loaded (reins_find / reins_load). Registry/data-driven code over switch chains. Every fix gets a test that is red without it.

## Scope (4 items)
1. Unload what the agent stopped using: MCP tools and skill bodies loaded via reins_load stay for the whole chat today. Design an unload rule (for example: not called or referenced for N model calls, or at a mid-turn clear), what the model sees (a short note so it can reload), cache cost (unloading changes the tool list: when is it worth a cache miss; tie it to the existing mid-turn clear in loop/compact.ts so the miss happens once), resume, subagents. Compare how Claude Code (tool search / deferred tools) and Hermes handle it if you can find it on disk (Hermes: C:/Users/Admin/AppData/Local/hermes; Claude Code install under npm global). Measure: add a way to count tokens per request in a test, show before/after for a chat that loads 20 MCP tools.
2. Parallel helpers that get used: in every W29 benchmark no harness spawned subagents. Read how Reins offers subagents (tools, prompt text) and propose the smallest change that makes the model split clearly independent work (many files, test groups), without forcing it. Include a cheap offline check (fake provider) and one real bench idea (ProgramBench task that splits well) with cost.
3. Clear point from the model's window: `clearResultsAt` is a fixed 150k (settings.ts). Use min(setting, ~75% of the model's context window from the catalog/manifest); models without a known window keep the setting.
4. Figlet 68: Reins scored 68 vs CC 83 / Hermes 85 on ProgramBench figlet (bench/programbench, results under E:/bench/w29 and ~/jobs-pb in WSL GitLabCI; read the w29-report-P.md). Plan the investigation (which hidden tests failed, why), not a fix.

Plan: tasks in order, each with files, the test that proves it, and size. Note risks and what you would NOT do.
