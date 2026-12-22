# W53 plan: clean and big

Branch `feat/w53-look`, from main 37801aa. Plan only. All `file:line` marks are for 37801aa, in `packages/app/src` unless a path says otherwise.

## 0. Read first

**What was not opened.** Three sources in the brief were refused by the permission rules, so no fact here comes from them:

- the screenshots in `E:/bench/w53/` (only the file names were listed)
- `E:/bench/w51-notes.md` (the exact words of S1 to S8)
- the Hermes source and its `DESIGN.md`

Everything said about Hermes comes from the text of the brief. The sizes in section 2 are our own pick. **Before T1b starts, the lead opens the images next to section 2 and 3 and changes the numbers if they look wrong. Before T9 and T10 start, the lead checks section 6 against the notes.**

**What was checked.** The app code, the tests named here, and the server routes used. No test, build or app was run.

**Four things found in the code that change the work**

| # | Found | What it means |
|---|---|---|
| F1 | `viewHash.ts:3` leaves `schedule` out of `SIDES` | A reload or Back on the Schedule page loses the page. Fixed in T1b, test first. |
| F2 | The server sends reasoning and the answer as whole rows after the model has finished that reply (`packages/server/src/loop/engine.ts:875-878`) | "Reasoning streams" cannot be done in the app alone. It needs a server task (T11). |
| F3 | The answer row is sent just before the turn ends (same lines, then `finish(said)` at 907) | "Fold when the answer starts" and "fold when the turn ends" are the same moment in most turns. We fold at the end: no guess, no flicker when a tool call follows a line of text. |
| F4 | Park already stops everything: running chats, runs and background work (`packages/server/src/mods/park/park.ts:25-26`) | No new "Stop all" button. |

**Sister branches.** W55 (Usage) can start as soon as T1a is merged. W56 (Playbooks) owns `TextTab.tsx`, the canvas files and `playbook.css`. W53 changes `playbook.css` in one place only (T1a, section 2).

---

## 1. Shared parts (W55 uses these)

One file, `parts.tsx`, with one style file, `parts.css`. Every page uses them. No page makes its own title, card or row.

```tsx
/** The page inside the frame: one centred column that scrolls. */
Page({ label, wide, children }: {
  label: string;            // the accessible name of <main>
  wide?: boolean;           // no 880 px limit (Agents)
  children: ReactNode;
})

/** Title, one grey sentence, actions at the right. */
PageHeader({ title, line, back, actions, tabs }: {
  title: string;            // the h1
  line?: string;            // one plain sentence
  back?: { label: string; onBack: () => void };  // "Back" button and breadcrumb: label > title
  actions?: ReactNode;      // the first is the page's one main action (class "primary")
  tabs?: { label: string; items: Array<{ id: string; label: string; count?: number }>; value: string; onPick: (id: string) => void };
})

/** A section: name on the left, count or small actions on the right. */
PageSection({ title, count, actions, children }: {
  title: string; count?: number; actions?: ReactNode; children: ReactNode;
})

/** One rounded card. With `list` its children are ListRows with a line between them. */
Card({ label, list, children }: { label?: string; list?: boolean; children: ReactNode })

/** One row: a strong label, a small grey line under it, a chevron when it opens something. */
ListRow({ label, line, lead, end, actions, onOpen, onMenu, tone, id, children }: {
  label: string;
  line?: ReactNode;         // the small grey line
  lead?: ReactNode;         // an icon or a state dot
  end?: ReactNode;          // short text at the right: age, state, cost
  actions?: ReactNode;      // buttons or a switch; they sit above the row's own click area
  onOpen?: () => void;      // makes the whole row clickable and draws the chevron
  onMenu?: (e: MouseEvent<HTMLElement>) => void;  // right click, Shift+F10
  tone?: 'need' | 'bad' | 'run';  // colours `end` only
  id?: string;              // data-id; Back returns the keyboard focus to this row
  children?: ReactNode;     // more under the row (a log, a question)
})

/** Name and value pairs, for the right side of a detail page. */
Facts({ items }: { items: Array<[name: string, value: ReactNode]> })

/** An empty page: why it is empty, and at most one button. */
Empty({ words, action }: { words: string; action?: { label: string; onGo: () => void } })
```

Rules for all of them:

- `ListRow` with `onOpen` holds one real `<button>` named by `label`; `line` is its description. Its click area covers the row through CSS (`::after`). No button sits inside another button.
- A `Page` shows its header and frame at once. Before data comes, it shows the last known numbers kept in module memory, or the text "Loading" inside the card. Never a blank page, never a spinner over the page. If a read fails, the words go in one `role="alert"` line under the header and the old numbers stay.
- `Page` is a size container. Under 640 px the actions go below the title and the title uses `--fs-title`.
- Names do not clash with the existing `Section` (`settings/Section.tsx`) or `Row` (`Providers.tsx`).

**W55 example**

```tsx
<PageHeader title="Usage" line="Tokens and cost of your chats." back={back} tabs={{ label: 'Days', items: DAYS, value, onPick }} />
<PageSection title="By model" count={rows.length}><Card list>...</Card></PageSection>
```

**Usage: its place.** Usage is a row in Settings, address `set=usage`. W55 adds one entry to `SECTIONS` in `settings/index.ts`. T1a gives the entry its final shape:

```ts
export interface SettingsSection {
  id: string; label: string;
  group: 'AI' | 'Safety' | 'Memory' | 'Voice and alerts';
  line: string;      // one plain sentence: what is behind this row
  words: string;     // more words the search box finds
  Body: (p: SectionProps) => ReactNode;
}
```

W55 adds `{ id: 'usage', label: 'Usage', group: 'AI', ... }`. A section body starts at `PageSection`; the Settings page draws the header and Back. W53 ships no empty Usage row. W55 touches `settings/index.ts` and `settingsRegistry.test.ts`; so does T6. The second one to merge rebases one line.

---

## 2. Sizes (T1a, `tokens.css`)

| Token | Today | New |
|---|---|---|
| `--fs-meta` / `--lh-meta` | 12 / 16 | 13 / 18 |
| `--fs-sm` / `--lh-sm` | 13 / 20 | 14 / 20 |
| `--fs-ui` / `--lh-ui` | 14 / 20 | 15 / 22 |
| `--fs-read` / `--lh-read` | 15 / 24 | 16 / 26 |
| `--fs-title` / `--lh-title` | 20 / 28 | 22 / 30 |
| `--fs-page` / `--lh-page` | none | 34 / 42 |
| `--row`, `--ctl` | 32 | 36 |
| `--ctl-sm` | 28 | 32 |
| `--r-key`, `--r-ctl`, `--r-card`, `--r-panel` | 4, 8, 12, 16 | 6, 10, 16, 20 |
| `--w-side` | 256 | 272 (240 under 1360 px) |
| `--w-bar` | 64 | 56 (the narrow sidebar) |
| `--w-col` | none | 880 (page column) |
| `--w-list` | none | 240 (list inside the frame: Playbooks, Files) |

Colours do not change. Font stays Geist. No blue, no title font.

**Canvas.** Block sizes are fixed numbers (`graph.ts:16`: 252 x 80), so bigger text would spill out. `playbook.css:60` (`.canvaswrap`) sets the five old type pairs again for everything inside it. One rule. The same for `.sx-view` if a preview spills.

