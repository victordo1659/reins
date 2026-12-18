# W41 v2: apply the plan review

Update docs/plan/w41-plan.md in place (branch feat/w41-look). Write only that file. No code, commits, pushes or paid runs. Never read a home folder, `.env`, auth files or tokens.

Inputs: docs/plan/w41-plan-brief.md, docs/plan/w41-audit.md, the review E:/bench/w41-review-out/final.txt (read it fully), and the real code. Re-check every file:line you change.

Apply:
1. Every BLOCKING item with the review's exact fix:
   - One git worktree per parallel task (made from the wave's base commit, own node_modules junction or `npm ci`, own `dist`, own screenshot harness copy). State the commands the lead runs to make them and to merge them back at the end of a wave, and the rule that a builder never touches another worktree.
   - Add the missing test files to each task, take the review's fixes (T2 keeps `chip speaker`; T4 cuts the `Saved.` change; T6 owns agents.browser:161).
   - T3/T4/T5 overlaps: T3 gives LearnedList its own classes in memory-page.css and drops the memory-settings.css import; T4 scopes or deletes `app.css:691 .mrow`.
   - Light focus ring strong enough (state the value and its contrast).
   - T0's byte-equal check replaced with one that does not give false diffs (as the review says).
   - The token-only test fixes: value-only white/black match, scan keyframes and supports bodies, font-size only var(--fs-*) or inherit (also in the `font:` shorthand), the extra colour functions and named colours, and a 4 px grid check with an explicit allowed set for the 2, 6 and 10 px insets.
2. Every non-blocking item (ContextMenu and its CSS under one owner; shared helpers and `.activity .ibtn` stay in app.css; the notify offer stays in the status bar, restyled; `<$0.001` under a tenth of a cent and a brief variant for the status bar only; light `--sunk`/`--raised` steps that read; the popover ring kept; logo evenodd on both paths and the title on a wrapper; `More for <label>` names; settings.css `var(--ink)` fix; the two real-test nav scopes noted).
3. The cuts the review lists: take all of them (one per-file marker plus `ALLOW` instead of four allowlists; `SHOTS_SCREENS` filter).
4. Re-size: split T1 as the review says, T0 at $4 to $6, every task one Sonnet medium session; re-state waves (parallel tasks never share a file, including CSS), worktrees per wave, and the cost.

End by printing what changed, any review item not applied and why, and the waves with cost.
