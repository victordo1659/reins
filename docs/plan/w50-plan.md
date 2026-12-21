# W50 "Chat you can read": plan

Branch feat/w50-chat-look from main abdf506 (W49 merged). Worktree E:/coding/reins-wt-w50. All file:line facts below were read at abdf506.

Two things the planner could not open (permission was refused): the owner's screenshots in E:/bench/w50/ and the skill "unslop". The causes below come from the code, matched to the owner's words. **T3's builder must open the three shots and load the unslop skill** (C:/Users/Admin/AppData/Local/hermes/skills/creative/unslop/SKILL.md; if it is not there, search the skill roots for `unslop`) before writing any CSS, and say in the report what it took from it.

## 0. Root causes (checked in code)

| # | What the owner saw | Cause | Where |
|---|---|---|---|
| 1 | No working animation after Send (shot 1: his message, "Memory: 4 notes", nothing else) | The feed shows the working line only while `f.pending` or `sentAt`. `pending` needs the **newest piece** to be the user's message. The memory row is a loose bead (`OPENS` is only `engine` and `say`), so it becomes the newest piece and `pending` turns false. `sentAt` also ends once any row arrives (`sess.lastSeq === sent.seq`). Inside a turn, the line hides once the last bead is text. | feed.ts:300, 313-314, 367-370; Chat.tsx:155; FeedView.tsx:41, 181 |
| 2 | "Goes to the AI at its next step" one word per line | `.cnote` sits in the flex row `.cfoot` next to the model picker (its input is `16em`), Reasoning, Auto-approve, Now, Stop, mic and Send. It has no `white-space: nowrap` and shrinks to its longest word. | Composer.tsx:345; chat.css:69-70, 76 |
| 3 | "you allowed it" over and over with auto-approve on | Every tool approval goes through `ask` (session.ts:492). It **logs the `question` row first** (500), then, with auto-approve on, logs `answer {answer:'y'}` with **no `by`** (505-507). The app draws the question row as a done card, and `doneWords('y')` is "you allowed it" (QuestionCard.tsx:23, 47). A fence yes is logged `by:'fence'` (502); other auto answers `by:'auto'` (511). | session.ts:500-513; QuestionCard.tsx:23, 47; state.ts:98 |
| 4a | Duplicate "running · 6 s" mono green line | The plain turn's head (`.sx-khead`, mono, `--run` while running) shows "running · N s" above the reply. | FeedView.tsx:126-134; chat.css:125-131 |
| 4b | "Now: Reply 1 · running" pill over the feed | `.sx-nowbar` is `position: sticky; top: 0` and draws a button with the same words. For a run the RunLine already shows (`runLine` hides the button), so the button only ever shows for plain turns, where it repeats 4a. | FeedView.tsx:168-176; chat.css:181-184 |
| 4c | "Taking a restore point of the folder first." as chat text | A plain `note` logged after 1 s of a slow restore point. | session.ts:1003 (run), 1823 (plain) |
| 4d | "Trying it · git log ..." lines | The working line adds `workingNow().specific` (the tool's command, path or host) after the vibe phrase, which repeats the tool row right above it. "Trying it" and "Putting it together" are vibe phrases. | FeedView.tsx:59; feed.ts:104-124; mods/vibe-default/mod.json:5, 8 |
| 4e | "Ran 5 tools: ..." headers with raw regex | Two or more tools in a row fold into one `<details class="toolrun">` whose summary is the first two plain lines cut at ": " (a Grep plain line keeps its pattern). | feed.ts:86-91, 127-142; FeedView.tsx:38-40 |
| 4f | Tool rows all look alike | Icon picked by a ternary (`Bash` term, `Grep`/`Glob` search, any `file_path` mem, else gear); no failed state (a `tool_result` with `error: true` shows "✓"); `Call` keeps no error. | engine.tsx:21, 38-39; state.ts:5, 133; core fake-engine.ts:106 |
| 5a | "Reins reviewed this chat: nothing to save" after Stop | A stopped plain turn **returns normally**, so `plainTurn` logs a normal `turn_ended` and calls `reviewSoon()` (session.ts:1577, 1581). The review then always logs a note, also when nothing was saved (2380). | session.ts:1572-1581, 2372-2380; review.ts:79 |
| 5b | "done · <1 s" after Stop | Two things. (1) The stopped turn's `turn_ended` closes the knot as `done` (feed.ts:241). (2) The review logs its own cost as `turn_ended {text:''}` with no run id (session.ts:2374); with no open turn, the feed's `turn_ended` role **opens a new turn** for it (feed.ts:239) and closes it at once: "Reply 2 · done · <1 s". The learn pass does the same (2448). | feed.ts:237-243; session.ts:2374, 2448 |

The W49 turn-time rule: a plain turn's time runs from the person's message row (feed.ts:183-185) to its end row. Nothing in it changes; a stopped turn just ends with the right state.

## 1. Decisions (what goes, what folds, what stays once)

| Thing | Decision |
|---|---|
| Auto-approved tool call (auto-approve or fence, answer `y`) | No card, no row. The question and answer rows stay in the log (audit, Inspector); the feed drops the question row. |
| Tool call a person answered | No row of its own: a quiet mark on its tool row ("you allowed it", "you said no: reason"). |
| Tool question still open | Stays the full card, as today (a W47 rule "ask" still asks a person: `q.human` skips every auto path, session.ts:482, 501, 505, 574). |
| Auto answer that is not a yes (fence no, auto stop) | Stays a row, as today (loud). |
| Turn head while running | Shows nothing visible (title stays for screen readers). The working line has the time. |
| Turn head after the end | Kept once: "done · 12 s · $0.0100", "stopped · 8 s", "failed (...) · 3 s". |
| Now button | Deleted. The hidden `role="status"` text stays (live.browser tests read it). |
| Working line | One line, the last item of the feed, from Send until the turn ends, also while text streams. Words: `<phrase> · <time since the message>`. No tool specifics. A check command ("Checking: npm test") and the restore wait stay as its specific, because no other row shows them. During live thinking the thinking head keeps its own horse and the working line hides, as today. |
| Restore point note | Folded into the working line ("Taking a restore point"); no feed row. The failure notes of restore.ts:159-174 stay rows. |
| "Ran N tools" group | Deleted. One compact row per tool. |
| Review note "nothing to save" | Deleted, always. "saved ...", "stored ...", "not saved, because saving needs your yes ..." and "could not review" stay. |
| Review and learn cost rows | Still logged (chat totals, state.ts:104-107), drawn as nothing. |
| Composer note | Deleted. Its words go into the placeholder while busy. |

## 2. Words on screen

| Where | Words |
|---|---|
| Composer placeholder, busy, plain turn | `Steer the agent: it reads this at its next step` |
| Composer placeholder, busy, run | `Steer the run: it reads this at its next step` |
| Tool row, running | spinner, `aria-label="running"` (as today) |
| Tool row, done | `✓ 1.2 s` |
| Tool row, failed (`tool_result.error`) | `✗ failed · 1.2 s` |
| Tool row, refused | `✗ blocked` (as today) |
| Tool row, a person's answer | `you allowed it` / `you said no` / `you said no: <reason>` (the same words as QuestionCard today, one shared function) |
| Working line, restore wait | `<phrase> · Taking a restore point · 3 s` |
| Turn head after Stop | ` · stopped · 8 s` (state words from stepStatus.ts:9) |
| Reasoning summary | `How the AI reasoned` (as today) |

No em dashes anywhere. No new words in other places.

## 3. Tasks

House rules (as W49): tests first, seen failing, run one file at a time with `/d/nodejs/node`; only the task's own tests and the existing tests named in its row. Plain words, no em dashes, existing tokens only (tokens.css). Errors shown, never swallowed. No default limits. Registry over switch: a table, not a chain. Any change to a line listed in `packages/core/test/no-kind-branch.allow.json` (session.ts:2380 is listed): run `E:/bench/allow-sync.py` and list the changed entries in the report; the lead re-runs it at merge. Browser tests need the built app: `npm run build` in packages/app first.

### Wave 1 (3 in parallel, no shared files)

**T1. Server: auto yes is marked, Stop is a stop, no empty review note**

| Files | |
|---|---|
| packages/server/src/session.ts | the lines below |
| packages/server/test/session-review.test.ts | update 82, 276; add the Stop and cost-row cases |
| packages/server/test/session-approve.test.ts | add the auto `by` case |
| packages/server/test/session-points.test.ts | the NOTE (264) row gets `wait: true` |

Changes:
1. session.ts:506: `log('answer', { questionId: q.id, answer: 'y', by: 'auto' }, rid)`.
2. Stop. In `plainTurn` (1551-1583): a turn is stopped when `stopping || intent?.kind === 'stop'` at the moment `lent.turn` returns **or throws**. A stopped turn logs one `turn_ended { text, cost, stopped: true }` (in the catch too, instead of `turn_failed`, keeping the paid cost the catch already reads), and does **not** call `reviewSoon()`. Check with the fake both ways: an interrupt that resolves and one that rejects. A real failure that is not a stop still logs `turn_failed`.
3. 2374 and 2448: the review's and the learn pass's cost rows get `by: 'review'` / `by: 'learn'`.
4. 2380: when `parts` is empty and (`nothing` or `canSave`), log no note. The "not saved, because saving needs your yes" note stays.
5. 1003 and 1823: the restore note becomes `log('note', { text: 'Taking a restore point of the folder first.', wait: true }, ...)`.

Tests first:
- session-review: a turn ends, the review answers "Nothing to save." → no `note` row with `review: true` (today: "Reins reviewed this chat: nothing to save."). Update 82 and 276 to expect no note.
- session-review: the review's `turn_ended` has `by: 'review'`.
- session-review (or session.test, wherever a fake plain turn with Stop exists): send, Stop while the fake holds; the log has exactly one `turn_ended` after the message, with `stopped: true`; no `turn_failed`; no review runs (no `review` note, no `turn_ended` with `by: 'review'`), with `review` on and `reviewEvery` 1.
- session-approve: auto-approve on, a tool call → the answer row is `{ questionId, answer: 'y', by: 'auto' }`; a `human` request with auto-approve on still waits (pending, no answer row).
- Then grep the server tests for answer rows matched with `toEqual` on `{ questionId, answer: 'y' }` under auto-approve and fix only those (`toMatchObject` still passes). Run each file you touch.

Done when: the four cases pass, and session.test, session-approve, session-review, session-points pass.

**T2. App feed shaping (pure, feed.ts)**

| Files | |
|---|---|
| packages/app/src/feed.ts | the roles and `pending` below; delete `toolRuns` and `toolGroupWords` |
| packages/app/src/rows/hidden.ts | `drawable`: a note with `wait: true` draws nothing |
| packages/app/src/state.ts | `Call.failed` |
| packages/app/src/questions.ts | export `answerWords` (moved from QuestionCard.tsx:23) |
| packages/app/src/QuestionCard.tsx | import `answerWords` (only that line changes) |
| packages/app/test/feed.test.ts | new cases; delete the `toolRuns` block (414-440) |
| packages/app/test/plainWords.test.ts | delete the `toolGroupWords` cases (60-70) |

Changes:
1. `Feed` gets `asked: Map<number, string>`: tool-call row seq → a person's answer (the raw answer, e.g. `y`, `n too risky`).
2. `Walk` gets `answers: Map<string, { answer: string; by?: string }>`, filled from the `answer` rows **before** the walk (an answer row comes after its question).
3. New role `question`: when `x.kind === 'tool'` and the question has an answer:
   - `by` set and answer `y` → consumed (no bead).
   - `by` set, other answer → not consumed (stays a bead, loud).
   - no `by` (a person) → the newest `tool_call` bead of the current knot (`s.cur` in a run, `w.plain` in a plain turn) gets `w.asked.set(seq, answer)`, consumed. No such bead → not consumed (stays the done card). `ponytail:` comment: pairs with the newest call of its knot, because the engine logs `tool_call` before it asks (loop/engine.ts:914, 997).
   Open questions and other kinds are not touched.
4. `turn_ended` role (237-243): with no run, `if (!w.plain && typeof x.by === 'string') return true` (a review or learn cost: no turn). Else close with `x.stopped === true ? 'stopped' : 'done'`.
5. `pending` (367-370): true when busy, no live run, no open turn, and the newest user `message` note has only `bead` pieces after it (today: it must be the last piece).
6. `workingNow`: the newest drawable-or-wait row is a `note` with `wait: true` and no engine row after it → `{ state: 'thinking', specific: 'Taking a restore point', since: row.ts }`.
7. state.ts:133: a `tool_result` with `error: true` adds `failed: true` to the call; `Call` (5) gets `failed?: true`.
8. `answerWords(a)`: the body of `doneWords`, unchanged words.

Tests first (feed.test.ts):
- tool question + answer `y` by `auto` after a tool_call → no question bead; the turn's beads are the call only.
- same with `by: 'fence'`, answer `y` → no bead; answer `n` by fence → the question bead stays.
- a person's `y` → no question bead; `f.asked.get(callSeq) === 'y'`.
- an open tool question → its bead stays and the knot is `asking`.
- message, tools, `turn_ended {stopped:true}` at +8 s → the turn's state is `stopped` and `knotLine` reads "Reply 1 · stopped · 8 s".
- after that, `turn_ended {text:'', by:'review'}` → no new piece (today: "Reply 2 · done · <1 s").
- message then a `memory` row, `busy` → `f.pending === true` (today false).
- a `note {wait:true}` is not a bead; `workingNow` gives "Taking a restore point".
- state: a `tool_result {error:true}` → `calls[seq].failed === true`.

Done when: feed.test, feedThinking.test, plainWords.test, registry.test pass.

**T5. The browser test, written first, plus the "before" numbers**

| Files | |
|---|---|
| packages/server/test/chat-look.browser.test.ts (new) | two tests below |

This task writes the test the lead uses to judge W50, runs it on abdf506 to record the "before" numbers and screenshots (`E:/bench/w50/before-*.png`), and reports it failing. It must not change app or server code. After wave 2 it must pass unchanged, apart from fixes the lead agrees to.

Test A, "a recorded turn reads at a glance" (seeded rows, no engine, as horse.browser.test.ts:31-56 does with `store.appendLog`; viewport 900 x 800 and then 520 x 800):
rows in one plain chat: `message` user "fix the failing tests"; `engine thinking {text:'I should read the test first.', tokens: 40}`; `note {text:'Taking a restore point of the folder first.', wait:true}`; five tool calls, each `engine tool_call {id, tool, input, plain}` then `engine tool_result {id, tool, output}`: Read `{path:'src/cart.ts'}`, Grep `{pattern:'discount\\(.*\\)'}`, Bash `{command:'git log --oneline -5'}`, Edit `{file_path:'src/cart.ts'}`, PowerShell `{command:'npm test'}` with `error: true` and output "1 failing"; after the Bash call `question {id:'q1', kind:'tool', prompt:'Wants to run git log'}` + `answer {questionId:'q1', answer:'y', by:'auto'}`; after the Edit call `question {id:'q2', kind:'tool', prompt:'Wants to edit src/cart.ts'}` + `answer {questionId:'q2', answer:'y'}`; `engine text {text:'One test fails: the discount is applied twice.'}`; `card_queued {card:'', kind:'stop'}`; `turn_ended {text:'...', cost:0.01, stopped:true}` 8 s after the message (set `ts`); `status idle`; `turn_ended {text:'', by:'review', unknown:true}`.
Assert:
- the feed text has no "you allowed it" except as the mark on the Edit row (`.row.tool .sx-asked`, exactly 1), no "Ran ", no "Taking a restore point", no "Now:" visible (`.sx-nowbar button` count 0), no "<1 s".
- the four kinds: `.msg.agent` 1, `.row.think` 1, `.row.tool` 5, and each has a different computed `color` or `border-left-color` from `.msg.agent` (one check per kind; the lead wants them plainly different).
- the npm test row has `data-state="failed"` and shows "✗ failed"; the other four show "✓".
- each tool row's `<summary>` height is one line (≤ 32 px) at 520 px wide; text is cut with an ellipsis, not wrapped.
- each tool row has an icon from the table (`.row.tool summary .ico`), and the Bash and Read icons differ.
- the turn head reads "stopped · 8 s".
- count the feed rows (`.sx-rein li` that are visible plus `.sx-bead` inside the turn) and print `rows before/after` in the test output; the report gives both.
Screenshots: `E:/bench/w50/after-feed.png` (900) and `after-feed-narrow.png` (520). On the base run, name them `before-*`.

Test B, "Send to Stop" (`browserLoop([{ text: 'DONE', hangMs: 4000 }], { claudeSub: 'key', ... })` as send-indicator.browser.test.ts:22):
- viewport 520 x 800. Send "hello there". The user message shows within 300 ms. Screenshot `after-start.png`.
- sample every 100 ms until the status bar says idle: every sample has exactly one `.sx-working` in the feed, and it is the last item of `.sx-rein`.
- while busy: `.cnote` count 0; the textarea's placeholder is "Steer the agent: it reads this at its next step"; every direct child of `.cfoot` is at most 32 px tall; record `.composer` height (before and after in the report). Screenshot `after-running.png`.
- after 2 s click Stop. Wait for idle and 2 s more. The turn head reads "stopped" and a time of at least 2 s; no "done"; no "nothing to save"; no "<1 s". Screenshot `after-stopped.png`.

Report: both tests' failures on abdf506 (the exact failed assertions), rows and composer height before, the before screenshots.

### Wave 2 (after T1, T2, T5 merge)

**T3. The look: four kinds, tool rows, working line, Stop**

First: open E:/bench/w50/shot1-start.png, shot2-running.png, shot3-tools.webp and the before screenshots from T5; load the unslop skill. Designed, not decorated: colour only where it means a state.

| Files | |
|---|---|
| packages/app/src/FeedView.tsx | Beads, WorkingLine, TurnPiece, Feed (lines below) |
| packages/app/src/rows/engine.tsx | ToolBead, icon table, Reasoning class |
| packages/app/src/icons.tsx | two paths: `pen`, `globe` |
| packages/app/src/rows/note.tsx, rows/say.tsx | class `sx-reins` on the note row and the non-pause say row |
| packages/app/src/rows.tsx | `Ctx.asked?: Map<number, string>` |
| packages/app/src/chat.css | feed rules (108-223) only |
| packages/server/test/smoke.browser.test.ts:134, plain-words.browser.test.ts:108 | the `details.toolrun` fold is gone: find the tool row instead |

Changes:
1. FeedView.tsx:38-40: no fold; every row is a `Bead`. Remove the `toolRuns` / `toolGroupWords` imports.
2. FeedView.tsx:41: `working && !thinking` (the line stays while text streams).
3. WorkingLine (46-61): `since` is the turn's start (`f.now.start` for a plain turn, else `sentAt`, else the newest user message's ts), so its time equals the turn's time. The line is `phrase · [specific only for a check or the restore wait] · time`. Mark: the Horse as today; the text has a soft opacity pulse (CSS, below).
4. TurnPiece (126-134): while `k.state === 'running'` the head draws only the hidden title (no visible "running · N s"). After the end, as today.
5. Feed (168, 176): delete the Now button and `jump`; keep `<span role="status">{now}</span>`. `count` and the `Elapsed` import go if unused.
6. Pass `asked: f.asked` in `c.ctx` (167).
7. engine.tsx:21: replace the ternary with a table keyed by the working state of feed.ts `STATE_OF` (one registry for both): `TOOL_ICON: Record<string, IconName> = { reading: 'mem', editing: 'pen', running: 'term', searching: 'search', fetching: 'globe', browsing: 'globe' }`, and `TOOL_ICON[STATE_OF[tool]] ?? 'gear'`. `STATE_OF` (feed.ts:99-102) maps Grep and Glob to `reading`, so they get the file icon; leave that as is (one table, no overrides).
8. ToolBead (31-46): `<details className="row tool" data-state={running | done | failed | blocked}>`. Summary: icon, the plain line (or tool + arg) on one line with ellipsis and the full text in `title`, then the mark `<span className="sx-asked">{answerWords(asked)}</span>` when `ctx.asked?.get(row.seq)`, then the state at the right: spinner / `✓ 1.2 s` / `✗ failed · 1.2 s` / `✗ blocked`. Details on click as today (input, output, Copy).
9. Reasoning (70-79): keep `row think`; add nothing else in TSX.
10. chat.css, feed part:
   - answer text `.sx-feed .msg.agent`: `--t1`, reading size (as today), the only full-contrast text in a turn.
   - reasoning `.row.think`: `--t2`, `border-left: 2px solid var(--line2)`, padding-left `var(--s2)`, its summary with a small mark (`::before`, CSS shape, no emoji).
   - tool rows `.row.tool`: one line, 28 px, icon `--t3`; `[data-state=running]` spinner border in `--accent`; done tick `--run`; failed: tick and time `--bad` and `border-left: 2px solid var(--bad)` (loud); `.sx-asked` `--t3`, `--fs-meta`.
   - Reins notes `.sx-reins`: `--fs-sm`, `--t3`, no italic.
   - working line `.sx-working`: `--t2`; its text pulses (`opacity 1 → .55 → 1`, 2 s) under `prefers-reduced-motion: no-preference` only.
   - new beads fade in: `.sx-new` already does (216-221); with the fold gone each tool row gets it.
   - delete the `.toolrun` rules (24-29) and the `.sx-nowbar button` rule (184).
   - every animation stays inside the existing `@media (prefers-reduced-motion: no-preference)` block.

