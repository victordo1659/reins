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

## Open
- Helpers are now in the tool list but still unused on xsv; a task big enough to split (jq-size) is the next test.
- `reins ask` prints no cost line when a run ends on an error (cli.ts:92 path).
- Clear point counts input tokens only; input plus max output over the window is not checked (spec 3).
- S1 unload case runs about 4.4k above the control after the clear (likely a different Read cut); not traced.
- Figlet W30 result is one run.
