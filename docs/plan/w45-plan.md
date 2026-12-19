# W45 "Split layout": build plan

Base: `feat/w45-split` from main 06057a8 (W42 tabs and keys, W43 kinds, W44 Running). Scope: w42-roadmap.md row W45 ("drag a chat tab to put two chats side by side or four in the corners; resizable panels", app only). There are six tasks in three waves.

**Decisions**
- **App only, no server change, no mod.** Layout is page state, like the W42 tabs (`tabs.ts`) and the panels (`panels.ts`). None of the 18 mod kinds in `packages/server/src/mods/README.md` draws app layout, and no route is needed: every chat already comes over the one stream (`App.tsx:130-181`). Adding a mod kind just for layout would put a new host into the app for a single consumer.
- **A chat lives in one pane only; a second copy is refused.** Opening a chat that is already in another pane (from the Chats list, the command bar, a notification, Back, or a drop) focuses that pane instead. Why:
  - unsent text is one key per chat (`unsent.ts:4`), so two message boxes would overwrite each other every 300 ms (`unsent.ts:19-22`);
  - `ctab-<id>` (`ChatTabs.tsx:17,38`) and the question ids would repeat in the page;
  - Esc and Edit would need a pane id to know which copy they mean.
  
  Two panes never show the same chat, so they never stream or poll it twice.
- **Only the focused pane shows the Playbook views or Changes.** Every other pane shows Chat. Focusing another pane goes through `select()`, so unsaved Playbook changes still ask "Discard unsaved changes?" (`App.tsx:297-299`).
- **At most four panes.** The layout is a tree of row and column splits. The four-corner layout is one row split with a column split on each side.
- **Not a setting, so no "Saved.".** The layout and the widths are kept silently, like tabs and panels are today. A failed storage write is shown once through `say` and never swallowed (unlike `panels.ts:28`, which the house rule now forbids for new code).

## 1. What the user sees

- **Drag a tab.** Press on a tab and move 6 px: a small label with the chat title follows the pointer (`.pane-drag`, aria-hidden). The pane under the pointer shows where the chat will land:
  - near its left, right, top or bottom edge (the outer 30 %), a shaded half of that pane, with the words "Split left", "Split right", "Split up" or "Split down";
  - in the middle, the whole pane is shaded with "Move here".
  
  Release to split or move. Esc or a release outside every pane cancels. A tab that never moved 6 px is a plain click, as today.
- **No edge offer when there is no room.** With four panes, or when the pane is narrower than 560 px (for left/right) or shorter than 400 px (for up/down), the edges are not offered and the whole pane is "Move here". Dragging a pane's only tab onto its own pane does nothing.
- **Split bars** sit between panes. Each is 8 px of hit area showing a 1 px `--line` line, and it turns `--focus` on hover, while dragged and while focused. Drag to resize; each pane keeps at least 15 % of its split.
  - Keyboard: Tab reaches the bar. Arrows move it 5 %, Shift+Arrows 1 %, Home and End go to the limits, Enter puts it back to 50 %.
  - It reads as a separator: "Resize panes", for example "50 percent".
- **Side panel and inspector handles.** The side panel has the same handle on its right edge ("Resize side panel", 180 to 480 px, Enter resets to 256). The Playbook inspector has one on its left edge ("Resize inspector", 240 to 560 px, Enter resets to 300). Both are kept over a reload. A hidden panel has no handle.
- **Focus mark.** With two or more panes, the focused pane's tab strip has a 2 px `--focus` line on top, and its section is named "Pane 2: <chat title>, focused". A click, or keyboard focus, anywhere in a pane focuses it.
- **Keys act on the focused pane.** Alt/Ctrl+T, Alt+] and Ctrl+Tab, Alt/Ctrl+1..9 and Alt/Ctrl+L all act there, and Esc stops only that pane's chat.
  - There is no Ctrl+W: the W42 table has none (`shortcuts.ts:6-23`), because the browser closes its own tab on it. Closing stays Close tab, middle click and the command bar.
  - New key: **Alt+\\ (Ctrl+\\ in the desktop app) "Next pane"**.
- **Tab right-click menu** (the W42 menu). Above Close tab it adds "Split right", "Split down", and "Move to other pane" with two panes, or "Move to pane 1" to "Move to pane 4" (the other panes) with three or four.
  - The split items are disabled when the pane has only that tab, or there are four panes. Move items show only with two or more panes.
- **Command bar**, group "Panes", on the focused chat: "Split right", "Split down", "Move to other pane" / "Move to pane N", "Next pane" (with its key), and "Put all chats in one pane". The bar leaves out items that do not apply.
  - No room says "No room for another pane here." as a calm toast.
