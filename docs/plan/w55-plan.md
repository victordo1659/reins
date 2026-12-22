# W55 "Usage page, and live chat size and cost": plan

Branch feat/w55-usage from main 37801aa. Worktree E:/coding/reins-wt-w55. Every file:line fact below was read at 37801aa. Paths without a folder are under `packages/server/src`. Plan only: no code was changed.

**Not read.** The three Hermes files named in the brief and the W53 plan folder were blocked by the permission rules, so nothing here copies or claims anything about them. The Hermes figures (over 4 s, a raw error above totals of 0) are the brief's.

## 0. What was measured, and the cause

### 0.1 The owner's data (read only, totals only, 2026-12-22)

| What | Figure |
|---|---|
| Chats / of them made by a schedule | 131 / 11 |
| Conversation files, size, largest | 119, 4.65 MB, 1.5 MB |
| Saved usage lines | 822, on 7 days between 2026-12-06 and 2026-12-22 |
| Lines with a time | **0** |
| Lines with no cost, or all zero | 0 |
| Opus 5.5 | 598 calls, 57.36 M cache read, 4.98 M cache write, 328 k output, $54.40 |
| Sonnet 5.5 / Haiku 5.5 / gpt-6-luna | 104 calls $1.13 / 101 calls $0.049 / 19 calls $0.007 |
| Read all files once | 660 ms, worst file 95 ms |
| Read the engine rows of every chat | about 500 ms, worst chat 74 ms |

So reading the files on each page open costs over 1.1 s today and grows. A table is needed.

### 0.2 How a day is found for an old line

| Way | Lines | How sure |
|---|---|---|
| The line's `tool_call` id is in a `session_log` row, which has a time | 697 | sure |
| The line's text equals an engine `text` row | 112 | sure when the match is in the same chat. The count was made over all chats, so a short repeated text could have matched the wrong row |
| Only the file's last change time | 13 | not sure. On files where both are known, the median gap is 5 ms, 9 of 10 are within 9 minutes, the worst is 15 days |

809 of 822 lines (98%) get a real time. The other 13 are marked not sure and the page counts them.

### 0.3 The table's speed (made-up rows over 90 days, four queries, cold / warm)

| Rows | No index | Index on day | `without rowid` | **Covering index** |
|---|---|---|---|---|
| 822 | 8 / 7 ms | 4 / 5 | 5 / 6 | **3 / 4** |
| 20,000 | 156 / 227 | 437 / 551 | 362 / 410 | **94 / 199** |
| 100,000 | 1907 / 1257 | 1792 / 2532 | 2055 / 1754 | **1045 / 1283** |

One insert is about 1.5 ms (measured with a plain day index; T2 measures it again with the covering one). The owner makes about 117 calls on a day of use, so 90 days is about 10,600 rows. The covering index holds the 0.3 s goal at twice that. At 100,000 rows it does not; see section 7.

### 0.4 Root causes

| # | Cause | Where |
|---|---|---|
| 1 | Saved lines have usage and no time | loop/store.ts:37-46, 197-200, 478-499 |
| 2 | No row says which model, helper or review spent what. `turn_ended` has one cost only | session.ts:1593; `KEPT` leaves out usage and cost for helpers, 296, 1178 |
| 3 | The size is sent once, at the end of the turn | loop/engine.ts:760-767 (`finish`) |
| 4 | The cost is added only from `turn_ended`, so the bar says "Cost shows after this reply" | app state.ts:104-106; app shell.ts:32 |
| 5 | A conversation file is named by the engine's id, not the chat's. Each helper, review and learning pass has its own file | loop/engine.ts:138, 188 |
| 6 | A model that is not in `mod.json` has no price and no window in the loop, **even when the catalog has both** | loop/engine.ts:142, 422; loop/cost.ts:11-17; engines.ts:299; server.ts:828-832 |

### 0.5 The 5.6 models: the brief's fact has changed

The cached catalog on the owner's PC (written 2026-12-22 05:38 UTC) **already has** claude-opus-5-6 (4 in, 20 out, 0.2 cache read, 5 cache write, window 1 M, output 128 k) and claude-sonnet-5-6 (2, 10, 0.1, 2.5, 1 M, 128 k). A forced refresh alone would fix nothing: cause 6 is the bug. With a 5.6 model today:

| Thing | What happens |
|---|---|
| Model picker | Shows it, with price and window (`models.ts` `listModels` reads the catalog) |
| Cost | Unknown, and shown as unknown |
| Window | Unknown to the loop, so no early clean-up of the chat (one note, session.ts:1348-1352) |
| Dollar limits | Refused, since `priced` is false |
| Longest answer | Falls to **4,096 tokens** (mods/anthropic-messages/index.ts:17, 116) in place of 128,000. Long answers and long file writes can be cut |

### 0.6 A price that may be wrong (the lead must check)

