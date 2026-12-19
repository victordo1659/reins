# W43 "Fewer kinds": build plan

Branch feat/w43-kinds, from main 28861a0. Scope: docs/plan/w42-roadmap.md:114-134.

## 1. The kinds

kinds.ts registers 25 mod kinds, not 37 (the other names in the brief are the 13 step kinds that block mods bring in `provides.kinds`). After W43 there are **18**.

| Old kind | New kind | What changes in mod.json |
|---|---|---|
| `condition` | **test** | `kind`; `provides.conditions` -> `provides.tests` |
| `check` | **test** | `kind` only (`detect` stays) |
| `block` | **step** | `kind`; `provides.kinds` -> `provides.steps` |
| `card` | **step** | `kind` only (`provides.cards` stays) |
| `protocol` | **provider** | `kind` only. A provider with `main` and no `models` is a wire |
| `skill-source` | **skills** | `kind` only (`paths`, `read` stay) |
| `agent-style` | **skills** | `kind` only (`style` stays) |
| `vibe` | **skills** | `kind` only (`phrases`, `everyMs` stay) |
| `guidance` | **skills** | `kind`; `part`, `protocol` move into `guidance: { part?, protocol? }` (an empty `{}` when it had neither) |
| `mcp-source` | **mcp-server** | `kind` only. A server mod with `paths` is a finder (data, runs nothing) |

The kinds that stay: provider, test, step, runner, memory, tool, scheduler, template, command, skills, mcp-server, hook, search, media, delivery, goal, roles, channel.

Mods page groups (the five stay, store.ts:60): models: provider. tools: tool, command, mcp-server, hook, search, media, delivery, channel. skills: skills (+ the `skill` row of found skills, actions.ts:591). playbooks: test, step, template, goal. reins: runner, memory, scheduler, roles.

New labels: test "Tests", step "Steps", skills "Skill packs" (not "Skills": that is the label of the `skill` row), provider "Providers", mcp-server "MCP servers".

Ids do not change: no mod folder is renamed (`cond-tests`, `card-guard`, `skills-media` stay), no step kind or condition name changes. Trust, disabled lists, Customize copies and saved runs are keyed by id.

**A note on `card`.** In code a card is not a step: it is a line held by a step (`guard`, `now`, `stop`; core/src/cards/index.ts:8-16). The step that asks you is `gate` with the `approve` test. So the card *mod kind* folds into the step mod kind (a step mod brings steps or cards), and core keeps cards as a part of a step. Owner: say if you meant something else.

**Other candidates.**

| Candidate | Merge? | Reason |
|---|---|---|
| `search` into `tool` | no | A search mod is one data row behind the built-in `web_search`; a tool mod is code that adds new tool names. |
| `search` + `media` into one "service" kind | no | To a user "where search comes from" and "where images or speech come from" are separate choices with separate order lists; one kind would need a split by `does`, which is a hidden kind. |
| `media` kind vs the `media` tool mod | no | One is a kind, the other a mod id; nothing to merge. |
| `mcp-source` into `mcp-server` | **yes** | Same group, same subject: a file that lists MCP servers is a source of servers. Two bundled mods. |
| `hook` into `mcp-server` | no | Event scripts and tool servers are different things with different trust lines. |
| `goal` into `skills` | no | The /goal judge's three texts with holes belong to one playbook feature, not to how the agent works or looks. |
| `template` into `step` or `skills` | no | A template is a whole playbook text a new chat starts from. |
| `command` into `skills` | no | A / command calls a session action; it is not know-how. |
| `runner`, `memory`, `scheduler`, `roles`, `channel`, `delivery` | no | Each is one distinct part of Reins with its own api door. |
| run/say/end/if/repeat/fork/gate/phase/... | no | They are already steps (what a step mod brings). Merging them would change step kinds that saved playbooks name. |
| rename core `NODES`/`CONDS`/`CARDS` | no | Three different shapes the compiler reads; no user sees the names. Only the mod side (door table, provides keys) changes. |
| rename the provider field `protocol` | no | Every provider manifest and the custom endpoint form use it; renaming removes no kind. |
| finder source `kind: 'block'` (finder.ts:188) | no | It is the agent tool's word in `reins_find`; changing it changes a tool schema. Later if wanted. |
| `/api/kinds` keys `kinds/conds/cards` | no | Internal wire between server and app; the app's canvasKinds.ts:13-69, condKinds.ts and checkKind.ts read step views, not mod kinds, and need no change. |

