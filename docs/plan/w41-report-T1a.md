# W41 T1a report

## Changed
- `tokens.css`: audit section 4 values, with the plan's light surfaces, solid `--focus`, popover shadow, type, spacing, size, radius and motion tokens. `--t1p` gone. `--logbg` and `--brand` are aliases.
- `app.css` base rules: body, buttons, inputs, one `:focus-visible`, `h2`, `h3`, `code`, `kbd`, `.hint`, `.italic` (rule deleted), `.badge`, `.waiting`.
- `chat.css`, `memory-page.css`: `--t1p` to `--t1`.
- `icons.tsx`: `clock`, `speaker`, `x`.
- `tokens.test.ts`: as the plan lists.
- Marker on 21 files: agents, app, canvas, chat, chips, dropdown, front-door, memory-drafts, memory-page, memory-row, memory-settings, menu, menus, modstore, parallel-plain, playbook, providers, restore, start-panel, viewer, window.
- No marker (no offender): auto-row, folder-wait, horse, inspector, memory-controls, notify, schedule-page, settings/settings. Tasks told to delete a marker there have none to delete.

## Done differently
- Buttons have no `height: var(--ctl)`. It overlapped the two-line Mods store rows. They use `line-height: 22px; padding: var(--s1) var(--s3)`: 32 px for one line, taller for two. A button whose class sets padding and no height may be under 32 px.
- Input height skips checkbox, radio and range. Textareas are untouched.
- Dark `--pop-shadow`: today's ring, `0 8px 24px` at today's 0.35 alpha (the audit gives an alpha for light only).
- `h2` also gets weight 500 (audit: only 400 and 500).

## Test edits
- Removed `dark --ink != dark --t1` -> the audit gives both `#ececef`. The rule "no text uses `var(--ink)`" stays.
- `:root` in `planted.css` expected `[]` -> expected a leak. Only `tokens.css` holds token blocks now.

## Tests
- `tokens.test.ts`: 35 pass. The 8 planted cases all fail against the old detector.
- App tests without a browser: 121 files, 1556 pass.
- Browser tests: 45 files. All pass, but `live.browser` was flaky: it failed 2 of 12 runs with the new CSS (one at line 670, the Model combobox not found after reload; one in a batch, line not captured). The batch run also ended with exit 9, so `horse`, `job-card` and `job-rules` were rerun and passed. The old CSS passed 4 of 4. Six more runs with a screenshot on failure all passed, so the cause is not known.
- `tsc` (root and app) and eslint: clean.
- `settings.browser` passes: no section scrolls.

## Screenshots
- `spike/tmp/w41-shots/T1a/before` and `/after` (26 each). `E:/bench` refused reads, so output is in the worktree.

## Left
- "Compress context" overlaps "Rename" in the title bar menu. It does so in the before shot too (`.mi` height in `menus.css`, T8).
- The motion tail of `app.css` still writes `var(--fast)` without `var(--ease)`, so it uses the browser's default easing until T10.
