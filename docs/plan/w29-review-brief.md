# W29 review: the Reins source changes of W29 (read-only)

You are a senior reviewer of the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w29-shine). Read-only: change no files. Your reply is the review (plain words, short bullets, no em dashes).

Scope: `git diff aadb3ee..HEAD -- packages` (22 files, about 1300 lines). Context: docs/plan/w29-report.md and the w29-report-{K,K2,C,C2,C3,T,TL,F}.md files, docs/plan/w29-tools-audit.md.

The changes ship to every Reins user (desktop chat, headless `reins ask`, playbook runs, subagents), not only benchmarks. Look hard at:
- Shell guard (loop/shell-guard.ts): false positives that block normal user commands (build scripts, git, redirects, Windows PowerShell, here-strings for non-files), and whether refusals reach the app as a clear message.
- Read-before-write map: chats with several engines, subagents, playbook runs in a project copy, resume, files changed by the user between turns, Windows path case, symlinks.
- Mid-turn clearing (compact.ts, engine.ts): history persistence, resume, the saved conversation file, ChatGPT wire, compaction interplay, dropped thinking only on anthropic-messages, cache behavior.
- Playbook files (agent-tools.ts, session.ts): path confinement, secret checks, the tmp copy and its cleanup, Windows paths, concurrent chats.
- TodoWrite: approvals class, where it shows in the app (does the chat UI render an unknown tool card well), memory per chat.
- Grep/Glob/Edit changes: regressions (loose Edit matching the wrong span, glob path semantics, paging).
- Tests: do they test the real behavior or only stubs.

Verdict: ship / ship with fixes / do not ship. List blocking issues first, each with file:line and a concrete failing case; then non-blocking.
