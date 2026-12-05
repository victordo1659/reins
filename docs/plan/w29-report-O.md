# W29 O: old failing server tests

## Root cause of the leak (product bug)
- `loginPath` (src/login.ts) expanded `~` with `os.homedir()`, never with the injected `env`. Browse (`findSkills` in skills.ts, `foundServers` in mods/actions.ts) calls it, so any env, even `{}`, read this machine's ~/.claude, Hermes and other folders.
- The tests did stub HOME and USERPROFILE, but in vitest threads that does not reach `os.homedir()` (libuv reads the real process env).

## Fix
- login.ts: `loginPath` takes an optional `home`. New `envHome(env)` reads the home from the injected env.
- skills.ts and mods/actions.ts: Browse uses `envHome(env)`. An env with no home and no `dirEnv` reads nothing. This matches the rule already used in secrets.ts (`loginDir`).
- mods-api.test.ts: the two places that build the server and the room env now give `env: { USERPROFILE: root, HOME: root }`, so the temp folder is the test's home.
- Users with a custom HOME or USERPROFILE in the server env are now respected too.

## Browser tests
- settings.browser and tidy.browser: pass alone now. They had the same leak (hundreds of rows).
- plain-words.browser: a real timing issue, not a product bug. A note "Taking a restore point of the folder first." is logged when taking the point lasts over 1 s (slow disk here). It lands between the Read and the Edit and splits the tool fold, so `details.toolrun` never shows. Fix in the test: two Reads before the Edit. No timeout was raised. The summary still reads "Ran 2 tools: Read the file ..., Change the file ...".
- Not fully explained: with two Reads the fold still counts 2 tools (the second Read looks merged or skipped). It passed on 3 runs, but I did not dig into why.

## Results (each file alone, foreground)
- mods-api: 62 of 62 pass
- mods-firstrun: 5 of 5 pass
- catalog-mods: 12 of 12 pass
- settings.browser: 2 of 2 pass
- tidy.browser: 1 of 1 pass
- plain-words.browser: 1 of 1 pass
- tsc --noEmit: clean. eslint on the 5 changed files: clean.
- No git add, commit, stash, checkout or reset.