**Contrast.** Light `--t3` on `--bg` is about 4.27 to 1 (worked out by hand), below 4.5. Sidebar text sits on `--bg`, so small text there uses `--t2`. A new test in `tokens.test.ts` holds `t2` and fails when a sidebar rule in `app.css` uses `--t3`.

---

## 3. The shell (T1b)

### 3.1 What it looks like

```
+----------------------+------------------------------------------------+
| horse  Reins    [<]  |  +------------------------------------------+  |
| + New chat       [v] |  |                                          |  |
| Search      Ctrl K   |  |   the frame: a page, or your chats       |  |
|                      |  |   1 px border, 20 px corners             |  |
| shop               + |  |                                          |  |
|   Fix the cart    2m |  |                                          |  |
|   Add a test  Needs you |                                          |  |
| blog               + |  |                                          |  |
|   New theme  Working |  |                                          |  |
|                      |  |                                          |  |
| Inbox              2 |  |                                          |  |
| Agents               |  |                                          |  |
| Schedule             |  |                                          |  |
| Playbooks            |  |                                          |  |
| Memory               |  |                                          |  |
| Mods                 |  |                                          |  |
| Settings     [theme] |  +------------------------------------------+  |
+----------------------+------------------------------------------------+
| status bar                                                             |
+------------------------------------------------------------------------+
```

- **Chat list.** Folder, then chats, newest first. Above it only New chat and Search. It is always there, also while a page is open. Each row: name, then "Needs you" (amber), "Working" (green), or the age.
- **Waiting chats stay in their folder.** The "Waiting for you" list on top goes away; the Inbox and its count do that job. A chat of a parallel run is hidden from its folder, as today, except while it waits for you.
- **Places.** Seven, icon and word: Inbox (with a count), Agents, Schedule, Playbooks, Memory, Mods, Settings. They stay at the bottom while the list scrolls.
- **New chat** does what it does today (the folder window). The small arrow beside it keeps the "Recent folders" menu and gets one more line, "Start page".
- **Theme** and **Hide side panel** are icon buttons with a tooltip and a name.

### 3.2 The frame

- Everything in the frame belongs to one page. A page takes the whole frame. A page never opens beside a chat.
- Chats fill the frame. A split happens only when the person asks (drag, menu, bar). Panes sit inside the one frame, edge to edge, with a line between them.
- Only Playbooks and Files keep a list inside the frame, on the left (`--w-list`).

### 3.3 Widths

| Window | Sidebar |
|---|---|
| 1360 px and up | 272 px, or the width the person dragged |
| 880 to 1359 px | 240 px, or the dragged width |
| under 880 px | 56 px strip: New chat, Search, the seven places, icons with tooltip and name. Ctrl+B opens the full sidebar over the page; a click outside, Esc or picking something closes it |
| hidden by the person (Ctrl+B) | the same 56 px strip |

Two panes: at 1440 px the frame is 1160 px, so each pane gets about 579. At 1280 px each gets 516 (508 today). The "no room" limits (`App.tsx:596`, 560 wide, 400 high) stay as they are.

### 3.4 One row of tabs

- `TitleBar.tsx:12,31` draws a "Chat / Playbook" tab row under the open-chat tabs. It becomes one button: "Playbook", or "Back to chat" while the Playbook shows.
- In the Playbook view the open-chat tabs of that pane are not drawn. "Visual / Code" (`TextTab.tsx:480`) is then the only tab row. Ctrl+Tab, Ctrl+1..9 and the chat list still switch chats.
- The title bar gets a "Files" button. Files is about the open chat, so it leaves the sidebar.

### 3.5 Address

`viewHash.ts`: `v` also takes `inbox`, `mods` and `schedule` (F1). One new part, `d`: the open detail (a job id or a mod id), dropped when the page changes. `set=all` is the Settings list. Old addresses `set=mods` go to `v=mods`. `v=running` and `v=files` still work.

### 3.6 Status bar

Stays, below the frame. The bell becomes a button with words: "Alerts on" or "Alerts off". Park, context, cost, model, the reconnect words and the provider line do not change.

---

## 4. Pages

| Page | Title line (draft) | Main action | Tabs |
|---|---|---|---|
| Inbox | What needs you, and what finished while you were away. | none (each row has its own) | none |
| Agents | Your chats and their helpers: what each one is doing. | Run in parallel | All agents, Running now |
| Schedule | the mode line of today (`modeLine`) | New job | none |
| Playbooks | list inside the frame, as today | as today | Visual, Code |
| Memory | today's `PAGE_LINE` | Tidy now | none |
| Mods | Everything Reins runs on, and what you added. | Add MCP server | Installed, Browse |
| Settings | How Reins works for you. | none | none |
| Front door | Let the AI code without fear | Open a project folder | none |

### 4.1 Inbox (new)

**Data that exists today**

| Need | Source | Note |
|---|---|---|
| Chats that wait, with their question | app state: `openQuestions`, `stateOf(s) === 'need'` | live, no request |
| A queued job that asks "start now?" | `GET /api/running`, `queue.ask` | answered with `answerJob` |
| Parked and missed items | `GET /api/park`, `ResumeCard` | already in App |
| Scheduled runs: state, why, cost, chat | `GET /api/cron`, `jobs[].runs[]` | last 20 runs per job; 404 when the scheduler mod is off: then there are none, no error |
| Background work that ended: exit, why, cost, log | `GET /api/running`, `background[]` with `state: 'ended'` | up to 50 |

**One small gap.** `packages/server/src/running.ts:46-50` drops the `failed` flag of a background item. Add one field: `failed` is true when `b.failed` is set, or when the exit is not 0 and nobody stopped it (`stoppedBy` is empty).

**Sections**

1. "Needs you": one row per waiting chat, with up to two quick answers (the same rule as `AgentBoard.tsx:62-64`), then the queue question with Start now and Wait, then the `ResumeCard`.
2. "Finished": scheduled runs and background work in one list, newest first. Failed ones say "failed" in red and the reason on the second line. Scheduled rows have "Run again". Rows with a chat open it. Background rows have "Open log".

Runs that still go, or that wait for you, are not in "Finished"; a waiting one is already above as its chat.

**New since last time.** A dot on rows newer than the time in `localStorage` (`reins:inbox-seen`), written when the page closes. The server keeps no read state, and we add none. The number in the sidebar counts only what needs you, so it always goes down when you answer.

**Empty words.** "Nothing needs you." and "No finished runs yet. A scheduled job puts its result here." with the button "New job".

**Left out, no data behind it:** results of parallel runs (they stay on Agents), accounts, a library, a market with prices, marking rows read one by one.

### 4.2 Agents and Running

Both answer "what is working", so they share one sidebar place and one tab row. Both addresses stay.

- **All agents** (`AgentBoard.tsx`): the four numbers on top become the filter for state (Needs you, Running, Done, and All). Parallel runs and projects become two dropdowns. "Forget run" becomes a button when a run is picked. Rows, quick answers, changes, helpers and the detail panel stay. The "New chat" button here goes away: it is always in the sidebar.
- **Running now** (`RunningPage.tsx`): the "Now" list with the parts. Its "Finished" list moves to the Inbox.

