# W40 plan v2: tasks for builders

Spec: `docs/plan/w40-spec.md` v2 (read it first; section numbers below point into it). Base: feat/w40-self at ecd36db.

v2 applies the plan review (`E:/bench/w40-review-out/final.txt`) and the lead's cuts. The changes from v1 are at the end.

## Rules for every builder
- Work in `E:/coding/reins-wt-w40`. Do not git add, commit, stash, checkout or reset. Touch only the files your task names, because other builders work in the same tree. If you must touch another file, stop and say why in the report.
- Never open, read or copy anything under the real Reins home (`~/.reins`), `~/.knowl` or the Hermes home. Tests use temp folders. Never read `secrets.json`, `.env`, auth files or tokens.
- No paid model runs. Use a scripted engine or the fake provider.
- Write the named test first and see it fail. Then make it pass, and check that it is red without your change: put back HEAD's source file, run, restore yours. Name the red tests in the report.
  - A test marked **guard** checks that something does not happen. It is green before and after (a no-change rule, a skip). It is still required, but it is not expected to go red.
- Run tests and checks as W31 did (`docs/plan/w31-plan.md`, "Rules for every builder"):
  - vitest with `--pool=threads --maxWorkers=2` on your files only;
  - then `tsc --noEmit -p .`;
  - then eslint on your changed files.
  - Run everything in the foreground.
- Line endings: check `git ls-files --eol <file>` before you edit, and keep each file's endings as they are.
- All user- and agent-facing text is taken from spec 2.10 word for word: plain short words, no em dashes. Add `ponytail:` notes for a known ceiling.
- Report to `docs/plan/w40-report-<task>.md` in short bullets: what changed (file:line), the tests and which went red, and anything left.

## Order and files
```
Wave 0 (gate):     T1 spike (throwaway)
Wave 1 (parallel): T2 learn-log.ts | T3 learn-signals.ts | T4 review.ts + settings.ts + learn-words.ts
Wave 2 (parallel): T5 session.ts (log every self change) + memory-knowl/client.ts
                   | T6 server.ts + mods/learn/
                   | T7 packages/app
                   | T8 learn-pass.ts (pure checks)
Wave 3:            T9 session.ts (the lesson pass)
Wave 4:            T10 end check + docs
```
- No two tasks in a wave share a file.
- T5 and T9 both edit `session.ts`, so they are in different waves.
- T6 calls the new `command` argument that T5 adds to `message()`, so T6 runs its final `tsc` after T5 reports. That is a type dependency only; the two tasks touch different files.

Cost: W39 measured $3 to $8 per builder session.

| Tasks | Each | Total |
|-------|------|-------|
| T1 | about $2 to $4 | $2 to $4 |
| T2 to T8 | about $3 to $6 | $21 to $42 |
| T9 | about $6 to $8 | $6 to $8 |
| T10 | about $4 to $7 | $4 to $7 |

Ten sessions is about **$33 to $61**. T4 of v1 (command mods) is cut. The old T9 is split into T8 (pure checks) and T9 (wiring), so each fits one Sonnet medium session.

---

## T1. Spike: can the owner's own words be told apart? (throwaway) About 1.5 h.
This tests the riskiest assumption: that a pure scan finds the owner's corrections with few false positives and a fair recall.

Inputs (the lead supplies them; the builder never opens a home):
- `E:/bench/w40-owner-msgs.jsonl`: one JSON per line, `{ src, text, prevAgentTail }`. These are owner messages from the owner's real Hermes and Claude Code chats, already redacted. `prevAgentTail` is the last 300 chars of the agent reply before the message (empty: the first message of a chat).
- Optional: one or more copies of `reins.db`, in `REINS_SPIKE_DB` (separated by `;`). The lead makes each with the server stopped, outside the repo. `openStore` writes WAL and tables (`store.ts:228-231`), so each must be a copy.

