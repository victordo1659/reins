Lead note from T5: the detail of a built-in mod still shows its old Remove or Add button next to the switch (`Providers.tsx`). Show one of the two, the switch.
Seen by the lead on the shots of Schedule, Mods and Inbox (docs/plan/w53-shots/t5):
- Schedule: "every 168 hours, next 2026-12-29 18:49" reads like a machine. Say "Every week, next Tue 18:49"; "Every day, next tomorrow 18:49"; only odd numbers of hours stay as hours. A date over a week away shows day and month. Do it in one function that the list, the detail and the Inbox share.
- Sidebar: the grey mark of the chosen place ends 25 px before the right edge, because of the theme button's column. It should be as wide as the search box; only the Settings row leaves room for the button.
- Status bar at 760 px high: the Park button touches the bottom edge of the window. Every button there fits inside the bar.
- Sidebar: "Scheduled (1)" sits closer to the chat above it than the chats to each other. Same rhythm.
- Mods, Installed: the list starts with "Messages", "Chat completions" and "Responses", which no person knows. Things a person logs in to or added come first; parts Reins cannot run without go last, under their own small title. Use the manifest's own fields, never a list of ids.
- `look-shots`: "Edit" is on the job's page now, and the mods detail opens from a row; fix both steps.
Seen by the lead on the shots of Agents, Memory and Settings > Memory (docs/plan/w53-shots/t7):
- Agents: the cost sits at a different x on each kind of row (with buttons, without, helper). One column, right aligned. "$0.0000" and "$0.0001" become "<$0.001", or nothing when the cost is 0, with the money function the rest of the app uses.
- Agents: the Stop button of a background row is a faint 6 px red ring. Make it a normal small button that reads as Stop.
- Agents: a background row is named by its raw command. Show the job's own description when it has one, and the command as the small line.
- Memory: "Memory is off for this server." is a dead end. Add a button that opens Settings > Memory.
- Settings > Memory: "Remember and recall for me" lies loose while Learning is in a card, and its "Off" is at the far edge. Same card for both, and no second word for the state of a checkbox.
- `.pagehead` in `app.css` is unused: delete it.
Seen by the lead on the shots of the chat (docs/plan/w53-shots/t10):
- The small head line of a turn shows "$0.0000", and the fold line "$0.0001". Same money function as everywhere: "<$0.001", and nothing for 0.
- "Suggested: playbook:upload-retry." shows an inside name. Say "Suggested playbook: upload-retry".
- The `chat-waiting` step of `look-shots` shows a chat that waits for nothing ("Publish the package"). Open the chat that has the question.
- The old background chip styles in `app.css` are unused since T10: delete them.
- Do not commit or keep changed files in docs/plan/w50-shots (some browser tests rewrite them): put back only those files with `git checkout HEAD -- docs/plan/w50-shots`, which is allowed here.