`mod.json` says cache read is 0.4 for Opus 5.5 and 0.2 for Sonnet 5.5. The catalog says 0.2 and 0.1. If the catalog is right, the $54.40 is about $11.47 too high and Sonnet about $0.07. `test/claude-sub-mod.test.ts:50, 55` pins today's figures as "measured cache read prices". This plan does not pick a side from two sources that disagree. The lead reads the provider's price page before T3 is merged; if `mod.json` is wrong, that is a separate one-line fix with its test.

## 1. Decisions

| Thing | Decision |
|---|---|
| One source | The engine tells the host about every call it counted, through one new hook `onCall`. The table and the live figures both read it. |
| Time | `at`, in ms, never the same twice in one engine. It goes on the saved line too, but **only inside `usage`**. A user line's exact shape is pinned (loop-resume.test.ts:98). |
| Table | `usage_calls`, one row per call, keyed by conversation and time. An insert of a known key does nothing, so the live insert and the backfill can meet without counting twice. |
| Unknown | `null`, never 0, for tokens and for cost. Totals say "at least" when any row is unknown. |
| Old prices | A row keeps the cost of its day. Nothing is priced again later. |
| Deleted chat | Its rows stay, as its costs do today (store.ts:412-415). The page says "Deleted chat". |
| Live figures | A named stream event `call`, not saved. The CLI reads `data:` blocks with no name only (cli-host.ts:62) and Discord reads `subs` rows, so neither sees it. |
| Prices | Fill a **missing** model from the catalog. A model that `mod.json` lists is left as it is. |
| Page place | A side view like Running, not a Settings section, because its rows open chats. |
| Graph | Plain CSS columns. No SVG and no library. |
| Refresh | The page reads once on open, once per change of days or filter, and every 2 s only while the backfill runs. |

## 2. Shared types (wave 0, the lead commits this before the builders start)

New file `packages/server/src/usage-types.ts`. Types only, so every task can import it.

```ts
/** One model call as the engine counted it. A token count or cost that is not known is left out, never 0. */
export interface UsageCall {
  id: string;            // `<conversation id>:<at>`; an old line with no time: `<conversation id>:L<line number>`
  at: number; provider: string; model: string;
  input?: number; output?: number; cacheRead?: number; cacheWrite?: number; cost?: number;
  used?: number; window?: number;   // chat size after this call; none for a compress call
}
export type Who = 'chat' | 'scheduled' | 'helper' | 'step' | 'review' | 'learn' | 'other';
/** What a chat adds. `joins`: the cost will be in this turn's `turn_ended`. */
export interface ChatCall extends UsageCall { chat?: string; cwd?: string; who: Who; joins: boolean }
export interface UsageRow extends Omit<UsageCall, 'used' | 'window'> { chat?: string; cwd?: string; who: Who; sure: boolean }

export interface Sums { calls: number; input: number; output: number; cacheRead: number; cacheWrite: number; cost: number; noTokens: number; noCost: number }
export interface UsageReport {
  from: string; to: string;                               // local days, YYYY-MM-DD, both counted
  days: Array<Sums & { day: string; model: string; label: string }>;
  who: Array<Sums & { who: Who; label: string }>;         // always all of them, whatever the filter
  chats: Array<Sums & { chat: string | null; cwd: string | null }>;    // top 10
  folders: Array<Sums & { cwd: string | null }>;                       // top 10
  chatCount: number; unsure: number;
  filling?: { done: number; total: number }; unread: number;           // files still to read; files that could not be read
  catalogAt?: number;                                                  // when the price list was last written
}
/** The live event. `seq`: the chat's newest saved row when it was sent. `cost`: of the open turn so far. */
export interface LiveCall { chat: string; seq: number; model: string; cost: number; noCost?: true; used?: number; window?: number }
```

`who` words come from the server, so the app holds no list: Your chats, Scheduled chats, Helpers, Playbook steps, Reviews, Learning, Not known.

## 3. The page

Header "Usage". Buttons 7 days, 30 days, 90 days (30 to start; `aria-pressed`). A select "Show": Everything, then each `who` label.

1. **Totals**: Tokens, Cost at API prices, Calls, Chats. Under them, always: "Cost is what the tokens would cost at API prices. With a subscription you do not pay this amount."
2. **Who used it**: one line per `who` with calls, tokens and cost, always shown. This is where he sees learning, reviews, helpers and scheduled chats apart from his own.
3. **Per day**: one column per day, stacked by model, for every day in the range, empty ones too. A switch Tokens / Cost (Tokens to start). The left axis has 0, half and top with units ("20M", "$5"); the bottom axis has each day at 7, and about 6 labels at 30 and 90. The top is the next 1, 2 or 5 step above the tallest day. The tooltip shows on hover: day, total, each model. A legend names the colours. Six colours from `tokens.css`; from the seventh model on, "Other models". The graph is `role="img"` with a one-line summary; "Show as a table" under it opens the same numbers as a real table, which is the way in for a keyboard and a screen reader.
4. **By model**: calls, input, output, cache read, cache write, cost.
5. **By chat**, top 10 by cost, then tokens. The title is a button that opens the chat. Titles come from the app's own list, never from the table.
6. **By folder**, top 10. Shows the last part of the path, the whole path in the title. Not a link: a folder is not a chat.