Tests first: T5's two browser tests (they fail now). Done when: chat-look.browser.test passes and writes the after-*.png, and send-indicator, horse, live, vibe, smoke, plain-words browser tests and feed, feedThinking, seams, registry, plainWords app tests pass. The report gives rows before/after and composer height before/after (from T5's output), and lists what it took from unslop.

**T4 (wave 1, listed last because it is small). Composer**

| Files | |
|---|---|
| packages/app/src/Composer.tsx | 332, 345 |
| packages/app/src/chat.css | composer rules 64-88 only |
| packages/app/test/seams.test.ts | 42-43 |

Changes:
1. Delete Composer.tsx:345 (`.cnote`) and the `.cnote` rule (chat.css:70).
2. Placeholder (332): busy and run line: "Steer the run: it reads this at its next step"; busy: "Steer the agent: it reads this at its next step". `hint` and a `placeholder` prop still win, as today.
3. `.cfoot`: `flex-wrap: wrap; row-gap: var(--s1)`; `.cchip`: `white-space: nowrap; flex: none`; `.cchip.pick input`: `width: min(16em, 40vw)`. Nothing in the footer may wrap inside itself at any width; a chip that does not fit moves to the next line whole.

Tests first: seams.test.ts: busy composer has the placeholder words and no "Goes to the AI at its next step"; not busy has neither. T5's Test B covers the height.
Done when: seams.test passes and T5's composer assertions pass (with T3, or alone if T4 merges first).

