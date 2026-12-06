# W31 T7: real check (run by the lead, claude-sub, reins ask --yes), 2026-12-06

Build at b12c9d9 plus the review prompt line for playbooks.

## A. A skill missing a step gets patched
- Setup: E:/bench/w31/probe-a, data.csv uses `;`, report.py needs `--sep`. Home skill w31-probe-csv-report said only "Run python report.py <file> and give the total."
- Run 1 ($0.049): suggested and loaded the skill, read the files, found the separator, and the MAIN agent patched the skill itself (reins_skill patch, note row with sha and backup in ~/.reins/skill-undo). New text: "The default separator is a comma; if the file uses semicolons, add --sep ";" or the script fails". The background review then ran (skill load then error) and said "nothing to save" because the patch was already there: $0.016.
- `python` is not on the --yes list, so the command was refused and the agent computed the total by hand (23.00, right).
- Run 2 ($0.017, a third of run 1): loaded the patched skill, answered with the right command and total. It still tried the plain command first (refused), so the skill wording could be stronger ("check the separator first"); not changed.

## B. Repeatable job
- Setup: E:/bench/w31/probe-b, lib/a.js, b.js, c.js; ask: TypeError check plus a test for each, "new modules will need the same".
- Run ($0.070, 15 calls, 7 files): done, node --test passes. The agent saved the rule to project memory (reins_memory) and said it skipped the suggested playbook because the job was small.
- Background review (15 calls, skill review due): "nothing to save", $0.016. No playbook folder was made, so the Hermes-format check of an agent-saved playbook folder did not run in this check (unit tests in skill-save.test.ts cover the folder and front matter).
- Verdict: the owner's rule (large and fits) held; nothing was forced.

## Costs
A1 $0.049 + review $0.016, A2 $0.017 + review, B $0.070 + review $0.016. Total about $0.19.

## Cleanup
Removed ~/.reins/skills/w31-probe-csv-report and ~/.reins/skill-undo/w31-probe-csv-report. ~/.reins/skills is empty again.
