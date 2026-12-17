# W41 "look": implementation plan (v2)

Inputs:
- `docs/plan/w41-plan-brief.md`;
- `docs/plan/w41-audit.md` (audit, direction, tokens, build order);
- `docs/plan/w41-mockup.html` (renders: `E:/bench/w41-mock/*.png`);
- the review `E:/bench/w41-review-out/final.txt`.

Base: feat/w41-look at 5008c29 (main c60570f plus docs). The owner's three open choices (audit section 6) go as the mockup shows them:
- the Settings nav sits in the side panel;
- the user's turn is a left-aligned raised card;
- saddle tan is used only for the logo and the rein line.

v2 applies the plan review. "Changes from v1" at the end lists what moved.

## Rules for every builder
- **Your tree.** Work only in the worktree the lead made for your task (`E:/coding/reins-w41-<task>`; see "Worktrees").
  - Never open, build in or write to another worktree, the main tree `E:/coding/reins-wt-w41`, or another task's `dist`.
  - Do not git add, commit, stash, checkout, reset or merge. The lead does that.
  - Touch only the files your task names. If you must touch another, stop and say why in the report.
- **Off limits.** Never read a home folder, `.env`, auth files or tokens. Make no paid model runs. Browser tests use the fake providers they already use.
- **Look only.** Every feature, route, label meaning, keyboard path and the order of things stays. The one stated exception is T4b's provider More menu. Add no new dependency. Keep React and plain CSS files.
- **Tokens only.** Every CSS value you write is one of these:
  - a token from `tokens.css`;
  - a shape size (a 6 px dot, a 2 px rein, an 18 px icon, a 22 px code line box).
  This means:
  - no raw colour (hex, colour functions, named colours);
  - every font size is a `--fs-*` token;
  - every padding, margin, gap and inset px value is in {0, 1, 2, 4, 6, 8, 10} or a multiple of 4.
  The token test (T1a) enforces all of this.
- **Classes and names stay.** Browser tests find things by role and name, and by many classes (`.statusbar`, `.memp-state`, `li.prow`, `.pstatus`, `li.mrow`, `.mpick`, `.mpill`, `.skline`, `.chip.speaker`, `.agsum`, `.sx-kbtn`, `.sx-turn`, `.log`, `.blk`, `.dd-group`). Restyle them. Do not rename them.
  - If you change visible text, an accessible name, or where a control sits in the tree, and a test looks for it, change that test in the same task, keeping what it checks.
  - Write each such change in the report as `old -> new, why the meaning is the same`.
- **Your files leave the pending list.** Every CSS file you own starts with the line `/* tokens: pending */` (T1a adds it). Delete that line from each file you own, and make the token test pass for it. You never edit `tokens.test.ts`. Only T1a, T1b (one exception line) and T10 do, each alone in its wave for that file.
- **Runs**, all in your worktree and in the foreground:
  1. vitest with `--pool=threads --maxWorkers=2` on the app tests you touched, always including `packages/app/test/tokens.test.ts`;
  2. `tsc --noEmit -p .` in `packages/app`;
  3. eslint on your changed files;
  4. `npm run build -w @reins/app`;
  5. the browser tests named in your task (they run against your own `packages/app/dist`).
- **Line endings.** Check `git ls-files --eol <file>` first, and keep each file's endings (the tree is CRLF).
- **Screenshots.** The harness is already in your worktree at `packages/server/test/zz-shots.browser.test.ts` (the lead copies it in).
  - Before your first edit, run it with `SHOTS_TASK=<task> SHOTS_WHEN=before SHOTS_SCREENS=<your screens>`. At the end, run it again with `SHOTS_WHEN=after`.
  - Images go to `E:/bench/w41-shots/<task>/<when>/<screen>-<theme>.png` at 1440x900, dark and light.
  - Delete the harness file from your worktree before you report.
- **Report** to `docs/plan/w41-report-<task>.md` in your worktree, in short bullets:
  - what changed (file:line);
  - the tests, and which went red without your change;
  - the test edits, each as `old -> new, why the meaning is the same`;
  - the screenshot folder, and anything that does not match the mockup on purpose;
  - anything left.

## Worktrees (the lead runs these)

One worktree per task in every wave, even a wave of one. Each has its own `node_modules`, its own `dist` and its own harness copy.

**Install with `npm ci`, not a junction.** A `node_modules` junction to the main tree would resolve the workspace links `@reins/core`, `@reins/server` and `@reins/app` to the main tree's packages. A builder's build and tests would then read another tree's code.

At the start of a wave, in PowerShell from `E:/coding/reins-wt-w41`:
```
git status --porcelain                      # must be empty: the previous wave is merged and committed
$base = git rev-parse HEAD
foreach ($t in 'T2','T3','T4a') {           # the wave's tasks
  git worktree add -b "w41/$t" "E:/coding/reins-w41-$t" $base
  Push-Location "E:/coding/reins-w41-$t"
  npm ci; if ($?) { npm run build }         # core, server and app, so tests and dist are this tree's own
  Copy-Item E:/bench/w41-shots/zz-shots.browser.test.ts packages/server/test/
  Pop-Location
}
```
When a builder has reported:
```
Push-Location "E:/coding/reins-w41-$t"
git status --porcelain                      # check: only the task's files, and no zz- file
git add -A; git commit -m "W41 $t: <title>"
Pop-Location
```
At the end of the wave, in `E:/coding/reins-wt-w41`:
```
foreach ($t in ...) { git merge --no-ff "w41/$t" -m "Merge W41 $t" }
npm run build; npx vitest run --pool=threads --maxWorkers=2   # the merged wave, app and browser tests
foreach ($t in ...) { git worktree remove "E:/coding/reins-w41-$t"; git branch -d "w41/$t" }
```
- Parallel tasks share no file, so the merges are clean. A conflict means a task touched a file it does not own: send it back.
- The next wave branches from the merged commit.

## Order and files

```
Wave 0: T0   split app.css by owner (pure move) + a stable screenshot harness
Wave 1: T1a  tokens.css, the token test, global rules, the new icons, the pending markers
Wave 2: T1b shell | T2 chat | T3 memory | T4a settings nav | T4b providers | T5 mods
Wave 3: T6 agents and schedule | T7 playbook | T8 dialogs and menus | T9 start screen
Wave 4: T10  sweep: no pending marker left, ALLOW at most 3
```

Who owns which file. No file, CSS included, has two owners in one wave.

| Wave | Task | Files |
| --- | --- | --- |
| 0 | T0 | `app.css`, new `tokens.css` `chat.css` `playbook.css` `providers.css` `agents.css` `menus.css`, `main.tsx`, `tokens.test.ts` (which files it reads) |
| 1 | T1a | `tokens.css`, `app.css` (base rules `:44-61` and the global helpers named in T1a), `icons.tsx`, `tokens.test.ts`, the first line of every CSS file (the marker), `chat.css:` the one `--t1p` line, `memory-page.css:26` |
| 2 | T1b | `app.css` (shell), `Activity.tsx`, `Horse.tsx`, `StatusBar.tsx`, `notify.css`, `usage.ts`, `usage.test.ts`, `tokens.test.ts` (one line) |
| 2 | T2 | `chat.css`, `chips.css`, `start-panel.css`, `memory-row.css`, `auto-row.css`, `rows/engine.tsx`, `LearnLine.tsx`, `shell.ts`, `unknown.ts`, `shell.test.ts`, `money.test.ts` |
| 2 | T3 | `MemoryPage.tsx`, `LearnedList.tsx`, `memory-page.css`, `learned.test.ts` |
| 2 | T4a | `App.tsx`, `settings/Settings.tsx`, `settings/Section.tsx`, `settings/settings.css`, `memory-settings.css`, and these tests: `settings.browser`, `front-door.browser`, `chat-cap.browser`, `firstrun.browser`, `w5-shots.real`, `w9-shots.real` |
| 2 | T4b | `Providers.tsx`, `settings/providers.tsx`, `providers.css`, `providers.browser.test.ts` |
| 2 | T5 | `ModStore.tsx`, `modstore.css`, `SpeechSettings.tsx`, `DiscordSettings.tsx`, `settings/mods.tsx` |
| 3 | T6 | `agents.css`, `AgentBoard.tsx`, `AgentPanel.tsx`, `SchedulePage.tsx`, `schedule-page.css`, `agents.browser.test.ts`, `models-words.browser.test.ts` |
| 3 | T7 | `playbook.css`, `canvas.css`, `menu.css`, `inspector.css`, `window.css`, `viewer.css`, `ContextMenu.tsx` |
| 3 | T8 | `menus.css`, `dropdown.css`, `modstore.css` (`.marketplace` rules only), `Pop.tsx`, `CommandBox.tsx`, `Welcome.tsx`, `ImportSummary.tsx`, `JobPrompt.tsx` |
| 3 | T9 | `FrontDoor.tsx`, `front-door.css`, `folder-wait.css`, `frontDoor.test.ts`, `front-door.browser.test.ts` |
| 4 | T10 | every CSS file still marked, `tokens.css` (alias removal), `tokens.test.ts` (`ALLOW`) |

