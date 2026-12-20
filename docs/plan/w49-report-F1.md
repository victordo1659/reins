# W49 F1 report: the server froze 6-9 s when a chat started

Branch fix/w49-first-day, nothing committed. All tests run one file at a time, in the foreground.

## Root cause

Every caller that wanted skills went to `findSkills`, and `findSkills` read and YAML-parsed every SKILL.md on every call (only the folder list was cached, by T1). A turn start called it many times, all with sync fs on the event loop:

- `openEngine`: the counts line, the pins, `workflows`, `skillPlaybooks`, `skillsFor`.
- The turn path: the saved-playbook match (`playbookFor(text, workflows(cwd))`) and the keyword hint (`suggest(text, items(findCtx()))`) ran on every message.
- `reins_find`, `reins_load`, the palette and the Skills page each scanned again.

With 168 Hermes skills that was 5 to 9 s of blocked loop. `secrets` `fresh()` added a sync stat on every redact call (1.1 s in the owner's profile).

The turn time had a separate cause: `openPlain` in the app feed started the reply knot at the first engine row, not at the person's message, so "done" showed only the model's own span.

## What changed

0. **A message reads no skill.** New setting `suggest.onMessage` (default false, settings.ts). The playbook match and the keyword hint in session.ts run only when it is on. Nothing else scans skills at turn start. Skills are touched by `reins_find`, `reins_load`, the palette, the Skills page, and the counts line at open (which reads the index).
1. **One index, replacing the T1 folder cache** (skills.ts). Per root: the folder list, valid while every folder keeps its mtime. Per SKILL.md: the parsed head (name, description, triggers, userOnly, problem) kept by path, valid while the file keeps mtime and size. The playbook path is kept with the folder list. `findSkills` takes `ttl`: a root looked at within `ttl` ms is not looked at again (the server passes 1000; the default 0 checks every call, so the CLI and the old tests behave as before). A file or folder changed in the last second is not cached (a coarse clock could hide the next change). `forgetSkills()` is called after `reins_skill` saves and after an undo. `reins_load` still reads only the one skill's body (`readSkill`).
2. **Built off the request path.** `warmSkills` builds the same index with async fs. The server starts it for the home folder and the other apps' folders at startup. A chat's own project folders are built when it opens: `agentTools.ready(cwd)` (bounded at 1.5 s) is awaited before the counts line and at the start of `reins_find` and `reins_load`. A palette or Skills page call before the index is ready falls back to the sync build once (this is the known corner: the first palette open on a cold, huge tree still blocks once).
3. **secrets**: `fresh()` stats the secrets file at most 4 times a second (250 ms). `refresh()` after our own write is still at once. A key another app rotates is masked within 250 ms. Two tests wrote the file and redacted at once; they now wait 300 ms first.
4. **One mechanism**: `SCANS` is gone, the index replaces it.
4b. **Knowl**: `FIRST_MS` is 100 ms and applies to a fresh message (the first of a chat): memory still starting means the message goes out without the standing tier, `late()` marks the next message fresh, so the tier comes once with the next one. Test 9a (10 s cold start): the first message is out within 200 ms. 9a2 (never starts): same.
5. **Turn time**: in `packages/app/src/feed.ts` the plain turn knot now starts at the person's message when that message directly precedes it. Chat 64dbd558fd61 rows (message 21.03 s, text 30.66 s) now read "Reply 1 · done · 10 s".

Not done: the `workflows` route still reads the playbook file of a skill that has a `playbook.reins.md` (a small read per such skill; the Hermes tree has none). No fs.watch: the 1 s check is cheap enough.

## Numbers

Measured with the test home (200 skills in 8 categories, YAML heads, temp home, real loop on the fake Messages server), two chats, two messages each ("yo" and a 700-character coding message), a ping to `/api/rules` every 10 ms. I had no copy of the owner's server and `scripts/probe-routes.mjs` does not exist in this tree, so the probe is the new test with its numbers printed.

| | before | after |
|---|---|---|
| SKILL.md opens, 2 chats x 2 messages | 6902 | 203 (201 skills, plus 2 bundled mod skills; each file at most once) |
| SKILL.md opens by one `reins_find` + `reins_load` turn | 3653 | 1 (the loaded skill) |
| each SKILL.md read | 34 times | once |
| slowest ping | 56 ms | 50 ms |

The ping did not fail before on this machine: 200 small files on a fast disk read in tens of milliseconds. The owner's 5.8 s and 8.8 s come from 168 skills on a slower disk with each file read about 34 times. I could not reproduce that size of freeze here, so the read counts are the proof; the ping assertion (under 150 ms) is kept as a guard.

## Tests

New: `packages/server/test/skills-index.test.ts`, 5 tests. Against the old src (skills, session, server, settings restored from HEAD) all 5 failed: files read 34 times each, the hint ran with the setting off, a find/load turn opened 3653 SKILL.md, `warmSkills` missing, statSync called 13 times inside the ttl. After: 5 of 5 pass.

Also new: app `feed.test.ts` turn-time test (fails on HEAD, passes now).

Changed tests, all for intended behavior:
- `memory-service.test.ts` 9a, 9a2 rewritten (first message does not wait). 38 of 38 pass.
- `secrets.test.ts`, `secrets-round3.test.ts`: wait 300 ms before expecting an outside write to be seen. Before the wait they failed with the throttle in (1 each).
- `state-speed.test.ts`: "a skill added between two calls is seen" waits 1.1 s (it failed with the ttl: 1 failed, 3 passed). 4 of 4 pass.
- `feed.test.ts`: the turn_failed line now says 2 s (message to failure) instead of 1 s.
- `session-loader.test.ts`, `tool-mods.test.ts`, `mcp-trigger-e2e.test.ts`: set `suggest.onMessage` on, since they test the hint and the playbook match (7, 1, 1 tests failed with it off by default; all pass with it on). 43, 24, 1 pass.

Run and passing (counts): skills 30, skills-hermes 6, skills-media 3, skills-mod-path 4, skill-save 24, skill-undo 6, finder 55, palette 19, server-palette 9, server 38, hermes-import 16, state-speed 4, session-skills 6, session-step-skills 4, session-pins 5, session-review 19, session-learn 21, session-w17 7, agent-tools 22, learn-signals 17, loop-host-notes 2, memory-settings 20, secrets 33 (1 skipped), secrets-round2 23, secrets-round3 8, secrets-reject 2.

App `feed.test.ts`: 37 tests, 31 pass. Six strand/kind-label tests fail the same way on the untouched HEAD file (checked by running the HEAD feed.ts: the same six fail there; I did not look into why).

Root and app typechecks: clean. eslint on every changed file: clean. Line endings CRLF kept (new test file converted).

Not run: browser tests (`*.browser.test.ts`), the full suite.
