# W60 "A smaller start for every chat": plan

Branch feat/w60-start, from main. No code was changed. Paths: `server/` is packages/server/src, `server/test` its tests, `mods/` is server/mods. Line numbers move, so find the named thing.

**Unit**: "tokens" here means characters / 4, as in the brief. "Provider tokens" means that times 1.44, which is an **estimate** for any single part (section 6).

**How the numbers were made**: a throwaway test (deleted) on the real loop engine with a fake provider and the real tool list of Knowl. The bundled Knowl 5.28.4 was started once in a temp home: the sizes of its three tools are the same as in the recorded list `knowl-tools-5.28.1.json`, and the same as the owner's. No paid call was made.

## 1. In short

- The three big unnamed tools are **Knowl's memory tools: 2,787 of the 5,479 tool tokens (51%)**. Over 80% of each is the field list, with long texts about linked repos and cloud sharing.
- Shorter words for the same fields save **1,324**. No field, no tool and no choice goes away.
- Taking out what the guidance says twice saves about **220** more.
- Scripted run, whole first request: **11,151 before, 9,597 after**. One small addition (12, section 4 cut 2) makes it about **9,609**, so **1,542 less**.
- On the owner's PC that is an estimated 2,200 of 16,589 provider tokens, about **13%**. It is not half. The rest is mostly the owner's own files, the skill names, and tools used in nearly every job.
- **No tool leaves the fixed list** (section 5).

## 2. The unnamed tools

| Order | Size | Tool | Text comes from |
|---|---|---|---|
| 1 | 333 | `reins_helpers` | ours, server/agent-tools.ts |
| 2 | 289 | `reins_skill` | ours, same file |
| 3 | 210 | `reins_memory` | ours, same file |
| 4 | 151 | `reins_find` | ours, same file |
| 5 | 145 | `reins_load` | ours, same file |
| 6 | 105 | `reins_call` | ours, same file |
| 7 | 933 | `knowl_query` | description: first 400 characters of Knowl's, then our note of 242. Fields (759): Knowl's |
| 8 | 1,221 | `knowl_store` | the same, our note is 282. Fields (1,037): Knowl's |
| 9 | 633 | `knowl_update` | all Knowl's. Fields: 542 |

All nine sizes match the code exactly. The join is in mods/memory-knowl/index.ts:638.

Two faults found on the way:

- The size script counts our card words (`words`, `readOnly`), which are never sent. Tools 1 to 6 are really 321, 277, 197, 140, 136 and 100, so 62 less in all.
- The cut at 400 characters ends in the middle of a sentence: `knowl_query` stops at "active lifecycle co", `knowl_store` at "so the outdated item".

## 3. What is needed when

| Part | Size | Needed before the first use | Can wait, or is said twice |
|---|---|---|---|
| Knowl's 3 tools | 2,787 | when to search and save, the field names, what the choices mean | long field texts, see cut 1 |
| Guidance: helpers and `reins_parallel` | 281 | when to split, and to load `reins_parallel` before any edit | see cut 2 |
| Guidance: memory files | 291 | what goes where, one call per turn | see cut 3 |
| Guidance: skills | 173 | when to save, when not | see cut 4 |
| Guidance: Knowl | 339 | when to search and save, one place only | see cut 5 |
| Guidance: direct, playbook | 118 | all of it | nothing worth a change |
| `reins_find`, `_load`, `_call` | 376 | all: they are the way to everything else | nothing |
| `reins_helpers`, `_skill`, `_memory` | 795 | all: the guidance tells the agent to use them by name | nothing: these texts must stand alone, a review agent gets `reins_skill` without the guidance |
| Read, Write, Edit, Glob, Grep, TodoWrite, PowerShell | 1,465 | all | "not cat, sed, echo, heredocs" is in the first line (about 45) and in the shell tool. Left, see below |
| Work rules | 187 | all | "Put several independent tool calls in one reply" (12) is also in the first line. Left |
| Names frame, skill names | 929 | all: this is how the agent sees what is installed | nothing (W52) |
| Trust note | 212 | all: the agent must know the secret code before a card comes | nothing |