### 4.3 Schedule

- **List.** One row per job: name; "at 09:00 on weekdays, next 2026-12-23 09:00"; at the right the last state; the reason on the row when it failed. "Run now" stays on the row. The right-click menu stays.
- **Detail** (`d=<job id>`): Back; actions Run now (main), Pause or Resume, Edit, Remove (asks first). Left: the instruction or the playbook. Right: Repeats, Last ran, Next run, Send results to, Folder, Model and reasoning, Approvals, Most to spend, If missed. Below: "Run history" with a count: time, state, took, cost, reason, and "Open the chat", "Watch" or "chat deleted".
- **New job and Edit** open the form of today in place of the list (`d=new`, `d=<id>` with the form open). The approval line (`autoLine`) sits by the Approvals field.
- All fields and words come from data we have. Nothing new on the server.

### 4.4 Mods

- A full page. The dialog goes away; `openMarketplace()` (used by `Composer.tsx:205` and the command bar) keeps its name and event, and App answers it by opening the page.
- Tabs Installed and Browse, a search box, and one dropdown "Kind" (All first) in place of the second menu on the left.
- A row: icon, name, one line, a state word when something is wrong, then a switch (Installed) or Add (Browse).
- **The switch.** Off calls today's `DELETE /api/mods/:id`, on calls `POST /api/mods/install`. Only for mods where that keeps everything (built in, or from the catalog). If other mods need it, or it is the default provider, it first shows the words of today (`stopsLine`, `nextDefault`) and asks. A mod the person made has no switch: turning it off would delete its files, so it has Remove in the detail, which asks. A mod that cannot be removed shows a grey switch, with the reason as its tooltip.
- **Detail** (`d=<mod id>`): Back, then everything the pane shows today.
- Import, Export and customize move here from Settings.
- Speech and Discord settings are settings, not mods to add. They go to Settings as "Voice" and "Chat apps". The code stays in the files it is in now; no mod name goes into a new file.

### 4.5 Settings

- **The list** (`set=all`): a search box, then cards by group. Each row: name, and one sentence on what is behind it.

| Group | Rows |
|---|---|
| AI | Providers, Roles (Usage from W55) |
| Safety | Safety, Rules |
| Memory | Memory (with Learning, moved from the Memory page) |
| Voice and alerts | Voice, Chat apps |

- **One level down:** Back, the title, the section body of today. No tabs. No deeper level. "Details" and "More" folds stay.
- **Search** looks at name, line and `words`. Enter opens the first hit. No hits: "No setting matches."
- Buttons elsewhere that open one section (`openSettings('memory')`, the front door) go straight to it. The front door now asks for `providers`.
- Settings for one chat (model, reasoning, auto-approve) stay in that chat, under the text box, as today.

### 4.6 Memory

Header, folder dropdown and filters, one card of notes. A note opens as a detail in place of the list, with Back. "What Reins learned" stays as a section. "Learning" moves to Settings > Memory.

### 4.7 Front door

Same content, on the parts: bigger title, recent folders as one card, the three promises as a short list. The sidebar shows here too (the special layout `.shell.lone` is deleted). Welcome keeps its flow and gets the new sizes only.

---

## 5. Where everything is today, and where it goes

| Today | New place |
|---|---|
| Icon bar: Chats | the chat list, always visible |
| Icon bar: Playbooks, Agents, Memory, Schedule | sidebar, same words |
| Icon bar: Running | Agents, tab "Running now" |
| Icon bar: Files | "Files" button in the chat's title bar; command bar as today |
| Icon bar: Mods (dialog) | sidebar: Mods (page) |
| Icon bar: Settings, theme, hide panel | sidebar, bottom and top |
| Dot on Agents ("needs you") | count on Inbox |
| New chat, recent folders, search | top of the sidebar |
| "Waiting for you" list | Inbox; the chat stays in its folder with "Needs you" |
| Folder groups, +, Scheduled fold, Archived fold, rename, right-click menu, drag to a pane | chat list, same |
| "No folder picker here" path box | under New chat, same |
| Agents: state filters, runs, projects | top of the Agents page |
| Agents: "Run in parallel" | Agents, main action |
| Agents: New chat (opens the front door) | "Start page" in the menu beside New chat |
| Agents: rows, quick answers, changes, panel, parallel group controls | same page |
| Running: Now, with Stop, Log, Take back, Start now, Wait | Agents, "Running now" |
| Running: Finished, with log | Inbox, Finished |
| Schedule: jobs, form, runs, missed choice | Schedule list, detail, form |
| Settings sections in the side panel | Settings list with search |
| Settings > Mods: Import, Export, customize, list | Mods page |
| Settings > Mods: speech, Discord | Settings > Voice, Chat apps |
| Memory page: Learning | Settings > Memory |
| Memory page: notes, filters, tidy, What Reins learned | same page |
| Chat title bar: Chat / Playbook tabs | one button |
| Chat title bar: Run, More (Compress, Rename, Export, Archive) | same |
| Chat title bar: background chip | "Running in this chat" strip above the text box |
| Status bar: bell | "Alerts on" / "Alerts off", same place |
| Status bar: the rest, Park | same |
| Park card over the chats | same, and also in the Inbox |
| Command bar, keys, toasts, link bar, Welcome, job prompt | same |

**Kept as they are:** Ctrl+T, Ctrl+O, Ctrl+K, Ctrl+B, Ctrl+L, Ctrl+\, Ctrl+Tab, Ctrl+1..9, split panes, drag, both themes, keyboard focus rings, reduced motion.

---

## 6. Chat (S1 to S8)

| # | Change | How |
|---|---|---|
| S1 | Scrolling down by hand always gets back to live | `Chat.tsx:307-314` tests "at the bottom" against the new height. While text grows, the end moves away faster than the person scrolls. Keep the height of the last scroll event in a ref; a scroll down that reaches the old end (within 40 px) sets `stick` and jumps to the new end. |
| S2 | Short row words | `rows/engine.tsx:43-46`: in the row's visible text the call's own path becomes its last part: "Read the file cart.js". The full words stay in `title` and in Details. Questions keep the full path. |
| S3 | Your messages on the right | `.msg.user` (`chat.css:9`): right side, at most 80% of the column, `--r-panel`. Also the "Sending" copy (`FeedView.tsx:170`). |
| S4 | Compact text box | `Composer.tsx:332` `rows={1}`; `composer.css`: `field-sizing: content`, 1 line to 40% of the window height. Where the browser has no `field-sizing`: 48 px as today. Model, reasoning and auto-approve stay visible. |
| S5 | Reasoning streams, then folds | Server part T11. App part: the parts of one reply join into one block, open while live (as now, `engine.tsx:79-88`), folded after. |
| S6 | Reads and searches in one row | Two or more finished calls in a row whose working state is `reading` or `searching` (the table `STATE_OF`, `feed.ts:95`) become one row, "Read and searched, 5 steps". It opens to the rows of today. A failed call, one you answered, or one that shows media is never packed. |
| S7 | A turn's work folds | When a turn ends as done: one button "Worked for 1m 2s, 7 steps, $0.02" (and "2 failed" if so), then the answer. Stopped and failed turns stay open. |
| S8 | "Running in this chat" | `BgChip.tsx` becomes a strip above the text box: name, time, last line, Stop; also "Reins is using the computer". Nothing runs: no strip. |

