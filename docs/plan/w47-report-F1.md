# W47 F1 report

Branch feat/w47-rules. Nothing committed or pushed. No install was run.

## What changed

1. **Broken rules.json (review BLOCKING 1).** `validate` (rules.ts) now also needs `id`, `on` (a boolean), `folder` (text) and `check` (an object), so a PUT can never write a file `readRules` refuses. A bad `on`, `folder` or `check` answers 400 and the file is untouched. The words are now `rules.json cannot be read: <why> Fix the file by hand: <path>.` (index.ts, used by the tool check and by every 409).
2. **e2e skipIf (BLOCKING 2).** The `skipIf` that read engine.ts and its comment are gone from rules-e2e.test.ts; the test now also has `expect(q.human).toBe(true)`.
3. **Rules always current in an open chat.** The loader, types and `provides.hooks` check now let a tool mod register `UserPromptSubmit` too (it was PreToolUse and SessionStart). The rules mod keeps, per chat, the words that chat last got (set at SessionStart). At each message it compares: when the words changed it adds "The owner changed the rules. These are the rules now:" plus the block (or "none are in force now"); when they did not, it adds nothing. A chat with no engine open yet gets nothing from this hook (SessionStart says them). In session.ts the restore-point wait before a UserPromptSubmit hook now applies only to command hooks, so an in-process hook adds no wait to each message.
4. **Compression.** Test only; no code change was needed (the block is in the system text of every request).
5. **No false blocks on a busy PC.**
   - One vm context per check call (`tester()`), not per pattern.
   - A pattern that times out (50 ms) gets one more try with 200 ms. The total for a call is now 2 s (was 300 ms), read from an injectable `clock`.
   - A save runs each tool and command pattern on four hard texts with a 250 ms limit and refuses a slow one: "The command pattern is too slow. Make it simpler."
   - Still fails closed: a real catastrophic pattern in the file blocks. The block says "A rule check took too long, so the call was blocked. Fix the slow pattern on the Rules page." and no longer names the next rule. A bad (not slow) pattern says "A rule could not be checked, so the call was blocked."
6. **Non-blocking items.**
   - 1: `relsOf` tries the path as written and with links followed (inside try; a new file uses its folder's real path). A hit on either counts.
   - 3: the page has the Glob/Grep line next to the shell line.
   - 4: README says `reins run` asks on the terminal; says `required` is what keeps the mod, and the fixed check is a guard rail; PACK.md says four required mods (phase, end, subagent, rules).
   - 2 (README part): README states playbook command steps and conditions are not checked and `reins run` gets no rule words. The page text for this was not added.
   - 5: a rule with no check shows "Prompt only" on the page. The draft wording items (LearnLine) were not touched.
   - 7: `MAX_RULES` is exported from rules.ts and index.ts uses it.
   - 9: not done (try with no folder still uses the server's own folder).
   - Also: `core/test/no-kind-branch.allow.json` had a stale line for learn-pass.ts (from commit 5a786d2), which made the guard fail; I updated that one line. My own first `now` parameter name tripped the same guard, so it is `clock`.

## Tests

Run one file at a time. "Failed first" means I put the old src back (git checkout of packages/server/src and packages/app/src, then re-applied my diff) and ran the new tests.

| File | Result | Failed before the change |
| --- | --- | --- |
| rules-match.test.ts | 27 passed | 5 failed first: catastrophic words, fake clock over budget, junction link, save refuses slow pattern, validate refuses on/folder/check. The "100 fine rules on a slow clock" test passed before too (the old code ignored the clock argument), so it is a guard, not a proof. |
| rules-mod.test.ts | 10 passed | 2 failed first: the path in the broken-file words, and the PUT `{on:"yes"}` case (old code wrote it and blocked tools). |
| rules-live.test.ts (new) | 3 passed | 2 failed first: rule added while the chat is open (said once, not repeated) and rule turned off. The compression test passed before too: it is a guard that the rules block and the block survive a compress. |
| rules-e2e.test.ts | 6 passed | The `reins mods remove rules` case ran before as well (the skipIf was false); now it cannot skip, and `q.human` is checked. Not run against old code. |
| hook-impl.test.ts | 14 passed | The old "UserPromptSubmit is refused" test is replaced by "is allowed" plus "Stop and PostToolUse are refused". |
| hooks 40, loop-hooks 13, session-rule-ask 12, session-learn-log 11 | all passed | |
| no-cli 3, no-emdash 1, no-login 13, no-memory-name 4, no-provider-name 3 (server); no-kind-branch 30, no-style-literal 10 (core) | all passed | no-kind-branch failed on the two items above before I fixed them |
| rules.browser 3, learn-rule-draft.browser 3 | passed after `npm run build` | |

Both typechecks (`tsc --noEmit`, `tsc --noEmit -p packages/app`) are clean. eslint on the changed src, app and test files is clean. Files keep CRLF. No em dashes added.

I did not run the compress test files (loop-compact and others): the compression test goes through `POST /compress` on a real server and does not touch compact code.