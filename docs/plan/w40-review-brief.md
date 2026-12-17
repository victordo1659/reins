# W40 plan review (read-only)

Review docs/plan/w40-spec.md and docs/plan/w40-plan.md on branch feat/w40-self (base ecd36db = origin/main), against the brief docs/plan/w40-plan-brief.md and the real code. Do not change files. You can only Read, Glob and Grep: do not try to run commands or fetch URLs. Your final message is the review.

Check with file:line, marking each finding "checked in code" or "from reading only":
- every code fact the spec states is true (the W31 background review in packages/server/src/review.ts, session.ts, settings.ts, server.ts; reins_skill and skill-save.ts/skill-undo.ts; reins_memory and the memory budget; the Knowl mod; playbook suggestion; the mod loader and whether data mods can live in the Reins home; the command registry used by the app and by Discord W39);
- the owner's decisions in the brief are all met: learns from corrections without being asked, patch over create and no near-duplicates, data mods only under the Reins home and nothing in Reins' own source, core prompt or bundled mods without an OK, one list of every self change with reason and Undo (app and a / command), learning only from the owner's own messages and outcomes (never tool, file or web text), no secrets, size caps, an off switch, a daily cap, and no model call added to every turn;
- correction detection: is the signal set realistic for this owner (he writes short, casual English, sometimes Vietnamese, often "bro", "no", "why", "stop", swears when annoyed) and would it fire on normal follow-ups; is the Task 1 spike's kill result concrete and measured on real-shaped data;
- safety: prompt injection through tool output reaching a lesson, a lesson that disables a safety rule or a guard, runaway loops (a lesson that causes the correction it learns from), two chats writing the same skill at once, Undo after a later edit, the change log when corrupt;
- cost: the review pass model, its cap per pass and per day, and how a subscription engine is capped;
- tasks: sized for one Sonnet medium session each, parallel tasks do not touch the same files, each test would fail without its change; the estimate against W39 measured costs (about $3 to $8 per builder).
Also a cut list: what to drop or defer while keeping "learns from my corrections and I can undo it" working for the side-by-side week.
Output: verdict, BLOCKING (numbered, each with evidence and exact fix), non-blocking, cuts, unverified. Plain short words, no em dashes.
