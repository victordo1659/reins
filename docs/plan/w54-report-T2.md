# W54 T2 report: the download

## What changed

- New `packages/server/src/mods/cua-driver/download.ts`: `ensureDriver(home, signal?, o?)` returns the path of `cua-driver.exe` under `<home>/tools/cua-driver-0.76.3/`.
  - Address, size (33,423,121), SHA-256 and folder name are constants, taken from the plan.
  - A folder with the program is used as it is. A zip already in `<home>/tools/` is checked and used with no request. Otherwise it downloads to a `.part` file, stops when the file is longer than expected, and fails after 30 s with no new bytes.
  - The size and checksum are checked before unpacking. A wrong file is deleted.
  - It unpacks with `System32\tar.exe` into a temp folder, checks the program is in it, renames, then deletes the zip.
  - One download per home at a time, kept at module level. `signal` ends only that caller's wait. A failure is not remembered.
- New `packages/server/test/cua-driver-download.test.ts`.

For T3: `ensureDriver` and the type `DriverOptions` are exported. It rejects with plain words, ready to show.

## Tests

- `cua-driver-download.test.ts`: 14 passed. Before the code existed, the file failed to load (`Cannot find module .../download.js`), so no test ran. The tests were not seen failing one by one.
- `no-kind-branch.test.ts`: 30 passed (15 in each of its two projects). **No allow-list lines are needed.**
- `tsc --noEmit -p .`, `tsc --noEmit -p packages/app` and eslint on both new files: clean.
- One throwaway check, deleted afterwards: the real `System32\tar.exe` step on a small made-up zip in a temp home whose path has a space. It passed.

No build was run. Nothing reached the internet, and no driver was started.

## Done differently

- **The "already there" check looks for `cua-driver.exe`, not only the folder.** If the program is gone (an antivirus may take it), the folder is replaced by a new download.
- **Extra words the plan did not give:** `Reins could not unpack Cua Driver: <reason>. Try again.` The checked zip is kept, so the next call does not download again.
- **`o` also takes `arch` and `stallMs`,** for the platform and 30 s tests.

- **Line endings:** the three new files are LF on disk, as the Write tool made them. `core.autocrlf` is true, so what gets committed is the same as for the CRLF files beside them.

## Not done or not checked

- The real download, and unpacking the real 0.76.3 zip (that it has one top folder is taken from the plan's `--strip-components=1`). Owner check O1 covers both.
- Until T3 adds `mod.json`, the loader reports the `cua-driver` folder as having a problem, so the five "no mod problems" tests may be red (review point 5). They were not run.
