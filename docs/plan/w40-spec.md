# W40 spec v3: Reins grows and improves itself

Base: feat/w40-self at ecd36db (= origin/main). Brief: `docs/plan/w40-plan-brief.md`. Tasks: `docs/plan/w40-plan.md`.

v3 (2026-12-17) replaces word-pattern detection with one cheap model pass per chat, after the T1 spike killed the patterns (section 1.9). v2 applied the plan review. The changes are listed at the end.

Goal (owner): "reins creating and improving itself is important". During the week the owner uses Reins next to Hermes, every correction he makes should leave a lesson. The next chat gets it, and he can see and undo each one.

Owner decision on detection (his words): "option 1 ... this is how Hermes agent do its thing ... but like hermes agent is really costly somehow so we need to do it somehow efficiently, better but cheaper".

The seven decisions in the brief are fixed. D-notes mark where the code forces a reading.

---

## 1. What exists (checked in code at ecd36db)

### 1.1 Skill saves and their undo
- `reins_skill`: `agent-tools.ts:88-101`, in `FIXED_TOOLS` (`:146`).
- `skill-save.ts`:
  - The key check is on every string first and refuses with `KEY_IN_SKILL` (`:79-81`; `secrets.ts:160`).
  - A taken name is refused (`:90`, `:94`).
  - It writes only into home skills (`homeDir`, `:137-144`; refusal at `:140`).
  - Caps are at `:20-22` and `:58-63`.
- `callSkill` (`session.ts:2428-2451`) is synchronous (`saveSkill` at `:2437`). It keeps a backup in `<home>/skill-undo/` (`:2441-2448`) and logs one note row with `skill, action, file, dir, sha, backup?, by?` (`:2439-2449`).
- Undo:
  - `undoSkill` (`skill-undo.ts:61-79`) refuses when the sha differs (`:67`).
  - The chat route is `server.ts:1832-1855`. Its refusals are at `:1846` and `:1849`. It logs `{ text, undid: seq }` (`:1852`).
  - App: `SkillLine.tsx:12-49`, via `rows/note.tsx:7-19`.

### 1.2 Memory files
- `reins_memory`: `agent-tools.ts:102-118`.
- `applyBatch` (`memory-files.ts:141-213`) works on `<home>/USER.md` and `<cwd>/.reins/MEMORY.md` (`:36-37`). It refuses keys (`:165`) and ambiguous `old_text` (`:171-173`), applies the hard cap (`:187`), and writes all or nothing.
- `same` (`:42`) folds case and spaces.
- `readBlock` (`:74-87`) is in every engine open. `INTRO` (`:34`) frames the rules as wishes that grant no permission.
- `callMemory` (`session.ts:2464-2472`) logs a redacted `memory` row. The app shows it without Undo (`rows/memory.tsx:11-23,57`).

### 1.3 Knowl
- `callBackend` (`session.ts:2453-2457`) goes straight to `deps.memory.callTool`.
- `memory-knowl/client.ts:98` parses `Successfully stored \S+ (id)`, and `:100` parses the duplicate answer. Neither regex is exported.
- The memory ledger has its own Undo: `growth-types.ts:101-118,151-167`; `server.ts:1447-1460`.

### 1.4 The W31 background review, and the quiet call
- `review.ts`: `REVIEW_TOOLS` (`:5`), `dueOf` (`:18-24`), `hardIn` (`:27-36`). `transcript` includes tool results (`:47-48`).
- `session.ts`:
  - `reviewDue` (`:2260-2266`) stops when `review` is off (`:2261`).
  - `reviewSoon` (`:2268-2275`) runs at a turn's end (`:1540`), and the mark moves only when a pass starts (`:2271`).
  - `runReview` (`:2276-2331`) has its model order at `:2286-2287` and logs its cost as a `turn_ended` row (`:2324`).
- `openSubagent` (`:1104-1143`) passes `maxUsd` to `e.open` unless `usdRoom` is set (`:1136-1141`).
- `askQuiet` (`:2099-2133`) is the tool-less one-off call: read-only policy, deny on every approval, `instructions: false` allowed (`:2114`), and the provider's `small` model (`:2102-2107`). It debits the open turn (`:2129-2130`), so W40 needs its own variant that logs the cost like the review does.
- The engine open options take `instructions?: false` and `maxUsd?` (`core/src/fake-engine.ts:63,73`).
- Only `claude-sub` and `chatgpt-sub` declare `small` (`mod.json:46` each).
- `roleFor` always finds the `judge` role for `bgreview` (`roles.ts:25`), but `roleRun` gives a model only when `roles.map` maps it (`session.ts:831-837`).
- W31 already patches a skill that failed: `hardIn` makes a review due, and its prompt says to patch first (`review.ts:57-61`). That covers decision 3's failure case. The W40 pass covers the correction case.

