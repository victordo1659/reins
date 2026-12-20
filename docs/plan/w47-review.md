**Verdict: build after fixes.** Waves and file tables are sound, and most code facts hold. Five safety gaps need fixing first: each would make "block for real" false in a way the owner can hit.

## Code facts

Checked in code and true:
- hooks.ts:9-20, :48, :53-61, :88-138 (fail closed at :115, redaction at :108)
- server.ts:517-526, :685, :749
- session.ts:415-439, :486-512, :547-551, :563-573, :922-927, :968-973, :1134-1150, :2320-2323, :2647-2650, :2724-2741
- engine.ts:572-614, :943-951, :976-987, :1005-1069
- types.ts:64-68, :443-468
- drive.ts:26, :207-222; fake-engine.ts:17-26
- run-cli.ts:25, :125-129, :204; cli/run.ts:80-81 (no `preTool`, so the gap is real)
- claude-sub/mod.json:10; loader.ts:535-545; mod-kinds/tool.ts:16
- system.ts:36-49; rows/engine.tsx:84; settings/index.ts:16-22; Section.tsx:21; chat-search/index.ts:29

Wrong:
- Plan line 63, "One-off ask engines (`:2132`, `:2398`) deny every tool": false (checked in code). They only deny through `onApprove`. A read inside the folder never asks (engine.ts:601-603), and `readOnly: true` (session.ts:2133) is never read by the loop. A grep of `packages/server/src/loop` finds no `readOnly`. So reads run there with no `preTool`.
- Plan line 90, "no token for `/api/rules`" from the shell: misleading (checked in code). The `reins` CLI reads the token itself (cli-host.ts:37-42, :152). See blocking item 1.

## BLOCKING

1. **The agent can turn the rules off through the shell** (checked in code).
   - `reins mods remove rules` goes to `DELETE /api/mods/rules` (cli/mods.ts:76-77). Built-in mods can be removed (actions.ts:847 tells the owner to "Remove it").
   - The shell word scan (shell.ts:66, :71) only catches `.reins`, `secrets.json`, `logins/` and `REINS_HOME`, so this command passes.
   - With auto-approve on, it runs without a card. All rules are gone.
   - **Fix:** in T4, add a fixed check that is not in rules.json and cannot be turned off. It sends a `human` ask for any shell command matching `\breins(\.cmd|\.exe)?\s+mods\b` or `/api/(rules|mods)`. Add an e2e test: with auto-approve on, `reins mods remove rules` gets a card and the mod stays on.
2. **A rule's "Ask" is skipped for Reins agent tools and kits** (checked in code).
   - `onApprove` sends any request with `agent` to `agentApprove` (session.ts:567).
   - `agentApprove` skips the card when the tool is read-only, quiet, already asked, a memory tool, or when auto-approve is on (:2080). It never reads `human`.
   - In a subagent with a kit, `kit.approve` says yes to allowed tools (:1139, :2322).
   - So a rule that asks on `reins_call`, a memory tool or an MCP tool is answered with no person.
   - **Fix:** in T3 step 3, when `r.human` is set, skip `agentApprove` and `kit.approve` and go straight to `askTool(io, r, ...)` (plain `io`, not `toolIo`). Add a test: an ask rule on a `reins_call` MCP tool with auto-approve on waits for a person.
3. **The one-off helper engines skip PreToolUse** (from reading only; the missing `readOnly` check is checked in code).
   - **Fix:** in T3, give session.ts:2132 and :2398 the hook `preTool` (`hookMembers().preTool`).
   - Fix the fact on plan line 63, and add a "one-off helper" row to the risks table.
   - Add a test: a path rule on `secret/**` blocks a Read made by that helper.
4. **A path rule is easy to get around** (from reading only).
   - The rule sees the input as the model wrote it (engine.ts:987), not the resolved `target.abs` (:591).
   - These forms may slip past a glob made relative with `relPath`: `./a/../secret/x`, `.\secret\x`, `SECRET/x` on Windows, an absolute path.
   - **Fix:** in T2, run `path.resolve(cwd, p)`, then `relPath`, then forward slashes, and lowercase on win32 before the glob. Add a test for each of those four forms.
5. **The e2e test runs `npx`** (from reading only).
   - With no local bin, `npx` may go to the npm registry: network access, slow and flaky.
   - **Fix:** in `rules-e2e`, use plain `vitest run ...` with a fake `vitest.cmd` shim on PATH. Keep `npx vitest run` only in the T2 matcher tests.

## Non-blocking

- **Slow regex, total time.** T2 caps each pattern at 50 ms, but 100 rules x 3 fields can still freeze one call for up to 15 s. A sync `vm` call cannot be raced with Stop, so T1's "slow check returns at once on Stop" test cannot pass for a regex. Add a total budget per call (for example 300 ms, then a block) and test it with 100 bad rules. Build each regex inside the vm context from its source text rather than passing in an outside RegExp.
- **T6 "Saved."** LearnLine (LearnLine.tsx:8-26) is not a `Section`. Say it uses `useSaved` from settings/Section.tsx. Also say T6 adds no CSS, or give it a CSS file of its own: settings.css belongs to T5 in the same wave.
- **T6 remove ops.** `rule: c.text` at :2740 must skip `op: 'remove'`, which has no text. Use the redacted `safe[i].text`.
- **T5 broken-file test.** Add a test that the `{ rules: [], error }` from a broken rules.json is shown on the page.
- **CLI route host.** T1 step 3 should say which host the CLI passes to the factory, since there is no server routeHost there: `{ dir, redact, has, chat: () => undefined, findText: () => [] }`.
- **Command hooks in `reins run`.** T1 also makes command hooks run in `reins run` for the first time. Say so in the README.
- **Display change.** rows/engine.tsx:84 "starts with `Blocked by`" also changes how `Blocked by Reins:` refusals look. No test matches `refused: Blocked` today (checked).
- **Glob and Grep.** A path rule does not see files under a folder that Glob or Grep is given. State that on the page next to the shell line.

No file collisions within a wave (checked against the tables): T1 and T3 share cli/run.ts, T1 and T4 share the README, and T3 and T6 share session.ts, each pair in different waves.