## 2. Code facts (checked)

Loader and kinds
- F1 `parseManifest` is the one parser of a mod.json: loader.ts:96; used by `readManifest` loader.ts:129, the trust snapshot loader.ts:652, import preview actions.ts:1342, Customize actions.ts:1567. Normalizing there covers user folders, exports and copies.
- F2 loader.ts:655 refuses a snapshot whose `raw.kind` differs from the scan's; both come from `parseManifest`, so both are normalized alike.
- F3 The hash is over file bytes (`hashFiles`, loader.ts:196), not over the parsed manifest: normalizing in memory keeps every trust hash.
- F4 Load order: loader.ts:760-764 loops `kindsInOrder()` then folders in name order (scan sorts, loader.ts:149). Within one kind there is no order today. `after` is in kinds.ts:148 (provider after protocol) and kinds.ts:574 (block after condition, card).
- F5 Provider checks its wire at validate time: kinds.ts:158-162 (`registry.ids('protocol')`). With wires inside `provider`, `chatgpt-sub` (c) would be checked before `openai-responses` (o) is recorded, so the loader needs a rank inside a kind.
- F6 The door table: loader.ts:431-460 (`registerBlock.kind 'block'`, `registerCondition.kind 'condition'`, `registerCard.kind 'card'`), checked at loader.ts:482. `has('kinds', ...)` loader.ts:436 and :472. `HOLDERS` keys `conditions:`/`cards:` loader.ts:452, :458; `CORE_HELD` kinds.ts:316; `OWN_LIST` loader.ts:354. Absent kinds use `m.kind !== 'block'` and `provides.kinds` loader.ts:802-806.
- F7 `providesProblems(raw, id, keys, need)` kinds.ts:322-346; `BLOCK_KEYS` kinds.ts:514; `viewProblems` reads `provides.kinds` kinds.ts:362; `namedViewProblems(key: 'conditions' | 'cards')` kinds.ts:388; `questionRefusal` keys questions/index.ts:34.
- F8 `Provides` keys types.ts:439-451; `ProtocolManifest` types.ts:537; `ModKind` types.ts:567 (`after` :586, `startOnly` :590).
- F9 kinds.ts is one file of 25 `registerKind` calls (kinds.ts:135-1254). `KINDS` registry kinds.ts:13; order of `kindIds()` is registration order.

Readers by kind name (each must change with its merge)
- F10 test: templates.ts:107 (`list('check')`), drive.ts:232 (`MOD_KINDS` block/condition/card for `kindVersions`), actions.ts:331-335 (`BRINGS`), actions.ts:1906 (`holder(env, 'conditions', ...)`).
- F11 step: actions.ts:356 and :1221 (`raw.kind === 'block'`), actions.ts:1862, :1898 (`holder(env, 'kinds', ...)`), kinds-view.ts:76, server.ts:772 (`list('block')`), cli/run.ts:83, session.ts:1120 (`provides.kinds`), core/test/setup-pack.test.ts:94.
- F12 provider: engines.ts:227 and server.ts:767 (`get('protocol', ...)`), engines.ts:66/103/123/130/369, cli/login.ts:16, server.ts:545-765, doctor.ts:60, actions.ts:303 (`'provider'` readers that expect `models`), app providersStatus.ts:110-111 (`r.kind === 'protocol'`), app store.ts:94 (`pillOf`: every provider row gets a key pill).
- F13 skills: agents.ts:51 (`'agent-style'`), kinds-view.ts:99 (`'vibe'`), templates.ts:85 (`'guidance'`, reads `part`, `protocol`), actions.ts:448 (`'skill-source'`), skills.ts:18 (comment), actions.ts:515 (`'mcp-source'`).
- F14 Mods page kinds come from `kindsInOrder()` plus the `skill` row: actions.ts:591. The app groups by the served `group` (store.ts:60-75). Nothing in the app lists mod kinds by hand except providersStatus.ts:111 and ModStore.tsx:15 (`'mcp-server'`, stays).

Trust and writing
- F15 `writeRunning` actions.ts:544-568 writes, then `setTrust(home, id, hashFiles(readFolder(...)))` for exactly the written folder (:561). `modTrusted` actions.ts:89 (exported), `setTrust` :90, `serial` :99, `reloaded` :253 are not exported.
- F16 Routes: server.ts:13 imports actions; server.ts:1392 is the `install` route. CLI `reins mods`: cli/mods.ts:21-84 (usage :23-29).
- F17 Saved runs keep `kindVersions` (drive.ts:238-245), keyed by mod id, and pause a restore when a version differs. Do not change any `version` in a bundled mod.json.

