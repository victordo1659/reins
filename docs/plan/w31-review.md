**Verdict: approve with fixes**

Nearly every fact in section 0 is true. A few line numbers are a little off (see the notes at the end). The design meets the four links and the owner rules in shape. But it has write-safety holes, a "hard job" signal that fires on small work, one link (patching a skill inside a playbook run) that cannot work as written, and two paid-check problems.

## BLOCKING fixes

1. **Writes can follow a link out of the skills folder.** At the top of `<home>/skills`, a skill folder may be a link (`skills.ts:116`, `links` is true for home), and `readSkill` resolves it with realpath (`skills.ts:170`). So a patch on a linked home skill writes into `~/.claude/skills` or the Hermes folder. A `references/` folder that is itself a link can lead outside too.
   - Change in D3 and T3: for `patch` and `file`, refuse unless `fs.lstatSync(skill.dir)` is a real folder (not a link) and `real(skill.dir)` is under `real(<home>/skills)`.
   - Also refuse unless the realpath of the target's parent folder is under `real(skill.dir)`, and an existing target is a plain file (`lstat().isFile()`).
   - Tests: a linked home skill is refused, and a `references` link that points out is refused.

2. **Patch home skills only.** `.claude/skills` in a project is Claude Code's folder (`mods/skills-project/mod.json:10`). That makes D3's line "Reins never writes into another app's folder" false. It also goes against D3 reason (2), "no project files without asking."
   - Change: writable means `source === 'home'` (plus fix 1). Drop `Skill.writable` from T2, T3 and T4.
   - For a project skill, the agent edits the file with its normal tools and normal approval.

3. **`reins_skill` is refused during a playbook run.** `CALLS` runs after `if (run) return BUSY_CHAT_WORDS` (`session.ts:1785`). So a step skill (D1) that turns out wrong can never be patched in the run where it fails.
   - Change in T4: handle `reins_skill` before the busy check, as `reins_memory` is handled (`session.ts:1777`).
   - Change in T6: `bigJobNote` returns `[]` while `run` is set. Run steps borrow the chat session (`session.ts:1307`, `session: lent`), so today the note can fire at a step's final answer.

4. **The D4 "hard" signal fires on small work.**
   - A shell exit that is not 0 counts as `error: true` (`loop/shell.ts:192`, `loop/engine.ts:903`). So a 5-call read-only answer with two missed greps gets the skill note. That breaks "never for small one-off work", and it repeats the Knowl "trap" ask in the same note.
   - Probe A will likely use fewer than 5 calls, so the end note cannot fire there.
   - Change: hard means a skill or skill-playbook was loaded in this job and at least 1 error result came after it, with no call minimum. Drop the "2+ errors" branch. Pitfalls with no skill go to Knowl, as D3 reason (3) says.
   - Read "loaded" from `data.tool` (`reins_load` or `reins_call`) and `data.input.id`, resolved through `resolve()`. The row's own `id` is the call id, and a bare name also resolves (`finder.ts:284`).
   - Update the T6 cases to match.

5. **CRLF.** An exact `old_text` match misses on a CRLF SKILL.md, which is common for skills on Windows or copied from Hermes or Claude Code.
   - Change in T3: if the file has `\r\n` and `old_text` has none, match with `\n` turned into `\r\n`, and write `text` the same way. Keep a leading BOM.
   - Add a CRLF test.

6. **Check before writing, and guard against lost updates.**
   - Change in D3 and T3: drop write-then-roll-back. Build the new bytes, check them in memory, then rename.
     - SKILL.md: use a pure `skillTextProblem(text, folder)` carved out of `skillAt` (`skills.ts:89-102`), exported by T2.
     - playbook.reins.md: use `saveCheck`.
   - Keep `saveSkill` fully sync. Just before the rename, read the file again and refuse if it changed: "The skill changed meanwhile; load it again." This covers two sessions sharing a home.
   - Write the temp file in the target's own folder with a dot name. A rename across drives fails (project on E:, home on C:), and dot names are skipped by the scan and by the file list (`skills.ts:113`, `:184`).

7. **Template names make duplicate ids.** The chat's playbook list merges workflows and templates (`session.ts:1843`), and a duplicate id makes `resolve` return "More than one item" (`finder.ts:283-285`).
   - Change: T2's `skillPlaybooks` drops names held by workflows (both scopes) or templates. T3's `playbookNames` uses the same set.

8. **T2 and T3 both need `skills.ts` in Wave A.** T3 needs a `skills.ts` export (fix 6), but T2 owns that file in the same wave, and the plan's rule then makes T3 stop.
   - Change: T2 adds the export. Move T3 to Wave B, before T4.

