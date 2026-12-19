# W44 T6 report

## Files changed
- README.md ("Schedule a job": the Asking bullet now covers per-job approval, and a new Runs bullet covers Run now, Watch, `chat deleted` and `Saved.`. "Background work": a new bullet on the Running page, Finished history and Take back control.)
- packages/server/src/mods/scheduler/mod.json (description now ends "per-job approval")
- docs/plan/w44-report-T6.md

## Tests run
- None run. The plan gives T6 no test that fails on its own, and the change is docs plus a description string.
- Checked the README for em dashes (`—`): 0 matches. Line endings stay CRLF, and the diff touches only the changed lines.
- No test or other file refers to the old mod.json description.
- Not run: `plain-words.browser.test.ts`. The plan says to run it after T5 is merged, and T5 is not in this worktree.
- Not run: the no-kind-branch guard, the typecheck and eslint. No code changed.

## Done differently
- The lead fixes changed what the README says. I wrote the job's approval rule as covering the scheduler's own message only. It ends when you send a message or answer a card in that chat. It never covers trust questions. The agent cannot set a job to approve everything, and its `run` tool refuses such a job.
- I wrote the Running page text from the T5 plan table and the lead fixes. The Running page is not built in this worktree, so I could not check the wording against it. Please recheck the labels (`Running`, `Finished`, `Take back control`, `Using the computer`) after T5 merges.
