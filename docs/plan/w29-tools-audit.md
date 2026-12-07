# W29 G: Reins agent tools vs Claude Code, Hermes and Codex

Read-only audit. No source file was changed. No paid run, no Docker, no benchmark.

## Sources

| Harness | Where the tool text came from |
|---|---|
| Reins | `packages/server/src/loop/tools.ts`, `shell.ts`, `packages/server/src/agent-tools.ts`, `finder.ts`, `loop/system.ts`, `loop/engine.ts` (worktree state, including the uncommitted W29 F edits) |
| Claude Code | The shipped native exe `%APPDATA%/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe`. I searched its bytes for the tool description strings (nothing was run). Descriptions below are copied from there. Parameter names that were not visible as plain text are marked "from memory". |
| Hermes | `C:/Users/Admin/AppData/Local/hermes/hermes-agent/tools/`: `file_tools.py` (schemas at 1152-1313), `terminal_tool.py` (177-182, 1614-1667), `process_registry.py` (2569-2618), `todo_tool.py` (229-283), `web_tools.py` (515-557), `code_execution_tool.py` (931-945), `vision_tools.py` (958+), `fuzzy_match.py`, `file_tools_read_tracking.py` |
| Codex | Installed 0.173.0, a native exe (`codex-win32-x64/vendor/.../bin/codex.exe`). There is no source. I pulled strings out of the exe, so only a few descriptions are complete: `apply_patch`, `update_plan`, the PTY exec tool. The shell tools in this build are `exec_command` (PTY) and `write_stdin`. Codex has no dedicated grep, glob or read tool; it ships `rg.exe` and the model runs `rg` and `cat` through the shell. I did not find a list_dir or view_image description, so I make no claim about them. |

## What Reins' model sees

Seven tools, five are file tools plus one shell per platform (`tools.ts:573`, `offered` at 579):
Read, Write, Edit, Glob, Grep, and Bash or PowerShell. On top of that the host adds the `reins_*` tools (`agent-tools.ts:49-125`): parallel, run_playbook, save_playbook, memory, find, load, call, suggest_playbook. These are not coding tools, so they are not compared below.

## Capability table

Status: Has / Partly / Missing.

### Files

| Capability | Reins | Claude Code | Hermes | Codex |
|---|---|---|---|---|
| Read with paging | **Has.** `offset`, `limit`, 2000 lines, 100k chars, `[output cut: use offset...]` note (`tools.ts:134-199`) | `file_path` (absolute), `offset`, `limit`, 2000 lines by default | `read_file` `path`, `offset`, `limit`, 2000 max, 100k chars, returns `next_offset` (`file_tools.py:1152-1172`) | none (shell `cat`/`sed -n`) |
| Read: similar-name hint on miss | Missing (`tools.ts:130` just says not found) | no | Has ("Suggests similar filenames") | no |
| Read: image | **Has.** Returns the file as media (`tools.ts:172-178`) | Has | separate `vision_analyze` tool with `region` crop | not confirmed |
| Read: PDF | **Partly.** Sent whole as media, no page range, 20 MB cap | Has, `pages` param, max 20 pages per call, required for long PDFs | text layer extract in `read_file` | no |
| Read: notebook | **Missing.** An .ipynb is read as raw JSON text | Has, cells with outputs | Has (.ipynb, Office, PDF, SQLite are all turned into text) | no |
| Write | **Has** (`tools.ts:201-237`): makes folders, hard-link refusal, secret scan | Has | Has (`file_tools.py:1174`) | via `apply_patch` add-file |
| Write: refuse an unread existing file | **Missing.** Edit's description says "Read the file first" but nothing checks it | Has. "Overwriting an existing file you haven't Read will fail" | Has. Refuses when the task has no current full read, or the file changed on disk since (`file_tools_read_tracking.py`) | no |
| Exact edit | **Has** (`tools.ts:245-307`): `replace_all`, unique-match rule, CRLF-aware, size cap, secret scan | Has, same shape | Has (`patch` replace mode, same 4 params) | via `apply_patch` hunks |
| Fuzzy edit | **Missing.** Any whitespace difference gives "old_string was not found" (`tools.ts:291`) | no | **Has.** 9 strategies in order: exact, line-trimmed, whitespace-normalized, indentation-flexible, escape-normalized and more (`fuzzy_match.py:176-205`) | `apply_patch` matches on context lines, which tolerates drift a little |
| Multi-edit (many edits, one file, one call) | **Missing** | Name `MultiEdit` appears in the binary only in the permission and tool-name lists. I found no description string, so treat it as legacy | no (V4A `patch` mode does multi-file, shown to OpenAI-family models only) | Has: `apply_patch` takes several hunks and several files |
| Multi-file patch | Missing | no | Has, V4A (`file_tools.py:1240-1261`) | Has (`*** Begin Patch`) |
| Edit result | Count only: "replaced 1 occurrence" (`tools.ts:302`) | short result | unified diff plus syntax check on .py/.json/.yaml etc. | summary |
| Dedicated delete or move | Missing (shell) | missing (shell) | missing | `apply_patch` has Delete File and Move |