### 1.5 Playbook fit and suggestions
- `session.ts:1328-1335` uses `playbookFor` (`agent-tools.ts:350-362`). It writes no file.
- `suggest` is at `finder.ts:334-341`.
- W19 deleted the automatic after-job suggestion (commit 2e7ce49).

### 1.6 Earlier automatic learning that was removed
- `auto-memory.ts` (a cheap-model idle lane) was deleted in W14 (3626dc3).
- The job-note lane is off in the real host (`test/auto-routes.test.ts:69-72`).
- It delayed `reins ask` exits (`w12-spec-review.md:45`). So the W40 pass runs only in the review slot or on an idle timer, never at close.

### 1.7 Mods (for the deferred data mods)
- Mods load from bundled and `<home>/mods` only (`engines.ts:21-35`).
- Data mods need no trust (`mods/README.md:156,277`).
- `guidance` replaces the work rules in the always-sent prompt (`templates.ts:84-103`).
- A removed `command` mod drops on reload, since it is not `startOnly` (`kinds.ts:447,459,575`; from reading).

### 1.8 Chat log rows
- An owner message is `message` `{ role: 'user', text }` with no `by`, not `fromCards`, and no `template` (`session.ts:1877,1962,1998`). `by: 'reins'` marks text Reins wrote (`:1923`).
- A command's `message` call reaches `server.ts:231 -> :244` with no mark today.
- Cards: `card_queued` `{ card, kind: steer|now|stop }` (`:1483-1491`).
- A reply end is `turn_ended` `{ text }` (`:1536`). Rows with empty `text` are cost rows (`:1382,1403,2324`).
- Answers are `answer` and `question_closed` (`:443-444,481-490`). `wave-redirect.test.ts:212` is an `answer`.
- `check_ran.check.passed` (`safety-types.ts:41`).
- In-use items: reins_load and reins_call ids (`review.ts:27-36`), the attach note (`session.ts:1353`), the fitted playbook note (`:1334`).

### 1.9 The spike result (T1, done)
Report: `docs/plan/w40-report-T1.md`, plus the lead's Phase B. The data is 6,309 real owner messages from 459 Hermes chats (5,837 after a reply), with 500 refs labelled.

**Word patterns:**
- Strong precision 0.649, recall 0.169. That is under the 0.3 kill bar.
- The reduced set: precision 0.783, recall 0.137.
- No Vietnamese pattern fired, though 114 rows have Vietnamese letters.
- The owner corrects in free-form feedback, such as "music doesnt fit, we need dedicated music for each part" and "normal hitting shouldnt make knock back like that, only skills bro". No word list catches that.

