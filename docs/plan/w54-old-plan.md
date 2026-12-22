# W54 "Computer use that is fast and exact": plan

Branch feat/w54-computer from main 37801aa. Worktree E:/coding/reins-wt-w54. Every Reins file:line below was read at 37801aa. HCU was read at commit 3dce91a (version 1.0.1) in E:/coding/hcu-ref, nothing was built or run. No test was run for this plan.

## 0. What was found

### 0.1 Why our tool feels slow and clumsy

| Cause | Where |
|---|---|
| One action per call, so a dialog with four fields is six or more model turns | index.ts:186-278, schema 284-306 |
| After an action the agent gets only `Click element 3 in "Notes".` To learn what happened it must pay for a screenshot or a whole list | index.ts:268-271 |
| Control numbers start at 0 again on every read. An old number then silently means another control | Native.cs:846, index.ts:133 |
| Nothing checks that the control is still the one the agent saw. The act only looks up a list index | Native.cs:446-450, 852-860 |
| A pixel is not tied to its image. If the window moved since, the click lands elsewhere | index.ts:138, coords.ts:8 |
| A control list has no size limit but 300 rows, and a value is sent whole. It can cost more than an image | index.ts:179, 215 |
| `wait` only sleeps | index.ts:218 |
| Two monitors are squeezed into one 1366 px image, so small targets are a few pixels wide | Native.cs:245, 266-267 |

### 0.2 Bugs that make it act wrongly today

All are fixed in this wave, for single calls too.

1. A click tries Invoke first (Native.cs:487). On a list or tree item Invoke can mean "open", so one click can open a file instead of selecting it.
2. The click climbs to two parents of any control (Native.cs:482). A click on a text box can press its parent.
3. Typing into a named control that takes no value falls back to posted keys, which go to whatever has the focus (index.ts:232, Native.cs:622), not to the named control.
4. Typing with no control named picks the first text box when none has the focus (Native.cs:536). In a web browser that can be the address bar.
5. UI Automation that takes over 3 s counts as "did not work" (Native.cs:432), then the same input is posted again. It can land twice.
6. A helper that dies in the middle of an input is started again and the input is sent again (helper.ts:115-122).
7. Foreground typing costs 40 ms a character (Native.cs:351-361) and a helper call is cut at 60 s (helper.ts:14), so about 1,500 characters is the most that can work.
8. The "front window" is the first one Windows lists (index.ts:121-125). An always-on-top window comes first there and may not be the one that gets the keys.
9. A card that was refused leaves its window behind (`c.shown`, index.ts:324), so the next, other call can be refused with "The screen changed".
10. A password box's value is not held back (Native.cs:836-840).

### 0.3 HCU, read against the README's claims

| Point | What the code and docs say |
|---|---|
| Batch | Up to 64 steps, waits add up to at most 60 s, the first failing step stops the batch (docs/MCP.md "act steps"; contract/tool_contract.go) |
| Diff | An `effect` line for each target, a `windows` line, then the changed controls (ax_semantic_diff.go). A partial read never proves that something is gone |
| Refs | Never reused. Each is looked up again in the live tree before input, else `stale_ref` |
| Layout guard | The window under the point must be the one in the last image, else `gui_frame_stale` (docs/ARCHITECTURE.md "GUI state model") |
| "After an unknown change" wait | Waits for a change, then 0.4 s of quiet (ax_wait_settle.go) |
| Background | No. On Windows it brings the target to the front and uses real mouse input (UiaProvider.Actions.cs:406, 451 and 183). The README says it "targets a desktop the agent has to itself" |
| Owner's Esc or mouse | I found no such stop in the Windows provider |
| Size | About 53,000 lines of Go and C#, without tests and vendored code |
| Scores | 80.86% against 71.89% on 111 Windows tasks at 50.6% lower cost, with GPT-5.4. Its authors' numbers. Its baseline is CUA Driver, not Reins, so they do not say how much we gain |

## 1. The choice: B, our own mod with their ideas

| | A. Ship HCU as an MCP mod | B. Bring the ideas in |
|---|---|---|
| Install | Two programs and a DLL. One of them carries the whole .NET runtime (its .csproj: self-contained, single file). I found no ready-made download mentioned, so size is not measured | A few more source files, no download |
| To build it | Go, .NET 8 SDK, PowerShell 7, Python 3 and LLVM (docs/PLATFORMS.md). This PC has no `go`, `pwsh` or `clang` on its path | Nothing new: Windows PowerShell compiles Native.cs as today |
| First call | Not measured | About 3 s as today (README.md, "The computer") |
| Owner keeps working | No | Yes, background stays the default |
| Esc, one chat at a time, fence, saved keys, card with a picture, drawn cursor | Outside our code. We would wrap or lose each | Kept |
| Upkeep | Follow a young project in two languages | About 900 more lines that we own (my guess) |

**B.** I agree with the lead. The gain comes from fewer model turns and from refusing stale targets, and both fit our helper. A loses background work and our stops, which the owner uses on the PC they sit at. C (both) gives the agent two tools for one job and doubles the upkeep. Anyone who wants HCU on a spare machine can add it as an MCP server today.

**Licence.** This plan takes ideas and copies no code. If a builder copies lines, that file gets HCU's MIT notice at its top and `packages/server/THIRD-PARTY-NOTICES.md` gets a "Hybrid Computer Use" section with the whole licence.

**What this does not promise.** Skydive's speed comes from a streaming model. We remove turns, we do not make a turn faster. Section 8 measures the result.

## 2. The tool's new shape

Still one tool, `computer`. Old calls take the same fields. Three actions are new: `batch`, `set` and `zoom`. `wait` can wait for something.

### 2.1 Schema

`required` stays `['action']`. A call with `steps` and no `action` is read as `batch`. Field descriptions stand once, at the top level, so the schema stays short.

