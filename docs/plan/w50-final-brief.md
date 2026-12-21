# W50 final review brief

Read-only review of branch feat/w50-chat-look (worktree E:/coding/reins-wt-w50) against main abdf506 (`git diff abdf506 HEAD`). Plan docs/plan/w50-plan.md (its "Lead fixes after the review" section wins), reports docs/plan/w50-report-*.md, owner screenshots docs/plan/w50-shots/shot*, after screenshots docs/plan/w50-shots/after-*.png (open them).

Owner asks (all must hold): working animation from send to the real end; composer not tall or ugly; no "you allowed it" under auto-approve; answer text, reasoning, tools and Reins notes plainly different, with colour and light motion; no rubbish lines; Stop shows "stopped" with the real time and no "nothing to save" / "done <1 s". Rules: plain words, no em dashes, one shared component, a table not a switch, nothing fails silently, W47 "ask" rules still ask a person.

Lead already saw in the after screenshots (confirm or reject, and give the smallest fix): (a) at a 520 px window the composer stacks every chip on its own line (196 px tall); (b) after Stop a leftover "Stop" chip (the old stop card, "answered: stop") stays in the feed; (c) the tool call that Stop cut shows red "failed", it should read as stopped, not failed; (d) T3 changed the feed rule so background review engine rows no longer leave a turn "running"; check it cannot hide a real running turn.

Write: verdict, BLOCKING (file:line, what breaks, smallest fix), NON-BLOCKING. Short and exact. Print it (you cannot write files).
