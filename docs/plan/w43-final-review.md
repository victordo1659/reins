I recommend **do not merge** yet. There is one trust bypass (an MCP mod can run a command with no trust prompt) and one wire leak in the app. Both fixes are small. Everything else on the checklist holds up.

## BLOCKING

**1. An MCP mod with `paths` can run a command with no trust.** Checked in code.
- `mod-kinds/mcp-server.ts:9` sets `runs` to false whenever `paths` is set. Then `:23` checks only the paths, so extra keys like `command`, `url`, `env` or `keys` are never refused. `trustLines` (`:12`) returns nothing.
- So the loader never asks for trust: `loader.ts:647-649` only does when there is `main` or `runs` is true. The mod also shows "no code": `loader.ts:584` and `actions.ts:1378`.
- It is still registered as `mcp-server`. `server.ts:468-471` lists every such mod that has a `command` or `url` and gives it to the MCP pool, which starts it. The pool has no trust check of its own (grep of `mcp*.ts`).
- The Mods row hides it too: `server.ts:490` gives a mod with `paths` no status.
- So a user folder or a shared export with `{"kind":"mcp-server","order":1,"paths":[{"path":".mcp.json"}],"command":"x.exe"}` runs `x.exe` with no prompt. An old `mcp-source` file with a stray `command` key does the same once it goes through the alias. Before W43 the finder was its own kind, which the server list did not read.
- **Fix:**
  - In `mcp-server.ts:23`, when `paths` is set, refuse each of `command`, `url`, `transport`, `headers`, `env`, `keys`, `tools` and `timeout`, with words like "a finder lists servers; it cannot be one".
  - Also skip any manifest with `paths` in `server.ts:468`, as a second guard.
  - Add a test to `w43-skills.test.ts`: such a folder gets that problem, `mcpServers()` does not list it, and its import preview has a problem.

**2. Wires without `main` still show as providers in the app.** Checked in code.
- The server rule (`mod-kinds/provider.ts:75`) treats a mod with no `models`, `baseUrl` or `protocol` as a wire, so old data-only `protocol` mods count.
- The app rule (`app/src/providersStatus.ts:41`) also requires `main`. So an old data-only `protocol` folder loads with no problem on the server (`provider.ts:102-104`), but the app calls it a provider.
- It then shows in Settings > Providers (`settings/providers.tsx:26`) and gets a key pill (`store.ts:94`).
- **Fix:** make the app rule the server rule (drop the `main` clause). Give the bare provider rows in `app/test/store.test.ts` and `providersStatus.test.ts` some `models`. Add an app test for a wire row with no `main`.

## Checklist

**Only the 18 kinds are registered.** Checked in code. There are 18 `registerKind` ids under `mod-kinds/`. They are pinned by `w43-kinds.test.ts:57` and `mods-kind-files.test.ts:38`, and `w43-kinds.test.ts:62` pins the 19 served kinds and their groups.

**No reader asks for an old kind name.** Checked in code. Every old-name string left in server and app code means something else:
- **Finder's word:** `finder.ts:188` and `:256` (`'block'`).
- **Hook decision:** `hooks.ts:121` and `loop/engine.ts:993` (`'block'`), `:1095` (`'card'`).
- **Tag place:** `tags.ts:8` and `:87` (`'card'`).
- **A template's `needs`:** `agent-tools.ts:260` and `:335`, `finder.ts:110`, `template.ts:16`, `safety-types.ts:67`, `templates.ts:11` (`'check'`).
- **CLI, memory or attribute names:** `cli/check.ts:6`, `memory.ts:170`, `memory-knowl`, `job-rules` attrs (`'check'`).
- **The provider's `protocol` field:** `actions.ts:724`, `:749`, `:834`, `:1360`; app `providerForm.ts:120`, `Providers.tsx:67`.
- **Problem words only:** `provider.ts:99` ("built-in protocol").
- **The skills part key:** `skills.ts:50` (`'guidance'`).
- **Nouns of `provides` keys:** `actions.ts:333-334`.
- **App canvas target and budget meter:** `CanvasView`, `keys.ts`, `menus.ts`, `RunLine.tsx`, `runState.ts` (`'block'`).
- **App graph node role:** `graph.ts` (`'check'`).

