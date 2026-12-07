# W29 TL: close the top tool gaps from the audit, with code guards, not only words

You are a builder in the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w29-shine). Do NOT git add, commit, stash, checkout or reset. Report to `docs/plan/w29-report-TL.md` (plain words, short bullets, no em dashes).

Spec: `docs/plan/w29-tools-audit.md` (read all of it; its line numbers are from before W29 F, re-check). W29 F (a270cdd) already changed the shell description and one system prompt line. Another builder (W29 T) may be editing the anthropic-messages wire and compact.ts; do not touch those.

The owner: wording alone is not enough, the agent ignores it sometimes; enforce in code where the others do.

## Build, in this order (each with tests red without it; mutation check per item, say which)

1. Description text (audit gap 1 and section items 1 to 6, 8, 9): parallel calls line in the system prompt; Write "read an existing file first"; "do not re-read after a successful write"; Edit explains Read's line-number prefix format; Grep "use this, not grep/rg in the shell"; Grep "matching is line by line"; shell timeout "returns as soon as the command ends, so set it high". Keep each short.
2. Grep context lines `-C` (max 10), audit gap 2.
3. Edit fuzzy fallback when the exact string is not found: trailing whitespace and indentation insensitive, only if exactly one span matches, never with replace_all, the result says it matched loosely. Audit gap 3.
4. Grep `offset`/`head_limit` paging, and `glob` matching the full relative path when the pattern holds a `/`. Audit gap 4 (skip multiline and type).
5. Glob sorted newest first before the cut. Audit gap 5.
6. TodoWrite tool (audit gap 6): in-memory per chat or run, replaces the list, returns it, no approval needed. Short description (copy Hermes' length). Check it is offered in headless `reins ask` and in chats, and that it fits the loader rule (it is a core tool like Read: say where it is listed and that the prompt grows only by its schema).
7. Read before Write/Edit enforced (audit gap 8): per-chat map of path to mtime filled by Read; Write or Edit of an EXISTING file not read in this chat, or changed since the read, is refused with "Read it first" (new files pass). Make sure Reins' own edits update the map, and resumed chats do not break (a fresh map after resume means one extra Read, acceptable; say so).
8. Shell guard (owner request): refuse a shell command that writes file content directly: a heredoc into a file (`cat > f <<`, `cat <<EOF > f`, `tee f <<`), `sed -i`/`perl -i` in-place edits, and `echo`/`printf` of multi-line text into a file; the refusal names the right tool (Write or Edit). Do NOT refuse plain output redirects of programs (`make > build.log`, `cmd 2> err.txt`, `>> log`), pipes, or git. Put the check next to the existing `refuse` in tools.ts (it already refuses commands that name the Reins home). Test many real command shapes both ways, including what the jq run used: `cd /workspace && cat > main.go <<'EOF' ...`.

Then: tsc `/d/nodejs/node node_modules/typescript/bin/tsc --noEmit -p .`, eslint on changed files, and the loop tests `CI=1 /d/nodejs/node node_modules/vitest/vitest.mjs run --maxWorkers=2 packages/server/test/loop-*.test.ts`, plus any session or browser test that pins tool lists or descriptions. No Docker, no benchmark, no paid runs.