- **Reload** restores the panes, their tabs, the bar positions and the focused pane. A chat that was deleted or archived meanwhile loses its tab, and a pane left empty goes away.
- **Closing a pane's last tab removes the pane.** Its neighbour takes the space. If that pane was focused, the neighbour is focused.
- **Small window.** When the main area is under 640 px wide or 440 px tall, only the focused pane shows and the others stay open, out of sight. One line under the strip says "Showing this pane only. Make the window bigger to see all 3." Next pane and the Move items still work. Widening the window brings all the panes back as they were.

## 2. Code facts (verified on 06057a8)

**App.tsx (`packages/app/src/App.tsx`)**
- `:67` `selected` is one chat id for the whole page. `:68` `tabs` is one list from `readTabs(localStorage)`. `:69` `tab` (`chat`, `blocks` or `text`) is global too.
- `:216-218` `view.current = { selected, tab }`; `cwd` is the selected chat's folder. Editor state loads only for that cwd (`:220-240`).
- `:250-262` CHAT_GONE re-reads the state and drops gone chats. If the selected chat went, `setSelected(null); setDoor(true)`.
- `:298-308` `select(id)` runs `leave()`, then clears settings, door and changed, sets side to `sessions`, `setTabs(open(t, id, selected))` (an archived chat gets no tab, `:304`), `setSelected`, and `setTab('chat')`.
- `:329-345` hashchange calls `setSelected(at.s)` directly (`:341`), without going through `select`.
- `:409` selectRef (used by the notification click, `:112`).
- `:415` `usePanel('side')`.
- `:424-428`, in order:
  - prune the tabs to live, unarchived ids;
  - open `selected` in the tabs;
  - `pruneUnsent`;
  - `writeTabs`.
