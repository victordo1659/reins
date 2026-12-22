# W54 final review brief

Read-only review of branch feat/w54-computer (worktree E:/coding/reins-wt-w54) against main 37801aa. Plan docs/plan/w54-plan.md (its "Lead fixes after the review" section wins), reports docs/plan/w54-report-T1.md to T4.md. w54-old-plan.md is dropped work, ignore it.

Owner asks: bring in a good open source computer tool as a mod instead of building our own; light, exact, fast. It stays off until added, then covers our old `computer` tool, and removing it brings the old one back.

Check hardest, reading the code and not the reports:
1. The six blocking points of the plan review are really fixed, each with a test that would fail without the fix. Most of all: Stop, Esc, chat close and a server restart never end an app the owner has open, and a Stop in one chat never ends another chat's batch.
2. Approval: every step of a batch is shown in plain words before it runs; saved keys and password values never go out or show; window titles and names from other apps cannot fake a line.
3. The download: pinned, checksum checked before unpacking, a half download or a bad file is never run, plain words when offline.
4. Ours and Hermes' copy, config, telemetry setting and daemon do not touch each other.
5. The README (T4 wrote it before T3 existed) matches the built mod: names, limits, settings, what is lost.
6. What the driver's answer looks like is not proven: T3 never saw a real `read` answer. Say what in index.ts breaks if the shape differs, and the smallest check the lead can run without acting on the desktop.

Known and not from this branch: one case in run-start-checks.test.ts ("a subagent on a provider whose key was removed") also fails without this work.

Write: verdict, BLOCKING (file:line, what breaks, smallest fix, test), NON-BLOCKING, what can be deleted. Short and exact. Print it.
