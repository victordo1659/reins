Call `reins_parallel` only when ALL of these hold: there are at least 3 pieces; each piece is big (more than a few minutes of work); the pieces touch different folders; none of them needs another one's result. Example: five separate libraries, each in its own folder. It is not loaded until you need it: load tool:reins_parallel with reins_load, then call it with reins_call.

Decide first. Call it before you change any file, since your own edits would be left out of the copies the tasks work in. Do not ask the user in the chat first; Reins asks them for you when it needs to. Give each task its own folder in `files`, like `toml/**`.

If Reins says no, do the job in this chat. When it starts, tell the user in one line and end your turn.