| State | Words |
|---|---|
| Loading | "Loading…" (no zeros) |
| No calls in the range | "No model calls in the last 30 days." and no totals or graph |
| Backfill running | "Still counting older chats: 40 of 119. The numbers will go up." |
| Read failed, nothing shown yet | "Reins could not read your usage." with a **Try again** button; no totals. The raw error is not shown |
| Read failed, numbers already shown | The numbers stay, with "These numbers may be old. Reins could not read the new ones." and **Try again** |
| Some calls without a price | "At least $12.40" and "3 calls have no known price, so they are not in the cost." A row where all are unknown: "Not known" |
| Some calls without tokens | "2 calls did not report their tokens." |
| Day not sure | "13 older calls have no saved time. Their day is a guess." |
| Files not read | "1 chat file could not be read, so its calls are missing." |
| Prices | "Prices checked 3 hours ago." and a **Check prices now** button. On failure: "Reins could not get the price list. Try again later." |
| Not counted | "Pictures, voice and other paid tools are not in these numbers." |
| Deleted chat / no chat | "Deleted chat" / "From the command line", or "Not known" for `other`. Neither is a button |

W53 parts: one local file, `PageParts.tsx`, has `Page`, `Section` and `Card` as thin wrappers over today's `main.chat.schp`, `h2` and `h3`. Changing its body to W53's parts is the later one-line change.

## 4. Live size and cost

After each call the server sends `{ chat, seq, model, cost, used, window }`.

- **Cost**: `cost` is the sum of the open turn's calls that `turn_ended` does not have yet. The bar shows saved cost plus `cost`: "$1.24 so far". Before the first call ends it keeps "Cost shows after this reply" (or "$1.00 + this reply").
- **Size**: `used` of the chat's own last call only. Helpers, reviews and learning never set it. In a turn it is worded "at least 43% full", since tool results come after the call.
- **End of the turn**: the saved `usage` and `turn_ended` rows are final. A live figure is dropped as soon as a newer saved row has replaced it, by comparing `seq`. So a cost is never added twice, even for one frame.
- **Reload in the middle of a turn**: the server holds the last live figure of each chat in memory and sends it right after `replay_done`. The page shows the same figure as before the reload. With no live figure held (Reins itself was restarted) the page shows the saved figures.
- **Not added live**: reviews, learning and background helpers. Their own rows (`by: 'review'`, `by: 'learn'`, `bg_ended`) already add their cost.
- **Readers of the `usage` row** (`usageOf`, `contextSize` in settings.ts:292, Discord, CLI): not touched. No row is added and none changes shape.

## 5. Tasks

Rules for all: write the tests first and see them fail, and name in the report which ones failed first. Temp homes only, headless only, never `~/.reins`. Keep CRLF. No em dash in new text. Builders do not edit `no-kind-branch.allow.json`; they list the new lines and the lead runs `E:/bench/allow-sync.py` at merge. Run one test file at a time with `npx vitest run <file>`.

### T1. The engine reports each call (wave 1)

**Files**: `loop/engine.ts`, `loop/store.ts`, `mods/types.ts`; new `test/loop-calls.test.ts`; `test/loop-resume.test.ts:100` (add `at: expect.any(Number)`).

**Changes**
- `mods/types.ts` `EngineHost` (22-75): `onCall?: (c: UsageCall) => void`.
- `loop/store.ts`: `UsageLine.at?: number`. `usageOut` writes it. `usageFrom` keeps it when it is a whole number above 0 and drops it otherwise; a bad `at` never makes a line damaged. `appendUnknownSpend(model, at?)` writes it.
- `loop/engine.ts`: `let lastAt = 0` and one function `tell(spent, usage | undefined, size?)`. It sets `lastAt = Math.max(Date.now(), lastAt + 1)`, calls `h.onCall` inside `try/catch`, and returns `lastAt`. Call it right after the three `charge` sites: 842 (with `used` worked out as at 765, and `window`), 690 (no size), 447. Pass the time to the save at 868, 694, 701 and 448. When the usage is unknown, the token fields are left out.
- The copied replies at 702 get no `at` and no call: they are not calls.

**Tests that fail first**: three calls in one turn give three `onCall`s before the turn ends, with rising `at`, and their costs add up to the turn's cost; each `at` equals the one on its saved line; a reply with no usage has no token fields and no `cost`; a dropped call gives one unknown call; a compress gives one call with no `used`, and the copied replies give none; an `onCall` that throws does not change the turn; a file from before this change loads with the same total.

