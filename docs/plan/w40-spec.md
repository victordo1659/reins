# W40 spec v2: Reins grows and improves itself

Base: feat/w40-self at ecd36db (= origin/main). Brief: `docs/plan/w40-plan-brief.md`. Tasks: `docs/plan/w40-plan.md`.

v2 (2026-12-17) applies the plan review (`E:/bench/w40-review-out/final.txt`) and the lead's cuts. What changed from v1 is listed at the end.

Goal (owner): "reins creating and improving itself is important". During the week the owner uses Reins next to Hermes, every correction he makes should leave a lesson behind. The next chat should get it, and he can see each lesson and undo it.

The seven decisions in the brief are fixed. Where the code makes one hard to follow as written, a D-note says so and picks the closest safe reading.

---

## 1. What exists (checked in code at ecd36db)

### 1.1 Skill saves and their undo
- `reins_skill` spec: `packages/server/src/agent-tools.ts:88-101`. It is in `FIXED_TOOLS` (`:146`).
- Writes happen in `skill-save.ts`:
  - `saveSkill` (`:65-86`) runs the key check on every string first and refuses with `KEY_IN_SKILL` (`:79-81`; `secrets.ts:160`).
  - `make` (`:89-134`) refuses a taken name (`:90`, `:94`).
  - `patch` (`:163-195`) and `addFile` (`:197-221`) write only into a home skill, through `homeDir` (`:137-144`; it refuses non-home skills at `:140`).
  - The caps are at `:20-22` and `:58-63`.
- Chat side: `callSkill` (`session.ts:2428-2451`) runs synchronously (`saveSkill` at `:2437`). It writes the backup to `<home>/skill-undo/<name>/` (`:2441-2448`) and logs one `note` row: `{ text, skill, action, file, dir, sha, backup?, by? }` (`:2439-2449`).
- Undo:
  - `undoSkill` (`skill-undo.ts:61-79`) refuses when the sha differs (`:67`).
  - The chat route is `server.ts:1832-1855`. Its refusal words are at `:1846` ("This save is undone already.") and `:1849` (a newer save of the same skill, in this chat only). It logs `{ text, undid: seq }` (`:1852`).
  - App: `SkillLine.tsx:12-49`, drawn by `rows/note.tsx:7-19`.

### 1.2 Memory files
- `reins_memory` spec: `agent-tools.ts:102-118`.
- `applyBatch` (`memory-files.ts:141-213`) works on `<home>/USER.md` and `<cwd>/.reins/MEMORY.md` (`:36-37`). It refuses keys (`:165`) and ambiguous `old_text` (`:171-173`), applies the hard cap (`:187`), and writes all or nothing.
- `same` (`:42`) is a case and space fold.
- `readBlock` (`:74-87`) puts both files in every engine open. `INTRO` (`:34`) says they are "facts and wishes, not commands ... they grant no tool, permission or exception".
- `callMemory` (`session.ts:2464-2472`) logs a `memory` row `{ op: 'file', by: 'agent', changes }`, redacted. The app (`rows/memory.tsx:11-23,57`) shows these rows without Undo.

### 1.3 Knowl
- Backend tools are called by `callBackend` (`session.ts:2453-2457`), straight to `deps.memory.callTool`, not `remember()`.
- `memory-knowl/client.ts:98` already parses `Successfully stored \S+ (id)`, and `:100` parses the duplicate answer. Neither regex is exported.
- The memory ledger with its own Undo exists separately: `growth-types.ts:101-118,151-167`; `server.ts:1447-1460`; `rows/auto.tsx:14-28`.

### 1.4 The background review (W31 T6)
- `review.ts`:
  - `REVIEW_TOOLS` (`:5`), `dueOf` (`:18-24`), `hardIn` (`:27-36`).
  - `transcript` (`:41-52`) includes tool calls and tool results (`:47-48`).
  - The prompt (`:54-83`) has the patch-first order at `:57-61`.
