# W30 H report: reins_helpers in every chat's tool list

## Changed
- `agent-tools.ts`: `reins_helpers` is in `FIXED_TOOLS`. The comments at :47 and :147 now name the loader, the memory tool and the sub-agent tool. Its description is cut from about 590 to 300 characters. It keeps 2 to 6 parts, this folder, `files` is the only files a helper may write, no `files` means read only, answers come back here, shared files are the model's.
- `30-parallel.md`: the first paragraph says to call `reins_helpers` (no load, no reins_call). Still one paragraph.
- `bench/programbench/spawns.py`: the code already counted a bare `reins_helpers` (its `label in names` test) and the wrapped form. Only the docstring changed.
- `session.ts` needed no change. A direct call goes `unwrap` (not an item, since it is in `offered`) then `agentApprove` then `agentCall` then `CALLS`. The card words come from `loopWords` by tool name (server.ts:454). Hooks see the bare name (`innerOf`). `itemOf` gives undefined, so it is never unloaded. `reins_call {id:'tool:reins_helpers'}` still works (the `offered` branch in `unwrap`).
- The counts line now says "3 Reins tools" (the loadable ones), since helpers left that list. `reins_find` no longer lists it, and `reins_load tool:reins_helpers` says "There is no item". Simplest and consistent.
- Tool order in the list follows the spec table: `reins_helpers`, then `reins_memory`, then the loader.

## Tests
- Updated: session-loader (tool lists, counts line twice, the helpers case rewritten), agent-tools-pure:256-257, guidance:160, session-helpers (the helper now calls directly).
- Also updated, not named in the task but broken by the new tool list: session-pins, session-skills, session-w17 (expected tool names, "3 Reins tools").
- Added: a fresh chat's tool list holds `reins_helpers`, a find does not list it, it is no item for `itemOf` (session-loader). A direct call asks its own card, "Run reins_helpers", never says reins_call, and reaches `callHelpers` (session-loader). The old wrapped call still runs (session-helpers). The guidance test also asserts the old "load tool:reins_helpers" words are gone.
- Red at HEAD's `agent-tools.ts` and `30-parallel.md`: agent-tools-pure (FIXED_TOOLS), guidance (call words), session-pins (5), session-skills, session-w17, and in session-loader the tool-list case and the new "in the tool list of a fresh chat" case.
- Not red at HEAD: the direct-call card test and the direct-call helpers tests. At HEAD `knownItem` already let a loaded Reins tool be called by its bare name, so that path worked before. They guard the path now that it is the normal one.
- Green after: session-loader 43, session-helpers 8, agent-tools-pure 34, guidance 16, finder, agent-tools, session-pins, session-skills, session-w17. tsc exit 0. eslint exit 0 on the changed files.

## Cost per request
- Added to every request: name 13 + description 300 + schema JSON 578 = 891 characters, about 223 tokens (chars/4).
- The model also loses one find hit and one load round trip for this tool.

## Not done
- No run on ProgramBench (no paid runs). The cache prefix of existing chats changes once, since the tool list changed.