- `:429-430` tabsRef. `:432` `closeTabs(ids)` is one functional filter (Close other tabs). `:433-439` `closeTab`: closing the selected tab shows the right neighbour via `select`; the last one opens the door.
- `:443-460` the keys: `new-other`, `new` (newHere = the selected chat's cwd), `help`, `tab-next`/`tab-prev` on `tabsRef`, `focus-box`, and a raw keydown for `tab-1..9`.
  - `:449` `focus-box` is `document.querySelector('.composer textarea')`, which is the first box in the page, not the focused pane's.
- `:492-501` `commands()` builds AppCtx from `sess` and `tabs`.
  - **`:497` is an exact allow-list line** (`stop: () => { if (sess) void stopSession(sess, say); }, ...`). Keep `sess` as the focused pane's chat so this line does not change.
- `:544-560` the one chat column `.chatcol`: `ChatTabs` and then `Chat key={sess.id}` with `slot`, `problems`, `changes`, `restore={editor[sess.cwd]}`, `onDirty`, `draft`, `takeRefill`. `:564` StatusBar shows `sess`.
- `:513` the Playbooks side is an `<aside ref={setSlot}>`. Only one TextTab may portal into `slot`.

**ChatTabs.tsx**
- `:8-10` props: `list, sessions, selected, onSelect, onClose, onCloseOthers`.
- `:11-18` arrow keys, Home and End move between tabs and focus `ctab-<id>`.
- `:19-27` `useRowMenu` with the items Close tab, Close other tabs, `'-'`, then `chatItems(s, first, after)` (`ContextMenu.tsx:80`). `MenuItem` is defined at `ContextMenu.tsx:10`.
- `:31` `role="tablist" aria-label="Open chats"`. `:37` middle click closes.

**tabs.ts**
- `:2` `TABS_KEY = 'reins-tabs'`.
- The pure helpers to reuse per pane: `:5` `open`, `:12` `close` (returns `{ list, show }`), `:20` `next`, `:27` `nth`, `:29` `prune`, `:32` `readTabs`.

**Chat.tsx**
- `:31-42` props. There is no pane or focus prop.
- `:140` Edit dispatches `EDIT_MESSAGE` on window with the text only.
- `:151-163` Esc is a window capture listener, active while `busy && tab === 'chat'`. It checks the target against `document.body`, `#chat-input` and `.sx-feed`, and `:158` skips while a dialog, menu or listbox is open. With two busy panes, Esc stops both.
- `:225` the Changes view replaces the chat when `changes != null`. `:247` `Composer key={sess.id}`. `:273` TextTab gets `slot` and `problems`.

**Composer.tsx**
- `:56` reads the unsent text at mount. `:84` focuses the box on mount, so every pane would grab focus.
- `:86-91` window `dragover`/`drop` preventDefault (for file drops). A pointer-event drag does not touch it.
- `:94-95` writes the unsent text and flushes it on unmount, so a chat that moves between panes keeps its text.
- `:97-106` the `EDIT_MESSAGE` listener has no id filter, so every box would take the text.
- `:321` `id="chat-input"` is a fixed id. Two panes would repeat it, and tests use it (`media.browser`, `tabs.browser`).

**Keys and the command bar**
- `shortcuts.ts:4` the `Shortcut` row type. `:6-23` the table (no close key). `:48-62` `useShortcut` is one window listener per id, skipping `defaultPrevented`.
- `KeysDialog.tsx:17` lists every `SHORTCUTS` id by itself, so a new row shows there with no edit.
- `commandBar.ts:15-25` AppCtx. **`:23` is an exact allow-list line**: add new fields on new lines and do not edit it. `:33` `add(...)` is the one maker. `:51-56` are the Panels and Tabs lines.

**Panels and widths**
- `panels.ts:4-6` `side | inspector`, key `reins-panels`. `:26-30` `setPanel` swallows a storage error. `:43-46` the stored state is applied at import, before React draws.
- `Activity.tsx:22` and `App.tsx:415` use `usePanel('side')`. `TextTab.tsx:62-69` `InspectorToggle`. `:503` `.canvaswrap`, whose panels are `.bpanel` (`:520`, `:526`, `Inspector.tsx:125`, `BlockPanel.tsx:142,194`). `:528` `<InspectorToggle />` is the last child.
- CSS:
  - `app.css:22` `.shell` grid is `var(--w-bar) var(--w-side) minmax(0,1fr)`. `:123-125` a literal `200px` side at 1360 px and below, which would beat a dragged width. `:126-128` lone and hidden.
  - `tabs.css:2-3` `.chatcol`.
  - `playbook.css:60` `.canvaswrap` grid. `:63` `.bpanel ~ .ptoggle` offset by `var(--w-insp)`. `:66` `.bpanel { width: var(--w-insp) }`. `:231-235` narrow: the bpanel goes under the canvas.
  - `agents.css:50` `.agpanel` also uses `--w-insp`, so the inspector needs its own variable.
  - `tokens.css:15` `--w-bar --w-side --w-insp` in the plain `:root` block (not a theme block, so the theme-parity test does not see it).

**localStorage keys in use**
- `reins-token` (api.ts:9), `reins-tabs` (tabs.ts:2), `reins-panels` (panels.ts:5), `reins-theme` (theme.ts:2), `reins-notify` (notify.ts:9), `reins.recent` (palette.ts:18), `reins-unsent:<id>` (unsent.ts:4), `discord.showReasoning` and `discord.statusReactions` (DiscordSettings.tsx:5-6).
- **New keys:** `reins-layout` and `reins-sizes`.

**Streams and polls**
- One `EventSource` for all chats (`App.tsx:159`, `api.ts:130`).
- Per mounted chat, `BgChip.tsx:14-28` (in TitleBar) polls `/api/background/count` every 3 s and `/api/background?session=` every 2 s. Hidden panes keep polling. Four panes at most is acceptable.

**Guards**
- `packages/app/test/tokens.test.ts`:
  - `:142-143` spacing must be on the 4 px grid (0, 1, 2, 4, 6, 8, 10 or a multiple of 4);
  - `:160` font-size must be a `--fs-*` token;
  - `:111` no colour outside the tokens;
  - `:114-120` every `var(--x)` must be defined in a sheet or as a quoted `'--x'` in a .tsx.
- `packages/app/test/plainWords.test.ts:138` bans "session(s)", "marketplace", "add-on(s)", "engine" and "fence" in on-screen text. "pane" and "split" are fine.
- `packages/core/test/no-kind-branch.test.ts` with `no-kind-branch.allow.json` (exact line text, per file). Kind words such as `stop`, `run`, `end`, `now` and `model` in a changed line need an entry.

**Test harness**
- `packages/server/test/tabs.browser.test.ts:28-48` is the boot to copy: `startServer` with `makeEngine` throwing, chats made over HTTP, `skipWelcome`.
- `test-engine.ts:26` `testEngine([{ hold: true }])` keeps a turn running. `state.interruptedIds` names what was stopped.
- `RunLine.tsx:13` `stopSession` posts `/api/sessions/<id>/card {kind:'stop'}` (`api.ts` `sendCard`).
- Browser tests skip without `packages/app/dist`. Build first (`npm run build -w @reins/app`) and report passed counts, not just green.

## 3. Tasks

Every task:
- writes its test first and runs it to see it fail;
- runs one file at a time: `/d/nodejs/node node_modules/vitest/vitest.mjs run <file>`;
- runs `tokens.test.ts`, `plainWords.test.ts` and `no-kind-branch.test.ts` before it reports.

**`no-kind-branch.allow.json` belongs to the lead.** A builder may run `/d/nodejs/node node_modules/vitest/vitest.mjs run packages/core/test/no-kind-branch.test.ts | python E:/bench/allow-sync.py` so its own guard passes. The lead re-runs it on the merged tree. Never rename code to dodge it. Every failure is shown through `say`.

### Wave 1 (parallel)

#### T1. The layout model (pure)

Goal: `layout.ts`, every rule of the tree in one pure module, with no React.

| File | Change |
|---|---|
| `packages/app/src/layout.ts` | new |
| `packages/app/test/layout.test.ts` | new |

Shape (stored as `reins-layout`, `v: 1`):
```ts
type Node = { pane: string } | { dir: 'row' | 'col'; at: number; a: Node; b: Node };   // at: percent of a, 15..85
type Pane = { tabs: string[]; active: string | null };
type Layout = { v: 1; root: Node; panes: Record<string, Pane>; focus: string };
type Side = 'left' | 'right' | 'top' | 'bottom' | 'center';
```

Functions. Each returns a new Layout, or the same object when it refuses. The tab helpers are reused from `tabs.ts`.
- `one(tabs, active)`
- `order(l)`: pane ids in reading order, depth first, a before b.
- `paneOf(l, id)`
- `focusPane(l, p)`
- `openIn(l, id, after?)`: a chat that is already in a pane makes that pane focused and active. Otherwise it is added to the focused pane after `after`.
- `closeIn(l, p, id) → { layout, show }`: an emptied pane is removed when it is not the only one, and its sibling takes the parent's place. When the focused pane goes, the focus moves to the first leaf of that sibling. `show` is the new focused pane's active tab.
- `split(l, target, side, id)`:
  - refused at four panes, and when `id` is `target`'s only tab;
  - takes `id` out of its pane (removing that pane if emptied);
  - puts a new pane `[id]` on `side` of `target` with `at: 50`, and focuses it;
  - `left`/`right` make a `row`, `top`/`bottom` a `col`.
- `move(l, id, to)`: to the end of `to`, active and focused.
- `resize(l, path, at)`: `path` is the string of `a`/`b` steps to the split. `at` is clamped to 15..85.
- `prune(l, live)`: drops gone ids from every pane, drops emptied panes, keeps at least one pane, and fixes the actives and the focus.
- `join(l)`: all tabs in reading order in one pane.
- `dropSide(rect, pt, room: { x: boolean; y: boolean }, max: boolean): Side`: the nearest edge within 30 % wins; it is `center` when that axis has no room or `max` (four panes) is set.
- `readLayout(store)`:
  - a missing `reins-layout` gives `one(readTabs(store), null)`, the W42 migration;
  - a broken one also gives `one(readTabs(store), null)`, and so does one that names a pane the tree does not hold, or a tree of more than four panes;
  - ids that are not strings are dropped.
- `writeLayout(store, l): Error | undefined`.

Test first (`layout.test.ts`), each with a pair that must not change:
- the two-step split to four corners;
- refusals at five panes and for a pane's only tab;
- close of a pane's last tab removes the pane and moves the focus;
- `openIn` of a chat in another pane focuses that pane and adds no copy (the no-duplicates rule);
- `prune` with a gone chat in an unfocused pane and in the focused one;
- reading: broken JSON, an unknown pane, a five-pane tree, and the old `reins-tabs`;
- `dropSide` at each edge, the centre, no room and four panes;
- `resize` clamping.

Done when `layout.test.ts` passes and the app typecheck is clean.

#### T2. Grips: side panel and inspector widths

Goal: one keyboard-ready separator component, used for the side panel and the inspector now and by T4 for the split bars.

| File | Change |
|---|---|
| `packages/app/src/Grip.tsx` | new: `Grip`, `SideGrip`, `InspectorGrip` |
| `packages/app/src/grip.css` | new |
| `packages/app/src/panels.ts` | add `readSizes`, `setSize`, and apply them at import |
| `packages/app/test/panels.test.ts` | add the size cases |
| `packages/app/src/tokens.css` | `:15` add `--w-pb: var(--w-insp);` |
| `packages/app/src/app.css` | `:22` `.shell { position: relative }`. `:124` selector becomes `:root:not([data-side-w]) .shell` |
| `packages/app/src/playbook.css` | `:63`, `:66` use `var(--w-pb)`. Hide the grip in the `:231` narrow block |
| `packages/app/src/TextTab.tsx` | `:528` add `<InspectorGrip />` before `<InspectorToggle />` |
| `packages/app/src/App.tsx` | one line: `<SideGrip />` right after `<Activity …/>` (`:510`) |
| `packages/server/test/grips.browser.test.ts` | new |

`Grip` props: `{ label, dir: 'x' | 'y', value, min, max, step, sign: 1 | -1, scale, reset, text: (v) => string, onChange, onDone }`.
- Rendered as `role="separator"`, `tabIndex=0`, `aria-orientation` (a bar between left and right is `vertical`), `aria-valuenow/min/max`, `aria-valuetext`, `aria-label`.
- Pointer: pointerdown with button 0 and pointer capture. The value is `start + sign * delta * scale`, clamped. `onDone` on pointerup.
- Keys: Arrows give `sign * step`, Shift gives 1. Home and End go to the limits. Enter goes to `reset`. Every key calls `onDone`.

`SideGrip`:
- sits at `left: calc(var(--w-bar) + var(--w-side))`, full height minus the status bar;
- is hidden in CSS under `.shell.lone` and `[data-side='hidden']`;
- sets `--w-side` inline on `<html>` and `data-side-w`.

`InspectorGrip`:
- shows only as `.bpanel ~ .igrip`, like `:63`;
- sets `--w-pb`.

`reins-sizes` is `{ side?: number, insp?: number }`. A write error is passed to `say` once.

Test first:
- `panels.test.ts`: an unreadable store gives the defaults; sizes are clamped; a stored size is applied at import as the variable and the attribute (follow the `vi.resetModules` pattern there).
- `grips.browser.test.ts` (viewport 1440x900):
  - a real mouse drag of "Resize side panel" by +100 px widens `nav[aria-label="Chats"]` by about 100;
  - a reload keeps it;
  - at a 1300 px viewport the dragged width still wins (pair: undragged it is 200);
  - focus the grip, press ArrowLeft twice and the width drops 2 × step; Enter goes back to 256;
  - hide the side panel (Ctrl+B) and the grip is gone;
  - open a playbook's Visual view with a block selected: "Resize inspector" dragged left by 80 makes `.bpanel` 80 wider, and `.agpanel` keeps its width.

Done when both tests pass and `tokens.test.ts` is green.

#### T3. Chat and tabs ready for panes

Goal: a Chat that knows whether it is the focused one, and a ChatTabs with hooks for drag and extra menu items. With the defaults, nothing changes for one pane.

| File | Change |
|---|---|
| `packages/app/src/Chat.tsx` | prop `focused = true`; Esc and Edit |
| `packages/app/src/Composer.tsx` | prop `focused = true`; focus, id and Edit |
| `packages/app/src/ChatTabs.tsx` | props `name`, `onDrag`, `more` |
| `packages/app/test/paneReady.test.ts` | new |

Steps:
1. **Chat Esc (`:151-163`):** return early when `!focused`. Add `.pane-drag` to the `:158` selector, so Esc during a drag cancels the drag and does not stop the chat.
2. **Chat Edit (`:140`):** the detail becomes `{ id: sess.id, text }`. In `Composer` (`:97-106`), ignore a detail whose `id` is not this box's id.
3. **Composer:**
   - `:84` focus on mount only when `focused`;
   - `:321` `id={focused ? 'chat-input' : undefined}`, so one focused box keeps the id the tests and the Esc check use;
   - pass `focused` from Chat at `:247`.
4. **ChatTabs:**
   - `name = 'Open chats'` is the tablist label;
   - `onDrag?: (id, e: PointerEvent) => void` is called from the tab button's `onPointerDown` when `e.button === 0`; ChatTabs does not track the drag itself;
   - `more?: (id) => MenuItem[]` is put before Close tab in `:22-26`.

Test first (`paneReady.test.ts`, `renderToStaticMarkup` as `plainWords.test.ts` does, plus a node `EventTarget` for the event):
- a `Composer` drawn with `focused={false}` has no `id="chat-input"` (pair: the default has it);
- ChatTabs with `name="Open chats, pane 2"` labels the tablist so (pair: the default);
- the Edit detail carries the id.

The two-busy-panes Esc behaviour is tested in T4, where two panes exist.

Done when `paneReady.test.ts`, `tabs.browser.test.ts`, `unsent.browser.test.ts` and `chat-actions.browser.test.ts` pass (after an app build).

### Wave 2

#### T4. Panes, drag to split, restore, keys on the focused pane

Goal: the main area draws the layout tree. Tabs are dragged to split or move, bars resize, the layout is restored, and the keys act on the focused pane.

| File | Change |
|---|---|
| `packages/app/src/Panes.tsx` | new: the tree, the panes, the split bars (`Grip`), the drag and the drop preview |
| `packages/app/src/panes.css` | new |
| `packages/app/src/App.tsx` | `tabs` state becomes `layout` state; select, close, prune, keys, CHAT_GONE, hash, render |
| `packages/app/src/tabs.css` | `.chatcol` rules move to `.pane` (`:2-3`) |
| `packages/app/src/shortcuts.ts` | add `pane-next` (`Alt` `Backslash`, `Ctrl` `\\`, "Next pane") |
| `packages/app/test/shortcuts.test.ts` | the new rows |
| `packages/server/test/split.browser.test.ts` | new |

Steps:
1. **App state.**
   - `const [layout, setLayout] = useState(() => readLayout(localStorage))`.
   - `tabs` becomes `layout.panes[layout.focus].tabs`, a derived value, so `tabsRef`, `next`/`nth`, `commands()` and `:497` stay as they are.
   - `selected` stays the focused pane's active chat and is still what the hash `s=` names.
   - Write the layout in an effect, and say the error once.
2. **select (`:298-308`):** `setLayout((l) => openIn(l, id, selected))` replaces `setTabs(open(...))`. An archived chat gets no tab, as at `:304`.
   - The hashchange (`:341`), the `:426` effect and the notification click all go through `openIn`, so a chat in another pane focuses that pane.
3. **Close.** `closeTab(id)` finds the chat's pane:
   - an unfocused pane: `closeIn` only;
   - the focused pane: `show` goes through `select` as today, and an empty single pane opens the door.
   
   `closeTabs` (Close other tabs) acts within the tab's own pane.
4. **Prune (`:425`) and CHAT_GONE (`:257`)** use `prune(l, live)` on every pane. When the selected chat goes, select the new focused active, or open the door when there is none.
5. **Render (`:544-560`).** `<Panes layout onLayout render={(paneId, chatId, focused) => <Chat … />} more={undefined} />` replaces `.chatcol`.
   - Only the focused pane gets `tab`, `slot`, `problems`, `changes`, `draft` and `onDirty`. The others get `tab="chat"`, `slot={null}`, `problems={null}` and `changes={null}`.
   - Each pane is `<section className="pane" aria-label="Pane N: <title>[, focused]">` with `ChatTabs name="Open chats, pane N"` (just "Open chats" with one pane).
   - `onPointerDown`/`onFocus` on the section calls `select(active)`, which focuses the pane.
6. **Panes.tsx.**
   - A split is a flex box `row`/`col` of `a`, `Grip`, `b` with `flex-basis: at%`; each pane has `min-width: 0` and `overflow: hidden`.
   - The Grip uses `scale = 100 / container px`, label "Resize panes", text `${v} percent`, reset 50, step 5; `onDone` calls `resize`.
   - The drag starts from ChatTabs `onDrag`. Window `pointermove`/`pointerup`/`keydown` (Esc) are added only while a drag is live, and start after 6 px.
   - Hit test: `document.elementFromPoint` → `.closest('.pane')` → `dropSide(rect, pt, room, panes === 4)`, with room for 2 × 280 px wide or 2 × 200 px tall.
   - The preview is an absolutely positioned `.drop-preview` over that half or the whole pane, with the words. The ghost is `.pane-drag`.
   - Pointerup calls `split` or `move`. A refused split or a same-pane centre drop does nothing.
7. **Keys.**
   - `focus-box` (`:449`) becomes `document.getElementById('chat-input')?.focus()`.
   - `pane-next` focuses the next pane in `order()` and moves keyboard focus to its active tab button.
   - Ctrl+T (`newHere`) uses the focused chat's folder and opens the new chat in the focused pane, through `select`.

Test first (`split.browser.test.ts`, the `tabs.browser` boot with `testEngine([{ hold: true }, { hold: true }])`, four chats A to D, viewport 1440x900). Drags are real mouse moves: `mouse.move` to the tab, `down`, `move` to the target in 10 steps, `up`.
1. Drag B's tab to the right edge of the main area: two `section.pane`, the right one holds only B and is focused, the left holds A, C and D.
2. Drag C onto the bottom quarter of the right pane, then D onto the bottom of the left pane: four panes, with the boxes in four quadrants (check `boundingBox`). Dragging A onto any edge now offers no split (the preview says "Move here").
3. While dragging, the preview `.drop-preview` covers the right half of the target pane at the right edge (pair: its whole box at the centre). Esc during a drag cancels, and no request goes to `/card`.
4. Keys:
   - click in the bottom-right pane: Alt+1 and Alt+] act on its tabs only, and the other strips keep their selected tab;
   - Alt+\\ moves the focus mark to the next pane;
   - Alt+L focuses that pane's box.
