# Reins "daily driver" roadmap (W42 to W49)

Inputs:
- the owner's list and shortcuts (`docs/plan/w42-plan-brief.md`);
- the traced Roles bug;
- the UX audit `E:/bench/w42-audit-out/final.txt` (24 items, A1 to A24 below);
- the owner's answers to the six W42 choices (v3).

Base: feat/w41-look. It is merged to main before W42 starts.

Each milestone ships on its own and leaves the app better than before. They are ordered by daily pain. Tags:
- **[app]**: the app only;
- **[server]**: a server or mod change;
- **[electron]**: `desktop/main.mjs` (the Electron main process).

## Milestones

| # | Name | What it is | Needs |
| --- | --- | --- | --- |
| W42 | Everyday fixes | Roles, the send indicator, right-click menus with Delete, Close that archives, open-chat tabs and their keys, panels that collapse, unsent text kept per chat, Copy, Retry, Edit and resend, Esc to stop, a full command bar, errors shown, plain words, the Mods page in five groups | server (archive, delete, the roles list, a group per kind), app, an Electron key fix and smoke check |
| W43 | Fewer kinds | Really merge the internal mod kinds in the code, with a migration for existing mod files | server, core, app |
| W44 | Run center and Schedule | One "Running" view of everything with its time; why jobs wait; background history; take back control; Schedule with per-job auto-approve, the run's chat, run history, Run now feedback, and live watch and steer | server (the `scheduler` mod; one read-only `/api/running` roll-up), app |
| W45 | Split layout | Drag a chat tab to put two chats side by side or four in the corners; resizable panels | app |
| W46 | Find and open | Search inside chats; a file explorer that opens files in Reins; recent folders by New chat; Playbooks and Memory without an open chat | server (a route seam for mods, then the `chat-search` and `files` mods), app |
| W47 | Settings and limits | Limits and Web settings; per-chat spend cap and "inside the folder only" approval; settings regrouped; Check again and Check my setup; a skills manager; memory notes that can be removed | server (the doctor as a route), app |
| W48 | Usage and time | Spend per day and per folder; time worked against time waiting per chat | app (the routes exist) |
| W49 | Several windows | A tab or a split in its own window, several monitors, the app's own menu | electron, app |

Dependencies:
- Tabs (W42) come before the split layout (W45), and the split layout before several windows (W49). A window holds a layout of tabs.
- The Mods page groups (W42 T8) come before Fewer kinds (W43). The page already shows the user's five groups, and W43 makes the code match them, so the group table shrinks.
- Fewer kinds (W43) comes before the skills manager (W47), which then manages one Skills kind, not four.
- The run center (W44) comes before Schedule's live watch and steer, which reuses it: a scheduled run is one more row there, and "Watch" opens its chat as a tab.
- The right-click menu component (W42) comes before every later list: run center rows, files, search hits.
- The mod route seam (W46, first task) comes before the `files` and `chat-search` mods. Today only the scheduler kind can serve a route (`mods/types.ts:339`).

## Every item, one line each

### The owner's list
- No indicator right after Send → **W42 T2** [app].
  - W41 did not break it: a plain turn's knot opens only at its first `engine` or `say` row (`feed.ts:289,302`), and the run line shows only for playbook runs (`runState.ts:303`).
  - So nothing is drawn between Send and the first reply row.
  - `.runline .pulse` and its `ring` keyframes are intact (`chat.css:96-100`).
- No custom right-click menus, nothing can be deleted → **W42 T3** (server: archive, delete a chat), **T9** (the menu, chats, tabs), **T10** (server: delete a playbook, with a confirm naming it; menus for playbooks, schedule jobs, agents board, parallel runs) [server+app].
- Drag the layout: side by side, four corners → **W45** [app]; several monitors → **W49** [electron].
- Sidebar and other panels do not collapse → **W42 T4** [app].
- No file explorer, no way to open files in Reins → **W46** [server: `files` mod + app].
- Schedule: per-job auto-approve → **W44** [server: `scheduler` mod field `autoApprove` + app].
- Schedule: which chat a run lands in → **W44** [app; `runs[].sessionId` is served already].
- Schedule: watch and steer a run live → **W44** [app; reuses the run center and the chat tab].
- No central view of everything running with its time → **W44** [server: read-only `/api/running` roll-up + app].
- Mods split into internal kinds that mean nothing to the user:
  - the page shows five user groups (Models, Tools, Skills, Playbooks, Reins itself) with nothing hidden → **W42 T8** [server: a `group` on each kind + app];
  - the kinds are really merged in the code → **W43** [server+core+app].