### Search

| Capability | Reins | Claude Code | Hermes | Codex |
|---|---|---|---|---|
| Regex content search | **Has.** JavaScript regex, line by line, in-process with a 2 s per-file and 10 s per-call limit (`tools.ts:399-546`) | Has, ripgrep | Has, ripgrep (`search_files` target=content) | `rg` via shell |
| Glob filter | **Partly.** `glob` matched on the basename only (`basename: true`, `tools.ts:434`), so `src/**/*.ts` as a path glob does not behave like ripgrep `-g` | Has (`glob`, e.g. `**/*.tsx`) | `file_glob` | `rg -g` |
| File type filter (`type: py`) | **Missing** (`tools.ts:411-421`) | Has (`type`) | Missing | `rg -t` |
| Context lines (`-A -B -C`) | **Missing** | Has (`-A`, `-B`, `-C`, from memory; `context` and `-C` are in the binary) | Has (`context`, both sides) | `rg -C` |
| Output modes | **Has** 3: content (default), files_with_matches, count (`tools.ts:418`) | Has same 3, default is files_with_matches | Has 3 (`files_only`), default content | rg flags |
| Case-insensitive | **Has** `-i` | Has `-i` | Missing (put `(?i)` in the pattern) | `rg -i` |
| Multiline | **Missing.** Lines are split first, so no pattern can cross a newline | Has `multiline: true` (in the description) | Missing | `rg -U` |
| Result limit and paging | **Partly.** Hard cap 500 (`MAX_MATCHES`), no way to ask for the next page | `head_limit` and `offset` (both in the binary) | `limit` (default 50) and `offset` | rg |
| Line numbers | Has (`file:line:text`) | `-n` | Has | `-n` |
| Skips | node_modules, .git, binary, over 2 MB, links; no .gitignore | respects .gitignore, hides VCS dirs | rg defaults (gitignore) | rg defaults |
| Glob: find files by name | **Has** (`tools.ts:361-397`) | Has | `search_files` target=files | `rg --files` |
| Glob sort order | **Partly.** Name order, cut at 500 (`tools.ts:333`, `MAX_PATHS`). The newest files can be the ones cut | modification time, newest first | `order: discovery` (default) or `modified` | n/a |
| Search "stopped early" is never reported as "no matches" | **Has**, a good point of Reins (`tools.ts:395`, `540-544`) | no | no | no |

### Shell and processes

