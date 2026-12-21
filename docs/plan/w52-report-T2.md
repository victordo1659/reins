# W52 T2 report

## What changed

- Two bundled template mods, text exactly as plan section 4: `template-build-task` (order 35) and `template-milestone` (order 45), each with `mod.json` and its `.reins.md`.
- `packages/server/src/agent-tools.ts`: new `skillsIn(text)` right after `stepsIn`. It reads every `skills:` line, splits on commas, trims, and keeps each name once, in order.
- `packages/server/src/server.ts`: templates now carry `steps` (`stepsIn`) and `skills` (`skillsIn`). Saved playbooks and skill-folder playbooks get `skills` from the text they already read. No extra file read.
- Before: `reins_load playbook:template-milestone` would give one header line. After: it holds `Steps of template-milestone` and `Load the writing-plans skill` (template-load.test.ts).

## Tests (each seen failing first, then passing)

| File | Count | Failed before | Passes now |
|---|---|---|---|
| templates.test.ts | 16 | 4 (order list, parse and block list, milestone skills, fill) | 16 |
| agent-tools-pure.test.ts | 40 | 1 (`skillsIn`) | 40 |
| template-load.test.ts (new) | 1 | 1 | 1 |
| restore-routes.test.ts | 17 | not run before the change (the six ids are only listed once the mods exist) | 17 |
| guidance.test.ts (touches templates) | 18 | not changed | 18 |

Both typechecks (`tsc --noEmit -p .` and `-p packages/app`) are clean. eslint on the 6 changed files is clean.

## Done differently, or worth knowing

- **Plan wording vs. orders.** The plan says both new ids sit "between add-feature and explain", but the orders it gives are 35 and 45, and explain is 40. I used the orders. The list is add-feature (30), build-task (35), explain (40), milestone (45). The templates.test.ts order list says so.
- **No cast on `Playbook.skills`.** The `skills` fields are added through conditional spreads, which TypeScript does not check for extra properties. So `agent-tools.ts` line 260 is untouched and there is no cast for the lead to drop. T1's `skills?: string[]` on `Playbook` fits as is.
- **The new `restore-routes.test.ts` check** lists the six ids (line 161, as the plan says).
- **Line endings.** My Edit calls kept CRLF in the existing files. The new files came out LF in the working tree (the Write tool). The repo index is LF for every file (`git ls-files --eol` shows `i/lf w/crlf` for the old templates), so git stores them the same either way. I did not convert them with PowerShell.
- `no-kind-branch.allow.json` is not touched.
- `startPanel.test.ts` (app) uses its own fake list, so it is unchanged and not run.