**Done when**: those pass, and `loop-resume`, `loop-compact`, `loop-cost` pass.
**Before / after**: calls reported during a 3-call turn: 0 / 3.

### T2. The table and the report (wave 1)

**Files**: `store.ts`; new `usage-report.ts`; new `test/usage-table.test.ts`.

**Changes**
- `openStore` schema (238-293), new tables only, so an old database needs no column change:

```sql
create table if not exists usage_calls (
  id text primary key, at integer not null, day text not null, chat text, cwd text, who text not null,
  provider text not null, model text not null, input integer, output integer, cache_read integer, cache_write integer,
  cost real, sure integer not null);
create index if not exists usage_calls_read on usage_calls(day, model, who, chat, cwd, input, output, cache_read, cache_write, cost);
create table if not exists usage_files (conv text primary key, size integer not null);
```

- Store methods: `addCalls(rows: UsageRow[])` (`insert or ignore`, one transaction; `day` is the **local** day of `at`, made here and nowhere else), `usageSums(from, to, who?)`, `usageFile(conv)`, `putUsageFile(conv, size)`. The `unsure` count reads the table itself (`sure` is not in the index) and only when the range has any.
- `addCalls` swallows a failed insert the way `appendLog` does (443-458): a full disk never breaks a turn. The next backfill picks the call up from the file.
- `redactingStore` (145-228) spreads `...store`, so **every new method must be wrapped by hand**. `addCalls` drops a row whose `id` or `chat` holds a key, and saves `cwd` as null and `model` through `r()` when they do. `usageSums` results go through `r()`.
- `usage-report.ts`: `report(store, { days, who, now, labelOf })` gives a `UsageReport` without `filling`, `unread` and `catalogAt`. The `who` words live here in one `Record<Who, string>`. `days` other than 7, 30, 90, or an unknown `who`, is refused with plain words.

**Tests that fail first**: the same row twice counts once; a null cost adds to `noCost` and not to `cost`; 7 days means today and the 6 before it, in local time (a call at 23:59 and one at 00:01, and a day the clocks change); the filter changes `days`, `chats` and `folders` but not `who`; a chat's rows stay after `deleteSession`; a folder with a known key in it is saved as null; an insert that fails does not throw; a database made by today's `openStore` opens and gains the tables; no column can hold message text (the column list is pinned).

**Done when**: those and `store.test.ts` pass. The builder also runs a made-up 20,000-row table once and reports the time; that is a figure for the report, not a timed test.
**Before / after**: reading 90 days: over 1.1 s from the files / target under 200 ms at 20,000 rows.

### T3. Prices for models that `mod.json` does not list (wave 1)

**Files**: `engines.ts`, `catalog.ts`, `serve.ts`, `cli/serve.ts`; new `model-fill.ts`; new `test/model-fill.test.ts`; `test/catalog.test.ts`.

**Changes**
- `model-fill.ts`: `withCatalog(manifest, model, models)`. When `manifest.models` has the id, or the catalog does not, it returns the **same object**. Else a copy with one more row: `id`, `label`, `context`, `maxOutput` (the catalog's `output`), `price`. The price is left out when the catalog price has `tiers` (one flat price would be wrong) or when the provider has a default price of its own (`p.price` wins, as in cost.ts:14).
- `makeEngineFrom` (223) gets a 5th optional argument `models?: (catalogKey: string) => CatalogModel[]` and passes `withCatalog(found.manifest, rest.model ?? found.manifest.defaultModel, ...)` to `loopEngine` (233). **`generationOf` at 227 keeps reading the original manifest**, or `send.ts` would refuse the call. `accepts` is not filled.
- `checkEnvFrom` (271) gets the same argument as its 3rd, optional; `priced` (299) reads the filled manifest through `priceOf`. The comment at 269 changes with it.
- `serve.ts`: make the catalog before `startServer` and call `o.makeEngine(consent, (k) => catalog.models(k))`. `ServeOptions.makeEngine` (19) and `cli/serve.ts:29` pass it on.
- `catalog.ts`: `refresh(maxAge = TTL_MS)`; `run` compares the file's age with it. `maxAge` 0 also skips the 5-minute back-off, since a person pressed the button. Add `writtenAt(): number | undefined` (the file's time). A refresh already under way is shared, as now.

**Tests that fail first**: a model only in the catalog gets a cost, a window and `max_tokens` 128000 in the request that is sent; the same with `priced` true; a listed model's row is not changed even when the catalog differs (this pins section 0.6); a price with tiers gives an unknown cost, never 0; a model in neither place gives an unknown cost; the call is still sent (generation is the same); `refresh(0)` fetches a fresh file again and `refresh()` does not; a failed `refresh(0)` keeps the old data.

