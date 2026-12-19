# Reins UX gap audit (read-only)

You are auditing the Reins desktop app (Electron + React, packages/app/src, server packages/server/src) as a demanding daily user who wants Reins to replace Claude Code, Codex and Hermes. Branch feat/w41-look in E:/coding/reins-wt-w41. Read, Glob and Grep only: no commands, no edits, no URLs. Your final message is the audit.

The owner already reported these, so do not repeat them, but do find anything related: no "working" indicator right after sending a message; no custom right-click menus (and no way to delete chats or playbooks); no split layout or several chats on screen; panels not collapsible; no file explorer or file viewer; Schedule lacks per-job auto-approve and does not show which chat a run lands in or let you watch and steer it live; no central view of everything running; the Marketplace splits mods into many internal kinds (conditions, cards, blocks, checks...) that mean nothing to a user; Settings > Roles shows no controls (already traced: /api/mods rows have no manifest, so the app finds no roles).

Find MORE, with file:line evidence for each:
- Dead ends: buttons or pages that cannot do anything, lists you cannot act on (no delete, rename, edit, reorder), settings that exist on the server (settings.ts keys, routes in server.ts, CLI commands in cli/) but have no UI.
- Missing feedback: actions with no loading, success or error state; long operations with no progress; errors swallowed (`.catch(() => {})`, `() => undefined`).
- Things Claude Code, Codex desktop, Cursor or Hermes desktop let you do that Reins cannot, judged only from what the code shows Reins lacks (keyboard shortcuts, command palette coverage, chat search, chat export/import, attachments, diff view of changes, undo of agent edits, notifications, cost view, model switch mid-chat, history, pinning, drafts).
- Confusing words: labels a normal user would not understand (internal names leaking into the UI).
- Data the server has that the UI never shows.
Output: a ranked list, most painful first, each one line of what is wrong plus the evidence plus a one-line fix idea. Then a short "quick wins" list (under a day each). Plain short words, no em dashes.
