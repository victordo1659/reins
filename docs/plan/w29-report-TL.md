# W29 TL report: tool gaps closed in code

Nothing was added, committed, stashed or reset. compact.ts and the anthropic-messages wire were not touched by me (they show as modified from W29 T).

## What was built

Source: `loop/tools.ts`, new `loop/shell-guard.ts`, `loop/system.ts` (one sentence), `loop/engine.ts` (two per-chat objects passed in the tool context).
New tests: `test/loop-w29-tools.test.ts` (97 tests, both wires where the engine is involved).

1. Description text
   - System prompt: "when several tool calls do not depend on each other, make them all in the same reply (reads and searches then run together)". Only when the chat has tools.
   - Write: read an existing file first, do not read it again after a good write.
   - Edit: same two lines, and Read's format (number, tab, then text; old_string is only the text).
   - Read: tab-prefix format, read only the part you need, a missing file just errors.
   - Grep: "use this, not grep or rg in the shell", "line by line, never across a line break".
   - Shell timeout: "returns as soon as the command ends, so set it high".
2. Grep `-C` (0 to 10, checked by the input check). Hits print `file:N:text`, context `file-N-text`, gaps and file changes `--`. Close hits share context with no repeats.
   - Side fix: Grep no longer treats the empty piece after the last newline as a line (context would have shown a phantom last line).
3. Edit loose fallback, only when the exact match finds nothing:
   - Compares whole lines with indentation and trailing spaces ignored.
   - Needs exactly one place, never runs with `replace_all`, keeps CRLF.
   - Shifts new_string by the indentation difference of the first line.
   - Result says "old_string matched loosely (whitespace and indentation differed); check the result."
   - Two or more places: the old "not found" error stays.
4. Grep `offset` and `head_limit` (max 500). The unit is a hit in content mode, a file in the other modes. The cut note says which offset to use next. The `glob` filter now matches the whole relative path when the glob has a `/`.
   - This was a real bug, not only a gap: picomatch's `basename` option made `src/**/*.ts` match nothing. Now `basename` is on only for globs with no slash.
   - Skipped as told: multiline and type.
5. Glob sorts by modification time, newest first, then cuts at 500. All matches are kept until the sort (bounded by the existing entry and 10 s limits). Cut note: "[results cut at 500 paths, newest first]".
6. TodoWrite
   - `todos: [{content, status}]`, status is pending, in_progress or completed. It replaces the list, returns it as numbered lines with `[ ] [~] [x]`.
   - Class `read` (no path, no approval, no policy check). Listed in the core table next to Read, so it is offered in every chat and in headless `reins ask` (both go through `offered()`). The loader rule is not involved: it needs no find or load, and the prompt grows only by its schema (about 700 characters including the description). A test pins the size.
   - Needed array support in the input check (`type: 'array'` with `items`), so a bad status or a missing field is refused before it runs.
   - The description is my own short text (about 210 characters). I could not read Hermes' `todo_tool.py` (permission was not granted), so I did not copy its length.
   - The list is kept in the chat's tool context only; nothing reads it back yet (no compaction hook). That is the "place for the plan" the audit mentioned, left for a later step.
8. Read before Write/Edit
   - A per-chat map (real path to mtime in whole ms) in the engine. Read fills it. Write and Edit of an existing file that is not in the map, or whose mtime changed, are refused: "<file> already exists and has not been read in this chat. Read it first." or "... changed since you read it. Read it first."
   - New files pass. Reins' own Write and Edit update the map, so a chain of edits needs only the first Read. A file made by Write counts as read.
   - A partial Read (offset or limit) counts as a read. Hermes demands a full read; I did not.
   - Resumed chats: the map is in memory and starts empty, so the first Write or Edit of an old file after a resume needs one extra Read. Tested through the engine: reopening the same session id works, the blind Write is refused, Read then Write succeeds.
   - A host with no map (tests that call a tool directly) is not held to the rule.
9. Shell guard (`loop/shell-guard.ts`, called from the shell tools' `refuse` after the Reins-home check). A rough, quote-aware read of the command, which errs toward allowing. Refuses:
   - `cat` or `tee` with a heredoc that writes a file (`cat > f <<EOF`, `cat <<EOF > f`, `cat >> f <<'EOF'`, `<<-`, `tee f <<EOF`, `cat <<EOF | tee f`), also after `cd x &&`.
   - `sed -i` (also `-i.bak`, `-ni`, `--in-place`), `perl -i`/`-pi`, also behind `xargs`, `sudo` or `find -exec`, and with a full path.
   - `echo` or `printf` with a multi-line text (a real newline or `\n`) redirected to a file.
   - PowerShell here-strings written with Set-Content, Add-Content, Out-File, Tee-Object or `>` (I added this because the Windows shell is PowerShell; you did not ask for it).
   - The words name the tool: heredoc and echo say "Use Write for a whole file, or Edit to change part of one"; `sed -i` and `perl -i` say "Use Edit".
   - Allowed (tested): `make > build.log`, `2> err.txt`, `>> log`, `&> all.log`, `> /dev/null`, pipes, `tee build.log` in a pipe, git (including `git commit -F - <<EOF`), heredocs into programs (`python - <<EOF`, with or without an output redirect), `cat <<EOF` with no redirect, `sed` without `-i`, `perl -Mstrict`, one-line `echo x > f`, and heredoc bodies that contain command-looking text. About 29 refused and 40 allowed shapes, including the jq run's `cd /workspace && cat > main.go <<'EOF'`.
   - Limits: one-line `echo x > f` and `python -c "open(...).write(...)"` are not caught; a command that hides the write in `bash -c "..."` or `$(...)` is not caught.

## Mutation checks (change source, expect red, restore)

| Item | Mutation | New tests red |
|---|---|---|
| 1 | removed Write's "read first" text | 1 |
| 1 | broke the prompt line | 1 |
| 2 | context forced to 0 | 5 |
| 3 | loose match disabled | 2 |
| 4 | path glob always basename | 1 |
| 4 | offset ignored | 2 |
| 5 | Glob sorted by name | 1 |
| 6 | TodoWrite removed from the table | 5 |
| 7 | read check disabled | 4 |
| 8 | guard always allows | 31 |

All files were restored and byte-compared after each run.

## Existing tests changed

- Tool lists now include TodoWrite (`loop-tools`, `loop-approvals`, `loop-shell`).
- Glob results that were pinned in name order now accept either order (files made in the same moment have no fixed mtime order); the 500-path test now sets mtimes and checks newest first.
- The Grep 500-cut note has the new "use offset 500 for more" text.
- One approval test Edits an outside file; it now Reads it first, as the new rule needs.

## Checks run (all in the foreground)

- tsc `--noEmit -p .`: clean.
- eslint on all changed files: clean (one `no-empty` fixed).
- `loop-*` tests: 32 files, 1126 passed, 6 skipped.
- session, cli-ask, p29a, p-pins, drafts, edits, approve-fence, agent-tools, guidance, boot-loop, tracks-loop, toy-ask: 61 files, 1054 passed, 1 skipped.
- Not run: browser tests and the `real` tests (they need a browser, keys or paid calls). A run of the whole suite exceeded 10 minutes and was killed by me; nothing was left running.

## Notes for the owner

- The read-before-write rule is the one most likely to change agent behavior: a model that Writes a file it only saw through Grep or the shell now gets one refusal and a Read. If the benchmark shows wasted turns, the cheap relaxation is to let a Grep hit on the file count as a read.
- Shell tool results for a refused command are a plain refusal (the same path as the Reins-home refusal), so they show in the feed as a refusal event.