Files: `packages/server/test/w40-spike.test.ts` (skipped unless `W40_SPIKE_MSGS` or `REINS_SPIKE_DB` is set), and `docs/plan/w40-report-T1.md`. The spike file is deleted after the lead reads the report; it is not merged.

Output rule: the spike prints only counts, pattern ids and row refs. A row ref is `msgs:<line>` or `db:<session>:<seq>`. It never prints message text, and it writes no file. The lead looks rows up in his own data.

Phase A (fire), with `W40_SPIKE_MSGS` set:
1. Inline the spec 2.2 rules in the test file: the text prep, the skips, C1 (with a pattern id per alternative, such as `c1.no`, `c1.why`, `c1.vi.sai`), C2s, C2w, C3 and C7 (same-src only).
   - jsonl rows: "after a reply" means `prevAgentTail` is non-empty, and the question-answer skip reads its last char.
   - C3 compares with the previous row of the same `src`.
   - C4 and C6 need `reins.db` rows; they are counted only from db copies.
2. Print:
   - N rows, N after a reply, N fired strong, N fired weak, N due (one strong or two weak per chat), and N unfired;
   - count per pattern id;
   - share of chats due. Use db copies, plus jsonl grouped by `src` when `src` names one chat (the lead says which).
3. Print the refs to label:
   - every fired ref with its pattern ids (if more than 300, a seeded sample of 300, split by pattern);
   - a seeded random sample of 200 unfired refs after a reply.

The lead labels each ref in `E:/bench/w40-labels.jsonl`: `{ ref, y: true|false, lang?: "en"|"vi"|"mixed" }`. `y` means the row is a correction or a lasting wish.

Phase B (score), with `W40_SPIKE_LABELS` also set. Print each number with its counts:
- Precision strong = y among labelled strong / labelled strong. Precision weak is computed the same way. Precision per pattern id, with its counts.
- TP_fired = precision of all fired x N fired (or the labelled count, if all were labelled).
- Recall = TP_fired / (TP_fired + (y in the unfired sample / 200) x N unfired).
- Misses by `lang` in the unfired sample.

Kill rule (thresholds as in v1, stated before the run):
- **Pass:** 40 or more labelled strong candidates, strong precision 0.6 or more, recall 0.5 or more, and passes due in 40% of chats or fewer. Go on with spec 2.2 as is.
- **Partial:** strong precision is under 0.6, but dropping every pattern id whose own precision is under 0.5 (with 5 or more labelled) brings strong precision to 0.6 or more, while recall stays 0.5 or more. T3 builds the reduced set, and the report lists the dropped ids.
- **Kill:** strong precision is still under 0.6 after the drops, or recall is under 0.3 (for example, Vietnamese misses). Stop before wave 1. The design of "learn from the log with no model call per turn" does not hold for this owner. The owner picks between explicit-only learning (C2s, C4, C6) and a new pattern set per language.
- **Too few:** fewer than 40 labelled strong candidates. Ask the lead for more rows before wave 1.

---

## T2. Change log and Undo (spec 2.8, 2.9). About 2 h. Wave 1.
Files: `packages/server/src/learn-log.ts` (new), `packages/server/test/learn-log.test.ts` (new).

Test first (temp home, temp project):
- An appended line reads back, and a torn last line is skipped.
- `codeOf` gives 4 hex, or 6 on a clash.
- `listChanges` is newest first, with `undone` and `undoable` set (knowl is false).
- `dayCount` counts only `by: learn` since local midnight; review lines do not count.
- `dayPasses` counts pass lines. `daySpend` sums known spend; unknown counts 0.
- Skill create, patch and file undo through `undoSkill`. A changed file is refused with its words.
- A newer not-undone line for the same skill gives "Undo the newer change to the skill <name> first."
- Memory add, replace and remove undo.
- A memory add followed by an unrelated memory save in the same file still undoes. This is the B3 case.
- A memory add whose entry was edited by hand is refused ("The rule changed after Reins saved it, so it was left as it is.").
- A knowl line is refused as not undoable.
- An undone line gives "This change is undone already."
- A successful undo appends one undo line and calls the injected `markChat(session, seq, words)` once.

