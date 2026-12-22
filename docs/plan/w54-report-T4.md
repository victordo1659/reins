# W54 T4 report: words and the comparison

## What changed

- `README.md`, "The computer (Windows)": the old frame, banner and `computer.overlay` words are replaced by the cursor and `computer.cursor`. New part "Cua Driver (optional)": adding it, the download and where it is kept, telemetry off, what asks, how to stop it, what the built-in tool does and this one does not, how to go back, and what is not checked yet.
- `CHANGELOG.md`: one entry under Unreleased.
- New `packages/server/test/fixtures/compare-form.ps1`: the WinForms window with the five tasks of section 7. It writes its state as JSON to the file it is given.
- New `packages/server/test/computer-compare.mjs`: the comparison. Without `--go` it only prints what it would do.
- New `packages/server/test/computer-compare.test.ts`.

**The script was not run with `--go`.** The form was never opened: it was only parsed by PowerShell (0 errors). So the form, the run of `reins ask`, and reading a real conversation file are untested.

## Tests

| File | Result |
|---|---|
| `computer-compare.test.ts` (new) | 8 passed. All 8 failed first, against an empty stub of the script |
| `m3-fix-c-guide-examples.test.ts` (reads README and CHANGELOG) | 23 passed |
| `m3-fix2-e3-guide.test.ts` (reads CHANGELOG) | 11 passed |
| `core/test/no-kind-branch.test.ts` | 30 passed (15 in each of its two projects) |

Both typechecks pass, and eslint on the two new script and test files passes. No build was run.

**No lines are needed in `no-kind-branch.allow.json`.**

## For T3 and the lead

The README describes T3 as the plan and the lead fixes say it will be. T3 is not in this branch, so check these against the built mod:

- the label `Computer (Cua Driver)`
- Stop ends only the driver, so opened apps stay open
- the 1,000 character card limit
- no `do` or `open` when the Esc watch cannot start
- `~/.cua-driver/config.json` is never changed

## Done differently

- **More refusals than the plan lists,** all before anything starts: the owner's own home or `REINS_HOME` (`ask --auto` leaves auto-approve on there), the mod on in the old home or off in the new one, and `--go` before the driver is downloaded (from the review).
- **`--effort` is an extra, optional flag,** so both sides can be given the same effort. Without it each home uses its own last one.
- **`--engine`, `--model` and `--cap` are required.** `--cap` is per run: 30 runs can cost up to 30 times that.
- **A run with no reply at all stops the whole comparison,** so a missing login does not fill the table with zeros.
- **The table has two extra rows,** the totals of each side over all tasks.
- **Counting:** `computer` calls are read from the conversation files, direct or through `reins_call`. Input tokens include cache reads and writes.
- **The two new script files and the test are LF on disk,** as the Write tool made them. `core.autocrlf` commits them like the files beside them. README and CHANGELOG are still CRLF.

## Before running it (O6)

1. `npm run build`.
2. Make two folders. Set up a login or key in each.
3. With `REINS_HOME` set to the new one: `reins mods add cua-driver`, start Reins once, wait for the download, close it.
4. `node packages/server/test/computer-compare.mjs --old-home <a> --new-home <b> --engine <id> --model <id> --cap <usd>`, then again with `--go`.

## Not done

- The older W33 entries under Unreleased in `CHANGELOG.md` still name `computer.overlay`, which no longer exists. The task asked for one entry, so they are left as they are.
- `docs/plan/w54-plan-brief.md` and `w54-review-brief.md` were already modified when this task started. They were not touched.