## 4. Order and gate

Wave 1: T1, T2, T5, T4 in parallel (T4 and T3 share chat.css but not the same lines: composer 64-88, feed 108-223). Wave 2: T3. Gate: the tests named in each task, run one file at a time; the lead re-runs chat-look.browser.test and looks at E:/bench/w50/after-*.png next to the owner's shots.

Measured numbers to fill in the final report:

| What | Before (abdf506, T5) | After (T3) |
|---|---|---|
| visible feed rows for the recorded turn of Test A | | |
| `.composer` height while busy at 520 px | | |
| "you allowed it" rows in Test A | | 0 rows (1 mark) |
| turn head after Stop | | "stopped · N s", N ≥ 2 |

Skipped on purpose: new theme tokens (the existing `--accent`, `--run`, `--bad`, `--need` cover it); changing vibe phrases (the phrase stays, only the repeated specifics go); a per-tool table beyond `STATE_OF` (add entries there when a new tool needs its own icon).

## Lead fixes after the review (these win over the rest of the plan)

Apply every item of the review below as written: BLOCKING B1 to B5 (each in the task it names), and NON-BLOCKING 1 to 9 with these choices: (1) yes, treat a "y" with no `by` and the same timestamp as its question as automatic, so old chats lose the rows too (T2); (2) yes, `TOOL_ICON[tool] ?? TOOL_ICON[STATE_OF[tool]]` (T3); (3) T3 range is chat.css 16-31 and 108-223; (4) one running colour: `--run` everywhere, the spinner too (T3); (5), (6), (9) add to Test B (T3); (7) builders leave the allow list to the lead; (8) T1 adds discord-outbound.test to its list and fixes outbound.ts:219 to react "stopped" for a stopped turn_ended.