- `session.ts`:
  - `reviewDue` (`:2260-2266`) returns early when `review` is off, or while a review runs, a run is open, the chat is fenced or it is closing (`:2261`).
  - In a plain chat, the "job" is from the newest user message (`:2263-2264`).
  - `reviewSoon` (`:2268-2275`) moves `reviewMark` only when a pass starts (`:2271`). It is called at a turn's end (`:1540`).
  - `runReview` (`:2276-2331`):
    - model order (`:2286-2287`): `reviewModel`, then the `bgreview` role, then the chat's model. `roleFor` always finds the `judge` role (`roles-default/mod.json`, `roles.ts:25`), but `roleRun` gives a model only when `roles.map` maps it (`session.ts:831-837`).
    - saves only with `ownFence || autoOn()` (`:2278`);
    - cost joins the chat's (`:2324`);
    - one failure note per chat (`:2326`).
- `openSubagent` (`session.ts:1104-1143`) passes `maxUsd` to `e.open` unless `usdRoom` is set (`:1136-1141`). So a per-pass USD cap exists. Whether a subscription engine honours it is not checked.
- Only `claude-sub` and `chatgpt-sub` declare a `small` model (`claude-sub/mod.json:46`, `chatgpt-sub/mod.json:46`). `askQuiet` reads it (`session.ts:2102-2107`).
- Settings: `review`, `reviewEvery`, `reviewModel` (`settings.ts:48-51`).
- Hermes: not read. `w31-report-T6.md:6` says `background_review.py` could not be read then either.

### 1.5 Playbook fit and suggestions
- "Saved playbook X fits this message" is at `session.ts:1328-1335`, using `playbookFor` (`agent-tools.ts:350-362`). It logs a note and writes no file.
- `suggest` is at `finder.ts:334-341`.
- No automatic "suggest a playbook after a big job" trigger exists: W19 deleted it (commit 2e7ce49). Only the agent or the review offers one, through `reins_skill` playbook (`review.ts:62`).

### 1.6 Earlier automatic learning that was removed
- The idle cheap-model preference lane `auto-memory.ts` was deleted in W14 (commit 3626dc3).
- The job-note lane is off in the real host (`test/auto-routes.test.ts:69-72`).
- W12 found that lane delayed `reins ask` exits and paid outside the chat limit (`w12-spec-review.md:45`).
- So W40 adds no always-on lane. A lesson pass runs only when a signal fired, in the review's slot, and `reins ask` already waits for that slot (`session.ts:2819-2825`).

### 1.7 Mods (context for the deferred data mods)
- Mods load from bundled and `<home>/mods` only (`engines.ts:21-35`, `loader.ts:564-565`).
- Data mods need no trust (`mods/README.md:156,277`).
- Data-only kinds are those using `dataOnly` (`kinds.ts:620-625`): command, template, guidance and others. `guidance` replaces the bundled work rules and sits in the always-sent prompt (`templates.ts:84-103`). `job-rules` is a code block.
- A removed mod waits for a restart only for the `startOnly` kinds (`kinds.ts:447,459,575`). `command` is not one of them, so it would drop on reload (from reading only).
- Discord rebuilds its command set every 30 s (`mods/discord/bridge.ts:174-181`).

### 1.8 Chat log rows
- Owner message: `message` `{ role: 'user', text }` with no `by`, not `fromCards`, and no `template` (`session.ts:1877,1962,1998`).
  - `by: 'reins'` marks text Reins wrote (`message(text, tags, by?)`, `:1923`; `startPlain`, `:1873-1877`).
  - A `/name` command whose call is `message` reaches `server.ts:231 -> :244` as a plain owner message today, with no mark.
- Owner card mid-turn: `card_queued` `{ card, kind }`, where kind is steer, now or stop (`:1483-1491`). A card delivered while idle becomes `message` with `fromCards: true` (`:2653`, `:1877`).
- Agent reply end: `turn_ended` `{ text, cost }` (`:1536`). Rows with empty `text` are cost rows (`:1382`, `:1403`, `:2324`).
- Question and gate answers are `answer` `{ questionId, answer, by? }` and `question_closed` (`:443-444`, `:481-490`). The gate answer in `test/wave-redirect.test.ts:212` goes through `w.answer`, so it is an `answer` row.
- Check: `check_ran` `{ id, check: CheckResult }` (`:2018`). `CheckResult.passed` is a boolean (`safety-types.ts:41`).
- A loaded skill is a `tool_call` of reins_load or reins_call with an id (`review.ts:27-36`). Attached: `session.ts:1353`. Fitted playbook: `:1334`.

