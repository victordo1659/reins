# W58 plan brief: nothing fails silently

Write docs/plan/w58-plan.md in this worktree (E:/coding/reins-wt-w58, branch feat/w58-silent, from main). Plan only, no code changes. Keep it small.

The owner's rule: when something stops, fails or is skipped, the person sees it in plain words in the place where they would look, and the agent is told when it matters for its work. Nothing says "done" that is not done.

## Known gaps (check each in the code first, with file:line; say which are already fixed)
1. A background command in PowerShell reports exit 0 when its program exited 1, unless it ends with `exit $LASTEXITCODE` (loop/shell.ts). The chip shows a tick and the agent hears success. Find the smallest right fix, for foreground and background, and say what it does to pipelines, cmdlets and scripts that set their own exit code.
2. Knowl (the shared memory process) dies in the middle of a session: what does the person see, what does the agent get, does it start again?
3. An MCP server that dies while idle: nothing says so until the next call.
4. Scheduled jobs, parallel runs and playbook runs that fail: they leave no row in the chat that started them.
5. The Reins server itself went down on 2026-12-22 between 16:35 and 18:40 with nothing in any log. No chat was running. Reins should leave a trace: what may kill it (uncaught error, out of memory, closed console, the parent process ending), what it can write down before it ends, and what the person sees at the next start ("Reins stopped at 17:12: reason, or: no reason was written"). No service and no watchdog unless you can show it is needed.
6. Places in packages/server/src and packages/app/src that swallow an error (`catch {}`, `.catch(() => {})`): list only those where a person or the agent would want to know, with the words to show. Leave the harmless ones alone and say how many there are.

## Also
7. Smaller prompt: a chat starts at about 17,000 tokens (measured on the owner's PC with "yo"). Say what fills it, part by part, with measured sizes from a scripted run in a temp home. Propose cuts that lose nothing the agent needs, each with its size. Do not touch the owner's own files (AGENTS.md, USER.md).

## Rules
- Mods stay mods; no mod name outside its folder; no kind lists (guard: packages/core/test/no-kind-branch.test.ts). No new default limits.
- One place for a failure, not three: use the row, toast, strip or Inbox that is already there.
- Headless tests, temp homes, never a real window, never the owner's running server or home (do not read ~/.reins). Plain short words, no em dashes, keep CRLF. No new dependencies.
- W57 runs at the same time and changes session.ts, server.ts (the message action, pins), loop/engine.ts, loop/store.ts, FeedView.tsx, RunLine.tsx, Chat.tsx, Composer.tsx, App.tsx. This work is built after W57 is merged: name what you share.
- Tasks for at most three parallel builders with no shared files: files, exact changes, tests that fail first, done check.
- List open choices with your pick; do not stop to ask.