**S7 in detail.** A pure function in a new file `feedGroups.ts`:

```ts
/** The work of a finished turn, what must stay visible, and the answer. */
turnParts(k: Knot, calls: Sess['calls']): { work: LogRow[]; keep: LogRow[]; answer: LogRow[]; steps: number; failed: number }
```

- The answer is every row after the last tool call or reasoning row.
- Before that point, tool calls, reasoning and text are work. All other rows (questions, notes, errors, points, drafts, memory rows) and calls that show media go to `keep`, drawn between the button and the answer.
- No work: no button, the small head line stays.
- `feed.ts:62` `isOpen`: a turn is open unless it is done and the person has not opened it. The choice is kept in the same `open` map, so a search hit opens the fold with the code that is there (`Chat.tsx:254-257`, `find.ts:16`).

---

## 7. Twelve jobs, counted in clicks

Counted from any page, sidebar shown. Typing is not a click. Hermes: the brief gives no counts and the app was not opened, so "not known" for all.

| Job | Today | Hermes | New | The new clicks |
|---|---|---|---|---|
| Start a chat in a folder you use | 2 (1 if the chat list is open) | not known | 1 | + on the folder |
| Find an old chat | 2 | not known | 2 | Search, the chat |
| See what needs me | 1 | not known | 1 | Inbox (or the chat itself in the list) |
| Stop everything | 2 | not known | 2 | Park, yes |
| See why a scheduled run failed | 1 | not known | 1 | Inbox (the reason is on the row) |
| Run it again | 2 | not known | 2 | Inbox, Run again |
| Change the model | 2 | not known | 2 | model name, the model |
| Add a mod | 3 (4 in another kind) | not known | 3 | Mods, Browse, Add |
| Turn a mod off | 4 (5 in another kind) | not known | 2 (3 if others need it) | Mods, switch |
| See this week's usage | not possible | not known | 2 (with W55) | Settings, Usage |
| Change a rule | 3 | not known | 3 | Settings, Rules, the change |
| Park | 2 | not known | 2 | Park, yes |

"Change the model" is counted from the open chat. T12 turns this table into a browser test.

---

## 8. Tasks

### Waves

| Wave | Tasks | Runs |
|---|---|---|
| 1 | T1a, then T1b | one builder, two merges |
| 2 | T2 to T11 | all at the same time, no shared files |
| 3 | T12 | alone |

W55 starts after T1a.

**Rules for wave 2**

- Nobody but T1b and T12 edits `App.tsx`, `tokens.css`, `app.css`, `parts.*`, `main.tsx`, `viewHash.ts` or `packages/core/test/no-kind-branch.allow.json`. A builder whose line trips the kind guard puts the exact line in the report; the lead adds it at the merge. That one guard may be red in a builder's branch until then, and nothing else.
- A page takes only the props in the table under T1b. If one is missing, ask the lead; do not edit App.
- Browser tests drive the built app: `npm run build` first, one file at a time, headless. Never a real window, never the desktop smoke.
- Each task deletes the CSS it replaces, in the files it owns.

### T1a: sizes and parts

