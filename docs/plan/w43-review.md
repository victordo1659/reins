**Verdict: build after fixes.** The design holds up. Parsing old names once in `parseManifest` is the right place, trust is safe because hashes cover file bytes, and saved playbooks are safe because no ids change. But the plan has eight blocking gaps: builders would trip on some, and some tests would quietly stop checking anything.

**Code facts.** I checked F1 to F18 and F20 in code and they hold. These are confirmed: 25 `registerKind` calls, the 13/11/3/4/5/2/2/1/1/3 bundled counts, loader.ts:96/652/655/760-764/802-806, the doors at :431-460, `hashFiles` at :196, drive.ts:232, actions.ts:89-103/331-335/544-568, server.ts:1392. F19 (allow.json counts) is from reading only. There is one small miss: questions/index.ts:33 also lists the keys, not only :34 (checked in code).

## BLOCKING

1. **The `kinds/` folder would show up as a broken built-in mod** (checked in code). `BUNDLED_MODS` is `src/mods/` (engines.ts:16). `scan` takes every folder there (loader.ts:147-156). A folder with no mod.json is listed with the problem "mod.json is missing" (loader.ts:132, :591). mods-loader.test.ts:1080-1085 expects no problems, so T1 cannot pass its own done-when.
   Fix: put the kind files in `packages/server/src/mod-kinds/`, outside `mods/`.

2. **The core pack loader skips data mods by kind name** (checked in code). core/test/pack.ts:64 and server/test/pack-mods.test.ts:26 skip `['vibe','goal','roles']`. Once T3 makes vibe-default a `skills` mod with no `main`, pack.ts:67 throws, and every core test that calls `registerPack` fails.
   Fix: add both files to T3. Skip `['skills','goal','roles']`, or any mod with no `main` that is not a step mod.

3. **kind-groups.test.ts collides in W1 and fails at the end** (checked in code). The exact `TABLE` at :15-21 must be edited by both T2 and T3 in the same wave. After T7 there are 19 rows, so the `>20` check at :55 fails.
   Fix: T1 rewrites the test. `TABLE` holds both old and new ids, and the test checks `got[k] === TABLE[k]` for each served kind. T7 removes the old rows, makes the match exact again and pins the length at 19.

4. **F21 is wrong: many tests would break or quietly check nothing** (checked in code).
   - **These would quietly pass while checking nothing:** they read the bundled `provides.kinds`, `provides.conditions` or an old kind name with `?? []`, or use `indexOf` returning -1.
     - app views.test.ts:31
     - pack-mods.test.ts:61, :88
     - pack-customize.test.ts:419
     - m3-task-y-moves.test.ts:23
     - kinds-route.test.ts:237
     - no-style-literal.test.ts:31 (`kind === 'agent-style'` gives an empty list)
     - toy-block.test.ts:352 and :355-358
   - **These would fail loudly, and no task lists them:**
     - m3-task-w-moves.test.ts:60-102
     - nodes-registry.test.ts:31-36
     - m3-fix2-e2-n2:34, m3-fix2-e3-guide:58
     - questions-cards.test.ts:113-125, :163, :206
     - toy-block.test.ts:157, :185, :279-286, :328, :426, and toy-block-import.test.ts:360-365. Problem words for an upgraded file now name `provides.steps` and "a step mod".
     - kinds-w33:86, kinds-media:91-97, vibe.browser:24-27, mcp-hermes:52, skills-media:27
     - mods-loader:186, :1077, :1208-1280
   - Fix: list each file in the task that breaks it (T3, T4 or T6). Every name list read from manifests gets a non-empty check. mods-loader.test.ts is T2's file in W1, so the lead makes T3's edits there after the merge.

5. **The label "Steps" fails a test** (checked in code). mods-api.test.ts:846-851 forbids kind labels as quoted text in the app, and the app already has `'Steps'` at DraftPlaybook.tsx:231 and commandBar.ts:45. The planted `'Blocks'` example at :841-843 also stops matching.
   Fix: use the label "Playbook steps", and add mods-api.test.ts to T6.

6. **Old share files lose their step and condition lines** (checked in code). actions.ts:1720 reads mod.json with a plain `JSON.parse`, so once T4/T6 rename the keys, the brings check misses old `provides.kinds` and `provides.conditions`. actions.ts:1743 looks up `block ${name}`, and T6's change of the word to "step" breaks that lookup silently.
   Fix: T6 switches :1720 to `parseManifest` and :1743 to the brings word. Add tests: an old share file (playbook plus an old block mod) still says "the mod X brings it", and two old mods bringing the same step are refused.

7. **Finder rows would get a server status** (checked in code). server.ts:486-493 gives every `mcp-server` row a pool state, so `mcp-claude-code` would show one even though it never runs. server.ts belongs to T2 in W1.
   Fix: add "a manifest with `paths` gets no status" at server.ts:488 to T2's table. T3's test checks that a finder row has no status.

8. **T2 misses app code that would treat a wire as a model provider** (checked in code).
   - settings/providers.tsx:26 lists every enabled `provider` row, so wires would appear in Settings > Providers.
   - providersStatus.ts:76 (`canEdit`), :93 (`usedBy`), :97 (`nextDefault`, which could pick a wire as the next default).
   - Providers.tsx:181.
   - Fix: one `isWire(row)` helper in providersStatus.ts, used in all of these. Add settings/providers.tsx to T2's table.
   - Also, providersStatus.ts:44 matches the server's words "`protocol` is `x`, which is not installed", so T2 must keep that wording.

## Non-blocking

- **Keep `provides.conditions`** (checked in code). The key `tests` is also a condition name on the guard's list (no-kind-branch.test.ts:137). Every new `'tests'` or `tests:` line would need an allow entry, and cond-tests would read `provides.tests: ["tests"]`. Renaming only the kind avoids both.
- **Goal words is a plainly redundant kind left unmerged** (from reading only). It is a data text pack exactly like vibe, which the plan does fold into skills. Merge it as a `goal` part, or give a stronger reason. Also, "Tests" sits next to the runner label "Test runners", which reads confusingly.
- **T6's merged count weakens a test** (checked in code). Changing m3-fix-c:579/581 to "16 step mods" loses the split. Pin 13 with `provides.steps` and 3 with `provides.cards` instead.
- **Migrate has no test for renamed keys with trust** (from reading only). No test runs `reins mods migrate` on a trusted old `block` or `condition` code mod. Add one in T6 (T4 runs in the same wave as T5, so it cannot touch that test file).
- **T1's note on Mods page order is wrong** (checked in code). `block` and `skill-source` also move, not only the five kinds it names.
- **Problem lines for old files name keys the file does not hold** (checked in code). For example, a file with `provides.kinds` gets a line about `provides.steps`. Consider adding the old word in brackets.
- **T2's wording change has nothing to change** (checked in code). "Protocols and other mods" exists only in comments (Providers.tsx:176, providersStatus.ts:102).
- **The card question is still open.** The plan folds the card mod kind into step mods; the owner should confirm that is what "a step that asks you" meant.
- **Readers the plan did not list are harmless** (checked in code). fetch/index.ts:35/48, media/index.ts:35/134 and session.ts:2117/2377 look providers up by id, so a wire never matches.