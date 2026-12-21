# W52 final review brief

Read-only review of branch feat/w52-discovery (worktree E:/coding/reins-wt-w52) against main 45c4108 (`git diff 45c4108 HEAD`). Plan docs/plan/w52-plan.md (its "Lead fixes after the review" section wins), reports docs/plan/w52-report-*.md, and the Hermes sources the plan cites.

Owner asks: Reins' agent finds and uses his skills, playbooks, mods and tools as reliably as Hermes (names list + must-use rule + per-message top matches), bodies still load only on reins_load; no disk reads on a message; prompt cache-stable across turns; no slowdown of "yo" beyond the names block (before: 15,410 input tokens, 2.4-3.8 s); mid-turn review never touches the running turn's messages; the two built-in playbooks use the real format and name their skills.

Seen in a real Reins run today (chat e0d9178dc6ee): the agent's one search was reins_find kind=playbook and hid the fitting skill; reins_skill patch on an imported Hermes skill was refused with words "Edit its files with your file tools", which invites writing into the read-only Hermes home. Check W52 fixes the first and say the smallest fix for the second.

Write: verdict, BLOCKING (file:line, what breaks, smallest fix), NON-BLOCKING. Short and exact. Print it.