5. Send a message in A and in B so both turns hold. Focus pane A's box and press Esc: exactly one `POST /api/sessions/<A>/card` with `kind: 'stop'`, none for B, and `interruptedIds` holds only A's engine.
6. Type "half" in C's box (not sent). Drag C's tab into A's pane: C's box still says "half".
7. Drag a resize bar 100 px: the pane widths change by about 100. Reload: four panes, same tabs, same focus, same bar position (±2 px). Focus a bar and press ArrowRight: `aria-valuenow` goes up 5.
8. Close the only tab of the bottom-right pane: three panes; its neighbour grows and is focused.
9. Delete chat D over HTTP while it sits alone in a pane, then reload: the pane is gone, no error is shown, and `pageerror` is empty. Pair: archive B, which goes the same way.
10. Request counts over the whole test: exactly one `/api/stream` request per page load. Opening A from the Chats list while A is in another pane focuses that pane and adds no second tab (`[role=tab]` named A counts 1).

Done when `split.browser.test.ts` passes, and `tabs.browser`, `panels.browser`, `unsent.browser`, `menus.browser`, `command-bar.browser` and `grips.browser` still pass, with app tsc clean.

### Wave 3 (parallel)

#### T5. Ways without dragging: tab menu and command bar

| File | Change |
|---|---|
| `packages/app/src/commandBar.ts` | AppCtx new lines: `panes: number; paneTabs: number; others: number[]; split: (side: 'right' \| 'bottom') => void; moveTo: (n: number) => void; nextPane: () => void; join: () => void`. Group "Panes" lines through `add` |
| `packages/app/test/commandBar.test.ts` | the new items |
| `packages/app/src/App.tsx` | fill the new AppCtx fields; pass `more` to `<Panes>`; `useShortcut('pane-next', …)` stays from T4 |
| `packages/server/test/split-menu.browser.test.ts` | new |