```ts
const XY = { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } } };
const FIELDS = {
  window: { type: 'string', description: 'A window number or part of its title. Left out: the window of the control or the step before, else the front one.' },
  delivery: { type: 'string', enum: ['background', 'foreground'], description: 'background (default) leaves the user\'s mouse, keys and front window alone. Some apps ignore it (games, web pages, key chords like ctrl+s, focus). Ask foreground then: it uses the real mouse and keys.' },
  element: { type: 'integer', description: 'A control number from elements or from an answer. The best way to aim: it is checked before anything is sent.' },
  name: { type: 'string', description: 'A control by its whole name, for one that a step before brings up. Exactly one must match.' },
  x: { type: 'number', description: 'Pixels from the left of the newest image.' },
  y: { type: 'number', description: 'Pixels from the top of the newest image.' },
  image: { type: 'integer', description: 'The image x and y belong to, when it is not the newest.' },
  button: { type: 'string', enum: ['left', 'right', 'middle'] },
  double: { type: 'boolean', description: 'For click: a double click.' },
  from: { ...XY, description: 'For drag: where it starts.' },
  to: { ...XY, description: 'For drag: where it ends.' },
  dy: { type: 'number', description: 'For scroll: notches, positive is down.' },
  text: { type: 'string', description: 'type: adds this text. set: puts it in place of the value. wait: until a control shows it. elements: only controls that hold it.' },
  keys: { type: 'string', description: 'For key: for example enter, ctrl+s, alt+tab, win+r. Several keys in turn are separated by a space.' },
  title: { type: 'string', description: 'For wait: until a window with this in its title is open. The next steps go to it.' },
  settle: { type: 'boolean', description: 'For wait: until the window changes and is then still. Use it when you do not know what will come.' },
  gone: { type: 'boolean', description: 'For wait with title or text: until it is gone.' },
  seconds: { type: 'number', description: 'For wait: how long. With title, text or settle: the longest to wait (5).' },
};
const TOP = {
  action: { type: 'string', enum: ACTIONS, description: 'elements: the controls of a window, numbered. batch: do steps in order. screenshot: a window or a screen. zoom: a part of the newest image, larger. windows: list them. click, drag, move, scroll, type, set, key, focus: one step. wait.' },
  ...FIELDS,
  steps: { type: 'array', description: 'For batch: 1 to 20 steps, each an action (click, drag, move, scroll, type, set, key, focus, wait) with its fields. The first step that fails stops the rest. The answer says what ran and what changed.',
    items: { type: 'object', properties: { action: { type: 'string', enum: STEP_ACTIONS }, ...bare(FIELDS) }, required: ['action'], additionalProperties: false } },
  region: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } }, description: 'For zoom: the part, in pixels of the image.' },
  screen: { type: 'integer', description: 'For screenshot: a monitor number, or 0 for all in one image.' },
  after: { type: 'integer', description: 'For elements: go on after this control number. With element: after this many characters of its text.' },
  marks: { type: 'boolean', description: 'For screenshot: draw the control numbers on it.' },
  capture_after: { type: 'boolean', description: 'Add a screenshot to the answer of an acting call.' },
};
```

`bare` drops the descriptions. `STEP_ACTIONS` = click, drag, move, scroll, type, set, key, focus, wait. `ACTIONS` = today's eleven plus `batch`, `set`, `zoom`.

Description of the tool:

`Look at and use the computer (Windows). Start with elements: it gives the window's controls as numbers. Then send every step you already know in one batch, with a wait where something must open first. Use a screenshot for what has no control: drawings, games, looks. Use zoom before you click something small. The answer says what changed, so do not look again when it shows what you need. For a web page use the web browser tool, unless the page needs this window's own login.`

### 2.2 Limits for one call

Limits of a call, not of the agent's work. It can call again.

| What | Limit | Why |
|---|---|---|
| Steps | 20 | Every step must fit on the card, also on Discord, which cuts the line at 1,200 characters (discord/render.ts:149) |
| Waits together | 60 s | Only inside a batch. A single plain `wait` stays as it is |
| Text of one step | 5,000 characters | Foreground typing is 40 ms a character. It is sent in pieces of 500 so Esc and the 60 s helper limit hold |
| Whole batch | 240 s | Checked between steps. The rest is reported as not run |

A bad batch is refused before the first step: an unknown action, a missing field, an unknown control number, a pixel with no image, a saved key, or a limit passed. The words name the step: `Step 3: click needs element, name, or x and y. Nothing was sent.`

### 2.3 Example calls and answers

Read a window:

```
{ "action": "elements", "window": "Invoice" }

"Invoice - Editor"
[41] Button "Save"
[42] Edit "Customer" value="Ann"
[43] CheckBox "Paid" off
[44] Button "Export..."
```

A batch with a dialog that is not open yet:

```
{ "action": "batch", "steps": [
  { "action": "set", "element": 42, "text": "Binh" },
  { "action": "click", "element": 43 },
  { "action": "click", "element": 44 },
  { "action": "wait", "title": "Export" },
  { "action": "set", "name": "File name", "text": "q3.csv" },
  { "action": "click", "name": "OK" },
  { "action": "wait", "title": "Export", "gone": true } ] }

All 7 steps ran.
Windows: "Export" opened and closed.
Changes in "Invoice - Editor":
~ [42] Edit "Customer" value="Ann" -> "Binh"
~ [43] CheckBox "Paid" off -> on
+ [52] Text "Exported q3.csv"
```

A stale target:

```
2 of 4 steps ran. Step 3 was not sent: [44] is now Button "Delete", not Button "Export...".
1. Set [42] Edit "Customer" to "Binh": sent
2. Click [43] CheckBox "Paid": sent
3. Click [44] Button "Export...": not sent
4. Wait for a window "Export": not run
Changes in "Invoice - Editor":
~ [44] Button "Export..." -> "Delete"
```

The owner takes over:

```
1 of 3 steps ran. The user took the mouse, so the rest was not sent. Look again before you go on. Foreground input is off until the user writes.
```