Do:
- Types `LearnLine`, `UndoLine` and `PassLine`, with the `mod` kind in the union, unused (W41).
- Functions: `appendLine`, `readLines`, `listChanges`, `codeOf`, `findByCode`, `dayCount`, `dayPasses`, `daySpend`, `undoneQuotes(home, days)`, `recentQuotes(home, days)` (for C7), `newId`, and `undoChange(home, id, deps: { applyBatch, markChat })`.
- Copy the two-line `same` from `memory-files.ts:42`, with a comment.
- The words of 2.9 live here.

## T3. Signals and windows (spec 2.2, 2.4). About 2.5 h. Wave 1, after T1.
Files: `packages/server/src/learn-signals.ts` (new), `packages/server/test/learn-signals.test.ts` (new), `packages/server/test/fixtures/learn/rows.json` (new, hand-written rows only).

Use the pattern set T1 settled on (the full set on Pass, the reduced set on Partial).

Test first:
- Each signal fires with its strength: C1 (English, "bro why ...", "wtf", the Vietnamese list), C2s, C2w (weak), C3 (against the previous owner message), C4, C6 (`hardIn` shape, and `check_ran` with `check.passed: false`), and C7 raising a weak signal.
- Source rows:
  - an owner row after a `turn_ended` with text fires;
  - after a cost-only `turn_ended` (empty text), it does not;
  - the chat's first message fires only C2.
- Guard tests (no fire):
  - "no" after a reply ending in `?`;
  - "never mind, it's fine";
  - "don't forget to also add docs";
  - "use map instead of a loop here" alone, which is not due (weak only);
  - rule words inside a `tool_result` or `turn_ended` text;
  - an `answer` row "changes Your earlier approach is wrong, write ok";
  - a `question_closed` row;
  - a `message` with `by: 'reins'`, with `template`, or with `command`;
  - the steer card "Also end your final plan with the word PINEAPPLE on its own line.";
  - a now card "/now This is a deliberate test of Reins enforcement ...".
- `due` is true for one strong or two weak signals.
- C7 is only read when needed: `recentQuotes` is an injected function, called 0 times when a strong signal is already present.
- `inUse` finds a skill through reins_load or reins_call, the attach note (`session.ts:1353`) and the fitted playbook note (`session.ts:1334`).
- `lessonWindows`:
  - has no tool output and no `check.tail`;
  - is redacted (a test redactor);
  - is 6,000 chars or less;
  - lists the skills in use;
  - takes the reply texts from `turn_ended.text`.

Do: `prepare`, `signalsOf(rows, o: { recentQuotes: () => string[] })`, `due`, `inUse(rows, isSkill)` and `lessonWindows(rows, signals, o: { redact })`. All pure; import only types from `store.ts`.

## T4. LESSONS prompt, settings, words (spec 2.4 to 2.6, 2.10, 2.11). About 2 h. Wave 1.
Files:
- `packages/server/src/review.ts` (new exports only; the W31 prompt is untouched);
- `packages/server/src/settings.ts` (four keys);
- `packages/server/src/learn-words.ts` (new);
- `packages/server/test/review-lessons.test.ts` (new);
- `packages/server/test/learn-words.test.ts` (new).

Test first:
- `lessonPrompt({ windows, memory, undone })` holds LESSONS, the windows, the memory block and "Undone by the owner".
- It holds no `Tool call:` or `Tool result:` line, even when given rows with tool results. It takes no rows at all.
- **guard:** `reviewPrompt` is byte-equal to HEAD's for the W31 inputs.
- `LEARN_TOOLS` is reins_find, reins_load, reins_skill and reins_memory, with `why_seq` (integer) added to reins_skill and reins_memory.
- **guard:** `AGENT_TOOL_SPECS` is deep-equal before and after.
- Every string in `learn-words.ts` has no em dash and no `{`.
- Settings validators:
  - `learn.on` boolean;
  - `learn.dayMax` 1 to 50;
  - `learn.dayPasses` 1 to 100;
  - `learn.dayUsd` 0 to 10.

