# W41 "look": audit, direction and tokens

Base: main c60570f. Branch feat/w41-look. This doc is the plan only; no app code changed.
Mockup: `docs/plan/w41-mockup.html`. Renders: `E:/bench/w41-mock/{chat,memory,settings,mods,chat-light}.png`.
Method: the unslop skill (audit, how much, direction), by Damir Sokolovsky (@heydamir), CC BY 4.0.

## 1. Audit

One line per sign. Screenshots are `E:/bench/shots/N-*.png` (1440x900, dark). Paths are under `packages/app/src/`.

### Type

1. Size chaos: 18 distinct `font-size` values in the stylesheets (10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14, 14.5, 15, 16, 18, 20, 22 px and more); 13 px is used 56 times and 13.5 px 24 times, a half pixel nobody can see apart. Lead's count: 12 sizes over 148 declarations. Everywhere, e.g. `app.css:97,103,114,122,139,145,170,173`.
2. Rail labels are 10 px, set inline: `Activity.tsx:15`. They fall below any readable floor and get colour fringes from ClearType (the blue-looking "Agents", "Memory" in 1-start.png).
3. Bold for hierarchy: 700 on the active settings tab `settings/settings.css:6`, `.badge` `app.css:138`, `.chip` `app.css:191`, `.over` `app.css:129`, `.hl-heading` `app.css:306`, `canvas.css:17`; 600 on primary buttons `app.css:49`, side titles `app.css:76`, crumb `app.css:84`, "Reply 1" in 2-chat.png.
4. Uppercase tracked labels: `.divider` `app.css:195`, `.dd-group` `dropdown.css:15`, `.mlist .sec` `modstore.css:34` ("PROVIDERS" in 5-mods.png).
5. Italic for meaning: `.italic` `app.css:119`, `.row.pause` `app.css:174`.
6. Negative tracking where it does not belong: the 14 px "R" `app.css:71`, the 22 px agent numbers `app.css:708`.
7. Numbers in mixed formats: `$0.0000 today` (1-start.png), `$0.0001` (2-chat.png, 6-agents.png), `<1 s`; four decimals on every cost.
8. Trailing periods on short strings: "Let the AI code without fear." `FrontDoor.tsx:59`, "Saved." `settings/Section.tsx:21`, "Memory is off for this server." (3-memory.png).

### Colour and emphasis

9. Blue headings: `.mset h3 { color: var(--mem) }` `memory-settings.css:2` paints every Settings section title in the memory block colour ("Providers" 4-settings.png, "Mods" 5-mods.png).
10. Loud Remove: `button.danger` is a red outline `app.css:50`, shown on every provider row next to four neutral buttons `Providers.tsx:238`, `ModStore.tsx:100` (4-settings.png). Red should mean "this went wrong", not "this button exists".
11. Block kind colour leaks into chrome: `.memp-kind` blue text and the blue selection bar `memory-page.css:19-20`.
12. Coloured zeros: `.agsum .need .n` amber and `.runn .n` green `app.css:710-711` (6-agents.png shows an orange "0" and a green "0").
13. Status pills: "Needs log in" amber outline and "Logged in" green outline in 5-mods.png; status as coloured boxes instead of a dot and words.
14. An orange border on a waiting row: `.waiting` `app.css:137`.
15. Four primary-ish text greys: `--t1 #e9e9ec`, `--t1p #d4d4d9`, `--t2`, `--t3` `app.css:18`; `--t1p` is a near copy of `--t1`.

### Logo

16. The letter "R" in an orange tile where the logo should be: `Activity.tsx:24`, `.logo` `app.css:71` (700 weight, 7 px radius, `--brand` fill). The owner's horse mark ships in `public/favicon.svg` and is already drawn in code by `Horse.tsx`, but the shell never shows it.

### Spacing and sizing