Tests and guard
- F18 Guard builds its lists from pack manifests: no-kind-branch.test.ts:20, :24 (`provided('kinds' | 'conditions' | 'cards' | 'ops' | 'events')`), :58-60. :136-138 pins that the lists hold the known names, so a list that went empty fails. :293-297 counts `cond-`/`card-` folders (names stay).
- F19 allow.json has entries in loader.ts, kinds.ts, actions.ts, engines.ts, server.ts (11), drive.ts (7), skills.ts, app Providers.tsx. Moving a line to a new file moves its entry.
- F20 Kind counts: m3-fix-c-guide-examples.test.ts:576-588 (13 block, 11 condition, 3 card, 1 vibe, 30 pack mods, "29 of them say"). mods-api.test.ts:141 (kinds list equals `kindsInOrder()` + `skill`), :837 (labels). toy-block.test.ts:356, runner-kind.test.ts:84.
- F21 66 test files hold manifests with old kind names inline (toy-block*.test.ts, mods-loader.test.ts, setup-pack.test.ts, ...). Leave them as they are: once the alias is live they prove old files load. Change only assertions that read the kind back (`m.kind === 'block'`, `registry.ids('agent-style')`).

## 3. Tasks

Waves: W0 = T0, T1. W1 = T2, T3. W2 = T4, T5. W3 = T6. W4 = T7. The lead merges each wave, then runs the guard and the task test lists on the merged tree.

**allow.json rule.** packages/core/test/no-kind-branch.allow.json is generated. Each builder runs `E:/bench/allow-sync.py` in its own worktree so its guard passes, and writes a reason for any new name. On merge the lead takes either side, re-runs allow-sync.py on the merged tree, and runs the guard. This is the one file two tasks in a wave may both touch.

Every merge task (T2-T5) also:
- rewrites its bundled mod.json files by hand to the new form, without changing `version`;
- adds, in its first test file, (a) an old user folder of each merged kind that loads as the new kind with no problem, (b) an old export envelope (`reinsMod: 1`) of it whose import preview has no problem, (c) for a code mod, a folder trusted under its hash before stays trusted (no "needs trust").

Test command: `CI=1 /d/nodejs/node node_modules/vitest/vitest.mjs run <file> --pool=forks --maxWorkers=1`.

### T0 (W0): the alias map, the rank, the exports

Goal: one data table of old -> new that the loader and `reins mods migrate` both read; a rank inside a kind; three helpers exported for T6. No kind changes yet, so nothing on screen changes.

| File | Change |
|---|---|
| packages/server/src/mods/aliases.ts | new |
| packages/server/src/mods/loader.ts | `parseManifest` upgrades; option to skip it; rank in the load loop |
| packages/server/src/mods/types.ts | `ModKind.rank?` |
| packages/server/src/mods/actions.ts | `export` on `setTrust`, `serial`, `reloaded` (no other edit) |
| packages/server/test/mods-aliases.test.ts | new |

Test first (mods-aliases.test.ts), seen failing:
- `upgradeManifest` on each of the 10 rows of section 1 gives the new form; the input object is not changed; key order is kept.
- Skips with words: both `provides.kinds` and `provides.steps`; both `provides.conditions` and `provides.tests`; a `guidance` that already has a `guidance` field.
- Not an old name, or a kind that is not text: returned as is, no `from`.
- An old kind that is still registered is left as is (pass a `live` stub).
- Through `loadMods`: register a toy kind `toy-new` and a toy alias `toy-old -> toy-new` (set and delete in `finally`); a user folder with `kind: "toy-old"` loads as `toy-new`; a code mod of it trusted under its old hash stays trusted.
- A skip shows as the folder's problem line.
- Rank: a toy kind with `rank: (raw) => raw.first ? 0 : 1`; folders `a` (no first) and `b` (first) activate b then a.