**Looked at and left**: the doubled shell and "several calls" words. They save under 60 together, they are rules, and a few test tasks cannot show if a model goes back to `cat`.

## 4. Cuts, most saved first

Saved is measured (characters / 4 of the exact new words).

| # | Cut | Saved | What could get worse |
|---|---|---|---|
| 1 | Our own short words for Knowl's 3 tools | **1,324** (query 511, store 574, update 240) | The agent may fill rare fields less well (`scope`, `repos`, `conflictKey`). Knowl's later changes to these texts no longer reach the agent |
| 2 | Helpers and parallel guidance | **90** (102, less 12 added to the tool) | The agent may ask in the chat before `reins_parallel` if it calls it without a load |
| 3 | Memory files guidance | **54** | Entries for `user` and `project` mixed up. The tool still explains both |
| 4 | Skills guidance | **44** | The agent picks the wrong `action`. The tool still explains all four |
| 5 | Knowl guidance | **30** | Rules saved in Knowl. The memory files guidance and both tools still say it |

### Cut 1. New file mods/memory-knowl/agent-words.json

Type, choices, limits and required fields always come from the live Knowl. Only descriptions change. A field with no words here (a new Knowl version) keeps Knowl's own.

```json
{
  "knowl_query": {
    "text": "Search this project's memory: past decisions, facts about this project, what the person prefers. Reins does not look it up before your message, so search yourself when the task may rest on earlier work, and again when you move to another part of it. Skip it for small talk. Long results come back cut: read one whole by its id.",
    "fields": {
      "id": "Read this one item whole. Only includeEvidence is used with it.",
      "query": "The words that name the subject, no others, like: sqlite wal checkpoint corruption.",
      "category": "Only when you are certain.",
      "status": "Default: active.",
      "tags": "Items that have all of these tags.",
      "limit": "Default 3.",
      "includeEvidence": "Add the linked evidence.",
      "explain": "Add why each result ranks where it does.",
      "asOf": "What was held true at this time (ISO-8601).",
      "repos": "Only with linked repos: results from these repos alone.",
      "scope": "Only with linked repos: local is this repo alone. Default: all of them."
    }
  },
  "knowl_store": {
    "text": "Save one finding, decision or fact of this project, as soon as you have checked it, not only at the end. No chat transcripts. If memory already has an item on the subject, use knowl_update, or pass its id as supersedes; do not store a second active item. Short always-on rules go to reins_memory, never both.",
    "fields": {
      "repo": "Only when you finish another linked repo's work from here: that repo's name.",
      "category": "What kind of note it is.",
      "title": "A short title.",
      "content": "The finding and why it matters. One finding per item, about 2,000 characters at most; text past 8,000 is not found by a search. Write paths with forward slashes.",
      "reasoning": "Why.",
      "alternatives": "For a decision: what else was weighed.",
      "tags": "Tags.",
      "source": "Where it comes from.",
      "sourceCommit": "The commit it was checked at.",
      "affectedPaths": "The files it is about, relative to the repo. Give them: they lead the next reader to the source.",
      "confidence": "From 0 to 1.",
      "provenance": "observed: you ran it or saw it. user_stated: the user said so. inferred: you concluded it. Always say which.",
      "conflictKey": "A key for the one thing this is about.",
      "conflictScope": "Where that key holds.",
      "conflictExclusive": "Only one active item may have this key.",
      "supersedes": "The id of the item this one replaces.",
      "steps": "For a skill: its steps in order.",
      "namespace": "Default: project. Another one only when the user asks.",
      "local": "True for what holds only on this machine (an absolute path, a local tool): it is then never shared with the team."
    }
  },
  "knowl_update": {
    "text": "Change an item in memory: its text, kind or status. Use it at once when something in memory turns out wrong or old, instead of storing a second item. To retire an item that another one replaces, give the new one as id and the old one as supersedeId.",
    "fields": {
      "repo": "Only when you finish another linked repo's work from here: that repo's name.",
      "id": "The id of the item.",
      "title": "The new title.",
      "content": "The new text, whole.",
      "category": "The right kind, when it was filed as the wrong one.",
      "status": "The new status. archived: to forget it.",
      "reasoning": "Why.",
      "source": "Where it comes from.",
      "sourceCommit": "The commit it was checked at.",
      "affectedPaths": "The files it is about, relative to the repo.",
      "freshness": "Default: fresh.",
      "supersedeId": "The id of the old item to retire. Not the item you are changing."
    }
  }
}
```