17. 25+ padding values, many off the 4 px grid: `4px 11px` (every button) `app.css:47`, `7px 10px` user bubble `app.css:171`, `14px 18px 18px` `app.css:344`, `0 7px`, `0 9px`, `9px 14px`, `1px 6px`, `10px 14px`.
18. Rows of the same kind at different heights: side items 30 `app.css:131`, menu items 32 `app.css:95`, icon buttons 34 `app.css:72`, side header buttons 28 `app.css:77`, title bar buttons 30 `app.css:90`.
19. Ten radii with no nesting: 2, 3, 4, 5, 6, 7, 8, 9, 10, 12 (`button` 5 `app.css:47`, `.chip` 3 `app.css:191`, `.memp-list` 6, `.mset-box` 5, bubble `10 10 2 10` `app.css:171`).
20. `.hint` carries `padding: 10px 4px` `app.css:114`, so every help line adds 20 px of air: in 4-settings.png "The AI services your chats can use." and "Keys you type..." sit 57 px apart, then the button hugs the next line.
21. Three left edges on one page: 6-agents.png has the title at x 316, the line at x 300 and the numbers at x 374.
22. Cramped status bar: 24 px tall `app.css:9`, 12.5 px text, 20 px items 4 px apart `app.css:103-104`, and it also carries the notification offer, the bell, the provider banner and the model (2-chat.png, right half).
23. Icon sizes 12, 13, 14, 15 and 18 px: `app.css:65,69,80,85,92,796`.

### Layout and components

24. The empty Memory block: `.memp-state { min-height: 40vh }` `memory-page.css:10` turns "Memory is off" into a 400 px dead band (3-memory.png); "What Reins learned" starts below the middle and Learning is cut off at the bottom edge.
25. "What Reins learned" draws each two-line entry as its own bordered card with a full button `LearnedList.tsx:27-31`, and ends with a line that explains the page to itself, "Memory changes made elsewhere are in the sections above." `LearnedList.tsx:35`.
26. Chat bubble vs plain reply: the user turn is a right-aligned raised bubble `app.css:171`, the reply is plain text under a bullet and a bold counter "Reply 1 · done · <1 s · $0.0001" (`feed.ts:174`, 2-chat.png). Two visual languages in one column, and the counter says nothing the eye needs.
27. A raised speaker button under every reply `app.css:832` (2-chat.png), louder than the reply meta.
28. Three navigation columns while Settings is open: the rail, the Chats list (still showing) and a 150 px Settings nav `settings/settings.css:1` (4-settings.png, 5-mods.png).
29. Provider rows: five equal buttons per row and a status sentence floating top right that repeats the meta line ("Not logged in to ChatGPT..." next to "not logged in", 4-settings.png).
30. Native disclosure triangles for Details and More `settings/Section.tsx:24-25`, and for Speech and Discord above the store (5-mods.png).
31. Mods: category labels cut off ("How the agent pic...", "Images, speech a...") because the column is too narrow (5-mods.png).
32. Schedule uses a repeat arrow for an icon, noted as a stand-in `Activity.tsx:11`.

### Copy

33. A question that lives in the status bar for good: "Get an alert when the AI needs you? Turn on / No thanks" `StatusBar.tsx:37`.
34. Placeholder with an ellipsis: "Search notes..." `MemoryPage.tsx:251`.

### Motion

35. Looping motion on things that only wait: badge float `app.css:509`, wiggle, orbit and sweep on cues `app.css:504-508`, `cv-bob` `canvas.css:64`. A live run may pulse once; float, wiggle and orbit are decoration.
36. Overshoot springs: `cubic-bezier(.3, 1.6, .5, 1)` `app.css:506`, `cv-pop` `canvas.css:60`.
37. Several easings: `--fast`/`--slow` `cubic-bezier(.2,.7,.2,1)` `app.css:10` plus `ease-out` and `ease-in-out` in keyframe rules.

Not found: purple gradients, glows, gradient text, emoji, glass, hype words, "New" badges, exclamation marks. The token system in `app.css:4-42` is sound and enforced by `test/tokens.test.ts`. Geist and Geist Mono are bundled (`app.css:1-2`).

## 2. How much to change