9. **T1's red check is not red.** `validate` accepts the union of all kinds' attrs (`validate.ts:35`). With subagent still declaring `skills`, putting back phase alone still accepts `skills:`.
   - Change: the red check puts back both `phase/index.ts` and `subagent/index.ts`. Or it tests phase's `early` check (6 names on a phase gives an error) and puts back phase only.

10. **Paid check B rewards the wrong behaviour.** "Add input checks to three functions" is a one-off job, so a well-behaved agent should not save it as a reusable playbook. With "do not change the prompt", the check then fails for doing the right thing.
    - Change: make the job repeatable by nature, for example: "Every new module in lib/ gets the same treatment: a TypeError check and a test. Do it for a.js, b.js and c.js; new modules will need the same."

11. **Paid check cleanup misses B's skill.** The agent picks B's skill name, so removing only `w31-probe-*` leaves it in the real `~/.reins/skills`, where it shows in every later chat.
    - Change in T7: list `~/.reins/skills` before and after, remove every folder the runs added, and name them in the report.

12. **The agent's saved playbooks leave the Playbooks page.** Today, "save this as a playbook" writes `<home>/workflows`, which shows on the Playbooks page and opens in the editor. After W31, the only path is a skill folder, which is on neither (Q10).
    - Change: add this to spec section 3 as an owner question, with default "accept for W31". Say it in `40-save.md` too.

## Non-blocking notes

**Line references**
- Section 0 facts check out. A few line numbers are off: `bigJobNote` is `session.ts:1804-1822` (1795 is where its constants start), and `compileTurn` runs to `compile.ts:99`, not 87. The `palette.ts:73` cite is `packages/server/src/palette.ts:73`, not the app's `palette.ts`.

**Hermes**
- The Hermes folder is readable now: `hermes-agent/tools/skill_manager_tool.py`. It confirms the spec's points: description at most 1,024 chars (`:109`), the four folders (`:113`), and fuzzy patch (`:548-551`).
- The spec leaves out four things Hermes has:
  - a 100k-char cap on SKILL.md (`:110`)
  - a 1 MiB cap per file (`:111`)
  - a check that the resolved path stays inside the skill folder (`:390-392`)
  - a guard that a file must be read before it is written (`:409-414`)

**Smaller safety and format points**
- Cap the SKILL.md text at AGENTS_MAX (20,000 chars), so a saved skill is never cut when loaded (`skills.ts:57-60`).
- Drop "Browse" from the taken-name check. The chat's skill list never scans Browse sources (`skills.ts:130-131`, 3.4 s a call), and Add already refuses a clash (`actions.ts:483`).
- Windows device names (`con`, `nul`, ...) pass `SKILL_NAME`. Reuse `DEVICE_NAME` (`run-cli.ts:316`) for skill names and file path parts.
- Call `yaml.stringify` with `lineWidth: 0`, so the description stays one line for simple parsers.
- Keep scripts that start with `#!` executable (`session.ts:2075`).
- Update the comment at `session.ts:1741`: "a save writes inside the folder" is no longer true for `reins_skill`.
- The 1,500-char cap is tight. `reins_save_playbook`'s schema alone is about 700 chars, so keep field descriptions short.

**Skill-folder playbooks (D2)**
- When `text` is a whole `.reins.md`, write the plain steps (`stepsIn`) into SKILL.md, not raw playbook syntax.
- A skill-folder playbook's know-how is cut to 2,000 chars (STEPS_MAX). Use the `readSkill` body instead, which allows 20,000.
- A broken `playbook.reins.md` hides the skill from both rows (`finder.ts:93` drops broken playbooks, and T2 drops the skill row). Keep the skill row when the playbook is broken.
- Respect `disable-model-invocation` for skill-folder playbooks.

**Step skills (D1, T5)**
- Simpler: drop D1's start-of-run refusal. It needs code in two places (the chat and `reins run`), and the run-time "not installed" line already covers it.
- Pass `skillText` once, through `runOptions` in `drive.ts:237`, which both the chat and `reins run` use. Add `drive.ts` to T5's files.
- Key the "already sent" set by `t.sessionId`, not by track. A track's session can close and reopen (`run.ts:913`, `:1905`).

**The end-of-job note and task split**
- `bigNoted` and `findNoted` live in memory only, so after a restart the skill part can fire again in the same chat. Add a `ponytail:` comment.
- T4 and T6 both edit the note wiring and `session-helpers.test.ts`. Let T6 own the `:789` wiring and `bigJobNote`. T4 only fixes the assertions that break when the old tools go (`:213`, `:218`, `:236`, `:254`).

**What holds as designed**
- No cache breaks: skill text goes in the step's turn text, and the fixed tool spec is static.
- Key refusal, auto-approve, one save tool, keeping the name "playbook", and nesting guards all hold.