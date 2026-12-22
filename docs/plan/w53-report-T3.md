# W53 T3: Agents

Built in the `w53/T3` worktree. Nothing is committed.

## For the lead

1. **Kind guard is red until the list changes** (`packages/core/test/no-kind-branch.allow.json`, not edited by me). All for `packages/app/src/AgentBoard.tsx`, word `done`.

   Remove (stale):
   - `"{runs.length > 0 && <section className=\"group\"><header><span>Parallel runs</span></header>{runs.map((r) => { const own = top.filter((t) => t.runGroup === r.id); return item({ group: r.id }, `${r.title} · ${own.filter((t) => t.word === 'done').length} of ${own.length} done`); })}</section>}"`

   Add:
   - `"options={[{ value: '', label: 'All runs' }, ...runs.map((r) => { const own = top.filter((t) => t.runGroup === r.id); return { value: r.id, label: `${r.title} · ${own.filter((t) => t.word === 'done').length} of ${own.length} done`, short: r.title }; })]} />}"`

2. **A bug from before this task, fixed here:** `chat.css:230` has `.acts { opacity: 0 }` for message buttons, and the Agents rows use the same class. Allow, Deny, Stop and Changes on a row were invisible (`.msg:hover` never matches there). Playwright clicks invisible things, so no test saw it. Fixed in `agents.css`; `chat.css` belongs to T9, which may want to narrow that selector to `.msg .acts`.
3. **`.pagehead` in `app.css` is now unused.** `app.css` is not mine; T12 can delete it.
4. **One line outside my files:** `front-door.browser.test.ts` (T8's) waited for the old Agents side list. It now waits for the Agents page.
5. **Screenshots not seen:** reading `E:\bench\w53\hermes-*.png` was refused by permissions.

## What changed

- **No side list** (`AgentsSide` is deleted). The page is built on `Page wide` and `PageHeader`; the detail panel sits beside it.
- **Filters:** the number tiles All agents, Needs you, Running and Done are buttons with `aria-pressed`. "Done today" and "Spent today" stay as plain numbers. Parallel runs and projects are two dropdowns. One filter at a time, the last pick wins.
- **Tile numbers** count agents, not their helpers, as the old side list did. "Needs you" was the number of open questions on the old tile; it is now the number of agents that wait.
- **Forget run** is a button that shows when a run is picked, and asks first with the browser's confirm box, like Stop all and Merge beside it. The right-click menu on the side list is gone with the list.
- **Narrow page** (small window, or the panel open): a row's line and cost go under its name, so nothing is cut off sideways at 1100x760.
- **Quick answers** already used `quickFor` (T1b).
- **Empty words** use the shared `Empty` part.
- `AgentPanel.tsx` and `agents.ts` did not need a change.

## Tests

One file at a time. Browser tests after `npm run build`, headless.

| File | Result | Seen failing first |
|---|---|---|
| `app/test/agents.test.ts` | 26 pass | 2 new cases |
| `agents.browser` | 1 pass | the tiles, on the old page; the invisible row buttons, before the CSS fix |
| `list-menus-agents.browser` | 1 pass | yes (no dropdown) |
| `parallel-plain.browser` | 1 pass | yes (no dropdown) |
| `models-words.browser` | 1 pass | unchanged |
| `front-door.browser` | 3 pass | not run against the old page |
| `background-chip.browser` | 4 pass | unchanged |
| `sidebar.browser` | 1 pass | unchanged |
| `tokens.test` | 54 pass | unchanged |
| `plainWords.test` | 15 pass | unchanged |
| `parts.test` | 11 pass | unchanged |
| `no-kind-branch.test` | fails | only the lines in "For the lead" 1 |

`tsc --noEmit` for the root and `packages/app`, and `eslint` on the changed files: pass.

The unit and browser checks cover the three "fail first" points of the plan. The 1100x760 check is in `agents.browser`, with and without the panel.

## Not done

- Light theme and 1920x1080 were not looked at by eye. I looked at dark at 1100x760 only.
- The two `docs/plan/*-brief.md` files were already changed before this task; I did not touch them.