Steps:
1. aliases.ts: `export const KIND_ALIASES = new Map<string, Alias>([...])` with the 10 rows; `Alias = { kind: string; provides?: Record<string, string>; nest?: { into: string; keys: string[] } }`; `upgradeManifest(raw, live = (k) => kindOf(k) !== undefined): { raw; from?: string } | { raw; skip: string }`. An alias applies only when `!live(oldKind)`, so T0 is a no-op until a task removes the old kind.
2. loader.ts:96: `parseManifest(buf, file, o: { upgrade?: boolean } = {})`; by default it upgrades after `JSON.parse`; a skip returns `{ error: \`${file}: ${skip}\` }`.
3. types.ts:567: `rank?(raw: Record<string, unknown>): number`. loader.ts:761: `for (const f of [...all].sort(byRank(kind)))` with a stable sort, rank undefined = 0.
4. actions.ts: add `export` to the three functions (F15).

Done when: the new test passes; mods-loader.test.ts, mods-import.test.ts, mods-api.test.ts and the guard pass unchanged.

### T1 (W0): one file per kind, by the final kind

Goal: kinds.ts split so later tasks never share a file. Old kinds go in the file of the kind they merge into, so the list of files never changes after T1. No behavior change.

| File | Change |
|---|---|
| packages/server/src/mods/kinds.ts | keeps only re-exports and the imports of the kind files |
| packages/server/src/mods/kinds/registry.ts | new: `KINDS`, `registerKind`, `kindOf`, `kindIds`, `runsOf`, `kindsInOrder` |
| packages/server/src/mods/kinds/shared.ts | new: the shared checks (`isObj`, `oneLine`, `dataOnly`, `providesProblems`, `codeProblems`, `sourcePaths`, `urlProblem`, `badHole`, `triggersProblem`, `HOLDERS`, ...) |
| kinds/provider.ts | protocol + provider |
| kinds/test.ts | condition + check |
| kinds/step.ts | card + block |
| kinds/skills.ts | agent-style + guidance + skill-source + vibe |
| kinds/mcp-server.ts | mcp-source + mcp-server |
| kinds/{runner,memory,tool,scheduler,template,command,hook,search,media,delivery,goal,roles,channel}.ts | one kind each |
| packages/server/test/mods-kind-files.test.ts | new |
| packages/core/test/no-kind-branch.allow.json | entries follow the moved lines (allow-sync.py) |

Test first (mods-kind-files.test.ts), seen failing: kinds.ts holds no `registerKind(` call; each file under kinds/ other than registry.ts and shared.ts registers only kinds listed for it in the table above (read the source text); `kindIds()` holds the same 25 ids as before (pin the sorted list).

Steps: move code only. `kinds/registry.ts` holds the registry so kind files do not import kinds.ts (a cycle would hit `KINDS` before it is made). kinds.ts imports the kind files in the order of their first kind today (provider, test, step, runner, memory, tool, scheduler, skills, template, command, mcp-server, hook, search, media, delivery, goal, roles, channel) and re-exports everything it exports today (`cap`, `show`, `MAX_PROBLEMS`, `LOOKS_LIKE_KEY`, `HOLDERS`, `ROW_CLASSES`, `HOOK_EVENTS`, `ROLE_USES`, ...). The Mods page order moves only for check, agent-style, guidance, vibe and mcp-source, which go away in W1-W2.

Done when: the new test, mods-loader, mods-api, kinds-w32, toy-block, runner-kind, tool-mods, agent-style, guidance, templates tests and the guard pass.

### T2 (W1): provider carries its wire

Goal: `protocol` gone. A provider mod with `main` registers its wire (`api.registerProtocol`, unchanged) and may have no `models`; a provider with `models` names its wire in `protocol`, or leaves it out when it has its own `main`.

| File | Change |
|---|---|
| packages/server/src/mods/kinds/provider.ts | one kind; wire shape; `rank` wires 0, others 1; drop `after` |
| packages/server/src/mods/types.ts | `ProtocolManifest.kind: 'provider'` |
| packages/server/src/engines.ts | `get('protocol', ...)` -> `get('provider', ...)` (:227); every `'provider'` reader that wants models skips a wire (`isWire`, one helper here) |
| packages/server/src/server.ts | :767 as above; :545-765 readers use `isWire` where they list |
| packages/server/src/cli/login.ts | :16 skips wires |
| packages/server/src/doctor.ts | :60 passes providers without wires |
| packages/app/src/providersStatus.ts | :111 a wire is `kind === 'provider'` with `main` and no `models` |
| packages/app/src/store.ts | `pillOf` :94: no key pill for a wire |
| packages/app/src/Providers.tsx | the "Protocols and other mods" words -> "Wires and other mods" |
| mods/anthropic-messages, openai-chat, openai-responses /mod.json | `kind: "provider"` |
| packages/server/test/w43-provider.test.ts | new |
| packages/server/test/m3-fix-c-guide-examples.test.ts | not touched |