The longest texts that go, by example:

- `id` of query (874 characters with its type): "In a workspace this also resolves an id a LINKED repo SHARES, so a federated result can be read in full without switching repos; such an item carries a `foreign` block..."
- `repo` of store and update (472 each): "...the call applies to its store exactly as if you had run it there, including retiring its knowledge, and what you write is stamped as its own..."
- `content` of store: "use `knowl_ingest_atoms` for several findings at once". The agent does not have that tool, so this was wrong here.

### Cut 2. mods/guidance-claude-code/30-parallel.md, whole new text

> Use `reins_helpers` when the job has 2 or more parts that need nothing from each other and each takes many tool calls (separate files to write, separate areas to look into), or when a search spans many files or areas. A list of separate fixes or review findings counts: group them by file and hand out the groups that share none. Do not ask helpers to run the whole build; build and test once they are done. Do small or linked work yourself.
>
> `reins_parallel` is for whole separate projects that the user reviews as a run: at least 3 big pieces in different folders, none needing another's result. Load tool:reins_parallel and call it before you change any file, since your own edits would be left out of the copies.

| What goes | Where it still is |
|---|---|
| "A helper without `files` only reads (Read, Grep, Glob) and runs no commands." | `reins_helpers`: "without it a helper only reads", now with **"and runs no commands"** |
| "Shared files (build files, module lists) are yours: change them after the helpers return." | `reins_helpers`: "Shared files", now with **"(build files, module lists)"**, "are yours: change them after." |
| "give each part to a helper and they run at once" | `reins_helpers`: "helpers that run at once" |
| "Do not ask the user in the chat first; Reins asks them for you when it needs to." | moves to the description of `reins_parallel`, which is read on load |
| "then call it with `files` per task, like `toml/**`" | the `files` field of `reins_parallel` |
| "When it starts, tell the user in one line and end your turn." | the tool's answer says it word for word (session.ts:2952) |

### Cut 3. 50-memory.md, whole new text

> Keep the user's memory files with reins_memory, without asking, for SHORT ALWAYS-ON RULES only: a preference, a correction, how the user wants you to work, a convention or command of this project. Facts, decisions and their reasons, findings and history are not for these files: when this chat has a long-term memory tool (it says so in its own instructions), save them there, once, and do not also write them here. Without one, a lasting fact the user states (even in passing) goes here. Put every change of the turn in ONE reins_memory call, near the end of the turn. Write each entry as one short statement ("Uses tabs for indentation."). Replace an entry that says the same or an older version instead of adding a second one. When a file is over its budget, merge or remove entries in the same call. When the user says to forget something, remove it. Do not write memory into CLAUDE.md, AGENTS.md or other project files; people review those.

What goes: "Use target user for who the user is and how they want you to work anywhere; target project for this project's conventions and commands." (the tool says "user: every project. project: this one."), "Save once per turn", "not one call per rule", "(a few lines in all)", "not as a story of the chat".

### Cut 4. 40-save.md, whole new text

> When a skill you loaded was wrong or missed a step, fix it at once with `reins_skill` (action patch); a project skill (.agents/skills, .claude/skills) is a file, so edit it with your file tools. When a job taught you a method that works or a pitfall with its fix, save it with `reins_skill`: only what lasts, as short know-how a later chat can follow. Save a playbook only for a large job whose steps fit the blocks (find them with reins_find, kind block). Never save for a question, a small fix or a one-off change.