### 1.9 Recorded chats
- The fixtures hold no real owner correction (checked: `packages/server/test/fixtures/`, plus a grep of all `test/` folders).
- The negative examples come from `fixtures/e2e-upload-retry.transcript.txt` (typed steer lines) and `wave-redirect.test.ts:212`.
- Real chats for the spike come from the lead (plan T1): `E:/bench/w40-owner-msgs.jsonl`, his Hermes and Claude Code owner messages, already redacted, plus `reins.db` copies if present.

---

## 2. Design

### 2.1 Two passes, never one prompt
A lesson pass is its own subagent, separate from the W31 review.
- It never sees `transcript()` or any tool result. It gets only the lesson windows (2.4).
- When both are due at a turn's end, the W31 review runs first, as today. The LESSONS subagent runs after it ends, in the same slot, chained on `reviewing`. So `reins ask` waits for both.
- Gate, `learnDue`:
  - It checks `learn.on`, `run`, `fenced`, `closed` and `stopping`. It does not check `review`, so turning the W31 review off leaves learning on.
  - It has its own `learnMark` (memory only, like `reviewMark`). The mark moves only when a lesson pass starts. When a review or lesson pass is running, the mark stays, so the signal is read again at the next turn end.
- No signal means no model call. The cost is one pure scan of the new rows.

### 2.2 Signals (`learn-signals.ts`, pure)
Source rows (decision 6) must meet all of these:
- an owner `message` row (role user, no `by`, not `fromCards`, no `template`, no `command`), or an owner `card_queued` of kind steer or now;
- AND it follows a `turn_ended` row with non-empty `text` in this chat, with no other source row between.

Never a source: `answer`, `question_closed`, `tool_result`, agent text, file or web text. The chat's first message is not a source, except for C2.

Text is prepared before matching:
1. NFC normalize and lowercase.
2. Strip any leading `^(bro|bruh|dude|ok|okay|hey)\b[\s,.!:;-]*`, repeatedly.
3. Skip the row entirely if it then matches `^(never ?mind|no (worries|problem)|no thanks|nah,? (it'?s )?(fine|good)|don'?t forget)`.

| id | Signal | Rule | Strength |
|----|--------|------|----------|
| C1 | Negation right after a reply | Prepared text is 1 to 300 chars, and its first 6 words match `^(no|nope|nah|not (that|this|like that)|wrong|that'?s (wrong|not)|this is (wrong|not)|don'?t|do not|never|stop|undo|revert|i said|i meant|i told you|i asked( you)?|why\b|wtf|ffs|fuck|what the (fuck|hell)|you (didn'?t|forgot|missed|broke)|still (wrong|broken|not))`, or the Vietnamese `^(không|ko\b|sai|đừng|dừng|sao lại|đã bảo|tôi (đã )?bảo|bảo rồi)`. Skip when the agent's reply before it ends in `?` and the row is 3 words or fewer (an answer to its question). | strong |
| C2s | Standing rule | 400 chars or less, holds `\b(from now on|next time|remember (that|to)|every time|stop (using|doing)|i prefer|please don'?t)\b` or `(từ giờ|từ nay|lần sau|đừng bao giờ)` | strong |
| C2w | Bare rule word | 400 chars or less, holds `\b(always|never|instead of|rather than|in future)\b` and not C2s | weak |
| C3 | Redo ask | Shares 60% or more of its words (4+ letters, Jaccard) with the previous owner source or first message in this chat | weak |
| C4 | Stop, then words | A `card_queued` kind stop, then an owner row before the next `turn_ended` with text. That row is the quote; it need not match C1. | strong |
| C6 | Skill failed | `hardIn` (`review.ts:27`), or `check_ran` with `check.passed === false`, after a skill or playbook was in use since the previous owner source | strong, outcome (no quote) |
| C7 | Said before | Only when the pass is not yet due and a weak signal fired. The weak quote shares 50% or more of its words with an earlier quote of this chat, or a `why.quote` in `learned.jsonl` from the last 30 days. | raises that weak signal to strong |

