# W29 G: audit Reins' agent tools against Claude Code, Hermes and Codex (read-only)

You are an auditor in the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w29-shine). Change NO source files. Do NOT git add, commit, stash, checkout or reset. Write `docs/plan/w29-tools-audit.md` (plain words, short bullets, no em dashes; tables are fine in the file).

## Goal

The owner: "check out other tools of other harnesses too, like grep etc". Compare every tool Reins' agent has (packages/server/src/loop/tools.ts, shell.ts, agent-tools.ts, finder.ts; the descriptions and input schemas the model sees) with the equivalent tools in:
- Claude Code (installed: find its tool names, descriptions and parameters from the real CLI, e.g. `claude --help`, its init message tool list in a stream-json run is NOT allowed (no paid runs); read the shipped package files under the npm global folder or %APPDATA%/npm/node_modules/@anthropic-ai/claude-code if present; Read, Write, Edit, MultiEdit, Glob, Grep, Bash, NotebookEdit, TodoWrite, WebFetch, WebSearch, Task).
- Hermes (source is local: C:/Users/Admin/AppData/Local/hermes, find the tool definitions: read_file with offset/limit, write_file, patch with fuzzy matching, search_files content/files/count modes, terminal with background/timeout, process management, execute_code, todo, web tools).
- Codex (if its source or docs are on this machine: apply_patch, shell, update_plan); otherwise say not available.

For each capability (read with paging, write, exact edit, multi-edit, fuzzy edit, grep: regex/glob filter/type filter/context lines/output modes/case/multiline/limit, glob sorting, shell: timeout/background/output cap/cwd, process list/kill, todo/plan, web fetch/search, notebook, image read) say: Reins has it / partly / missing, with file:line evidence for Reins and the source for the others. Also compare the tool DESCRIPTIONS: what guidance the others give the model that Reins does not (when to use which tool, parallel calls, avoid cat/sed, read before edit).

End with a ranked list of the gaps worth closing (impact on real coding runs, cost to build), each with the smallest change that would close it. Note the W29 F task is already changing the shell description to steer file work to the file tools; do not duplicate it.

No Docker, no benchmark, no paid runs.
