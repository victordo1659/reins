# W30 report

Branch feat/w30-lean (on top of feat/w29-shine, MR !36). Not pushed.

## What changed
- e33b1ba: clear point is min(setting, 75% of the model window), the protected part scales with it; unload stale MCP/tool loads at a clear (skills and playbooks kept); `requestTokens` test helper; `reins_helpers` spec, limits as data, `Policy.writeOnly`, helpers guidance.
- 70f57f8: `reins_helpers` runs each task through `openSubagent` (approvals, hooks, fence, log), per-helper write list, live debit of helper cost; `agentCall` as a table; unload clears the "(loaded)" mark.
- 5c6a599: a cut output says at the cut which lines are hidden and how to Read them; a lone `cat <file>` gets a Read hint.
- d3a48ac: a failed chat-log write (full disk) warns once and goes on instead of crashing the process.
- cd321de, c4578d1: figlet investigation; xsv ProgramBench task and scripts.

## Numbers
- Unload (fake provider, S2: 20 loads, 2 used): first request after the clear 8,444 tokens smaller than the control; same number of cache breaks.
- Figlet (ProgramBench, 1044 tests): Reins W29 732 (68); same submission with only FIGLET_FONTDIR added 864 (80); Reins W30 run 973 (93%, $3.35); second W30 run crashed on a full container disk (fixed in d3a48ac). CC 83, Hermes 85 (W29).
- xsv (1317 tests): Reins 93 / 95 ($1.43 / $1.92), Claude Code 94 ($1.14), Hermes 96 ($1.72). 0 helper spawns anywhere.

- 4f741fc (owner decision): reins_helpers in every chat's tool list, about 223 tokens per request. xsv rerun with it: 1258 of 1317 (about 95), $1.92, 0 helper spawns again (the bundle holds it in FIXED_TOOLS). Seeing the tool is not enough on a job one agent finishes in about 10 minutes; Claude Code made 0 Agent calls there too.

- 06dcfbd, 799c3b8, 5c3c9c2, ca735bd: helpers fixed (own part only, one CLI line each, real probe 3 helpers $0.066), playbook suggestion = large + fits, cost line on every `reins ask` end, clear point leaves room for max output, Knowl used fully (update instead of duplicate, one store per kind of fact, no 'Job finished' notes, recall card in `reins ask`; real 3-chat probe: knowl_store, knowl_query + knowl_update, answered nrt).
- jq rerun at 799c3b8 (Knowl off, started before 68f30e2): 90 (5850 of 6491), 32 min, $5.95, 0 helper spawns, no playbook suggestion (the big-job note fired at 20 calls, mid-job). Reins jq so far: 96, 91, 89, 90, 92, 90. CC 86 ($2.28), Hermes 96 ($10.81).
- 68f30e2: ProgramBench runs keep Knowl on; the stores move to the agent logs before the submission is packed.

- jq at 255ead2, Knowl ON: 90 (5846 of 6491), 25 min, $4.53, 0 helpers. The end-of-job playbook note fired; the agent declined ("a single reimplementation job, not a repeatable build, test and review flow"). Knowl started its store (/workspace/.knowl, moved to the logs) but the agent stored and queried nothing: 0 items, 0 knowl calls, no recall card content (empty store).

## Open
- Helpers are now in the tool list but still unused on xsv; a task big enough to split (jq-size) is the next test.
- `reins ask` prints no cost line when a run ends on an error (cli.ts:92 path).
- Clear point counts input tokens only; input plus max output over the window is not checked (spec 3).
- S1 unload case runs about 4.4k above the control after the clear (likely a different Read cut); not traced.
- Figlet W30 result is one run.