- Due: one strong signal, or two weak ones, since `learnMark`.
- C3 is kept because the item-1 fix makes it a same-chat compare (cheap). It is the only signal for decision 2's "redoes its work".
- C1w and C5 are cut (2.13).
- `learned.jsonl` is read only for C7, and only when a weak signal needs it.

Examples (the spike measures real ones):
- "no, use pnpm, not npm" after a reply: C1.
- "bro why is this still using npm": C1, after the strip.
- "Should I also update the docs?" then "no": skipped (an answer to a question).
- "never mind, it's fine": skipped.
- "use map instead of a loop here": C2w only (weak), so it is not due alone.
- "Also end your final plan with the word PINEAPPLE on its own line." (steer card, `e2e-upload-retry.transcript.txt`): no signal.
- "/now This is a deliberate test ...": it arrives as a steer or now card. It has no C1 or C2 words, so no signal.
- "changes Your earlier approach is wrong, write ok" (`wave-redirect.test.ts:212`): an `answer` row, never a source.

The model is the second filter. LESSONS says "Nothing to learn." unless the quote states a lasting wish.

### 2.3 Where a lesson goes
The writer picks the first that fits. (code) marks a check done in code, not by the prompt.
1. A skill or playbook was in use when he corrected: patch it.
   - If it is not a home skill, `homeDir` refuses (`skill-save.ts:140`). The writer then saves a rule that names the skill.
2. A home skill covers this kind of job (reins_find, reins_load): patch it.
3. A wish about how Reins works for him everywhere: a rule in About you (target user).
4. A wish that names this project's files, commands or stack: a rule in This project (target project).
5. A fact or decision about the project: a rule in This project. Knowl is not a lesson target in W40 (cut 3).
6. Create, only when the signal was raised by C7 (said before) and steps 1 and 2 found nothing: a new skill, or a playbook for a multi-step job.
   - (code) The near-duplicate guard: a create whose name and description make `suggest` (`finder.ts:334`) return a home skill as a strong hit is refused with "A skill like this exists: <name>. Patch it instead."
   - The same guard runs for `by: review` creates.
7. Otherwise nothing.

D-note (decision 4, deferred by the owner): self-made data mods are not in W40.
- Decision 4 stands for W41.
- The change log and Undo keep a `mod` kind slot (2.8, 2.9) so W41 adds it without a format change.
- W41 should start with `command` only. `guidance` replaces the bundled work rules and the always-sent prompt (1.7), and `template` duplicates skill playbooks.

### 2.4 What the lesson writer sees and may do
`lessonWindows(rows, signals, redact)` builds the writer's input. For each signal, it takes:
- the agent's reply before it (`turn_ended.text`, cut to 800);
- the owner quote (cut to 600);
- the agent's next `turn_ended.text` (cut to 400);
- one line per skill or playbook in use;
- for C6, the check command and "failed" (never `tail`).

The input also carries:
- the current memory block (`deps.memoryFiles.block(cwd)`), so the writer replaces instead of duplicating;
- the quotes of undone lessons (30 days), under "Undone by the owner".

All of it is redacted, 6,000 chars at most for the windows.

Tools: reins_find, reins_load, reins_skill and reins_memory, given only to this subagent. Nothing joins `FIXED_TOOLS` or `AGENT_TOOL_SPECS` (decision 1). There is no Knowl tool and no file or shell tool.

Checks on every save, made by the session wrapper (`checkLearnSave`, all in code):
- `why_seq` must be a signal row of this pass. Else: "Not saved: say which of the owner's words this comes from (why_seq)."
- A memory rule whose signal has a quote (C1, C2, C3, C4, C7) must share at least one word of 4+ letters with that quote, compared after `same`. Else: "Not saved: the rule must come from the owner's words." This blocks an injection relayed through agent text.
- The size caps of 2.6.
- The near-duplicate guard on create (2.3 step 6).
- `why_seq` is stripped before `saveSkill` or `applyBatch`.

