# W56 T5: helpers get skill texts, and the loading check

## What changed

- `agent-tools.ts`: a `reins_helpers` task takes `skills`. `AgentTask.skills`. `checkTasks` allows it only for helpers (with or without roles), needs a list of non-empty texts, drops a leading `skill:` and doubles. `reins_parallel` still refuses it.
- `session.ts` `callHelpers`: each skill's text goes after the project rules and before the helper's prompt. A missing or user-only skill gives `The skill <name> is not installed here.`. The start note gets ` Skills sent (<names>).`, naming only the skills really sent.

## Tests

Seen failing first, before the code change:

- `agent-tools-pure`: the new `skills` case (`"skills" is not a task field`).
- `session-helpers`: the new skill text case, with a user-only skill.
- `playbook-wiring` (new): failed at turn 2 (the helpers were refused). Turn 1 passed already, as the review said it would.

`prompt-size` is a budget update, not a failing test. The request was 8,965 tokens before T5 and 9,005 after (+40). Against 8,905 before W56 that is +100, under the limit of 200. `BUDGET` is now 9,105 (was 9,005).

Final runs, one file at a time:

| File | Result |
|---|---|
| agent-tools-pure | 41 passed |
| session-helpers | 12 passed |
| playbook-wiring | 1 passed |
| prompt-size | 3 passed |
| session-roles | 20 passed |
| helpers-overlap | 2 passed |
| helpers-background | 8 passed |
| fake-engine-agent (core) | 10 passed (core and core-copy) |
| no-kind-branch (core) | **fails in both projects until the lead updates the allow list** |

Both typechecks and eslint on the changed files pass. No browser test, build or smoke was run.

## For the lead: `packages/core/test/no-kind-branch.allow.json`

In the `"packages/server/src/agent-tools.ts"` list (near line 831), replace these four lines:

```
        "export interface AgentTask { name: string; prompt: string; files: string[]; role?: string; model?: string; why?: string }",
        "const fields = roles ? ['name', 'prompt', 'files', 'role', 'model', 'why'] : ['name', 'prompt', 'files'];",
        "for (const t of list as Array<{ name?: unknown; prompt?: unknown; files?: unknown; role?: unknown; model?: unknown; why?: unknown }>) {",
        "tasks.push({ name: t.name, prompt: sub ? `Work in the folder ${sub}.\\n${t.prompt}` : t.prompt, files, ...(t.role ? { role: t.role } : {}), ...(t.model ? { model: t.model.trim() } : {}), ...(t.why?.trim() ? { why: t.why.trim() } : {}) });"
```

with these:

```
        "export interface AgentTask { name: string; prompt: string; files: string[]; role?: string; model?: string; why?: string; skills?: string[] }",
        "const fields = ['name', 'prompt', 'files', ...(roles ? ['role', 'model', 'why'] : []), ...(limits === HELPERS_LIMITS ? ['skills'] : [])];",
        "for (const t of list as Array<{ name?: unknown; prompt?: unknown; files?: unknown; role?: unknown; model?: unknown; why?: unknown; skills?: unknown }>) {",
        "tasks.push({ name: t.name, prompt: sub ? `Work in the folder ${sub}.\\n${t.prompt}` : t.prompt, files, ...(t.role ? { role: t.role } : {}), ...(t.model ? { model: t.model.trim() } : {}), ...(t.why?.trim() ? { why: t.why.trim() } : {}), ...(skills.length ? { skills } : {}) });"
```

## Done differently or not done

- `session-roles.test.ts` needed one line: its list of helper task fields now has `skills`.
- The refusal for an unknown task field still says `Use name, prompt and files.` for helpers, without `skills`. Existing tests hold those exact words.
- A scripted model cannot show that a real one chooses to load a skill. That is the lead's real run.
- Nothing was committed. The three changed `docs/plan/w56-*-brief.md` files were changed before this task and were not touched.
