# W41 "look": implementation plan

Inputs: `docs/plan/w41-audit.md` (audit, direction, tokens, build order) and `docs/plan/w41-mockup.html` (renders: `E:/bench/w41-mock/*.png`). Base: feat/w41-look at 5008c29 (main c60570f plus docs).
The owner's three open choices (audit section 6) go as the mockup shows them: the Settings nav sits in the side panel, the user's turn is a left-aligned raised card, and saddle tan is used only for the logo and the rein line.

## Rules for every builder
- Work in `E:/coding/reins-wt-w41`. Do not git add, commit, stash, checkout or reset. Touch only the files your task names. If you must touch another file, stop and say why in the report.
- Never read a home folder, `.env`, auth files or tokens. Make no paid model runs. Browser tests use the fake providers they already use.
- **Look only.** Every feature, route, label meaning, keyboard path and the order of things stays. Add no new dependency. Keep React and plain CSS files.
- **Tokens only.** Every value you write in CSS is a token from `tokens.css`, or a size that is part of a shape (a 6 px dot, a 2 px rein, an 18 px icon). That means no raw px font sizes, no raw colours, and no `white` or `black`. Spacing sits on the 4 px grid. The mockup's 2, 6 and 10 px insets inside 24 to 32 px controls are allowed.
- **Classes and names stay.** Browser tests find things by role and name, and by many classes (`.statusbar`, `.memp-state`, `li.prow`, `li.mrow`, `.mpick`, `.mpill`, `.skline`, `.agsum`, `.sx-kbtn`, `.sx-turn`, `.log`, `.blk`, `.dd-group`). Restyle them. Do not rename them.
  - If you change visible text, an accessible name, or where a control sits in the tree, and a test looks for it, change that test in the same task. The test must still check the same thing.
  - Write each such change in the report as `old -> new, why the meaning is the same`.
- Runs:
  - vitest with `--pool=threads --maxWorkers=2` on the app tests you touched, and always `packages/app/test/tokens.test.ts`;
  - then `tsc --noEmit -p .` in `packages/app`;
  - then eslint on your changed files;
  - then `npm run build -w @reins/app`, then the browser tests named in your task (they run against `packages/app/dist`).
  - Run everything in the foreground.
- Line endings: check `git ls-files --eol <file>` first and keep each file's endings (the tree is CRLF).
- **Screenshots, every task.** Copy `E:/bench/w41-shots/zz-shots.browser.test.ts` (T0 makes it) into `packages/server/test/`.
  - Run it with `SHOTS_TASK=<task> SHOTS_WHEN=before` before your first edit, and with `SHOTS_WHEN=after` at the end.
  - It writes `E:/bench/w41-shots/<task>/<when>/<screen>-<theme>.png` at 1440x900, dark and light.
  - Delete the copy from `packages/server/test/` before you report. It is never committed.
  - List in the report the screens you touched and anything that does not match the mockup on purpose.
- Report to `docs/plan/w41-report-<task>.md` in short bullets:
  - what changed (file:line);
  - the tests and checks, and which went red without your change;
  - the test edits, each as `old -> new, why the meaning is the same`;
  - the screenshot folder;
  - anything left.

## Order and files

The one stylesheet `app.css` (846 lines) holds almost every screen. Two screen tasks editing it at once would collide. So T0 first splits it by owner. T0 moves rules only and changes no value. Then the waves never share a file.

```
Wave 0: T0  split app.css by owner (pure move) + the screenshot harness
Wave 1: T1  tokens.css, the token-only test, the shell (rail with the logo, side panel, title bar, status bar)
Wave 2: T2 Chat | T3 Memory | T4 Settings | T5 Mods
Wave 3: T6 Agents and Schedule | T7 Playbook | T8 Dialogs and menus | T9 Start screen and empty states
Wave 4: T10 sweep: every CSS file still pending moves onto tokens; the pending list is empty
```

Who owns which file (wave in brackets):

| File | Owner |
| --- | --- |
| `tokens.css` (new) | T0 creates it; T1 owns it, nobody else edits it |
| `app.css` | T1 (base, shell) [1], T4 (`.providers` ... `.isummary` block only) [2], T8 (`.pop`, `.mi`, `.sepline`, `.toast`, `.cbar`, `.search`) [3], T10 [4] |
| `chat.css` (new), `chips.css`, `start-panel.css`, `memory-row.css`, `auto-row.css`, `rows/engine.tsx`, `LearnLine.tsx`, `shell.ts`, `unknown.ts` | T2 [2] |
| `MemoryPage.tsx`, `LearnedList.tsx`, `memory-page.css` | T3 [2] |
| `App.tsx`, `settings/Settings.tsx`, `settings/Section.tsx`, `settings/providers.tsx`, `settings/settings.css`, `Providers.tsx`, `memory-settings.css` | T4 [2] (T1 also edits `App.tsx` in wave 1) |
| `ModStore.tsx`, `modstore.css`, `SpeechSettings.tsx`, `DiscordSettings.tsx`, `settings/mods.tsx` | T5 [2]; T8 edits `modstore.css` (`.marketplace` dialog rules only) [3] |
| `agents.css` (new), `AgentBoard.tsx`, `AgentPanel.tsx`, `SchedulePage.tsx`, `schedule-page.css` | T6 [3] |
| `playbook.css` (new), `canvas.css`, `menu.css`, `inspector.css`, `window.css`, `viewer.css` | T7 [3] |
| `dropdown.css`, `Pop.tsx`, `ContextMenu.tsx`, `CommandBox.tsx`, `Welcome.tsx`, `ImportSummary.tsx`, `JobPrompt.tsx` | T8 [3] |
| `FrontDoor.tsx`, `front-door.css`, `folder-wait.css` | T9 [3] |
| `Activity.tsx`, `icons.tsx`, `Horse.tsx`, `Rail.tsx`, `StatusBar.tsx`, `notify.css`, `TitleBar.tsx`, `usage.ts`, `Chat.tsx`, `main.tsx` | T1 [1] (T0 edits `main.tsx` in wave 0) |
| `packages/app/test/tokens.test.ts` | T0, T1; then each task edits only the `PENDING` list (one line per file), and T10 empties it |

`tokens.test.ts` is the one shared file in a wave: each task removes its own files from `PENDING`. That is a one-line edit per file. The lead merges the lines if two builders edit the list at the same time.

---

## T0. Split app.css by owner and make the screenshot harness. About 1 h. Wave 0.
Files:
- `packages/app/src/app.css`;
- `tokens.css`, `chat.css`, `playbook.css`, `agents.css` (new, in `packages/app/src/`);
- `main.tsx`;
- `packages/app/test/tokens.test.ts` (which files it reads);
- `E:/bench/w41-shots/zz-shots.browser.test.ts` (outside the repo).