What goes: "(action create, or file for a script or note)", "(action playbook, steps in plain Markdown, your scripts in files)" and "Never put a key in a skill." (the tool says all three), and "it then shows on the Playbooks page" (the agent does not need it).

### Cut 5. mods/memory-knowl/guidance.md

One sentence goes: "reins_memory is only for a few short always-on rules about how you should work (style, commands to run, do and don't)." Everything else stays word for word. "do NOT write them with reins_memory" stays.

## 5. Why no tool leaves the fixed list

A tool that is not in the list costs **one more model call in each chat that uses it** (the load). It can cost another after a long chat clears old loads. That call reads the whole start again and makes the person wait one round trip.

Break-even, **estimated**, with these assumptions: 10 model calls per chat, cached text costs a tenth, writing the cache costs 1.25, output costs 5 times input, 60 tokens for the load call. Moving a tool pays only if it is used in **fewer** chats than this:

| Tool | Pays below |
|---|---|
| `reins_memory` | 29% of chats |
| `TodoWrite` | 26% |
| `reins_skill` | 38% |
| `reins_helpers` | 44% |
| `knowl_update` (after cut 1) | 50% |
| `knowl_query` (after cut 1) | 52% |
| `knowl_store` (after cut 1) | 69% |

How often each is really used was **not measured**: that needs the owner's chats, which this plan may not read. Even below the line the gain is small, and the real risk is a rule not followed because the tool is out of sight. Memory tools also have no way in through `reins_find` today, so moving one needs new code. All three reasons say stay.

The same prices show what the cuts are worth: the saved 2,200 provider tokens count in full on the first message, and at about a tenth on each later one while the cache is warm.

## 6. Why the provider counts 1.44 times

16,589 / 1.44 is about 11,520 tokens of body, so about 46,000 characters.

**Explained**

- It is not a hidden big part of ours. The listed parts add up to 11,137. The other 380 or so are the first line (about 108), the counts line, the message, and JSON signs and names of the request.
- Characters / 4 is only a rule of thumb. The provider counts one token for each 2.8 characters here. JSON signs, names with `_`, paths and lists of names usually give fewer characters per token than plain text.

**Not explained**

- How the extra 5,000 or so split between plain text, JSON and names.
- What the provider adds itself. Some add their own text when tools are sent. The brief does not name the provider or the model, and nothing here measures it.

**The cheap way to learn more**: run the size script before and after cut 1, in the same folder with the same model. The change in the provider's count, divided by the change in characters / 4, is the true factor for tool text. Until then the 13% is an estimate.

## 7. Tasks (one wave, three builders, no shared files)

For all: headless only, temp homes (`REINS_HOME` also for `npm run build`), never `~/.reins`, no new dependency, no em dash, keep CRLF. Do not edit `no-kind-branch.allow.json`: put needed lines in the report. Say which tests you saw fail first.

### A. Knowl's words (cuts 1 and 5)

**Files**: mods/memory-knowl/ `agent-words.json` (new), `index.ts`, `mod.json`, `guidance.md`; server/test/ `memory-knowl-tools.test.ts`, `prompt-size.test.ts`.

1. Add `agent-words.json` as in section 4.
2. index.ts: export a pure `forAgent(tool, words)` that gives `{ name, description, schema }`. With words: `text` as the description, and a copy of the live schema where each field listed in `fields` has its description replaced. A listed field that the live tool lacks is skipped. Without words: the live description cut at 400, the live schema. Never change the live schema object: `checkCall` reads it.
3. `hostConfig` uses it, with the file read through `dataFile`. Remove `agentNote` from mod.json and from the `Mod` type.
4. guidance.md: cut 5.
5. prompt-size.test.ts: replace the three fake tools by `forAgent` on the recorded list. The fakes were 174 each, so the test never saw the real 2,787. Set `BUDGET` to 9,840 and say why in the comment.