Steps:
- **Menu items** (`more(paneId, chatId)` builds `MenuItem[]`):
  - "Split right" and "Split down", disabled when the pane has only this tab or there are four panes;
  - "Move to other pane" with two panes, or "Move to pane N" for each other pane;
  - then `'-'`.
- **Command bar:** the same items for the focused chat, left out when they do not apply. Add "Next pane" with `key('pane-next')`, and "Put all chats in one pane" with two or more panes.
- **No room:** a split from the menu or the bar checks the room as `dropSide` does, against the pane's `getBoundingClientRect()`. When there is none: `say('No room for another pane here.', { calm: true })`.

Test first:
- `commandBar.test.ts`: one pane with one tab offers no Split or Move (pair: two tabs offer Split right and Split down); two panes say "Move to other pane"; three say "Move to pane 1" and "Move to pane 3" from pane 2; four panes offer no Split.
- `split-menu.browser.test.ts`:
  - right-click a tab, then "Split right": two panes;
  - Ctrl+K, type "split down", Enter: three panes;
  - Shift+F10 on a tab, then "Move to pane 1" with the keyboard only: the chat moves;
  - "Put all chats in one pane": one pane with every tab;
  - at an 800 px wide viewport, Split right says "No room for another pane here.".

Done when both pass and `command-bar.browser.test.ts` still passes.