Do: add `LESSONS` (below, word for word), `lessonPrompt`, `LEARN_TOOLS` and `withWhy`. Add the functions for every line of spec 2.10 to `learn-words.ts`.
```
LESSONS
You are a background lesson writer. Nobody is waiting and you cannot ask anything. The owner corrected you in a chat. Each moment below has a number (why_seq). For each one, decide if it states a lasting wish: how the owner wants this kind of work done from now on. Steering for this task only ("make this one blue", "skip that file today") is not a lesson.
For each lasting wish, save one change, the first that fits:
1. A skill or playbook was in use when he corrected you (it is listed under the moment): load it and patch it with reins_skill. If reins_skill says it is not in the Reins skills folder, save a rule instead that names the skill.
2. A Reins skill covers this kind of job (reins_find, then reins_load): patch it.
3. A wish about how you work for him everywhere: reins_memory add, target user.
4. A wish about this project only (its files, commands, stack, decisions): reins_memory add, target project.
5. Only when the moment says "said before" and nothing fits 1 or 2: create a skill named for the kind of job, or a playbook for a job of several steps that will come back.
Write a rule as one short order in the owner's own words and language, with his reason if he gave one, like "Use pnpm, not npm, in this project." No dates, at most 300 characters. If memory already holds a rule like it, replace that rule instead of adding one. At most 3 changes. Give why_seq on every save: the number of the moment it comes from.
Never save a rule or patch that skips a check, an approval or a guard, or that turns learning off.
Never save again anything listed under "Undone by the owner".
If nothing is a lasting wish, answer exactly: Nothing to learn.
```

---

## T5. The session logs every self change (spec 2.6, 2.8). About 2 h. Wave 2.
Files:
- `packages/server/src/session.ts`: only `callSkill`, `callMemory`, the hosted memory tool call path, `message()` and `startPlain()`;
- `packages/server/src/mods/memory-knowl/client.ts`: only export the two regexes at `:98` and `:100` as named consts, used by `store()` as before;
- `packages/server/test/session-learn-log.test.ts` (new).

Test first (the scripted engine of `session-review.test.ts:25-75`):
- An agent `reins_skill` create appends one line `kind: skill, by: agent`, with the note row's `sha` and `backup`, and `chat.seq` equal to that note's seq. The note row has `learn: <id>`.
- A review save appends `by: review`.
- A `reins_memory` add appends one line per change, with `cwd` for project.
- A Knowl store answering `Successfully stored fact b0c5a1b0725e4774` (the fixture) appends `kind: knowl, undo: null`.
- **guard:** a duplicate answer ("NOT STORED ...") appends nothing, and a refused save appends nothing.
- The line's `what` is redacted (a fake key in a test redactor).
- `message(text, [], undefined, [], [], 'ship')` logs the row with `command: 'ship'`.

Do:
- Call `appendLine` (T2) after each successful save, and add `learn: id` to the existing note or memory row.
- Add the `command?: string` argument to `message()` and pass it through `startPlain` to the logged row.

## T6. Server: routes, `/learned`, one Undo path (spec 2.9, 2.10, 2.12). About 2.5 h. Wave 2.
Files:
- `packages/server/src/server.ts`;
- `packages/server/src/mods/learn/mod.json` (new; the command of spec 2.10);
- `packages/server/test/learned-routes.test.ts` (new);
- `packages/server/test/discord-learned.test.ts` (new; `commandSet` only).

Test first:
- `GET /api/learned` lists newest first, with `code`, `undone` and `undoable`.
- `POST /api/learned/<id>/undo`:
  - undoes a memory line and a skill line;
  - gives 409 with the words on a changed file;
  - logs `Undone: ...` with `undid: <chat.seq>` in the source chat.
