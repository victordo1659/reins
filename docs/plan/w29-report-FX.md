# W29 FX: review findings and gate failures

Nothing was added, committed, stashed or reset.

## Fixes (each has a test that is red without it)

How I checked "red": I put HEAD's version of the changed source file back, ran the new tests, then restored my file. Results are listed per fix.

1. **Loose Edit** (`loop/tools.ts`, `looseMatch`)
   - A loose match is taken only if every non-blank line differs in indent by the same text, and that text is all tabs or all spaces. Anything else is refused like zero matches ("was not found").
   - New lines are shifted by that text. When old_string has more indent, new_string must start with it, or the edit is refused.
   - The loose result now says "read the changed lines to check them". The Edit description says not to re-read, "unless the result says old_string matched loosely".
   - Fixed the extra blank line when old_string ends with a line break.
   - Tests (section 3): YAML (`'  b: 1\n  c: 2'` against `a:\n  b: 1\nc: 2`), Makefile tab against spaces, tab Python (accepted with the same tab shift, refused with spaces), and the blank line case.
   - Red against HEAD: all four.
   - The review's YAML old_string as written (`b: 1\nc: 2`) is an exact match, so it never reaches the loose path. The test uses the indented form that does.
2. **File time compare** (`mustRead`, `wrote`) now use `{ bigint: true }`, same as Read.
   - Test: a mocked `lstatSync` makes the plain stat read one ms high (what a float rounding up looks like) while the bigint stat stays exact. Read, then Edit, Edit, Write must all pass.
   - Red against HEAD: yes.
   - I could not make a real file with that time on this machine. Windows `utimes` rounds to a microsecond, so the sub-ms part cannot reach .9999. That is why the stat is mocked.
3. **Shell guard**
   - New setting `shellWriteGuard` (default true, boolean) in `settings.ts`, next to `clearResultsAt`. It is read in `server.ts` and `cli/run.ts` the same way, typed in `session.ts` and `mods/types.ts`, and passed by the engine to `tool.refuse` as `shellGuard`. False means no check. The Reins home refusal still comes first and stays on.
   - The cat-heredoc state is now per pipeline (segments joined by a single `|`). `cat <<EOF` then `npm test | tee test.log` on a later line is allowed. `cat <<EOF | tee f` is still refused.
   - A `\n` inside a Windows path (`C:\...`, `~\...`, UNC) is not a newline.
   - A single trailing `\n` in an echo or printf word is allowed. A `\n` in the middle is still refused. `printf '%s\n' one two > f.txt` now passes too: it moved from the refused list to the allowed list in the test.
   - Tests: the three review commands plus the `C:\npm\new` and `.gitignore` forms as must-pass cases, a pipeline test, an off-switch test on both shell tools, and an engine test with the setting off.
   - Red against HEAD: all of them.
4. **Playbook copy dir** (`session.ts`)
   - It is now `fs.mkdtempSync(<tmp>/reins-playbooks-XXXXXX)`, made on the first copy, recorded per chat and removed on close.
   - Test: the shown path sits in such a dir, its mode is 0700 (skipped on Windows), and the dir is gone after close. A second test checks two chats get separate copies and that closing one leaves the other.
   - Red against HEAD: both. The existing cleanup test is still green.
5. **Non-blocking**
   - a. Thinking drop is gated on a provider manifest flag, `dropOldThinking: true`, set in the `anthropic` and `claude-sub` manifests (typed in `mods/types.ts`). The engine passes `p.dropOldThinking === true` and no longer checks the protocol name. MiniMax is untouched.
     - I used a manifest flag because `no-provider-name` forbids provider names in the engine.
     - Test in `loop-clear.test.ts`: with the flag the old thinking goes (existing test, now sets the flag). Without it, results are cleared and all 25 thinking blocks stay. Red against HEAD: yes.
   - b. Read now records the file time after the home check and before the oversize, binary and media refusals.
     - Test: a UTF-16 file refuses Write ("Read it first"), Read says it is binary, then Write works. Red against HEAD: yes.
   - c. TodoWrite: removed `ctx.todos` and the engine's `todos` list. The tool just echoes the list. The test now checks the echo only.
   - d. Playbook save: a file whose content starts with `#!` is written with mode 0755 on non-Windows.
     - Test `9c` in `agent-tools.test.ts`: a `#!` file is executable and a plain file is not. It is skipped on Windows, so I did not see it run or go red here.

## Gate failures (no allow-list lines added)

- `tools.ts`: `looseMatch` params and result fields renamed (`repl`, `upto`, `text`). `stop` is also a pack word, so it was not used.
- `shell-guard.ts`: the `cmd` params became `command`, and `end` became `tag`.
- `cli/ask.ts`: the flag loop reads `{ engine, model, effort }` from `c.flags` with no quoted `'model'`. The error is now `--model needs a value.` with no example id. The existing cli-ask test still passes.
- `settings.ts:33`: a comment named Claude and failed `no-provider-name`. Reworded.

## Checks

- `tsc --noEmit`: clean.
- eslint on every changed file: clean.
- vitest, run in three groups with `--pool=threads --maxWorkers=2`, all green:
  - core and server `no-*`: 9 files, 64 tests.
  - server `loop-*`: 32 files, 1141 passed, 7 skipped.
  - session-loader, agent-tools, settings.test, cli-ask: 7 files, 152 passed, 1 skipped.
- Notes:
  - One run of all groups together crashed node (exit code -1073740791, a native crash on Windows). The same files passed when run in smaller groups.
  - `settings.browser.test.ts` (a browser test) failed in my first wide run on "Everything is installed." in the Mods page. It is not in the requested list and I did not look into it.
  - No Docker, no paid runs, no commits.
