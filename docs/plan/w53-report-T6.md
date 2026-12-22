# W53 T6: Settings

## What changed
- The Settings list has a search box. It looks at each row's name, line and `words`, and every typed word must be found. Enter opens the first hit. No hit shows "No setting matches."
- `findSections(text)` in `settings/index.ts` is the pure search. `USAGE` sits beside it, so the Usage group and row are kept and found by "tokens cost spent money".
- A section is now a `Page` with `PageHeader` (Back, breadcrumb, `h1`). `Section` no longer draws its own `h3`.
- Back puts the keyboard focus on the row you came from, the Usage row too.
- Settings > Memory also draws `LearningSettings`.
- Removed the CSS this replaces: `main.providers`, `.providers`, `.snav`, `.sidehead h2`, `.mset > h3`.

No field was taken out of any section: the section bodies are unchanged apart from Learning being added.

## Tests
Seen failing first:
- `settingsRegistry.test`: the new search case (`findSections is not a function`).
- `settings.browser`: no search box.

Passing after the change (tests passed):
- Unit: `settingsRegistry` 4, `w5Settings` 24, `memorySettings` 9, `tokens` 54, `plainWords` 15, `no-kind-branch` 30 (runs as two projects).
- Browser: `settings` 1, `memory-settings` 1, `roles-real` 1, `rules` 3, `providers` 1, `chat-cap` 1, `media-settings` 6, `roles-settings` 6, `goal-chip` 1, `command-bar` 1, `front-door` 3, `firstrun` 1, `p29c` 1, `mods-page` 4, `memory-page` 1, `sidebar` 1, `usage` 2.
- Both typechecks and eslint on the changed folders and files are clean.

## Test changes
- `settings.browser`: 8 rows (Usage), search, Enter and focus checks, `h1` in place of `h3`, Learning checked under Settings > Memory.
- `settings.browser` height limits: Memory may now be 3 screens (Learning added), Roles 2 (bigger padding and title).
- `settings.browser` and `providers.browser` still used the old Mods rows (`li.mrow`) and the old "gear opens Providers". Both updated.
- `w5Settings`: one line, `<h3>Safety</h3>` to the section's name. This file is outside my list.
- `memory-settings.browser`: clicks the lead line, since the section has no heading now.

## Lead: to do at the merge
- **T7 must merge with this.** Until it does, Learning shows on the Memory page and in Settings.
- Learning's styles (`.memp-learning*`, `.memp-card`, `.memp-field`) are in `memory-page.css`, which T7 owns. T7 must keep them.
- Allow list: nothing to add.
- For T12: `look-shots` steps `mods-detail` and `schedule-form` time out, so those pictures are missing.

## Not done or different
- The Hermes images could not be read (permission refused). I looked at `look-shots` pictures of Reins' own Settings pages only, then deleted them.
- `settings/Settings.tsx` and `settings/memory.tsx` have LF line endings in the working copy, the other files CRLF. Git stores both as LF.