| Capability | Reins | Claude Code | Hermes | Codex |
|---|---|---|---|---|
| Timeout | **Has.** `timeout` seconds, default 120, max 600, enforced (`tools.ts:554`, `shell.ts:26-44`) | Has, `timeout` in ms (up to 10 min) | Has, `timeout` default 180. Above 600 s it is auto-promoted to a tracked background job | `yield_time_ms` (it returns a session id and the command keeps running) |
| Background run | **Missing.** A background child is let go after 200 ms and not tracked (`shell.ts:31-32`, `145-147`) | Has `run_in_background` (in the binary) | Has `background`, with `notify`, `heartbeat`, `pty`, `persist_on_release` | Has: a long command returns a session id |
| Process list, poll, kill | **Missing** | Has (task output and stop tools exist in the binary: `TaskStop`, `BashOutput`, `KillShell`) | Has `process_manage`: list, poll, log, wait, kill, write, submit, close (`process_registry.py:2569`) | Has `write_stdin` to a session |
| Output cap | **Has.** 30000 chars: first 10000 plus last 20000 (`shell.ts:28-30`, description `tools.ts:565`) | 30000 chars, middle cut | auto-truncated, full text saved to a file | `max_output_tokens` |
| Working directory param | **Missing.** The model can only `cd` inside the command; there is no per-call cwd | cwd persists between calls | `workdir` param, plus `cwd` echoed in the result | `workdir` param |
| State persists between calls | **Missing** (each call is a fresh spawn) | cwd persists, shell state does not | cwd, files and exports persist | session-based |
| Stdin / interactive | Missing | missing | `pty`, `write`, `submit` | `write_stdin` |
| Run code in a sandbox | Missing (use shell) | missing | `execute_code` (Python with the tools as functions) | exec tool |
| Hard guards | Has: Reins-home name check, key-free env, redacted output stream (`shell.ts:36-39`) | permission rules | approval floors, dangerous-command detection | sandbox |

### Planning, web, delegation

| Capability | Reins | Claude Code | Hermes | Codex |
|---|---|---|---|---|
| Todo or plan tool | **Missing.** No TodoWrite equivalent anywhere in `loop/` | Has `TodoWrite`: full list each call, `in_progress` rule, long "when to use / when not to use" text | Has `todo_list`: ids, parent, merge, 4 statuses, read with no params | Has `update_plan` (step plus status, one `in_progress`) |
| Web fetch | **Missing** | Has `WebFetch` (url + prompt, small model summarizes, HTML to markdown, 15 min cache, redirect notice) | Has `web_extract` (up to 5 URLs, no LLM, head+tail window, full text saved to a file the model pages with `read_file`) | no (a `web_search` mode may exist; not confirmed) |
| Web search | **Missing** | Has `WebSearch` (domain filter, "Sources:" rule, use the current year) | Has `web_search` (`query`, `limit`) | not confirmed |
| Sub-agent | **Partly.** `reins_parallel` runs 3 to 8 copies in worktrees (`agent-tools.ts:49-58`). No small "go and look this up" helper, which is what Task is mostly used for | Has `Task` | Has `delegate_tool` | no |
| Notebook edit | **Missing** | Has: `notebook_path`, `cell_id`, `new_source`, `cell_type`, `edit_mode` (replace, insert, delete) (strings found in the binary) | Read only | no |
| Ask the user | Not in this audit (host card flow) | `AskUserQuestion` | `clarify_tool.py` | no |

## Description and guidance gaps

What the others tell the model that Reins' text does not. Reins' system prompt already has one line on "use Read, Write, Edit, Glob and Grep, not shell commands" (`system.ts:37`), and the shell description repeats it (`tools.ts:565`). W29 F owns that, so it is not counted below.

