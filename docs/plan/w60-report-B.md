# W60 task B: guidance said twice (cuts 2, 3, 4)

## What changed

- `mods/guidance-claude-code/30-parallel.md`: the plan's new text.
- `mods/guidance-claude-code/40-save.md`: the plan's new text, except that "Save a playbook (steps in plain Markdown)" keeps those words (lead fix B2).
- `mods/guidance-claude-code/50-memory.md`: the plan's new text.
- `server/agent-tools.ts`: `reins_helpers` now says "runs no commands" and "(build files, module lists)". `reins_parallel` now says "Do not ask the user in the chat first; Reins asks when it needs to."

## Sizes

The three guidance files joined: 3,464 characters before, 2,689 after.

| Cut | File, before and after (chars) | Saved (chars / 4) |
|---|---|---|
| 2 | 30-parallel: 1,125 to 718 | 102, less 12 added to `reins_helpers` = 90 |
| 3 | 50-memory: 1,162 to 945 | 54 |
| 4 | 40-save: 693 to 542 | 38 (the plan said 44; "steps in plain Markdown" stays) |

Total saved: 182. `reins_parallel` also grows by 68 characters (17), but it is only read when the tool is loaded.

## Phrases that went (characters)

| Cut | Phrase | Chars |
|---|---|---|
| 2 | ": give each part to a helper and they run at once" | 49 |
| 2 | "A helper without `files` only reads (Read, Grep, Glob) and runs no commands." | 77 |
| 2 | "Shared files (build files, module lists) are yours: change them after the helpers return." | 90 |
| 2 | "Do not ask the user in the chat first; Reins asks them for you when it needs to." | 81 |
| 2 | ", then call it with `files` per task, like `toml/**`" | 52 |
| 2 | "When it starts, tell the user in one line and end your turn." | 61 |
| 3 | "(a few lines in all)" | 21 |
| 3 | "Save once per turn: " | 20 |
| 3 | ", not one call per rule" | 23 |
| 3 | "Use target user for who the user is ... this project's conventions and commands." | 136 |
| 3 | ", not as a story of the chat" | 28 |
| 4 | "(action create, or file for a script or note)" | 46 |
| 4 | "action playbook, " | 17 |
| 4 | ", your scripts in files" | 23 |
| 4 | "; it then shows on the Playbooks page" | 37 |
| 4 | "Never put a key in a skill." | 28 |

The counts include the space before a phrase where there is one. Cut 3 also adds " or command" (11).

## Tests

Seen failing first:

- `agent-tools-pure`, new test "the helper and parallel tools say what the guidance no longer says": failed on "runs no commands".
- `guidance`, "loads and says the rules in plain words": failed on "Do not ask the user in the chat", which it now looks for in `reins_parallel`.
- `guidance`, new test "says nothing twice: at most 2,700 characters": failed with 3,464.

Final runs, all passing:

| File | Tests |
|---|---|
| agent-tools-pure | 42 |
| guidance | 19 |
| agent-tools | 24 |
| finder | 67 |
| session-loader | 43 |
| session-helpers | 12 |
| session-roles | 20 |
| no-emdash | 1 |
| prompt-size | 3 |
| core no-kind-branch | 30 (15 in each of its two projects) |

Both typechecks pass, and eslint passes on the four changed `.ts` files.

Test edits:

- `guidance.test.ts`: the two old checks now look at the tool descriptions. The size check is a test of its own, so that it could be seen failing.
- `agent-tools.test.ts`: the line that expected "Do not ask the user in the chat" in the guidance now expects "before you change any file" (lead fix B1).

## Done differently or not done

- No lines are needed in `no-kind-branch.allow.json`.
- No build and no browser tests: the task names none.
- Nothing is committed.