**Done when**: those pass, and `catalog`, `p-pins`, `run-start-checks`, `mods-keys` and `provider-switch` pass.
**Before / after**: 1 M input tokens on a catalog-only model: cost unknown, `max_tokens` 4,096 / cost $4.00, `max_tokens` 128,000.

### T4. The backfill (wave 1)

**Files**: new `usage-backfill.ts`; new `test/usage-backfill.test.ts`. It gets its store as an argument typed in this file (the T2 methods plus `listSessions` and `readLog`), so it builds before T2 lands.

**Changes**: `startBackfill({ dir, store, redact, log })` returns `{ progress(), stop(), done }`.
- List `<dir>/conversations/*.jsonl`. Skip links and any file whose size equals `usage_files`. Newest first, so the last 7 days are right soonest.
- Read line by line (`readline` over a stream) and take only lines with `usage` or `t: 'usage'`. Check numbers with the bounds of loop/store.ts:33-35. Skip a line that is all zero **with cost 0** (a copied reply, engine.ts:702). A line that is all zero with **no** cost is an unknown call: tokens null, cost null.
- Id: the line's `at` when it has one, else `L<line number>`. Files are only ever added to, so a line's number does not change.
- Time of an old line, first match wins: its tool call id in `session_log`; the same text in the **same chat**; the time of the nearest dated line in the file; the file's time. The last two are `sure: false`.
- Chat: from `sessions.engine_session_id`, else from the row that held the tool id or the text. For a file with no known chat, a text match counts only when it is the single match, or the nearest in time to the file, and it is then `sure: false`.
- Who: from the matched row's `step`: `review`, `helper-…`, any other step is a playbook step. No step: the chat itself, or `scheduled` when its title starts with "Scheduled: " (the test the app uses, Rail.tsx:14). No match: `learn` when a `turn_ended` with `by: 'learn'` is within 5 s of the file's time, else `other`.
- Rows are written per file, and `putUsageFile` runs only after the file's rows are in. Wait one `setImmediate` between files, between chats, and every 200 lines. One file that cannot be read is counted in `unread` and the rest go on.
- Never keep or log a text: it is compared and dropped.

**Tests that fail first** (made-up home): each of the four time rules, with its `sure`; the same text in two chats goes to the right one; a review, helper, step, learning, scheduled and unknown file each get their `who`; a second run reads no file; a file that grew adds only its new lines; a call already added live is not counted twice; copied replies are skipped and unknown calls are kept as unknown; a torn last line and an unreadable file do not stop the rest; `stop()` ends it; no saved value holds a word of the test's messages.

**Done when**: those pass, and the report gives the longest time the loop was held on a made-up 1.5 MB file.
**Before / after**: old calls in the table: 0 / all 822 of the fixture set.

### T5. The page (wave 1)

**Files**: new `packages/app/src/UsagePage.tsx`, `usage-page.css`, `usageReport.ts` (pure: sums, axis, columns, words), `PageParts.tsx`; one entry each in `App.tsx`, `Activity.tsx`, `viewHash.ts`, `commandBar.ts`, `icons.tsx`; new `test/usageReport.test.ts`, `test/usagePage.test.ts`; `test/commandBar.test.ts:34`, `test/viewHash.test.ts`.

**Changes**
- `App.tsx` after 716, the only edit there besides the import: `) : side === 'usage' ? ( <UsagePage chats={st.sessions} onOpen={select} />`.
- `Activity.tsx` 7 and 9-17, `viewHash.ts` 3, `commandBar.ts` 52: add `usage`. `schedule` is missing from `viewHash.ts` 3 today, so a reload of that page loses its place; that is not this job, so report it and leave it.
- The page as in section 3. It calls `get('/api/usage?days=30&who=…')` itself, so `api.ts` stays with T6. An answer that comes back after a newer question is dropped.
- Token sums are input + output + cache read + cache write. Money words come from `unknown.ts` (`money`), token words from `usage.ts` (`tokens`).
- The columns are `div`s with heights in percent, colours by class. Reduced motion: there is no motion.

**Tests that fail first**: axis tops for 0, 1, 7, 1.2 M and 0.004; every day of the range is there, also with no calls; seven models give six colours and "Other models" with the right sum; "At least" and "Not known" appear for unknown costs and "$0" does not; loading, empty, failed and failed-with-old-numbers each give their words, and the first and third show no digit 0; **Try again** asks again; a row opens its chat; a deleted chat has no button; every number of the graph is in its table; the raw error text is not on the page.

**Done when**: those pass, with `no-style-literal.test.ts` and `plainWords.test.ts`.
**Before / after**: ways to see 30 days of use: none / one page.

### T6. Live figures in the status bar (wave 1)