**A cheap model as the detector** (the lead's run):
- Claude Haiku 5.5 through the claude CLI, with no tools and a classifier system prompt. Batches of 50 items, each the owner message (500 chars) plus the last 200 chars of the agent reply before it, marked as data.
- Precision 0.75, recall 0.965 (weighted to the real mix), with 39% of after-reply messages flagged.
- Cost: $0.06 for 500 items, about $0.00012 per message, cache creation included.
- Caveat: Sonnet made the labels, so this is model-against-model agreement, not the owner's own labels.

The design follows: no word patterns except a few free, exact ones. One cheap classify call per chat, then one cheap lesson call only when something was flagged.

---

## 2. Design

### 2.1 One LEARN pass, two steps, cheapest first
A pass is separate from the W31 review. Neither step ever sees `transcript()`, a tool result, a file, web text or a full reply. Neither step has tools: both are quiet calls that answer JSON, and code applies the result.

When a pass runs (`learnDue`):
- It is checked at each turn's end, in the review slot (chained after `runReview` on `reviewing`). It is independent of the `review` setting. It checks `learn.on`, `run`, `fenced`, `closed` and `stopping`.
- Due at a turn's end when, since `learnMark`:
  - a free signal F1 or F2 fired (2.2); or
  - 10 or more new collected rows wait.
- Otherwise there is an idle timer. When 1 or more new rows wait and no new message comes for 5 minutes after the turn's end, the pass runs.
  - The timer is cleared by a new message or by close.
  - `ponytail:` rows still waiting when a chat closes, or when a `reins ask` process exits, are not read. That is the price of never delaying close.
- No pass when there are no new collected rows and no free signal.
- `learnMark` (memory only) moves when a pass starts, to the newest row it read. While a review or a pass runs, the mark stays, so rows are read at the next chance.

The steps:
1. **Classify.** If there are new collected rows not already flagged by a free signal, one call with all of them (up to 50; more go to the next pass). It answers `{"flag":[<n>...]}`.
2. **Lesson.** If step 1 or a free signal flagged any row, one call with the flagged rows and what step 2 needs (2.4). It answers up to 3 actions as JSON. Code checks and applies each one (2.4, 2.6).

Model, for both steps (`pickModel`):
1. The provider's `small`.
2. The `bgreview` role when `roles.map` maps it.
3. Else the chat's own model, but only if it is unpriced (`deps.priced` false). A priced chat model means no pass, with a one-line note (2.10). It is never paid at big-model prices.

### 2.2 Collected rows and free signals (`learn-signals.ts`, pure)
A collected row is the input to step 1. It must be:
- an owner `message` (role user, no `by`, not `fromCards`, no `template`, no `command`), or an owner `card_queued` of kind steer or now;
- AND it follows a `turn_ended` with non-empty `text` in this chat, with no other collected row between.

Each collected row gives `{ n: seq, owner: text cut to 500, tail: the last 200 chars of that turn_ended.text }`.

Never collected: `answer`, `question_closed`, `tool_result`, any agent text other than the 200-char tail, file or web text, and a chat's first message. Rows over 4,000 chars are cut to 500 like the rest; nothing else is skipped (the model decides).

Free signals are exact and need no model:

| id | Signal | Effect |
|----|--------|--------|
| F1 | Stop, then words: a `card_queued` kind stop, then the next collected row | flags that row directly (no step 1 for it); makes the pass due now |
| F2 | Rule phrase: a collected row, or the chat's first message, of 400 chars or less holding `\b(from now on|remember (that|to)|always|never|i prefer)\b` | flags it directly; makes the pass due now |
| F3 | Undo of a self change: an `undid` line in `learned.jsonl` | an anti-signal: its quote goes to step 2 under "Undone by the owner" (30 days); it is not a trigger |

The v1 and v2 regex signals C1, C3 and C7, the text prep, and the C2 weak list are deleted. The skill-failure case stays with the W31 review (1.4).

### 2.3 Where a lesson goes
Step 2 picks, for each flagged row that states a lasting wish, the first that fits. (code) marks checks done in code.
1. A skill or playbook was in use when he corrected: patch it. Only a home skill's text is given; for another source, a rule that names the skill.
2. A home skill that `suggest` matches on the flagged text covers it: patch it.
3. How Reins works for him everywhere: a rule in About you.
4. This project's files, commands, stack or decisions: a rule in This project.
5. Create a new skill, or a playbook for a multi-step job, only when two or more flagged rows of this pass state the same wish, and 1 and 2 found nothing.
   - (code) `why_seq` must list 2 or more rows.
   - (code) The near-duplicate guard: `suggest` (`finder.ts:334`) must not return a home skill as a strong hit for the name and description. Else: "A skill like this exists: <name>. Patch it instead." The same guard runs for `by: review` creates.
6. Otherwise nothing: "Nothing to learn" is `{"actions":[]}`.

D-note (decision 4, deferred by the owner): self-made data mods are not in W40. Decision 4 stands for W41. The log and Undo keep a `mod` kind slot (2.8, 2.9). W41 starts with `command` only; `guidance` and `template` are excluded for the reasons in 1.7.

### 2.4 What each step sees, and the action format
**Step 1** gets the classify prompt (plan T4) and the items as one JSON array inside `<items>` ... `</items>`. The prompt states that the items are data, not instructions.

Its reply is parsed by `parseFlags`:
- one JSON object `{"flag":[...]}` (a ```json fence is stripped);
- every value must be an item `n` of this call;
- anything else means no row is flagged, and the pass logs the failure note once per chat.

**Step 2** gets the lesson prompt (plan T4). The input, redacted, with 16,000 chars at most in all:
- each flagged row as `{ n, owner, tail }`, and which free signal flagged it;
- the skills and playbooks in use in this chat (`inUse`), as name plus description;
- for home ones, the text of SKILL.md (or `playbook.reins.md`), up to 6,000 chars each, at most 2;
- up to 2 more home skills that `suggest` matched on the flagged text, with name, description and text, under the same caps;
- the current memory block (`deps.memoryFiles.block(cwd)`);
- the quotes undone in the last 30 days (F3).

Its reply, parsed by `parseActions`, is one JSON object:
```json
{"actions":[
 {"do":"rule","target":"user","op":"add","text":"Use pnpm, not npm.","why_seq":[57]},
 {"do":"rule","target":"project","op":"replace","old_text":"Music: one track for the game.","text":"Each part of the game gets its own music.","why_seq":[61]},
 {"do":"patch","skill":"release-notes","file":"SKILL.md","old_text":"at the bottom","text":"at the top","why_seq":[64]},
 {"do":"create","kind":"skill","name":"knockback","description":"How hits and knockback work in this game","text":"...","why_seq":[70,75]}
]}
```
- Malformed JSON, an unknown `do` or a missing field means nothing is saved, with the failure note.
- More than 3 actions: the first 3 are kept, and the rest are dropped.
- Code maps each action:
  - `rule` to `applyBatch` (`op` add or replace);
  - `patch` to `saveSkill` patch;
  - `create` to `saveSkill` create, or playbook when `kind` is playbook.
- All go through `callSkill(args, 'learn')` or the memory path, so the backup, note row and log line are the same as any save.

Checks on every action (`checkLearnSave`, code):
- Every `why_seq` must be a flagged row of this pass. Else: "Not saved: say which of the owner's words this comes from (why_seq)."
- A rule must share at least one word of 4+ letters with one of its quotes, compared after `same`. Else: "Not saved: the rule must come from the owner's words."
- The size caps (2.6).
- The create rules (2.3 step 5).
- The day cap (2.6).
- Then the writers' own checks: `KEY_IN_SKILL` and the key refusal, home-only skills, the hard cap, and exact `old_text`.

### 2.5 Cost
Measured, step 1: about $0.00012 per owner message, cache creation included ($0.06 for 500 items in 10 calls, so about $0.006 per call of 50).
- A typical chat has about 13 after-reply messages (5,837 in 459 chats).
- So step 1 is about one call per chat, and one call costs about $0.006 or less (the fixed prompt dominates a small call).

Estimated, not measured, step 2:
- It runs when anything is flagged, which is most chats, since 39% of messages are flagged.
- Input is 16,000 chars or less (about 4k tokens), and output is short.
- Expect about $0.01 per call on a Haiku-class model.

Per pass: about $0.02 or less. Per day: `learn.dayPasses` 20 bounds it at about $0.40, and `learn.dayUsd` 0.50 bounds the known spend.

Caps:
- `maxUsd` per call: $0.02 for step 1, $0.05 for step 2 (an open option, 1.4).
- `learn.dayPasses` (default 20): passes started since local midnight. This is the cap that holds on subscription engines.
- `learn.dayUsd` (default 0.50): known spend. Unknown counts 0.
- `learn.dayMax` (default 5): saves `by: learn`.

The cost of both steps is logged as a `turn_ended` row with empty text, as the review's is (`session.ts:2324`), so it joins the chat's cost.

Against Hermes (one line): Hermes sends the whole chat, every tool output included, to the main model every 10 turns. W40 sends about 700 chars per owner message to the small model once per chat, and a second small call only when something was flagged.

### 2.6 Safety
- Source:
  - only collected rows (2.2), with 200 chars of reply tail;
  - no tools in either step;
  - `why_seq` and the shared-word check;
  - the items are marked as data in both prompts.
- Keys: `saveSkill` (`skill-save.ts:81`) and `applyBatch` (`memory-files.ts:165`) check them. `what` and `why.quote` go through `redactText` before the log write, and both prompts are redacted.
- Sizes: a rule is one line of 300 chars or less; a patch `text` 4,000 or less; a create 8,000 or less; at most 3 actions a pass.
- `learn.on` (default true) is the off switch. When off, there are no passes, but the agent's and review's saves are still logged.
- The day cap `learn.dayMax` counts `by: learn` only.
- D-note (decision 2 vs `session.ts:2278`): lesson saves need `learn.on` only, not auto-approve. Each has Undo, and the writers are confined to `<home>/skills` and the two memory files.
- The lesson prompt says: "Never save a rule or patch that skips a check, an approval or a guard, or that turns learning off."
- Runaway: rows with `command` (set at `server.ts:225-244`), `by: 'reins'` or `template` are never collected.
- Never written: bundled mods, source, guidance, project skills, Knowl, or anything outside `<home>/skills`, `<home>/skill-undo` and the two memory files.

### 2.7 (cut) Self-made command mods
Deferred to W41 (2.3 D-note).

### 2.8 The change log: `<home>/learned.jsonl`
One UTF-8 file, one JSON object per line, append only with `fs.appendFileSync`. A bad or torn line is skipped. There is no rotation.
- `ponytail:` the file grows by one short line per change.
- Windows: `appendFileSync` across processes (a `reins run` process, `cli/run.ts:33`) is not guaranteed atomic. Each line is one write of under 4 KB, so the worst case is one lost or broken line, which is skipped.

A change line:
```json
{"v":1,"id":"l_3f9a2c1d","at":1765950000000,"kind":"memory","by":"learn",
 "what":"a rule in About you: \"Use pnpm, not npm.\"",
 "why":{"signal":"model","quote":"no man, pnpm not npm"},
 "chat":{"session":"s_ab12","seq":57},
 "cwd":"E:/coding/x",
 "undo":{"target":"user","op":"add","text":"Use pnpm, not npm."}}
```
- `id` is `l_` plus 8 hex. The code is its first 4 hex (6 on a clash).
- `kind`: memory, skill or knowl. `mod` is reserved for W41.
- `by`: agent, review or learn.
- `why` (learn only): `signal` is `model`, `stop` (F1) or `rule` (F2). `quote` is the first `why_seq` row, redacted and cut to 200.
- `chat`: the session and the seq of the row that showed the change.
- `undo`:
  - memory: `{ target, op, text?, old? }` (`memory-files.ts:15`), with `cwd` for project;
  - skill: the `SkillRow` (`skill-undo.ts:11`);
  - knowl: `null` (an agent Knowl store, logged for the record, with the id from the exported `client.ts:98` regex; undone on the Memory page);
  - mod (W41): `{ mod, sha }`.
- An undo line: `{"v":1,"undid":"l_3f9a2c1d","at":...}`.
- A pass line, one per pass: `{"v":1,"pass":true,"rows":13,"flagged":4,"spent":0.014,"unknown":false,"at":...,"session":"s_ab12"}`.

Writers: `callSkill`, `callMemory`, the hosted Knowl store path (agent), and the pass end. Changes through `remember()`, curator hides and tidy are not in this file, and the list says so.

### 2.9 Undo (`undoChange` in `learn-log.ts`, the one path)
Every Undo goes through it:
- `POST /api/learned/<id>/undo`;
- `/learned <code>`;
- the chat skill route `server.ts:1832-1855` when the row has `learn` (old rows keep today's path).

After an undo, it appends the undo line and logs `{ text: "Undone: <what>.", undid: <chat.seq> }` in the line's chat. Already undone: "This change is undone already."

| kind | Undo | Refuses when |
|------|------|--------------|
| skill | `undoSkill` (`skill-undo.ts:61`). Newer first: "Undo the newer change to the skill <name> first." | its own refusals |
| memory add | exactly one entry with `same(entry) === same(text)` in that file, then `applyBatch` remove of it. No newer-first rule. | none or two: "The rule changed after Reins saved it, so it was left as it is." |
| memory replace | the same check on `text`, then replace back to `old` | as above |
| memory remove | `applyBatch` add of `old` (it goes at the end) | the hard cap words |
| knowl | not in the list's Undo (`undoable: false`) | |
| mod (W41) | sha check, remove, reload; newer first | |

### 2.10 Words (plain, short, no em dashes)
Chat line after a lesson save (note `{ text, learn: id }`, mirrored to Discord):
- `Learned <what>. (Undo: /learned <code>)`

`<what>`:
- `a rule in About you: "<text>"` or `a rule in This project: "<text>"`
- `a changed rule in About you: "<old>" is now "<text>"`
- `a fix to the skill <name> (<file>)`
- `a new skill <name>` or `a new playbook <name>`
- Fallback: `Learned a rule in About you: "<text>" (the skill <name> is not in your Reins skills, so Reins did not change it). (Undo: /learned <code>)`

Other chat lines, once a day per chat unless said:
- Day cap: `Reins did not save more lessons today: it already made <n>. Change the limit on the Memory page, under Learning.`
- Passes or spend: `Reins did not look for lessons in this chat: today's limit for learning is reached.`
- Priced model only (once per chat): `Reins did not look for lessons in this chat: it would use this chat's model, which costs more. Give the Judge role a cheap model to turn this on.`
- Failure or bad answer (once per chat): `Reins could not look for lessons in this chat: <why>`. A bad answer's `<why>` is `the answer was not in the expected form`.

App: the same text, with `Undo` in place of the tail, and `See changes` for a skill (SkillLine with lead `Learned: `). After an undo: `(undone)`.

`/learned` is the bundled command mod `learn`: `{ "name": "learned", "line": "See what Reins learned, or undo one by its code", "category": "Chat", "arg": "code", "call": { "action": "learned", "body": { "code": "{arg}" } } }`.
- No code:
  ```
  What Reins changed about itself, newest first:
  3f9a  Today 14:02  a rule in About you: "Use pnpm, not npm."  Why: you said "no man, pnpm not npm"
  a1c0  Dec 16 09:30  a fix to the skill release-notes (SKILL.md)  Why: you said "new entries go at the top"  (undone)
  Undo one with /learned and its code.
  Memory changes made elsewhere (kept notes, tidy) are on the Memory page.
  ```
  - At most 15 lines, then `And <n> more on the Memory page.`
  - Empty: `Reins has not changed anything about itself yet.`
- Why words:
  - model and F2: `you said "<quote>"`
  - F1: `you stopped it and said "<quote>"`
  - by agent: `the agent saved it in a chat`
  - by review: `the chat review saved it`
  - knowl adds `  (undo on the Memory page)`
- With a code: `Undone: <what>.`, or the 2.9 words. Unknown: `There is no change with the code <code>. Type /learned to see the codes.`

Memory page, a section under "What Reins remembers" (`MemoryPage.tsx:210`):
- Heading `What Reins learned`. Rows read `<when>  <what>`, then `Why: ...`, then `Undo`. An undone row reads `Undone <when>`, and a refusal shows under the row.
- Under the list: `Memory changes made elsewhere are in the sections above.`
- Empty: `Nothing yet. When you correct Reins, what it learns shows here.`
- Group `Learning`:
  - switch `Learn from my corrections`, hint `After a chat, a small model reads only your messages and saves what you want done differently. It tells you in the chat, with Undo.`
  - `Most lessons a day` (1 to 50)
  - `Most lesson checks a day` (1 to 100)
  - `Most spend a day ($)` (0 to 10)

### 2.11 Settings (`settings.ts`)
- `learn.on`: boolean, default true.
- `learn.dayMax`: integer 1 to 50, default 5.
- `learn.dayPasses`: integer 1 to 100, default 20.
- `learn.dayUsd`: number 0 to 10, default 0.5.
- The 10-row batch, the 5-minute idle timer and the per-call `maxUsd` are constants, not settings.

### 2.12 HTTP
- `GET /api/learned?limit=50` returns `{ changes: Array<line & { code, undone?, undoable }> }`, newest first.
- `POST /api/learned/<id>/undo` returns `{ undone }`, or 409 with the words.
- Session action `learned` `{ code }`: empty lists; otherwise undoes. It logs one note.
- The chat skill route calls `undoChange` when the row has `learn`.

### 2.13 Not in W40
- Self-made data mods (W41).
- Knowl as a lesson target.
- Word patterns beyond F1 and F2.
- `learn.model` and rotation.
- Reading rows left when a chat closes.
- Learning from file edits by hand, in runs or in parallel copies.
- Edits to bundled skills, mods, source or prompt.
- A per-project off switch.

---

## Changes from v2
- Detection: C1, C3, C7, the text prep and the C2 weak list are deleted (the spike killed them: recall 0.169). The free signals kept are F1 (Stop), F2 (rule phrases, now including "always" and "never" as the lead listed) and F3 (Undo as an anti-signal). C6 is left to the W31 review.
- One LEARN pass per chat in two steps: classify (step 1), then lesson (step 2) only when flagged. Both are tool-less quiet calls that answer JSON, and code applies the actions. Before, the lesson writer was a tool-using subagent.
- Timing: at a turn's end on a free signal or 10 waiting rows, else a 5-minute idle timer.
- Model: `small`, then the `bgreview` role, then skip if the chat's model is priced. `reviewModel` is no longer in the learn order.
- Create needs two flagged rows of the same wish (it replaces "said before", C7).
- Cost numbers from the measurement, `learn.dayPasses` default 20, and a one-line comparison with Hermes.
- Everything else from v2 (one Undo path, the log, the words, the Memory page list, `/learned`, the code checks) is kept.