Test first (w43-provider.test.ts): kindIds has no `protocol`; the three bundled wires load as `provider` and register `protocol-impl`; `claude-sub` and `chatgpt-sub` load with no problem (rank: wires first); the provider picker and `/api/state` providers list no wire; a user provider naming a wire that is not installed says so; the three common checks (old folder, old export, trust kept) for a user `kind: "protocol"` wire with `main`. Update wire-anthropic.test.ts:91, wire-openai.test.ts:77, mods-api.test.ts:467/470/571, mods-loader.test.ts:483/495/624 (`ids('protocol')` -> wires among `ids('provider')`); app providersStatus.test.ts.

Done when: those tests, mods-keys, p29b-config, toy-provider, engines-host, app store.test, the guard pass.

### T3 (W1): skills and MCP finders

Goal: `skills` holds parts: `paths`+`read` (folders), `style` (agent look), `phrases`+`everyMs` (working words), `guidance: { part?, protocol? }` (the .md rules). At least one part. Each part keeps today's check, in a table `SKILL_PARTS = [{ key, check }]` (no switch). `mcp-server` with `paths` is a finder: `runs: (m) => m.paths === undefined`, no trust lines.

| File | Change |
|---|---|
| packages/server/src/mods/kinds/skills.ts | one kind `skills`, the parts table |
| packages/server/src/mods/kinds/mcp-server.ts | one kind, finder shape |
| packages/server/src/agents.ts | :51 skills mods with `style` |
| packages/server/src/mods/kinds-view.ts | :99 skills mods with `phrases` |
| packages/server/src/templates.ts | :85 skills mods with `guidance`, read `guidance.part`, `guidance.protocol` |
| packages/server/src/mods/actions.ts | :448 skills mods with `paths`; :515 mcp-server mods with `paths` |
| packages/server/src/skills.ts | :18 comment words |
| 5 `skills-*`, `agent-style-default`, `vibe-default`, 2 `guidance-*`, 2 `mcp-*` /mod.json | new form |
| packages/server/test/w43-skills.test.ts | new |
| packages/server/test/m3-fix-c-guide-examples.test.ts | :584 vibe count -> `kind === 'skills'` with `phrases` |
| packages/server/test/agent-style.test.ts, guidance.test.ts | kind read-backs only |

T3 does not edit mods-api.test.ts or mods-loader.test.ts (T2 owns them in W1). If one needs a change for skills, the builder says so in its report and the lead makes it after the merge.

Test first (w43-skills.test.ts): kindIds has none of the 5 old ids; a skills mod with no part is refused in words; one mod with `paths` and `style` loads and both readers see it; `guidance-claude-code` and `guidance-work` still give the same text to a chat (compare to the .md files); the working words and the agent look are served as before; the MCP finders still offer the Claude Code servers on Browse and need no trust; the three common checks for one old mod of each of the 5 kinds. Update agent-style.test.ts:83-100, guidance.test.ts.

Done when: those tests, skills-media, templates, mods-api, the mcp finder tests (grep `mcp-claude-code` in tests), the guard pass.

### T4 (W2): test

Goal: `condition` and `check` are one kind `test`: code with `provides.tests` (a test for playbooks), or data with `detect` (how to find the test command). Not both.

| File | Change |
|---|---|
| packages/server/src/mods/kinds/test.ts | one kind |
| packages/server/src/mods/kinds/shared.ts | `CORE_HELD` key `tests`; `namedViewProblems` key `'tests' \| 'cards'` |
| packages/server/src/mods/loader.ts | door `registerCondition.kind 'test'`; `HOLDERS` key `tests:`; `OWN_LIST` cond-view -> `tests` |
| packages/server/src/questions/index.ts | :34 key `tests` |
| packages/server/src/mods/types.ts | `Provides.tests` (was `conditions`) |
| packages/server/src/mods/actions.ts | `BRINGS` row `{ key: 'tests', noun: 'test' }`; :1906 `'tests'` |
| packages/server/src/templates.ts | :107 test mods with `detect` |
| packages/server/src/drive.ts | :232 `kindVersions` takes mods whose manifest has `provides.steps`, `provides.kinds`, `provides.tests` or `provides.cards` (no kind names) |
| 11 `cond-*`, 4 `check-*` /mod.json | new form |
| packages/core/test/no-kind-branch.test.ts | `provided('tests')` for `conditions` (:20, :24, :58, :60, :137) |
| packages/server/test/w43-test.test.ts | new |
| packages/server/test/m3-fix-c-guide-examples.test.ts | :580 -> `kind === 'test'`, 11 |