T4a and T9 both edit `front-door.browser.test.ts`, in different waves (2 and 3).

---

## T0. Split app.css by owner and make a stable screenshot harness. About 2.5 h, $4 to $6. Wave 0.
Files:
- `packages/app/src/app.css`;
- `tokens.css`, `chat.css`, `playbook.css`, `providers.css`, `agents.css`, `menus.css` (new, in `packages/app/src/`);
- `main.tsx`;
- `packages/app/test/tokens.test.ts` (the files it reads only);
- `E:/bench/w41-shots/zz-shots.browser.test.ts` (outside the repo).

### The move
Move these line ranges of `app.css` at c60570f, byte for byte, in this order:

| `app.css` lines | What | To |
| --- | --- | --- |
| 1-2, 4-43 | the fonts and the token blocks | `tokens.css` |
| 162-163, 166-264 | chat, composer, run line, `.qcard` (`:198-208`), `.divider` | `chat.css` |
| 552-667 | the feed | `chat.css`, after the lines above |
| 812-834 | media in the feed | `chat.css`, at the end |
| 265-546 | the editor and canvas | `playbook.css` |
| 668-672 | `.sx-budget` | `playbook.css`, at the end |
| 673-700 | providers, forms, first run | `providers.css` |
| 702, 705-770, 773-779, 781-791 | the agents board and the Changes view | `agents.css` |
| 93-99, 110, 797-807 | `.anchor`, `.pop`, `.mi`, `.sepline`, `.toast` and `.center` (both on `:110`), `.cbar*` | `menus.css` |

These shared helpers stay in `app.css`, in one block just before the reduce rule. Pulled out of the moved ranges:
- `.t2` and `.t3` (`:164-165`);
- `.ln` (`:304`);
- `.note` (`:324`);
- `.sstate*` with its media block (`:325-340`);
- `.sx-sr` (`:365`);
- `[data-colour]` (`:380-387`);
- `.glyph` and `.glyph .ico` (`:405-406`);
- `.activity .ibtn` and the rail dot `.n` (`:703-704`);
- `.add` and `.del` (`:771-772`);
- `.mono` (`:780`).

The `.shell` media query (`:547-550`) also stays in `app.css`, after `:161`.

Everything else stays in `app.css`: the base and shell rules, `.search` and the bell (`:792-796`), the one reduce rule (`:808-810`) and the motion tail (`:836-846`).

Imports: `main.tsx` imports `./tokens.css`, `./app.css`, `./chat.css`, `./playbook.css`, `./providers.css`, `./agents.css` and `./menus.css` in that order, where `./app.css` is imported today (after `App`). Component CSS still loads first.

`tokens.test.ts`:
- `css` becomes `tokens.css` plus `app.css`;
- `sheets()` reads `src/**/*.css` recursively (it misses `settings/settings.css` today, `:91`).
Nothing else changes in the test.

### The harness: `zz-shots.browser.test.ts`
It follows `horse.browser.test.ts`: `openStore(':memory:')`, `startServer` with `PROBE`, and `skipWelcome`.

It seeds with `store.appendLog`:
- **Chat A**, in folder `reins-http`:
  - a user message;
  - `Read` with its result;
  - `Bash` with its result;
  - a plain reply, then `turn_ended` with cost 0.018;
  - a second user message, two tool rows, a reply and `turn_ended`;
  - a `note` row with `learn: 'ab12'` and the text `Learned a rule in About you: "Use pnpm, not npm." (Undo: /learned ab12)`.
- **Chat B**, in another folder: waiting on a tool `question`.
- **Chat C**: a `run_started`, `step_started` and a `question` on a playbook run, as `horse.browser.test.ts:44-48` does.
- **A playbook file** in chat A's folder, so the Playbook tab draws a canvas.

Making it stable, so two runs of the same code give the same pixels:
- After seeding, read the newest row's `ts` and call `page.clock.install({ time: ts + 30_000 })` before `goto`. Then call `page.clock.pauseAt` (or `setFixedTime`) on the same time. Every "ago", elapsed and `useTick` value is then fixed.
- Before each shot, await `document.fonts.ready` and wait 2 animation frames.
- Shoot with `page.screenshot({ animations: 'disabled', caret: 'hide' })`. That freezes `rise`, `pop-in`, `sx-spin`, `sx-glow`, the horse loops and the badge blink.
- Set the theme through localStorage `reins-theme`, then reload. Each shot uses a fresh page at 1440x900.

The screens. `SHOTS_SCREENS` is a comma list, and empty means all. T0 and T10 shoot all.

| Screen | Where |
| --- | --- |
| `start` | front door, no chats (a second server with an empty store) |
| `chat` | chat A |
| `chat-empty` | a new chat with the start panel |
| `agents` | Agents view |
| `memory` | Memory view (memory off: the gate) |
| `schedule` | Schedule view |
| `playbook` | the Playbook tab of chat C, the canvas |
| `settings-providers` | Settings, Providers |
| `settings-safety` | Settings, Safety |
| `settings-mods` | Settings, Mods |
| `marketplace` | the Marketplace dialog |
| `menu` | the title bar More menu open |
| `palette` | the composer with `/` typed |

Env: `SHOTS_TASK`, `SHOTS_WHEN`, `SHOTS_SCREENS`. It skips without the built app, as the other browser tests do.

### Check (the move changed nothing)
1. **The harness is stable.** Build. Shoot `SHOTS_WHEN=before`, then again as `before2`. Every pair must be byte-equal (`Buffer.equals` in a node one-liner run from a scratch folder outside the repo). A pair that differs is noise in the harness: fix the harness (more frozen time, a wait), not the app. Only a stable harness counts.
2. **The move changed nothing.** Make the move, build, and shoot `after`. Every `before`/`after` pair must be byte-equal. A pair that differs, given a stable harness, is a real cascade change from the new import order. Find the rule and put it back where it was. One known case is `app.css:691` `.mrow` against `modstore.css:35`: it keeps winning, because `providers.css` loads after `modstore.css` as `app.css` did.
3. The whole app vitest and every `*.browser.test.ts` stay green.

Browser tests at risk: none, if the shots are equal.

---

## T1a. Tokens, the token test, global rules. About 2.5 h, $4 to $6. Wave 1.
Files:
- `tokens.css`;
- `app.css`: the base rules `:44-61` as numbered at c60570f, plus `.hint`, `.italic`, `.badge` and `.waiting`;
- `icons.tsx`;
- `packages/app/test/tokens.test.ts`;
- line 1 of every CSS file that still has an offender (the marker);
- `chat.css` (the `--t1p` line, from `app.css:621`) and `memory-page.css:26` (the other `--t1p` user).