1. **Grep: "always use this tool, never run grep or rg in the shell".** Claude Code puts it at the top of Grep. Hermes puts "use this instead of grep/rg/find/ls" in `search_files`. Reins' Grep description (`tools.ts:408-409`) lists limits only. W29 F covers the shell side; the Grep side should say it too.
2. **Parallel calls.** Claude Code tells the model to batch independent calls in one reply. Reins already runs a batch of read-class calls in parallel (`engine.ts:556`, `899-909`: `parallel: tool.class === 'read' && !ask`, then `Promise.all`), but no description or prompt line tells the model. A line in the system prompt is enough.
3. **Read before write.** Claude Code's Write says an unread existing file fails; Hermes enforces it. Reins' Write description says nothing about reading first; only Edit does (`tools.ts:248`). Add "read it first" to Write.
4. **"Do not re-read after a write."** Codex says so (the tool fails if it did not work). Hermes says `verified:true` means do not re-read. Reins' Edit/Write results are short but the description does not say they are reliable. Saves a turn per edit.
5. **Edit: "use the smallest unique string, do not include the line-number prefix".** Claude Code's Edit explains the Read output format ("preserve indentation AFTER the line number prefix"). Reins' Read prints `%6d<TAB>text` (`tools.ts:192`) and Edit says only "copy the text exactly" (`tools.ts:291`). Models that include the number prefix get "not found". Say the prefix format in Edit's description.
6. **Read: "only read the part you need" and "assume the path is valid; a missing file just errors".** Claude Code has both. Reins' Read says only the limits.
7. **Edit/Write: "prefer Edit to Write for existing files; do not create docs or README unless asked; no emojis".** Claude Code, in both tools. Reins has only "To change part of a file, use Edit."
8. **Grep: ripgrep-style hints.** Claude Code warns that this is a regex dialect where `{` must be escaped. Reins' pattern is JavaScript regex, which also needs `\{`, and the description does say "JavaScript syntax". OK. What is missing is the note that matching is line by line, so `\n` never matches (add it, or build multiline).
9. **Shell: wait semantics.** Hermes: "Foreground returns as soon as the command finishes; set a generous timeout; never background a sleep or a polling loop". Reins' `timeout` says "Seconds to wait (default 120, at most 600)" and nothing else. Add "it returns as soon as the command ends, so set it high".
10. **Shell: "trust the result's cwd instead of prefixing cd".** Hermes. Not relevant until Reins has a cwd param.
11. **Todo text.** Claude Code and Hermes both give long "when to use / when not" text plus "mark completed only after the work is verified". Only matters if a todo tool is added.
12. **Search discovery.** Claude Code's Glob and Grep both say "for open-ended searches that take several rounds, use a sub-agent". Reins has no such helper, so skip.

## Where Reins is already better

- Search never says "no matches" when it was stopped early (`tools.ts:395`, `540-544`).
- A catastrophic regex is stopped by the in-process time limit (`tools.ts:399-403`); ripgrep has no such risk but also no JS regex.
- Edit handles CRLF files and keeps them CRLF (`tools.ts:282-290`).
- Write and Edit refuse content that holds a known key (`tools.ts:108`, `219`, `300`).
- Shell output is redacted as a stream, and a timeout kills the whole process tree (`shell.ts:144-148`).

## Gaps worth closing, ranked

Ranked by help on real coding runs per unit of build cost. "Smallest change" is what I would build first.

