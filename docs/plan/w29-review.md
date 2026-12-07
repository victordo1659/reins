**Verdict: ship with fixes.** Four issues should be fixed first. Each is a small change.

I had no shell, so I couldn't run `git diff aadb3ee..HEAD` or the tests. I read the files at HEAD that the brief and reports name: shell-guard.ts, tools.ts, compact.ts, the relevant parts of engine.ts, agent-tools.ts, session.ts, the app's tool card, and loop-w29-tools.test.ts. I did not look at system.ts, the settings UI or the wire mods beyond quick searches.

## Blocking

1. **Loose Edit changes indentation and still reports success** (`packages/server/src/loop/tools.ts:305-314`)
   - It takes the indentation difference of the first line only and applies it to every new line. It only adjusts when one indent ends with the other.
   - YAML case: the file is `a:\n  b: 1\nc: 2\n`. `old_string` is `b: 1\nc: 2` and `new_string` is `b: 2\nc: 3`. The result is `a:\n  b: 2\n  c: 3\n`, so `c` moves under `a`.
   - Makefile case: the file is `all:\n\tgcc -o a a.c\n`. `old_string` and `new_string` use 4 spaces. The recipe line is written with spaces, and make then fails with "missing separator". Python files indented with tabs break the same way.
   - The Edit description (line 321) says "After a successful edit do not read the file again". The loose result (line 375) says "check the result". The model will follow the description.
   - Fix:
     - Only accept a loose match when the indent difference is the same on every non-blank line and uses the same indent character.
     - Otherwise refuse, as for zero matches.
     - Change the loose result to say to read the changed lines.
   - Also: if `old_string` ends with `\n`, the loose path adds an extra blank line, because the span ends before the newline but `new_string` keeps its own.

2. **Read and Edit can loop forever on one file** (`tools.ts:142`, `tools.ts:148`, `tools.ts:216`)
   - Read stores the file time from a bigint stat, which is exact milliseconds. `mustRead` compares it with `Math.floor` of `lstatSync().mtimeMs`, a float made from `sec*1e3 + nsec/1e6`.
   - Near 1.7e12 a float steps in about 0.00024 ms. A time whose sub-millisecond part is above about 0.99988 ms rounds up, so the floor is one higher than the bigint value.
   - That hits about 1 in 10,000 file times on NTFS or ext4. That file then gets "changed since you read it" after every Read, until the call limit ends the turn.
   - Fix: use `{ bigint: true }` in `mustRead` and `wrote`. Edit already has `got.st`.

3. **The shell guard has no off switch, and some normal commands are blocked** (`tools.ts:728`, `shell-guard.ts:131-140`)
   - It runs before any policy check, in every mode: desktop, `reins ask`, playbook runs and subagents.
   - A user who asks for `sed -i ...` across the repo cannot get it run. An existing playbook whose steps say `sed -i` or `printf ... >> file` now fails.
   - Blocked commands that should be allowed:
     - `cat <<EOF\nhi\nEOF\nnpm test | tee test.log`. `catHeredoc` is set across the whole command, so any later `tee <file>` is refused. It should only count within one pipeline.
     - PowerShell `echo "C:\tools\node\bin" >> paths.txt`. The `\n` inside `\node` counts as a newline (line 138). The same goes for any Windows path with a folder starting with `n` (`\npm`, `\new`).
     - `printf 'x=%s\n' "$v" >> "$GITHUB_OUTPUT"` and `printf '%s\n' dist >> .gitignore`. Both write one line. Line 294 of the test file locks this behaviour in as refused.
   - The refusal does reach the app clearly: `plain(…, true)` emits `refusal` plus a hook deny, and the card shows "✗ blocked: …". That part is fine.
   - Fix:
     - Add a setting such as `shellWriteGuard`, defaulting to on, next to `clearResultsAt`.
     - Limit the cat-heredoc check to one pipeline.
     - Ignore `\n` inside words that look like paths.

4. **The playbook copy sits in shared `/tmp` on Linux** (`packages/server/src/session.ts:992`)
   - The copy goes to `/tmp/reins-playbooks/<chat>/…`.
   - Whoever first creates `/tmp/reins-playbooks` owns it. For a second Reins user on the same machine the copy fails with a permission error. The catch at line 998 hides that, so their playbook files just never show.
   - Another local user who creates that folder first can swap the copied scripts after the copy and before the agent runs them. The scripts then run as the victim.
   - macOS and Windows use a temp folder per user, so this is Linux only.
   - Fix: use a private folder (for example `fs.mkdtempSync` with 0700) and record it per chat.

## Non-blocking

- **Read before write**
  - Read refuses binary files (line 215) before it records the file. So Write can never replace a file Read won't open, and the message "Read it first" leads nowhere.
  - Example: a UTF-16 output file made by Windows PowerShell 5.1's `>`.
  - Fix: record the file time on the binary and oversize refusals too.
- The `reads` map is per engine. A model switch mid-chat starts it empty, and the message still says "in this chat". This is safe, just confusing.
- Subagents, resume, files the user changes between turns, Windows path case and symlinks are all handled correctly. The paths come from `realpathSync.native`, and the file time catches outside edits.
- **Dropping old thinking** is gated on the protocol name (`engine.ts:728`). MiniMax also uses `anthropic-messages` (`catalog/minimax/mod.json`) and was not part of the probe.
  - Fix: gate it on the provider (`anthropic`, `claude-sub`) or a manifest flag.
- **Clearing protects the newest results by size, not by round** (`compact.ts:92`). Several large results in the last round can leave the last assistant message exposed. The probe found that dropping it is accepted, so this costs quality, not a failure.
- The `clearResultsAt` default of 150k ignores the model's window:
  - On 128k models it never fires.
  - On 1M models it clears results the user may expect the model to keep.
  - Suggest using the smaller of the setting and about 75% of the window.
- Clearing does not touch the conversation file. Resume rebuilds from the whole file and clears again on the first call, which costs one cache miss. This is fine.
- **TodoWrite**
  - `ctx.todos` is written and never read: no UI, not saved, not sent back to the model. Either delete it or show it.
  - The app's card is the generic one: the tool words, then the input as JSON when opened. That works.
  - Class `read` is correct.
- **Playbook save**
  - Files are written with default modes, so `./run.sh` fails with "Permission denied".
  - Names that differ only in case overwrite each other on Windows and macOS, but the reply still counts both.
  - Leftover copies are only cleaned when a chat closes, so a crash leaves them in temp.
- Grep paging and context, the Grep glob path rules, and Glob newest-first all match their descriptions. I found no regression.

## Tests

- The shell guard tests call the real function on a good table, plus one run through the engine. None cover the false positives above.
- The read-before-write tests use the real file system and the engine with a fake provider, including resume. None cover binary or UTF-16 files.
- The loose Edit tests only cover a uniform indent change with spaces. None cover tabs against spaces or uneven nesting, which is how issue 1 got through.
- The clearing tests use a fake provider. The real check is only the small probe on Anthropic.
- The TodoWrite test checks `ctx.todos.items`, which nothing reads.
- The playbook copy tests (session-loader) use a real folder and check the cleanup on close. That is good.