**Heavy, inside the existing brand.** The signs are not the usual AI tells; they are a missing system. Type, spacing, radii, emphasis and copy each break on every screen (items 1 to 31), so polish mode would leave most of the complaint in place. But the base is good: graphite neutrals, Geist, ink buttons, colour that means state, and a real logo. So the direction comes from the brand already there, the palette family stays, the layout and every feature stay. What changes is every size, gap, radius and emphasis, plus the logo, and a few per-screen layouts (Memory, Settings nav, chat turns).

## 3. Direction

- **Product.** A desktop harness where one person drives coding agents for hours: chats, playbooks, memory and mods, with every run priced and every change undoable.
- **Character.** Steady, exact, a little warm.
- **World.** A tack room at night: dark worn wood, leather and brass under one lamp. The surfaces stay graphite; the world shows only as saddle tan, the colour of the rein.
- **Moments.** (1) The chat turn: the reply set like good prose, with the tool calls as a tight aligned ledger above it and the "Learned a rule" line under it. (2) Memory's "What Reins learned" ledger: each lesson with the words that taught it, the rule it became and Undo.
- **Signature.** The rein: a 2 px saddle-tan line marks what Reins is holding, and only that. The selected view in the rail, the context meter in the status bar, a learned rule in the chat. The horse mark in the rail is the same rein colour.

## 4. Tokens

All values exact. Names on the left are new; the right column says which `app.css` variable it replaces, so the build is a token swap plus per-screen fixes.

### Type

Family: keep `--font: Geist, ...` and `--mono: "Geist Mono", ...` (bundled). Weights 400 and 500 only. 600 is not used; 700 goes everywhere.

| Token | Size / line | Weight | Use |
| --- | --- | --- | --- |
| `--fs-meta` | 12 / 16 | 400, mono for figures | status bar, times, counts, costs, keycaps, rail labels |
| `--fs-sm` | 13 / 20 | 400 | help lines, meta under titles, captions, code in prose |
| `--fs-ui` | 14 / 20 | 400, 500 for names and selected | body of the UI: rows, buttons, inputs, menus |
| `--fs-read` | 15 / 24 | 400 | chat messages and replies, note text |
| `--fs-title` | 20 / 28 | 500 | one page title per screen |

Section headings use `--fs-read` at 500. Letter spacing 0 everywhere. Numbers `tabular-nums`. Costs: `$0.042` style, three decimals under a dollar, two above (`$1.86`). Today's total and a chat's cost use the same format.

Mapping: 10, 10.5, 11, 11.5, 12, 12.5 → 12. 13, 13.5 → 13. 14, 14.5 → 14. 15, 16 → 15. 18, 20, 22 → 20. `code, pre, kbd` 12.5 → 13 in prose, 12 in meta.

### Spacing (4 px grid)

| Token | px | Where |
| --- | --- | --- |
| `--s1` | 4 | gap between rail buttons and list rows, icon to label inside a small control |
| `--s2` | 8 | icon to label in rows, gap between buttons, row side padding, rail inset |
| `--s3` | 12 | side panel side padding, padding inside compact cards (learn line, tool box), gap inside a section |
| `--s4` | 16 | card padding, gap from a section title to its content, composer padding |
| `--s5` | 24 | page edges of the content area, gap between chat turns |
| `--s6` | 32 | gap between page sections, top of the chat log |
| `--s7` | 48 | empty states and the start screen |

Fixed sizes: `--row` 32 (rail sub rows, side rows, menu items, category rows), `--ctl` 32 (buttons, inputs, selects), `--ctl-sm` 28 (buttons inside dense rows), rail button 56 x 48, `--h-title` 48 (was 46), `--h-status` 28 (was 24), `--w-bar` 64 (was 52), `--w-side` 256 (was 244). Chat column 720 wide, centred in the main area. Content pages: 880 max, left aligned at the 32 px page edge.

### Neutrals