#### T6. Small windows

| File | Change |
|---|---|
| `packages/app/src/Panes.tsx` | a ResizeObserver on the root; `one` mode under 640 x 440 |
| `packages/app/src/panes.css` | `.panes.one .pane:not(.on), .panes.one .grip { display: none }` |
| `packages/server/test/split-small.browser.test.ts` | new |

In `one` mode the unfocused panes stay mounted (their text, scroll and stream stay), and the line "Showing this pane only. Make the window bigger to see all N." shows under the focused strip.

Test first:
- seed `reins-layout` with three panes through `addInitScript`, at 1440x900: three panes are visible;
- `setViewportSize(700, 500)`: one pane is visible and the line shows; Alt+\\ shows the next pane;
- type text in a hidden pane's chat before shrinking, widen again: three panes, the text is still there, and every bar keeps its `aria-valuenow`.

Done when it passes.

## 4. Risks and the test that catches each

| Risk | Caught by |
|---|---|
| Keys act on the wrong pane (Alt+1, Alt+], Alt+T, Alt+L) | T4 test 4: other strips keep their selected tab, and Alt+L lands in the focused pane's box |
| Esc stops every busy chat (window capture listener, `Chat.tsx:151`) | T4 test 5: one `/card stop`, for A only, checked against `interruptedIds` |
| Esc during a drag stops the chat | T4 test 3: Esc mid-drag cancels and sends no `/card` (`.pane-drag` in the `:158` selector, T3) |
| Edit on a message fills every box (`Composer.tsx:97`) | T3 `paneReady.test.ts`, the detail id; T4 test 6 for text across a move |
| Two boxes with `id="chat-input"`, or every pane grabbing focus at mount | T3 markup pair; T4 test 4 (Alt+L) |
| A saved layout names a deleted or archived chat | T1 `prune` and `readLayout` cases; T4 test 9 (delete and archive, reload, no page error) |
| A broken or hand-edited `reins-layout` blanks the app | T1 read cases: broken JSON, unknown pane, five panes, old `reins-tabs` |
| Two panes stream or poll the same chat | Refused by design (T1 `openIn` case); T4 test 10: one `/api/stream`, one tab per chat |
| The last tab of a pane closes and leaves an empty pane, or the focus is lost | T1 `closeIn` case; T4 test 8 |
| Unsaved Playbook changes lost by clicking another pane | `select()` keeps `leave()`; T4 renders TextTab only in the focused pane. ponytail: a refused confirm leaves the DOM focus in the other pane; add a refocus if users trip on it |
| Small window: panes crushed below use | T6: one-pane mode under 640x440 keeps the others mounted; T5 "No room" toast; T4 drop offers no edge without room |
| The literal 200 px side at 1360 px and below beats a dragged width (`app.css:124`) | T2 browser pair at 1300 px |
| The inspector width also resizes the Agents panel (`agents.css:50`) | T2: `.agpanel` width is unchanged |
| Bars unusable by keyboard or screen reader | T2 and T4: role `separator`, name, `aria-valuenow`, arrows, Enter reset, checked through `getByRole('separator', { name })` |
| The focus mark is not visible | T4: `.pane.on` with two or more panes; the `--focus` token is 3:1 on every surface (`tokens.test.ts:97`) |
| A browser test skips silently without `app/dist` | Each builder builds the app and reports passed counts |
| An allow-list line changed by accident (`App.tsx:497`, `commandBar.ts:23`) | `no-kind-branch.test.ts`. The plan keeps `sess` and adds AppCtx fields on new lines; the lead re-syncs on merge |
| Raw sizes or colours in `grip.css` or `panes.css` | `tokens.test.ts` (spacing on the 4 px grid, `--fs-*`, no colour). Builders use `--line`, `--focus`, `--s*` and `--fs-*` |

