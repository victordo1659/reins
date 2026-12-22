# W56 final review

**Verdict: fix one blocking point (two sentences and a test), then merge.** T4 is clean, and T2, T3 and T5 do what the plan asks. This was a read-only review: I ran no tests, no smoke and no timing.

## BLOCKING

**1. `packages/server/src/mods/template-milestone/milestone.reins.md:25` and `:18`: some of the lead's own work is still not committed.**
- **Fixed:** a wave of one task, the "Not now" path and the final fixes are now committed.
- **Step 4, still open:** the lead runs tests after the merge and may repair a failure or change a shared file. Nothing says to commit that.
- **What breaks:** the next `git worktree add` starts from HEAD and misses the repair. So does `git diff <start>...HEAD`, so the final review never sees it. A dirty tree can also make the next merge refuse.
- **Step 2, same gap:** it ends with "Fix the plan." after step 1 already committed the plan.
- **Fix, step 4:** before "Start the next wave", add "Commit every change you made here yourself."
- **Fix, step 2:** end with "Fix the plan and commit it."
- **Test:** in `templates.test.ts:110`, check both sentences, and that the one in step 4 comes before "Start the next wave".

### The three points of the plan review

| Point | State | Test that fails without the fix |
|---|---|---|
| 1. Lead's work committed | Named cases fixed, gap above remains | `templates.test.ts:110` |
| 2. User-only skills sent to helpers | Fixed, `session.ts:2905` | `session-helpers.test.ts:114` (user-only and missing skill) |
| 3. `reins_find` in `20-playbook.md` | Fixed | `guidance.test.ts:219` |

## NON-BLOCKING

**Playbooks**
- **`finder.ts:120` and `:122`:** loading a playbook still says "or run it as a run" and ends with "Run it with reins_call". This works against the new guidance, because helpers are refused inside a run. Change the last line to "Only when the user asks for a watched run: reins_call ...".

**T2 (smoke)**
- **`desktop/main.mjs:22`, real home:** `||=` keeps a `REINS_HOME` that is already set. If it points at the real home, a direct `Reins.exe --smoke` uses it. With the variable unset it is safe. Always assign the temp folder, and update `desktop-tray.test.ts:183`.
- **Other apps' skill folders:** the server still scans them at start, read-only.
- **`desktop/main.mjs:135`, hidden hang:** if the page never loads or a check throws, a direct smoke run stays alive with no window to close. Add a timer that prints `SMOKE FAIL: timed out` and exits 1.
- **No window:** by reading, no path shows one. The tests only match source text, so the lead's real smoke run is still needed.

**T3 (refused Edit)**
- The line numbers, CRLF handling, redaction and same-reply refusal are right. A refused call writes nothing.
- **`engine.ts:1133`, stale mark:** if one reply holds a refused Edit, a Read and a good Edit, the old file time overwrites the new one. The next Edit is then wrongly refused as "changed". It costs a round trip, not data. Call `ctx.seenLater?.delete(t.abs)` in `wrote` and in Read, and test that sequence.
- **Limit to know:** in the next reply, a whole-file Write passes after the agent has seen only about 121 lines. A short Read allows the same today.

**T4 (background results)**
- I found no doubled, half-done or conflicting code. There is one `endedWork`, one shared `wakeWords`, one `hostNotes` line, and one test loop for the one-job and two-job cases.
- **Small change in behaviour:** if the turn is stopped or fails right after the result is handed over, no wake follows. The result stays in the history for the next message. I would accept this.

**T5 (helper skills)**
- **`agent-tools.ts:22`:** the unknown-field refusal for helpers still says "Use name, prompt and files" and leaves out `skills`.

## Brief coverage

| Item | State |
|---|---|
| 1. Playbooks | Half done until the blocking point is fixed |
| 2. Rules | Done |
| 3. B6 smoke | Code done, real smoke not run |
| 4. B2 refused Edit | Done |
| 5. B5 wake-up | Done |
| 6. Skill check | Scripted half done, the lead's real run is open |

**Owner's rules:** nothing lost. I found no new default limit on the agent, no kind list and no mod name outside its folder. The allow list matches the new lines.

## Prompt size and speed

**Size:** 8,965 of 9,005 was T1 alone. T5 reports 9,005 of a new 9,105 budget, which is +100 since main and within the +200 rule.

**Speed:**
- **Per message:** no new listing or parsing.
- **Per tool round:** one map lookup.
- **At chat open:** a little more. `stepsIn` now parses each playbook again (`server.ts:904`, `:918`), and one listing reads the playbooks twice. That is about 12 extra parses of small files for the six templates. Calls to Reins or MCP tools list them again.
- **Fix if wanted:** make `steps` a getter, since only a load needs it.
- **The 10.8 s:** I doubt this explains it, but nobody timed main. Run `discovery` on both branches on a quiet PC.

## Can be deleted

The prompt cuts save about 100 tokens, which is all of W56's growth. `BUDGET` could then go back to 9,005.

| Where | Cut | Tokens, about |
|---|---|---|
| `finder.ts:427` | All after "None is loaded."; the names rule and tool texts say it. Update `finder.test.ts:106` and `session-loader.test.ts:141` | 31 |
| `30-parallel.md:1` | "Always use it when the user asks...", "Each helper sees only its own part...", "Give a helper `files` when it must write..."; the tool's own text says all three | 52 |
| `30-parallel.md:3` | "If Reins says no, do the job in this chat." and "Splits inside one job go to helpers." | 19 |

The temp home in `desktop/smoke.mjs:5-6` can also go once `main.mjs` always makes its own.