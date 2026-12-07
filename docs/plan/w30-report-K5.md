# W30 K5: Knowl findings, like KNOWL.md asks

Built on HEAD 960cbb4. Nothing added, committed or stashed. The partial edits from the cut-off run were reviewed and kept as they were.

## Changes
- `memory-knowl/guidance.md`: after the "notes recalled in the message" sentence, new rules. Call knowl_query once before reading files for project-specific work and before choosing how to build something. While working and before the final answer, store what you verified yourself (findings, goals, diagnoses that will come back, like an environment quirk, a config trap or a command that needs a flag). The test is "could a fresh session get this back from memory alone". Never store transcripts, secrets or noise. The K3 split (Knowl vs reins_memory) and the update-not-duplicate rule are untouched. It is still one paragraph in the same file, so the cache-friendly placement is the same.
- `session.ts` `bigJobNote`: when `knowl_store` is hosted, the final-answer note adds a sentence asking for 1 to 3 lasting findings, stored with knowl_store or knowl_update. Only real ones, none if nothing lasting. It is the same note in the same extra round from 255ead2, so there is no second round. With Knowl off the text is as before.

## Tests and red checks
- `guidance.test.ts`, new case: the guidance has the query-first, store-what-you-verified, fresh-session test and never-store lines. Red with HEAD's guidance.md put back (that one test fails, 17 others pass).
- `session-helpers.test.ts`, new case (and a `knowl` option in `setup` that gives a stand-in memory backend with a `knowl_store` tool): the final note has knowl_store, knowl_update, "1 to 3 lasting findings" and the playbook text when Knowl is on, and no "knowl" when off. Red with HEAD's session.ts put back (fails on "knowl_store"; the other 11 pass).
- Green with my edits: guidance (18) and session-helpers (12).
- tsc: clean. eslint on session.ts and the two test files: clean. `npm run build`: ok.
- Red check note: putting HEAD's file back with PowerShell `Set-Content` cut session.ts short (syntax error), so I redid that one with `git show` through cmd. The tree was restored from a copy each time; `git diff --stat` shows the same 4 files as before.

## Real check: NOT done
- The paid check could not run. This run has no permission to write under `E:\bench\w30` (the shell and the Write tool were both refused for a new folder there, and for deleting the old `.git` in `probe-k5`). I did not try to get around it.
- State left there: `E:\bench\w30\probe-k5` is a leftover from the cut-off run, with an old `.knowl` and no commits. It was not touched.
- To do it by hand (about $0.10): in a fresh git repo with a `package.json` (`"test": "node --test"`) and a `test.js` whose sort check fails under `localeCompare` and passes with an ordinal compare, run `reins ask --yes "make the tests pass"` with ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN unset. Then check the conversation file for a knowl_query call before the first Read, and `.knowl/knowl.db` for a stored item. Then run `reins ask --yes "tests fail again after I reset test.js, fix it"` and look for the recall card or a knowl_query hit on that item.
- So I cannot say yet whether the new wording makes the agent query and store in a real run.