| # | Gap | Impact | Cost | Smallest change that closes it |
|---|---|---|---|---|
| 1 | Description guidance: parallel calls, read before Write, do not re-read after a write, Read prefix format in Edit, "use Grep not rg" in Grep, timeout wording | High. Cuts wasted turns and "not found" edits for every model. | Tiny. Text only, about 6 sentences in `tools.ts:137,204,248,409,554` and one line in `system.ts:37`. Check with W29 F first so the same lines are not edited twice. | Add the six sentences from the section above. No code. |
| 2 | Grep has no context lines | High. Models run Grep, then Read, just to see 3 lines around a hit. Context is the most used ripgrep flag after `-i`. | Small. The `lines` array is already in hand (`tools.ts:496`). | Add `-C` (integer, max 10). In the content branch (`tools.ts:511-520`) emit the neighbours, with `file-N-text` for context and `file:N:text` for hits, and `--` between groups. About 20 lines. |
| 3 | Edit has no fuzzy fallback | High for non-Claude models (Hermes built 9 strategies for this). A miss costs a Read plus a retry. | Small to medium. | In `edit.run`, when `n === 0`, try one extra pass: compare lines with trailing whitespace and indentation trimmed (Hermes strategies 2 and 4). If exactly one span matches, edit it; else keep the current error. Never fuzzy-match with `replace_all`. About 30 lines, one test file. |
| 4 | Grep: no `type`, no multiline, no result paging | Medium. Multiline and paging are rare, `type` is mostly covered by `glob`. | Small for paging, medium for multiline. | First, add `offset` and `head_limit` (skip and cut on the `out` array). Fix `glob` to match the full relative path when the pattern holds a `/`, keep basename otherwise. Do multiline last (match the whole text with `s` and `m` flags, map offset to line). |
| 5 | Glob sorted by name, cut at 500 | Medium. In a big repo the newest files are the ones cut, and "what changed recently" is a common question. | Small. | Collect all matches, `lstat` them, sort by mtime descending, then cut. Bounded by the existing entry and 10 s limits. |
| 6 | No todo or plan tool | Medium for long headless turns. Claude Code, Hermes and Codex all have one, models are trained on it, and it gives the W29 clearing work a place to keep the plan across cleared tool results. | Small. In-memory list per run, echo the list back. The one real cost: a new tool class so it needs no approval. | Add `TodoWrite` with `todos: [{content, status}]`, replaces the list, returns it. Copy Hermes' description (it is short). Put it on class `read`-like with no path. |
| 7 | No background run, no process list or kill | Medium. Blocks dev-server tasks and anything over 10 minutes. Not needed for most benchmark tasks. | Large. Needs a process table, an output log, a kill path through `killTree`, and approval rules. | Smallest: `background: true` spawns the command with output to a spill file and returns a pid and the file path; the model reads progress with Read and stops it with a second shell call (`kill`/`taskkill`). No process tool. About 60 lines in `shell.ts`. |
| 8 | Write does not check for a prior Read | Medium. It is how a run clobbers a file it never looked at. | Medium. Needs a per-run map of path to size and mtime filled by Read, checked by Write (and Edit). | Keep a `Map<abs, mtimeMs>` in the engine's run state. Read sets it. Write refuses an existing file that is not in the map or whose mtime differs, with "Read it first". New files pass. |
| 9 | Shell: no `workdir`, no cwd persistence | Low to medium. Monorepo runs do `cd packages/x && ...` every call. | Small for `workdir`. | Add optional `workdir` (a path), run it through `confine` like the file tools. |
| 10 | No web fetch or search | Low for coding runs, high for research tasks. MCP can supply it. | Medium. Needs an SSRF guard, redaction and a policy decision. | Do not build in the loop now; document that an MCP fetch server fills it. Revisit if a benchmark needs it. |
| 11 | Read: no similar-name hint, no PDF pages, no notebook view | Low. | Small each. | Name hint: on ENOENT list the folder and show the 3 closest names. Notebook: if the name ends `.ipynb`, parse and print cells. Skip PDF pages. |
| 12 | Edit result is a bare count | Low. | Small. | Add the first changed line number to the message. A diff is not needed; Hermes' diff costs tokens. |

Not recommended: MultiEdit (parallel Edit calls and the engine's batch cover it, and Claude Code's own text no longer features it), NotebookEdit (rare), a V4A `apply_patch` (only OpenAI-family models want it, and Hermes layers it on only for them), `execute_code` (large, needs a sandbox).

## Notes and limits of this audit

- Claude Code and Codex are native binaries. I read their tool text out of the binary, not from source. Claude Code's Grep parameter names `-A`, `-B`, `-C`, `-n`, `head_limit`, `offset`, `type` are from memory except `head_limit`, `output_mode`, `glob`, `type`, `multiline` which show up in the extracted text. Codex's full tool list was not recoverable; the claim "no dedicated grep or read tool" rests on it shipping `rg.exe` and its prompt text telling the model to run commands.
- Hermes line numbers are from the installed copy on this machine at the time of the audit.
- The worktree changed while I worked (other W29 tasks are editing it). I read `tools.ts` once, early, and the line numbers above refer to that read. I changed no source file. Re-check line numbers if W29 F lands first.