Do. Move these lines of `app.css` at c60570f, in order and byte for byte:

| Lines | What | To |
| --- | --- | --- |
| 1-2, 4-43 | the fonts, then the token blocks | `tokens.css` |
| 162-264 | the chat, composer and run line | `chat.css` |
| 552-667 | the feed | `chat.css`, after the lines above |
| 812-834 | media in the feed | `chat.css`, at the end |
| 265-546 | the editor and canvas | `playbook.css` |
| 668-672 | `.sx-budget` | `playbook.css`, at the end |
| 702-791 | the agents board and the Changes view | `agents.css` |
| 547-550 | the `.shell` media query | stay in `app.css`, after line 161 |

Everything else stays in `app.css`:
- the base and shell rules (44-161);
- the providers block (673-700);
- `.search`, the bell and `.cbar` (792-807);
- the one reduce rule (808-810);
- the motion tail (836-846).

`main.tsx` imports `./tokens.css`, `./app.css`, `./chat.css`, `./playbook.css` and `./agents.css` in that order, where `./app.css` is imported today (after `App`). CSS that components import keeps loading first, as now.

The first lines of `tokens.test.ts` read `tokens.css` plus `app.css` as `css`, so all of it stays green. `sheets()` reads `src/**/*.css` recursively. Today it misses `settings/settings.css`.

The harness, `zz-shots.browser.test.ts`:
- It follows `horse.browser.test.ts`: `openStore(':memory:')`, `startServer` with `PROBE`, and `skipWelcome`.
- It seeds one chat with the `store.appendLog` rows below:
  - a user message;
  - a tool call and its result;
  - a plain reply with `turn_ended` cost 0.018;
  - a second user message, two tool rows and a reply;
  - a `note` row with `learn` set and the text `Learned a rule in About you: "Use pnpm, not npm." (Undo: /learned ab12)`;
  - a second chat in another folder that is waiting on a question.
- It shoots these screens, each at 1440x900, in both themes. It sets the theme through localStorage `reins-theme`, then reloads.

| Screen | Where |
| --- | --- |
| `start` | front door, no chats |
| `chat` | the first chat |
| `chat-empty` | a new chat with the start panel |
| `agents` | Agents view |
| `memory` | Memory view (memory off: the gate) |
| `schedule` | Schedule view |
| `playbook` | the Playbook tab on the chat with a seeded run |
| `settings-providers` | Settings, Providers |
| `settings-safety` | Settings, Safety |
| `settings-mods` | Settings, Mods |
| `marketplace` | the Marketplace dialog |
| `menu` | the title bar More menu open |
| `palette` | the composer with `/` typed |

- Env: `SHOTS_TASK` and `SHOTS_WHEN` name the folder. It skips without the built app, as the other browser tests do.

Check (the move changed nothing):
1. Before the move, `npm run build -w @reins/app`, then shoot `SHOTS_TASK=T0 SHOTS_WHEN=before`.
2. After the move, build and shoot `after`.
3. Every pair must be byte-equal (`Buffer.equals` in a short node one-liner, run from a scratch folder outside the repo). Any pair that differs: find the rule whose order changed, move it back to where it was, and say so.
4. Then the whole app vitest and every `*.browser.test.ts` stay green.

Browser tests at risk: none, if the shots are equal. A difference is a cascade change from the import order: fix the order, not the test.

---

## T1. Tokens, the token-only test, and the shell. About 3 h. Wave 1.
Files:
- `tokens.css`, `app.css` (lines that are base or shell only);
- `Activity.tsx`, `icons.tsx`, `Horse.tsx`, `StatusBar.tsx`, `notify.css`, `usage.ts`, `App.tsx` (the notify offer only), `Chat.tsx` (one slot above the composer);
- `packages/app/test/tokens.test.ts`, `packages/app/test/usage.test.ts`;
- `packages/server/test/notify.browser.test.ts` (only if a locator needs to change).

### The token file: `tokens.css`
Exactly audit section 4:
- Type: `--fs-meta 12/16`, `--fs-sm 13/20`, `--fs-ui 14/20`, `--fs-read 15/24`, `--fs-title 20/28`, as `--fs-*` and `--lh-*` pairs.
- Spacing: `--s1` to `--s7` = 4, 8, 12, 16, 24, 32, 48.
- Sizes: `--row 32`, `--ctl 32`, `--ctl-sm 28`, `--h-title 48`, `--h-status 28`, `--w-bar 64`, `--w-side 256`. Keep `--w-insp`.
- Radii: `--r-key 4`, `--r-ctl 8`, `--r-card 12`, `--r-panel 16`. Keep `--r1`, `--r2` and `--r3` as aliases (8, 8, 12) until T10 removes them.
- Motion: `--ease cubic-bezier(.22, 1, .36, 1)`, `--fast 140ms`, `--slow 240ms`. Duration only, so every `var(--fast)` is followed by `var(--ease)`. In the files T1 does not own, a bare `transition: x var(--fast)` still works: the easing falls back to the browser's `ease` until each screen task adds `var(--ease)`.
- Neutrals, the three text roles, `--ink` and `--on-ink`, dark and light: the audit tables, value for value.
  - Delete `--t1p`. Its two users (`.sx-feed .msg.agent` in `chat.css`, `.memp-text`) get `--t1` in T1. Editing those two lines is the one allowed touch of `chat.css` and `memory-page.css` in this task.
  - `--sunk` replaces `--logbg`, so `--logbg` becomes an alias of `--sunk`.
- Accent: `--accent`, `--accent-text`, `--logo-head`, and `--brand: var(--accent)` as an alias.
- State colours: the audit's `--run`, `--need` and `--bad`.
- Kind colours: unchanged.
- `--focus: color-mix(in srgb, var(--accent) 80%, transparent)`.
- Light shadows: the audit's two values.

### Global rules in `app.css`
- `body`: `400 var(--fs-ui)/var(--lh-ui)`, `tabular-nums`.
- Buttons: height `--ctl`, padding `0 var(--s3)`, radius `--r-ctl`, weight 500. `.primary` is 500.
  - `button.danger`: red text and the normal raised button, with no red border.
- Inputs: height `--ctl`, radius `--r-ctl`.
- One `:focus-visible` ring: `outline: 2px solid var(--focus); outline-offset: 2px`. It replaces the `--t2` ring at `app.css:51`. T2 does the same for `.cchip` and `.sx-feed`, T8 for `.dd-btn`, and T10 for the rest.
- `h2`, `h3`, `code`, `kbd`: type tokens. `kbd` gets `--r-key`.
- `.hint`: `--fs-sm` and `--t3` with no padding (audit 20). Containers give the gaps.
- `.italic` and `.row.pause`: no italic (audit 5).
- `.badge`: weight 500.
- `.waiting`: no orange border (audit 14). It is a list like any other; the amber dot already says it.