Out of scope: tab reorder within a strip, a chat in a separate window (W49), and the Playbooks side split (the focused pane alone shows it).

## Lead fixes after the review (these win over the text above)

The review is docs/plan/w45-review.md. Read its items for your task; do its non-blocking items too where they touch your files.

1. **(T4) Clicks in the focused pane change nothing.** The pane's `onPointerDown`/`onFocus` calls `select` only when `paneId !== layout.focus`. Browser case: the focused pane is on the Code tab, click in the editor, the tab stays Code and `t=` stays in the hash.
2. **(T4, T5, T6) `selected` always follows the focused pane.** Every layout change that moves focus (drag split or move, the menu, the command bar, closing a pane, prune) ends with `select(newActive)`; a refused `leave()` cancels the drop. `split`/`move` pick the source pane's new active tab with `tabs.ts` `close` (`tabs.ts:12`). T4 test 1 also asserts the hash `s=` and the StatusBar name the moved chat.
3. **(T1, T4) Panes that do not move never remount.** T1 adds a pure `rects(l)` giving each pane's and each bar's position in percent. `Panes.tsx` draws panes as one flat list keyed by pane id, placed absolutely. A chat moved to another pane opens at its newest message (say so on screen in section 1 terms). T4 test: scroll pane A up 300 px, split C off A, and A's `.sx-feed` `scrollTop` is unchanged.
4. **(T2) The side width at 1360 px and below** is a variable, not a literal: `@media (max-width:1360px) { :root:not([data-side-w]) { --w-side: 200px } }` instead of the grid line at app.css:124. T2 browser test: at 1300 px the undragged grip's left edge equals the right edge of `nav[aria-label="Chats"]`.
5. **allow.json is the lead's.** Builders may run `E:/bench/allow-sync.py` so their own guard passes (it can miss a wrapped line; fix that entry by hand); the lead re-syncs after each merge.
