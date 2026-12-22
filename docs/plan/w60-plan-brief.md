# W60 plan brief: a smaller start for every chat

Write docs/plan/w60-plan.md in this worktree (E:/coding/reins-wt-w60, branch feat/w60-start, from main). Plan only, no code changes. Keep it small.

## Measured on the owner's PC (2026-12-23, scripts/prompt-sizes.mjs, "yo", chars/4; the provider counts 1.44 times that, 16,589 tokens)
All tools 5,479 (unnamed tools in the order sent: 333, 289, 210, 151, 145, 105, 933, 1,221, 633; Read 175, Write 149, Edit 229, Glob 132, Grep 359, TodoWrite 171, PowerShell 250). Project files 2,147 (the owner's, not ours to cut). Guidance 866 + 339. Memory block 978 (the owner's). Skill names 787. Work rules 187. Names frame 142. Trust note 212. No MCP tools in the list.

## Wanted
1. Name each unnamed tool from the code, with its size, and say where its text comes from (ours, or a memory server's).
2. For each tool and each guidance part: what the agent needs before the first use, what can wait until it loads the tool (`reins_load`, `reins_find`), what is said twice in the prompt. Quote what goes and give its size.
3. Cuts in order of tokens saved, each with what could get worse. Real numbers only: say what is measured in a scripted run and what is estimated.
4. A tool that leaves the fixed list must still be found and loaded. Say how often the agent would then need one more call, because that call can cost more than the cut saves.
5. Why the provider counts 1.44 times chars/4: what is explained and what is not.
6. The size script prints the names of Reins' own tools (fixed words), never the names of a person's own tools.
7. How the lead checks that quality did not drop: a few short real tasks, before and after, same model.

## Rules
- The owner wants light AND accurate: no cut that makes the agent miss a tool or a rule. The prompt cache makes the start cheap after the first message: weigh that.
- Mods stay mods; no mod name outside its folder; no kind lists (guard: packages/core/test/no-kind-branch.test.ts). No new default limits. No new dependencies.
- Headless tests, temp homes (REINS_HOME also for `npm run build`), never a real window, never the owner's running server or home (do not read ~/.reins). Plain short words, no em dashes, keep CRLF.
- Tasks for at most three parallel builders with no shared files: files, exact changes, tests that fail first, done check.
- List open choices with your pick; do not stop to ask.
