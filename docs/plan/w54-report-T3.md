# W54 T3 report: the mod

## What changed

All paths are under `packages/server/`.

- `src/mods/cua-driver/mod.json`: the `optIn` tool mod `cua-driver`, one tool `computer`, order 112.
- `src/mods/cua-driver/steps.ts`: `parse`, `typed` (what the saved-key check reads), `words` (the card), `toDriver`. No I/O.
- `src/mods/cua-driver/index.ts`: download at `activate`, driver spawned directly and ended with `kill()`, hold, Esc watch, Stop, 90 s limit per call. Driver and chat state are at module level.
- `src/mods/cua-driver/esc.ps1`: the low-level keyboard hook.
- `src/mods/cua-driver/download.ts` (T2's file, one line): a type cast on the response body. The app typecheck includes `mods/*/index.ts`, so once `index.ts` imported it, `tsc -p packages/app` failed on it.
- `test/cua-driver.test.ts` and `test/fixtures/cua-fake.mjs` (a fake driver, and a fake Esc watch behind `--esc`).

Review fixes 1, 2, 3, 4 and 6 are in, each with its test. Fix 5: the "no mod problems" suites load again.

**`no-kind-branch.allow.json`: no lines needed.**

## Tests

| File | Result |
|---|---|
| `cua-driver` (new) | 34 passed. Before the code, the file failed to load (`Cannot find module .../cua-driver/index.js`), so the tests were not seen failing one by one. Two failed on the first run with code: a test time limit that was too short, and a broken Esc watch answering with the Stop words (fixed in the code) |
| `cua-driver-download` | 14 passed |
| `holds` | 1 passed |
| `computer-tool` | 7 skipped: it needs `REINS_REAL_DESKTOP=1`, which was not set |
| `mods-opt-in` | 7 passed |
| `mods-keys` | 96 passed, 1 skipped |
| `provider-switch` | 28 passed |
| `w2-pack-views` | 5 passed |
| `pack-customize` | 25 passed |
| `run-start-checks` | **55 passed, 1 failed** |
| `core/test/no-kind-branch` | 30 passed. Under load it needed `--testTimeout=180000`, and Vitest then also printed one `Timeout calling "onTaskUpdate"` error |

**The one failure:** `run-start-checks`, "a subagent on a provider whose key was removed pauses its step with the missing-key words". `runFile` answers "Other has no key" before the test removes the key. It fails the same way with the whole `cua-driver` folder moved away, so this task does not cause it. I did not look further.

Both typechecks and eslint on the new files pass. `npm run build` passes and `dist/mods/cua-driver/` holds `esc.ps1`. The build's last step runs `reins doctor --no-probe`, which reads the default Reins home.

## Not checked (owner or lead)

- **`esc.ps1` was never run.** I only compiled its C#, without calling `Run`.
- **The real driver never ran as a server.** The fake follows `describe`, not real answers. Two things to look at first:
  - `read` sends the agent only the answer's text blocks. If 0.76.3 puts the tree only in the structured copy, the agent gets no tree.
  - `windows` and `open` take ids from `structuredContent.windows`.
- `mcp --direct`, `--no-overlay`, ignored cancels and the token counts are not checked against the real program.
- A hard kill of the server (apps the driver opened must survive it) has no test. Stop, tray Stop, Esc and chat close do.

## Done differently

- **For `describe` I downloaded the pinned zip** into a new temp folder (size and SHA-256 matched), ran only `describe`, with a temp `HOME` and telemetry off, then deleted the folder. Hermes' copy was not run.
- **Stop marks the chat's windows as old** instead of forgetting them, so `read` of the same id works at once. `do` is refused until then.
- **The Esc watch stays until the last chat closes** (review), so `halt()` does not end it.
- **`zoomed` works on click, double click, right click and drag only.** The driver has no `from_zoom` elsewhere.
- **`set_value` targets by role or name only.** The driver takes no `x,y` for it.
- `type_text` is sent with `literal: true`, else the driver may drop trailing tags and type other than the card says.
- `read` gives the picture unless `image: false`.
- The tool's schema lists only `tool`, `role`, `name` and `nth` for a step; the other fields are named in the text, to stay small.
- `windows` leaves out windows with no title.
- A read does not extend the 60 s hold.
- A changed `computer.cursor` setting takes effect when the driver next starts.
- Hidden characters are shown on the card, not refused (review fix 4).
- New files are LF on disk, as the Write tool made them (`core.autocrlf` is true, as T2 noted).

## For the README (T4 or the lead)

Lost while the mod is on: whole-screen screenshot, pointer move, focus, middle click, plain wait, `marks`, `capture_after`, the picture on the card, and the clear words for admin windows. Removing the mod brings the old tool back. Cancel, `--direct` and the token counts should be marked "not checked".