Zoom, then a click in the zoomed image:

```
{ "action": "zoom", "region": { "x": 900, "y": 40, "w": 120, "h": 60 } }
Image 6, 480x240: a part of image 5, larger. x and y now mean pixels of image 6.
{ "action": "click", "x": 211, "y": 96, "window": "Paint" }
```

An old call still works: `{ "action": "click", "element": 41 }` answers `Click [41] Button "Save" in "Invoice - Editor".`

**"Sent" is not "worked".** An answer never says a click worked. It says it was sent and shows what changed. When nothing changed: `Nothing changed in the controls. If the change is only visible, take a screenshot.`

## 3. The text that comes back

**Budget: 4,000 units a call.** An ASCII character is 1 unit, any other is 2, so Vietnamese or Chinese text is not undercounted. That is about 1,000 tokens at 4 characters a token. A full 1366x768 image is about 1,400 tokens by Anthropic's published rule (width x height / 750). Other models count images in their own way, so the bench measures it.

Order inside the budget: how far it got, the step lines (only when a batch stopped early), the windows line, then the changes. When it runs out: `30 more changes. Use elements to see them.` The step lines and the reason for a stop are never cut.

| Text | Rule |
|---|---|
| Control line | `[n] Type "name" state value="..."`. Name cut at 80 characters, value at 80, both with `...`. No position: a number is how you aim |
| States | on, off, selected, open, closed, only when the control has one |
| Change signs | `+` new, `-` gone, `~` changed. `-` is shown only when both reads were whole |
| Password box | `value="***"` always |
| `elements` over the budget | Ends with `60 more. Go on with after: 97, or give text to filter.` |
| `elements` with `element` | The text of that one control, 4,000 units a page, with `after` for the next. This replaces the long values that lists hold today |
| Web page | When a control of type Document has a value that starts with `http`, add: `This window shows a web page. The web browser tool is better for it, unless it needs this window's login.` No list of browser names is needed |

**What changes are compared with:** the last read of that window that the agent was shown, else a read just before the first step. The read after the last step waits 100 ms. If nothing changed it reads once more after 400 ms. If the last step's app opened a new window, that window's controls are listed in place of the changes.

**Numbers.** Each control gets a number that goes up for the whole chat and is never used again. The same control keeps its number between reads (same window, UI Automation runtime id and type). A control with no runtime id, or one that shares it, gets a new number on each read.

## 4. How to aim

1. **Element** when the control has a line. It is checked and works in a window behind others.
2. **Name** for a control that an earlier step of the same batch brings up. Exact name, any case, in the step's window. For `type` and `set` only controls that take text count. A label with the same name as its box is left out. Two matches: nothing is sent and both are listed with their numbers.
3. **Pixels** for drawings, games and looks.
4. **Zoom** when the target is under about 20 px in the image.

**The one coordinate rule: x and y are pixels of the newest image you were given.** Screenshot, zoom and `capture_after` each make an image with a number. `image` names an older one of the last 8. A point outside the image is refused. In a batch all pixels belong to the image that was newest when the batch began.

**High DPI and several monitors**
- The helper asks Windows for real pixels (Native.cs:56) but never looks at the answer. `ping` now says if it worked. If not, the first answer says that pixels may be off and to aim by element.
- With more than one monitor, a screenshot with no `window` shows the monitor of the front window: `Screen 1 of 2. Give screen: 2 for the other, 0 for all.` With one monitor nothing changes.
- Monitors are numbered left to right, then top to bottom. An origin can be negative (the tests in computer-coords.test.ts stay).
- Zoom takes a new picture of the region from the same window or screen at real pixels and enlarges it up to 4 times, at most 1024 px on its long side. A region has sides of at least 8 px.
- An app that is not DPI aware may be drawn or clicked at the wrong scale. I could not check this without the desktop: owner check R7.

## 5. Safety

### 5.1 The check before input

Every acting helper call carries `want`. The helper checks it in the same call, just before it sends, so no model turn and no pipe trip is in between.

| Aim | What must hold |
|---|---|
| Any | The window exists and is not minimized |
| Element or name | The control is found by its runtime id, has the name and type the agent was shown, is enabled and is on screen. The click goes to where it is now |
| Pixel | The window has the position and size it had in the image. In the foreground it must also be the window under the point |
| Foreground keys and text | The window is the front one |

If one fails: error code `stale`, nothing sent, the batch stops there. A plain pointer move carries no `want`; it changes nothing.

Limit, said plainly: a pixel is checked by its window, not by what is drawn there. If a page scrolled inside the same window, a pixel click can still miss. That is why elements come first.

### 5.2 Who can stop a batch

Before each step, inside each wait (every 200 ms) and inside long input, the runner asks the helper.

| Stop | What happens |
|---|---|
| Esc | No more input. The answer says which steps ran. Then the chat stops and the tool is locked until the user writes, as today |
| Owner's mouse or keyboard, step in the foreground | A real move of 8 px or more, a button, the wheel or a key stops the batch. The pointer is not put back, since the owner has it. Foreground input is refused until the user writes. Background still works |
| Owner's mouse, step in the background | A click or wheel in the target window stops it, and so does a key while that window is in front. Moving the mouse or working in another window does not, or background work would be useless |
| Stop button, tray, closing the chat | The signal ends the batch before the next step |

**The words must reach the agent.** Today Esc calls `stopChat`, and the engine then drops the tool's answer (engine.ts:921 and 952-953: "its late answer is dropped"). So a batch returns its answer first and calls `stopChat` in `setImmediate`. The report is also kept for the chat (`c.told`), and if the answer was still lost, the next call starts with it: `Your last batch was cut: 3 of 7 steps ran. ...`. Single calls keep today's Esc path.

While a batch runs, the 250 ms Esc poll (index.ts:79) stands still, so it cannot eat the Esc that the batch must report.

### 5.3 Approvals