**Files**: `packages/app/src/api.ts` (143 only), `StatusBar.tsx`, `shell.ts`; new `live.ts`; new `test/live.test.ts`; `test/shell.test.ts` 25-34.

**Changes**
- `live.ts`: a map of `LiveCall` by chat with `subscribe` and `get`, read with `useSyncExternalStore`, and a pure `liveOf(rows, live)`. It gives no cost when a `turn_ended` (except `by` review or learn) or `turn_failed` row is newer than `live.seq`. It gives no size when a `usage` or `compacted` row without a `step` is newer.
- `api.ts stream()`: make the EventSource, empty the map, add the `call` listener, return it. `App.tsx` needs no edit.
- `StatusBar.tsx` 24-31: while busy, a live size replaces `usageOf` for `contextWords` only, with `stale: true`. `shownModel` keeps reading the saved rows.
- `shell.ts` `statusItems`: `extra.live?: { cost: number; noCost?: true }`. Busy with a live cost: `${brief(sess.cost + live.cost)} so far`, title "What this chat has cost so far. The reply is still going." With `noCost`: the words used today for an unknown cost. With no live cost, all words stay as they are.

**Tests that fail first**: "$1.24 so far" for 1.00 saved and 0.24 live; the final row hides the live cost and the total does not jump; a review's cost row does not hide it; a compress row that is newer wins over the live size; a live call with no price reads as unknown, not as 0; an idle chat ignores a live figure left behind; the pinned words with no live figure are the same as today.

**Done when**: those, `usage.test.ts` and `shell.test.ts` pass.
**Before / after**: the bar's words after the first of 3 calls: "Cost shows after this reply" / "$0.01 so far".

### T7. Wiring (wave 2, one builder, after T1 to T4)

**Files**: `session.ts`, `server.ts`, `cli/run.ts`; new `test/usage-wire.test.ts`.

**Changes**
- `session.ts`: `MakeEngine` (72-90) takes `onCall?`. `SessionDeps.onCall?: (c: ChatCall) => void`. One helper `callsOf(who, joins)` returns `{ onCall }` with this chat's id and folder. Used at all five engine sites:

| Site | who | joins |
|---|---|---|
| 574 main chat | `scheduled` when the chat's title starts with "Scheduled: " as the call is made, else `chat` | yes |
| 1170 `openSubagent` (new last argument, default `step`) | `step` | yes |
| the same, called at 2887 | `helper` | not when in the background |
| the same, called at 2364 | `review` | no |
| 2176 `askQuiet` | `chat` | yes |
| 2443 `learnQuiet` | `learn` | no |

- `cli/run.ts` 88 and 102: `onCall` writes to its own store with `who: 'step'` and no chat. 65 and 28 get the catalog's saved copy (`createCatalog({ file })`, no fetch), so prices are the same as in the app.
- `server.ts`:
  - `deps.onCall`: `addCalls`, then the live figure. `checkEnvFrom` at 703 and `deps.priced` at 828 get the catalog, the second through `withCatalog`.
  - Live: `Map<chat, LiveCall>` and `Map<chat, newest seq>`, the second kept by `onRow` (703). A call that `joins` adds its cost; a `who` of `chat` or `scheduled` sets size and model. In `onRow`: a `turn_ended` whose `by` is not `review` or `learn` takes its cost off (never below 0) and sends the figure again; `turn_failed` and idle remove it.
  - `stream()` (2232): send every held figure after `replay_done` (2247), then on each change, with the `only` check of 2244. Unsubscribe at 2255.
  - `GET /api/usage`: `report(...)` plus the backfill's progress and `catalog.writtenAt()`. Bad input gives 400 with plain words. A failed read gives 500 with "Reins could not read your usage." and never an empty report.
  - `POST /api/usage/prices`: `await catalog.refresh(0)`; when `writtenAt` did not move, 502 with the words of section 3.
  - When a call's model is in neither `mod.json` nor the catalog: `void catalog.refresh(3_600_000)`. The file's age is what holds it to once an hour.
  - Boot (after 2660): start the backfill once the server listens, not awaited. Stop it on close, before the store closes.

**Tests that fail first** (`bootLoop`, `openStream`): a 3-call turn sends three `call` events before `turn_ended`, with rising costs; the saved log has the same rows as before this change; a stream opened after call 2 gets call 2's figure after `replay_done`; a review and a learning pass land in the table under their own `who` and add nothing live; a foreground helper adds its cost live and not its size; a background helper adds nothing live; a stream with `only` gets no other chat's figure; `/api/usage` equals the sum of the `turn_ended` costs for a chat with a helper and a compress; a store that throws gives 500 and not zeros; the answer holds no word of the messages and no title; a CLI run is in the table with no chat; a restart does not change the totals.

**Done when**: those pass, with `server.test.ts`, `session` tests and the Discord and CLI host tests unchanged.
**Before / after**: live figures in a 3-call turn: 1, at the end / 3.