Test first (w43-test.test.ts): kindIds has no `condition`, `check`; a test mod with both `detect` and `main` is refused; `/api/kinds` conds are the same 11 atoms with the same views; `reins check` finds `npm test` in a package.json project; a saved playbook text using `until tests pass`, `approve`, `attempts` compiles with no diagnostic; `kindVersions` of the bundled set is the same 27 ids as before (pin the list); the three common checks for an old user `condition` (code, trusted) and `check` (data).

Done when: that test, pack-loader, questions-cards, toy-ask, m3-fix-d-summary, m3-fix-d-absent, templates, m3-fix-c, the guard pass.

### T5 (W2): migrate command

Goal: `reins mods migrate` rewrites old mod.json files under `<home>/mods` in place, with a backup and a summary; re-trusts only files it wrote, and only when the old files were trusted.

| File | Change |
|---|---|
| packages/server/src/mods/migrate.ts | new: `migrateMods(env)` |
| packages/server/src/server.ts | route `POST /api/mods/migrate` next to :1392; import |
| packages/server/src/cli/mods.ts | `migrate` word and usage line |
| packages/server/test/mods-migrate.test.ts | new |

Test first (mods-migrate.test.ts), with mods whose old kind is gone after W1 (`protocol`, `vibe`, `guidance`, `skill-source`, `mcp-source`):
- A trusted old wire with `main` is rewritten, stays trusted (`modTrusted` with the new hash), and loads with no "needs trust".
- An old wire that was never trusted is rewritten and still needs trust.
- A data mod (`vibe`) is rewritten; no trust entry is made.
- The backup `<home>/mods-backup/<stamp>/<id>/mod.json` holds the old bytes; nothing new is in the mod folder (its hash covers every file).
- Skips, each with its words and the file untouched: a link folder, bad JSON, a `guidance` that already has `guidance`.
- A second run says "Nothing to change." and writes no backup.
- The CLI prints one line per mod and exits 1 when any was skipped.

Steps: under `serial(env.home)`, for each folder in name order: read bytes, `parseManifest(buf, file, { upgrade: false })`, then `upgradeManifest`. Nothing to do: next. Skip: a line. Else: hash the folder and ask `modTrusted`; copy mod.json to the backup; write `JSON.stringify(raw, null, 2) + '\n'` to a temp file in the backup folder, then rename it over mod.json; if it was trusted, `setTrust(home, id, hashFiles(readFolder(dir, id)))`. A failed write puts the backup back and says "could not be written; nothing changed". Lines read `<id>: block -> step` (", trust kept" when re-trusted). End line: "N rewritten, M skipped. The old files are in ~/.reins/mods-backup/<stamp>." Then `reloaded(env, { lines })`. Exported mod files on disk are not rewritten: they keep loading through the alias.

Done when: the new test, mods-loader, mods-api, the guard pass.

### T6 (W3): step

Goal: `block` and `card` are one kind `step`. A step mod brings steps (`provides.steps`, a block `view`) or cards (`provides.cards`, card words in `view`), not both. `rank`: card mods 0, others 1. `after: ['test']`.

| File | Change |
|---|---|
| packages/server/src/mods/kinds/step.ts | one kind; `BLOCK_KEYS` `steps, ops, attrs, events, cards` |
| packages/server/src/mods/kinds/shared.ts | `viewProblems` reads `provides.steps` |
| packages/server/src/mods/loader.ts | doors `registerBlock`, `registerCard` -> `'step'`; `has('steps', ...)` :436, :472; `OWN_LIST` block-view -> `steps`; absent loop :802-806 by `provides.steps` |
| packages/server/src/questions/index.ts | key `steps` |
| packages/server/src/mods/types.ts | `Provides.steps` (was `kinds`) |
| packages/server/src/mods/actions.ts | `BRINGS` `{ key: 'steps', noun: 'step' }`; :356, :1221 `'step'`; :1862, :1898 `'steps'` |
| packages/server/src/mods/kinds-view.ts | :76 |
| packages/server/src/server.ts | :772 `list('step')`, only mods with `provides.steps` |
| packages/server/src/cli/run.ts | :83 |
| packages/server/src/session.ts | :1120 |
| packages/server/src/drive.ts | drop `provides.kinds` from the T4 rule if nothing old is left |
| 13 block + 3 `card-*` /mod.json | new form |
| packages/core/test/no-kind-branch.test.ts | `provided('steps')` for `kinds` |
| packages/core/test/setup-pack.test.ts | :94 `provides.steps` |
| packages/server/test/w43-step.test.ts | new |
| packages/server/test/m3-fix-c-guide-examples.test.ts | :579, :581 -> `kind === 'step'`, 16 |

