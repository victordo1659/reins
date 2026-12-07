# W29 F: Reins' agent writes files with its file tools, not shell commands

You are a builder in the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w29-shine). Do NOT git add, commit, stash, checkout or reset. Report to `docs/plan/w29-report-F.md` (plain words, short bullets, no em dashes).

## Why (real runs)

On ProgramBench jq, Reins' agent wrote whole Go files with `cat > main.go <<'EOF' ... EOF` through the shell tool (42k tokens of shell-call input in one run) instead of Write/Edit. That skips Reins' file-edit tracking (agent_edit rows, the changes view, undo/restore points) and approvals meant for edits, and it bloats the context. The shell tool description (packages/server/src/loop/tools.ts around line 565) says only "Runs a command in the project folder and returns its output", and nothing in the system prompt (packages/server/src/loop/system.ts) steers file work to the file tools.

## Do (copy how Claude Code and Hermes word it; the smallest change)

- Shell tool description: say to use Read, Write, Edit, Glob and Grep for reading, creating, changing and finding files, not shell commands like cat, head, tail, sed, awk, echo or heredocs; the shell is for running programs, builds, tests and git.
- One short line in the system prompt saying the same, if there is a section for tool guidance; do not grow the prompt by more than about 2 lines.
- Check both wires get it (anthropic-messages and openai-responses) and both chat and headless `reins ask`.
- Tests: the shell tool's description and the system prompt contain the guidance (vitest; red without the change). Update any snapshot or byte-identical prompt test that pins the old text, and say which. tsc, eslint on changed files, the loop/system/tools tests with `--maxWorkers=2`.

No Docker, no benchmark, no paid runs.