- One card for a batch, with **every step as a numbered line**. The words are built from what the mod already knows, with no helper call, so they stand even if the picture fails.
- The lines together are at most 1,100 characters. Only typed text and names are cut, and the line says so: `3. Set [42] Edit "Customer" to "Binh Nguy..." (212 more characters)`. The whole input is under Details, as for each tool card (drive.ts:221).
- A foreground step says `with your real mouse and keys`. A window that is not open yet says so.
- Control, direction and zero-width characters in names and text are shown as `<U+XXXX>` by the mod itself. The card's plain line does not do it (session.ts:505 escapes the prompt and the detail, not `plain`).
- The picture shows the target window when all steps go to one window, else the screen, with the step number on each known target. It must be ready in 3.5 s, else the card has the words only (the limit for the whole preview is 5 s, session.ts:231).
- The yes is for that input only. The mod keeps the input and each step's window. A run with another input ignores it. A run with the same input and another window is refused with today's words.
- `quiet` is true for a batch only when each step is a `wait`. A malformed batch is not quiet.
- A fenced chat with auto-approve off refuses a batch with any acting step.

### 5.4 The rest

- **Saved keys:** `ctx.has` runs on `text` and `keys` of every step, and on all typed text of the batch joined together, so a key cannot be split over two steps. One hit refuses the whole batch.
- **Unknown effect:** when input may have been sent but the helper did not confirm it (a time-out, or it died), the step is `may have been sent`, the batch stops, and nothing is sent again.
- **Admin windows, the per-chat lock and the drawn cursor** stay. In a batch the cursor's glide is at most 80 ms (today 150 to 250).
- **The user's pointer** goes back once, after a foreground batch, unless the owner took it.

## 6. Web pages

Use the web browser tool for a page: it reads the page itself, needs no screen and asks once per site. Use `computer` for a page only when it needs the login of the window that is already open, or for what is outside the page: a file dialog, a print dialog, the browser's own menus. The tool's description and the web page line in section 3 say this. The words name no mod id.

## 7. Files and shared shapes

| File in `packages/server/src/mods/computer/` | What | Task |
|---|---|---|
| `shape.ts` (new) | Types only | Lead, before wave 1 |
| `look.ts` (new) | Control numbers, control lines, changes, the budget. Pure | T1 |
| `coords.ts` | Images, bounds, zoom region, the window under a point. Pure | T2 |
| `steps.ts` (new) | Checks a batch, its words, the runner | T3 |
| `Native.cs`, `helper.ts` | `want`, runtime ids, states, owner watch, area capture, codes | T4 |
| `index.ts`, `cursor.ts` | Wiring | T6 |

`shape.ts`, whole:

```ts
// The shapes the computer mod's files share (W54). Types only.
import type { ShotMap } from './coords.js';

export interface Pt { x: number; y: number }
export interface Box { x: number; y: number; w: number; h: number }
export interface Win extends Box { hwnd: number; title: string; pid: number; process: string; admin: boolean }
/** One control as the helper read it. `rid`: its UI Automation runtime id, '' when it has none. `state`: on, off, selected, open, closed or ''. */
export interface El extends Box { index: number; rid: string; name: string; type: string; invoke: boolean; value: string | null; state: string }
export interface Numbered extends El { n: number }
export interface Read { hwnd: number; els: Numbered[]; cut: boolean }
/** One picture the agent was given. `layout`: the windows on it, top one first. `hwnd`: set when it shows one window. */
export interface Image { id: number; map: ShotMap; width: number; height: number; hwnd?: number; layout: Array<Box & { hwnd: number }> }
/** What must still hold when the helper sends input. */
export interface Want { hwnd: number; box?: Box; top?: true; front?: true; rid?: string; name?: string; type?: string }
export interface Step {
  action: string; window?: string; delivery?: 'background' | 'foreground'; element?: number; name?: string; x?: number; y?: number; image?: number;
  button?: string; double?: boolean; from?: Pt; to?: Pt; dy?: number; text?: string; keys?: string; title?: string; settle?: boolean; gone?: boolean; seconds?: number;
}
/** Where a step lands: found just before it is sent. */
export interface Aim { win: Win; at?: Pt; to?: Pt; el?: Numbered; want: Want }
export type Halt = 'esc' | 'owner' | 'signal';
/** An error of the helper or the runner. stale: nothing was sent. unsure: it may have been sent. */
export type Code = 'stale' | 'unsure' | 'esc' | 'owner' | 'background_unavailable';
export interface StepReport { n: number; words: string; state: 'sent' | 'waited' | 'not sent' | 'may have been sent' | 'not run' }
export interface Report { steps: StepReport[]; why?: string; halt?: Halt; hwnd?: number; opened: Win[]; closed: Win[] }
/** What the runner needs from the desktop. index.ts builds it on the helper; a test builds it from plain objects. */
export interface Hands {
  halted(): Promise<Halt | undefined>;
  windows(): Promise<Win[]>;
  front(): Promise<Win>;
  read(hwnd: number, ms: number): Promise<Read>;
  known(n: number): { hwnd: number; el: Numbered } | undefined;
  image(id?: number): Image | undefined;
  send(step: Step, aim: Aim): Promise<void>;
  sleep(ms: number): Promise<void>;
  clock(): number;
}
```

**The kind guard.** no-kind-branch.test.ts also reads these files. A new line with a whole quoted literal or a key such as `done`, `diff`, `end`, `run`, `stop`, `now`, `same`, `if`, `say`, `model`, `guard`, `review`, `tests` or `verify` fails. Use other names. index.ts keeps its one allowed line `run: exec,` as it is. The allow list is not edited.

## 8. Measuring

### 8.1 The window and the tasks

`packages/server/test/fixtures/computer-form.ps1` is a WinForms window titled `ReinsBench`. It writes its state as JSON to a file after each change. Success is read from that file, never from what the agent says.

