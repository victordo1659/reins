# W43 T7 report

## Files changed
- packages/server/src/mods/PACK.md: kinds, counts and words (step, test, card); examples use `"kind": "step"`, `"test"`, `provides.steps`.
- packages/server/src/mods/README.md: wire section, "Step and test mods", data steps, skills mods (look, folders, vibe), MCP finder; new last section "Old kind names" (the table and `reins mods migrate`, and a line that new files do not load in an older Reins).
- packages/core/src/nodes/README.md: "block" -> "step" where it means the mod kind and the guide names.
- packages/server/test/w43-kinds.test.ts: new.
- packages/server/test/kind-groups.test.ts: old rows dropped, exact match, length 19.
- packages/server/test/m3-fix-c-guide-examples.test.ts: the three guide fixtures (`ping`, `exists`, `noshell`) now use the new kind words, `provides.steps`. Needed because that test checks the guide byte for byte. The pack counts (13 / 11 / 3 / 30 / "29 of them say") are unchanged.

## Tests run
- w43-kinds: 4 pass. Before the doc edits: 3 pass, 1 failed (README and PACK.md still named old kinds).
- kind-groups: 2 pass (it was loosened by T1; now exact).
- m3-fix-c-guide-examples: 23 pass. After the PACK.md edit and before the fixture edit: 22 pass, 1 failed (PING_MOD not in PACK.md).
- mods-api: 62 pass.
- Guards: core no-kind-branch 30, no-style-literal 10, no-cli 3, no-emdash 1, no-login 13, no-memory-name 4, no-provider-name 3: all pass. No allow.json change was needed.
- app store.test: 14 pass.
- tsc `-p .` and `-p packages/app`: clean. eslint on the three changed test files: clean.

## Done differently
- Left alone in the README: the finder's word "blocks" in `reins_find`, the `blocks/` playbook folder, and "the Share file" words; they are not the mod kind.
- The README test cuts the text at the "Old kind names" heading, so that section is last and may name old kinds.
- w43-kinds.test.ts has LF line endings (new file); the other files keep their endings.
- Not run: the browser tests (no app code changed).
