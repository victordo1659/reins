# W54 final review

**Verdict: I found no blocking code bug, but don't merge until the driver check below has run.** All six review points are fixed in the code. What's unproven is the real driver's answers: if their shape differs, the mod covers a working tool with one that can't read.

I only read code. I ran no tests, and I had no tool to write the plan file or exit plan mode, so this message is the whole review.

## The six points

| # | Fixed at | Would its test fail without the fix? |
|---|---|---|
| 1. Owner's apps survive | `index.ts:46`, `:52`: direct `spawn`, plain `kill()` | Yes for Stop, tray, Esc and last chat close. **No test** for closing a chat mid-batch or a server restart |
| 2. Other chat's batch | `index.ts:229`: only the holder halts | Yes |
| 3. Read again after Stop | `index.ts:74`, `:210` | Yes |
| 4. One line per step | `steps.ts:115`, `:155` | Yes |
| 5. "No mod problems" tests | `mod.json` is there | T3 reports them green, except the known case |
| 6. `zoomed` | `steps.ts:30`, `:170` | Yes |

- **Restart:** a normal stop runs the closers, which use the same `kill()`. A hard kill relies on the measurement noted at `proc.ts:5`.
- **Stop:** the session's Stop does reach the mod's signal (`session.ts:409-415`).

## BLOCKING (a check, not a code fix)

**The real answers were never seen.** This is what breaks in `index.ts` if they differ:

| Line | Assumes | If not |
|---|---|---|
| 253-259, 202 | `structuredContent.windows[]` with numeric `window_id` and `pid` | No id is stored. The agent sees the list, but every `read` and `do` answers "Use windows first" |
| 188-191 | The control tree is in a text block | `read` returns empty text with no error |
| 194-196 | The picture is an `image` block with `data` and `mimeType` | The picture is silently missing |
| 192 | A failed step sets `isError` | The failure is returned as a normal answer |
| 188-198 | The driver hides password values | They go to the model. Reins has no filter of its own |

**Fix now (`index.ts:191`):** if a `read` has no text, throw `Cua Driver gave no text for this window.` Test it with a fake answer that has only `structuredContent`.

**Smallest check:** it lists windows and reads one, and prints only the shape. First open a window yourself with a dummy password such as `zzpass1` in a password box. Run `npm run build`, then `node shape.mjs <empty folder> "<part of the title>" zzpass1`. It downloads the 33 MB.

```js
import { spawn } from 'node:child_process';
import path from 'node:path';
const [dir, title, secret] = process.argv.slice(2);
const home = path.resolve(dir), own = path.join(home, 'tools', 'cua-driver-home');
const dist = 'file:///E:/coding/reins-wt-w54/packages/server/dist/';
const { openClient } = await import(dist + 'mcp/client.js');
const { ensureDriver } = await import(dist + 'mods/cua-driver/download.js');
const child = spawn(await ensureDriver(home), ['mcp', '--direct', '--no-overlay'], { windowsHide: true, env: { ...process.env,
  DO_NOT_TRACK: '1', CUA_DRIVER_RS_TELEMETRY_ENABLED: '0', CUA_DRIVER_RS_UPDATE_CHECK: 'false', CUA_DRIVER_RS_HOME: own, CUA_DRIVER_TELEMETRY_HOME: own } });
setTimeout(() => child.kill(), 60_000).unref();
const shape = (r) => console.log({ isError: r.isError, blocks: r.content.map((b) => [b.type, b.mimeType, (b.text ?? b.data ?? '').length]), structured: Object.keys(r.structuredContent ?? {}) });
try {
  const c = await openClient(child, AbortSignal.timeout(60_000));
  const l = await c.call('list_windows', {});
  shape(l);
  const w = l.structuredContent?.windows?.find((x) => x.title?.includes(title));
  console.log('window:', w && Object.entries(w).map(([k, v]) => `${k}: ${typeof v}`));
  const r = await c.call('get_window_state', { pid: w.pid, window_id: w.window_id, max_elements: 300, max_image_dimension: 1366, include_screenshot: true });
  shape(r);
  console.log('password in text:', JSON.stringify(r.content.filter((b) => b.type === 'text')).includes(secret));
} finally { child.kill(); }
```

**Pass:**
- `window_id` and `pid` are numbers.
- `read` has a long text block and an `image/png` block.
- The password line says `false`.

This doesn't cover `run_steps`, so the `isError` row waits for owner check O2.

## NON-BLOCKING

1. **Two processes can spoil the download** (`download.ts:75`, `:98`).
   - Every `reins` command loads the mods (`cli.ts:50`), so a terminal and the server can write the same `.part`. The checksum still stops a bad file from running, but both downloads can fail.
   - The slower one can also delete parts of a folder in use.
   - Fix: put the pid in the `.part` name, and return `exe` if it exists just before line 98.
2. **Commands can wait for the download.** With the mod on and no driver yet, even a short command stays open until the 33 MB finish.
3. **A title can still look like a new line.** Wide spaces (U+3000) aren't escaped, so they can push fake text onto the next visual line. Fix in `words()`: `title.replace(/[^\S\r\n\t]+/g, ' ')`.
4. **A password the agent types is shown.** It appears on the card and in the chat log. The plan accepts this and the README says to read the card, but it doesn't meet "password values never show". The owner should decide.
5. **Zoom may be shared between chats.** They use one driver, so another chat's zoom on the same app might move an approved `zoomed` click. Not checked.
6. **Remove leaves processes running.** The driver and the Esc watch stay until the last chat that used them closes.

**Ours and Hermes' copy:** the folder, data, telemetry and update settings are separate in the code. Two things rest on reading the driver's source: that `--direct` avoids the daemon, and that the shared `config.json` is never written (O4).

**README:** names, paths, Stop and the lost features match the code. Add:
- x64 only, 20 steps per call, and a 90 s limit per call.
- `computer.maxWidth` applies here too. `computer.cursor` applies the next time the driver starts.
- Windows without a title are not listed.
- Under "Not checked yet": the answer shapes, `esc.ps1` (never run), and that `config.json` stays unchanged.

## Can be deleted

- `docs/plan/w54-old-plan.md`.
- The JPEG cases at `index.ts:196` and `:249`, if the check shows PNG. For a JPEG-only model, line 249 asks for a picture that is then dropped.
- `computer-compare.mjs`, its test and `compare-form.ps1`, once the comparison is done.