| Role | Token | Dark | Light | Replaces |
| --- | --- | --- | --- | --- |
| Deepest: rail, status bar, window | `--bg` | #0f0f11 (the logo tile) | #ececee | `--bg` |
| Side panel | `--side` | #131315 | #f6f6f7 | `--side` |
| Main | `--main` | #161618 | #ffffff | `--main` |
| Inputs, wells | `--sunk` | #121214 | #f6f6f7 | `--sunk`, `--logbg` |
| Raised: user turn, cards, secondary button | `--raised` | #1c1c1f | #f4f4f5 | `--raised` |
| Menus, popovers | `--pop` | #232326 | #ffffff | `--pop` |
| Hover | `--hover` | rgba(236,236,239,.04) | rgba(24,24,27,.04) | `--hover` |
| Selected | `--sel` | rgba(236,236,239,.07) | rgba(24,24,27,.06) | `--sel` |
| Hairline | `--line` | rgba(236,236,239,.08) | rgba(24,24,27,.08) | `--line` |
| Strong hairline (inputs, buttons) | `--line2` | rgba(236,236,239,.14) | rgba(24,24,27,.14) | `--line2` |

### Text roles (three)

| Role | Token | Dark | Light | Replaces |
| --- | --- | --- | --- | --- |
| Primary | `--t1` | #ececef | #18181b | `--t1`, `--t1p` (delete `--t1p`) |
| Secondary | `--t2` | #a6a6ad | #55555d | `--t2` |
| Muted (meta only) | `--t3` | #85858c (5.0:1 on main) | #6e6e76 (4.9:1 on white) | `--t3` |

Buttons stay ink: `--ink` #ececef / #18181b with `--on-ink` #141416 / #fafafa. One ink button per screen at most.

### Accent: the rein

| Token | Dark | Light | Notes |
| --- | --- | --- | --- |
| `--accent` | #d39a5a | #b87a35 | marks and lines only |
| `--accent-text` | #d39a5a | #8a5a22 | when the accent is text (6.1:1 on white) |
| `--logo-head` | #ececef | #18181b | the horse head; the rein is `--accent` |

`--brand` becomes `--accent` (keep `--brand` as an alias for the logo so the test name still reads). Allowed places, and nowhere else: the horse mark, the 2 px rein bar on the selected rail view, the context meter fill, the left rule of a "Learned" line, the focus ring. Not on buttons, headings, links or badges. `test/tokens.test.ts:64` ("brand is for the logo only") changes to this list.

State colours stay as dots and words, never fills or outlines: `--run` #5fbf8a / #177a48, `--need` #e0a650 / #8f5d06, `--bad` #e5655d / #c23a31. Red text only for an error and inside a confirm step. Block kind colours (`--soft` ... `--mine`) stay for the playbook canvas and are banned from headings and lists (`--mem` off `.mset h3` and `.memp-kind`).

### Lines, radii, focus, depth

- Hairlines: 1 px `--line`; inputs and buttons `--line2`. No coloured borders.
- Radii: `--r-key` 4 (keycaps, tags), `--r-ctl` 8 (buttons, inputs, rows, rail buttons), `--r-card` 12 (cards, user turn, composer, popovers), `--r-panel` 16 (dialogs, the window). Inner = outer minus padding, never below 4. Replaces `--r1` 6 → 8, `--r2` 9 → 8, `--r3` 12 → 12, raw `5px` and `3px` → tokens.
- Focus: `outline: 2px solid color-mix(in srgb, var(--accent) 80%, transparent); outline-offset: 2px` on `:focus-visible`. Replaces the `--t2` ring `app.css:51`.
- Depth: dark uses surface steps and hairlines; `--hi` stays as the top highlight on the selected segment. Popovers keep `--pop-shadow`. Light: `0 1px 2px rgba(0,0,0,.05)` for small, `0 8px 24px rgba(0,0,0,.08)` for menus.

### Motion