The review, verbatim:

## BLOCKING

**B1. A turn's time starts at the wrong row when a memory row comes first.**
- `openPlain` (feed.ts:184) only takes the start from the message when the message is the very last piece. The memory row is a loose piece that sits after it, so the turn starts at the first engine row instead.
- Shot 2 shows it: the head says "running · 6 s" while the footer says "Running · 14 s". This breaks the W49 turn-time rule and item 5's "real time".
- Fix (T2): add one helper, "the newest user message with only loose rows after it", and use it in both `openPlain:184` and `pending` (#5).
- Test: message, memory row at +2 s, engine row at +8 s, `turn_ended {stopped:true}` at +10 s → "stopped · 10 s". Also add a memory row after the message in Test A.

**B2. A person's answer goes on the wrong tool row when several calls come at once.**
- The engine logs every call in a batch first (loop/engine.ts:914) and asks afterwards (997). So "pair with the newest call" puts every answer on the last call, and the map keeps only one mark. Shot 3 shows exactly this pattern: 5 tools, then 5 answers.
- Fix: `askTool` (drive.ts:219) adds `callId: req.id` to the question, and `Question` gets `callId?: string`. T2 pairs on `tool_call.data.id === q.callId` and uses newest-call only when `callId` is missing (old logs).
- Test: two tool_calls, then two answers from a person → each call gets its own mark.

**B3. Stop shows a second "Reply" when the turn throws.**
- When `lent.turn` throws, session.ts:1441 has already logged a cost row (`turn_ended {text:''}`, no `by`) before plainTurn's catch runs.
- With T2's rule, that row closes the turn as "done". The new `stopped` row then opens "Reply 2 · stopped · <1 s".
- Fix (T1): tag the turn's own cost rows `by: 'cost'` (session.ts:1420, 1441, 1481, 1561, 1563). Feed rule for any `turn_ended` with `by`: add the cost to the open turn when `by === 'cost'`, and never open or close a turn.
- T1's throw test must make the fake reject with `paid: {cost: 0.01}`.

**B4. A review cost row can close the next turn as "done".**
- T2 #4 uses `!w.plain && typeof x.by === 'string'`. The review runs in the background and the next message does not wait for it (session.ts:1581). If its cost row lands while the next turn is open, it closes that turn as "done" and adds the review's cost to it.
- Fix: drop `!w.plain &&` (it becomes part of the B3 rule).
- Test: message, engine text, `turn_ended {by:'review'}` → the turn is still running with cost 0.

**B5. Test A checks only three of the four kinds.**
- The brief asks for four kinds with distinct classes. Test A has no Reins note, so `.sx-reins` is never checked.
- Fix: add `note {text:'The hook fmt added a line.'}` to the rows. Assert `.sx-reins` count is 1 and its colour differs from `.msg.agent`.

## NON-BLOCKING

1. **Old chats will still say "you allowed it".** Logs from before T1 have an auto yes with no `by`, so the feed reads it as a person's yes. The owner's current chat (shot 3) would show the mark on every tool row. Option: treat a `y` with no `by` and the same timestamp as its question as automatic.
2. **Grep and Glob lose their search icon.** `STATE_OF` maps them to `reading`, which is a step back from today (engine.tsx:21). Fix: look up `TOOL_ICON[tool] ?? TOOL_ICON[STATE_OF[tool]]`. It is still one table.
3. **T3's chat.css range is wrong.** It says "108-223 only", but T3 also deletes `.toolrun` (24-29) and must restyle `.tool` (16-31). Change it to "16-31 and 108-223".
4. **Two colours for "running".** The spinner uses `--accent`, but the turn head, knot dot and flow use `--run` (chat.css:129, 170, 218). Pick one.
5. **Untested:** the working line without tool details ("Trying it · git log"), and no visible "running · N s" head. Add to Test B: one Bash call in the fake turn; assert the `.sx-working` text has no command and `.sx-turn .sx-kstate` is hidden while running.
6. **Reduced motion is untested.** Add to Test B: `page.emulateMedia({reducedMotion:'reduce'})`, then `.sx-working` has animation-name `none`.
7. **Allow list.** T1's new `intent?.kind === 'stop'` check and T2's `x.kind === 'tool'` are new kind branches. Run `allow-sync.py` after both tasks, not only when a listed line changes.
8. **Discord wording changes.** With `by: 'auto'`, Discord's outbound.ts:153 says "auto" instead of "app". Add `discord-outbound.test` to T1's test list. Also, outbound.ts:219 reacts "succeeded" to a stopped `turn_ended`; it should check `stopped`.
9. **Item 1 is only unit-tested for the owner's exact case.** Test B has no memory row, so the shot 1 case is covered only by the feed unit test. Add a memory row if `browserLoop` can seed one.