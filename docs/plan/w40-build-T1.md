# W40 T1 build brief: the spike

Do task T1 of docs/plan/w40-plan.md exactly (read the spec docs/plan/w40-spec.md section 2.2 for the rules, and the "Rules for every builder" part of the plan). Branch feat/w40-self in E:/coding/reins-wt-w40. Sonnet medium, one session.

Inputs:
- `W40_SPIKE_MSGS=E:/bench/w40-owner-msgs.jsonl`: 6309 owner messages from 459 real Hermes chats (desktop, Discord, CLI), redacted. `src` is `hermes:<session id>`, so it names one chat: group by `src` for "share of chats due". 5837 have a non-empty `prevAgentTail`.
- No `reins.db` copy this time (`REINS_SPIKE_DB` unset). Say in the report that C4 and C6 are not measured.

Do Phase A only: write packages/server/test/w40-spike.test.ts, run it with `W40_SPIKE_MSGS` set (`CI=1 node node_modules/vitest/vitest.mjs run packages/server/test/w40-spike.test.ts --pool=forks --maxWorkers=1`), and write docs/plan/w40-report-T1.md with the counts and the full list of refs to label (fired refs with pattern ids, plus the seeded 200 unfired sample). Also make the test accept `W40_SPIKE_LABELS` for Phase B scoring, so the lead can re-run it after labelling; test Phase B's math on a tiny made-up labels set inside the test (no real text).

Hard rules: never print, log or write any message text or prevAgentTail, only counts, pattern ids and refs (`msgs:<line>`). Do not open any home folder, `.env`, auth or token file. Do not commit. Do not touch any other file.