Test first (w43-step.test.ts): kindIds has no `block`, `card`; a step mod with both `provides.steps` and `provides.cards` is refused; `/api/kinds` serves the same 13 step views and 3 cards; the import summary says "adds the step `ping`"; a saved playbook naming every bundled step kind (`say`, `run`, `gate`, `repeat`, `if`, `fork`, `end`, ...) and a `guard` card compiles with no diagnostic; a Customize copy of `say` still replaces it; the three common checks for an old user `block` (code, trusted), a data block (`turn`), and a `card`.

Done when: that test, toy-block, toy-block-import, toy-block-hostile, m2-fix-c, pack-customize, m3-fix-b-customize, m3-task-3-moves, m3-task-w-moves, mods-envelope, kinds-route, m3-fix-d-share, core setup-pack, app importSummaryKinds, m3-fix-c, the guard pass.

### T7 (W4): docs, counts, the Mods page

| File | Change |
|---|---|
| packages/server/src/mods/PACK.md | kinds, counts, words (step, test, skills) |
| packages/server/src/mods/README.md | sections at :41, :192, :315, :414, :428, :438, :590; a short "Old kind names" section with the section 1 table and `reins mods migrate` |
| packages/core/src/nodes/README.md | "block mod" -> "step mod" where it means the mod kind |
| packages/server/test/w43-kinds.test.ts | new |
| packages/server/test/m3-fix-c-guide-examples.test.ts | :585-586 words only if PACK.md wording changes |

Test first (w43-kinds.test.ts): `kindIds()` is exactly the 18 of section 1; `GET /api/mods` `kinds` is those 18 plus `skill`, each in its group as section 1 says, and every group of store.ts:60 has at least one; no bundled mod.json names an old kind or an old `provides` key (`upgradeManifest(raw, () => false)` gives no `from`); README and PACK.md name no old kind as a kind (grep for `"kind": "block"` and the 9 others).

Done when: that test, m3-fix-c, mods-api, app store.test pass.

## 4. Risks and the test that catches each

| Risk | Caught by |
|---|---|
| An old user folder stops loading | each merge task's check (a); the 66 test files with inline old manifests (F21) keep passing only if the alias works |
| An old export stops importing | each merge task's check (b); T0's skip-as-problem test |
| A saved playbook naming old step or condition ids breaks | ids never change; T4 and T6 compile a playbook naming every bundled step, test and card |
| A saved run pauses "saved with other blocks" after upgrade | T4's pinned `kindVersions` id list; F17: no `version` edits |
| Trust silently drops for a user code mod | T0 (in-memory upgrade keeps the hash), each merge task's check (c), T5 (re-trust only when trusted before, never when not) |
| Migration trusts code the user never trusted | T5 "never trusted stays untrusted" |
| The backup changes the folder hash | T5 checks nothing new is in the mod folder |
| A provider is checked before its wire is recorded | T0 rank test; T2 bundled providers load with no problem |
| A wire shows in the model picker or gets a key pill | T2 picker and `/api/state` checks; app store.test |
| The guard's name lists go empty after the `provides` rename, so it checks nothing | no-kind-branch.test.ts:136-138 fail on an empty list; T4 and T6 change `provided(...)` keys |
| Parallel builders clash on allow.json | the allow.json rule above: lead regenerates after merge |
| Kind-count tests weaken | m3-fix-c:576-588 updated per task with exact new counts; T7 pins the 18 kinds and their groups |
| A merged kind hides a sub-kind on screen | kinds have one label each; parts (skills) and shapes (test, step, provider) are fields of the manifest, checked by tables, not separate kinds |
| Load order of kinds changes the Mods page | T7 pins the order and groups |
| A new export does not load in an older Reins | not caught; old Reins is not supported for new files. Say so in the README section |

