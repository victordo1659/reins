# W57 plan brief: what the app still misses

Write docs/plan/w57-plan.md in this worktree (E:/coding/reins-wt-w57, branch feat/w57-gaps, on top of feat/w53-look). Plan only, no code changes. Keep it small.

The owner saw the new look and asked what the UI is missing. The lead checked the code and named these; the owner said go ahead. He wants: clean, minimal, big, round, plain words, few things per page.

## Do
1. **Say "needs you" less.** Today a chat that waits for you says so in about five places at once (sidebar row, Inbox badge, title bar, status bar, run line, Agents). List every place with file:line and what each is for. Keep two while the person is in that chat: the question itself and the sidebar's mark. Do not lose the cue for a person who is on another page or another chat, or the screen reader's words.
2. **Pinned chats.** Pin and Unpin in the row's menu and in the command bar. Pinned chats sit in their own group at the top of the sidebar. The pin is kept by the server (it must survive a reload and another browser window). Archive or Delete removes it from the group.
3. **Settings > Appearance.** Theme (dark, light, same as Windows) and text size (small, normal, big). The sizes are tokens in packages/app/src/tokens.css with a bigger step from 1500 px wide; find the smallest way that scales everything together, canvas and popups included, and say what breaks. The sun and moon button stays.
4. **Real message editing.** Edit on your own message should replace it: the chat continues from that point and the later messages are no longer sent to the model. Look first at what is there: Edit and Resend (packages/app/src/Chat.tsx:203, rows/message.tsx:21), restore points (restore.ts, restore-flow.ts, RestorePreview.tsx), the session log and how the engines build their messages. Reuse the restore flow if it fits. Nothing may be deleted from the log for good. Say exactly what happens to files changed after that message (default: ask, with "keep files" first), to a running turn, to helpers and background jobs, and to engines that keep their own session (engine_session_id: Claude Code, Codex). If one engine cannot do it, say so and what the person sees there.

## Rules
- Mods stay mods; no mod name outside its folder; no kind lists (guard: packages/core/test/no-kind-branch.test.ts). No new default limits. The model's prompt does not grow.
- Reuse the parts in packages/app/src/parts.tsx, the row menu in ContextMenu.tsx and the settings registry in settings/index.ts.
- Headless tests, temp homes, never a real window or mouse. Plain short words, no em dashes, keep CRLF. No new dependencies.
- Tasks for at most three parallel builders with no shared files: files, exact changes, tests that fail first, done check. What must share a file goes in a later wave.
- List open choices with your pick; do not stop to ask.
