# W29 K2: a saved playbook's files are runnable

## The fix
- `namesHome` is untouched. The agent is now shown a copy of the files, not the saved originals.
- `copyFilesTo(playbookPath, dest)` in `agent-tools.ts` clears `dest` and copies `<name>.files/` there. It returns the copied paths. `savedFiles` now shares one walker with it (`filesIn`).
- `session.ts` `withWork()` wraps the workflow list in three places: the `playbookFor` note, the loader's playbook list (`reins_load`), and `playbooks()` (so the `reins_run_playbook` reply). `files` is a lazy getter, so the copy is made only when the paths are first shown, then kept in a per-chat map. Later uses in the same chat reuse the same copy.
- Where: `<os.tmpdir()>/reins-playbooks/<session id>/<playbook name>/`. Why: it is outside every Reins home (so no `.reins` in the path) and outside the project (so the copy is not in the user's diff, and not in a run's project copy). The session id keeps chats apart.
- If the copy fails, no files are shown (never a path the shell refuses).
- The note now says the files are a copy for this chat and to run the entry script at those paths directly, not rewrite it.
- Fix in the `reins_run_playbook` reply: a missing line break before "End your turn" when files are listed.
- Cleanup: `endSession` (the chat close) removes `<tmp>/reins-playbooks/<session id>`. If the server dies without a close, the OS tmp clean-up is the fallback.
- Runs side: the reply of `reins_run_playbook` goes to the chat agent and now carries the tmp paths. Those paths are outside the run's own project copy, so they work from there too. A run's own prompt still gets no paths (as in K; the playbook text should name its files).

## Tests (`session-loader.test.ts`, real folder under a real `.reins` home)
- Shown paths are the same in the fitting-message note and in `reins_load` (one copy per chat).
- The shown path has no `.reins`, is outside the project, holds the saved contents, and `namesHome` (real function, the real fake home) says false for `python3 <shown>`. It still says true for the saved original, so the guard is as before.
- The agent writes to the copy: the saved original is unchanged.
- The `reins_run_playbook` reply names the same path and has no `.reins`.
- After `close()` the copy is gone.
- Old playbook: still no "Saved files" lines.
- Test setup got an optional `home` so the home can be named `.reins`.

## Mutation checks
- Show the originals instead of the copy: the "shown paths" test is red (path contains `.reins`).
- Remove the cleanup on close: the same test is red (copy still exists).
- Not mutated: the once-per-chat memo (the "same copy" check only compares paths, which are deterministic either way).

## Checks run
- tsc clean. eslint clean on the three changed files.
- Green: session-loader, agent-tools, finder, loop-shell, agent-tools-pure (all in the foreground). One earlier run ended with a worker "Channel closed" error while the machine was busy; the rerun was green.
- No Docker, no benchmark, no paid runs. Nothing was committed.
