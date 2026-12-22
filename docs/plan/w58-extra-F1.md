# W58 F1: fixes after the final review

This is your whole task, not a builder's part of the plan. The review is docs/plan/w58-final-review.md: read it first, check each point in the code, and say so if one is wrong. Your files are the ones these points name, and their tests. Each fix gets a test that fails first.

1. **PowerShell loses output (proved by the lead on this PC).** With the new BOOTSTRAP, `[pscustomobject]@{A=1;B=2}` and `Get-Process | Select-Object -First 2 Name,Id` print nothing, `'a'; [pscustomobject]@{A=1}; 'b'` prints only `a`, and `[pscustomobject]@{A=1}; Get-Item C:/nope-x` loses the table AND the error text. Cause: `exit` throws away what PowerShell still holds back.
   Fix, tried by the lead on 13 commands with the right output and code each time: never call `exit` after `& $sb`. Work out the code in `$x`, then `if($x){$host.SetShouldExit($x)}` and let the script end the normal way. A working version is `host` in E:/bench/ps-exit2.mjs (read it).
   Tests through `runShell` on Windows, output and code together: a table alone; a table then `cmd /c exit 3`; a table then a failed cmdlet (table and error text both there, exit 1); text, table, text. Off Windows use `skip`, not a pass.
2. `$ErrorActionPreference='SilentlyContinue'` on an earlier line, then a failed cmdlet last, is exit 0: the added line also saves the preference, which is not visible outside `& $sb`. Add the `robocopy` then silenced cmdlet limit to the comment.
3. Jobs file: review point 1a in full (check the shape, move the file only when its content is bad, `watch` and `recover` errors go through `failed`). A bad job must not take the good ones with it. Test the start with `[{}]`, a failing watch, and a read error that leaves the file where it is. The log says "it is not valid JSON", not the parser's text.
4. Keys: review point 1b in full. Test both paths. Never print a key, also not in a test's failure text: use made-up ones.
5. Closed terminal: also ignore `EIO` and `EOF` (review 1d). Put the same guard in `desktop/main.mjs`; check it with `node --check` only, never start the desktop app.
6. If `runServe` throws after the trace starts, the trace holds the error, not "quit, asked".
7. MCP: a failed restart says why, to the agent and in one row. A server that starts and dies each time stops after three deaths in 10 minutes, as Knowl does, and says so once. Fix the missing full stop at `pool.ts:244`.
8. Knowl: one row while it is down, not one per call; a call that works clears it.
9. A playbook dropped in a turn made from queued cards says so, like in a plain turn.
10. `finder.ts:418`: "Load by the name shown (an MCP tool with its prefix)".
11. `secrets-cli-env.test.ts` fails on `main` too: the folder picker route answers 501. Find out why. Fix the test if it is out of date, the code if it is wrong. Its temp home also fails to delete (EPERM): close what still holds it.
12. Tests: strengthen the ones the review names under "Prove too little" where the points above do not already do it, and see the parallel-ended ones fail once by switching the feature off for a moment. Delete the double case at `last-run.test.ts:43` and the unused `words` that `readJobs` returns.
13. CHANGELOG: check that it has short lines for the person: exit codes, failures that now say so, the reason after a stop.

Leave `no-kind-branch.allow.json` to the lead: put the exact lines in the report.