- Settings > Roles shows no controls → **W42 T1** [server+app].

### The owner's shortcuts
- Ctrl+T new chat in the current chat's folder → **W42 T7** [app]. In the desktop app, Electron's default menu binds none of these keys, so the page gets them. T7 proves it with a smoke step in `desktop/main.mjs`.
- Ctrl+Tab / Ctrl+Shift+Tab next and previous open chat tab → **W42 T7** [app].
- Ctrl+1..9 a given open chat tab → **W42 T7** [app].
- The same in a plain browser, which keeps those keys for itself: Alt+T, Alt+] / Alt+[, Alt+1..9, matched on `e.code` → **W42 T7** [app].
- Ctrl+W no longer hides the window to the tray (Electron's hidden default menu binds it) → **W42 T7** [electron: one `before-input-event` handler].
- The app's own menu, so Ctrl+W closes a tab and Ctrl+R cannot reload the window → **W49** [electron].

### The Roles bug
- `GET /api/mods` rows carry no `manifest` for `roles` mods (`actions.ts:404` sends it for providers only), so `rolesFromRows` (`roles.tsx:16`) finds nothing. `BlockPanel.tsx:88` reads the same. → **W42 T1** [server+app].

### The audit
- A1 unsent text lost on switching chats → **W42 T6** [app].
- A2 no Copy anywhere → **W42 T5** [app].
- A3 no Retry on a failed turn, no Edit or Resend → **W42 T5** [app].
- A4 chat search reads titles only → **W46** [server: `chat-search` mod + app].
- A5 few keyboard shortcuts (Esc to stop, next and previous chat, focus the box, a list) → **W42 T5** (Esc), **T7** (tabs, Ctrl+L), **T11** (the list) [app].
- A6 the command bar cannot reach half the app → **W42 T11** [app].
- A7 no UI for scheduler limits, web search, the job queue → **W47** [app; the settings route exists].
- A8 jobs waiting with no reason shown → **W44** [app; `GET /api/jobs` has it].
- A9 no "Take back control" → **W44** [app; `POST /api/holds/:name/stop` exists].
- A10 Playbooks and Memory dead-end without a chat → **W46** [app].
- A11 Schedule shows only the last run → **W44** [app].
- A12 Run now gives no feedback → **W44** [app].
- A13 per-chat cap and fence approval are CLI only → **W47** [app; the route takes them].
- A14 background jobs lose output and history → **W44** [app].
- A15 swallowed errors:
  - Export and BgChip → **W42 T3**;
  - Schedule deliveries → **W42 T10**;
  - JobPrompt, command-bar playbooks and `readKinds` → **W42 T11**.
  All [app].
- A16 no Check again, no setup doctor → **W47** [server: doctor as a route + app].
- A17 no skills manager → **W47** [app; the Mods page's Skills group from W42 T8, and one Skills kind from W43, are the start].
- A18 no time view, no cost beyond today → **W48** [app].
- A19 some settings never say Saved → **W42 T12** [app].
- A20 settings grouped in odd places → **W47** [app].
- A21 internal words leak; session and chat; Mods and Marketplace (the owner chose "Mods" and "a mod") → **W42 T12** [app, plus two server strings]; `turn failed:` → **W42 T5**.
- A22 Close does not really close → **W42 T3** (server archive + title bar + Archived fold) [server+app].
- A23 uploads show no progress → **W42 T6** [app].
- A24 no way to change the default folder or open a recent one from Chats → **W46** [app].

### The audit's quick wins
All are covered by the lines above:
- swallowed errors: A15;
- Copy: A2;
- unsent text: A1;
- Esc and a new-chat key: A5 (the owner's Ctrl+T replaces the audit's Ctrl+N);
- command bar: A6;
- Take back control: A9 (W44);
- Check again: A16 (W47);
- Run now and past runs: A11 and A12 (W44);
- `useSaved`: A19;
- word sweep: A21;
- Retry: A3.

## Later milestones in a few lines each

**W43, Fewer kinds** (roadmap scope only; a plan comes later).
- **The merges:**
  - `condition` and `check` become one kind, **test**;
  - `card` becomes a **step that asks you**, a kind of step;
  - `block` becomes **step**;
  - `protocol` folds into **provider**: a provider carries its wire, or names a shared one;
  - `guidance`, `agent-style` and `vibe` fold into **skills**.
- **Where it lands:**
  - the kind registry (`server/src/mods/kinds.ts`) and the loader;
  - core's step, condition and card registries (`NODES`, `CONDS`, `CARDS`, which `actions.ts` reads as `BRINGS`);
  - the manifests' `provides` keys (`kinds`, `conditions`, `cards`);
  - the app's `canvasKinds`, `condKinds` and `checkKind`;
  - `PACK.md` and the mods README;
  - the tests that count kinds (`m3-fix-c-guide-examples.test.ts:576-588`);
  - the `no-kind-branch` guard, which builds its name lists from those `provides` keys.
- **Migration** for existing mod files:
  - the loader reads every old `kind` and `provides` key and maps it to the new one, so a user's folder and an old export keep loading;
  - `reins mods migrate` rewrites the files in place, with a backup and a summary, and leaves a file it cannot map untouched, saying why;
  - bundled mods are rewritten in the repo.
- **The Mods page**: W42's group table shrinks to the new kinds. The five groups stay.
- **Risks**: a saved playbook that names an old step or condition id must still load (ids stay; only the kind names change), and trust hashes of rewritten user mods must not silently drop (the migration re-trusts only files it wrote, as `writeRunning` does).

**W44, Run center and Schedule.**
- A "Running" side (rail item) lists every live thing with its elapsed time and cost: chat turns, playbook runs, parallel tasks, scheduled runs, background jobs, and holds.
- One read-only server roll-up, `GET /api/running`, joins `/api/state`, `/api/jobs`, `/api/background`, `/api/parallel` and `/api/cron` so the page polls once.
- Rows use the W42 menu: Open as tab, Stop, Take back control, Open log.
- In the `scheduler` mod:
  - `Job.autoApprove` (`jobs.ts:7`), applied where `run.ts` starts the chat;
  - the run list per job, with "Open the chat" ("chat deleted" when it was deleted);
  - Run now says "Started" with a link.
- "Watch" opens the run's chat as a tab, where the existing steer path (the card route) works.

**W45, Split layout.**
- Drag a tab onto the left, right, top or bottom half of the main area. The layout is a tree of at most four panes, kept in localStorage.
- Each pane is a `Chat` with its own tab strip.
- The side panel and the Playbook inspector get drag handles for width.
- App only.

**W46, Find and open.**
- First, a route seam for mods: a `route` capability (the scheduler's `api` generalised). The no-kind-branch guard stays green.
- Then the `chat-search` mod: `GET /api/search?q=` over stored logs, with hits in the command bar.
- Then the `files` mod: list and read under the chat's folder, using `confine` and the home guard as `server.ts:1862` does.
  - The app gets a Files side with a tree, and opens a file in the existing `FileViewer`.
- Also: a Recent folders menu by New chat, and Playbooks and Memory picking a recent folder when no chat is open.

**W47, Settings and limits.**
- New sections: Limits, Web, Voice, Integrations, Browser and computer, Parallel.
- A per-chat cap and "inside the folder only" approval in the composer's More.
- Check again (`POST /api/state/probe`), and Check my setup (the doctor as a route).
- A skills manager on the merged Skills kind, with "used by playbook".
- Memory notes get a remove route and a Delete in their menu.

**W48, Usage and time.**
- A Usage page: spend per day and per folder from the logs the app already has.
- Per chat, time worked against time waiting from `/api/sessions/:id/timings`.

**W49, Several windows.**
- `desktop/main.mjs` opens a second `BrowserWindow` on the same address with `#w=<layout>`. A tab dragged out of the window opens there.
- The app's own menu replaces Electron's default, so Ctrl+W can close a tab and Ctrl+R cannot drop unsent text.

## Cost

| Milestone | Builder sessions | Estimate |
| --- | --- | --- |
| W42 | 13 + review | $70 to $105 (see `w42-plan.md`) |
| W43 | about 8 (registry and loader, core registries, migration command, app kinds, pack rewrite, docs and guard, review) | $45 to $70 |
| W44 | about 8 | $40 to $60 |
| W45 | about 5 | $25 to $40 |
| W46 | about 7 | $35 to $55 |
| W47 | about 7 | $32 to $50 |
| W48 | about 3 | $12 to $20 |
| W49 | about 4 | $20 to $35 |