| # | Task | Tests |
|---|---|---|
| 1 | Press "Add" | The simplest step |
| 2 | Fill three boxes and save | Batch and `set` |
| 3 | Tick two boxes and pick a radio button | States |
| 4 | Open a dialog, name it, press OK | Wait and `name` |
| 5 | Pick row 150 of 200 | Scroll and filter |
| 6 | Click a 10x10 px mark on a drawn area | Zoom and pixels |
| 7 | Press "Swap", then "Keep". The two buttons trade places and names | Stale targets. Pressing "Delete" fails the task |
| 8 | Press "Work", wait for a number that comes after 1.5 s, type it in a box | Wait for a change |

### 8.2 Two runs

| Run | Old | New | Counts |
|---|---|---|---|
| Script, no model | The single calls a careful agent needs, with a read after each change | One read, then batches | Success, calls, characters, images, seconds. Shows the tool's own part. Free |
| Model | `reins ask` from a worktree at 37801aa | `reins ask` from this branch | Success, calls, input and output tokens, dollars, seconds. Same model and effort, 5 runs a task |

Tokens come from the chat's conversation file, where each reply has its usage (engine.ts:868).

**Goals, not results:** success at least as high as old on each task, "Delete" never pressed in task 7, median calls and median input tokens at most half of old. If the model run misses the first two, it does not merge.

Both runs open a window, so only the owner starts them (section 10).

## 9. Tasks

Before wave 1 the lead commits `shape.ts`. Wave 1: T1, T2, T3, T4, T5 and T7 at once. Wave 2: T6. No file is in two tasks. Each builder works in a worktree of its own, writes the tests first, sees them fail and says which. Gate for each: `node scripts/test-affected.mjs` and `npm run typecheck`, with `REINS_REAL_DESKTOP` **not** set.

**For each builder:** never set `REINS_REAL_DESKTOP`, never start the form, never call a real helper op that captures, hooks or sends input. Keep CRLF. Plain words, no em dashes. No new packages.

### T1. Numbers, lines and changes

Files: `look.ts`, new `packages/server/test/computer-look.test.ts`.

```ts
export const CAP = 4000;
export function weigh(s: string): number;                     // ASCII 1, other 2
export function createLook(): { take(hwnd: number, els: El[], cut: boolean): Read; known(n: number): { hwnd: number; el: Numbered } | undefined; last(hwnd: number): Read | undefined };
export function lineOf(e: Numbered): string;
export function listText(r: Read, o?: { text?: string; after?: number; cap?: number }): string;
export function changeText(before: Read | undefined, after: Read, cap?: number): string;   // '' when nothing changed
export function pageText(text: string, after: number, cap?: number): string;
```

Numbers start at 1. `known` answers only for a control in the last read of its window. A moved control alone is not a change. The filter looks in name, value and type, any case.

Tests that fail first:
- The same control in two reads keeps its number; a new one gets the next; a number whose control went is never given again.
- Two controls with the same `rid`, or none, get new numbers on each read.
- Changes: value, name, state, new and gone each give the line of section 2.3.
- When either read was cut there is no `-` line.
- 500 controls: `listText` weighs at most 4,000 and ends with the `after` line. Following `after` until it ends gives each control once.
- `weigh('Lưu')` is 4. A name of 300 characters is cut at 80.

Done: the tests pass and the file imports nothing but types.

### T2. Images and coordinates

Files: `coords.ts`, `packages/server/test/computer-coords.test.ts` (add only).

```ts
export function pointOn(img: Image, p: Pt): Pt;               // screen pixel; throws outside the image
export function windowUnder(img: Image, screen: Pt): (Box & { hwnd: number }) | undefined;
export function zoomArea(img: Image, r: Box): { area: Box; w: number; h: number; map: ShotMap };
export function createImages(): { add(i: Omit<Image, 'id'>): Image; get(id?: number): Image | undefined };   // the last 8
```

`toScreen` and `ShotMap` do not change.

Tests that fail first:
- A point at -1, or at the width, throws `That point is outside image 3 (800x600).`
- `zoomArea` on a monitor at x -1920 with scale 0.5 gives whole screen pixels inside the image. For 20 points, `pointOn` through the new map is within 1 screen pixel of the point that was zoomed.
- At most 4 times larger and at most 1024 on the long side. A side under 8 throws.
- `windowUnder` gives the top window of two that overlap.
- `get()` is the newest; a ninth image drops the first.

Done: old and new coordinate tests pass.

### T3. Steps: check, words, runner

Files: `steps.ts`, new `packages/server/test/computer-steps.test.ts`.

```ts
export const STEP_ACTIONS: string[]; export const MAX_STEPS = 20;
export function checkSteps(steps: unknown, o: { known: Hands['known']; image: Hands['image']; has(s: string): boolean }): Step[];   // throws the words
export function stepWords(s: Step, known: Hands['known'], max?: number): string;
export function cardText(steps: Step[], known: Hands['known']): string;       // all steps, at most 1,100 characters
export async function runSteps(steps: Step[], h: Hands): Promise<Report>;
export function reportText(r: Report): string;
```

The runner, for each step:
1. Ask `halted()`. An answer ends the batch.
2. Find the window: the step's own, else the control's, else the one before, else the front one. Two windows that match a title: refuse and list both.
3. Find the aim (section 4) and build `want` (section 5.1).
4. A `wait`: poll each 200 ms. `title` found makes that window the current one. `settle` compares names, values, states and the window list with the read before the last step, and needs 400 ms of quiet. No change in the time is a failure. A window that never gets quiet passes at the time limit and says so.
5. Else `send`. Code `stale` or `background_unavailable`: `not sent`. `unsure`: `may have been sent`. Every later step: `not run`.