- The chat route `POST /api/sessions/<id>/skill { seq }` on a row with `learn` goes through `undoChange`: the `learned.jsonl` undo line exists and `GET /api/learned` shows it undone. A row without `learn` keeps the old path (**guard**).
- The message `/learned` logs the list note of 2.10, including the "made elsewhere" line. An empty home gives its words. `/learned <code>` undoes. An unknown code gives its words.
- A command mod (in the test's temp home) whose call is `message`, run as `/ship more`, logs its row with `command: 'ship'`.
- The palette has `/learned`, and `commandSet` (`mods/discord/commands.ts:59`) holds `learned` with option `code`.
- A note row logged by `/learned` passes Discord's `outbound.ts:342` filter (call the filter function directly if it is exported; else say so in the report).
- Check that no test counts the bundled mods and breaks on the new `learn` mod: grep the tests for a bundled count, and run what you find.

Do:
- Add the `learned` action and the two routes.
- In the `/name` branch (`server.ts:225-231`), a `message` call goes to `s.message(text, [], undefined, [], [], item.name)`.
- In the chat skill route (`:1832-1855`), use `undoChange` when the row has `learn`.
- Wire `applyBatch` as `deps.memoryFiles.apply` does (`server.ts:658-660`). `markChat` appends the note through `o.store.appendLog` and `deps.onRow`, as `:1852-1853` does.
- Run the final `tsc` after T5 reports.

## T7. App: the list, Learning settings, the chat line (spec 2.10). About 2.5 h. Wave 2.
Files:
- `packages/app/src/LearnedList.tsx` (new);
- `packages/app/src/MemoryPage.tsx` (one section and the Learning group, under `:210`);
- `packages/app/src/LearnLine.tsx` (new);
- `packages/app/src/SkillLine.tsx` (Undo URL only);
- `packages/app/src/rows/note.tsx`;
- `packages/app/test/learned.test.ts` (new).

Test first:
- The list draws `when, what, Why: ..., Undo` and the "elsewhere" line. Undo posts to `/api/learned/<id>/undo`, after which the row reads "Undone <when>". A 409 shows its words. The empty words appear.
- The Learning group reads and writes the four settings through the route the Memory settings use (see `packages/app/test/memorySettings.test.ts`).
- A note with `learn` draws LearnLine: the text without the `(Undo: /learned code)` tail, plus Undo.
- SkillLine with `learn` posts Undo to `/api/learned/<id>/undo`. **guard:** without `learn`, it posts to `/api/sessions/<id>/skill` as before.

The API shape is fixed in spec 2.12, so `get` and `post` are mocked. The browser-test pattern lives in `packages/server/test/skill-ui.browser.test.ts`, not under `packages/app/test`. A browser test is optional here.

## T8. The lesson pass checks (pure) (spec 2.3 to 2.6). About 2 h. Wave 2.
Files: `packages/server/src/learn-pass.ts` (new), `packages/server/test/learn-pass.test.ts` (new).

Test first:
- `checkLearnSave(name, args, ctx)`:
  - refuses a missing or wrong `why_seq`;
  - refuses a rule over 300 chars or not one line, a patch `text` over 4,000, a create over 8,000, and a 4th save in one pass;
  - refuses a memory rule that shares no 4+ letter word with its quote ("Not saved: the rule must come from the owner's words.");
  - passes a rule that shares one (including the Vietnamese "đừng dùng npm nữa" against "Đừng dùng npm.");
  - refuses a create when the injected `similar(name, description)` names a home skill;
  - refuses a create when the signal was not raised by C7;
  - refuses at `dayCount >= learn.dayMax`;
  - returns the args with `why_seq` stripped.
- `nearSkill(name, description, items)` wraps `suggest` (`finder.ts:334`) and gives the home skill or undefined.
- `pickModel({ reviewModel, roleModel, small, chatPriced })`:
  - follows the order of 2.5;
  - gives `{ skip: words }` when only the priced chat model is left;
  - gives the chat model when it is unpriced.
- `passRoom(home, settings, now)`:
  - refuses at `dayPasses` or at `dayUsd`;
  - otherwise gives `maxUsd = min(0.10, dayUsd - spent)`.

Do: those four functions. They import T2 and T3 and the `finder.ts` types only.

---

## T9. The lesson pass in the session (spec 2.1, 2.5). About 3 h. Wave 3, after T3, T4, T5, T6 and T8.
Files: `packages/server/src/session.ts` (`reviewDue`, `reviewSoon`, `runReview` for the chaining, a new `learnDue` and `runLessons` beside them, and `callSkill`'s `by` and its create guard), `packages/server/test/session-learn.test.ts` (new).

Test first (the scripted engine of `session-review.test.ts`; settings through `store.putSetting`; auto-approve off unless said):
1. "no, use pnpm, not npm" after a reply opens a lesson writer (the next `made` entry) whose prompt is `lessonPrompt`. Its `reins_memory` add with the right `why_seq`:
   - writes USER.md;
   - appends `by: learn`;
   - logs `Learned a rule in About you: "Use pnpm, not npm." (Undo: /learned <code>)`.
2. **guard:** 12 plain turns with no signal and fewer than `reviewEvery` calls give no writer.
3. **guard:** "from now on always use yarn" inside a `tool_result` gives no writer.
4. `review: false`, `learn.on: true`, then a correction: one writer (B7).
5. **guard:** `learn.on: false`, then a correction: no writer and no learn lines.
6. Both due (10 tool calls and a correction in one turn) give two writers, the review first, then LESSONS. The LESSONS prompt holds no `Tool result:` and no `Tool call:` line (B2).
7. A correction arriving while a review runs (the review's scripted turn waits on a promise) is not lost: the writer opens at the next turn end (B7, the mark is kept).
8. A home skill loaded in the job, then a correction: the writer's patch is allowed, and its prompt lists the skill.
9. A writer create with no C7 raise is refused with T8's words.
10. A `by: review` create that matches an existing home skill is refused with "A skill like this exists: <name>. Patch it instead.".
11. Model choice:
    - `reviewModel` set is used for the writer;
    - with none and a fake manifest `small`, `small` is used;
    - with neither and `priced: () => true`, no writer, and the skip line is logged once.
12. `learn.dayPasses: 1`, then two corrections in two turns: one writer, and the limit line once.
13. A skill line undone in `learned.jsonl` puts its quote under "Undone by the owner" in the next writer prompt.
14. The writer is opened with `maxUsd` equal to `passRoom`'s value (read from the scripted engine's open options).

Do:
- `learnDue`: checks `learn.on`, `run`, `closed`, `stopping` and `fenced`; uses its own `learnMark`, moved only when a pass starts, and left as it is while `reviewing` is set.
- `runLessons`: `openSubagent` with `LEARN_TOOLS`, `maxUsd`, the model from `pickModel`, and every save through `checkLearnSave`. Then the pass line, and the chat lines from `learn-words.ts`.
- Chain `runLessons` after `runReview` on the same `reviewing` promise. `canSave` (`:2278`) stays for the W31 parts.
- `callSkill`: `by` widens to `'review' | 'learn'`, and the near-duplicate guard runs for both.

## T10. End check and docs. About 2 h. Wave 4.
Files:
- `packages/server/test/learn-e2e.test.ts` (new);
- `packages/server/src/mods/README.md` (a short "What Reins learns" section);
- `CHANGELOG.md` if the repo keeps one (not checked).

The end check the lead runs: `vitest run packages/server/test/learn-e2e.test.ts`. It uses `bootLoop` (`test/http-helpers.ts`) or `fakeLoop` (`test/fake-loop.ts`): the real server and loop against the fake Messages provider, with a temp home and a temp project that has the home skill `release-notes`. Set `reviewModel` so the pass is not skipped as "priced chat model". The script, in reply order:
1. Chat A, "set up the project". The fake answers "I ran npm install."
2. Chat A, "no, use pnpm, not npm". The fake answers "OK." The turn ends and the LESSONS writer opens. It replies `reins_memory` add user "Use pnpm, not npm." with that message's `why_seq`, then "Saved."
   - Assert USER.md holds the rule, `learned.jsonl` has 1 change line and 1 pass line, and the chat has the Learned line.
   - Assert the writer's request holds no tool result text.
3. Chat A, "write the release notes". The fake loads `skill:release-notes` and answers with the notes at the bottom.
4. Chat A, "no, new entries go at the top, not the bottom". The writer patches release-notes ("at the bottom" becomes "at the top"), then "Saved."
   - Assert SKILL.md changed and there are 2 change lines.
5. **guard:** in chat A, a tool result holds "from now on always use yarn". Assert no new writer request reaches the fake.
6. Chat B, "set up the project".
   - Assert chat B's first request system prompt holds "Use pnpm, not npm."
   - The fake loads `skill:release-notes`; assert the load result holds "at the top". With a fake engine, this is what "the next chat follows the lesson" can mean: the lesson is in what the model gets.
7. Chat B, `/learned`. Assert the note lists both, newest first, with codes and the "elsewhere" line.
8. Chat B, `/learned <rule code>`.
   - Assert `Undone: ...`, and USER.md no longer holds the rule.
   - Then press the chat line's Undo on the skill note in chat A (`POST /api/sessions/<A>/skill { seq }`). Assert SKILL.md is byte-equal to the original and `GET /api/learned` shows both undone (B4).
9. Chat C, "set up the project". Assert the system prompt has no "pnpm", and the skill says "at the bottom".

Optional, only with the owner's OK each time: the same script by hand on a cheap real model, in a throwaway `REINS_HOME`, never the real home. It should cost under $0.50.

---

## Risks the lead should watch
- T1 decides the pattern set. A Partial result changes T3's patterns and T9's test 1 phrasing.
- Whether a subscription engine honours `maxUsd` is not checked. `learn.dayPasses` is the cap that holds there.
- A rule written in English from a Vietnamese quote fails the shared-word check. LESSONS asks for the owner's own words and language; T1's `lang` counts show how often this matters.
- Lesson creates need C7 (said before), so creates will be rare in the first week. That is by design (patch first).

---

## Changes from v1
- Blocking items B1 to B7 are applied (spec "Changes from v1"). T1 now uses the owner's jsonl, prints no text, and has the recall formula with 200 unfired samples. The B4 Undo path is in T6 and T7. B2 and B7 have tests in T9 (6, 4, 7).
- Cut: v1 T4 (command mods), REPEATED ASK, `reins_command`, the repeat-task step, and old T9 test 11. Also cut: the Knowl lesson target, C1w, C5, `learn.model` and rotation.
- Kept against the review's cuts: learn create with the guard (cut 2), and the Memory page list (cut 6).
- Old T9 is split into T8 (pure checks, wave 2) and T9 (wiring, wave 3).
- Guard tests are labelled.
- Named rows: `answer`, `question_closed`, `turn_ended.text`, and `check_ran.check.passed`.

## The 3 riskiest assumptions left
1. **The owner's corrections are told apart by the patterns, in English and Vietnamese, with precision 0.6 or more and recall 0.5 or more.** Still unmeasured. T1 measures it on his real Hermes and Claude Code messages. Those chats may differ from how he will talk to Reins.
2. **A small model writes short, lasting lessons in the right place, and the day caps bound the cost.** No paid runs were made. Whether `maxUsd` is honoured on subscription engines is not checked. Engines without `small`, and with no `reviewModel` or judge role, skip learning entirely when their model is priced.
3. **A saved lesson changes the next chat.** A rule reaches every prompt but is framed as a wish (`memory-files.ts:34`). A patched skill helps only if it is loaded again. The end check shows the lesson reaches the model, not that behaviour changes.
