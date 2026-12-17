# W40 v2: apply the plan review

Update docs/plan/w40-spec.md and docs/plan/w40-plan.md in place (branch feat/w40-self, base ecd36db). Write only those two files. No implementation, commits, pushes, paid runs, or reads of a real home, credentials, `.env`, secrets or tokens.

Inputs: the brief docs/plan/w40-plan-brief.md, the review E:/bench/w40-review-out/final.txt (read it fully), and the real code. Re-check every file:line you change.

Apply:
1. All 7 BLOCKING items with the exact fixes the review gives: (1) the source row is an owner row after a `turn_ended` with text, C3 compares with the previous owner message; (2) LESSONS is its own subagent that never sees `transcript()` or any tool result, plus the 4+ letter shared-word code check on `by: learn` memory rules; (3) memory Undo targets `same(text)` in that file, newer-first only for skills and mods; (4) one Undo path, the chat route calls `undoChange` when the row has `learn`, SkillLine uses `/api/learned/<id>/undo`; (5) the owner's voice: strip leading bro/bruh/dude/ok/hey, add why, wtf/ffs/fuck and a short Vietnamese list, skip short "no" answers to a question, skip never mind / no worries / nah it's fine, C2 bare words weak with the strong list the review gives; (6) the spike's recall formula with 200 unfired samples and counts behind every number; (7) `learnDue` independent of `review`, mark kept while a pass runs, the test the review names.
2. All non-blocking items: maxUsd per pass via openSubagent, skip the pass with a one-line note when the fallback is the chat's own priced model, `learn.dayPasses` (default 10), day cap counts `by: learn` only, no rotation (cut it), the safety sentence in LESSONS, mark command-expanded rows so they never fire signals, the Windows append note, the "changes made elsewhere" line in the list, the near-duplicate check for `by: review` creates too, C7 reads files only when a weak signal needs it, label guard tests as guard tests, name the exact row types for question and gate answers, reuse the Knowl id parse at memory-knowl/client.ts:98.
3. Cuts the lead decided:
   - TAKE cut 1: no self-made command mods in W40 (drop T4, REPEATED ASK, `reins_command`, repeat-task step, T9 test 11). Keep the change log and Undo shaped so a `mod` kind can be added in W41. Say this in the spec as deferred, owner's decision 4 still stands for W41.
   - REJECT cut 2: keep learn `create` of a new skill or playbook with the near-duplicate guard. The owner said "creating and improving itself" both matter.
   - TAKE cuts 3, 4 and 5 (no Knowl lesson target, drop C1w/C3/C5 unless the item 1 fix makes C3 cheap and useful, drop `learn.model` and rotation).
   - REJECT cut 6: keep the list as a section on the Memory page as well as `/learned`. The owner prefers seeing things in the app.
4. Spike data: the lead will supply E:/bench/w40-owner-msgs.jsonl (one JSON per line: `{src, text, prevAgentTail}` where prevAgentTail is the last 300 chars of the agent reply before it), owner messages from his real Hermes and Claude Code chats, already redacted. The spike reads that file plus `reins.db` copies if present, prints only counts and pattern ids, never message text. Write this into T1.
5. Split T9 so every task fits one Sonnet medium session ($3 to $8). Re-state waves so parallel tasks never touch the same file, and the cost estimate.

End by printing: what changed (short list), any review item you did not apply and why, and the 3 riskiest assumptions left. Plain short words, no em dashes.