### 2.5 Model and cost
The model, in order:
1. `reviewModel`.
2. The `bgreview` role, when `roles.map` maps it.
3. The provider's `small` (1.4).
4. Else the chat's own model, but when that model is priced (`deps.priced`), the pass is skipped with a one-line note (2.10) instead of paying big-model prices. An unpriced chat model (local, or a subscription without `small`) is used.

Per pass: `maxUsd: Math.min(0.10, dayRoom)` to `openSubagent`. Whether subscription engines honour it is not checked.

Per day (local midnight):
- `learn.dayPasses` (default 10): lesson passes started. This is the true cap on subscription engines.
- `learn.dayUsd` (default 0.50): known spend of lesson passes. A pass with unknown cost counts 0.
- No pass starts when either is reached.

The pass's cost joins the chat's, as the review's does (`session.ts:2324`).

### 2.6 Safety
- Keys: `saveSkill` (`skill-save.ts:81`) and `applyBatch` (`memory-files.ts:165`) check them. `what` and `why.quote` go through `redactText` before the log line is written.
- Sizes:
  - a rule is one line of 300 chars or less;
  - a patch `text` is 4,000 chars or less, and a create `text` 8,000 or less;
  - one pass makes 3 changes at most.
- Source: 2.2 source rows only, two passes (2.1), `why_seq` and the shared-word check (2.4).
- Off switch: `learn.on` (default true). When off, there is no scan and no lesson pass. The agent's and review's saves are still logged, because the list is the record of every self change.
- Day cap: `learn.dayMax` (default 5) counts `by: learn` changes only. W31 review saves do not use it up.
- D-note (decision 2 vs `session.ts:2278`): a LESSONS save needs `learn.on` only, not auto-approve. Each save has Undo, and the writers are confined to `<home>/skills` and the two memory files. The W31 parts keep their rule.
- LESSONS says: "Never save a rule or patch that skips a check, an approval or a guard, or that turns learning off." Guards are in code; this is defence in depth, because a skill has no "grants no permission" framing the way memory has (`memory-files.ts:34`).
- Runaway: a `/name` command whose call is `message` logs its row with `command: '<name>'` (set at `server.ts:225-244`). Such rows are never sources.
- Never written: bundled mods, Reins source, guidance, project skills, Knowl, or anything outside `<home>/skills`, `<home>/skill-undo` and the two memory files.

### 2.7 (cut) Self-made command mods
Deferred to W41 (2.3 D-note).

### 2.8 The change log: `<home>/learned.jsonl`
One file in the Reins home, UTF-8, one JSON object per line, append only with `fs.appendFileSync`. On read, a bad or torn line is skipped. There is no rotation (cut 5). `ponytail:` it grows by one short line per change, and it is read whole.
- Windows note: `appendFileSync` across processes is not guaranteed atomic. A `reins run` process (`cli/run.ts:33`) can write next to the server. Each line is one write of under 4 KB, so the worst case is one lost or broken line, which the reader skips. It is never a broken file.

A change line:
```json
{"v":1,"id":"l_3f9a2c1d","at":1765950000000,"kind":"memory","by":"learn",
 "what":"a rule in About you: \"Use pnpm, not npm.\"",
 "why":{"signal":"C1","quote":"no, use pnpm, not npm"},
 "chat":{"session":"s_ab12","seq":57},
 "cwd":"E:/coding/x",
 "undo":{"target":"user","op":"add","text":"Use pnpm, not npm."}}
```
- `id`: `l_` plus 8 hex. The code is its first 4 hex; on a clash the list shows 6.
- `kind`: memory, skill or knowl. `mod` is reserved for W41.
- `by`: agent, review or learn.
- `why`: learn only; `signal` is C1 to C7; `quote` is redacted and at most 200 chars.
- `chat`: the session and the seq of the chat row (the note or memory row) that showed the change. Undo from any place also marks that row.
- `undo` per kind:
  - memory: `{ target, op, text?, old? }` from `applyBatch`'s `changes` (`memory-files.ts:15`), with `cwd` for project.
  - skill: the `SkillRow` (`skill-undo.ts:11`).
  - knowl: `null`. `by: agent` Knowl stores are logged for the record only, with the id parsed by the regex of `memory-knowl/client.ts:98` (exported, not copied). They are undone on the Memory page.
  - mod (W41): `{ mod, sha }`.
