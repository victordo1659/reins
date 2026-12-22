# W53 plan brief: "Clean and big" (the Reins app gets the new Hermes look and layout)

Write docs/plan/w53-plan.md in this worktree (E:/coding/reins-wt-w53, branch feat/w53-look, from main 37801aa). Plan only, no code changes.

## What the owner said (2026-12-22, verbatim parts)
- "Hermes agent got a massive update on the UIs ... look very cool to me ... I think we need to learn from them from the UI to the layout to the features to put on screen like the routines."
- "the UIs and stuff is rounded like really big. The texts are big, easy to see and layout very nicely ... really clean ... they are bordered, the text is big ... and small ... they lay out really cleanly, not too much at the same time."

## Look at these first (open the images)
E:/bench/w53/hermes-*.png are the owner's screenshots of the new Hermes desktop: Agents, Routines, one routine's page, Market beside a chat, Settings.

What they share:
- one left sidebar with icon plus word rows (main places on top; notifications, update and settings at the bottom), instead of an icon-only bar
- the page sits in one big rounded frame with a thin border
- each page: a very large title, one plain grey sentence under it, the page's actions at the right of the title
- content in one centred column, grouped into large rounded cards; a section name with a count on the right
- each row: a strong label, a small grey line under it, a chevron; the row opens a detail page with a breadcrumb
- the routine page: instruction on the left, facts on the right (Frequency, Last ran, Next run, Send results to), a run history table below
- chat: the owner's messages in a rounded bubble on the right, "Worked for 1m 2s" above the answer, a compact text box
- few things on screen at a time

## Hermes source, read-only reference (never write there)
C:/Users/Admin/AppData/Local/hermes/hermes-agent/apps/desktop: DESIGN.md (line 614 on: "Portal design language", tokens, page header, Routines), src/app/redesign/{page-header.tsx,page-section.css,tokens/*.css}, src/app/routines/, src/app/inbox/, src/app/library/.
Learn sizes, structure and behaviour. Do not copy its brand: not the name, logo, artwork, its blue, or its Oswald title font. Reins keeps its own name, horse, colours and Geist font. Write our own code.

## Reins today
packages/app/src: App.tsx (shell, sides), Activity.tsx (icon bar), Rail.tsx, tokens.css, SchedulePage.tsx, RunningPage.tsx, ModStore.tsx, MemoryPage.tsx, AgentBoard.tsx, FrontDoor.tsx, settings/, Chat.tsx, FeedView.tsx, Composer.tsx, rows/.
Also read E:/bench/w51-notes.md: small UI items S1 to S8 belong in this milestone where they fit (scroll to bottom by hand; short row words; owner's messages on the right; compact text box; reasoning streams then folds; reads and searches fold into one "Worked" row; a turn's work folds once the answer starts; a "running in this chat" strip).

## Deliver, in this order of value
1. Shared base: tokens (bigger type steps, bigger radii, frame, page column) and ONE set of shared parts: page header, section with count, card, row, breadcrumb. Every page uses these; no per-page copies.
2. The shell: labelled sidebar plus framed page. Say where the chat list goes, and what happens at narrow widths and with split panes.
3. Pages moved onto the parts: Schedule (with a detail page and run history per job), Running, Mods, Memory, Settings (grouped cards with one line each, a search box), Agents, front door.
4. Chat: the S items above.
5. An Inbox page: what needs the owner, and results of finished or failed scheduled and background runs. First check what data the server already has; plan the smallest version that uses it. Leave out anything with no data behind it (accounts, a library, a market with prices).

## Rules
- Every feature stays a mod where it is one now; no mod name outside its folder; no list or switch over kinds (guard: packages/core/test/no-kind-branch.test.ts).
- Keep every current feature reachable; add a table "where it is today / where it goes".
- Keep: Ctrl+T, Ctrl+Tab, Ctrl+1..9, split panes, drag, light and dark themes, keyboard focus, reduced motion. Text contrast at least 4.5 to 1.
- Words: "chat" not "session", "Mods" not "Marketplace", plain short words, no em dashes.
- No new dependencies. Delete the CSS each step replaces.
- Tests: headless Playwright only. Never open a real window, never run the desktop smoke. Name the existing browser tests each task will break and must update.
- Screenshots before and after, dark and light, at 1920x1080 and 1100x760, for every page touched.
- Split into tasks that builders can run in parallel with no shared files, after one base task. Give each task: files, exact changes, tests that fail first, done check. Say which waves run together.
- List open choices with your pick; do not stop to ask.


---

# Added 2026-12-22, later (this part wins where it differs)

## Owner, verbatim
- "take note of all the small details. we do not want to just copy them to be a copycat but to make it actually better. I'm still seeing that their app is pretty hard to use too, especially the many tabs and confusing stuff and settings."
- About usage: "the usage of models and stuff in 7 days, 30 days, 90 days so we can see how much tokens and usage with graphs."

## What the lead saw in the live Hermes app (images in E:/bench/w53)
hermes-6-chats.png, hermes-7-inbox.png, hermes-8-connections.png.

Good, learn from it:
- one page shape everywhere; the title, one sentence, actions, then cards
- a clear chat list: chat name, small source icon, age on the right, a "Working" state
- empty pages say why they are empty and give one button to the place that fills them
- a settings row says in plain words what is behind it
- a "Back" button and a breadcrumb on detail pages

Hard to use, do better:
1. Look-alike places. "Inbox" (results of routines) and "Notifications" (alerts) are two entries. "Connections", "Hermes Market" and an agent's own tools overlap. Reins: ONE place for each question a person has. One Inbox for "needs you" and "finished". One Mods page for everything that can be added.
2. Settings live in two places: 13 rows for the app plus separate settings for each agent, with a banner to explain it. Many rows open sub-pages with more tabs. Reins: one Settings page. At most one level below it. If a setting differs for one chat, show it in that chat.
3. Too many tabs in one strip: page tabs, chat tabs, pane controls and window buttons share a row, chat names are cut to about 20 letters, and opening Inbox or Connections puts the page beside a chat with no words about it. Reins: a page takes the whole frame, a chat split happens only when the owner asks.
4. The chat list is buried: machine, then agent card, then project, then chat. 16 test agents push it far down. Reins: folder, then chats, newest first, nothing above it but New chat and search.
5. Icon-only buttons with no words (double tick, funnel, arrow to a bar). Reins: a word next to each icon where there is room; else a tooltip and an accessible name.
6. The Usage page showed a spinner for 30 s, then a raw error above totals of 0 (hermes-9-usage-failed.png). Reins pages show their frame and last known numbers at once.
7. Status bar words like "Off" say nothing by themselves. Say what is off.

## A test for the design
Write the 12 most common jobs (start a chat in a folder, find an old chat, see what needs me, stop everything, see why a scheduled run failed, run it again, change the model, add a mod, turn a mod off, see this week's usage, change a rule, park). For each: clicks today, clicks in Hermes if known, clicks in the new design. The new design must need no more clicks than today for any of them and at most 3 for each. Put the table in the plan.
Top sidebar entries: at most 7. Every page: one main action. No page with two rows of tabs.

## Usage page
W55 is building it at the same time (data, server route and the page body). In W53 only leave its place: a Usage entry in Settings or the sidebar, your pick, using the shared page parts. Name the exact shared parts and their props early in the plan, so W55 can use them.