### `tokens.css`
Audit section 4, value for value, with these changes:
- Type: `--fs-meta 12/16`, `--fs-sm 13/20`, `--fs-ui 14/20`, `--fs-read 15/24`, `--fs-title 20/28`, as `--fs-*` and `--lh-*` pairs.
- Spacing: `--s1` to `--s7` = 4, 8, 12, 16, 24, 32, 48.
- Sizes: `--row 32`, `--ctl 32`, `--ctl-sm 28`, `--h-title 48`, `--h-status 28`, `--w-bar 64`, `--w-side 256`. Keep `--w-insp`.
- Radii: `--r-key 4`, `--r-ctl 8`, `--r-card 12`, `--r-panel 16`. `--r1`, `--r2` and `--r3` stay as aliases (8, 8, 12) until T10.
- Motion: `--ease cubic-bezier(.22, 1, .36, 1)`, `--fast 140ms`, `--slow 240ms`. Duration only. A bare `transition: x var(--fast)` in a file not swept yet still works, with the browser's default easing.
- Neutrals, text roles, `--ink`, `--on-ink`, state colours: the audit tables.
  - Delete `--t1p`; its two users get `--t1`.
  - `--logbg` becomes an alias of `--sunk`. Its third user is `restore.css:5`.
- **Light surfaces that read** (needs the lead's sign-off; it changes two audit values). The audit's light `--sunk` equals `--side` (`#f6f6f7`), and `--raised` `#f4f4f5` sits one shade off it. So the light theme uses:
  - `--side #f8f8f9`, `--raised #f4f4f5` (as the audit), `--sunk #f0f0f2`;
  - the order is main `#ffffff`, then side, then raised, then sunk, then bg `#ececee`, each a visible step.
  - Measured: `--t3 #6e6e76` is 4.8:1 on the new side and 4.60:1 on raised, and `--t2` is 6.7:1 on raised. Dark keeps the audit's values.
- Accent: `--accent`, `--accent-text`, `--logo-head`, and `--brand: var(--accent)` as an alias.
- **Focus, a plain hex per theme** (needs the lead's sign-off; it replaces the audit's 80% mix):
  - dark `--focus: #d39a5a`, 7.35:1 on main and 6.9:1 on raised;
  - light `--focus: #b87a35`, 3.58:1 on white, about 3.4:1 on side and 3.25:1 on raised.
  - The audit's 80% mix in light measured 2.67:1 on white, under the 3:1 a focus ring needs.
- **Popover shadow, keeping the ring**:
  - light `--pop-shadow: 0 0 0 .5px rgba(0, 0, 0, .12), 0 8px 24px rgba(0, 0, 0, .08)`;
  - dark keeps today's ring with the audit's depth;
  - light `--hi: 0 1px 2px rgba(0, 0, 0, .05)`.
- Kind colours: unchanged.

### Global rules (`app.css`)
- `body`: `400 var(--fs-ui)/var(--lh-ui) var(--font)`, `tabular-nums`.
- Buttons: height `--ctl`, padding `0 var(--s3)`, radius `--r-ctl`, weight 500. `.primary` is 500.
  - `button.danger`: `--bad` text on the normal raised button, with the normal `--line2` border.
- Inputs: height `--ctl`, radius `--r-ctl`.
- One focus rule: `:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px }`. It replaces `:51`. Other rings move to `--focus` in their owners' tasks.
- `h2`, `h3`, `code`, `kbd`: type tokens. `kbd` gets `--r-key`.
- `.hint` (`:114`): `--fs-sm`, `--t3`, no padding (audit 20).
- `.italic` and `.badge`: no italic (audit 5); the badge is weight 500.
- `.waiting` (`:137`): no amber border (audit 14).

### Icons
Add `clock`, `speaker` and `x` to `icons.tsx`. They are used by T1b, T2 and T4a in wave 2.

### The token test (`tokens.test.ts`)
Change what exists:
- `isToken` accepts only the exact selectors `:root`, `:root, [data-theme='dark']` and `[data-theme='light']`, and only in `tokens.css`. A rule such as `[data-theme='light'] .x { color: #fff }` is no longer a token block.
- The `--t1p` line leaves the contrast list. The renamed-tokens test adds `--accent`, `--focus`, `--fs-ui`, `--s4` and `--r-ctl`.
- New contrast test: `--focus` is at least 3:1 on `--main`, `--side` and `--raised`, in both themes.
- "brand is for the logo only" becomes "the accent has an allowed set": every rule outside `tokens.css` that uses `var(--accent)` or `var(--brand)` has a selector in this set:
  - the rail logo;
  - the rail rein bar;
  - `.meter i`;
  - `.learnline`;
  - `.horse`;
  - `.cv-start`.
  Fewer users is fine. `--focus` users are not counted.
- `rules()` also walks the bodies of `@keyframes` and `@supports` (each keyframe step is a rule named `@keyframes <name> <step>`).

New `describe('values only from the tokens')`. For every `src/**/*.css` except `tokens.css`, in every non-token rule, keyframe step included:
1. **Font size.** `font-size` is `var(--fs-*)` or `inherit`. A `font:` shorthand is `inherit`, or its size part is `var(--fs-*)`. The line height after `/` may be `var(--lh-*)`, a number, or a px line box.
2. **Colour.** No hex. No `rgb(`, `rgba(`, `hsl(`, `hsla(`, `hwb(`, `lab(`, `lch(`, `oklab(`, `oklch(` or `color(`. No named colour in a value, matched as `(?<![-\w])(white|black|red|green|blue|gray|grey|silver|orange|yellow|purple|pink|brown)(?![-\w])`, against the value after the colon only, so `white-space` never matches. `transparent` and `currentColor` are fine.
3. **The 4 px grid.** In `padding*`, `margin*`, `gap`, `row-gap`, `column-gap`, `inset*`, and in `top`, `right`, `bottom` and `left` when they hold px, every px number (its absolute value, inside `calc` too) is in {0, 1, 2, 4, 6, 8, 10} or a multiple of 4.
4. **`ALLOW`.** One exact list of `[file, selector, value, reason]`, empty at the start, at most 3 entries after T10.
5. **The marker.**
   - A file whose raw text (read before comments are stripped) starts with `/* tokens: pending */` is skipped for checks 1 to 3. The hex and `rgb()` check is never skipped: every sheet is already clean there, and the existing `leaks` test keeps it so.
   - The test fails if a marked file has no offender left, so a task cannot leave a stale marker behind.
6. **Planted cases** (as `sheets({ 'planted.css': ... })` does today), each of which must fail:
   - `.x { font-size: 13px }`;
   - `.x { font-size: 1.08em }`;
   - `.x { font: 600 12px/1 var(--font) }`;
   - `.x { color: white }`;
   - `.x { fill: oklch(70% .1 50) }`;
   - `.x { padding: 7px }`;
   - `@keyframes k { to { color: black } }`;
   - `[data-theme='light'] .x { color: #fff }`.
   And these must pass:
   - `.x { white-space: nowrap }`;
   - `.x { font: 500 var(--fs-ui)/var(--lh-ui) var(--font) }`;
   - `.x { padding: 0 10px; gap: 6px }`.
7. No `fontSize` in an inline style in `src/**/*.tsx`. `Activity.tsx:15` is the one today, so T1a adds that file as a known exception in the test, and T1b deletes the exception along with the style.

T1a adds the marker to every CSS file that still has an offender after its own edits. `app.css` keeps its marker until T10, because its leftover blocks (`.group.parallel`, `.bg*`, `.pathbox`, `.parallelstart`, `.banner`) belong to nobody earlier.

Check: each planted case goes red with the old test file and green with the new one. Report them.

Browser tests at risk:
- `settings.browser.test.ts:128` (a section fits one screen): buttons and inputs grow to 32 px. Run it. If a section now scrolls, report it to T4a. Do not change the test.
- Every other test: names are unchanged. Run the app vitest and the browser suite once.

Shots: all screens (the global rules touch every one).

---

## T1b. The shell: rail with the logo, side panel, title bar, status bar. About 2.5 h, $4 to $6. Wave 2.
Files: `app.css` (the shell rules `:62-161` and the shared `.activity .ibtn` block; not the base rules), `Activity.tsx`, `Horse.tsx`, `StatusBar.tsx`, `notify.css`, `usage.ts`, `usage.test.ts`, `tokens.test.ts` (only to drop the `Activity.tsx` inline-style exception).

Do:
- **Logo** (`Activity.tsx:24`):
  - `<div className="logo" title="Reins">` wraps `<svg viewBox="0 0 1024 1024" aria-hidden="true">` holding the two paths of `public/favicon.svg`. Both paths are `fillRule="evenodd"`. The head is `fill: var(--logo-head)` and the rein is `fill: var(--accent)`. The SVG is 32 px in a 40 px box (`w41-mockup.html:262-264,309`).
  - The title sits on the wrapper because a `title` attribute on `<svg>` gives no reliable tooltip.
  - Export `HEAD` from `Horse.tsx` (it is the same path) and add `REIN` beside it, so the path data lives once. T9 reuses both.
- **Rail**:
  - Delete `LABEL` and `WIDE` (`Activity.tsx:15-16`), and drop the inline-style exception from `tokens.test.ts`.
  - `.activity .ibtn` is 56 x 48, in a column with gap `--s1`, labels at `--fs-meta`. The theme button is 40 tall.
  - The rein bar is `.activity .ibtn[aria-pressed='true']::before`: 2 x 20 px of `--accent`.
  - Schedule gets the `clock` icon (`Activity.tsx:11`).
- **Side panel**:
  - `.rail` gets padding `0 var(--s3) var(--s3)`.
  - `.sidehead` is `--h-title` tall with the title at `--fs-ui` 500.
  - `.item` rows are `--row` tall with gap `--s2` and radius `--r-ctl`.
  - `.group header` is a `--row` head at `--fs-sm` `--t3`.
  - `.search` (`:792-794`) is the mockup's input: `--hover` fill and `kbd`.
- **Title bar**: `--h-title`, left padding `--s5`. The crumb is `--fs-ui`, and the title in it is 500.
- **Status bar**: `--h-status`, `--fs-meta`, gap `--s4`.
  - The context item keeps its words (`Chat 31% full`) and gets a 48 x 2 `.meter` before it, filled with `--accent`, `aria-hidden`.
  - `contextWords` returns `pct` beside `text` (`usage.ts:45`), and `usage.test.ts` gets one case for it.
  - `item()` adds `data-key={i.key}`. The model item is `--mono`.
- **The notify offer stays in the status bar, restyled** (`StatusBar.tsx:37`, `notify.css`):
  - `--fs-meta` `--t2` words;
  - `Turn on` and `No thanks` as 24 px ghost buttons;
  - a hairline before it.
  - The words, `role="group"` and `aria-label="Alerts"` are unchanged.

Test: the `usage.test.ts` case; the token test with the `Activity.tsx` exception gone (red if `LABEL` comes back).

Browser tests at risk:
- `live.browser.test.ts:138`: `.statusbar` `getByText(/^Chat (at least )?\d+% full$/)`. The words stay, and the meter has no text.
- `notify.browser.test.ts:74-95`: the offer's words and `No thanks`. Unchanged.
- `agents.browser.test.ts:155,248`, `navigation 'Views'` everywhere, `memory-page.browser.test.ts:237` (`aria-pressed` on Settings): names come from `aria-label` and stay.
- `horse.browser.test.ts`: the logo is not `svg.horse`.
- `live.browser.test.ts:266,276`: the status bar grows 4 px and the title bar 2 px, so the log is 6 px shorter. Both checks are about overflow and scroll position, and 130 rows overflow with room to spare. Run them.

Shots: `chat`, `agents`, `settings-providers` (the rail, side panel, title bar and status bar), against `E:/bench/w41-mock/chat.png`.

---

## T2. Chat. About 3 h, $6 to $8. Wave 2.
Files: `chat.css`, `chips.css`, `start-panel.css`, `memory-row.css`, `auto-row.css`, `rows/engine.tsx`, `LearnLine.tsx`, `shell.ts`, `unknown.ts`, `packages/app/test/shell.test.ts`, `packages/app/test/money.test.ts`.

Do:
- **Column**:
  - `.sx-feed` is 720 wide, centred: `padding: var(--s6) max(var(--s5), calc((100% - 720px) / 2)) var(--s5)`.
  - The composer is `min(720px, calc(100% - 2 * var(--s5)))`, radius `--r-card`, padding `--s3 --s3 --s2 --s4`. Its controls are `--ctl-sm` and the send button is 32.
  - The textarea keeps its 48 px height and gets `--fs-read/--lh-read`.
- **User turn** (`.sx-note .msg.user`): left aligned, full column width, `--raised`, 1 px `--line`, radius `--r-card`, padding `--s3 --s4`, `--fs-read/--lh-read` (owner choice 2).
- **Reply**: `.sx-feed .msg.agent` is `--fs-read/--lh-read` `--t1`. The column sets the measure, so the `max-width` goes.
- **Turn head** (`.sx-turn > .sx-khead`, `FeedView.tsx:129`). The element, its place before the beads and its accessible text (`Reply 1 · done · 12 s · $0.0641`) all stay:
  - `.sx-turn .sx-ktitle` is visually hidden (the `.sx-sr` clip);
  - the dot `.sx-turn::before` goes;
  - the 26 px indent goes;
  - the state and the rest become one `--fs-meta` `--mono` `--t3` line.
  - The mockup puts this meta under the reply. The order rule wins. Leave a `ponytail:` note that one CSS `order` line on `.sx-turn` moves it, with the DOM unchanged.
- **Tool rows**: `.sx-feed .tool` and `.toolrun > summary` are 28 tall: icon, verb, `--mono` `--fs-sm` argument, `--t2` result, `--fs-meta` mono time. The `details`, `summary` and `pre.result` elements stay.
- **Speaker** (`rows/engine.tsx:60`): keep `className="chip speaker"`, because `md.test.ts:35` and `subagentRows.test.ts:47` assert `<button class="chip speaker"`.
  - Its content, the emoji `🔊`, becomes `<Icon name="speaker" />`. The `…` and `■` states stay.
  - Restyle `.chip.speaker` in `chat.css` as a 24 px ghost icon button: no chip fill, `--t3`, `--hover` on hover.
  - The names `Read aloud` and `Stop reading aloud` stay.
- **Learn line** (`LearnLine.tsx`): the root class is `row skline learnline`.
  - `.learnline` gets a 2 px `--accent` left rule, `--hover` fill, `--fs-sm` words, and Undo as a 28 px ghost button.
  - `.learnline` is in the token test's accent set.
- **Chips and rows**:
  - `.chip` is 500 with no tracking.
  - `.divider` is sentence case, 500, no tracking (audit 4).
  - `.mem-row` and `.auto-row` drop `--mem` for `--t2` (audit 11).
  - The run line, `.qcard`, `.receipt` and `.output` go onto tokens. The question card's first button stays ink.
- **Focus**: `.cchip` and `.sx-feed` rings use `var(--focus)`.
- **Jump pill** (`.pill`, `Chat.tsx:208`): its `bottom: 112px` becomes `calc(<composer height> + var(--s4))`, with the composer height as one local custom property set on `.chat`. It never covers the input.
- **Cost format** (audit 7):
  - `unknown.ts` gains `brief(usd, unknown?)`:
    - `<$0.001` for 0 < usd < 0.001;
    - three decimals under $1 (`$0.042`);
    - two from $1 (`$1.86`);
    - `$0.000` for 0;
    - `UNKNOWN_MARK` as `money` does.
  - `unknown.ts` also gains `briefWords(usd, unknown?)`, the twin of `costWords` (`unknown.ts:9`) on `brief`.
  - They are used in the status bar only: `shell.ts:32` (the chat cost, both the busy and the ended path) and `shell.ts:37` (today's total).
  - `money()` and `costWords()` stay 4 decimals everywhere else: budgets, meters, receipts, the turn head, `AgentBoard.tsx:44` and `AgentPanel.tsx:38`.
  - Leave a `ponytail:` note at `brief`: the short format is for glances only; anything checked against a limit keeps 4 decimals.
  - `shell.test.ts:15,16,23,28,29,33,40,42` move to the new figures, for example `$0.500 today`, `$0.310 + this reply` and `about $1.00 so far, final cost unknown`.
  - `money.test.ts` gets `brief` cases (`0.0004` -> `<$0.001`, `0.042` -> `$0.042`, `1.857` -> `$1.86`) and keeps `money(0.0123) === '$0.0123'` as a guard.
- **Start panel** (`start-panel.css`): chips at `--ctl-sm`, radius `--r-ctl`, `--fs-sm`.
- Delete the marker from each of your five CSS files.

Browser tests at risk:
- `live.browser.test.ts:259-279`: the composer grows about 20 px, so the log gets shorter. The checks are scroll-to-bottom, the `Jump to live ↓` pill, and End. Overflow holds. If a check fails, the cause is the pill or the layout: never loosen `- 2`.
- `live.browser.test.ts:220-224`: a knot inside the log's box. `:262`: `.sx-track` keeps `content-visibility: auto`. `:292-297`: `sx-flow`, `sx-spin` and the horse's `g-body` stay (feed motion is live state).
- `smoke.browser.test.ts:124`: the heading `/^Reply 1 · done/`. It stays, because the title is only visually hidden.
- `skill-ui.browser.test.ts:167-206`: `.skline` and its buttons by name.
- `app/test/read-aloud.browser.test.ts`: the speaker by name.
- `media`, `question-media`, `horse`, `vibe`, `start-panel`, `chat-draft`, `memory-row`, `plain-words` browser tests: classes unchanged. Run them.

Shots: `chat`, `chat-empty`, `palette`, against `chat.png` and `chat-light.png`.

---

## T3. Memory. About 2 h, $3 to $5. Wave 2.
Files: `MemoryPage.tsx`, `LearnedList.tsx`, `memory-page.css`, `packages/app/test/learned.test.ts`.

Do:
- **Page frame**:
  - `.memp` gets padding `var(--s5) var(--s6)`, max width 880, left aligned.
  - The head keeps its `h2` ("What Reins remembers"; tests find it by name) at `--fs-title` 500.
  - `PAGE_LINE` is the lead, in `--t2`. The folder dropdown sits at the right.
- **Gate states** (`MemoryPage.tsx:218-239`):
  - `.memp-state` drops `min-height: 40vh` and the centring (audit 24).
  - It becomes one compact card row: a state dot, the same words, the same buttons.
  - The class, the words and the buttons stay.
- **Notes list**:
  - `.memp-kind` becomes `--t3` (audit 11).
  - The selected row is `--sel` with no blue bar.
  - `.memp-list`, `.memp-detail` and `.memp-tag` go onto tokens.
- **Placeholder**: `Search notes...` becomes `Search notes` (audit 34; no test reads it).
- **What Reins learned** (`LearnedList.tsx`): its own classes, styled only in `memory-page.css`. It drops the `import './memory-settings.css'` (`LearnedList.tsx:5`), so nothing here depends on T4a's `.mset` rules.
  - `<section className="memp-learned" aria-label="What Reins learned">` with its heading text, as a section title at `--fs-read` 500.
  - One card `ul.memp-ledger`, with one `li` per change (`w41-mockup.html:432-437`). Each row has:
    - the time (`--fs-meta` mono `--t3`);
    - what;
    - why (`--fs-sm` `--t2`);
    - `Undo` (`--ctl-sm`), or `Undone <when>`.
  - The line `Memory changes made elsewhere are in the sections above.` goes (audit 25). The server's `/learned` note keeps its own line.
- **Learning** (`LearningSettings`):
  - `fieldset.memp-learning` with its `legend`, drawn as the mockup's card. It replaces `.mset-tidy`.
  - `.memp-learning-what` replaces `.mset-what`, and `.memp-learn-fields` replaces `.mset-fields`.
  - The words, the checkbox and the number fields stay.
- Delete the marker from `memory-page.css`.

Test, `learned.test.ts:74`:
- `'Jan 02 09:30  a rule in About you: "Use pnpm."'` becomes two checks, the time and the what, inside the same `li`. That keeps "a row shows when and what".
- `'Memory changes made elsewhere are in the sections above.'` becomes `not.toContain`, because the line was removed on purpose.
- Nothing else changes. The test reads words, not classes.

Browser tests at risk:
- `memory-page.browser.test.ts:108-138,218-238`: the heading by name, `.memp-tidy`, `.memp-kind`, `.memp-state` with its words and `Settings` button, and the `Written by` segment.
- `tidy.browser.test.ts`, `growth-chat.browser.test.ts:77`.
All unchanged.

Shots: `memory`, against `memory.png`.

---

## T4a. Settings: nav in the side panel, sections. About 2.5 h, $4 to $6. Wave 2.
Files:
- `App.tsx`, `settings/Settings.tsx`, `settings/Section.tsx`, `settings/settings.css`, `memory-settings.css`;
- these tests: `settings.browser.test.ts`, `front-door.browser.test.ts`, `chat-cap.browser.test.ts`, `firstrun.browser.test.ts`, `w5-shots.real.test.ts`, `w9-shots.real.test.ts`.

Do:
- **Nav in the side panel** (owner choice 1):
  - `Settings.tsx` exports `SettingsSide`, an `aside.rail` holding:
    - `.sidehead`, with `<h2>Settings</h2>` and an icon button `aria-label="Close settings"` (the `x` icon);
    - `<nav className="snav" aria-label="Settings sections">`, with only the five section buttons, as today.
  - `App.tsx:455-472`: while `settings` is set, the side column draws `SettingsSide` in place of the Chats, Agents or Playbooks side.
  - `Settings` keeps `<main className="providers" aria-label="Settings">`, without its own nav and header.
  - Section buttons are `.item` rows. The current one is `--sel`, weight 500 (audit 3).
  - `settings.css:4` stops colouring text with `var(--ink)`: `--t2`, and `--t1` when current.
- **Section** (`Section.tsx`):
  - The `h3` stays an `h3` (tests ask for level 3). `.mset > h3` is `--fs-title` 500 `--t1`, not `--mem` (audit 9).
  - The line is the lead, in `--t2`.
  - `Saved.` stays as it is (copy, not look; three tests read it).
  - Details and More keep `<details>` and `<summary>`. The summary drops the native triangle (`list-style: none` and `::-webkit-details-marker`) for a chevron that turns. It is a 44 px row between hairlines (audit 30). `SpeechSettings` and `DiscordSettings` use `.sdetails` too and get the same look.
- **Memory settings** (`memory-settings.css`): `.mset` gaps from tokens, `.mset-what` and `.mset-cost` onto tokens, and bold labels at 500. Since T3, `LearnedList` no longer uses these rules.
- Delete the marker from `settings/settings.css` and `memory-settings.css`.

Test edits (each keeps its check):
- `settings.browser.test.ts`:
  - `:86`: `sectionList` drops the `settingsMain(page)` scope, giving `page.getByRole('navigation', { name: 'Settings sections' })`. It is still the one list of sections, now in the side panel.
  - `:109`: the level-2 `Settings` heading is asked of `page`.
  - `:139,151`: `main.getByRole('button', { name: 'Close', exact: true })` becomes `page.getByRole('button', { name: 'Close settings', exact: true })`. The same action, and the next line still checks that `main` detaches.
  - `:100`: `size()` keeps `main.providers`.
- The same two changes (nav scope to `page`, and `Close settings`) in:
  - `front-door.browser.test.ts:109,169,174`;
  - `chat-cap.browser.test.ts:90`;
  - `firstrun.browser.test.ts:263`;
  - `w5-shots.real.test.ts:317` and `w9-shots.real.test.ts:63`. These two are real-model tests, not in the normal run: edit them, do not run them.

Browser tests at risk:
- `settings.browser.test.ts:128`: each section fits one screen (Memory twice the height, Mods any). The 20 px title and 32 px controls add height; the `.hint` with no padding and the nav leaving the main area give some back. If Safety or Roles scroll, tighten gaps (`--s3` inside a section, `--s5` between groups). Never change the test.
- `memory-settings.browser.test.ts:64-213`: `details.smore`, `summary.mset-bhead`, `.mset-what`, `.mset-backend`, `fieldset > legend`, `.dd-menu`, and `Saved.`. Unchanged; the nav query is already page-wide.
- `goal-chip`, `p29c`, `memory-page.browser.test.ts:236-238`, `w3-shots.real`, `w4-shots.real`: their nav queries are page-wide already.

Shots: `settings-providers`, `settings-safety`, `settings-mods`, against `settings.png`.

---

## T4b. Providers card. About 2.5 h, $4 to $7. Wave 2.
Files: `Providers.tsx`, `settings/providers.tsx`, `providers.css`, `packages/server/test/providers.browser.test.ts`.

Do:
- **One card** (`ul.plist`). Each `li.prow` row (`Row`, only when `!pane`; `w41-mockup.html:494-501`) has:
  - the mark;
  - the label with the `code` id;
  - the meta line;
  - `.pstatus` with a dot and `info.status`. Its text is exactly as today (`Providers.tsx:278`): `providers.browser.test.ts:96` reads "has no key. Set SHOWN_API_KEY..." there, and `front-door.browser.test.ts:167-168` reads `MISSING` and `ready`;
  - the one fitting primary button: `Log in` when `canLogIn`, else `Test connection`;
  - `<Pop icon="dots" label={`More for ${row.label}`}>` (reuse `Pop.tsx`, as `TitleBar.tsx:25` does). Its items are `role="menuitem"` `.mi`, with the same words as today:
    - `Test connection` (when it is not the primary), `Set key`, `Clear key`, `Edit`, `Trust`, `Customize`, `Export`, `Re-install`;
    - a `.sepline`, then `Remove` / `Remove my copy` as `.mi.danger`.
  - The confirm (`Remove <label>` and `Keep`), the key form and the trust and allow dialogs open under the row, as now.
- **Pane mode** (the Marketplace detail) keeps its buttons. Its first-step `Remove` loses `danger`; the confirm's final `Remove <label>` keeps it.
- `Add custom endpoint` loses `primary` (one ink button per screen).
- **The `.mrow` clash**: `providers.css`'s `.mrow` (from `app.css:691`) is used only inside `form.pform` (`Providers.tsx:87,102,108` and `McpFormView.tsx:69`). Scope it to `.pform .mrow`. It then stops overriding the store rows' `.mrow` (`modstore.css:35`, T5's).
- `.prow`, `.pform`, `.pconfirm`, `.pmsg` and `.firstrun` go onto tokens. Delete the marker from `providers.css`.
- This is the one keyboard path that changes, by the owner's choice (audit section 5, item 5). Each action is still reachable by Tab and Enter, one step deeper.

Test edits (`providers.browser.test.ts`):
- A helper `more(row, label, item)`:
  1. click `row.getByRole('button', { name: `More for ${label}` })`;
  2. click `getByRole('menuitem', { name: item, exact: true })`.
- `Set key` (`:106,115,117`) and `Remove` (`:164`) go through `more`.
- `Clear key` (`:111`, a `waitFor`) opens More, waits for the menuitem, and presses Escape.
- `Test connection` (`:143,155`) stays a button when it is that row's primary action; otherwise it goes through `more`.
- `Log in` (`:102`) and `Remove formed` (`:165`, the confirm) stay buttons.
- `:163` "no Disable or Enable":
  1. open the row's More;
  2. assert there is no `menuitem` named `/^(Disable|Enable)$/`, and keep the button count of 0;
  3. press Escape.
  The test still guards the menu, where the actions now live. A count made with the menu closed would be true for nothing.

Browser tests at risk:
- `settings.browser.test.ts:173-195`: `Add custom endpoint` by name, `li.prow[data-id="alpha"]`.
- `firstrun.browser.test.ts:116,261-262`: `li.prow`.
- `p29c.browser.test.ts:151`.
- `front-door.browser.test.ts:167-168`.
All keep their names and classes. T4a owns those test files: T4b edits none of them. If one fails because of T4b, report it rather than editing it.

Shots: `settings-providers`, plus one extra shot with the last row's More open (a clipping check).

---

## T5. Mods. About 2 h, $3 to $5. Wave 2.
Files: `ModStore.tsx`, `modstore.css` (not the `.marketplace` rules), `SpeechSettings.tsx`, `DiscordSettings.tsx`, `settings/mods.tsx`.

Do:
- **Speech and Discord** (`.sdetails`; T4a draws the chevron row): each summary gets a quiet state word at the right (`--fs-sm` `--t3`), from data the component already has. If it has none, leave the word out and say so. No new fetch.
- **Store** (`.mstore.inline`): one card with radius `--r-card`.
  - Head: the `mtabs` segment with mono `--t3` counts, search 240 wide, `Add MCP server`.
  - The category column is 232 wide with no truncation (audit 31). Counts are mono `--t3`, rows are `--row`.
  - `.mlist .sec` is sentence case, `--fs-read` 500, no tracking. Its DOM text is unchanged.
  - `li.mrow` and `.mpick`: 500 names, `--fs-sm` `--t2` lines, 32 px tiles with radius `--r-ctl`. T4b's scoping of `.pform .mrow` makes `modstore.css:35` the only `.mrow` rule that reaches these rows.
  - `.mpill`: a dot (`::before`) and the same words, with no outline and no fill (audit 13). Only the dot carries the `.ok` / `.warn` colour.
  - The detail pane (`aside.mdetail`): `h3` at `--fs-read` 500, `dl` at `--fs-sm`.
- **Not done, on purpose**: per-mod on/off switches. The app has no enable or disable for mods (`providers.browser.test.ts:162-163`), so a switch would be a feature. Remove stays in the detail pane.
- Delete the marker from `modstore.css` only if its `.marketplace` lines (T8's) are already clean; otherwise leave it and say so. T8 removes it.

Browser tests at risk:
- `settings.browser.test.ts:189-195,278-350`;
- `firstrun.browser.test.ts:201-296`;
- `p29c.browser.test.ts:70-108`;
- `mcp.browser.test.ts:59-108`;
- `front-door.browser.test.ts:111`.
They use `li.mrow`, `.mpick`, `.mpill` text, `aside.mdetail`, the `Browse` / `Installed` tabs, `Add` and `Remove`. All unchanged.

Shots: `settings-mods`, `marketplace`, against `mods.png`.

---

## T6. Agents and Schedule. About 2 h, $3 to $5. Wave 3.
Files: `agents.css`, `AgentBoard.tsx`, `AgentPanel.tsx`, `SchedulePage.tsx`, `schedule-page.css`, `packages/server/test/agents.browser.test.ts`, `packages/server/test/models-words.browser.test.ts`.

Do:
- **Agents**:
  - One left edge at `--s6` for the title, the line, the summary and the list (audit 21).
  - `.agsum .n` is `--fs-title` 500 `--t1`, with no negative tracking.
  - Need and running show as a 6 px dot before `.l`, not as coloured digits (audit 12). The words in `.l` stay.
  - `.ag` rows are at least 48 tall, radius `--r-card`.
  - `.ag.need` loses its amber outline.
  - `.agtag` gets `--r-key`. The meter bar is 2 px.
- **Today's spend** (`AgentBoard.tsx:128`) uses `brief()` from T2, so it reads `$0.310 Spent today`. Two test regexes change, each the same total in the status bar's format:
  - `agents.browser.test.ts:161`: `\$0\.3100 Spent today` becomes `\$0\.310 Spent today`;
  - `models-words.browser.test.ts:89`: `\$0\.0200` becomes `\$0\.020`.
  - Row and panel costs (`AgentBoard.tsx:44`, `AgentPanel.tsx:38`) stay on `costWords`, so `agents.browser.test.ts:166` (`1 turn · $0.3100 of $4`) is unchanged.
- **Changes view** (`.chsplit`, `.diff`, `.dl`, `.file`): tokens only. `.dl.add` and `.dl.del` keep their tints.
- **Schedule** (audit 8): the Memory page's frame. The title keeps its element, then the lead, then one card `ul.schp-jobs` of rows between hairlines.
  - Times are mono `--fs-meta` `--t3`, not `opacity: .75`.
  - `.schp-last.*` show a dot and words.
- Delete the marker from `agents.css` and `schedule-page.css`.

Browser tests at risk:
- `agents.browser.test.ts:155-296`: `.ag[data-state="need"]`, `.agname`, `.agline`, `.agmeter`, `.agsteps i`, `.agsub .ag`, `.slist li`, `.tail`, `.dl.*`, `.group.parallel`.
  - `:291-292`: no animations under reduced motion. Add no motion outside the reduce rule's reach.
- `parallel-plain.browser.test.ts`.
- `app/test/schedule-page.test.ts`.

Shots: `agents`, `schedule`.

---

## T7. Playbook. About 2.5 h, $4 to $7. Wave 3.
Files: `playbook.css`, `canvas.css`, `menu.css`, `inspector.css`, `window.css`, `viewer.css`, `ContextMenu.tsx`. T7 owns both the canvas menu's component (`ContextMenu.tsx:32`, `.sx-menu`) and its CSS (from `app.css:434-439`).

Do:
- **Motion** (audit 35-37):
  - Delete `sx-wiggle`, `sx-nudge`, `sx-bump`, `sx-float`, `sx-bob`, `sx-sweep`, `cv-pop` and their uses.
  - Delete the orbit ring: `@property --spin`, `sx-orbit`, and the conic `::before` in `playbook.css` and `canvas.css`. The `white` and mask `black` go with it.
  - `cv-add-pop` becomes a fade with no scale.
  - Keep:
    - `sx-glow`, the one live pulse;
    - `sx-blink` on the live badge dot;
    - `sstate-pulse` (it is in `app.css`, so this task does not touch it);
    - `sx-lnin`;
    - `sx-wire` on a running wire;
    - `sx-spin`.
  - Every `ease-out` and `ease-in-out` that is left becomes `var(--ease)`.
- **Kind colours stay** on tiles, glyphs, `.sx-k`, wires and `.hl-heading[data-colour]`.
  - Weights 600 and 700 become 500 (`.cv-fam`, `.cv-title`, `.sx-k`, `.sx-row b`, `.hl-heading`).
  - Tile text stays `--t1` on `color-mix(... 15%, var(--raised))`, so a block reads in both themes.
- **Type**:
  - `.sx-blk`: `--fs-sm`.
  - `.cv-face`: `--fs-ui`.
  - `.cv-sub` and `.cv-disc`: `--fs-meta`.
  - The `.cv-disc::before` letter: `--fs-title`.
  - The gutter and editor: `--fs-sm` on a 22 px line box.
  - Kind headings in the Inspector and the add menu: `--fs-read` 500 (audit 9).
- **Radii and rows**:
  - Blocks are `--r-ctl`, nodes `--r-card`.
  - `.sx-menu` and `.cv-add` are `--r-card`, with rows at `--row`.
  - Their rings use `--focus`.
- Delete the marker from all six CSS files.

Browser tests at risk:
- `canvas.browser.test.ts:523-532`: more than 0 animations on a running node. `sx-glow` keeps that true.
- `live.browser.test.ts:349-354`: more than 1 animation on the waiting `.blk`, and 0 under reduce. After the cuts, the `.blk` still has 2 or more:
  - `sx-glow` on the face (`canvas.css:61`);
  - `sx-blink` on the badge dot (`NodeFace.tsx:99`);
  - `sstate-pulse` (`app.css:338`) when its chip shows.
  Run the test. Never lower `> 1`.
- `live.browser.test.ts:425-428`: the `.sx-zoom` bar does not move.
- `canvas.browser.test.ts:199`: the menu box stays inside the view.
- `smoke.browser.test.ts:213-308,497`: the `.sx-view` grid stays 22 px.
- `canvas-chips`, `skill-ui:145-160`, `w2c`, `memory-page:259-266`: classes stay.

Shots: `playbook`, both themes. Check light by eye: every kind's tile, text and wire must read.

---

## T8. Dialogs and menus. About 2 h, $3 to $5. Wave 3.
Files: `menus.css`, `dropdown.css`, `modstore.css` (`.marketplace` and `::backdrop` only), `Pop.tsx`, `CommandBox.tsx`, `Welcome.tsx`, `ImportSummary.tsx`, `JobPrompt.tsx`. Edit each `.tsx` only if a class must change.

Do (audit section 5, item 10):
- Dialogs (`.marketplace`, welcome, import, job prompt) are `--r-panel`.
- Popovers (`.pop`, `.dd-menu`, `.cbar`) are `--r-card` with `--pop-shadow`, which keeps its 0.5 px ring.
- Menu rows (`.mi`, `.dd-opt`, `.cbar li`) are `--row` tall with radius `--r-ctl`.
- `.dd-group` is sentence case, `--fs-sm` 500 `--t3`, with no tracking. The DOM text is unchanged (`skill-ui.browser.test.ts:113,132`).
- `.mi.danger` comes last, after a `.sepline`.
- Confirm buttons are ink, except a final destructive one (`button.danger`).
- `.toast` goes onto tokens.
- `.center` (the loading and token page) goes onto tokens.
- `pop-in` becomes `var(--fast) var(--ease)` with no scale.
- `.dd-btn` uses the `--focus` ring.
- `Pop.tsx`: if the T4b extra shot shows a provider's More cut off at the bottom of `main.providers`, `Pop` opens upward when there is less room below than the menu's height. That is a few lines in `Pop.tsx`, not a new component.
- Delete the marker from `menus.css`, `dropdown.css` and `modstore.css` (once all of `modstore.css` is clean).

Browser tests at risk:
- `palette.browser.test.ts`: the listbox `Commands and skills`, `.dd-group`, the `Marketplace` dialog.
- `goal-chip.browser.test.ts`, `memory-settings.browser.test.ts:131`: `.dd-menu`.
- `firstrun.browser.test.ts:206`: the `Welcome to Reins` heading.
- `mcp.browser.test.ts:59`.
- `smoke.browser.test.ts:142`.
Names and classes are unchanged.

Shots: `menu`, `palette`, `marketplace`.

---

## T9. Start screen and empty states. About 1 h, $2 to $4. Wave 3.
Files: `FrontDoor.tsx`, `front-door.css`, `folder-wait.css`, `packages/app/test/frontDoor.test.ts`, `packages/server/test/front-door.browser.test.ts`.

Do (audit 11):
- The logo at 40 px above the title, made from `HEAD` and `REIN` exported by `Horse.tsx` (T1b). Do not copy the paths.
- The title is `Let the AI code without fear`, without the period (audit 8), at `--fs-title` 500.
- The three proof lines are `--fs-ui` `--t2`.
- One ink button.
- The path row: a `--ctl` input and `Open`.
- Recent folders are `--row` rows, with the age words in mono `--fs-meta`. The words themselves do not change.
- `.fdoor button` and `.fdoor input` drop their own radii and padding for the global ones.
- Delete the marker from `front-door.css` and `folder-wait.css`.

Test edits:
- `frontDoor.test.ts:100`: `'Let the AI code without fear.'` becomes `'Let the AI code without fear'` plus `not.toContain('fear.')`.
- `front-door.browser.test.ts:62`: the exact text, without the period.
- Both still check the one lead line.

Browser tests at risk: `front-door.browser.test.ts:62-115`.

Shots: `start`, `chat-empty`.

---

## T10. Sweep. About 2.5 h, $4 to $7. Wave 4.
Files: every CSS file that still starts with `/* tokens: pending */` (expected: `app.css`, `memory-drafts.css`, `memory-controls.css`, `parallel-plain.css`, `restore.css`, `horse.css` if it has an offender, and any file a screen task left), `tokens.css` (delete `--r1`, `--r2`, `--r3` and `--logbg` once nothing uses them), and `tokens.test.ts` (`ALLOW`).

Do:
- Font sizes go onto type tokens (the audit's mapping, `em` sizes included, for example `.md h1`). Radii go onto radius tokens. Spacing goes onto the grid.
- Weights 550, 600 and 700 become 500. Tracking and uppercase go.
- `opacity` dimming of text becomes `--t2` or `--t3`.
- Every marker is gone. `ALLOW` has at most 3 exact entries, each with a reason.

Test: the token test passes with no marker. Then run the full app vitest, and every `*.browser.test.ts` against a fresh build.

Shots: all screens, both themes, into `E:/bench/w41-shots/T10/after/`. The lead compares them with the mockup and with T0's `before`.

---

## Risks the lead should watch
- **Light theme**:
  - Raised turns from white to grey on a white main, as the mockup shows.
  - The light surface steps (side `#f8f8f9`, sunk `#f0f0f2`) and the solid light focus ring change audit values and need sign-off.
  - `--t3` is 4.60:1 on light raised. That is close: the contrast test guards it.
  - Popovers keep the 0.5 px ring, so a white menu on white main still has an edge.
- **Playbook canvas**:
  - Kind tiles mix 15% of the kind into raised. Check every kind in both themes in the `playbook` shot. The 3:1 kind test guards text on main only.
  - With the orbit and the sweep gone, `sx-glow` is the run's only motion. `live.browser.test.ts:352` guards it.
- **Dialogs and menus**: the provider rows' More (`Pop`) opens downward inside the scrolling `main.providers`. T4b shoots the last row's menu open, and T8 makes it open upward if it is cut.
- **Windows font rendering**:
  - Geist at 12 to 14 px under ClearType fringes in Electron; headless shots cannot show it.
  - Nothing goes under 12 px, and only weights 400 and 500 are used.
  - The lead opens the real desktop app after wave 2 and after T10, and looks at the rail, the status bar and a 13 px help line.
- **Chat height**:
  - The log loses about 26 px: the composer grows 20, the status bar 4, the title bar 2.
  - The notify offer stays in the status bar, so it never takes a line from the log mid-test.
  - `live.browser.test.ts:259-279` (`:266`, `:276`) and `:220-224` depend on overflow only.
  - The Jump pill's offset follows the composer's height (T2).
- **Settings height**: `settings.browser.test.ts:128`. T4a measures. The answer is tighter gaps, never a looser test.
- **Keyboard path**: only the provider rows' actions move behind `More for <label>`. Everything else keeps its tree order.
- **Mockup differences on purpose**:
  - The reply's meta stays above the turn.
  - Mods has no on/off switches.
  - The status bar keeps `Chat N% full` and adds the meter.
  - The notify offer stays in the status bar.
  - Budgets, receipts and the turn head keep 4 decimals.
  - `Saved.` keeps its period.
- **The marker granularity**: a file stays fully unchecked while it has a marker. That is why `app.css` is unchecked until T10, T1a's and T1b's lines included. T10's check covers them in the end, and the shots cover them before that.
- **Worktree cost**: one `npm ci` and one full build per task (6 in wave 2). That is minutes and disk, not money. It is the price of builders never sharing a `dist`.

---

## Changes from v1
- **Worktrees**: one per task, made by the lead with `npm ci` (a `node_modules` junction would resolve the workspace packages to the main tree). Builders never touch another tree. The lead commits each worktree and merges it at the end of the wave.
- **Marker and `ALLOW`**: the per-file `/* tokens: pending */` marker plus one `ALLOW` replace `PENDING`, `ALLOW_LINES_T1` and `PENDING_ACCENT`. Only T1a, T1b (one line) and T10 edit `tokens.test.ts`, and never two of them in the same wave.
- **Token test**:
  - exact token selectors;
  - keyframe and `@supports` bodies scanned;
  - font size only `var(--fs-*)` or `inherit`, shorthand included;
  - more colour functions and named colours, matched in values only;
  - the 4 px grid with {0, 1, 2, 4, 6, 8, 10};
  - the accent as an allowed set;
  - `--focus` at least 3:1.
- **Focus ring**: a plain hex per theme; the light one is the solid accent (3.58:1 on white). The light surface steps changed so they read.
- **T0**:
  - now $4 to $6;
  - extracts `providers.css` and `menus.css` too, and keeps the shared helpers and `.activity .ibtn` in `app.css`;
  - the harness freezes the clock, disables animations, waits for fonts, and proves itself stable (`before` against `before2`) before it judges the move;
  - `SHOTS_SCREENS` filters the screens;
  - facts fixed: `.qcard` moves to `chat.css`, and `.mrow` is at `modstore.css:35`.
- **T1 is split** into T1a (tokens, test, global rules, icons, markers) and T1b (rail and logo, side panel, title bar, status bar).
  - The logo has evenodd on both paths, and its title sits on a wrapper div.
  - The notify offer stays in the status bar, restyled; `Chat.tsx` and `App.tsx` are no longer touched for it.
- **T2**: keeps `chip speaker` (two unit tests); `brief()` prints `<$0.001` under a tenth of a cent; `briefWords` is used only for the status bar (`shell.ts:32,37`); the Jump pill follows the composer.
- **T3**: LearnedList gets its own `memp-*` classes in `memory-page.css` and drops the `memory-settings.css` import.
- **T4 is split** into T4a (nav, sections, the nav test edits, the two real tests noted) and T4b (Providers card).
  - `More for <label>` names.
  - The `:163` guard opens the menu before it counts.
  - `.pstatus` text is kept exactly.
  - `.mrow` is scoped to `.pform .mrow`.
  - The `settings.css:4` `var(--ink)` text is fixed.
  - The `Saved.` change is cut.
- **T6**: owns `agents.browser.test.ts:161` (`\$0\.310`).
- **T7**: owns `ContextMenu.tsx` with its CSS; T8 no longer does.
- **Cut**: the speculative `more` icon; the notify offer move; shooting all 13 screens in every task.
- **Cost**: re-sized, and a review-and-fix budget added.

---

## Waves and cost

```
Wave 0  T0   Split app.css by owner + stable screenshot harness     $4 to $6
Wave 1  T1a  Tokens, token test, global rules, icons, markers       $4 to $6
Wave 2  T1b  Shell: rail and logo, side panel, title bar, status    $4 to $6
        T2   Chat                                                   $6 to $8
        T3   Memory                                                 $3 to $5
        T4a  Settings: nav in the side panel, sections              $4 to $6
        T4b  Providers card                                         $4 to $7
        T5   Mods                                                   $3 to $5
Wave 3  T6   Agents and Schedule                                    $3 to $5
        T7   Playbook                                               $4 to $7
        T8   Dialogs and menus                                      $3 to $5
        T9   Start screen and empty states                          $2 to $4
Wave 4  T10  Sweep onto tokens, no marker left                      $4 to $7
```

Thirteen builder sessions: **$48 to $77**. Two review-and-fix rounds, as W40 needed: about $8 to $15. That makes about **$56 to $92** in all.
