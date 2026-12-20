# W49 T1 report: the server stops blocking (state, palette, skill list)

## Files changed
- `packages/server/src/engines.ts`: `checkEnvFrom` reads the secrets file and the login files once per event-loop turn and remembers each provider's facts for that turn (cleared by `setImmediate`, so the next request reads fresh: a key saved between two state calls shows).
- `packages/server/src/server.ts`: `list(pr)` cached per provider view until the catalog, the live ids or the picker limit change (a mod change makes new views); `groups()` no longer reads the secrets file per provider (it only needs the consent).
- `packages/server/src/skills.ts`: `scan` keeps its folder list per root, valid while every folder it looked at keeps its modified time (a skill added or removed is seen at once). A folder changed in the last second is not trusted. SKILL.md files are still read on each call, so edits show.
- `scripts/probe-routes.mjs` (new): read-only GET timings of state, palette, memory, workflows, and a cheap route sent 100 ms after state.
- `packages/server/test/state-speed.test.ts` (new).

## Done differently
- Also changed two files the plan did not list for T1, no other wave 1 task owns them: `packages/server/src/catalog.ts` (`models(key)` now returns the same array until the catalog refreshes, so the list cache can compare by identity) and `packages/server/src/mods/actions.ts` (`providerStatus` takes an optional secrets map).
- The skill cache is keyed by the mtime of every folder the scan visited, not only the roots, so a nested or removed skill is also seen.
- **Step 1 (CPU profile) not done.** It needs a copy of `~/.reins`, and the brief forbids reading a home folder. I fixed the causes found by reading code (`facts` per provider per chat, `providerStatus` per group, `list` built twice per provider, rescans). The "under 150 ms / 50 ms / 100 ms" numbers are **not measured on the owner's PC**. Run `node scripts/probe-routes.mjs <cwd>` there before and after.
- The test counts the route's own secrets reads. The model-list fetch the route starts reads the file in `send.ts` and the redactor, which is a separate async path (`live.refresh`); I left it out of the count and did not change it.
- Hermes skills are `read: false`, so the plan's 168-skill gain only applies if they sit in `~/.reins/skills`. The test uses 168 folders there.
- Allow list: no changes needed, the guard passed untouched.

## Tests
- New `state-speed.test.ts`, 4 tests. Before the change 2 failed (218 secrets reads in one state call with 100 chats; 6 rescans of the skills folder on two palette calls). After: 4 passed.
- Passed: state-default (7), skills (30), catalog (12), catalog-mods (12), palette (19), server-palette (9), default-provider (4).
- Guards, all passed: core no-kind-branch (30; the helper also ran 15), server no-cli (3), no-emdash (1), no-login (13), no-memory-name (4), no-provider-name (3), no-style-literal (10).
- `tokens.test.ts` and the full app test folder were not run: no app code changed. Typecheck `-p .` and `-p packages/app` clean. eslint clean on all changed files.