**Old files keep working.**
- **Old user folders:** a test that would fail exists for each old kind.
  - protocol: `w43-provider:135`
  - condition and check: `w43-test:128`
  - block, data block and card: `w43-step:72`, `:90`, `:99`
  - the five skills and MCP kinds: `w43-skills:113`
- **Old exports:** tested for protocol (`w43-provider:146`), condition and check (`w43-test:144`) and block (`w43-step:160`). No export test for the five skills and MCP kinds (see non-blocking).
- **Old share file:** `w43-step:169` and `:178`; the code now reads it with `parseManifest` (`actions.ts:1720`).
- **Saved playbooks naming step and condition ids:** `w43-step:123`, `w43-test:112`.
- **Trust hashes:** kept before migrate (`w43-provider:154`, `w43-test:153`, `w43-step:187`) and after it (`mods-migrate:35`, `:51`).
- **Saved runs' kindVersions:** `w43-test:120` pins the 27 ids. `drive.ts:233` now picks mods by what they list in `provides`, not by kind name. That the 27 match the old set is from reading only.

**Wires never show as model providers.** Checked in code.
- **Server:** `/api/state` uses `providerViews`, which goes through `manifestOf` and skips wires (`engines.ts:68-71`, `:373`). Login (`cli/login.ts:19`), doctor (`doctor.ts:61`) and `resultAccepts` (`server.ts:768`) skip them too.
- **App picker:** the welcome list skips wires (`ModStore.tsx:134`).
- **App Settings > Providers and key pills:** covered by the app rule, except the gap in item 2.

**Migrate command.** Checked in code (`mods/migrate.ts`).
- **Backup:** written first (`:50`). Tested at `mods-migrate:46-47`, including that nothing new lands in the mod folder.
- **Temp file and rename:** `:51-52`.
- **Restore on failure:** `:54`. Not tested.
- **Re-trust only what was trusted:** `:44` and `:59`. Tested at `:35`, `:51`, `:63`, `:71`.
- **Link folders:** skipped at `:29` and `:33`. Only the folder link (a junction) is tested (`:78`), not a `mod.json` link.
- **Second run:** says "Nothing to change." and writes no backup. Tested at `:94`.

## Non-blocking
- **A broken user provider now passes silently.** A `provider` file with no `models`, `baseUrl` or `protocol` (for example a typo like `baseURL`) now loads as a wire with no problem. Before, it got "`models` must be a list". Consider a problem for a wire that has no `main` and did not come through the alias.
- **No export tests for the five skills and MCP kinds.** `w43-skills` has no `reinsMod: 1` preview test for them, and the `guidance` nesting is only checked on a folder. They use the same `parseManifest` path as the tested kinds.
- **Restore on failure and a `mod.json` link are untested in migrate.** If `setTrust` throws at `migrate.ts:59`, the file is already rewritten and the error goes up unworded.
- **Door message lost a distinction.** A step mod calling `registerCard` now gets the `provides.cards` words instead of the "is for X mods" words (T6 report). It is still refused.
- **Duplicated helper.** `aliases.ts:27` copies `isObj` from `mod-kinds/shared.ts`.
- **Old wording and examples left.** The problem at `provider.ts:99` still says "protocol" where the app says "wire". `m3-fix-c-guide-examples.test.ts:28` still shows an old-form example (T6 report).
- **Tests written after the code in T2 and T6.** Their new tests never ran red; the old assertions that failed stand in for that.
- **Not weakened.** The `mods-aliases` "no-op on the real registry" test became "an old block is upgraded". The no-op case is still covered by the `live` stub. `kind-groups` is exact again (19).

## Unverified
- **No git diff.** I could not run it, so the old-versus-new assertion comparison comes from the builders' reports. I did not check each of the roughly 30 test files T6 edited.
- **Old sources.** `E:/coding/reins` is older than 28861a0. I used it only to confirm that the old `protocol` kind accepted anything (validate returned no problems).
- **allow.json.** Every report says the guard passed with no change; I did not read the entries.
- **Not run.** No tests, no browser tests and no build.