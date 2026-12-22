Lead note from T5: the detail of a built-in mod still shows its old Remove or Add button next to the switch (`Providers.tsx`). Show one of the two, the switch.
Seen by the lead on the shots of Schedule, Mods and Inbox (docs/plan/w53-shots/t5):
- Schedule: "every 168 hours, next 2026-12-29 18:49" reads like a machine. Say "Every week, next Tue 18:49"; "Every day, next tomorrow 18:49"; only odd numbers of hours stay as hours. A date over a week away shows day and month. Do it in one function that the list, the detail and the Inbox share.
- Sidebar: the grey mark of the chosen place ends 25 px before the right edge, because of the theme button's column. It should be as wide as the search box; only the Settings row leaves room for the button.
- Status bar at 760 px high: the Park button touches the bottom edge of the window. Every button there fits inside the bar.
- Sidebar: "Scheduled (1)" sits closer to the chat above it than the chats to each other. Same rhythm.
- Mods, Installed: the list starts with "Messages", "Chat completions" and "Responses", which no person knows. Things a person logs in to or added come first; parts Reins cannot run without go last, under their own small title. Use the manifest's own fields, never a list of ids.
- `look-shots`: "Edit" is on the job's page now, and the mods detail opens from a row; fix both steps.