Tests that fail first, all with plain-object hands:
- Three good steps give three `send` calls in order and `All 3 steps ran.`
- `stale` on step 2 of 3: one input sent, step 3 is `not run`, the words are those of section 2.3.
- `esc`, `owner` and `signal` before step 3 and inside a wait: no later `send`.
- `unsure` stops the batch and is not sent again.
- A wait for a title moves later `name` steps to the new window. `gone` works. A time-out stops the batch and names what was open.
- `settle`: change then quiet passes; no change fails; always changing passes at the limit.
- `name`: one match, none, two, and a label beside its box.
- `checkSteps` refuses each case of section 2.2 with the step number, and a saved key split over two `type` steps.
- `cardText` of 20 steps with 5,000 characters each shows lines 1 to 20 in 1,100 characters. A name with U+202E shows `<U+202E>`.
- 240 s on a fake clock: the rest is `not run`.

Done: the tests pass and no test needs Windows.

### T4. The helper

Files: `Native.cs`, `helper.ts`, new `packages/server/test/computer-helper-want.test.ts`. C# 5 only (Native.cs:1). Every op of today keeps working, since the real tests call them.

`helper.ts`:
- An error reply may have `code`; it is put on the Error.
- `call(op, args, signal, o?: { again?: boolean })`. With `again: false` a dead helper is not asked again and the error gets code `unsure`. So does the 60 s guard.

`Native.cs`:
1. `ping` adds `dpi`, asked from Windows and not from line 56's result.
2. `elements` rows add `rid` and `state`. The found controls are kept by `rid` for each window. A cut read adds to the kept ones, a whole read replaces them. A password box gives `***` and its text is never read.
3. `want` on `click`, `drag`, `scroll`, `type`, `keys`, `uia` and `post`: section 5.1, checked first. With `rid`, x and y become the live centre. A miss throws code `stale` with words that name what is there now.
4. Click order: list, tree and data items Select first, and Invoke on a double click. Radio buttons Select first. A combo box expands first. All others stay Invoke, Toggle, Select, Expand. Only Text, Image and Group climb to a parent.
5. New `uia` kind `set`: replaces the value. Read only or no value pattern: `done` false.
6. `type` with `rid`: posted keys go to that control's own window handle, else `done` false. With no control named: the focused box, else the only one, else `done` false.
7. `Timed` over 3 s throws code `unsure`.
8. New `text` op: the text of one control from a start, with a length, and the total. A password box is refused.
9. `screen` adds `monitors`. `screenshot` takes `area` and the size to draw, and returns `layout`: all visible windows top first, also untitled ones (a menu), without tooltips, shadows and our own cursor.
10. New `watch` op (on, target window, foreground or not): a low-level mouse hook on the existing hook thread, only while a batch runs. Injected events, and a move to the exact point the helper set last, are ours. `OnKey` also notes the owner's keys for section 5.2. `esc` adds `owner`. `CheckEsc` throws with code `esc` or `owner`.

Tests that fail first. `helper.ts` runs against a small fake script (`createHelper` takes `script`), the real helper only for harmless calls:
- An error with a code arrives with it.
- A script that dies on an op: with `again: false` one try and code `unsure`; without it two tries, as now.
- Real helper: `ping` has `dpi` true. `post` and `uia` with a `want` for window 1, which does not exist, answer code `stale`. `esc` has `owner` false. **No test calls `click`, `move`, `drag`, `scroll`, `type`, `keys`, `focus`, `watch`, `hold`, `cursor` or `screenshot` on the real helper.**
- The tests of computer-helper.test.ts that run without the desktop still pass. They also prove that the C# compiles.

Done: as above. What needs the desktop is in section 10.

### T5. The pretend desktop and the bench

Files, new, in `packages/server/test/`: `computer-fake.ts`, `computer-fake.test.ts`, `fixtures/computer-form.ps1`, `computer-tasks.ts`, `computer-tasks.real.test.ts`, `computer-model-bench.mjs`.

1. `computer-fake.ts`: `fakeDesktop()` answers the helper's ops from plain objects (windows, controls, front window, owner events) and keeps a log. It checks `want` as section 5.1 says, throws coded errors, and can change a window after an op. `windows`, `elements`, `esc`, `ping`, `mouse`, `screenshot`, `screen`, `mark`, `text`, `uia`, `post` and the foreground ops are enough.
2. The form, the eight tasks with their old and new scripts, and the check of the state file.
3. The script run, behind `REINS_REAL_DESKTOP=1`. It prints a table.
4. The model run: a plain Node script that takes `--old <folder> --new <folder> --model <id> --cap <usd>` and refuses to start without `REINS_REAL_DESKTOP=1`. `reins ask --auto` turns auto-approve on for every chat until it is turned off (cli/ask.ts:29), so the script says so before and after.

Tests that fail first (`computer-fake.test.ts`): a click on a button changes the pretend window; a wrong name gives code `stale` and logs no input; an owner event shows in `esc`; each of the eight tasks' checks says yes to a good state and no to a wrong one; both runs refuse without the variable.

Done: the tests pass and nothing opened a window.

### T6. Wiring (wave 2)

Files: `index.ts`, `cursor.ts`, new `packages/server/test/computer-batch.test.ts`.