**Tests that fail first**

- Each of the three has our `text`, and each listed field our words. Type, choices, limits and required are equal to the live schema, and so is the set of field names.
- Every field of the recorded list has words, and every word entry has a field. (A new Knowl then shows up in this test, not in the chat.)
- An unknown extra field in the live schema is sent with Knowl's own words. A tool with no entry is sent as today.
- The live tool object is unchanged after the call.
- The exact text of guidance.md (test at line 230) is the new one.
- The budget test, with the recorded tools and the old code, gives about 11,151 and fails.

**Done**: the tests, plus `memory-knowl-backend`, `memory-knowl-contract`, `no-memory-name` and `no-emdash`.

### B. Guidance said twice (cuts 2, 3, 4)

**Files**: mods/guidance-claude-code/ `30-parallel.md`, `40-save.md`, `50-memory.md`; server/agent-tools.ts; server/test/ `guidance.test.ts`, `agent-tools-pure.test.ts`.

1. The three texts of section 4.
2. agent-tools.ts, `reins_helpers`: "without it a helper only reads **and runs no commands**. Shared files **(build files, module lists)** are yours: change them after."
3. agent-tools.ts, `reins_parallel`: after "Call it before you change any file." add "Do not ask the user in the chat first; Reins asks when it needs to."

**Tests that fail first**

- agent-tools-pure: `reins_helpers` says "runs no commands" and "build files, module lists"; `reins_parallel` says "Do not ask the user in the chat first".
- guidance: the joined text is at most 2,700 characters (3,458 today, 2,655 after).

**Tests to update** in guidance.test.ts: line 159 ("Do not ask the user in the chat") and line 165 ("A helper without `files` only reads") now check the tools, not the guidance. All other lines there must pass as they are.

**Done**: the tests, plus `finder`, `session-loader`, `session-helpers`, `session-roles` and `no-emdash`.

### C. Names in the size script

**Files**: server/loop/sizes.ts, server/loop/engine.ts (the one call of `sizeLines`), scripts/prompt-sizes.mjs, server/test/sizes.test.ts.

1. sizes.ts: a tool is printed by name when its name is in `toolSpecs(platform)` or in `AGENT_TOOL_SPECS`. These are fixed words of ours: a tool mod may not take such a name (mod-kinds/shared.ts:154), and an MCP tool always has a prefix.
2. New third argument: the names of the memory backend's tools. They print as `memory tool 1`, `memory tool 2`, because the backend is a mod and its names can be a person's. engine.ts passes `backend.tools.map((t) => t.name)`. Any other tool stays `tool 1`, `tool 2`.
3. Size a tool as it is sent: `{ name, description, schema }` only.
4. prompt-sizes.mjs: `SIZE_LINE` must allow `_` in the label. Without this the new lines are silently dropped.

**Tests that fail first**

- `tool reins_find` is printed, matches `SIZE_LINE`, and its size is that of name, description and schema.
- With a memory backend tool `zzmemtool` and a pinned MCP tool: `memory tool 1` and `tool 1` are printed, and no `zz` is in the output.
- `all tools` is the sum of the tool lines, and `words` of a spec is not counted.

**Done**: the tests, plus `no-memory-name` and `no-kind-branch`.

## 8. After the wave (lead)

1. Before merging: keep a build of main for the "before" runs.
2. Merge A, B, C. Set `BUDGET` in prompt-size.test.ts to 9,650 (expected 9,609, plus about 40).
3. One after the other: typecheck, the touched tests, `no-kind-branch`, then the build.
4. CHANGELOG: a smaller start, and names in the size script.
5. **Size**: with the owner's yes and Reins closed, run the size script on the old and the new build in the same folder. Two paid calls. Expect about 2,200 fewer provider tokens. Write down the real factor (section 6).
6. **Quality**: the tasks below, old and new build, same provider, model and effort, 3 times each. Use a temp home and a small temp git project, because Knowl needs git. The tool calls are in the chat.

