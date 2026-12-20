# W49 F2 report: final review fixes

Nothing committed or pushed. No install. Both typechecks and eslint on the changed files are clean. Each test file below was run alone and passes: session (145), server (37), memory-service (38), memory-knowl-tools (20), settings.browser (2), cli-ask-run (5), skills-index (5), kinds-w32 (50), settings (39), restore-routes (17), prompt-size (3), guidance (18), session-pins (5), tool-mods (24).

I did not run the new tests against the old code to see them fail first. The old behaviour is set out under each item.

## 1. Web pins

Before: `loader.pinned` defaulted to both web tools, the one-time merge added them to a saved list, and `session.ts` skipped them silently. A person who pinned web search got nothing and no word.

After:
- The default is `[]`.
- `mergeWebPins` is now `dropWebPins` (`settings.ts`). Under the new marker `loader.webPinsDropped` it removes `tool:web_search` and `tool:web_fetch` from a saved list once. I could not reuse `loader.webPinned`: it is already `true` on every install that ran the old merge, so the drop would never run there. The old key is gone from `SETTINGS`.
- The skip and the `WEB_PINS` import are gone from `session.ts`.
- Tests: `kinds-w32` has the default, the one-time drop, a later pin kept, and the server run at start. `prompt-size` checks that by default no web tool is sent and that a web pin added after the drop is sent in the first request. `settings` and `restore-routes` expect `[]`.
- Also changed: `prompt-size` no longer pins the web tools. The mods README line is corrected.

## 2. Cold first turn has the memory tool

Before: a slot that was not ready returned the last list, which is empty on a cold start, so the first turn had no memory tool and nobody was told.

After (`memory-knowl/index.ts`):
- With no last list, `hostConfig` waits up to 1.5 s for the start. With a last list it does not wait.
- If Knowl is still not ready, it returns the new `HostConfig.pending` text ("Memory is still starting. Its tools come with your next message."). `session.ts` logs that once per chat as a note. The CLI printed it in the ask-run output.
- Tests (`memory-knowl-tools`): a Knowl ready in 0.5 s gives 3 tools on the first call. One that takes 10 s returns the note and no tools in under 1.7 s (1.56 s seen). A turn with a last list still answers at once while the slot restarts. The old "never waits" test was replaced.
- I did not add a session-level test of the logged note. It shows in the cli-ask-run output.

## 3. Guidance text

Before: "call knowl_query once before project work" and "the notes recalled in the message".

After: "When the task touches past work, people, preferences or decisions, call knowl_query to see what memory already holds (each note has an id); skip it for small talk." The pinned test in `memory-knowl-tools` has the new text. `guidance.test.ts` checks the new words and that the old ones are gone.

## 4. Skill index wait on "yo"

Before: the index was built only when the first engine opened (a wait of up to 1.5 s in a cold folder).

After:
- `server.ts` starts `warmSkills` when a chat is created, and at server start for the first 8 distinct known folders. A later folder is still built at open, with the same 1.5 s bound.
- `session.ts` has `REINS_TRACE` marks `skills wait` and `skills ready` around the wait.
- Not measured on the owner's PC, so I do not know how much of the 1.6 to 1.9 s this removes.

## 5. Silence stop toggle

Before: `silence.stopSecs` had no Settings row.

After: Settings > Safety > More has a number row, "Stop a tool that prints nothing for (seconds, 0 is never)". It uses the existing `NUMBERS` pattern in `RestoreSettings.tsx`. `silence.stopSecs` joined `RESTORE_KEYS` in `server.ts`, so the GET lists it and the PUT takes it. Server validation is unchanged (whole number, 0 or more). `settings.browser` types 90 into the row and reads 90 back. The `restore-routes` defaults list now has it. The browser test needs a fresh `packages/app/dist`; I ran the app build (the folder is git-ignored).

## 6. Tests

- `server.test.ts`: the `: heartbeat` test is deleted. `stall-beat.test.ts` covers the named beat.
- `cli-ask-run` "one Ctrl-C during the follow": cause confirmed. With a 1 s sleep before `r.press()` it passes. The real fix waits until at least 2 tasks have really started. My first version of the wait matched the parent chat's own request, which quotes the task prompts, so the press came too early again (1 task stopped). The wait now looks for a request that opens with the task's own prompt (`step 1 of 1: prompt]` followed by the prompt). It passed in 2 runs of the whole file. One earlier run died with "Channel closed" (a vitest worker error, not an assertion) and the next run passed. I did not find its cause.
- `skills-index`: the 150 ms ping and `pinger` are gone. The test uses `watchLoop({ limitMs: 1000 })` and expects no stall. The read-count assertions are unchanged.

## Left alone

`no-kind-branch.allow.json` is for the lead.