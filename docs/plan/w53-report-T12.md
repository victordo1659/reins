# W53 T12 report: sweep

## What changed

Unused code and CSS deleted:
- `.pagehead` and the old background chip styles (`app.css`).
- Old memory draft and title styles, the first-run styles, `.sgroup` parts, the playbook error and warning marks, `.mset-head`.
- `pointPatch` (`api.ts`), `BUDGET_OVER` (`panelEdit.ts`), `WorkflowPanel` and `Always` (`BlockPanel.tsx`), the `when` export (`SchedulePage.tsx`).

Lead notes:
- Built-in mod detail shows the switch, not Remove or Add (`ModsPage.tsx`, `ModStore.tsx`, `Providers.tsx`).
- One function, `whenWords` (`elapsed.ts`), gives the date words to the Schedule list, the job page and the Inbox. Schedule reads "Every week, next Tue 18:49".
- Sidebar: the chosen mark is as wide as the search box, and "Scheduled" keeps the rhythm of the chats.
- Status bar buttons fit inside the bar.
- Mods, Installed: things a person logs in to or added come first, parts Reins cannot run without come last under "Needed by Reins". It reads the manifest's fields, no ids.
- Agents: one right-aligned cost column, no cost when it is 0, and a normal small button that says Stop.
- Costs: "<$0.001" or nothing, on the turn head, the fold line, Agents, Inbox, Running and Schedule.
- Memory off has a Settings button. Settings > Memory has both choices in cards, with no "Off" word.
- "Suggested playbook: upload-retry."
- `look-shots`: the job page has Edit, the mods detail opens from a row, `chat-waiting` opens the chat that asks.

Found while running the tests, and fixed:
- The narrow and the hidden sidebar were 8 px wide. The run strip's `.strip` width in `chips.css` also hit `.side.strip`. The rule is now `section.strip`. `sidebar.browser` saw it (expected 56, got 8).

After set: `docs/plan/w53-shots/after/`, 84 files, no step missed, no canvas block cut, no page errors.

## Tests

New:

| File | Tests | Seen failing first |
|---|---|---|
| `app/w53-sweep` | 5 | yes, 5 of 5 |
| `server/w53-sweep.browser` | 1 | yes, 10 soft failures before the CSS and page fixes |
| `server/clicks.browser` (five jobs) | 1 | no, it passed on its first run |

Seen failing before the code change: `w5Settings` 1, `running-rows` 4, `inbox-rows` 1, `schedule-page` 3.

Changed app tests, all pass: `feed-groups` 16, `feed` 50, `inbox-rows` 6, `running-rows` 13, `schedule-page` 26, `w5Settings` 25.

All 79 app test files passed one by one. That run was before the last rename of one parameter in `elapsed.ts`. After it, the files above, the new unit test and both typechecks pass.

Browser tests, all pass on the last run of each: `agents`, `p29c`, `running`, `parallel-plain`, `models-words`, `background-chip` (4), `memory-page`, `memory-settings`, `growth-chat`, `palette`, `sidebar`, `chat-look`, `composer-look`, `w53-sweep`, `clicks`, `settings`, `providers`, `usage` (2), `canvas` (2), `list-menus-agents`, `list-menus-schedule`, `list-menus-playbooks`, `mods-page` (4), `mcp`, `firstrun`, `front-door` (4), `schedule-runs`, `inbox` (2).

The full browser suite was not run. Those from `mods-page` to `inbox` ran before the `chips.css` fix.

`tsc` for the root and `packages/app`: clean. `eslint` on the changed files: clean.

## For the lead: `no-kind-branch.allow.json`

`no-kind-branch` fails until these are applied. `allow.json` is not edited.

Add:
```
playbook in packages/app/src/RunStrip.tsx: helper: undefined, playbook: undefined,   // the run line above has the one Stop
```

Remove:
```
playbook in packages/app/src/RunStrip.tsx: playbook: showStop(run, sess) ? () => { void stopSession(sess, say); } : undefined,
stop in packages/app/src/AgentBoard.tsx: {r.actions.includes('halt') &&<button className="rlbtn stop" aria-label="Stop" title="Stop" disabled={busy} onClick={onStop}><Icon name="stop" /></button>}
```

The two `RunStrip.tsx` lines come from an earlier lead commit. The `AgentBoard.tsx` line is from this task.

## Done differently or not done

- Hermes images: not looked at, reading `E:/bench/w53` was refused.
- **Background row named by its command: not done.** A shell job has no description, because the shell tool takes none. Adding one changes what the model is told, so that is the lead's call.
- Step lines, the agent panel and parallel groups still show costs with 2 or 4 decimals.
- Mods: broken and unknown-kind mods count as the person's own, so they now come first. `mods-page.browser` follows.
- Settings > Memory: two cards in the same style, not one merged card.
- "Suggested playbook" is a change in the app only. The server's text is the same.
- Keyboard, reduced motion and both themes: checked by a Tab walk over Inbox, Agents, Schedule, Memory, Mods and Settings. The Playbook view, detail pages, the first-run screen and the chat were not walked.
- `usage-c0` to `usage-c6` stay: the class names are built from a string.
- `w3-shots.real.test.ts` was edited to match and not run.
- The three new test files are LF in the working copy. The rest is CRLF. Git stores both as LF.
- `w53-plan-brief.md` and `w53-review-brief.md` show as changed. This task did not edit them.
- Nothing is committed. `docs/plan/w50-shots` was put back.
- `.gitignore` covers `docs/`, so this report and `w53-shots/after` need `git add -f`.
