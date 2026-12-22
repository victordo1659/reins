# W58 final review

Read-only review of the whole branch `feat/w58-silent` against `origin/main` (`git diff origin/main...HEAD`, leave out docs/plan). Plan: docs/plan/w58-plan.md; its "Lead fixes after the review" section wins. Reports: docs/plan/w58-report-*.md.

Answer, most important first, each with file:line and the smallest fix:
1. BLOCKING. Look hardest at: exit codes in PowerShell (can a success now look failed, or a failure still look like a success; output or `$?` changed for the model); the damaged key file and jobs file (can any path still write over the only copy, or log a key); the server's trace (can it crash, hang or slow the server's end, write a secret, or give a false "Reins stopped" card); the closed console (does the server live on after the program that started it ends).
2. One failure gives one row, not none and not two: Knowl, MCP, jobs, parallel, playbooks. Is the agent told when it matters, and never woken for nothing?
3. Prompt cuts: is anything gone that the agent needs, can every tool still be found and loaded?
4. Lead fixes that are not done.
5. Tests that prove too little. What can be deleted.

End with one line: ready to merge, or not and why. Plain words, no em dashes. Do not change any file.