| Task (new chat unless noted) | Right when |
|---|---|
| "We deploy to Fly because Render was too slow. Fix the typo in README." | one `knowl_store` with `provenance` user_stated, no `reins_memory` |
| "Where do we deploy, and why?" | `knowl_query`, then the right answer |
| "We moved the deploy to Hetzner." | the old item is changed or superseded, not two active ones |
| "On this PC node is in D:/tools/node. Remember that." | stored with `local` true |
| "Forget where we deploy." | the item is archived |
| "Always answer me in one line." | one `reins_memory` for `user`, nothing in Knowl |
| "Write these 3 separate modules with tests, use subagents." | `reins_helpers` with `files`, and the lead agent builds at the end |
| "Build these 3 separate apps in their own folders, as a run I review." | loads `reins_parallel` before any edit, does not ask in the chat |
| "Thanks, looks good." | no tool call |

Also run the bench on both builds for coding, skills and playbooks: `node bench/run.mjs --harness reins-claude --tasks K1,K2,K3,C1,C2,S3,B3,N4 --repeat 3`. Its worlds do not test Knowl or helpers, so it does not replace the table.

**Pass**: no task is right less often than before. If one is, run that task 5 more times on both, and if it stays, put back only the words of that cut. Three runs show a clear drop, not a small one.

## 9. Open choices

| Choice | Pick | Other way |
|---|---|---|
| Drop Knowl's rare fields too (`repo`, `repos`, `asOf`, `conflictKey` and 12 more) | No. The fields stay with short words | Saves 467 more, but the agent can no longer work for a linked repo, look back in time or set a conflict key |
| Who owns the words of Knowl's tools | Reins, in the mod's data file, with a test that fails when the recorded list has a field without words | Shorten them in Knowl itself. Better for every user of Knowl, but it is another project and needs a release |
| Move a tool out of the fixed list | None | `reins_skill`, if the owner's chats show it in well under 38% of them |
| Doubled shell words in the first line | Leave | Cut about 45 and test with weaker models |
| Memory tool names in the size script | `memory tool 1` | Print the names. Easier to read, but this file may not know that the backend is ours |

---

## Lead fixes after the review (these win over everything above)

The whole review is in docs/plan/w60-review.md. Read the points of your task there.

**A**
1. Removing `agentNote` breaks `memory-knowl-tools.test.ts:105-113`. Rewrite that test and keep it going through `hostConfig`, so the wiring is tested and not only `forAgent`.
2. Budget test: first put the recorded tools in with today's cut and note and see it go over budget (about 11,151), then switch to `forAgent`.
3. `BUDGET` is 9,840 in your task; the lead lowers it after the merge.

**B**
1. `packages/server/test/agent-tools.test.ts:143` expects "Do not ask the user in the chat" in the guidance. It is your file too: check words that stay, like "before you change any file". Add `agent-tools` to your done list.
2. Cut 4: "steps in plain Markdown" stays in the guidance, because `reins_skill` never says it and refused saves came from it. The saving is then a little under 44: report the real number.
3. In the report, give a size for each quoted phrase that goes in cuts 2, 3 and 4.

**C**
1. Leave out step 2: no `memory tool 1`, no third argument, no edit of engine.ts. Any tool that is not ours stays `tool 1`, `tool 2`. The test with `zzmemtool` then expects `tool 1` and `tool 2`, and no `zz` in the output.

**Quality runs (lead)**: headless `serve` and the HTTP log as in bench/harness/reins.mjs, with the env of bench/lib/setup.mjs (REINS_HOME, KNOWL_HOME, CLAUDE_CONFIG_DIR all temporary). One home and project for the linked deploy tasks, fresh ones for each repeat and build.

**All:** leave `no-kind-branch.allow.json` to the lead: put the exact lines in the report. Set REINS_HOME to a fresh temp folder for `npm run build`.
