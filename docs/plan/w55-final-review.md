# W55 final review

**Verdict: ready to merge, nothing blocking.** Fix non-blocking 1 to 3 first; each is a few lines. I only read code and T8's shots. I ran no tests, and I did not open the owner's data or the provider's price page.

## BLOCKING

None.

**The four plan-review points are fixed, each with a test that would fail without the fix:**

| # | Fix | Test |
|---|---|---|
| 1 | Only the main engine passes a size (`session.ts:575`, `:599`) | `usage-wire.test.ts:260`, `:299` |
| 2 | Nothing left: the figure is dropped and nothing is sent (`usage-live.ts:41`), after the streams have the row (`server.ts:721`) | `usage-wire.test.ts:79`, `:312`; `live.test.ts:48`, `:68` |
| 3 | `addCalls` returns false, and the file size is then not saved (`usage-backfill.ts:245`) | `usage-backfill.test.ts:194`; `usage-table.test.ts:130` |
| 4 | Rows with no chat carry `who` (`usage-report.ts:46`) | `usage-table.test.ts:87`; `usagePage.test.ts:95` |

**Also right in the code:**
- **Double counting:** the live row and the saved line share one id. Copied replies are skipped, and retries that may have been billed count as unknown calls.
- **Days and unknowns:** days are local calendar days. Unknown cost is `null`, and the page says "Not known" or "At least".
- **Secrets:** the table has no text column, the route returns no title or message, and the backfill logs only a file id and an error code.
- **Prices:** both mods have $0.20 and $0.10 (`claude-sub/mod.json:49-50`, `catalog/anthropic/mod.json:19-20`). The 5.6 models get price, window and 128,000 from the catalog.
- **Rules:** I found no new default limit, and no mod name outside its folder in the new code.

## NON-BLOCKING

**Fix before merge**

1. **Useless 5 MB downloads.** `server.ts:677`
   - A provider with no `catalog` key counts every unlisted model as unknown. LM Studio and Ollama list no models, and `chatgpt-sub` has no key either.
   - Using such a model fetches the price list up to once an hour, and it can never help.
   - **Fix:** add `man?.catalog &&` to the condition.
   - **Test:** see the price refresh row in the table below.

2. **A dollar limit can wrongly refuse a chat.** `server.ts:849` with `session.ts:1131`, `:1056`
   - `deps.priced` reads today's catalog, but an open engine keeps the prices it was opened with.
   - If the price arrives after the engine opens and before its first call, a chat with a limit is refused with "has no price". This repeats until the engine reopens. It is new in this branch.
   - **Fix:** remember `deps.priced(...)` in `getEngine`, and let `dropIfStale` drop the engine when it changes.
   - **Test:** open with `priced` false, turn it true, send a message, and expect a second `makeEngine`.

3. **The chosen range is almost invisible.** `usage-page.css:6`
   - In `usage-light-900.png` and `usage-dark-900.png`, 90 days looks nearly the same as the other two.
   - **Fix:** use the existing `.seg` style (`app.css:68`).

**Can wait**

4. **Stopped replies are not counted.** `loop/engine.ts:399`, `:405`, `:562`. A reply stopped after the provider began to answer may be billed, but it is neither counted nor marked unknown. Main does the same. Smallest fix: a line in `noteLines`, "Replies you stopped are not in these numbers."
5. **Old chats are re-read at each start.** `usage-backfill.ts:180`. A chat from before W55 that is still in use has its whole log read again after every restart. If `usageFile(conv)` is already set, skip lines with no `at`; they are in the table.
6. **"Still counting" can stay forever.** `usage-backfill.ts:156-158`, `:256`. If `listSessions` throws, `done` stays 0 and the page asks every 2 s. On failure, add the rest to `unread` and set `done = total`.
7. **Two speed figures are not proven.**
   - The backfill's longest hold (50 to 152 ms) used a fake store, without SQLite or redaction. A big real chat log is read in one go and may take longer, once.
   - T2's 20,000-row read took 28 to 473 ms on a busy machine, so the 200 ms target is not shown.

## T7's untested parts

| Part | Can it really break? | Smallest test |
|---|---|---|
| Catalog in the server's limit checks | **Yes, the most important.** If the wiring is lost, a chat limit is no longer held between the calls of a turn on a 5.6 model, and a scheduled job with a cap is refused (`server.ts:2363`) | `bootLoop` with a catalog-only model, a tiny `chatCapUsd` and a two-call turn: expect one request and a `usd-stop` row. `bootLoop` must first pass the catalog to `makeEngineFrom` (`http-helpers.ts:228`) |
| Catalog in `reins run` | Yes, quietly: unknown cost, and answers cut at 4,096 | In the existing `reins run` test, write `models-dev-cache.json`, use a catalog-only model, and expect `noCost` 0 |
| Price refresh for an unknown model | Yes, it is wrong now (item 1) | A stub catalog that records `refresh` arguments: `3_600_000` once with a catalog key, never without one |
| Playbook steps in a chat | Unlikely: it is the default argument at `session.ts:1167` | A playbook with one subagent step: expect 1 `step` call, and a total equal to the `turn_ended` costs |

## Can be deleted

- **`cwd` in the usage table, its index, `usageSums` and the report's `chats` rows.** The page never reads it since the by-folder table was dropped. Do it before release, while no real database has the column.
- **The `maxAge` 0 case in `catalog.ts:94-95` and its tests** (`catalog.test.ts:187`, `:196-197`). Nothing calls it since "Check prices now" was dropped.
- **Two stale comments:** "whatever the filter" (`usage-types.ts:18`), and "a model whose window is only in the catalog never auto-compresses" (`session.ts:1298`), which is no longer true.

I had no write tool here, so this review is printed only and no plan file was made.