### The shell
- **Rail** (`Activity.tsx`):
  - The `R` tile becomes the logo: an inline `<svg className="logo" viewBox="0 0 1024 1024" aria-hidden="true">` with the two paths of `public/favicon.svg`. The head fill is `var(--logo-head)` and the rein fill is `var(--accent)`, 32 px in a 40 px box, as `w41-mockup.html:262-264`.
    - Export the head path from `Horse.tsx` (it is the same `HEAD` const) and add the rein path beside it, so the path data lives in one place.
    - Keep `title="Reins"`.
  - Delete the inline `LABEL` and `WIDE` styles (`Activity.tsx:15-16`).
  - `.activity .ibtn`: 56 x 48, column, gap `--s1`, labels `--fs-meta`.
  - The theme button is 40 tall.
  - The rein bar is `.activity .ibtn[aria-pressed='true']::before`: 2 x 20 px of `--accent`.
  - Schedule gets a clock icon (new `clock` in `icons.tsx`).
  - Add to `icons.tsx` now, for later tasks: `clock`, `speaker`, `x`, `chevR` (the chevron that turns for disclosure rows), `more` (if `dots` does not read as the mockup's).
- **Side panel**:
  - `.rail` (the side column) gets padding `0 var(--s3) var(--s3)`.
  - `.sidehead` is `--h-title` tall with the title at `--fs-ui` 500.
  - `.item` rows are `--row` tall with gap `--s2` and radius `--r-ctl`.
  - `.group header` is a `--row` tall head in `--fs-sm` `--t3`.
  - `.search` is the mockup's sunk input with `kbd`.
- **Title bar**: `--h-title`, left pad `--s5`. The crumb is `--fs-ui`, and the title in it is 500.
- **Status bar**: `--h-status`, `--fs-meta`, gap `--s4`.
  - The context item keeps its words (`Chat 31% full`) and gets a 48 x 2 `.meter` before it. The fill is `--accent`, `aria-hidden`.
  - `contextWords` returns `pct` beside `text` (`usage.ts:45`), and `usage.test.ts` gets one line for it.
  - `item()` adds `data-key={i.key}`. The model item is `--mono`.
- **The notify offer** leaves the status bar (audit 33). `App.tsx` passes it to `Chat` as a `notice` node, and `Chat` draws it once in a quiet line just above the composer. The same words and buttons (`Get an alert when the AI needs you?`, `Turn on`, `No thanks`), `role="group"` and `aria-label="Alerts"`.

### The test: extend `tokens.test.ts`
Add a `describe('values only from the tokens')`:
1. For every `src/**/*.css` except `tokens.css`, in rules that are not token blocks, fail on any of these:
   - `font-size:` with a px number;
   - the size part of a `font:` shorthand in px (a px number not just after `/`);
   - a hex colour;
   - `rgb(`, `rgba(` or `hsl(`;
   - the words `white` or `black`.
2. The failure lists `file: selector: value`.
3. `ALLOW`: an exact list of `[file, selector, value, reason]` triples. It starts empty. At most 3 entries may survive T10, each with a reason. Example: the `linear-gradient(black 0 0)` mask in the canvas orbit, if T7 keeps it, because a mask's black is alpha and not a shown colour.
4. `PENDING`: the files not swept yet. Item 1 skips them, but only for the new checks (px sizes, `white` and `black`). Hex and `rgb()` are clean in every sheet already, and the existing `leaks` test keeps it so. The test also fails if a `PENDING` file has no offender left, so each task must take its files off the list. T1 starts it with every file that has an offender, except `app.css`, `notify.css` and `tokens.css`. T1's lines of `app.css` must pass. Its other lines are listed in `ALLOW_LINES_T1`: a list of selectors that T2, T4, T8 and T10 remove as they go. T10 deletes it.
5. A planted check, as `sheets({ 'planted.css': ... })` does today: `.x { font-size: 13px }`, `.x { font: 600 12px/1 var(--font) }` and `.x { color: white }` each fail, and `.x { font: 500 var(--fs-ui)/20px var(--font) }` passes.
6. No `fontSize` in `src/**/*.tsx` inline styles. `Activity.tsx` was the one.

Change the existing token tests:
- `--t1p` leaves the contrast list. The renamed-tokens test adds `--accent`, `--fs-ui`, `--s4` and `--r-ctl`.
- "brand is for the logo only" becomes "the accent is only in its places". Across all sheets, the rules that use `var(--accent)` or `var(--brand)` are exactly these, in sorted order:
  - `.logo` (or its path rule);
  - the rail rein bar;
  - `.meter i`;
  - the learn line rule (T2 adds it; until then it is in a `PENDING_ACCENT` list that T2 empties);
  - `:focus-visible` (through `--focus`);
  - `.horse` (`horse.css`);
  - `.cv-start` (`canvas.css`: the Start node has carried the brand since W30; the canvas keeps its colours).
- Contrast: the audit says `--t3` is 5.0:1 on main dark and 4.9:1 on white light. Run it. If any pair is under 4.5, report the measured ratio, and do not change the audit values without the lead.

Check: the planted test cases go red against the old `tokens.test.ts`, and they are green with the new one.

Browser tests at risk, and how they keep their meaning:
- `notify.browser.test.ts:74-95`: finds the offer by its text on the page. The words stay, so no change is expected. If the offer now shows only with a chat open, the test seeds a chat already.
- `live.browser.test.ts:138`: `.statusbar` `getByText(/^Chat (at least )?\d+% full$/)`. The words stay, and the meter is `aria-hidden` with no text.
- `agents.browser.test.ts:155,248` and every `navigation 'Views'` query: names come from `aria-label` and stay.
- `horse.browser.test.ts`: the logo is not `.horse` (class `logo`), so the horse counts do not move.
- `settings.browser.test.ts:128` (a section fits one screen): taller buttons (32) and rows add height. Run it. If Safety or Roles now scroll, report it to T4. Do not change the test.

Shots: every screen. Compare the rail, the side panel, the title bar and the status bar with `E:/bench/w41-mock/chat.png`.

---

## T2. Chat. About 3 h. Wave 2.
Files:
- `chat.css`, `chips.css`, `start-panel.css`, `memory-row.css`, `auto-row.css`;
- `rows/engine.tsx` (the speaker), `LearnLine.tsx`;
- `shell.ts`, `unknown.ts`;
- `packages/app/test/shell.test.ts`, `packages/app/test/money.test.ts`.

Do:
- **Column**:
  - `.sx-feed` is 720 wide, centred: padding `var(--s6) max(var(--s5), calc((100% - 720px) / 2)) var(--s5)`.
  - The composer is `min(720px, calc(100% - 2 * var(--s5)))`, radius `--r-card`, padding `--s3 --s3 --s2 --s4`. The controls are `--ctl-sm` and the send button is 32.
  - The textarea keeps its 48 px height and gets `--fs-read/--lh-read`.
- **User turn** (`.sx-note .msg.user`): left aligned, full column width, `--raised`, 1 px `--line`, radius `--r-card`, padding `--s3 --s4`, `--fs-read/--lh-read`.
- **Reply**: `.sx-feed .msg.agent` is `--fs-read/--lh-read`, `--t1`, max 62ch dropped (the column sets the measure).
- **Turn head** (`.sx-turn > .sx-khead`, `FeedView.tsx:129`). Keep the element, its place before the beads, and its full accessible text (`Reply 1 · done · 12 s · $0.0641`):
  - `.sx-turn .sx-ktitle` is visually hidden (the clip pattern of `.sx-sr`);
  - the dot `.sx-turn::before` goes;
  - `.sx-turn` loses its 26 px indent;
  - the state and the rest become one `--fs-meta` `--mono` `--t3` line.
  The mockup draws this meta under the reply. The brief's order rule wins, so it stays above the turn. If the lead wants it under, it is one CSS `order` line on `.sx-turn` with the DOM unchanged. Leave a `ponytail:` note saying so.
- **Tool rows**:
  - `.sx-feed .tool` rows are 28 tall: icon, verb, `--mono` argument at `--fs-sm`, result in `--t2`, time at the right in `--fs-meta` mono.
  - `.toolrun > summary` is the same row look.
  - The `<details>` and `<summary>` elements stay (tests click `summary` and read `pre.result`).
- **Speaker** (`rows/engine.tsx:60`): the emoji gives way to the `speaker` icon in a 24 px ghost icon button (`.ibtn`). It keeps `aria-label` `Read aloud` / `Stop reading aloud` and `title`. The `…` and `■` states keep their words.
- **Learn line** (`LearnLine.tsx`): the root becomes `row skline learnline`. `.learnline` gets a 2 px `--accent` left rule, `--hover` fill, `--fs-sm` text, and Undo as a 28 px ghost button. Take the learn rule off `PENDING_ACCENT` in `tokens.test.ts`.
- **Chat chips and rows**:
  - `.chip` is 500, with no tracking.
  - `.divider` (in `chat.css`) is sentence case, 500, no tracking (audit 4).
  - `.mem-row` and `.auto-row` drop `--mem` text (audit 11); they become `--t2`.
- **Run line, question card, receipt, output**: radii, padding and type onto tokens. The question card's first button stays ink.
- **Focus**: the `.cchip` and `.sx-feed` rings use `var(--focus)`.
- **Cost format** (audit 7):
  - Add `brief(usd, unknown?)` to `unknown.ts`: three decimals under $1 and two from $1, with `UNKNOWN_MARK` as `money` does.
  - Use it in `shell.ts:32-34` only (the status bar's chat cost and today's total). `money()` stays 4 decimals everywhere else: budgets, meters, receipts and the turn head. `drive.test.ts:102` says why (a small overage must not hide). Leave a `ponytail:` note at `brief`.
  - `shell.test.ts:15,16,23,28,29,33,40,42` change to the new figures, for example `$0.500 today` and `$1.00`. `money.test.ts` gets a `brief` case, and the guard `money(0.0123)` is still `$0.0123`.
- **Start panel** (`start-panel.css`): chips at `--ctl-sm`, radius `--r-ctl`, `--fs-sm`.
- Take `chat.css`, `chips.css`, `start-panel.css`, `memory-row.css` and `auto-row.css` off `PENDING`.

Test or check:
- the `shell.test.ts` and `money.test.ts` edits;
- the token test with the five files off `PENDING`, red with one raw size planted back.

Browser tests at risk:
- `live.browser.test.ts:259-279` (the scroll test): the composer gets about 20 px taller, so the log gets shorter. The test checks only scroll at the bottom and the Jump pill, so it should hold.
  - The `Jump to live ↓` button (`Chat.tsx:208`, class `.pill` in `chat.css`) sits at `bottom: 112px`. That offset must clear the new composer. Set it from the composer's height, not a guess.
  - If it fails, the cause is layout. Do not loosen `- 2`.
- `live.browser.test.ts:220-224`: a knot inside the log's box after `scrollIntoViewIfNeeded`. It depends on geometry only through the log's box. Run it.
- `live.browser.test.ts:262`: `.sx-track` keeps `content-visibility: auto`. Do not drop that rule.
- `live.browser.test.ts:292-297`: `sx-flow` on the running `.sx-seg`, `sx-spin` and the horse's `g-body` stay. Feed motion is not "decoration": the rein's flow is the live state.
- `smoke.browser.test.ts:124`: `getByRole('heading', { name: /^Reply 1 · done/ })` stays true, because the title is only visually hidden.
- `skill-ui.browser.test.ts:167-206`: `.skline` and its `Undo`, `Open` and `See changes` buttons keep their names.
- `app/test/read-aloud.browser.test.ts`: finds the speaker by name. Run it.
- `media.browser.test.ts`, `question-media.browser.test.ts`, `horse.browser.test.ts`, `vibe.browser.test.ts`, `start-panel.browser.test.ts`, `chat-draft.browser.test.ts`, `memory-row.browser.test.ts`, `plain-words.browser.test.ts`: classes unchanged. Run them.
- `models-words.browser.test.ts:89`: the board still uses `money()` (T6 decides), so no change here.

Shots: `chat`, `chat-empty`, `palette`, against `E:/bench/w41-mock/chat.png` and `chat-light.png`.

---

## T3. Memory. About 2 h. Wave 2.
Files: `MemoryPage.tsx`, `LearnedList.tsx`, `memory-page.css`, `packages/app/test/learned.test.ts`.

Do:
- **Page frame**:
  - `.memp` gets padding `var(--s5) var(--s6)`, max 880, left aligned.
  - The head keeps its `h2` element ("What Reins remembers"; tests find it by name) at `--fs-title` 500.
  - `PAGE_LINE` is the lead in `--t2`. The folder dropdown sits at the right.
- **Gate states** (`MemoryPage.tsx:218-239`):
  - `.memp-state` drops `min-height: 40vh` and the centring.
  - It becomes one compact card row: a state dot, the same words, then the same buttons (audit 24, `w41-mockup.html:429`).
  - Class names, words and buttons stay.
- **Notes list**:
  - `.memp-kind` goes to `--t3` (audit 11).
  - The selected row is `--sel` with no blue bar.
  - `.memp-list`, `.memp-detail` and `.memp-tag` move to tokens (radius `--r-card` and `--r-key`).
- **Placeholder**: `Search notes...` becomes `Search notes` (audit 34; no test looks for it).
- **What Reins learned** (`LearnedList.tsx`): one card `ul.ledger`, one `li` per change, as `w41-mockup.html:432-437`. Each row has:
  - the time (`--fs-meta` mono `--t3`);
  - what;
  - why (`--fs-sm` `--t2`);
  - an `Undo` button (`--ctl-sm`), or `Undone <when>`.
  - The section keeps `aria-label="What Reins learned"` and its heading text, as a section title at `--fs-read` 500.
  - The line `Memory changes made elsewhere are in the sections above.` goes (audit 25). The server's `/learned` note keeps its own line; that is not this file.
  - `LearnedList` stops importing `memory-settings.css`. Its rules live in `memory-page.css`.
- **Learning** (`LearningSettings`): the same `fieldset` and `legend` (semantics, and a test reads words only), drawn as the mockup's card. The checkbox, words and number fields stay.
- Take `memory-page.css` off `PENDING`.

Test: in `learned.test.ts:74`:
- `'Jan 02 09:30  a rule in About you: "Use pnpm."'` becomes two checks, the time and the what, inside the same `li`. That keeps "a row shows when and what".
- `'Memory changes made elsewhere are in the sections above.'` becomes `not.toContain`, because the line was removed on purpose (audit 25).
- Everything else in the file is unchanged.

Browser tests at risk:
- `memory-page.browser.test.ts:108-138`: the heading by name, `.memp-tidy`, `.memp-kind`, and the `Written by` segment `aria-pressed`. Names and classes stay.
- `memory-page.browser.test.ts:218-238`: the `.memp-state` words and its `Settings` button. The button still opens Settings, Memory (T4 owns where the nav sits; that test's nav query is page-wide).
- `tidy.browser.test.ts`, `growth-chat.browser.test.ts:77`: unchanged names.

Shots: `memory`, against `E:/bench/w41-mock/memory.png`.

---

## T4. Settings. About 3 h. Wave 2.
Files:
- `App.tsx`, `settings/Settings.tsx`, `settings/Section.tsx`, `settings/providers.tsx`, `settings/settings.css`, `Providers.tsx`, `memory-settings.css`;
- `app.css` (the `.providers` ... `.isummary` block only);
- browser tests: `settings.browser.test.ts`, `providers.browser.test.ts`, `front-door.browser.test.ts`, `chat-cap.browser.test.ts`, `firstrun.browser.test.ts`.

Do:
- **Nav in the side panel** (owner choice 1):
  - `Settings.tsx` exports `SettingsSide`: an `aside.rail` holding the `.sidehead`, then the nav.
    - The head is `<h2>Settings</h2>` plus an icon button `aria-label="Close settings"` (`x` icon).
    - The nav is `<nav className="snav" aria-label="Settings sections">` with only the five section buttons, as today. Tests read `allInnerTexts()` of its buttons.
  - `App.tsx:455-472`: while `settings` is set, the side column draws `SettingsSide` in place of the Chats, Agents or Playbooks side.
  - `Settings` keeps `<main className="providers" aria-label="Settings">`, now without its own nav and header.
  - Section buttons are `.item` rows (`--row`, `--t2`). The current one is `--sel`, weight 500 (not 700, audit 3).
- **Section** (`Section.tsx`):
  - The `h3` stays an `h3` (tests ask for level 3). `.mset > h3` is `--fs-title` 500 `--t1`, no `--mem` (audit 9).
  - The line under it is the lead in `--t2`.
  - `Saved.` becomes `Saved` (audit 8). `w5Settings.test.ts:98` checks `not.toContain('Saved.')`: keep its meaning by checking `not.toContain('Saved')`.
  - Details and More: the `<details>` and `<summary>` stay. The summary loses the native triangle (`list-style: none`) and gets a chevron that turns, as a 44 px row with hairlines (audit 30). Tests click `summary` and `details.sdetails > summary`.
- **Providers** (`Providers.tsx` `Row`, only when `!pane`): one card `ul.plist`, one `li.prow` per provider (audit 29, `w41-mockup.html:494-501`). Each row has:
  - the mark;
  - the label with the `code` id;
  - the meta line;
  - the state as a dot and words in `.pstatus` (the class stays: `front-door.browser.test.ts:168` reads it);
  - then the one fitting primary action as a button: `Log in` when `canLogIn`, else `Test connection`;
  - then `<Pop icon="dots" label="More">` (reuse `Pop.tsx`, as the title bar does) holding every other action as `role="menuitem"` `.mi`, with the same words:
    - `Test connection` (when it is not the primary), `Set key`, `Clear key`, `Edit`, `Trust`, `Customize`, `Export`, `Re-install`;
    - a separator, then `Remove` / `Remove my copy` as `.mi.danger`.
  - The confirm (`pconfirm`, `Remove <label>`, `Keep`), the key form and the trust and allow dialogs open under the row as now.
  - The status sentence that repeats the meta (audit 29) is kept only as the `.pstatus` words. No words are lost: `front-door.browser.test.ts:167` finds `MISSING` in the row.
  - **Pane mode (the Marketplace detail) keeps its buttons.** `Remove` there loses `danger` (red means wrong, not exists). The confirm's final `Remove <label>` keeps `danger`.
  - `Add custom endpoint` loses `primary`. One ink button per screen at most, and here the ink is the row's `Log in`.
- **Memory settings** (`memory-settings.css`): `.mset` padding and gaps from tokens. `.mset-what` and `.mset-cost` go onto tokens. The bold labels become 500.
- Take `settings/settings.css` and `memory-settings.css` off `PENDING`, and the providers selectors off `ALLOW_LINES_T1`.

Test edits (each keeps its check):
- `settings.browser.test.ts`:
  - `:86` `sectionList` drops the `settingsMain(page)` scope (`page.getByRole('navigation', { name: 'Settings sections' })`): the list moved to the side panel and is still the one list of sections.
  - `:109` the `Settings` heading level 2 is asked of `page`, not `main`.
  - `:139` and `:151` `main.getByRole('button', { name: 'Close', exact: true })` become `page.getByRole('button', { name: 'Close settings', exact: true })`. The same action closes Settings, and the next line still checks that `main` detaches.
  - `:100` `size()` keeps `main.providers`.
- `front-door.browser.test.ts:109,169` and `:174`, `chat-cap.browser.test.ts:90`, `firstrun.browser.test.ts:263`: the same two changes (nav scope to `page`, `Close settings`).
- `providers.browser.test.ts:106-165`. A helper `more(row, name)` opens the row's `More` and clicks `getByRole('menuitem', { name })`. Then:
  - `Set key` (`:106,115,117`), `Clear key` (`:111`, a `waitFor`) and `Remove` (`:164`) go through it;
  - `Test connection` (`:143,155`) stays a button when it is the row's primary action; otherwise it goes through `more`;
  - `Log in` (`:102`) stays a button;
  - `Remove formed` (`:165`) stays a button (the confirm);
  - `:163` "no Disable or Enable" now counts buttons and menu items.
  - Each action is still done once, by keyboard-reachable controls, with the same result. Only the path is one step longer. Say so in the report: the brief keeps keyboard paths, and this one gains a step by the owner's choice (audit section 5 item 5).

Browser tests at risk:
- `settings.browser.test.ts:128`: each section fits one screen (Memory 2x, Mods any). The new title and 32 px controls add height, and the Providers card and the `.hint` with no padding take some away.
  - If Safety or Roles scroll, tighten gaps (`--s3` inside sections, `--s5` between groups). Never change the test.
- `memory-settings.browser.test.ts:64-150`: `details.smore`, `summary.mset-bhead`, `.mset-what`, `.mset-backend`, `fieldset > legend`, `.dd-menu`, `getByRole('heading')`. Classes and elements stay.
- `goal-chip.browser.test.ts:89-91`, `p29c.browser.test.ts:67-151`, `memory-page.browser.test.ts:236-238`: nav queries are page-wide already. `p29c:77` asks for a level 3 heading in `aside.mdetail` (T5's pane); untouched.
- `firstrun.browser.test.ts:116,261-262`: `li.prow` in the `Providers` list. The class stays.

Shots: `settings-providers`, `settings-safety`, `settings-mods`, and `memory` (its Settings button), against `E:/bench/w41-mock/settings.png`. Take one extra shot with a row's More menu open.

---

## T5. Mods. About 2 h. Wave 2.
Files: `ModStore.tsx`, `modstore.css` (not the `.marketplace` dialog rules), `SpeechSettings.tsx`, `DiscordSettings.tsx`, `settings/mods.tsx`.

Do:
- **Speech and Discord**: they are `<details className="sdetails">` (T4 styles the chevron). Each summary gets a quiet state word at the right in `--fs-sm` `--t3`, from data the component already has (`Off`, `On`, `Connected to N servers`). If a component does not have it, leave the word out and say so; do not add a fetch.
- **Store** (`.mstore.inline`): one card with radius `--r-card`.
  - Head: the `mtabs` segment with counts in `--mono` `--t3`, search 240 wide, `Add MCP server` (`w41-mockup.html:556-561`).
  - The category column is 232 wide with no truncation (audit 31). Counts are mono `--t3`, rows `--row`.
  - `.mlist .sec` is sentence case, `--fs-read` 500, no tracking (audit 4). Its text is unchanged in the DOM.
  - Rows (`li.mrow`, `.mpick`, `.mname`, `.mdesc`): `--fs-ui` 500 names, `--fs-sm` `--t2` lines, 32 px tiles with radius `--r-ctl`.
  - `.mpill`: a dot and words, with no outline and no fill (audit 13). The text stays (`mcp.browser`, `p29c` read it). `.mpill.ok` and `.mpill.warn` colour only the dot (`::before`).
  - The detail pane (`aside.mdetail`): `h3` at `--fs-read` 500, `dl` at `--fs-sm`.
- **Not done, on purpose**: the mockup's on/off switches per mod. The app has no enable or disable for mods (`providers.browser.test.ts:162` checks there is none), so a switch would be a new feature. Remove stays in the detail pane (`Row` with `pane`, T4 keeps its buttons). Say so in the report.
- Take `modstore.css` off `PENDING`, except the `.marketplace` lines, which stay in `ALLOW_LINES_T1` until T8.

Browser tests at risk:
- `settings.browser.test.ts:189-195,278-350`, `firstrun.browser.test.ts:201-296`, `p29c.browser.test.ts:70-108`, `mcp.browser.test.ts:59-108`, `front-door.browser.test.ts:111`: `li.mrow`, `.mpick`, `.mpill`, `aside.mdetail`, `getByRole('tab', { name: /^Browse/ })`, `Add`, `Remove`. Classes, roles and names stay.
- `skill-ui.browser.test.ts:113,132`: `.dd-group` is T8's.

Shots: `settings-mods`, `marketplace`, against `E:/bench/w41-mock/mods.png`.

---

## T6. Agents and Schedule. About 2 h. Wave 3.
Files:
- `agents.css`, `AgentBoard.tsx`, `AgentPanel.tsx`, `SchedulePage.tsx`, `schedule-page.css`;
- `packages/server/test/models-words.browser.test.ts` (one regex, only if the board's cost format changes).

Do:
- **Agents**:
  - One left edge at `--s6` for the title, the line, the summary and the list (audit 21). The `.titlebar` inside `main[aria-label=Agents]` keeps its classes, with padding from tokens.
  - `.agsum .n` is `--fs-title` 500 `--t1` with no negative tracking.
  - Need and running are shown by a 6 px dot before `.l` (`::before`), not by coloured digits (audit 12). The words in `.l` stay.
  - Rows `.ag` are at least 48 tall, radius `--r-card`.
  - `.ag.need` loses the amber outline. The state dot and `.agline.need` words carry it.
  - `.agtag`: `--r-key`.
  - The meter bar is 2 px.
  - Today's spend uses `brief()` (T2), so `$0.020 Spent today`. `models-words.browser.test.ts:89` changes its regex from `\$0\.0200` to `\$0\.020`: the same total, in the status bar's format.
- **Changes view** (`.chsplit`, `.diff`, `.dl`, `.file`): tokens only. `.dl.add` and `.dl.del` keep their tints, which carry meaning.
- **Schedule** (audit 8): the same frame as Memory: the title (keep the element), the lead, then one card `ul.schp-jobs` of rows with hairlines.
  - Times (`.schp-when`, `.schp-next`) are `--mono` `--fs-meta` `--t3`, not `opacity: .75`.
  - `.schp-last.*` keep their colours as a dot and words.
- Take `agents.css` and `schedule-page.css` off `PENDING`.

Browser tests at risk:
- `agents.browser.test.ts:155-296`: `.ag`, `.ag[data-state="need"]`, `.agname`, `.agline`, `.agmeter` text (`1 turn · $0.3100 of $4` stays: meters keep `money`), `.agsteps i`, `.agsub .ag`, `.agsum` innerText, `.slist li`, `.tail`, `.dl.*`, `.group.parallel`.
  - `:291` and `:292`: zero animations under reduced motion. Add no motion outside the one reduce rule's reach.
- `parallel-plain.browser.test.ts`: `.agents .ag .agname`.
- `app/test/schedule-page.test.ts`: `lastWords` text unchanged.

Shots: `agents`, `schedule`.

---

## T7. Playbook. About 2.5 h. Wave 3.
Files: `playbook.css`, `canvas.css`, `menu.css`, `inspector.css`, `window.css`, `viewer.css`.

Do:
- **Motion** (audit 35-37):
  - Delete `sx-wiggle`, `sx-nudge`, `sx-bump`, `sx-float`, `sx-bob` and `sx-sweep` and their uses.
  - Delete the orbit ring: `@property --spin`, `sx-orbit`, the conic `::before` in `playbook.css` and `canvas.css`. That removes the `white` and `black` words with it.
  - Delete `cv-pop`, and `cv-add-pop`'s scale overshoot: a fade with `var(--slow) var(--ease)` stays.
  - **Keep** `sx-glow` (the one live pulse), `sx-blink` on the live badge dot, `sx-lnin`, `sx-wire` on a running wire, and `sx-spin`.
  - Every remaining `ease-out` or `ease-in-out` becomes `var(--ease)`.
- **Kind colours stay** on tiles, glyphs, `.sx-k`, wires and `.hl-heading[data-colour]`. They are the canvas's meaning. Only weights change: 600 and 700 become 500 (`.cv-fam`, `.cv-title`, `.sx-k`, `.sx-row b`, `.hl-heading`). Keep the text on kind tiles `--t1`, and keep each tile's `color-mix(... 15%, var(--raised))`, so a block stays readable in both themes.
- **Type**: `.sx-blk` `--fs-sm`; `.cv-face` `--fs-ui`; `.cv-sub` and `.cv-disc` `--fs-meta`; the `.cv-disc::before` letter `--fs-title`; the gutter and editor `--fs-sm` with a 22 px line (a line box, not a font size); the kind headings in the Inspector and the add menu `--fs-read` 500 (audit 9).
- **Radii**: blocks `--r-ctl`, nodes `--r-card`, menus (`.sx-menu`, `.cv-add`) `--r-card` with 32 px rows (`.sx-menu button` height `--row`).
- Take the six files off `PENDING`.

Browser tests at risk:
- `canvas.browser.test.ts:523-532`: with motion on, a running node has more than 0 animations. `sx-glow` and the badge blink keep that.
- `live.browser.test.ts:349-354`: the waiting block's cue has **more than 1** animation, and 0 under reduce. After the cuts: `sx-glow` on the cue plus `sx-blink` on the badge dot make 2. Run it. If it reads 1, keep `sx-lnin` on the live log lines too. Never lower the `> 1`.
- `live.browser.test.ts:425-428`: the `.sx-zoom` bar does not move when Follow is pressed. Padding changes on `.sx-zoom` must not depend on state.
- `canvas.browser.test.ts`, `canvas-chips.browser.test.ts`, `smoke.browser.test.ts:213-308`, `skill-ui.browser.test.ts:145-160`, `w2c.browser.test.ts`, `memory-page.browser.test.ts:259-266`: `.blk[data-id]`, `.cv-port`, `.cv-start`, `.cv-time`, `.cv-disc`, `.cv-window`, `.cw-*`, `.sx-zoom output`, `.sx-livebadge`, `.gutter .ln[data-state]`, `aside[aria-label="Inspector"]`, `.cv-viewer`, `.cv-cursor`, `.cv-row`. Classes stay. `canvas.browser.test.ts:199` compares menu and view boxes: the menu must stay inside the view.
- `smoke.browser.test.ts:497`: the grid `background-size` of `.sx-view` stays 22 px.

Shots: `playbook`, both themes. Look hard at light: every kind's tile, text and wire must read.

---

## T8. Dialogs and menus. About 2 h. Wave 3.
Files:
- `app.css` (`.pop`, `.mi`, `.sepline`, `.toast`, `.cbar*`, `.search`, `.banner`, `.center` only);
- `dropdown.css`, `modstore.css` (`.marketplace` and `::backdrop` only);
- `Pop.tsx`, `ContextMenu.tsx`, `CommandBox.tsx`, `Welcome.tsx`, `ImportSummary.tsx`, `JobPrompt.tsx` (each only if a class must change).

Do (audit section 5, item 10):
- **Dialogs** (`.marketplace`, the welcome, import, job prompt): `--r-panel`.
- **Popovers** (`.pop`, `.dd-menu`, `.cbar`): `--r-card`, `--pop-shadow`.
- **Menu rows** (`.mi`, `.dd-opt`, `.cbar li`): `--row` tall, `--r-ctl`.
- **`.dd-group`**: sentence case, `--fs-sm` 500 `--t3`, no tracking. The DOM text stays: `skill-ui.browser.test.ts:132` lowercases `innerText`, and `:113` matches `/skills/i`.
- **Destructive items**: `.mi.danger` stays last, after a `.sepline`. That is already true in `TitleBar.tsx:32-33`; T4 does the same for Providers.
- **Confirm buttons**: ink, except a final destructive one, which is `button.danger` (red text on raised, from T1).
- **`.toast`**: tokens. `.banner`: 500, not 600.
- Popover motion: `pop-in` with `var(--fast) var(--ease)`, no scale.
- Take `dropdown.css` off `PENDING`, and its selectors off `ALLOW_LINES_T1`.

Browser tests at risk:
- `palette.browser.test.ts`: the listbox `Commands and skills`, `.dd-group`, and the `Marketplace` dialog by name.
- `goal-chip.browser.test.ts`, `memory-settings.browser.test.ts:131`: `.dd-menu`.
- `firstrun.browser.test.ts:206`: the `Welcome to Reins` heading.
- `mcp.browser.test.ts:59`: the `Marketplace` dialog.
- `smoke.browser.test.ts:142`: the `Commands and skills` listbox.
Names and classes stay.

Shots: `menu`, `palette`, `marketplace`.

---

## T9. Start screen and empty states. About 1 h. Wave 3.
Files: `FrontDoor.tsx`, `front-door.css`, `folder-wait.css`, `packages/app/test/frontDoor.test.ts`, `packages/server/test/front-door.browser.test.ts`.

Do (audit 11):
- The horse mark at 40 px above the title. Reuse the logo SVG from T1: import the exported paths, and do not copy them.
- The title `Let the AI code without fear` with no period (audit 8), `--fs-title` 500.
- The three proof lines `--fs-ui` `--t2`.
- One ink button (`Open a project folder`).
- The path row: `--ctl` input and `Open`.
- Recent folders as `--row` rows. The age words go to `--mono` `--fs-meta`, and the words do not change.
- `.fdoor button` and `.fdoor input` drop their own raw radii and padding for the global ones.
- Take `front-door.css` and `folder-wait.css` off `PENDING`.

Test edits:
- `frontDoor.test.ts:100` `toContain('Let the AI code without fear.')` becomes `'Let the AI code without fear'` plus `not.toContain('fear.')`.
- `front-door.browser.test.ts:62`: the exact text without the period.
- Both still check the one lead line.

Browser tests at risk: `front-door.browser.test.ts:62-115`: `Open` disabled, `Recent folders`, `.statusbar` alert. Names stay.

Shots: `start`, `chat-empty`.

---

## T10. Sweep. About 2.5 h. Wave 4, after every other task.
Files: every `packages/app/src/**/*.css` still in `PENDING` or `ALLOW_LINES_T1`, plus `tokens.css` (to delete the `--r1`, `--r2`, `--r3` and `--logbg` aliases once nothing uses them), plus `tokens.test.ts`.

Expected left over: `memory-drafts.css`, `memory-controls.css`, `parallel-plain.css`, `restore.css`, `horse.css` (no sizes; check it), what is left of `app.css` (`.group.parallel`, `.bg*`, `.pathbox`, `.parallelstart`, `.qcard`), and any line a screen task left.

Do:
- Every raw font size goes onto a type token (the audit's mapping). Every raw radius goes onto a radius token. Padding, margin and gap go onto `--s*` where they are layout.
- `font-weight` 550, 600 and 700 become 500.
- `letter-spacing` goes, and so do `text-transform: uppercase` and every remaining `opacity: .7`-style dimming of text that should be `--t2` or `--t3`.
- Empty `PENDING` and delete `ALLOW_LINES_T1`. `ALLOW` holds at most 3 exact entries, each with a reason.
- Grep `src/**/*.css` for off-grid px in `padding`, `margin` and `gap` (5, 7, 9, 11, 13, 14, 18, 22 and so on), and fix each, or name it in the report with why (a 1 px optical nudge, a shape size).
  - There is no test for the grid. The mockup itself uses 2, 6 and 10 px insets in small controls, so a strict test would be wrong. Skipped: a grid test; add one if drift comes back.

Test: the token test passes with `PENDING` empty and `ALLOW` at 3 or fewer. Then the full app vitest, and every `*.browser.test.ts` against a fresh build.

Shots: every screen, both themes, into `E:/bench/w41-shots/T10/after/`. That is the set the lead compares with the mockup and with T0's `before`.

---

## Risks the lead should watch
- **The light theme**:
  - `--raised` turns from white to #f4f4f5, so raised buttons, the user turn and cards go grey on a white main. That is the mockup, but every light shot needs a look.
  - `--t3` light is 4.9:1 on white and about 4.6:1 on `--raised`. The contrast test checks it on `--main`, `--side`, `--raised` and `--pop` (with `--pop` small print exempt as now).
  - The light shadows change to the audit's two values. The popovers' edge must still show on white.
- **The Playbook canvas**: kind tiles mix 15% of the kind into `--raised`. With the new raised and main, check every kind in both themes (the `playbook` shot) against the 3:1 kind test. Removing the orbit and the sweep takes away the main "it is running" motion. `sx-glow` must stay visible, and `live.browser.test.ts:352` (more than 1 animation) guards it.
- **Dialogs and menus**: `.pop` is used for the title bar More, the Run in parallel popover, and (after T4) each provider row's More. A row's More near the bottom of the Providers card can open off-screen: `Pop` opens down. Check the shot with the last row's menu open. If it is cut, the fix is in `Pop.tsx` (T8), not a new component.
- **Windows font rendering**: Geist at 14 px and 12 px under ClearType. Electron gets subpixel colour fringes on Windows that headless Chromium shots do not show (audit 2 saw them on the rail labels). `-webkit-font-smoothing` does nothing on Windows.
  - Nothing goes under 12 px.
  - Only weights 400 and 500.
  - The rail labels are `--t3` at 12/16.
  - The lead opens the real desktop app once after T1 and once after T10 and looks at the rail, the status bar and a 13 px help line. Headless shots cannot prove this.
- **Chat height** (the input and the message list):
  - T2 makes the composer about 20 px taller, and T1 makes the status bar 4 px taller and the title bar 2 px taller, so the log loses about 26 px.
  - `live.browser.test.ts:259-279` (bottom-stick, `Jump to live ↓`, End) and `:220-224` (a knot inside the log's box) depend on this only through overflow. The 130 seeded rows overflow with room to spare.
  - The `Jump to live ↓` pill sits at a fixed `bottom: 112px` (`app.css:167`, which T0 moves to `chat.css`). T2 must move it with the composer, or it covers the input.
- **Settings height**: `settings.browser.test.ts:128` demands that a section fits one screen. Taller controls (32 px) and a 20 px title push the other way from the slimmer Providers card. T4 measures. The answer is tighter gaps, never a looser test.
- **Keyboard paths that change**: only the Providers row actions, which move behind `More` by the owner's choice (audit 5, item 5). Every action stays reachable by Tab and Enter (`Pop` is a button with a `menu` of `menuitem`s). The path is one step longer. Everything else keeps its tree order.
- **Mockup differences on purpose**:
  - The reply's meta stays above the turn (order rule). T2 leaves a one-line way to move it.
  - Mods has no on/off switches (no such feature). See T5.
  - The status bar keeps `Chat N% full` and adds the meter, where the mockup says `Context 62k of 200k` (the words a test reads, and the same meaning).
  - The costs in budgets and receipts keep 4 decimals (`drive.test.ts:102`). Only the status bar and the board's daily total use the short format.
- **T0's cascade**: the split changes which rule wins when two rules of equal weight from moved and unmoved chunks meet. For example, `.mrow` is in both `app.css:691` and `modstore.css:383`. The byte-equal shots are the guard. If a pair differs, T0 fixes the import order before anything else starts.

---

## Waves and cost

W40 measured $3 to $8 per Sonnet medium builder session.

```
Wave 0  T0   Split app.css by owner + screenshot harness            $2 to $3
Wave 1  T1   Tokens, token-only test, shell (rail logo, side panel,
             title bar, status bar)                                 $5 to $8
Wave 2  T2   Chat                                                   $5 to $8
        T3   Memory                                                 $3 to $5
        T4   Settings (nav in the side panel, Providers card)       $5 to $8
        T5   Mods                                                   $3 to $5
Wave 3  T6   Agents and Schedule                                    $3 to $5
        T7   Playbook                                               $4 to $6
        T8   Dialogs and menus                                      $3 to $5
        T9   Start screen and empty states                          $2 to $3
Wave 4  T10  Sweep onto tokens, PENDING empty                       $4 to $7
```

Eleven sessions, about **$39 to $63**.
