# W31 T3 report: the save module

Done. 24 new tests green, tsc clean, eslint clean on the four files. No git add, commit, stash, checkout or reset.

## What changed
- `packages/server/src/skill-save.ts` (new): `saveSkill(input, { home, skills, playbookNames, has })` returns `{ refused }` or `{ done, name, action }`. Fully sync. Actions create, patch, file, playbook.
  - Fields are checked per action; an unknown field, action or a wrong type is refused in words. Keys are checked first over every string (fields, file names, file texts) with `KEY_IN_SKILL`.
  - Name: `SKILL_NAME` and not `DEVICE_NAME`; every part of a file path not `DEVICE_NAME`.
  - create and playbook: taken name (any found skill, shadowed too; `playbookNames`; an existing folder) is refused. SKILL.md is built with `yaml.stringify(..., { lineWidth: 0 })` and checked with `skillTextProblem` and the 20,000 cap before any write. Written in a dot-named temp folder in `<home>/skills`, then one rename. The folder is checked again just before the rename.
  - playbook: body is the spec D2 line, then plain steps (`stepsIn` for a whole `.reins.md`, else the text). `playbook.reins.md` is `playbookFile` and must pass `saveCheck`. Files go through `filesCheck` and must be under references/, templates/, scripts/ or assets/.
  - patch: skill must be usable, `source === 'home'` and `homeSkillDir` equal to its real folder (a link is refused). Path rules, parent realpath under the skill, target a plain file. `old_text` once exactly ("was not found" / "was found N times"). CRLF rule, BOM kept. New text is checked in memory (SKILL.md with `skillTextProblem` and the cap, `playbook.reins.md` with `saveCheck`). Dot-named temp file in the target's folder, target read again, `The skill changed meanwhile; load it again.` if it differs, else rename.
  - file: same skill rules, path under the four folders, 1 MiB a file, new files refused when the folder holds 200 files or 10 MiB (a `ponytail:` note; the spec said "folder caps" without numbers, so I chose these). The nearest existing folder must be a real folder inside the skill. A target that appears between check and rename is refused.
  - A written file starting with `#!` gets 0o755 off Windows. On patch the old file's mode is kept.
- `packages/server/src/secrets.ts`: `KEY_IN_SKILL` next to `KEY_IN_WORKFLOW`.
- `packages/server/src/run-cli.ts`: `export` on `DEVICE_NAME`.
- `packages/server/test/skill-save.test.ts` (new, 24 tests, uses `startMods` so `saveCheck` knows the step kinds).

## Red checks
No HEAD version exists for a new file, so I stubbed each check out in turn (original restored after; the file ran green again). Each of these made at least one test fail:
- key check, device name on the name, device name on a path part, taken by skill, taken by playbook name, changed-meanwhile (patch and file tests), `skillTextProblem` (YAML break), 20,000 cap, `saveCheck` on patch, home source, link check, parent realpath in patch and in file (references link), four-folder rule, 1 MiB file rule, two matches, CRLF rule, plain steps from a `.reins.md`, `saveCheck` in playbook, `filesCheck`, one-line description.
- Not red: the up-front "folder exists" check in `make`. The second check right before the rename covers it, so the first is only an early exit. Kept.
- BOM: stripping it by hand was not needed (the BOM stays in the text and `indexOf` still matches), so I deleted that code. The test still checks the BOM is kept after a patch.

## Not done / differences
- Hermes' `skill_manager_tool.py` could not be read: the read was denied (no permission for that path in this run), and I did not work around it. So I can name nothing beyond the spec's section 0 list.
- The 20,000 cap is on the whole SKILL.md (front matter included).
- `stepsIn` cuts steps at 2,000 chars (adds "(cut)"), so a long playbook's SKILL.md steps are cut; `playbook.reins.md` holds all of it.
- The #! mode check is skipped on Windows (this machine).
- Line endings: `secrets.ts` and `run-cli.ts` stay CRLF. The two new files are LF.
