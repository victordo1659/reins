# W29 P0: go/no-go probe for 3 public benchmarks where Reins' extras could matter

You are a builder in the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w29-shine). Do NOT git add, commit, stash, checkout or reset. Write your findings to `docs/plan/w29-probe.md` (plain words, short bullets, no em dashes).

## Why

W28 ran Terminal-Bench 2.1 on Reins vs Claude Code vs Hermes (Sonnet 5.5, medium, Claude subscription). Single-agent tasks came out even. W29 wants a SMALL pilot on benchmarks that exercise:
1. Parallel subagents: **ProgramBench** (build a whole program from a spec; hidden tests; executable reference). Paper: arXiv 2611.33893 "When Are Parallel Subagents Effective for Coding?" (also NL2Repo).
2. Reusing a workflow (Reins playbooks): **EvoClawBench**, arXiv 2607.09711 (100 repeated fixture-backed tasks; direct vs PreSkill vs PostSkill, multiple runtimes).
3. Many tools (Reins find/load): **LiveMCPBench**, github.com/icip-cas/LiveMCPBench, arXiv 2508.01780 (95 tasks, 70 MCP servers, 527 tools, LLM judge).

Pilot size the owner accepted: ProgramBench 1 task, EvoClawBench 3 tasks, LiveMCPBench 5 tasks; 3 harnesses; 1 try; one container at a time. Owner is not in a hurry.

## For each benchmark, find out (by reading the real repo/dataset, not from memory)

- Where the code and data live, license, last update, does it actually run (install it in WSL distro GitLabCI if cheap).
- How a run works: Harbor-compatible? its own runner? Which agent runtimes does it already support (Claude Code? Hermes? generic CLI)? What we'd need to add for Reins (we already have `reins ask --auto --model --effort --`, a Harbor installed agent at bench/public/harbor/reins_agent.py, and Hermes on the OAuth token at bench/public/harbor/hermes_sub.py; reuse these).
- Grading: hidden tests, LLM judge (which model? needs an API key? can it be Claude via subscription or must it be swapped?), fixtures.
- Requirements: API keys or external accounts (list every LiveMCPBench server that needs one; we can only use key-free ones), internet, CPU/RAM per task. Hard caps: one container at a time, <=2 CPUs and <=3 GB per task; WSL has 3 CPU / 6 GB total and the owner uses the PC.
- For ProgramBench: how does each harness's parallel feature get used without the prompt naming it? (Claude Code Task tool, Hermes delegate_task, Reins parallel tasks.) Is there an "equal cost / equal time" scoring we can copy?
- For EvoClawBench: how is the "second run with a learned skill" done per runtime, and how would Reins' playbook save + rerun map onto PostSkill? Same for Claude Code skills and Hermes skills.
- Pick the concrete tasks for the pilot (ids), favouring ones that fit the caps and need no keys, and estimate per-run time and tokens.

## Allowed spend

No agent-on-model runs of the benchmarks themselves. You may run a benchmark's own oracle/reference or a no-model smoke test. Docker Desktop is running (WSL distro GitLabCI has docker and harbor in ~/.local/bin). Never print the Claude token or put it on a command line.

## Output: docs/plan/w29-probe.md

Per benchmark: GO / GO WITH WORK / NO-GO, one line why; how to run; what we must build (adapter, judge swap); chosen task ids; time and cost estimate. End with a recommended W29 plan in under 15 bullets and any open questions for the owner.
