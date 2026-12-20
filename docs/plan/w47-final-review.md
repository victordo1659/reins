**Verdict: merge after fixes.** Every tool path I traced goes through the rule check, an "ask" always waits for a person, and the rules mod cannot be removed or turned off. Two small things need fixing first. I did not run any tests.

## Checks

**Block for real** (all checked in code unless marked)
- **API loop, serial path:** the rule check runs before the card, and a block settles as a refusal (engine.ts:1041-1048).
- **Parallel read batch:** every call is checked in model order before the batch runs (engine.ts:1010-1021).
- **Subagents and kits:** the rules run first, then the kit, and a rule's block wins (session.ts:1149-1152).
- **One-off helper engines:** both get the rule check (session.ts:2137, :2403).
- **reins_call:** the check sees the inner tool (session.ts:430).
- **`reins run`:** it gets the same check, and an ask goes to the terminal (cli/run.ts:68-73, :88, :102).
- **CLI providers:** there is no separate CLI engine. `claude-sub` and `chatgpt-sub` use Reins' own loop (their mod.json files).
- **Scheduled, parallel and background chats:** they reach the same check through `getEngine` (session.ts:564-575). From reading only.
- **Path that skips it:** playbook command steps and conditions (drive.ts, cond-cmd, `runCommand`) are not tool calls, so no rule sees them. This is a limit, not a bug; see non-blocking item 2.

**No way out**
- **The rules file:** the file tools always refuse the Reins home, links included (paths.ts:195-199). Checked in code. The e2e test agrees (rules-e2e.test.ts:102).
- **Remove or turn off:** the mod is marked `required` (rules/mod.json:10). So remove answers 409 (actions.ts:890), and a hand edit of `disabled-mods.json` is ignored (loader.ts:659). Checked in code.
- **`reins mods` and the routes:** the fixed check asks a person (rules/index.ts:9, :30). It is a plain word match (`reins "mods"` gets past it), but that is harmless: `required` is what holds. Checked in code.
- **Ask means a person:**
  - Auto-approve, the fence and agent shortcuts all skip a `human` question (session.ts:477, :496, :500, :569, :1141).
  - The terminal `--yes` never answers a tool question (run-cli.ts:126).
  - A `reins ask` with no terminal answers no (cli-terminal.ts:20, :45).
  - Checked in code.
- **A Write through a link:** refused by the existing path check (paths.ts:198). Checked in code.
- **Editing mod files:** the bundled code can be edited if the open folder is the Reins install itself. That was already true for every bundled mod. From reading only.

**Fail closed**
- **Slow, huge or bad regex:** each pattern runs in a vm with a 50 ms limit and a 300 ms total. The command is cut to 10,000 characters, and a timeout or a bad pattern blocks (rules.ts:78, :91, :98, :106-107). Checked in code.
- **Broken rules.json:** every tool call is blocked (rules/index.ts:26). Checked in code.
- **A check or factory that throws:** it blocks (hooks.ts:134, :209; engine.ts:984). Checked in code.
- **Messages and Stop:** only PreToolUse and SessionStart can be hooked (loader.ts:549), and checks race Stop (hooks.ts:98-113). Checked in code.

**Path matching**
- Paths are resolved from the folder, made relative, switched to forward slashes and lower-cased on win32, glob included (rules.ts:82-85, :103). Checked in code.
- Links are not followed; see non-blocking item 1.

**The prompt block**
- It is built once per engine open (session.ts:924-929) and capped at 4,000 characters (rules.ts:141-152). Checked in code.
- Keys are hidden in the prompt block, block words and ask words (rules/index.ts:29, :31, :40), and on cards (drive.ts:218-219). Saves refuse a key (rules.ts:124). Checked in code.

**The page and the draft**
- Errors are shown: by the field, or through `say` (rules.tsx:65-66). Checked in code.
- Delete asks first and names the rule (rules.tsx:75). Checked in code.
- No em dashes in the W47 files (grep). Checked in code.
- The draft saves only on the owner's click (LearnLine.tsx:28-35). Checked in code.
- The lead's placeholder index.ts is gone; rules/index.ts is real. No mod names were found outside their folder (grep).

## BLOCKING

1. **A broken rules.json cannot be fixed where the message says.**
   - **Evidence:**
     - The words are "Fix it on the Rules page." (rules/index.ts:16).
     - But every write answers 409 while the file is broken (rules/index.ts:79, :87), so the page cannot repair it.
     - A PUT can also write a file that `readRules` then rejects: `validate` never checks `on` or `folder` (rules.ts:117-138, compared with :50-51). One `PUT {on:"yes"}` blocks every tool. Checked in code.
   - **Fix:**
     - In `validate`, require `on` to be a boolean and `folder` to be a string.
     - Change the words to `rules.json cannot be read: <why> Fix the file by hand: <path>.`
     - Test both in rules-mod.test.ts.
2. **A test turns itself off by reading engine.ts.**
   - **Evidence:** `it.skipIf(!engine.includes('human: true'))` (rules-e2e.test.ts:116-118). It runs today, but a refactor that drops that text skips it silently.
   - **Fix:** remove the skipIf and its comment, and add `expect(q.human).toBe(true)`.

## Non-blocking

1. **Path rules do not follow links.** The rule sees the path as written, not the real path the tool opens (rules.ts:82-85, compared with engine.ts:588-591). A link to `secret/` gets past `secret/**`. The shell can already read it, so this is low risk. If you want it closed, call `fs.realpathSync` in `relOf` inside a try.
2. **Unstated limits.** Say on the page and in the README that:
   - playbook command steps and conditions are not checked;
   - `reins run` gets no rule words in its prompt.
3. **The page is missing the Glob/Grep line.** The review asked for it next to the shell line (rules.tsx:131); only README.md:575 has it.
4. **Out-of-date docs:**
   - README.md:550 still says an ask blocks in `reins run`, but it now asks.
   - README.md:573 says the fixed check is why the agent cannot remove the mod; `required` is the real reason.
   - PACK.md:20 says there are two required mods; there are now three.
5. **Page and draft wording:**
   - A rule with no check shows "Block" (rules.tsx:101); show "Prompt only" instead.
   - The draft shows a raw regex as "Check:" (LearnLine.tsx:43).
   - The check comes from the first words, not the edited ones (LearnLine.tsx:26 and :42).
   - "Save and block" can block the very command the rule tells the agent to run (T6 report).
6. **Time budget:**
   - When the 300 ms total runs out, the block names whichever rule was next (rules.ts:98, :107).
   - A new vm context per pattern (rules.ts:78) can approach 300 ms with 100 rules on a slow machine and block a fine call. One context per call would fix it.
7. **Duplicated constant:** `MAX_RULES` is in rules/index.ts:12 and rules.ts:21. Export one.
8. **Tests that prove less than they say:**
   - The e2e uses a simpler pattern than the plan's example (rules-e2e.test.ts:15).
   - The Write refusal check uses a loose regex (rules-e2e.test.ts:111).
   - The `reins_call` ask test calls `onApprove` directly with `human` already set (session-rule-ask.test.ts:118). So the path from the engine to the card is not tested for `reins_call`.
9. **Try it with no folder:** it checks against the server's own folder (rules/index.ts:74).

## Unverified

- That the tests and guards pass (nothing was run).
- What happens when the owner imports a user mod named `rules` that registers no hooks. The loader says the built-in stays registered underneath; I did not trace it.
- That scheduled and parallel-track chats are built only through `getEngine` and the subagent path.
- The hand edits to `no-kind-branch.allow.json` (T1 and T3) against the lead's allow-list commit.