- One easing: `--ease: cubic-bezier(.22, 1, .36, 1)`.
- Two durations: `--fast: 140ms` (hover, press, toggles), `--slow: 240ms` (menus, panels, rows that enter). `--fast`/`--slow` keep their names and now hold the duration only; rules write `var(--fast) var(--ease)`.
- Live states may pulse (the running dot). Float, wiggle, orbit, bob and overshoot go.

## 5. Build order

Each item is one builder task. Each starts with the token swap already merged.

1. **Tokens.** New values and names in `app.css:4-42`, delete `--t1p`, add type, spacing, radius and motion tokens, update `test/tokens.test.ts` (accent places, new names). Global rules `app.css:44-66`: body 14/20, buttons 32 tall `0 12px` radius 8 weight 500, `.primary` 500, `button.danger` becomes red text with no border and only inside confirm steps, inputs 32 tall, focus ring.
2. **Shell and rail.** `Activity.tsx`: the horse SVG (head `--logo-head`, rein `--accent`) replaces the "R"; rail 64 wide, buttons 56 x 48, labels 12 px from CSS not inline, rein bar on the selected view, a clock icon for Schedule (`icons.tsx`). `.sidehead`, `.item`, `.group header` to 48 / 32 / 32 rows, side padding 12. Title bar 48, crumb 14 at 500. Status bar 28: state, context meter with the rein fill, chat cost, today's cost, bell, model in mono; the notify offer moves to a one-time line above the composer.
3. **Chat.** One column 720 wide. User turn: raised card, radius 12, `12px 16px`, left aligned, 15/24. Reply: plain 15/24 under the turn's tool ledger, meta after it in 12 mono (`model · time · cost`), speaker as a 28 px ghost icon in that meta line. Drop the "Reply N" counter and bullet (`feed.ts:174`). Tool rows: 28 tall, icon, verb, mono argument, right-aligned time. `LearnLine.tsx`: rein rule, 13 px words, ghost Undo. Composer: radius 12, padding 16, 32 px controls.
4. **Memory.** `memory-page.css:10` drops `min-height: 40vh`; every gate state is one compact row with its action (Settings). "What Reins learned" becomes one card of ledger rows (time, what, why, Undo) instead of a card per entry; drop the "sections above" line. Learning settings as a card under it. Kind label to `--t3`, selection bar to `--sel` without the blue.
5. **Settings.** The Settings nav moves into the side panel while Settings is open (Close in its header); `.mset h3` loses `--mem` and becomes the 20 px page title plus 15 px section titles; `.hint` loses its padding (gaps come from the section). Providers: one card, a row per provider, status as dot and words on the right, the one fitting primary action (Log in or Test), everything else (Set key, Clear key, Remove) in a "More" menu; Remove asks before it acts. Details and More become chevron rows.
6. **Mods.** Speech and Discord as chevron rows with a state word. Store: one card, segment and search in its head, category column 232 wide (no truncation), counts in mono `--t3`, sentence case section heads, status as dot and words, switches for on and off. Remove in the card's menu like providers.
7. **Agents.** One left edge at 32; the numbers in `--t1` at 20/28 500 with the state dot before the label instead of coloured digits; the run list as 48 px rows.
8. **Schedule.** Same page frame as Memory (title, line, one card of rows); times in mono.
9. **Playbook.** Canvas keeps the kind colours; remove float, wiggle, orbit, bob and the overshoot; uppercase `.divider` to sentence case; kind headings 15/24 500.
10. **Dialogs and menus.** Radius 16 for dialogs, 12 for popovers, 32 px menu rows, `.dd-group` sentence case, destructive items red text at the bottom after a separator, confirm buttons ink except the final "Remove X" which is red text on a raised button.
11. **Start screen and empty states.** `FrontDoor.tsx`: title 20/28 without the period, three proof lines 14/20 `--t2`, one ink button, the path row 32 tall; the horse mark above the title at 40 px.

## 6. Owner choices most likely to change

1. Settings nav in the side panel (replacing the Chats list while Settings is open) instead of a third column.
2. The user's turn as a left-aligned raised card, not a right-aligned bubble.
3. Saddle tan limited to the logo and the rein line; buttons stay ink.