**Files:** `tokens.css`, `playbook.css` (one rule), new `parts.tsx`, `parts.css`, `settings/index.ts` (the shape of section 1, with `group`, `line`, `words` filled in for today's six rows; the `mods` row goes away in T1b, when `voice` and `apps` come), `test/tokens.test.ts`, `test/settingsRegistry.test.ts`, new `test/parts.test.ts`, new `packages/server/test/look-shots.browser.test.ts`.

**First step, before any change:** `look-shots.browser.test.ts` runs only when `SHOTS` is set. It fills a store with chats, jobs, runs and background items, opens every page by its button, and saves both themes at 1920x1080 and 1100x760. Run it for the "before" set.

**Fail first**

- `parts.test`: `PageHeader` draws one `h1` and one tab row; `ListRow` with `onOpen` and `actions` has no button inside a button; `Empty` draws at most one button.
- `tokens.test`: `t2` on `--bg` is at least 4.5 in both themes; `.canvaswrap` sets the five old type pairs.
- `settingsRegistry`: every section has a group, a line and words.

**Breaks and updates:** `chat-look`, `split-f1`, `split-small`, `canvas`, `canvas-chips` where they measure heights. Change a number only when the new token explains it.

**Done:** unit tests and the five files above pass; nothing on the canvas is cut at 100% zoom.

### T1b: the shell

**Files**

- Change: `App.tsx`, `Rail.tsx`, `state.ts` (`railGroups`), `StatusBar.tsx`, `TitleBar.tsx`, `ChatTabs.tsx`, `Panes.tsx`, `panes.css`, `tabs.css`, `panels.ts`, `Grip.tsx`, `grip.css`, `viewHash.ts`, `commandBar.ts`, `app.css`, `questions.ts` (`quickFor(kind)`, the rule of `AgentBoard.tsx:64`), `FilesSide.tsx`, `files.css`.
- New: `Sidebar.tsx` (the `Side` type and the places; `Activity.tsx` is deleted), `InboxPage.tsx` and `ModsPage.tsx` as thin first versions (Mods shows today's `ModStore` inline with Import and Export).
- Moves with no change in look: composer rules out of `chat.css:64-96,113-114` into new `composer.css`; `.runp` rules out of `app.css:198-200` into new `running.css`; `settings/mods.tsx` is split into `settings/voice.tsx` and `settings/apps.tsx`.
- Small edits so that no wave 2 task needs App: every page draws its own former side panel (Agents filters, Settings list).

**Props fixed here**

| Page | Props |
|---|---|
| `InboxPage` | `st`, `onOpen(chatId)`, `onSchedule()`, `parked` (the `ResumeCard` node or null) |
| `Agents` | today's, plus `filter`, `onFilter`, `tabs`, `start` (the Run in parallel button) |
| `RunningPage` | today's, plus `tabs`, `start` |
| `SchedulePage` | today's, plus `detail: string \| null`, `onDetail(id \| null)` |
| `ModsPage` | `detail`, `onDetail`, `onChanged` |
| `Settings` | `open: string` (`all` or an id), `onOpen(id)`, `folders` |
| `MemoryPage`, `FrontDoor` | today's |

**Changes:** all of section 3. Keep these names so fewer tests break: nav "Chats", nav "Views", buttons "New chat", "Agents", "Settings", "Mods", "Hide side panel", "Show side panel"; class `rail` on the scrolling chat list. `aria-current` on a chat only while the frame shows it.

**Delete:** `.activity*`, `.shell.lone`, `ul.waiting`, the `.titlebar` use of `.seg`, `MarketplaceDialog` in App.

**Fail first**

- `viewHash.test`: `v=schedule` survives a round trip (F1); `inbox`, `mods` and `d` too; `set=mods` reads as `v=mods`.
- `state.test`, `parallel-groups.test`: a waiting chat is in its folder group; a grouped chat is there only while it waits. `pageTitle` still counts waiting chats.
- `plainWords.test`: seven places with words; no "Chats", "Running" or "Files" among them.
- New `sidebar.browser.test.ts`: at 1440, 1100 and 700 wide; the strip has a name on each button; Ctrl+B opens the overlay and Esc closes it; a page fills the frame with no chat beside it; the Playbook view has one `tablist`.

**Test files split here, so wave 2 shares none:** `list-menus` into `list-menus-agents`, `-running`, `-schedule`; the Mods cases of `settings` into `mods-page`; the second case of `chat-look` (from "send to Stop") into `composer-look`.

**New helpers** in `packages/server/test/browser-start.ts`: `openChat(page, name)`, `openSetting(page, label)`. `toBoard` stays.

**Breaks and updates (navigation only)**

- Views > Chats: `agents`, `command-bar`, `growth-chat`, `live`, `memory-page`, `models-words`, `settings`, `smoke`
- tab "Chat" or "Playbook": `background-chip`, `canvas`, `chat-look`, `first-day-app`, `growth-chat`, `horse`, `link`, `live`, `rules`, `skill-ui`, `smoke`, `vibe`
- "Waiting for you": `live` (11 places)
- "Settings sections": `chat-cap`, `command-bar`, `firstrun`, `front-door`, `goal-chip`, `memory-page`, `memory-settings`, `p29c`, `roles-real`, `rules`, `scroll`, `settings`
- Mods dialog: `firstrun`, `front-door`, `mcp`, `p29c`, `palette`, `settings`
- Running and Files buttons: `running`, `files`, `list-menus`
- sizes: `grips` (256 to 272, 200 to 240), `panels`, `menus`, `scroll`, `split`, `split-f1`, `split-small`, `split-menu` (its "no room" case needs 600 px, because 800 px now has room)
- bell: `notify`, `park`
- unit: `viewHash`, `state`, `parallel-groups`, `parallel-rail`, `chatEffort`, `panels`, `shell`, `commandBar`, `plainWords`, `w5Settings`, `settingsRegistry`

**Done:** all browser tests pass, one file at a time; every line of section 5 can be reached by mouse and by keyboard.

### T2: Schedule

**Files:** `SchedulePage.tsx`, new `ScheduleJob.tsx` (detail), `schedule-page.css`, `test/schedule-page.test.ts`, `schedule-runs.browser.test.ts`, `list-menus-schedule.browser.test.ts`.

**Changes:** section 4.3. Keep these exports with the same shape, because T4 reads them: `CronJob`, `CronRun`, `CronList`, `act`. Delete the `.schp-job`, `.schp-main`, `.schp-btns`, `.schp-runs` rules and `RunsFold`.

**Fail first:** the facts list for a job with every field and for one with none; history is newest first with the reason; browser: list, detail, Back puts the focus on the row, reload stays on the detail, Run now from the row and from the detail.

**Done:** those pass; add, edit, pause, resume, run and remove work by keyboard.

### T3: Agents

**Files:** `AgentBoard.tsx`, `AgentPanel.tsx`, `agents.ts`, `agents.css`, `agents.browser`, `parallel-plain.browser`, `models-words.browser`, `list-menus-agents.browser`, and `test/agents.test.ts`.

**Changes:** section 4.2. `AgentsSide` is deleted. Quick answers use `quickFor`.

**Fail first:** the number tiles are buttons with `aria-pressed` and filter the rows; picking a project then "Needs you" sets one filter (the last pick wins, as today); "Forget run" asks first.

**Done:** those pass; at 1100x760 no row is cut off sideways.

### T4: Inbox and Running

**Files:** `InboxPage.tsx`, new `inboxRows.ts`, new `RunRow.tsx` (the row of `RunningPage.tsx:49-82`, used by both), `RunningPage.tsx`, `runningRows.ts`, `running.css`, `packages/server/src/running.ts` (the one field), `running-rows.test`, new `inbox-rows.test`, `packages/server/test/running.test.ts`, `running.browser`, `list-menus-running.browser`, new `inbox.browser`.

**Changes:** section 4.1 and the "Running now" half of 4.2. Read `/api/cron` and `/api/running` every 5 s while the page shows and the window is visible.

**Fail first**

- `running.test`: exit 1 gives `failed`; exit 1 after a person's stop does not; a helpers set with `failed` does.
- `inbox-rows.test`: newest first across both sources; failed rows carry the reason; running and waiting runs are left out; no jobs list (404) gives only background rows.
- `inbox.browser`: Allow from the Inbox answers the chat and the count drops; a failed scheduled run shows why; "Run again" starts it.

**Done:** those pass; both empty states show their words.

### T5: Mods

**Files:** `ModsPage.tsx`, `ModStore.tsx`, `store.ts`, `modstore.css`, `w5Settings.test`, `addons.test`, `mods-page.browser`, `p29c.browser`, `mcp.browser`.

**Changes:** section 4.4. The welcome mode of `ModStore` keeps its markup and classes (Welcome and `firstrun` use it). `Providers.tsx` is used, not edited.

**Fail first:** `store` unit: which cards get a switch, which ask first, which have none; browser: off then on keeps the key; a mod the person made has no switch; a mod others need asks first; reload keeps the detail.

**Done:** those pass; adding is 3 clicks and turning off is 2.

### T6: Settings

**Files:** `settings/*`, `settings.css`, `providers.css`, `Providers.tsx`, `MemorySettings.tsx`, `memory-settings.css`, `RestoreSettings.tsx`, `SpeechSettings.tsx`, `DiscordSettings.tsx`, `settingsRegistry.test`, `settings.browser`, `memory-settings.browser`, `roles-real.browser`, `rules.browser`, `providers.browser`, `chat-cap.browser`, and the two settings browser tests in `packages/app/test`.

**Changes:** section 4.5. `settings/memory.tsx` also draws `LearningSettings` (imported from `LearnedList.tsx`, which T7 owns). Merge T6 and T7 together, so Learning is never missing.

**Fail first:** a pure `findSections(text)`: "key" finds Providers, "speech" finds Voice, "zzz" finds none; browser: list, type, Enter, Back returns the focus to the row; only one level below the list.

**Done:** those pass; every field of today's sections is still there (compare the labels before and after).

### T7: Memory

**Files:** `MemoryPage.tsx`, `LearnedList.tsx`, `memory-page.css`, `memory-controls.css`, `memory-page.browser`, `tidy.browser`.

**Changes:** section 4.6. `LearningSettings` stays exported from `LearnedList.tsx`; the page stops drawing it.

**Fail first:** a note opens with Back and the focus returns to it; the arrow keys still walk the list; Hide asks first.

**Done:** those pass; the states off, starting, broken and no folder all show the header and their words.

### T8: Front door and Welcome

**Files:** `FrontDoor.tsx`, `front-door.css`, `Welcome.tsx` (its rules sit in `modstore.css`, which T5 owns: do not edit them), `start-panel.css`, `frontDoor.test`, `front-door.browser`, `firstrun.browser`, `folder-box.browser`, `recent-folders.browser`, `start-panel.browser`.

**Changes:** section 4.7. `PickFolder`, `recentFolders`, `newestChatIn` and `aiLine` keep their shape.

**Fail first:** browser: at 1100x760 the main button and the first recent folder are visible with no scrolling; "Open Settings" lands on Providers.

**Done:** those pass.

### T9: Chat feed (S2, S3, S6, S7, app half of S5)

**Files:** `feed.ts`, new `feedGroups.ts`, `FeedView.tsx`, `rows/engine.tsx`, `rows/message.tsx`, `runState.ts`, `chat.css`, `scripts/feed-perf.mjs`; unit `feed`, `feedThinking`, `registry`, `seams`, new `feed-groups.test`; browser `chat-look`, `plain-words`, `smoke`, `send-indicator`, `chat-actions`, `first-day-app`, `live`, `growth-chat`, `horse`, `media`, `question-media`, `chat-search`.

**Fail first**

- `feed-groups.test`: a done turn splits into work, keep and answer; an open question, a note and shown media are never in work; a turn with no tools has no fold; a running, stopped or failed turn is open; five reads make one row, and a failed one in the middle breaks the pack.
- Short words: the input path becomes its last part on Windows and Unix paths; a command is not changed.
- Reasoning rows with the same `part` draw once, joined; old logs draw as before.
- Browser: a search hit inside a folded turn opens it and gets the focus.

**Breaks and updates:** `smoke:124` ("Reply 1, done" becomes the Worked line), `plain-words:110,112` (short text, full text in `title`), `chat-look` (packed reads).

**Done:** those pass; `feed-perf.mjs` is not slower than before by more than 10%.

### T10: Text box, strip, scroll (S1, S4, S8)

**Files:** `Chat.tsx`, `Composer.tsx`, `composer.css`, `chips.css`, `TitleBar.tsx` (drop the chip), `BgChip.tsx` renamed `RunStrip.tsx`; browser `composer-look`, `background-chip`, `chat-draft`, `unsent`, `goal-chip`, `files`, `tabs`, `split`, `split-small`, `voice-input`, new `stick.browser`.

**Fail first:** `stick.browser`: scroll up while text is added, then wheel down slowly while it still grows: the log is live again, and "Jump to live" is gone; one small scroll up while rows are added still leaves live. Text box: one line at rest, grows to four with four lines, shrinks after Send. Strip: shows name and Stop, goes away at the end.

**Done:** those pass; the empty text box is lower than today at 520 px and at 1100 px.

### T11: Reasoning streams (server half of S5)

**Files:** `packages/server/src/loop/engine.ts`, `packages/core/src/fake-engine.ts:112` (the event type gets `part?: number`), new `packages/server/test/loop-thinking.test.ts` (on `loop-harness.ts`).

**Changes:** in `callOnce` (`engine.ts:384-390`) reasoning text also goes through `h.redactStream()`. At most once a second the safe text so far goes out as `{ type: 'thinking', tokens, text, part }`, where `part` is the number of that model call. After the reply, only the rest is sent, so line 876 does not repeat it. No `redactStream` on the host: today's one row. A call that is tried again gets a new `part`.

**Fail first:** two slow reasoning pieces give a row before the reply ends; the joined text equals today's text; a key split over two pieces never shows, also not in part; a retry does not mix two calls.

**Done:** those pass, and the full server unit suite. If the redaction test cannot pass, T11 is dropped and S5 stays as today: open while newest, then folded. T9 works in both cases.

### T12: Sweep

**Files:** any, alone.

- Delete CSS and exports nothing uses. Clean the allow list of `no-kind-branch`.
- New `clicks.browser.test.ts`: walks section 7 and fails when a job takes more clicks than the "New" column. Usage is skipped until W55 is in.
- Run `look-shots` again for the "after" set.
- Look at each page with the keyboard only, with reduced motion, in both themes.

---

## 9. Screenshots

`docs/plan/w53-shots/before` and `/after`. Dark and light, 1920x1080 and 1100x760, for: chat with a finished turn, chat while working, two panes, Playbook view, Inbox (full and empty), Agents (both tabs), Schedule (list, detail, form), Mods (Installed, Browse, detail), Settings (list, one section), Memory (list, note), front door, Welcome. Two more of the sidebar alone at 700 wide (strip, overlay). Pages that are new have no "before".

## 10. Gate

1. Type check, all unit tests, build.
2. All browser tests, headless, one file at a time.
3. The guards: `tokens`, `plainWords`, `no-kind-branch`.
4. The table in section 5 walked by hand against the after set.
5. The lead compares the after set with the owner's screenshots.

## 11. Open choices, with the pick

| Choice | Pick | Other way |
|---|---|---|
| Places above or below the chat list | Below: the brief wants nothing above the list but New chat and Search | Above: swap two blocks in `Sidebar.tsx` |
| Running as its own place | No, a tab of Agents | An eighth place breaks the limit of 7 |
| Files in the sidebar | No, in the chat's title bar | same |
| Usage in Settings or the sidebar | Settings: 2 clicks, sidebar stays at 7 | none |
| Fold a turn when text starts or when the turn ends | At the end (F3) | At the text row: flickers when a tool call follows |
| Fold stopped and failed turns | No, the person needs to see them | Fold with a red word |
| Stream reasoning (T11) | Yes, as a task that can be dropped | Leave S5 as today |
| Park card | Over the chats and in the Inbox | Inbox only: less on screen, but easy to miss after a restart |
| Read marks in the Inbox | One "last seen" time in the browser | Server state: more work, needed only for two devices |
| "Stop all" button | No, Park does it (F4) | A new button beside it is a look-alike |
| Small source icon on each chat | No: we only know "scheduled", and those have their own fold | Add when there are more sources |

## 12. Risks

- **T1b is big.** It touches the shell and about 30 browser test files, mostly by one helper call. It is one task because each part of the shell needs the others. Start it first; do not split it over two builders.
- **Bigger text in narrow panes.** Check two panes at 1280x800 and four at 1920x1080 in T1b, not at the end.
- **T6 and T7** must merge together (Learning moves between them). So must T9 and T11 be tested together once, with a provider that sends reasoning.


## Lead fixes after the review (these win over the rest of the plan)

**Sizes (blocking 2), checked by the lead against the Hermes images at 1920 wide.** Hermes: sidebar about 218, list and detail pages about 1310, Settings about 896, page title about 48 tall in a narrow font, frame corners about 20. Ours: `--w-side`, radii and text sizes as in section 2, except `--fs-page` / `--lh-page` 38 / 46. Two page widths: `--w-col` 880 for Settings, Memory notes and the front door; new `--w-wide` 1200 for Schedule, Agents, Running, Inbox and Mods. `Page` takes `wide`.

**Section 6 (blocking 1) is replaced by this, from the owner's notes (copied at the end):**

- S1: reproduce first, on a long finished chat, scrolled up and then down by wheel. Find the cause (the growing end, the `content-visibility` guess, or cover by the text box) and fix that one. The test is: the last row can be reached by hand, idle and while text grows.
- S2: shorten the words in the feed row only, with one table in the app keyed by the working state, not by tool name. Question cards and the server's `plain` text stay full. "Reasoning", "Read x.ts", "Search discount", "Run npm test", "List *.ts"; paths relative to the chat folder; the full text in `title` and in Details.
- S3: as planned.
- S4: one box. Text grows from one line. Chips, the context figure, mic and send share one row under it; they wrap only under 520 px. The separate context line goes away.
- S5: app half as planned. T11 is dropped (blocking 4): reasoning is open while it is the newest row, then folds.
- S6: neighbouring reasoning, reads and searches become one row: "Worked: 12 reads, 8 searches, 4 s". While the turn runs the newest group is open and shows its newest step. A failed call, a call the person answered, or one that shows media breaks the group.
- S7: as planned. If the turn ends on a tool call and has no text after it, keep its last text visible.
- S8: one line above the text box for everything this chat started and that still runs: background jobs, helpers, parallel tasks, playbook runs, scheduled runs. Use only what the app state already has; name in the report what has no data. Each chip: name, live time, state; click opens its log or chat; Stop where there is one. More than fit: "+N more". A finished one stays 5 s with its mark.

**Blocking 3 (T5):** the switch as the review says: only for bundled mods that replace nothing; an off mod stays in Installed; needed by others: grey with the reason. Catalog and own mods: Remove, with confirm.
**Blocking 5, 6, 7:** as the review says.
**Non-blocking:** all accepted. Keep "N bg" on the chat row and "Spent today" and "Done today" on Agents. Merge order T4 before T2.
**Left out:** T11, the second place for ResumeCard (it stays over the chats), and `clicks.browser` shrinks to five jobs: start a chat, find an old chat, see what needs me, see why a scheduled run failed, turn a mod off.
**Usage:** W55 adds its own page body; T1b leaves a Settings row "Usage" out until W55 is merged. The lead wires it.
**Tests:** the owner wants only affected tests, not the whole suite. Where the plan says all browser tests, run those the task touches.
**Waves, for memory:** T1a, then T1b alone. Then T4 T2 T5, then T3 T6 T7, then T8 T9 T10, then T12.

The review, verbatim:

# W53 plan review

**Verdict: not ready to build.** The structure (parts, then shell, then parallel pages, then one last pass) is sound. Seven things need fixing in the plan text first, with no redesign.

I only read code: no tests, build or app were run. I viewed Hermes images 2, 3 and 5, not 1, 4 and 6-9.

## BLOCKING

**1. Section 6 misses the owner's notes.** The plan says `E:/bench/w51-notes.md` was refused, but it is readable.

| Item | Notes ask for | Plan does |
|---|---|---|
| S2 | "Reasoning", "Read x.ts", "Search …", "Run …", and paths relative to the chat folder | Only shortens the path. The old words stay (`rows/engine.tsx:84`, `loop/tools.ts:180,507,558`, `tool-words.ts:54`) |
| S4 | Chips, context figure and mic/send on one row | Only makes the text box one line. `.cfoot` still wraps (`chat.css:69`), and context sits apart (`Chat.tsx:346`) |
| S6 | Reasoning, reads and searches folded together as "Worked · 12 reads, 8 searches, 4 s", with the live group open | Groups only adjacent reads and searches, so one reasoning row splits the group. No counts per kind and no time |
| S8 | Jobs, helpers, parallel tasks, playbook and scheduled runs on one line with "+N more"; click opens the log or chat; a finished mark stays for a while | Only restyles BgChip |
| S1 | Last rows are covered when scrolled up | Assumes composer growth, but the composer is already outside `.log`. `content-visibility` with a 120px guess (`chat.css:199`) is another possible cause |

- **Fix:** rewrite section 6 from the notes before T9 and T10.
- For S2, question cards use the same server words, and `tool-words.test.ts` pins them. Decide whether to shorten only the feed row or the source.
- For S1, reproduce it first on a long finished chat.

**2. The size check comes too late (plan line 13).** The images are checked "before T1b", but T1a already sets the sizes and W55 starts from T1a.
- Hermes' column is about 1315px on Routines and 896px on Settings, in a 1920px image. One `--w-col` of 880 fits only Settings.
- **Fix:** check before T1a, and use separate widths for list pages and Settings.

**3. The Mods switch loses data (4.4, T5).**
- Removing a catalog mod deletes its folder (`mods/actions.ts:906-918`). Saved edits, trust and consent go with it, so "keeps everything" is false for catalog mods.
- A mod that is off counts as not installed (`store.ts:20-24,70`). Its row leaves Installed, so it cannot be switched back on there.
- A mod that others need is refused with 409 (`actions.ts:892-893`), so "shows words and asks" cannot work.
- **Fix:** show the switch only for bundled mods that replace nothing, and keep them in Installed when off. Grey it out with the reason when the mod is needed. Catalog mods keep Remove with its confirm.

**4. T11 would leak compaction's reasoning into the chat.**
- `compactNow` uses the same `callOnce` (`loop/engine.ts:683`) and emits no thinking today.
- Two other readers expect whole thinking rows: `liveLog.ts:18` and `discord/outbound.ts:274`. With `discord.showReasoning` on, each piece becomes its own item.
- **Fix:** pass the emit callback only from `runTurn` (`:816`), join pieces by `part` in both readers, and test both. Or drop T11, which the plan already allows.

**5. Wave 2 tasks share tests, and one test has no owner.**
- `firstrun.browser.test.ts` belongs to T8, but lines 110-190, 263-265 and 269-303 test T5's Mods page. **Fix:** T1b moves them to `mods-page.browser`, owned by T5.
- `front-door.browser.test.ts:109` (T8) also depends on the Mods list. **Fix:** move that check to T5 too.
- `learned.test.ts:143-146` requires MemoryPage to hold LearningSettings, which T7 moves out. **Fix:** add it to T7.

**6. T7's "no folder" state cannot be reached.** With no chat open, `App.tsx:717-719` draws PickFolder instead of MemoryPage, and T7 may not edit App.
- **Fix:** T1b wraps that branch in Page and PageHeader.

**7. Splitting `list-menus.browser.test.ts` drops a test.** Lines 67-79 test deleting a playbook, but the split is agents, running and schedule. The file has no Running case.
- **Fix:** add a playbooks file or move the case to the canvas test.

## NON-BLOCKING

**Lost features not listed in section 5**
- The chat row's "N bg" mark (`Rail.tsx:33`) and waiting count.
- The Agents page's "Spent today" and "Done today" numbers (`AgentBoard.tsx:143-146`). `models-words.browser.test.ts:89` checks the first.

**Behavior gaps**
- **Inbox failures:** the rule misses "could not run" and "ran over N minutes" (`background.ts:123,130`), which have no exit code. `recover.ts:55-61` also drops `failed` after a restart, so add it to T4.
- **S7:** a turn that ends on a tool call has an empty answer, so the fold would hide its last text. Keep it open in that case.
- **Back button:** `d` is not in `newEntry` (`viewHash.ts:33`), so Back from a detail leaves the page. Add `d`.
- **Styles:** RunningPage uses `.schp-*` classes (`RunningPage.tsx:44-55,72-76`) that T2 deletes. Merge T4 first, or keep the classes until T12.

**Tests**
- "`t2` on `--bg` ≥ 4.5" already passes (`tokens.test.ts:90-96`). Only the new sidebar `--t3` rule can fail first.
- The S7 fold may hide rows awaited in `chatgpt-sub.browser.test.ts:61`, `mcp.browser.test.ts:94` and `palette.browser.test.ts:90`. T9 lists none of them.
- Add `agents.browser.test.ts:382` (the "Notifications" bell) to T1b's list.
- "`live` (11 places)" is wrong. Only `live.browser.test.ts:601` is the list; the others are run-line words that must stay.

**Wrong references**
- `TitleBar.tsx:12,31` should be 11 and 24-26.
- `RunningPage.tsx:49-82` should be 41-68.
- "No mod name goes into a new file" conflicts with the new `voice.tsx` and `apps.tsx`, which import Speech and Discord settings. Reword it.

**Real windows and mouse:** I found nothing that opens a window or moves the mouse. Browser tests are headless, and the folder picker is real only through `cli/serve.ts:25`. Have the plan say the new browser tests must stub `pickFolder`.

**Can be left out:** T11, and the second place for ResumeCard. `clicks.browser` can shrink to the few paths the owner named.

The owner's notes on the chat, verbatim:

# W51 "Calm chat": owner notes, parked until the W48 agent run ends

Owner, 2026-12-21, after W50, watching a real Opus run (chat 96332605426e, "continue from prev session"). Screenshots: E:/bench/w51/shot1..5.png. Do not start until the owner says the run is done.

1. **Composer too large.** Idle it is a big box: text line, then a chip row (+, model, effort, Auto-approve), then "1M context" on its own line, then the mic and send on another. Make it one compact box: text grows from one line; chips, context and send on one row.
2. **My messages on the right**, like a messaging app: the person's bubble right-aligned with its own tint, the AI's on the left.
3. **Reasoning streams live, then folds** when it ends. Today it is folded from the start ("How the AI reasoned").
4. **Scrolled up, the composer covers the last rows**, so the bottom can only be reached with "Jump to live". The feed needs bottom padding equal to the composer height (or the composer out of the scroll area) so manual scroll reaches the end.
5. **Shorter words.** "How the AI reasoned" becomes "Reasoning". "Read the file E:/.../x.ts" becomes "Read x.ts" (path on hover/click). "Search inside files for ..." becomes "Search ...". "Run a command: ..." becomes "Run ...". "List files matching" becomes "List ...". "Use the tool knowl_query: ..." becomes "Memory ..." or the tool's short name. Paths relative to the chat folder.
6. **Group the busy work.** A run of reasoning + reads + searches between two pieces of answer text folds into one row: "Worked · 12 reads, 8 searches, 4 s" (expand to see each). The live group stays open while it runs, showing the newest step.
7. **When the answer starts streaming, fold everything above it** in that turn, so the turn shows the answer, with the work one click away.
8. **Live chat size and cost.** During a long turn the footer stays "Chat size after the first reply" and "Cost shows after this reply" for the whole run (12+ min, 125 tool calls). Cause: loop/engine.ts `finish` (~line 760) emits the `usage` row only when the turn ends. Emit usage (and the running cost) after every model call, so "Chat N% full" and "$x + this reply" move live; the end-of-turn row stays the final figure.
9. **Milestone playbook (separate, W52).** The agent searched playbooks (reins_find kind=playbook) and found only template-blank, template-fix-tests, test1, so it did the work alone. Ship the lead's pipeline as built-in playbooks: "milestone" (plan, one review, builders in per-task worktrees via reins_helpers/reins_parallel, merge, affected tests, final review, fix round) and "build task" (tests first, affected tests only, report).
10. **Use the skills that fit (W52, with 9).** The run never saw the owner's superpowers-style skills (writing-plans, test-driven-development, brainstorming, dispatching-parallel-agents, subagent-driven work, systematic-debugging; all imported from Hermes). Causes: per-message keyword hints are off by the owner's 'only load when called' rule (W49), and the agent's one search was reins_find kind=playbook, which hides skills. Fix, still agent-decided and nothing loaded ahead: (a) reins_find with a kind also lists the best 3 matches of the other kinds in one short line; (b) one guidance line: before a multi-step job, reins_find the job's words (no kind) and load what fits; (c) the playbook's steps name their skills (skills: writing-plans, test-driven-development ...) so running it loads them. (d) Making playbooks: reins_skill can create one any time and the background review creates/patches after a turn with 10+ calls, but a 1-turn 15-min run is reviewed only at its end; let the review also run at a tool-call count mid-turn (it does not touch the running turn).
11. **Copy Hermes' skill use (owner asked 2026-12-21, supersedes the W49 'no hints' choice for skills if he confirms).** Hermes: every skill NAME in the system prompt by category (Reins' 168 = about 800 tokens, cached), the strong 'scan, must load if even partly relevant, err on loading' rule, per-turn BM25 top-6 descriptions (~300 tokens) from the in-memory index (W49 F1 index, no disk reads), background review (already in Reins). Skill BODIES still load only on reins_load. Measure skill use and tokens on the same task before and after.
    Owner 2026-12-21: 'not only skills but playbooks and mods and something too'. Apply the same to EVERY kind reins_find knows (skills, playbooks, MCP tools, mod tools, agents/helpers): one names list grouped by kind in the system prompt, the must-use rule worded for all kinds ('if a playbook fits the job, run it; if a tool or mod fits, load it'), and the per-turn top-6 ranked across all kinds from the same in-memory finder index, each with its kind and one line. Bodies and tool schemas still load only on reins_load/reins_call.
12. **What is running in this chat, above the composer (W51).** When a chat has background jobs, helpers/subagents, parallel tasks, a playbook run or scheduled runs it started, show a small strip just above the prompt bar: one compact chip per item (icon by kind from the same table, short name, live time, state dot), max one line with "+N more" that opens the full list. Each item: click to open its log/chat, Stop, and for a finished one a tick or cross that clears after a while. Same data as the Running page (W44), filtered to this chat; one shared component. Nothing running = no strip.

Lead audit of that run (read-only, reins.db, 8.6 min in): 99 tool calls (Read 58, Grep 28, PowerShell 6, Glob 3, knowl_query 2, reins_find 1, TodoWrite 1), 1 error (Grep with -C over 10, the agent's own input, it recovered), no call over 10 s, 37 reasoning blocks all with text (28k chars), 94 auto-approved asks all logged by: 'auto' and hidden, 149 hook rows all allow/pass. session.ts read 15 times in parts (it is ~3,000 lines), server.ts 7. Nothing broken; the run is still in reading before any edit.


## Order (owner 2026-12-21: core first, built by the lead; small UI items built by the owner inside Reins as the real test)

Core, lead builds, in this order:
- C1 (W52a) Discovery like Hermes for every kind: names list, must-use rule, per-turn top-6 across skills/playbooks/mods/tools (items 10, 11). Biggest effect on every chat, including the owner's own builds.
- C2 (W52b) Built-in playbooks "milestone" and "build task" that name their skills and run builders through helpers (item 9).
- C3 (W52c) Live chat size and cost after every model call (item 8) and the mid-turn background review (item 10d). Engine changes.
- C4 (W53) Silent-failure gaps left from W49 T9 (Knowl dying, idle MCP death, failed scheduled jobs/parallel/playbook steps) and a smaller prompt.

Small, owner builds in Reins, easiest first:
- S1 Scroll reaches the bottom by hand (item 4).
- S2 Short words: Reasoning, Read x.ts, Search, Run, relative paths (item 5).
- S3 Own messages on the right (item 2).
- S4 Compact composer (item 1).
- S5 Reasoning streams live, folds when done (item 3).
- S6 Fold runs of busy work into one "Worked" row (item 6).
- S7 Fold the turn's work when the answer starts (item 7).
- S8 "Running in this chat" strip above the composer (item 12).