Not done: no "old kind names" notice on the Mods page (the loader reads old files silently; `reins mods migrate` is the tidy-up). Add one if users ask.

## 5. Lead fixes after the review (these win over the text above)

Review: E:/bench/w43-review-out/final.txt. Every builder reads its BLOCKING items that name its task.

1. **Kind files live in `packages/server/src/mod-kinds/`**, not `src/mods/kinds/`: every folder under `src/mods/` is scanned as a bundled mod (engines.ts:16, loader.ts:147-156). Read every `kinds/` path above as `mod-kinds/`.
2. **Keep `provides.conditions`.** Only the kind name changes (`condition`/`check` -> `test`). No `provides.tests`, no guard `provided(...)` change for conditions. T4 is smaller: drop its types.ts `Provides.tests`, questions/index.ts, actions.ts `BRINGS` key and guard rows; keep the `kind` door, `CORE_HELD`/`HOLDERS` only where they key on the kind name.
3. **Labels:** test "Playbook tests", step "Playbook steps" (the app already has the quoted word 'Steps', mods-api.test.ts:846-851 forbids kind labels as quoted app text). Update the planted example at mods-api.test.ts:841-843 in T6.
4. **The core pack loader** (core/test/pack.ts:64, server/test/pack-mods.test.ts:26) skips data mods by kind name `['vibe','goal','roles']`. T3 changes both to skip any mod with no `main` (not a list of kind names). T3 owns these two files.
5. **kind-groups.test.ts:** T1 rewrites it so `TABLE` holds old and new ids and checks `got[k] === TABLE[k]` for each served kind (no exact-set check yet). T7 drops the old rows, makes the match exact and pins the length at 19 (18 kinds + `skill`).
6. **F21 was wrong.** Tests read bundled `provides.kinds` or old kind names and would fail or quietly check nothing. Each task fixes the ones its merge breaks, and every name list read from manifests gets a non-empty check (`expect(list.length).toBeGreaterThan(0)`):
   - T3: no-style-literal.test.ts:31, kinds-w33:86, kinds-media:91-97, vibe.browser:24-27, mcp-hermes:52, skills-media:27.
   - T4: questions-cards.test.ts:113-125, :163, :206 where they read the kind.
   - T6: app views.test.ts:31, pack-mods.test.ts:61, :88, pack-customize.test.ts:419, m3-task-y-moves.test.ts:23, kinds-route.test.ts:237, toy-block.test.ts:157, :185, :279-286, :328, :352-358, :426, toy-block-import.test.ts:360-365, m3-task-w-moves.test.ts:60-102, nodes-registry.test.ts:31-36, m3-fix2-e2-n2:34, m3-fix2-e3-guide:58, mods-api.test.ts.
   - mods-loader.test.ts (:186, :1077, :1208-1280) is T2's in W1; later tasks that need a change there say so and the lead makes it on merge.
   - Problem words for an upgraded file may name the new key; add the old word in brackets, for example "`provides.steps` (was `provides.kinds`)".
7. **Old share files** (T6): actions.ts:1720 reads mod.json with plain `JSON.parse`; switch it to `parseManifest`, and :1743's `block ${name}` lookup to the brings word. Tests: an old share file (playbook plus an old block mod) still says "the mod X brings it"; two old mods bringing the same step are refused.
8. **MCP finder rows get no pool status** (T2, server.ts:486-493): a manifest with `paths` gets no status. T3's test checks a finder row has no status.
9. **Wires are not model providers in the app** (T2): one `isWire(row)` in providersStatus.ts, used at providersStatus.ts:76, :93, :97, Providers.tsx:181 and settings/providers.tsx:26 (add that file to T2). Keep the server words "`protocol` is `x`, which is not installed" (providersStatus.ts:44 matches them). No "Wires and other mods" wording change: those words are only in comments.
10. **Counts keep their split:** m3-fix-c:579/581 pin 13 step mods with `provides.kinds`/`steps` and 3 with `provides.cards`, not one merged 16.
11. **Migrate on renamed keys with trust:** T6 adds to mods-migrate.test.ts a trusted old `block` code mod migrated to `provides.steps`, still trusted.
12. **goal stays its own kind** (it feeds the /goal judge in the Playbooks group); the card mod kind folds into step mods as planned. Both are noted for the owner in the MR.
