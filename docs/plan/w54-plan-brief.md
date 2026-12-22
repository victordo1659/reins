# W54 plan brief, second version: the computer tool runs on Cua Driver, as a mod

Write docs/plan/w54-plan.md in this worktree (E:/coding/reins-wt-w54, branch feat/w54-computer, from main 37801aa). Plan only, no code changes. Keep it SMALL: this is an import, not a rebuild. The first plan (rebuild our own helper) is dropped; it is kept as docs/plan/w54-old-plan.md. Its section 0 lists the bugs of today's tool, and its safety section is still a useful checklist.

## Owner, 2026-12-22
"we only need import some opensource, not need to remake everything" ... "just make them as mods" ... "choose whichever best".
Earlier: "keep it lightweight and the most accuracy possible".

## The lead's pick and why (check it, say if a fact is wrong)
Cua Driver (github.com/trycua/cua, MIT, 36.7k stars, active since January 2025). Version 0.76.3 is on this PC: C:/Users/Admin/AppData/Local/hermes/tools/cua-driver-0.76.3-win32-x64 (85 MB unpacked, belongs to Hermes: read only, do not ship or change it).
- It is an MCP server (`cua-driver mcp`), Windows, macOS and Linux.
- `run_steps`: up to 64 steps in one call, targets by role and name, `wait_for` and `expect` checks, stops at the first failure, returns only what changed. Read it with `cua-driver describe run_steps`; other tools with `list-tools` and `describe <tool>`.
- It clicks in the background without taking the owner's mouse. The lead used that today to go through the Hermes app.
- Guides: C:/Users/Admin/.cua-driver/skills/cua-driver/{SKILL,WINDOWS,EMBEDDING}.md.
Compared by reading code (clones, read only): DeskDive (E:/coding/deskdive-ref) moves the real mouse on Windows (SendInput), has no UI Automation in its Windows code, and its `desktop_act` takes one action per call. OpenSky (E:/coding/opensky-ref) is a whole Electron app and the lead found no MCP server in it.
A caveat to keep in the plan: Microsoft's HCU authors measured CUA Driver at 71.89% on 111 Windows tasks against 80.86% for theirs. Those are their numbers.

## What to plan
1. A mod that brings Cua Driver in, using what Reins already has for MCP server mods (kinds, install, trust, approval, find and call). First say how far a plain mod.json gets with no code, then add only what is missing.
2. Getting the program: pinned version with a checksum, downloaded when the owner turns the mod on, into the Reins home. Not in the npm package. Clear words when it is offline or blocked. Its telemetry is on by default: turn it off for our copy without changing the setting Hermes uses, and say how. Same for its config, sessions and any running daemon: ours and Hermes' must not disturb each other.
3. Which tools the agent sees. It has over 50 tools; pick the few that matter (likely list_windows, get_window_state, run_steps, zoom, launch_app and little else) so the prompt stays small. Say the measured tokens. Leave out kill_app, run_script, clipboard_read, install and browser tools unless you have a strong reason.
4. What happens to our own `computer` tool: the agent must see ONE computer tool set, not two. Pick: when the new mod is on it replaces the old one; the old one stays as the fallback until the owner has tried the new one, then a later change deletes it.
5. Safety that must stay: approval cards that show every step of a batch in plain words; saved keys are never typed; one chat at a time; Esc or Stop halts it. For each say: Cua Driver has it, a Reins hook gives it, or a small piece of code is needed. If Stop cannot halt a batch midway, say so and give the smallest answer.
6. Short text for the agent on how to use it well: read once, act in one batch by role and name, check with `expect`, zoom for small targets, use the web browser tool for web pages.
7. A small measured comparison, old against new, for the lead to run later with the owner's go-ahead: 5 tasks, success, calls, tokens, seconds.
8. DeskDive as a second, optional mod: only if it is a manifest and a download entry with no code. Otherwise leave it out and say why.

## Rules
- Hard rule from the owner: tests never move the real mouse or keyboard and never open a real window. Automated tests use a fake MCP server. Do not call any acting tool of cua-driver; `list-tools`, `describe` and reading files are fine.
- No mod name outside its folder; no kind lists (guard: packages/core/test/no-kind-branch.test.ts). No new npm dependencies.
- Plain short words, no em dashes, keep CRLF.
- At most 4 builder tasks with no shared files. Each: files, exact changes, tests that fail first, done check.
- List open choices with your pick; do not stop to ask.