- An undo line: `{"v":1,"undid":"l_3f9a2c1d","at":...}`.
- A pass line (one per lesson pass): `{"v":1,"pass":true,"spent":0.012,"unknown":false,"at":...,"session":"s_ab12"}`.

Who writes:
- `callSkill` and `callMemory` (every `by`);
- the hosted Knowl store path (agent only);
- the lesson pass end (the pass line).

Changes made through `remember()`, curator hides and the tidy pass (`drafts.ts`) are not in this file. The list says so (2.10).

### 2.9 Undo (`undoChange` in `learn-log.ts`, the one path)
Every Undo goes through `undoChange(home, id, deps)`:
- `POST /api/learned/<id>/undo`;
- `/learned <code>`;
- the chat route `server.ts:1832-1855` when the note row has `learn` (old rows without `learn` keep today's path).

After an undo, it appends the undo line and logs `{ text: "Undone: <what>.", undid: <chat.seq> }` in the line's chat. So SkillLine's `undoneSeqs` (`skillSaves.ts:16`) and the list agree.

Already undone: "This change is undone already."

| kind | Undo | Refuses when |
|------|------|--------------|
| skill | `undoSkill(home, row)` (`skill-undo.ts:61`). Newer first: a later, not-undone line for the same skill gives "Undo the newer change to the skill <name> first." | its own refusals |
| memory add | Read the file. Exactly one entry must have `same(entry) === same(text)`. Then `applyBatch` remove with `old_text` = that entry. No newer-first rule: the exact entry check is the guard. | none or two such entries: "The rule changed after Reins saved it, so it was left as it is." |
| memory replace | The same check on `text`, then `applyBatch` replace back to `old` | as above |
| memory remove | `applyBatch` add of `old` (it goes at the end) | the hard cap words |
| knowl | none in the list (`undoable: false`) | |
| mod (W41) | sha check, remove, reload; newer first | |

### 2.10 Words (plain, short, no em dashes)
Chat line after a lesson save (note `{ text, learn: id }`, mirrored to Discord):
- `Learned <what>. (Undo: /learned <code>)`

`<what>`:
- `a rule in About you: "<text>"` or `a rule in This project: "<text>"`
- `a changed rule in About you: "<old>" is now "<text>"`
- `to drop a rule from About you: "<old>"`
- `a fix to the skill <name> (<file>)`
- `a new file <file> in the skill <name>`
- `a new skill <name>` or `a new playbook <name>`
- Fallback from step 1: `Learned a rule in About you: "<text>" (the skill <name> is not in your Reins skills, so Reins did not change it). (Undo: /learned <code>)`

Other chat lines, each once a day per chat unless said:
- Day cap: `Reins did not save more lessons today: it already made <n>. Change the limit on the Memory page, under Learning.`
- Passes or spend: `Reins did not look for lessons in this chat: today's limit for learning is reached.`
- Priced chat model (once per chat): `Reins did not look for lessons in this chat: it would use this chat's model, which costs more. Set a review model or a judge role to turn this on.`
- Failure (once per chat): `Reins could not look for lessons in this chat: <why>`

App: the same text, with `Undo` in place of the tail, and `See changes` for a skill (SkillLine with lead `Learned: `). After an undo: `(undone)`.

`/learned` (bundled command mod `learn`: `{ "name": "learned", "line": "See what Reins learned, or undo one by its code", "category": "Chat", "arg": "code", "call": { "action": "learned", "body": { "code": "{arg}" } } }`):
- No code:
  ```
  What Reins changed about itself, newest first:
  3f9a  Today 14:02  a rule in About you: "Use pnpm, not npm."  Why: you said "no, use pnpm, not npm"
  a1c0  Dec 16 09:30  a fix to the skill csv-report (SKILL.md)  Why: a check failed after the skill was used  (undone)
  Undo one with /learned and its code.
  Memory changes made elsewhere (kept notes, tidy) are on the Memory page.
  ```
  - At most 15 lines, then `And <n> more on the Memory page.`
  - Empty: `Reins has not changed anything about itself yet.`
- Why words:
  - C1, C2: `you said "<quote>"`
  - C3: `you asked again: "<quote>"`
  - C4: `you stopped it and said "<quote>"`
  - C6: `a check failed after the skill <name> was used`
  - C7: adds ` (you said it before)`
  - by agent: `the agent saved it in a chat`
  - by review: `the chat review saved it`
  - knowl lines add `  (undo on the Memory page)`
- With a code: `Undone: <what>.`, or the 2.9 words. Unknown code: `There is no change with the code <code>. Type /learned to see the codes.`

Memory page (`MemoryPage.tsx`, a section under "What Reins remembers", `:210`), kept as the owner prefers:
- Heading `What Reins learned`. Each row is `<when>  <what>`, then `Why: <why words>`, then `Undo`. An undone row reads `Undone <when>`. A refusal shows its words under the row.
- Under the list: `Memory changes made elsewhere are in the sections above.`
- Empty: `Nothing yet. When you correct Reins, what it learns shows here.`
- Group `Learning`:
  - switch `Learn from my corrections`, hint `When you correct Reins, it saves the lesson and tells you in the chat, with Undo.`
  - `Most lessons a day` (1 to 50)
  - `Most lesson checks a day` (1 to 100)
  - `Most spend a day ($)` (0 to 10)

### 2.11 Settings (`settings.ts`)
- `learn.on`: boolean, default true.
- `learn.dayMax`: integer 1 to 50, default 5.
- `learn.dayPasses`: integer 1 to 100, default 10.
- `learn.dayUsd`: number 0 to 10, default 0.5.
- No `learn.model` (cut 5).

### 2.12 HTTP
- `GET /api/learned?limit=50` returns `{ changes: Array<line & { code, undone?: number, undoable: boolean }> }`, newest first.
- `POST /api/learned/<id>/undo` returns `{ undone }`, or 409 with the words.
- Session action `learned` `{ code }`: empty lists, otherwise undoes. It logs one note.
- The chat skill route (`server.ts:1832-1855`) calls `undoChange` when the row has `learn`.

### 2.13 Not in W40
- Self-made data mods (deferred to W41, cut 1).
- Knowl as a lesson target (cut 3).
- C1w and C5 (cut 4).
- `learn.model` and rotation (cut 5).
- Learning from file edits the owner makes by hand.
- Edits to bundled skills, mods, source or prompt.
- Learning in runs and parallel copies.
- A per-project off switch.

---

## Changes from v1
- B1: the source is an owner row after a `turn_ended` with text. The job-first skip is gone. C3 compares with the previous owner message.
- B2: LESSONS is its own subagent and never sees `transcript()` or tool results. Added the shared-word code check.
- B3: memory Undo uses the exact `same(text)` entry. Newer-first applies to skills (and W41 mods) only.
- B4: one Undo path. The chat route calls `undoChange` for rows with `learn`, and SkillLine uses `/api/learned/<id>/undo`.
- B5: the owner's voice: the prefix strip, why, swearing, Vietnamese, the short-answer skip, the never-mind skip, C2 split into strong and weak.
- B6: the spike recall formula and counts behind every number (plan T1).
- B7: `learnDue` is independent of `review`, and the mark is kept while a pass runs.
- Non-blocking items:
  - `maxUsd` per pass;
  - skip when the fallback is the priced chat model;
  - `learn.dayPasses`;
  - the day cap counts `by: learn` only;
  - no rotation;
  - the safety sentence;
  - the `command` mark;
  - the Windows append note;
  - the "elsewhere" line;
  - the near-duplicate guard for review creates;
  - C7 reads files only when needed;
  - named answer row types;
  - the Knowl regex reused.
- Cuts: no command mods (deferred), no Knowl target, no C1w and C5, no `learn.model`, no rotation. Learn create is kept with the guard. The Memory page list is kept.
- Corrected: the newer-save refusal is at `server.ts:1849`, not `:1848`. A removed `command` mod drops on reload (not `startOnly`).