### T8. Proof in the browser (wave 3)

**Files**: new `test/usage.browser.test.ts` after `running.browser.test.ts`: headless, temp home, built app.

**Checks**: a home with 119 made-up files and 822 calls; the page shows its totals **within 300 ms** of the click, once the backfill is done (median of 5; the report gives all 5); opened during the backfill, it shows what it has and the "Still counting" words, and ends at 822; 7, 30 and 90 change the numbers; a chat row opens that chat; Tab reaches every control and the graph's table; the server answering 500 gives the words and **Try again**, which then works; a held second call shows "so far" in the bar, a reload keeps the same figure, and the end shows the final one. Shots in light and dark, wide and at 900 px, for the lead to look at.

**Done when**: it passes three times in a row. The lead then opens the real page and compares the 90-day total with section 0.1.

## 6. Waves

| Wave | Tasks | Shared files |
|---|---|---|
| 0 | The lead commits `usage-types.ts` | none |
| 1 | T1, T2, T3, T4, T5, T6 together | none: `store.ts` is T2's and `loop/store.ts` is T1's; `api.ts` is T6's |
| 2 | T7 | alone on `session.ts`, `server.ts`, `cli/run.ts` |
| 3 | T8 | none |

T5 and T6 use made-up answers of the wave 0 types until T7 lands.

Gate: `npm run typecheck`, `npm run lint`, `node scripts/test-affected.mjs`, and `npm run build` before T8. No test opens a window or moves the mouse.

W53 changes the app shell at the same time. Merge the two with care at `App.tsx`, `Activity.tsx`, `StatusBar.tsx` and `icons.tsx`. Whichever lands second fixes the clash; W55's part in each is small.

## 7. Open choices, with a pick

| # | Choice | Pick |
|---|---|---|
| 1 | Which cache read price is right (0.6) | The lead checks the price page before T3 merges. Until then `mod.json` stays |
| 2 | If it is wrong, price the old calls again? | No. The saved cost is what every chat already shows. If the lead wants it, it is one update of the table, done once and said on the page |
| 3 | A chat that was already open when a new price arrived | It stays unknown until its engine opens again (a model switch or a restart). New chats are right at once |
| 4 | Does a chat that already had an unknown call become known? | No. One unknown call makes its total "at least", and that is true |
| 5 | Over 100,000 calls in the range | The page would take over 1 s and hold the server that long. Leave a `ponytail:` note at `usageSums`; the fix is one summary row per finished day. It is about ten times today's use |
| 6 | A renamed scheduled chat | Its later calls count as his own. The rail has the same limit today |
| 7 | First view | 30 days, everything, tokens |

## 8. Left out on purpose

- Export, custom dates, limits and alerts, and a guess of next month's cost: not asked for.
- Pictures, voice and other paid tools: they have no token counts and go to `media_spent` rows. The page says so.
- Reasoning tokens as a column: they are part of output and would look like an extra.
- Dates on old lines in the files: the files are not rewritten; only the table holds the found day.
- A live graph: the page reads again when it is opened.
- A saved row for each call: the live event does the job.

## 9. Before and after

| | Before | After |
|---|---|---|
| Use over 7, 30, 90 days | Not possible | One page |
| Time to show | Over 1.1 s if read from the files | 300 ms or less (goal, proved by T8) |
| Old calls with a real time | 0 of 822 | About 809 of 822, the rest marked |
| Size and cost in a turn | Once, at the end | After every call |
| Extra saved log rows per call | 0 | 0 |
| Opus 5.6 and Sonnet 5.6 | Cost and window unknown, answers cut at 4,096 tokens | Cost and window known, 128,000 |
| Unknown cost | Said as unknown | Said as unknown, and counted |


## Lead fixes after the review (these win over the rest of the plan)

packages/server/src/usage-types.ts is committed with these changes: `UsageRow` is `CallRow`, `chats` rows with no chat carry `who`, `folders` is gone.

- BLOCKING 1 (T7), 2 (T6 and T7), 3 (T2 and T4), 4 (T2 and T5): do each fix as the review says, with the test it names.
- NON-BLOCKING: all of "Wrong or unsafe details" accepted. The lead checks the real page headless.
- Tests that already pass today are kept and called guards, not fail-first tests.
- Left out: the by-folder table, the "Show" filter, the Tokens / Cost switch (the tooltip and the table carry cost), and "Check prices now" with its POST route. Keep the "Prices checked" line.
- T3 also proves, with a test, that claude-opus-5-6 and claude-sonnet-5-6 get their full longest answer (128,000) and window from the catalog, not 4,096.
- Do not touch the cache read prices in mod.json: the lead checks them.
- Tests: only the files your task names or touches, one file at a time (CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=forks --maxWorkers=1), not test-affected over everything.

The review, verbatim:

# W55 plan review

## Verdict: not ready, fix 4 things first

All four are small edits to the plan text. The approach holds: one `onCall` hook, one table, one live event. Both owner asks are covered, no two tasks in a wave share a file, and almost every file and line reference I checked is right.

I only read code. I ran no tests and did not re-measure section 0. I did not check the catalog cache, provider prices, `claude-sub-mod.test.ts:50, 55` or `anthropic-messages/index.ts:17`.

## BLOCKING

**1. A side question overwrites the chat's live size.** `w55-plan.md:285` and `:291`, `session.ts:2162-2176`
- `askQuiet` is marked `who: 'chat'`, and the server sets size and model on any `chat` or `scheduled` call.
- A web search, a page question or the goal judge would replace "43% full" with the size of a tiny one-off call on another model. That contradicts `:155`.
- **Fix:** only the main site (`session.ts:574`) passes `used` and `window`; `callsOf` drops them everywhere else. Add a T7 test: an `askQuiet` call in a turn adds its cost and leaves the size alone.

**2. A zero live cost is left behind after each reply.** `w55-plan.md:291`, `:262`, `:265`
- After `turn_ended` the server takes the cost off and sends the figure again, with a `seq` at or after that row. The client's rule then keeps it.
- From the second message on, the bar says "$1.24 so far" before any call has ended, not "$1.24 + this reply" (`:154`). An old `noCost` flag stays too.
- The total also dips for a moment. `App.tsx:193-199` holds rows for 16 ms, but the `call` event applies at once. That breaks "not even for one frame" (`:156`).
- **Fix:** on `turn_ended`, if what is left is about 0, delete the held figure and send nothing; the client already hides the old one by `seq`. Send again only when another track still has cost open, and do it after the `subs` loop in `onRow` (`server.ts:703`). Test the second message of a chat.

**3. A failed table write can lose calls for good.** `w55-plan.md:197` with `:233`
- `addCalls` swallows a failed insert, so the backfill cannot tell. It then runs `putUsageFile`, and the file is skipped from then on with `unread` at 0.
- **Fix:** `addCalls` returns true or false. The live path ignores it. The backfill writes `usage_files` only on true, and otherwise counts the file as unread. Test it with one failing insert.

**4. The report cannot tell "From the command line" from "Not known".** `w55-plan.md:110` with `:146`
- `chats` rows carry only `chat: string | null`. The page needs `who` to choose the words, and this type is frozen in wave 0.
- **Fix:** add `who?: Who` to the rows with no chat and group those by `who`, or use one wording for both.

## NON-BLOCKING

**Wrong or unsafe details**
- **Name clash, engine:** `tell` already exists in the same scope (`loop/engine.ts:560`), so T1's `tell` will not compile. Use `report`.
- **Name clash, store:** `store.ts:6` already imports a `UsageRow` from `growth-types.ts`. Call the new one `CallRow` in wave 0.
- **Line reader (`:228`):** as far as I know, Node's `readline` also splits on U+2028 and U+2029, which `JSON.stringify` leaves raw. Such a line would break and its call would be lost. Split on byte `0x0a`, as `loop/store.ts:400` does.
- **Backfill cost at each start:** any chat used since the last start has a grown file, so the plan as written can re-read the engine rows (about 500 ms) every time. Read logs only when a changed file has usage lines without `at`, and only that chat's log when the chat is known.
- **File size race:** save the size taken before the read, not after.
- **Wording:** `brief(0.01)` gives "$0.010", so `:270` should say "$0.010 so far".

**Real window**
- `:309` has the lead open the real page on the owner's data. No test does this, but it is a real window. Compare the 90-day total through `GET /api/usage` or a headless page.

**Tests listed as "fail first" that already pass today**
- T1: an old file loads with the same total.
- T3: a listed model's row is unchanged, a model in neither place has an unknown cost, and the call is still sent.
- T6: the words with no live figure are unchanged.
- T7: the saved log has the same rows.
- Keep them, but label them as guards, so the "name which failed first" rule (`:163`) stays honest.

**Can be left out**
- **By folder table:** the brief says "folder or chat" with rows that open the chat. Folder rows open nothing.
- **"Show" filter:** "Who used it" already shows learning, reviews, helpers and scheduled chats apart.
- **Tokens / Cost switch:** not asked for. The tooltip and table can carry cost.
- **"Check prices now" and its POST route:** the hourly `refresh(3_600_000)` for an unknown model already covers the forced refresh in the brief. Keep the "Prices checked" line.

**Checked and fine**
- The generation check still reads the original manifest, so the T3 price fill will not make `send.ts` refuse calls.
- A named `call` event does not reach the CLI (`cli-host.ts:62`).
- The live insert runs before the line is saved, so the shared id prevents double counting.
- `usageOf`, `contextSize` and Discord see no new rows.