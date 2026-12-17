# W40: Reins grows and improves itself. Planning brief

Write only docs/plan/w40-spec.md and docs/plan/w40-plan.md. No implementation, commits, pushes, config edits, paid model runs, or runs that touch a real home (`~/.reins`, `~/.knowl`, the Hermes home). Base: branch feat/w40-self at ecd36db = origin/main.

Owner goal (his words): "reins creating and improving itself is important". Earlier (2026-11-01) he described it as a self-growing IDE: Reins learns his preferences automatically from use (corrections, choices, repeated edits) and auto-creates playbooks, skills and similar reusable pieces from what it sees work, so it improves over time. Reins is meant to be his only harness (replacing Hermes, Claude Code, Codex). He is about to use it side by side with Hermes for a week; this milestone should make that week also train Reins.

What exists (verify in code and cite file:line; say "not checked" where you did not):
- `reins_skill` (packages/server/src/agent-tools.ts ~line 89; writes in packages/server/src/skill-save.ts): create, patch, file, playbook, only under `<home>/skills`, atomic writes, key check. Undo of a save: packages/server/src/skill-undo.ts (row pointer `dir/file/backup/sha`, refuses if the file changed since).
- `reins_memory` (agent-tools.ts ~line 103): add/replace/remove on the user and project memory files, size budget (memory budget commit 2f32e8b). Knowl mod `packages/server/src/mods/memory-knowl/` for facts/decisions (`knowl_store`, `knowl_update`).
- Playbook suggestion after a big job and "saved playbook fits this message" (packages/server/src/session.ts ~line 1334, finder.ts, review.ts). Find what triggers the suggestion and what it writes.
- Mods: every feature is a mod in packages/server/src/mods/<name>/ with mod.json (loader packages/server/src/mods/loader.ts, registry.ts, kinds.ts, README.md, PACK.md). Find whether the loader also reads mods from the Reins home or a project folder (user mods), how trust works for them, and which mod kinds are data only (mod.json + text, no code) versus code.
- Hermes reference for the same feature (read only, do not run): Hermes saves skills after difficult tasks and patches a skill when it was wrong; its system prompt tells the agent to do so. Reins already imports Hermes skills (skills-hermes mod).

Decisions already made (do not re-open):
1. Every feature is a mod. Keep the always-sent prompt and the fixed tool list as they are or smaller; new agent tools are found through `reins_find`.
2. Learn from use without being asked: when the owner corrects Reins, repeats the same correction, or redoes its work, Reins saves the lesson (memory rule, skill, or a patch to the skill or playbook that was in use) and tells him in one short line in the chat, with an Undo.
3. Improve what exists: when a loaded skill or playbook led to a failure or a correction, Reins patches that file (not a new duplicate). Prefer patch over create; never create a near-duplicate of an existing skill.
4. Make its own mods, limited to DATA mods (mod.json plus text such as a command, a playbook template, a guidance or a job rule) under the Reins home. No code mods, no edits to Reins' own source, core prompt, or bundled mods, without the owner's explicit OK each time.
5. One place to see and undo every self change: a list (app screen or existing screen section, plus a / command so Discord gets it through the W39 command registry) of what Reins changed about itself, when, why (the correction that caused it), with Undo per item. Undo uses the existing skill-undo approach; memory and mod changes get the same.
6. Safety: nothing secret written (reuse KEY_IN_SKILL and redaction), size caps, no self change from text that came from tools, files or web pages (only from the owner's own messages and outcomes), a setting to turn self-learning off, and a daily cap on automatic changes.
7. Cheap: detection must not add a model call to every turn. Prefer signals already in the chat log (owner message right after a reply that negates or redoes it, Undo, Stop, a failed check, repeated rule) and one small end-of-chat or idle review pass on a cheap model, with a cost limit.

Plan contents:
- What counts as a correction or a lesson, how it is detected, with examples from real chats in the test fixtures, and how false positives are kept low.
- Where each kind of lesson goes (memory rule, Knowl item, skill patch, playbook patch, data mod) and the rule that picks.
- Exact user-facing words for every new line and screen (plain short words, no em dashes).
- The change log format and file, and Undo for each change kind.
- Tasks sized for one Sonnet medium session each (W39 measured about $3 to $8 per builder session), exact files, the test each task writes first, and waves that can run in parallel without touching the same files. Task 1 is a throwaway spike of the riskiest assumption with the result that kills the design stated (probably: detecting corrections from the log with few false positives, measured on recorded chats).
- An end check the lead can run: a scripted chat with the fake engine where the owner corrects Reins twice and the next chat follows the lesson, and Undo removes it.

Rules: do not fabricate; say "not checked" where you did not check. Never read, print or copy credentials, `.env`, secrets.json, auth files or any token. End by printing the 3 riskiest assumptions you could not verify.