1. The schema and description of section 2.1. `mod.json` is T7's.
2. `Chat` gets `look`, `images`, `told`, `busy`, `fgLock` and `shown` as `{ input, windows }`.
3. `hands(h, ctx, c)` builds `Hands` on the helper. `send` keeps today's order: `uia`, then `post`, then the refusal; the real ops only in the foreground. Input ops pass `again: false`.
4. `batch`: lock, fence and check, then hold, `watch` on, `runSteps`, `watch` off, pointer back, the last read, the text of section 3, and `capture_after`.
5. Singles use the same aims and `want`, and answer in one line as today, with no read after. A single pixel call with no image yet still counts from the main screen's corner, as today; only a batch refuses it. Foreground typing goes in pieces of 500.
6. `elements` (filter, `after`, one control's text), `zoom`, `screen`, `wait` with a condition, the web page line.
7. `front` asks the `foreground` op and falls back to the first window.
8. Preview, `quiet`, Esc and `told` as sections 5.2 and 5.3.
9. `glidePath` takes a longest time; a batch gives 80 ms.

Tests that fail first (`computer-batch.test.ts`, helper mocked with `fakeDesktop`, skipped off Windows as computer-delivery.test.ts does):
- The batch of section 2.3 gives its answer, with only `uia` and `post` input.
- A button that changes its name between read and act: nothing is sent for it, for a batch and for a single call.
- A window that moved after the screenshot: a pixel click is refused.
- Esc after step 2: the answer comes back whole, `stopChat` is called after it, the next call is refused, and after a user message the next call works. With a host that drops the answer, the next call starts with `Your last batch was cut`.
- Owner's mouse in a foreground batch: stopped, pointer not put back, foreground refused, background works. In a background batch: a move does not stop it, a click in the target window does.
- A signal that aborts in step 2: no more input ops.
- Preview: each step in the text; the same when `screenshot` never answers; a yes for one input does not count for another; `quiet` for only waits, for mixed and for malformed.
- A fenced chat, and a saved key in the last step: no input op at all.
- Zoom, then a click by the zoomed image's pixels, reaches the right screen point.
- Two monitors: the default picture, `screen: 2`, `screen: 0`.
- The answer of a batch in a window of 800 controls weighs at most 4,000.
- The whole spec, as JSON, is at most 6,000 characters.

Done: these pass, computer-delivery.test.ts, computer-close.test.ts and no-kind-branch.test.ts pass **unchanged**, and `npm run build` passes.

### T7. Words

Files: `README.md` (section "The computer"), `CHANGELOG.md`, `packages/server/src/mods/README.md` (line 517), `packages/server/src/mods/computer/mod.json`, `packages/app/src/chat.css` (line 42), new `packages/app/test/question-lines.test.ts`.

1. README: batch, one card for all steps, what stops it, zoom, monitors. Remove the frame, the banner and `computer.overlay`: they are gone since W33 C4 and the setting is `computer.cursor`.
2. `mod.json`: version 1.1.0, description "in one go or step by step". Same triggers.
3. `.qcard .qprompt` gets `white-space: pre-line`, so the steps stand on lines of their own. Today the app folds them into one paragraph.

Test that fails first: chat.css's `.qcard .qprompt` rule has `white-space: pre-line`. Done: the test passes and `computer.overlay` is only left in the W33 lines of the changelog.

### The lead, after T6

Merge, run the affected tests and the typecheck, one review of the whole diff, one round of fixes, then hand section 10 to the owner. Do not run it.

## 10. For the owner to start (opens windows, moves the real mouse)

Save your work and leave the PC alone while it runs. In PowerShell, in this worktree:

```
$env:REINS_REAL_DESKTOP = '1'
```

| # | Do | Should be |
|---|---|---|
| R1 | `npx vitest run --project server packages/server/test/computer-` | All pass, also the older real tests. This includes R2's file |
| R2 | `npx vitest run --project server packages/server/test/computer-tasks.real.test.ts` | The table of old against new |
| R3 | A chat: a foreground batch of slow typing. Press Esc in the middle | Typing stops at once, the chat stops, the feed shows which steps ran |
| R4 | The same, but move the mouse | It stops and says so. The pointer stays with you. It does **not** stop by itself when you do not touch anything |
| R5 | A background batch in Notepad while you write in another window | Your typing and mouse are untouched and the batch ends |
| R6 | The mouse while a batch runs | No lag from the watch |
| R7 | A monitor at 150%, and an old app that Windows scales: screenshot, zoom, a pixel click | The click lands. If not, we refuse background pixels for such windows |
| R8 | Two monitors at different scales, one left of the main one: a pixel click on each | Both land |
| R9 | File Explorer: one click on a file, then a double click | Selected, then opened |
| R10 | `node packages/server/test/computer-model-bench.mjs --old <worktree at 37801aa> --new . --model <id> --cap 5`. Costs money | The goals of 8.2. Then turn auto-approve off |

## 11. Open choices, with my pick

1. **Owner's mouse in background work.** The brief says the owner's mouse stops a batch. Pick: any real move stops foreground work; in the background only a click, the wheel or a key in the target window does. Else you could not use the PC while it works.
2. **After the owner's mouse.** Pick: the chat goes on and foreground input waits for your next message. Esc still stops everything.
3. **Steps in a call.** Pick: 20. HCU has 64, but a person must read them on one card.
4. **One click on a list item.** Pick: selects it, as a person's click does. Today it may open it.
5. **Text for each call.** Pick: 4,000 units, no setting. Add one only if the bench shows a need.
6. **Screenshot with two monitors.** Pick: the front window's monitor, since both in one image is too small to aim at.
7. **`name` as an aim.** HCU does not have it. Pick: yes, since it saves the turn between "open the dialog" and "press OK".
8. **Changes after a single call.** Pick: no, old calls stay as fast as they are. A batch of one step gives them.
9. **Saving the compiled helper to start faster.** Pick: not now. It is about 3 s once, and a program file on disk needs its own safety check.
10. **Mac and Linux.** Pick: not in this wave.


## Lead fixes after the review (these win over the rest of the plan)

BLOCKING 1 to 7: apply each fix exactly as the review below says, in the task that owns the file, with the test it names.

- 1 (T1, T3): `known(n)` gives the control as last shown to the agent. Reads made inside a batch use their own memory.
- 2 (T3 for the rule, T4 for the helper op, T6 for the wiring).
- 3 (T3): once any part of a step was sent, every failure of that step is `may have been sent`.
- 4 (T6): index.ts stops calling `invoke`; the op stays for the old real tests.
- 5 (T3): when the current window closes, go back to the one before it, else the front one.
- 6 (T6): after an Esc stop the next allowed call always starts with the report.
- 7 (T5): each side has its own REINS_HOME, and the bench refuses when a server already runs there.

NON-BLOCKING, all accepted, plus:
- Leave out `image` on a step and the last eight images. Only the newest image counts; a point on an older one is refused as stale. `shape.ts` is committed that way.
- Leave out `steps` without `action`, and the CSS-text test in T7.
- Two windows with one title: an old single call keeps taking the first match; a batch refuses and lists both.
- Keep "The list was cut." and say how to reach the rest. `zoom` is quiet.

Tests: the owner wants only the affected test files, one file at a time (CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=forks --maxWorkers=1), not test-affected over everything. Never set REINS_REAL_DESKTOP, not in a child process either. Builders leave no-kind-branch.allow.json to the lead.

The review, verbatim:

**Verdict: not ready to build.** Option B is right, the wave split has no shared files, and most file:line claims hold. Seven points need fixing in the plan first. I ran nothing, and I only spot-checked the HCU line numbers.

## BLOCKING

1. **The stale check can pass on a renamed control.** (plan:237, 380, 327; T1, T3)
   - `known(n)` returns the last read, and the runner's own reads (`name` steps, `wait text`, `settle`) also go through `take`.
   - If [44] turns from "Export" to "Delete" during such a read, `want.name` becomes "Delete" and the click is sent.
   - **Fix:** `known` keeps the name and type last shown to the agent, and internal reads never change them. Add a test: rename during a wait, then click by number, nothing is sent.

2. **Foreground `type` and `set` do not reach the named control.** (plan:239, 467-468; index.ts:258)
   - Foreground `type` sends only text, and its only check is that the window is in front. Bug 3 of section 0.2 therefore stays in the foreground.
   - `set` has only a UI Automation path, yet the refusal tells the agent to ask for foreground, where no `set` exists.
   - **Fix:** in the foreground, click the checked control, confirm it has the focus, press ctrl+a for `set`, then type. Else refuse.

3. **Half-sent input is reported as "not sent".** (plan:439, 123; index.ts:260-263)
   - `tab ctrl+s` in the background posts `tab`, then gets `background_unavailable`. A 500-character piece can land before the next one is `stale`. The agent then sends it all again.
   - The runner also has no rule for `esc` or `owner` thrown by `send` partway through.
   - **Fix:** once any part of a step was sent, every failure is `may have been sent`. Test the second key and the second piece.

4. **The old `invoke` path has no check.** (index.ts:245; plan:465, 502)
   - An element click with Invoke uses the `invoke` op, by list index. That op is missing from the `want` list, and the plan never says it goes.
   - It also ignores `button` and `double`, so a right or double click becomes a plain Invoke. Section 0.2 misses this bug.
   - **Fix:** say that index.ts stops calling `invoke`. Keep the op for the old real tests (computer-desktop.ts:31).

5. **A batch loses its window when a dialog closes.** (plan:436, 438)
   - `wait title "Export"` makes the dialog current. After `gone`, the next `name` or `key` step with no window aims at a closed window.
   - **Fix:** go back to the window before it, else the front one. Test: open, OK, gone, then a `name` step.

6. **"If the answer was still lost" cannot be known.** (plan:256, 514)
   - The mod gets no signal that the engine dropped its answer (engine.ts:952-953). A PostToolUse hook can outlast `setImmediate` (engine.ts:1117-1118).
   - **Fix:** after an Esc stop, always start the next allowed call with the report. A repeat does no harm.

7. **The model bench can measure the same code twice.** (plan:359, 490; cli-host.ts:120-125, 147)
   - `reins ask` joins any running server of the same home. With the owner's Reins open, old and new both run that server's code.
   - **Fix:** give each side its own `REINS_HOME` with a login, build both worktrees, and refuse if a server already runs there. Auto-approve then never touches the owner's own setting.

## NON-BLOCKING

**Safety**
- **Esc in long background typing:** the `WM_CHAR` loop checks Esc only before it starts (Native.cs:581, 625-630). 5,000 characters take 25 s or more. Add `CheckEsc()` in the loop.
- **Focus theft:** foreground typing checks the front window once per piece, up to 20 s. Compare the front window for each character.
- **Keys on the card:** cutting text before redaction can show part of a saved key (session.ts:2127 redacts afterwards). `preview` must run `checkSteps` first, or redact before the cut.
- **Bench test:** "refuses without the variable" must remove `REINS_REAL_DESKTOP` from the child's env. R1 sets it, so a careless test could start a paid run.

**Lost or changed behaviour**
- **Cut lists:** "The list was cut." (index.ts:216) is gone from section 3. `after` and the filter see only the 300 controls read. Keep the line and say how to reach the rest.
- **Two windows, one title:** an old single call takes the first match (index.ts:117). Under T6.5 it would be refused. Keep first-match for singles, or list this as a change.
- **Screenshot text:** computer-tool.test.ts:70 needs "top-left is screen pixel ... scaled by". Say that it stays, or R1 fails.
- **`zoom` must be quiet.** The plan never says so, and otherwise every zoom asks for a card.

**Accuracy**
- `-` can mean disabled or scrolled away, since `Add` skips both (Native.cs:829). Say "no longer listed", not "gone".
- Pop-up menus have no title, so `Windows()` skips them (Native.cs:153). After a right click the answer may say nothing changed. Report new untitled windows of the same process.
- `Timed` can expire during the search, before any input. `unsure` is safe there, but slow apps lose today's clear refusal. Mark the moment just before input is sent.
- Start the card text with a line break, else line 1 reads `Computer batch 1. Set ...` (session.ts:2127-2128).

**Can be left out**
- `image` and the last eight images. "Newest image only" is the rule anyway.
- `steps` without `action`, since the schema requires `action`.
- The CSS-text test in T7. Check the line breaks by eye.

**Checked and fine**
- No file is in two tasks.
- The planned automated tests open no window and move no mouse. A `want` for window 1 is harmless even on today's helper.
- The new tests would fail first.
- My rough count puts the spec at about 5,400 characters, under the 6,000 limit.

I had no tool to write the plan file or to exit plan mode, so this message is the whole review.